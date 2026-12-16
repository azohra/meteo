import { short } from "./path.js";

export interface FieldNode {
  altitudeM: number;
  value: number;
}

/**
 * An ordered banding of a continuous scalar: ascending `breakpoints`
 * partition the value axis into `breakpoints.length + 1` intervals, and
 * `classNames[i]` names the class filled between them (null = unpainted).
 */
export interface FieldBanding {
  breakpoints: ReadonlyArray<number>;
  classNames: ReadonlyArray<string | null>;
}

export const FIELD_ROW_HEIGHT = 1.5;

const KEY_QUANT = 1_000_000;
const KEY_STRIDE = KEY_QUANT + 2;
const SIMPLIFY_EPS_PX = 0.25;
const SIMPLIFY_EPS_SQ = SIMPLIFY_EPS_PX * SIMPLIFY_EPS_PX;

type NormalizedPoint = readonly [number, number];

const FULL_PLOT_RING: ReadonlyArray<NormalizedPoint> = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
  [0, 0],
];

/**
 * Viewport-independent marching-squares contour rings in normalized
 * `[0, 1] × [0, 1]` plot coordinates (`u` left→right across hours, `v` top→bottom
 * across altitude). Computed once per `(data, rows)` and projected cheaply to
 * any plot width or origin during layout/resize.
 */
export interface SampledFieldContour {
  readonly rows: number;
  readonly columns: number;
  readonly ringSetsByClass: Readonly<Record<string, ReadonlyArray<ReadonlyArray<NormalizedPoint>>>>;
}

/** Linear interpolation through ascending nodes; null outside their span. */
export function interpolateVertical(
  nodes: ReadonlyArray<FieldNode>,
  altitudeM: number,
): number | null {
  if (
    nodes.length === 0 ||
    altitudeM < nodes[0].altitudeM ||
    altitudeM > nodes[nodes.length - 1].altitudeM
  ) {
    return null;
  }
  for (let index = 0; index < nodes.length - 1; index += 1) {
    const lower = nodes[index];
    const upper = nodes[index + 1];
    if (altitudeM > upper.altitudeM) continue;
    const fraction =
      (altitudeM - lower.altitudeM) / Math.max(0.001, upper.altitudeM - lower.altitudeM);
    return lower.value + (upper.value - lower.value) * fraction;
  }
  return nodes[nodes.length - 1]?.value ?? null;
}

export interface SampledFieldArgs {
  banding: FieldBanding;
  nodesByHour: ReadonlyArray<ReadonlyArray<FieldNode>>;
  floorM: number;
  topM: number;
  plotLeft: number;
  plotTop: number;
  plotBottom: number;
  plotWidth: number;
}

/**
 * Builds normalized marching-squares rings for one classified scalar field.
 * Pure data + vertical resolution (`rows`): independent of `plotLeft`, `plotTop`,
 * and `plotWidth` so horizontal resizes reuse these rings without re-running
 * grid interpolation or marching squares.
 *
 * Time interpolation is piecewise linear between hour centres `(h + 0.5) / H`
 * and clamped constant across the outer half-columns `[0, 0.5 / H]` and
 * `[(H - 0.5) / H, 1]`, so placing grid columns at those exact kink positions
 * preserves the horizontal threshold crossings without oversampling.
 */
export function buildSampledFieldContour(args: {
  banding: FieldBanding;
  nodesByHour: ReadonlyArray<ReadonlyArray<FieldNode>>;
  floorM: number;
  topM: number;
  rows: number;
}): SampledFieldContour {
  const hourCount = args.nodesByHour.length;
  const rows = Math.max(1, args.rows);
  if (hourCount === 0) {
    return { rows, columns: 0, ringSetsByClass: {} };
  }
  if (args.banding.classNames.length !== args.banding.breakpoints.length + 1) {
    throw new Error("sampledFieldPaths: classNames must have breakpoints.length + 1 entries");
  }

  const columns = hourCount === 1 ? 1 : hourCount + 1;
  const colCount = columns + 1;
  const colU = new Float64Array(colCount);
  if (hourCount === 1) {
    colU[0] = 0;
    colU[1] = 1;
  } else {
    colU[0] = 0;
    for (let h = 0; h < hourCount; h += 1) {
      colU[h + 1] = (h + 0.5) / hourCount;
    }
    colU[columns] = 1;
  }

  const altSpan = args.topM - args.floorM;
  const invRows = 1 / rows;
  const values = new Float64Array((rows + 1) * colCount);

  // Sample each hour vertically in a single top-down pass using a monotonic node index.
  for (let h = 0; h < hourCount; h += 1) {
    const col = hourCount === 1 ? 0 : h + 1;
    const nodes = args.nodesByHour[h];
    const nodeCount = nodes.length;
    if (nodeCount === 0) {
      for (let row = 0; row <= rows; row += 1) {
        values[row * colCount + col] = Number.NaN;
      }
      continue;
    }
    if (nodeCount === 1) {
      const nodeAlt = nodes[0].altitudeM;
      const nodeVal = nodes[0].value;
      for (let row = 0; row <= rows; row += 1) {
        const alt = args.topM - row * invRows * altSpan;
        values[row * colCount + col] = alt >= nodeAlt ? nodeVal : Number.NaN;
      }
      continue;
    }
    const botAlt = nodes[0].altitudeM;
    const topAlt = nodes[nodeCount - 1].altitudeM;
    const topVal = nodes[nodeCount - 1].value;
    let seg = nodeCount - 2;
    for (let row = 0; row <= rows; row += 1) {
      const alt = args.topM - row * invRows * altSpan;
      if (alt >= topAlt) {
        values[row * colCount + col] = topVal;
      } else if (alt < botAlt) {
        for (let r = row; r <= rows; r += 1) {
          values[r * colCount + col] = Number.NaN;
        }
        break;
      } else {
        while (seg > 0 && alt <= nodes[seg].altitudeM) seg -= 1;
        const lower = nodes[seg];
        const upper = nodes[seg + 1];
        const span = upper.altitudeM - lower.altitudeM;
        const frac = (alt - lower.altitudeM) / (span > 0.001 ? span : 0.001);
        values[row * colCount + col] = lower.value + (upper.value - lower.value) * frac;
      }
    }
  }

  // Clamp outer plot-edge columns to their nearest hour centre.
  if (hourCount === 1) {
    for (let row = 0; row <= rows; row += 1) {
      const base = row * colCount;
      values[base + 1] = values[base];
    }
  } else {
    for (let row = 0; row <= rows; row += 1) {
      const base = row * colCount;
      values[base] = values[base + 1];
      values[base + columns] = values[base + columns - 1];
    }
  }

  // Track per-row and whole-grid bounds so thresholds skip empty or uniform rows in O(1).
  const rowMin = new Float64Array(rows + 1);
  const rowMax = new Float64Array(rows + 1);
  const rowHasValid = new Uint8Array(rows + 1);
  const rowHasInvalid = new Uint8Array(rows + 1);
  let gridMin = Number.POSITIVE_INFINITY;
  let gridMax = Number.NEGATIVE_INFINITY;
  let gridHasValid = false;
  let gridHasInvalid = false;
  const firstUniqueCol = hourCount === 1 ? 0 : 1;
  const lastUniqueCol = hourCount === 1 ? 0 : hourCount;

  for (let row = 0; row <= rows; row += 1) {
    const base = row * colCount;
    let rMin = Number.POSITIVE_INFINITY;
    let rMax = Number.NEGATIVE_INFINITY;
    let hasValid = 0;
    let hasInvalid = 0;
    for (let col = firstUniqueCol; col <= lastUniqueCol; col += 1) {
      const v = values[base + col];
      if (v === v) {
        hasValid = 1;
        if (v < rMin) rMin = v;
        if (v > rMax) rMax = v;
      } else {
        hasInvalid = 1;
      }
    }
    rowMin[row] = rMin;
    rowMax[row] = rMax;
    rowHasValid[row] = hasValid;
    rowHasInvalid[row] = hasInvalid;
    if (hasValid) {
      gridHasValid = true;
      if (rMin < gridMin) gridMin = rMin;
      if (rMax > gridMax) gridMax = rMax;
    }
    if (hasInvalid) gridHasInvalid = true;
  }

  const extractRings = (
    threshold: number | null,
  ): ReadonlyArray<ReadonlyArray<NormalizedPoint>> => {
    if (!gridHasValid) return [];
    const isDomain = threshold === null;
    if (isDomain) {
      if (!gridHasInvalid) return [FULL_PLOT_RING];
    } else {
      if (gridMax < threshold) return [];
      if (!gridHasInvalid && gridMin >= threshold) return [FULL_PLOT_RING];
    }

    const t = threshold ?? 0;

    // Intrusive linked list per quantized integer vertex key: avoids per-segment
    // object/tuple allocations and string keys while preserving exact LIFO stitching
    // when multiple segments meet at a lattice corner sitting on the threshold.
    const segFromU: number[] = [];
    const segFromV: number[] = [];
    const segToU: number[] = [];
    const segToV: number[] = [];
    const segToKey: number[] = [];
    const segNext: number[] = [];
    const headByStart = new Map<number, number>();

    const addSegment = (fromU: number, fromV: number, toU: number, toV: number): void => {
      const fromKey = Math.round(fromU * KEY_QUANT) * KEY_STRIDE + Math.round(fromV * KEY_QUANT);
      const toKey = Math.round(toU * KEY_QUANT) * KEY_STRIDE + Math.round(toV * KEY_QUANT);
      if (fromKey === toKey) return;
      const idx = segFromU.length;
      segFromU.push(fromU);
      segFromV.push(fromV);
      segToU.push(toU);
      segToV.push(toV);
      segToKey.push(toKey);
      const prev = headByStart.get(fromKey);
      segNext.push(prev === undefined ? -1 : prev);
      headByStart.set(fromKey, idx);
    };

    // One ring of virtual outside corners pads the grid so a region
    // touching the plot edge closes along it — a field filling the whole
    // plot otherwise has no transitions and would emit nothing.
    for (let row = -1; row <= rows; row += 1) {
      const topInBounds = row >= 0 && row <= rows;
      const botInBounds = row + 1 >= 0 && row + 1 <= rows;
      const vTop = row <= 0 ? 0 : row >= rows ? 1 : row * invRows;
      const vBot = row + 1 <= 0 ? 0 : row + 1 >= rows ? 1 : (row + 1) * invRows;

      if (topInBounds && botInBounds) {
        if (isDomain) {
          if (!rowHasValid[row] && !rowHasValid[row + 1]) continue;
          if (!rowHasInvalid[row] && !rowHasInvalid[row + 1]) {
            addSegment(0, vBot, 0, vTop);
            addSegment(1, vTop, 1, vBot);
            continue;
          }
        } else {
          if (rowMax[row] < t && rowMax[row + 1] < t) continue;
          if (
            !rowHasInvalid[row] &&
            !rowHasInvalid[row + 1] &&
            rowMin[row] >= t &&
            rowMin[row + 1] >= t
          ) {
            addSegment(0, vBot, 0, vTop);
            addSegment(1, vTop, 1, vBot);
            continue;
          }
        }
      } else if (topInBounds) {
        if (isDomain ? !rowHasValid[row] : rowMax[row] < t) continue;
      } else if (botInBounds) {
        if (isDomain ? !rowHasValid[row + 1] : rowMax[row + 1] < t) continue;
      }

      const dv = vBot - vTop;
      const topRowBase = row * colCount;
      const botRowBase = (row + 1) * colCount;

      for (let column = -1; column <= columns; column += 1) {
        const leftInBounds = column >= 0 && column <= columns;
        const rightInBounds = column + 1 >= 0 && column + 1 <= columns;

        const vTL = topInBounds && leftInBounds ? values[topRowBase + column] : Number.NaN;
        const vTR = topInBounds && rightInBounds ? values[topRowBase + column + 1] : Number.NaN;
        const vBR = botInBounds && rightInBounds ? values[botRowBase + column + 1] : Number.NaN;
        const vBL = botInBounds && leftInBounds ? values[botRowBase + column] : Number.NaN;

        const tl = isDomain ? vTL === vTL : vTL >= t;
        const tr = isDomain ? vTR === vTR : vTR >= t;
        const br = isDomain ? vBR === vBR : vBR >= t;
        const bl = isDomain ? vBL === vBL : vBL >= t;

        const caseIndex = (tl ? 8 : 0) | (tr ? 4 : 0) | (br ? 2 : 0) | (bl ? 1 : 0);
        if (caseIndex === 0 || caseIndex === 15) continue;

        const uLeft = column <= 0 ? 0 : column >= columns ? 1 : colU[column];
        const uRight = column + 1 <= 0 ? 0 : column + 1 >= columns ? 1 : colU[column + 1];
        const du = uRight - uLeft;

        switch (caseIndex) {
          case 1:
            addSegment(
              uLeft,
              edgeCoord(vTL, vBL, t, isDomain, vTop, dv),
              edgeCoord(vBL, vBR, t, isDomain, uLeft, du),
              vBot,
            );
            break;
          case 2:
            addSegment(
              edgeCoord(vBL, vBR, t, isDomain, uLeft, du),
              vBot,
              uRight,
              edgeCoord(vTR, vBR, t, isDomain, vTop, dv),
            );
            break;
          case 3:
            addSegment(
              uLeft,
              edgeCoord(vTL, vBL, t, isDomain, vTop, dv),
              uRight,
              edgeCoord(vTR, vBR, t, isDomain, vTop, dv),
            );
            break;
          case 4:
            addSegment(
              uRight,
              edgeCoord(vTR, vBR, t, isDomain, vTop, dv),
              edgeCoord(vTL, vTR, t, isDomain, uLeft, du),
              vTop,
            );
            break;
          case 6:
            addSegment(
              edgeCoord(vBL, vBR, t, isDomain, uLeft, du),
              vBot,
              edgeCoord(vTL, vTR, t, isDomain, uLeft, du),
              vTop,
            );
            break;
          case 7:
            addSegment(
              uLeft,
              edgeCoord(vTL, vBL, t, isDomain, vTop, dv),
              edgeCoord(vTL, vTR, t, isDomain, uLeft, du),
              vTop,
            );
            break;
          case 8:
            addSegment(
              edgeCoord(vTL, vTR, t, isDomain, uLeft, du),
              vTop,
              uLeft,
              edgeCoord(vTL, vBL, t, isDomain, vTop, dv),
            );
            break;
          case 9:
            addSegment(
              edgeCoord(vTL, vTR, t, isDomain, uLeft, du),
              vTop,
              edgeCoord(vBL, vBR, t, isDomain, uLeft, du),
              vBot,
            );
            break;
          case 11:
            addSegment(
              edgeCoord(vTL, vTR, t, isDomain, uLeft, du),
              vTop,
              uRight,
              edgeCoord(vTR, vBR, t, isDomain, vTop, dv),
            );
            break;
          case 12:
            addSegment(
              uRight,
              edgeCoord(vTR, vBR, t, isDomain, vTop, dv),
              uLeft,
              edgeCoord(vTL, vBL, t, isDomain, vTop, dv),
            );
            break;
          case 13:
            addSegment(
              uRight,
              edgeCoord(vTR, vBR, t, isDomain, vTop, dv),
              edgeCoord(vBL, vBR, t, isDomain, uLeft, du),
              vBot,
            );
            break;
          case 14:
            addSegment(
              edgeCoord(vBL, vBR, t, isDomain, uLeft, du),
              vBot,
              uLeft,
              edgeCoord(vTL, vBL, t, isDomain, vTop, dv),
            );
            break;
          case 5: {
            const tu = edgeCoord(vTL, vTR, t, isDomain, uLeft, du);
            const bu = edgeCoord(vBL, vBR, t, isDomain, uLeft, du);
            const lv = edgeCoord(vTL, vBL, t, isDomain, vTop, dv);
            const rv = edgeCoord(vTR, vBR, t, isDomain, vTop, dv);
            // For domain rings any saddle has 2 NaN corners so allValid is false;
            // for threshold rings NaN arithmetic evaluates `(sum) * 0.25 >= t` as false.
            if (!isDomain && (vTL + vTR + vBR + vBL) * 0.25 >= t) {
              addSegment(uLeft, lv, tu, vTop);
              addSegment(uRight, rv, bu, vBot);
            } else {
              addSegment(uLeft, lv, bu, vBot);
              addSegment(uRight, rv, tu, vTop);
            }
            break;
          }
          case 10: {
            const tu = edgeCoord(vTL, vTR, t, isDomain, uLeft, du);
            const bu = edgeCoord(vBL, vBR, t, isDomain, uLeft, du);
            const lv = edgeCoord(vTL, vBL, t, isDomain, vTop, dv);
            const rv = edgeCoord(vTR, vBR, t, isDomain, vTop, dv);
            if (!isDomain && (vTL + vTR + vBR + vBL) * 0.25 >= t) {
              addSegment(tu, vTop, uRight, rv);
              addSegment(bu, vBot, uLeft, lv);
            } else {
              addSegment(tu, vTop, uLeft, lv);
              addSegment(bu, vBot, uRight, rv);
            }
            break;
          }
        }
      }
    }

    const segCount = segFromU.length;
    if (segCount === 0) return [];
    const segUsed = new Uint8Array(segCount);
    const out: NormalizedPoint[][] = [];

    for (let first = 0; first < segCount; first += 1) {
      if (segUsed[first]) continue;
      const ring: NormalizedPoint[] = [[segFromU[first], segFromV[first]]];
      let current = first;
      while (true) {
        segUsed[current] = 1;
        ring.push([segToU[current], segToV[current]]);
        const nextKey = segToKey[current];
        let head = headByStart.get(nextKey);
        while (head !== undefined && head !== -1 && segUsed[head]) {
          head = segNext[head];
        }
        if (head === undefined || head === -1) break;
        headByStart.set(nextKey, segNext[head]);
        current = head;
      }
      if (ring.length >= 4) out.push(ring);
    }
    return out;
  };

  const ringCache = new Map<number, ReadonlyArray<ReadonlyArray<NormalizedPoint>>>();
  const ringsAt = (t: number) => {
    let cached = ringCache.get(t);
    if (!cached) ringCache.set(t, (cached = extractRings(t)));
    return cached;
  };
  let cachedDomain: ReadonlyArray<ReadonlyArray<NormalizedPoint>> | null = null;
  const getDomainRings = () => (cachedDomain ??= extractRings(null));

  const ringSetsByClass: Record<string, Array<ReadonlyArray<NormalizedPoint>>> = {};
  const { breakpoints, classNames } = args.banding;
  for (let interval = 0; interval < classNames.length; interval += 1) {
    const className = classNames[interval];
    if (className === null) continue;
    const lower = interval === 0 ? null : breakpoints[interval - 1];
    const upper = interval === classNames.length - 1 ? null : breakpoints[interval];
    const bucket = (ringSetsByClass[className] ??= []);
    if (lower === null) {
      bucket.push(...getDomainRings());
      if (upper !== null) bucket.push(...ringsAt(upper));
    } else {
      bucket.push(...ringsAt(lower));
      if (upper !== null) bucket.push(...ringsAt(upper));
    }
  }
  return { rows, columns, ringSetsByClass };
}

/**
 * Projects normalized contour rings into SVG path strings for a plot frame,
 * simplifying collinear and near-collinear runs with an O(N) angular-wedge
 * tolerance band so no omitted vertex ever drifts more than `SIMPLIFY_EPS_PX`
 * from the emitted chord.
 */
export function projectFieldContour(
  contour: SampledFieldContour,
  frame: { plotLeft: number; plotTop: number; plotBottom: number; plotWidth: number },
): Record<string, string> {
  const plotLeft = frame.plotLeft;
  const plotTop = frame.plotTop;
  const plotWidth = frame.plotWidth;
  const plotHeight = frame.plotBottom - plotTop;
  const result: Record<string, string> = {};
  const rx: number[] = [];
  const ry: number[] = [];

  for (const [className, rings] of Object.entries(contour.ringSetsByClass)) {
    const parts: string[] = [];
    for (const ring of rings) {
      rx.length = 0;
      ry.length = 0;
      let hasWedge = false;
      let loX = 0;
      let loY = 0;
      let hiX = 0;
      let hiY = 0;

      for (let i = 0; i < ring.length; i += 1) {
        const point = ring[i];
        const x = short(plotLeft + point[0] * plotWidth);
        const y = short(plotTop + point[1] * plotHeight);
        const len = rx.length;
        if (len > 0 && rx[len - 1] === x && ry[len - 1] === y) continue;

        if (len >= 2) {
          const ax = rx[len - 2];
          const ay = ry[len - 2];
          const lx = rx[len - 1];
          const ly = ry[len - 1];
          const dx = x - ax;
          const dy = y - ay;
          const forward = (lx - ax) * (x - lx) + (ly - ay) * (y - ly) >= 0;
          if (forward && (!hasWedge || (loX * dy - loY * dx >= 0 && dx * hiY - dy * hiX >= 0))) {
            // Tighten the angular cone around the anchor using the vertex about to be dropped.
            const qx = lx - ax;
            const qy = ly - ay;
            const rSq = qx * qx + qy * qy;
            if (rSq > SIMPLIFY_EPS_SQ) {
              const s = SIMPLIFY_EPS_PX / Math.sqrt(rSq - SIMPLIFY_EPS_SQ);
              const tLoX = qx + qy * s;
              const tLoY = qy - qx * s;
              const tHiX = qx - qy * s;
              const tHiY = qy + qx * s;
              if (!hasWedge) {
                loX = tLoX;
                loY = tLoY;
                hiX = tHiX;
                hiY = tHiY;
                hasWedge = true;
              } else {
                if (loX * tLoY - loY * tLoX > 0) {
                  loX = tLoX;
                  loY = tLoY;
                }
                if (tHiX * hiY - tHiY * hiX > 0) {
                  hiX = tHiX;
                  hiY = tHiY;
                }
              }
            }
            if (!hasWedge || (loX * dy - loY * dx >= 0 && dx * hiY - dy * hiX >= 0)) {
              rx[len - 1] = x;
              ry[len - 1] = y;
              continue;
            }
          }
          hasWedge = false;
        }
        rx.push(x);
        ry.push(y);
      }

      const len = rx.length;
      if (len >= 3) {
        let d = `M${rx[0]} ${ry[0]}`;
        for (let i = 1; i < len; i += 1) {
          d += `L${rx[i]} ${ry[i]}`;
        }
        parts.push(`${d}Z`);
      }
    }
    if (parts.length > 0) result[className] = parts.join("");
  }
  return result;
}

/**
 * Class name -> path data for the classified field patches. Paths are
 * iso-band outlines (the lower- and upper-threshold regions in one path)
 * and must be filled with fill-rule "evenodd" to paint the area between
 * them. Time interpolation is deliberately linear between hour columns —
 * a curve across four hours can overshoot a class boundary and paint a
 * class no source hour contains — and altitude sampling above the topmost
 * node clamps to its value so the field fills the plot to its ceiling.
 */
export function sampledFieldPaths(args: SampledFieldArgs): Record<string, string> {
  const rows = Math.max(1, Math.ceil((args.plotBottom - args.plotTop) / FIELD_ROW_HEIGHT));
  const contour = buildSampledFieldContour({
    banding: args.banding,
    nodesByHour: args.nodesByHour,
    floorM: args.floorM,
    topM: args.topM,
    rows,
  });
  return projectFieldContour(contour, {
    plotLeft: args.plotLeft,
    plotTop: args.plotTop,
    plotBottom: args.plotBottom,
    plotWidth: args.plotWidth,
  });
}

function edgeCoord(
  a: number,
  b: number,
  t: number,
  isDomain: boolean,
  start: number,
  delta: number,
): number {
  if (isDomain || a !== a || b !== b || a === b) return start + delta * 0.5;
  const f = (t - a) / (b - a);
  return start + delta * (f <= 0 ? 0 : f >= 1 ? 1 : f);
}
