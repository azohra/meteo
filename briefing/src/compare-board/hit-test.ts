import type { CompareBoardRow, CompareBoardScene } from "./types.js";

/** Shared layout geometry for the reference SVG compare board and its hit-tester. */
export const COMPARE_BOARD_LAYOUT = {
  pad: 12,
  headHeight: 30,
  rowHeight: 52,
  laneTop: 8,
  laneHeight: 34,
  barTop: 12,
  barHeight: 10,
  limitHeight: 4,
  limitTops: { surfaceWind: 25, gust: 30, bandWind: 35 },
  cols: {
    model: { x: 12, w: 132 },
    lane: { x: 152, w: 260 },
    launch: { x: 424, w: 140 },
    gust: { x: 576, w: 68 },
    aloft: { x: 656, w: 100 },
    top: { x: 768, w: 88 },
    storms: { x: 868, w: 132 },
  },
  width: 868 + 132 + 12,
} as const;

export type CompareBoardColumnKey =
  | "model"
  | "lane"
  | "launch"
  | "gust"
  | "aloft"
  | "top"
  | "storms";

export interface CompareBoardMountRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface CompareBoardHit {
  rowIndex: number;
  row: CompareBoardRow;
  column: CompareBoardColumnKey;
  /** Fraction `0..1` along the timeline lane when `column === "lane"`, otherwise null. */
  laneFraction: number | null;
  /** Interpolated UTC epoch ms along the day axis when `column === "lane"`, otherwise null. */
  timeMs: number | null;
}

/** Total SVG dimensions for a compare-board scene under `COMPARE_BOARD_LAYOUT`. */
export function compareBoardDimensions(scene: CompareBoardScene): {
  width: number;
  height: number;
} {
  return {
    width: COMPARE_BOARD_LAYOUT.width,
    height:
      COMPARE_BOARD_LAYOUT.headHeight +
      scene.rows.length * COMPARE_BOARD_LAYOUT.rowHeight +
      COMPARE_BOARD_LAYOUT.pad,
  };
}

/** Maps client pointer coordinates against the mount rect into compare-board scene space. */
export function compareBoardClientPointToScene(
  scene: CompareBoardScene,
  rect: CompareBoardMountRect,
  clientX: number,
  clientY: number,
): { x: number; y: number } | null {
  if (rect.width === 0 || rect.height === 0) return null;
  const { width, height } = compareBoardDimensions(scene);
  return {
    x: ((clientX - rect.left) / rect.width) * width,
    y: ((clientY - rect.top) / rect.height) * height,
  };
}

const COLUMN_ENTRIES: ReadonlyArray<{ key: CompareBoardColumnKey; x: number; w: number }> = [
  { key: "model", ...COMPARE_BOARD_LAYOUT.cols.model },
  { key: "lane", ...COMPARE_BOARD_LAYOUT.cols.lane },
  { key: "launch", ...COMPARE_BOARD_LAYOUT.cols.launch },
  { key: "gust", ...COMPARE_BOARD_LAYOUT.cols.gust },
  { key: "aloft", ...COMPARE_BOARD_LAYOUT.cols.aloft },
  { key: "top", ...COMPARE_BOARD_LAYOUT.cols.top },
  { key: "storms", ...COMPARE_BOARD_LAYOUT.cols.storms },
];

/** Hit-tests `(x, y)` in scene coordinates against compare-board rows and columns. */
export function compareBoardHitTest(
  scene: CompareBoardScene,
  x: number,
  y: number,
): CompareBoardHit | null {
  if (scene.rows.length === 0) return null;
  const bodyTop = COMPARE_BOARD_LAYOUT.headHeight;
  const bodyBottom = bodyTop + scene.rows.length * COMPARE_BOARD_LAYOUT.rowHeight;
  if (y < bodyTop || y >= bodyBottom) return null;
  const rowIndex = Math.floor((y - bodyTop) / COMPARE_BOARD_LAYOUT.rowHeight);
  const row = scene.rows[rowIndex];
  if (row === undefined) return null;

  let column: CompareBoardColumnKey | null = null;
  for (let i = 0; i < COLUMN_ENTRIES.length; i += 1) {
    const col = COLUMN_ENTRIES[i];
    const nextX =
      i + 1 < COLUMN_ENTRIES.length ? COLUMN_ENTRIES[i + 1].x : COMPARE_BOARD_LAYOUT.width;
    if (x >= col.x && x < nextX) {
      column = col.key;
      break;
    }
  }
  if (column === null) return null;

  if (column === "lane") {
    const lane = COMPARE_BOARD_LAYOUT.cols.lane;
    const laneFraction = Math.min(1, Math.max(0, (x - lane.x) / lane.w));
    const timeMs = scene.axis.startMs + laneFraction * (scene.axis.endMs - scene.axis.startMs);
    return { rowIndex, row, column, laneFraction, timeMs };
  }
  return { rowIndex, row, column, laneFraction: null, timeMs: null };
}
