/* Deterministic collision solvers for the sounding's in-plot labels.
   Both are pure geometry over already-sorted-stable inputs: identical
   input always yields identical placement, so golden SVGs stay bytes. */

export interface VerticalLabelInput {
  id: string;
  /** The label's true anchor y (the mark's own line), px. */
  trueY: number;
}

export interface VerticalLabelPlacement {
  id: string;
  trueY: number;
  /** Solved baseline-anchor y after nudging, clamped inside [topY, bottomY]. */
  y: number;
  /** True when the label moved beyond the leader threshold — the renderer draws a leader tick back to trueY. */
  leader: boolean;
}

export interface VerticalSolveOptions {
  /** Minimum anchor-to-anchor gap between adjacent labels, px. */
  minGapPx: number;
  /** Highest allowed label anchor (inclusive). */
  topY: number;
  /** Lowest allowed label anchor (inclusive). */
  bottomY: number;
  /** Nudge distance beyond which a label earns a leader tick. Default 4. */
  leaderThresholdPx?: number;
}

/**
 * Stacks labels that share a vertical lane: sort by true y (ties broken by
 * id, so coincident marks place identically every build), clamp into the
 * lane, then push overlapping labels apart to the minimum gap — downward
 * first, walking back up when the stack runs past the bottom. A label
 * nudged further than the threshold reports `leader: true`.
 */
export function solveVerticalLabels(
  inputs: ReadonlyArray<VerticalLabelInput>,
  options: VerticalSolveOptions,
): VerticalLabelPlacement[] {
  const threshold = options.leaderThresholdPx ?? 4;
  const sorted = [...inputs].sort(
    (left, right) => left.trueY - right.trueY || left.id.localeCompare(right.id),
  );
  const ys = sorted.map((entry) => Math.min(Math.max(entry.trueY, options.topY), options.bottomY));
  for (let index = 1; index < ys.length; index += 1) {
    ys[index] = Math.max(ys[index], ys[index - 1] + options.minGapPx);
  }
  if (ys.length > 0 && ys[ys.length - 1] > options.bottomY) {
    ys[ys.length - 1] = options.bottomY;
    for (let index = ys.length - 2; index >= 0; index -= 1) {
      ys[index] = Math.min(ys[index], ys[index + 1] - options.minGapPx);
    }
  }
  return sorted.map((entry, index) => ({
    id: entry.id,
    trueY: entry.trueY,
    y: ys[index],
    leader: Math.abs(ys[index] - entry.trueY) > threshold,
  }));
}

export interface RowLabelInput {
  id: string;
  /** Where the label wants its left edge, px. */
  naturalX: number;
  /** The label's full width (chip and text), px. */
  widthPx: number;
}

export interface RowLabelPlacement {
  id: string;
  /** Solved left edge, clamped inside [minX, maxX - width]. */
  x: number;
  /** 0 is the base row; each collision climbs one row. */
  row: number;
}

export interface RowSolveOptions {
  minX: number;
  maxX: number;
  /** Minimum horizontal gap between labels sharing a row, px. */
  gapPx: number;
}

/**
 * Places labels along a shared baseline, climbing to the next row when two
 * would overlap: sort by natural x (ties broken by id), clamp each into the
 * lane, then take the lowest row with horizontal room. Two traces meeting
 * at the surface — the parcel starts on the temperature trace — therefore
 * stack instead of overprinting.
 */
export function solveLabelRows(
  inputs: ReadonlyArray<RowLabelInput>,
  options: RowSolveOptions,
): RowLabelPlacement[] {
  const sorted = [...inputs].sort(
    (left, right) => left.naturalX - right.naturalX || left.id.localeCompare(right.id),
  );
  const rows: Array<Array<{ x1: number; x2: number }>> = [];
  return sorted.map((entry) => {
    const x = Math.max(options.minX, Math.min(entry.naturalX, options.maxX - entry.widthPx));
    let row = 0;
    const overlaps = (occupied: ReadonlyArray<{ x1: number; x2: number }>) =>
      occupied.some(
        (other) => x < other.x2 + options.gapPx && x + entry.widthPx + options.gapPx > other.x1,
      );
    while (overlaps(rows[row] ?? [])) row += 1;
    (rows[row] ??= []).push({ x1: x, x2: x + entry.widthPx });
    return { id: entry.id, x, row };
  });
}

export interface LabelBox {
  x1: number;
  x2: number;
  y1: number;
  y2: number;
}

export interface Segment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface TriggerLabelInput {
  markerX: number;
  markerY: number;
  widthPx: number;
}

export interface TriggerLabelPlacement {
  x: number;
  y: number;
  anchor: "start" | "end";
}

export interface TriggerLabelSolveOptions {
  plotLeft: number;
  plotRight: number;
  plotTop: number;
  plotBottom: number;
  rowHeightPx: number;
  baseOffsetPx: number;
  gapX?: number;
  gapY?: number;
  /** Primary trace polyline segments (Temperature, Dew point, Parcel) the label must avoid crossing. */
  avoidSegments?: ReadonlyArray<Segment>;
  /** Secondary guide segments (e.g. trigger dry adiabat) avoided when clean slots exist. */
  softSegments?: ReadonlyArray<Segment>;
}

const LABEL_ASCENT_PX = 10;
const LABEL_DESCENT_PX = 3;

export function boxesOverlap(a: LabelBox, b: LabelBox, padX = 0, padY = 0): boolean {
  return a.x1 < b.x2 + padX && a.x2 + padX > b.x1 && a.y1 < b.y2 + padY && a.y2 + padY > b.y1;
}

/** Exact Liang-Barsky test for whether a line segment intersects a padded axis-aligned box. */
export function segmentIntersectsBox(seg: Segment, box: LabelBox, padX = 0, padY = 0): boolean {
  const minX = box.x1 - padX;
  const maxX = box.x2 + padX;
  const minY = box.y1 - padY;
  const maxY = box.y2 + padY;
  const dx = seg.x2 - seg.x1;
  const dy = seg.y2 - seg.y1;
  let t0 = 0;
  let t1 = 1;
  const clip = (p: number, q: number): boolean => {
    if (p === 0) return q >= 0;
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };
  return (
    clip(-dx, seg.x1 - minX) &&
    clip(dx, maxX - seg.x1) &&
    clip(-dy, seg.y1 - minY) &&
    clip(dy, maxY - seg.y1)
  );
}

/**
 * Places the trigger-temperature (`Tc`) label inside the sounding plot without
 * overlapping any trace identity label, altitude mark label, plotted trace
 * curve (Temperature, Dew point, Parcel), or the trigger marker triangle
 * itself. Scores candidate slots across rows to keep the label near the
 * marker while staying completely clear of curve intersections.
 */
export function solveTriggerLabel(
  input: TriggerLabelInput,
  obstacles: ReadonlyArray<LabelBox>,
  options: TriggerLabelSolveOptions,
): TriggerLabelPlacement {
  const minX = options.plotLeft + 4;
  const maxX = options.plotRight - 4;
  const minY = options.plotTop + 12;
  const gapX = options.gapX ?? 6;
  const gapY = options.gapY ?? 2;
  const avoidSegments = options.avoidSegments ?? [];
  const softSegments = options.softSegments ?? [];
  const tx = Math.min(maxX, Math.max(minX, input.markerX));
  const baseY = options.plotBottom - options.baseOffsetPx;
  const preferEnd = tx > options.plotLeft + (options.plotRight - options.plotLeft) * 0.62;

  const makeCandidate = (
    rawX: number,
    y: number,
    anchor: "start" | "end",
  ): { placement: TriggerLabelPlacement; box: LabelBox } => {
    const x =
      anchor === "start"
        ? Math.max(minX, Math.min(rawX, Math.max(minX, maxX - input.widthPx)))
        : Math.min(maxX, Math.max(rawX, Math.min(maxX, minX + input.widthPx)));
    const x1 = anchor === "start" ? x : x - input.widthPx;
    const x2 = anchor === "start" ? x + input.widthPx : x;
    return {
      placement: { x, y, anchor },
      box: { x1, x2, y1: y - LABEL_ASCENT_PX, y2: y + LABEL_DESCENT_PX },
    };
  };

  interface ScoredCandidate {
    placement: TriggerLabelPlacement;
    hasObstacle: number;
    hardCurveHits: number;
    obstacleArea: number;
    softCurveHits: number;
    distance: number;
  }

  let best: ScoredCandidate | null = null;
  const isBetter = (a: ScoredCandidate, b: ScoredCandidate): boolean => {
    if (a.hasObstacle !== b.hasObstacle) return a.hasObstacle < b.hasObstacle;
    if (a.hardCurveHits !== b.hardCurveHits) return a.hardCurveHits < b.hardCurveHits;
    if (a.obstacleArea !== b.obstacleArea) return a.obstacleArea < b.obstacleArea;
    if (a.softCurveHits !== b.softCurveHits) return a.softCurveHits < b.softCurveHits;
    return a.distance < b.distance;
  };

  const evaluate = (candidate: { placement: TriggerLabelPlacement; box: LabelBox }): void => {
    const { placement, box } = candidate;
    let obstacleArea = 0;
    for (const obstacle of obstacles) {
      if (!boxesOverlap(box, obstacle, gapX, gapY)) continue;
      const ox = Math.max(
        0,
        Math.min(box.x2 + gapX, obstacle.x2) - Math.max(box.x1, obstacle.x1 - gapX),
      );
      const oy = Math.max(
        0,
        Math.min(box.y2 + gapY, obstacle.y2) - Math.max(box.y1, obstacle.y1 - gapY),
      );
      obstacleArea += ox * oy;
    }
    let hardCurveHits = 0;
    for (const seg of avoidSegments) {
      if (segmentIntersectsBox(seg, box, 3, 2)) hardCurveHits += 1;
    }
    let softCurveHits = 0;
    for (const seg of softSegments) {
      if (segmentIntersectsBox(seg, box, 2, 1)) softCurveHits += 1;
    }
    const dx = tx < box.x1 ? box.x1 - tx : tx > box.x2 ? tx - box.x2 : 0;
    const dy = Math.abs(placement.y - baseY);
    const scored: ScoredCandidate = {
      placement,
      hasObstacle: obstacleArea > 0 ? 1 : 0,
      hardCurveHits,
      obstacleArea,
      softCurveHits,
      distance: dx + dy * 1.15,
    };
    if (best === null || isBetter(scored, best)) best = scored;
  };

  for (let row = 0; ; row += 1) {
    const y = baseY - row * options.rowHeightPx;
    if (y < minY) break;

    const candidates = preferEnd
      ? [
          makeCandidate(tx + 6, y, "start"),
          makeCandidate(tx - 6, y, "end"),
          ...(row >= 1 ? [makeCandidate(tx - input.widthPx / 2, y, "start")] : []),
          makeCandidate(maxX, y, "end"),
          makeCandidate(minX, y, "start"),
        ]
      : [
          makeCandidate(tx + 6, y, "start"),
          makeCandidate(tx - 6, y, "end"),
          ...(row >= 1 ? [makeCandidate(tx - input.widthPx / 2, y, "start")] : []),
          makeCandidate(minX, y, "start"),
          makeCandidate(maxX, y, "end"),
        ];

    for (const candidate of candidates) {
      evaluate(candidate);
    }
  }

  return (
    (best as ScoredCandidate | null)?.placement ??
    makeCandidate(preferEnd ? tx - 6 : tx + 6, Math.max(minY, baseY), preferEnd ? "end" : "start")
      .placement
  );
}
