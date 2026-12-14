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

const FIELD_COLUMNS_PER_HOUR = 24;
export const FIELD_ROW_HEIGHT = 1.5;

type NormalizedPoint = readonly [number, number];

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

  const valueAtHour = (hourIndex: number, altitudeM: number): number | null => {
    const nodes = args.nodesByHour[hourIndex];
    if (nodes.length === 0) return null;
    return interpolateVertical(nodes, Math.min(altitudeM, nodes[nodes.length - 1].altitudeM));
  };
  const valueAcrossTime = (timePosition: number, altitudeM: number): number | null => {
    const lowerIndex = Math.floor(timePosition);
    const upperIndex = Math.min(hourCount - 1, Math.ceil(timePosition));
    const lower = valueAtHour(lowerIndex, altitudeM);
    const upper = valueAtHour(upperIndex, altitudeM);
    if (lower == null) return upper;
    if (upper == null) return lower;
    if (lowerIndex === upperIndex) return lower;
    return lower + (upper - lower) * (timePosition - lowerIndex);
  };

  const columns = Math.max(1, hourCount * FIELD_COLUMNS_PER_HOUR);
  const values: Array<Array<number | null>> = [];
  for (let row = 0; row <= rows; row += 1) {
    const altitudeM = args.topM - (row / rows) * (args.topM - args.floorM);
    const rowValues: Array<number | null> = [];
    for (let column = 0; column <= columns; column += 1) {
      const timePosition = Math.min(
        hourCount - 1,
        Math.max(0, (column / columns) * hourCount - 0.5),
      );
      rowValues.push(valueAcrossTime(timePosition, altitudeM));
    }
    values.push(rowValues);
  }

  const uOf = (column: number) => clamp01(column / columns);
  const vOf = (row: number) => clamp01(row / rows);

  const rings = (
    inside: (row: number, column: number) => boolean,
    fraction: (a: number | null, b: number | null) => number,
  ): NormalizedPoint[][] => {
    // A lattice corner sitting exactly on the threshold can start several
    // segments at the same point, so starts key queues of segments.
    interface Segment {
      from: NormalizedPoint;
      to: NormalizedPoint;
      used: boolean;
    }
    const allSegments: Segment[] = [];
    const byStart = new Map<string, Segment[]>();
    const key = (point: NormalizedPoint) => `${point[0].toFixed(6)},${point[1].toFixed(6)}`;
    const addSegment = (from: NormalizedPoint, to: NormalizedPoint) => {
      const fromKey = key(from);
      if (fromKey === key(to)) return;
      const segment: Segment = { from, to, used: false };
      allSegments.push(segment);
      const queue = byStart.get(fromKey);
      if (queue) queue.push(segment);
      else byStart.set(fromKey, [segment]);
    };

    // One ring of virtual outside corners pads the grid so a region
    // touching the plot edge closes along it — a field filling the whole
    // plot otherwise has no transitions and would emit nothing.
    const insideAt = (row: number, column: number): boolean =>
      row >= 0 && row <= rows && column >= 0 && column <= columns && inside(row, column);
    const valueAt = (row: number, column: number): number | null =>
      row >= 0 && row <= rows && column >= 0 && column <= columns ? values[row][column] : null;

    for (let row = -1; row <= rows; row += 1) {
      for (let column = -1; column <= columns; column += 1) {
        const tl = insideAt(row, column);
        const tr = insideAt(row, column + 1);
        const br = insideAt(row + 1, column + 1);
        const bl = insideAt(row + 1, column);
        const caseIndex = (tl ? 8 : 0) | (tr ? 4 : 0) | (br ? 2 : 0) | (bl ? 1 : 0);
        if (caseIndex === 0 || caseIndex === 15) continue;

        const vTL = valueAt(row, column);
        const vTR = valueAt(row, column + 1);
        const vBR = valueAt(row + 1, column + 1);
        const vBL = valueAt(row + 1, column);
        const top: NormalizedPoint = [uOf(column + fraction(vTL, vTR)), vOf(row)];
        const bottom: NormalizedPoint = [uOf(column + fraction(vBL, vBR)), vOf(row + 1)];
        const left: NormalizedPoint = [uOf(column), vOf(row + fraction(vTL, vBL))];
        const right: NormalizedPoint = [uOf(column + 1), vOf(row + fraction(vTR, vBR))];

        switch (caseIndex) {
          case 1:
            addSegment(left, bottom);
            break;
          case 2:
            addSegment(bottom, right);
            break;
          case 3:
            addSegment(left, right);
            break;
          case 4:
            addSegment(right, top);
            break;
          case 6:
            addSegment(bottom, top);
            break;
          case 7:
            addSegment(left, top);
            break;
          case 8:
            addSegment(top, left);
            break;
          case 9:
            addSegment(top, bottom);
            break;
          case 11:
            addSegment(top, right);
            break;
          case 12:
            addSegment(right, left);
            break;
          case 13:
            addSegment(right, bottom);
            break;
          case 14:
            addSegment(bottom, left);
            break;
          case 5: {
            if (saddleCentreInside(row, column)) {
              addSegment(left, top);
              addSegment(right, bottom);
            } else {
              addSegment(left, bottom);
              addSegment(right, top);
            }
            break;
          }
          case 10: {
            if (saddleCentreInside(row, column)) {
              addSegment(top, right);
              addSegment(bottom, left);
            } else {
              addSegment(top, left);
              addSegment(bottom, right);
            }
            break;
          }
        }
      }
    }

    const takeFrom = (pointKey: string): Segment | null => {
      const queue = byStart.get(pointKey);
      if (!queue) return null;
      while (queue.length > 0) {
        const candidate = queue[queue.length - 1];
        if (!candidate.used) return candidate;
        queue.pop();
      }
      return null;
    };
    const out: NormalizedPoint[][] = [];
    for (const first of allSegments) {
      if (first.used) continue;
      const ring: NormalizedPoint[] = [first.from];
      let current = first;
      while (true) {
        current.used = true;
        ring.push(current.to);
        const next = takeFrom(key(current.to));
        if (!next) break;
        current = next;
      }
      if (ring.length >= 4) out.push(ring);
    }
    return out;

    function saddleCentreInside(row: number, column: number): boolean {
      const corners = [
        valueAt(row, column),
        valueAt(row, column + 1),
        valueAt(row + 1, column + 1),
        valueAt(row + 1, column),
      ].filter((value): value is number => value !== null);
      if (corners.length === 0) return false;
      const mean = corners.reduce((sum, value) => sum + value, 0) / corners.length;
      return centrePredicate(mean, corners.length === 4);
    }
  };

  let centrePredicate: (mean: number, allValid: boolean) => boolean = () => false;
  const thresholdRings = (t: number): NormalizedPoint[][] => {
    centrePredicate = (mean, allValid) => allValid && mean >= t;
    return rings(
      (row, column) => {
        const value = values[row][column];
        return value !== null && value >= t;
      },
      (a, b) => {
        if (a === null || b === null || a === b) return 0.5;
        return clamp01((t - a) / (b - a));
      },
    );
  };
  const domainRings = (): NormalizedPoint[][] => {
    centrePredicate = (_mean, allValid) => allValid;
    return rings(
      (row, column) => values[row][column] !== null,
      () => 0.5,
    );
  };

  const ringCache = new Map<number, NormalizedPoint[][]>();
  const ringsAt = (t: number) => {
    let cached = ringCache.get(t);
    if (!cached) ringCache.set(t, (cached = thresholdRings(t)));
    return cached;
  };
  let cachedDomain: NormalizedPoint[][] | null = null;
  const getDomainRings = () => (cachedDomain ??= domainRings());

  const ringSetsByClass: Record<string, NormalizedPoint[][]> = {};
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

/** Projects normalized contour rings into SVG path strings for a plot frame. */
export function projectFieldContour(
  contour: SampledFieldContour,
  frame: { plotLeft: number; plotTop: number; plotBottom: number; plotWidth: number },
): Record<string, string> {
  const plotHeight = frame.plotBottom - frame.plotTop;
  const result: Record<string, string> = {};
  for (const [className, rings] of Object.entries(contour.ringSetsByClass)) {
    const parts: string[] = [];
    for (const ring of rings) {
      const rounded: Array<[number, number]> = [];
      for (const point of ring) {
        const x = short(frame.plotLeft + point[0] * frame.plotWidth);
        const y = short(frame.plotTop + point[1] * plotHeight);
        const last = rounded[rounded.length - 1];
        if (last && last[0] === x && last[1] === y) continue;
        const beforeLast = rounded[rounded.length - 2];
        if (last && beforeLast) {
          const cross =
            (last[0] - beforeLast[0]) * (y - beforeLast[1]) -
            (last[1] - beforeLast[1]) * (x - beforeLast[0]);
          if (Math.abs(cross) < 0.35) {
            last[0] = x;
            last[1] = y;
            continue;
          }
        }
        rounded.push([x, y]);
      }
      if (rounded.length >= 3) {
        parts.push(
          rounded.map(([x, y], index) => `${index === 0 ? "M" : "L"}${x} ${y}`).join("") + "Z",
        );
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

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}
