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
}

const LABEL_ASCENT_PX = 10;
const LABEL_DESCENT_PX = 3;

export function boxesOverlap(a: LabelBox, b: LabelBox, padX = 0, padY = 0): boolean {
  return a.x1 < b.x2 + padX && a.x2 + padX > b.x1 && a.y1 < b.y2 + padY && a.y2 + padY > b.y1;
}

/**
 * Places the trigger-temperature (`Tc`) label inside the sounding plot without
 * overlapping any trace identity label, altitude mark label, or the trigger
 * marker triangle itself. Starts beside the marker on the base row and climbs
 * upward row-by-row until a clear slot is found.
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
  const tx = Math.min(maxX, Math.max(minX, input.markerX));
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

  let fallback: TriggerLabelPlacement = makeCandidate(
    preferEnd ? tx - 6 : tx + 6,
    Math.max(minY, options.plotBottom - options.baseOffsetPx),
    preferEnd ? "end" : "start",
  ).placement;
  let bestOverlapArea = Number.POSITIVE_INFINITY;

  const testCandidates = (
    candidates: ReadonlyArray<{ placement: TriggerLabelPlacement; box: LabelBox }>,
  ): TriggerLabelPlacement | null => {
    for (const candidate of candidates) {
      const collides = obstacles.some((obstacle) =>
        boxesOverlap(candidate.box, obstacle, gapX, gapY),
      );
      if (!collides) return candidate.placement;

      let overlapArea = 0;
      for (const obstacle of obstacles) {
        const ox = Math.max(
          0,
          Math.min(candidate.box.x2 + gapX, obstacle.x2) -
            Math.max(candidate.box.x1, obstacle.x1 - gapX),
        );
        const oy = Math.max(
          0,
          Math.min(candidate.box.y2 + gapY, obstacle.y2) -
            Math.max(candidate.box.y1, obstacle.y1 - gapY),
        );
        overlapArea += ox * oy;
      }
      if (overlapArea < bestOverlapArea) {
        bestOverlapArea = overlapArea;
        fallback = candidate.placement;
      }
    }
    return null;
  };

  // Pass 1: test near-marker candidates (tx ± 6) across rows 0..2 BEFORE
  // falling back to opposite-edge minX/maxX so Tc stays beside its triangle.
  for (let row = 0; row <= 2; row += 1) {
    const y = options.plotBottom - options.baseOffsetPx - row * options.rowHeightPx;
    if (y < minY) break;
    const near = preferEnd
      ? [makeCandidate(tx - 6, y, "end"), makeCandidate(tx + 6, y, "start")]
      : [makeCandidate(tx + 6, y, "start"), makeCandidate(tx - 6, y, "end")];
    const hit = testCandidates(near);
    if (hit !== null) return hit;
  }

  // Pass 2: full search across all rows including opposite-edge fallbacks.
  for (let row = 0; ; row += 1) {
    const y = options.plotBottom - options.baseOffsetPx - row * options.rowHeightPx;
    if (y < minY) break;

    const candidates = preferEnd
      ? [
          makeCandidate(tx - 6, y, "end"),
          makeCandidate(tx + 6, y, "start"),
          makeCandidate(maxX, y, "end"),
          makeCandidate(minX, y, "start"),
        ]
      : [
          makeCandidate(tx + 6, y, "start"),
          makeCandidate(tx - 6, y, "end"),
          makeCandidate(maxX, y, "end"),
          makeCandidate(minX, y, "start"),
        ];

    const hit = testCandidates(candidates);
    if (hit !== null) return hit;
  }

  return fallback;
}
