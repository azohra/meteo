import type { CompareBoardRow, CompareBoardScene } from "./types.js";

/** Minimum SVG width in px for the 7-column tabular layout; narrower viewports switch to stacked per-model cards with zero horizontal scroll. */
export const COMPARE_BOARD_MIN_WIDTH = 760;

/** Minimum SVG width in px for the narrow stacked-card layout. */
export const COMPARE_BOARD_STACKED_MIN_WIDTH = 280;

/** Shared layout geometry for the reference SVG compare board and its hit-tester. */
export const COMPARE_BOARD_LAYOUT = {
  mode: "table" as const,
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

export interface CompareBoardColumnRect {
  readonly x: number;
  readonly w: number;
}

export interface CompareBoardLayout {
  readonly mode: "table" | "stacked";
  readonly pad: number;
  readonly headHeight: number;
  readonly rowHeight: number;
  readonly laneTop: number;
  readonly laneHeight: number;
  readonly barTop: number;
  readonly barHeight: number;
  readonly limitHeight: number;
  readonly limitTops: Readonly<{ surfaceWind: number; gust: number; bandWind: number }>;
  readonly cols: Readonly<Record<CompareBoardColumnKey, CompareBoardColumnRect>>;
  readonly width: number;
}

/**
 * Resolves compare-board column geometry for an optional target width in px.
 * Omitting `widthPx` returns the canonical `COMPARE_BOARD_LAYOUT` (`1012px`).
 * Targets below `COMPARE_BOARD_MIN_WIDTH` switch to a stacked per-model card
 * layout that fits the container width with zero horizontal scrolling and full
 * 1:1 text legibility; wider targets expand the timeline lane and columns.
 */
export function compareBoardLayout(widthPx?: number): CompareBoardLayout {
  if (widthPx === undefined || !Number.isFinite(widthPx) || widthPx <= 0) {
    return COMPARE_BOARD_LAYOUT;
  }
  const floored = Math.floor(widthPx);
  if (floored < COMPARE_BOARD_MIN_WIDTH) {
    const width = Math.max(COMPARE_BOARD_STACKED_MIN_WIDTH, floored);
    const pad = COMPARE_BOARD_LAYOUT.pad;
    const inner = width - 2 * pad;
    const colGap = 8;
    const launchW = Math.round((inner - 2 * colGap) * 0.43);
    const gustW = Math.round((inner - 2 * colGap) * 0.22);
    const aloftW = inner - 2 * colGap - launchW - gustW;
    const launchX = pad;
    const gustX = launchX + launchW + colGap;
    const aloftX = gustX + gustW + colGap;
    const topW = launchW;
    const stormsX = gustX;
    const stormsW = inner - topW - colGap;
    return {
      mode: "stacked",
      pad,
      headHeight: 24,
      rowHeight: 136,
      laneTop: 26,
      laneHeight: 30,
      barTop: 30,
      barHeight: 9,
      limitHeight: 4,
      limitTops: { surfaceWind: 41, gust: 46, bandWind: 51 },
      cols: {
        model: { x: pad, w: inner },
        lane: { x: pad, w: inner },
        launch: { x: launchX, w: launchW },
        gust: { x: gustX, w: gustW },
        aloft: { x: aloftX, w: aloftW },
        top: { x: pad, w: topW },
        storms: { x: stormsX, w: stormsW },
      },
      width,
    };
  }
  const target = floored;
  const delta = target - COMPARE_BOARD_LAYOUT.width;
  if (delta === 0) return COMPARE_BOARD_LAYOUT;

  const base = COMPARE_BOARD_LAYOUT.cols;
  let modelW: number = base.model.w;
  let laneW: number = base.lane.w;
  let launchW: number = base.launch.w;
  let gustW: number = base.gust.w;
  let aloftW: number = base.aloft.w;
  let topW: number = base.top.w;
  let stormsW: number = base.storms.w;

  if (delta < 0) {
    // Proportionally compact columns across the 1012 -> 760 span so tablet/narrow
    // widths stay balanced without crushing the timeline lane alone.
    const maxShrink = COMPARE_BOARD_LAYOUT.width - COMPARE_BOARD_MIN_WIDTH;
    const t = Math.min(1, -delta / maxShrink);
    const shrinkModel = Math.round(24 * t);
    const shrinkLaunch = Math.round(28 * t);
    const shrinkGust = Math.round(10 * t);
    const shrinkAloft = Math.round(18 * t);
    const shrinkTop = Math.round(16 * t);
    const shrinkStorms = Math.round(28 * t);
    const shrinkLane =
      -delta - (shrinkModel + shrinkLaunch + shrinkGust + shrinkAloft + shrinkTop + shrinkStorms);
    modelW -= shrinkModel;
    laneW -= shrinkLane;
    launchW -= shrinkLaunch;
    gustW -= shrinkGust;
    aloftW -= shrinkAloft;
    topW -= shrinkTop;
    stormsW -= shrinkStorms;
  } else {
    const extraModel = Math.round(delta * 0.14);
    const extraLaunch = Math.round(delta * 0.12);
    const extraGust = Math.round(delta * 0.04);
    const extraAloft = Math.round(delta * 0.08);
    const extraTop = Math.round(delta * 0.06);
    const extraStorms = Math.round(delta * 0.06);
    const extraLane =
      delta - (extraModel + extraLaunch + extraGust + extraAloft + extraTop + extraStorms);
    modelW += extraModel;
    laneW += extraLane;
    launchW += extraLaunch;
    gustW += extraGust;
    aloftW += extraAloft;
    topW += extraTop;
    stormsW += extraStorms;
  }

  const pad = COMPARE_BOARD_LAYOUT.pad;
  const modelX = pad;
  const laneX = modelX + modelW + 8;
  const launchX = laneX + laneW + 12;
  const gustX = launchX + launchW + 12;
  const aloftX = gustX + gustW + 12;
  const topX = aloftX + aloftW + 12;
  const stormsX = topX + topW + 12;

  return {
    ...COMPARE_BOARD_LAYOUT,
    cols: {
      model: { x: modelX, w: modelW },
      lane: { x: laneX, w: laneW },
      launch: { x: launchX, w: launchW },
      gust: { x: gustX, w: gustW },
      aloft: { x: aloftX, w: aloftW },
      top: { x: topX, w: topW },
      storms: { x: stormsX, w: stormsW },
    },
    width: stormsX + stormsW + pad,
  };
}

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

/** Total SVG dimensions for a compare-board scene under `compareBoardLayout(options?.widthPx)`. */
export function compareBoardDimensions(
  scene: CompareBoardScene,
  options?: { widthPx?: number },
): {
  width: number;
  height: number;
} {
  const layout = compareBoardLayout(options?.widthPx);
  return {
    width: layout.width,
    height: layout.headHeight + scene.rows.length * layout.rowHeight + layout.pad,
  };
}

/** Maps client pointer coordinates against the mount rect into compare-board scene space. */
export function compareBoardClientPointToScene(
  scene: CompareBoardScene,
  rect: CompareBoardMountRect,
  clientX: number,
  clientY: number,
  options?: { widthPx?: number },
): { x: number; y: number } | null {
  if (rect.width === 0 || rect.height === 0) return null;
  const { width, height } = compareBoardDimensions(scene, options);
  return {
    x: ((clientX - rect.left) / rect.width) * width,
    y: ((clientY - rect.top) / rect.height) * height,
  };
}

const COLUMN_ORDER: ReadonlyArray<CompareBoardColumnKey> = [
  "model",
  "lane",
  "launch",
  "gust",
  "aloft",
  "top",
  "storms",
];

/** Hit-tests `(x, y)` in scene coordinates against compare-board rows and columns. */
export function compareBoardHitTest(
  scene: CompareBoardScene,
  x: number,
  y: number,
  options?: { widthPx?: number },
): CompareBoardHit | null {
  if (scene.rows.length === 0) return null;
  const layout = compareBoardLayout(options?.widthPx);
  const bodyTop = layout.headHeight;
  const bodyBottom = bodyTop + scene.rows.length * layout.rowHeight;
  if (y < bodyTop || y >= bodyBottom) return null;
  const rowIndex = Math.floor((y - bodyTop) / layout.rowHeight);
  const row = scene.rows[rowIndex];
  if (row === undefined) return null;

  if (layout.mode === "stacked") {
    if (x < 0 || x >= layout.width) return null;
    const dy = y - (bodyTop + rowIndex * layout.rowHeight);
    if (dy < layout.laneTop) {
      return { rowIndex, row, column: "model", laneFraction: null, timeMs: null };
    }
    if (dy < layout.laneTop + layout.laneHeight) {
      const lane = layout.cols.lane;
      const laneFraction = Math.min(1, Math.max(0, (x - lane.x) / lane.w));
      const timeMs = scene.axis.startMs + laneFraction * (scene.axis.endMs - scene.axis.startMs);
      return { rowIndex, row, column: "lane", laneFraction, timeMs };
    }
    if (dy < 103) {
      const col: CompareBoardColumnKey =
        x < layout.cols.gust.x ? "launch" : x < layout.cols.aloft.x ? "gust" : "aloft";
      return { rowIndex, row, column: col, laneFraction: null, timeMs: null };
    }
    const col: CompareBoardColumnKey = x < layout.cols.storms.x ? "top" : "storms";
    return { rowIndex, row, column: col, laneFraction: null, timeMs: null };
  }

  let column: CompareBoardColumnKey | null = null;
  for (let i = 0; i < COLUMN_ORDER.length; i += 1) {
    const key = COLUMN_ORDER[i];
    const col = layout.cols[key];
    const nextX = i + 1 < COLUMN_ORDER.length ? layout.cols[COLUMN_ORDER[i + 1]].x : layout.width;
    if (x >= col.x && x < nextX) {
      column = key;
      break;
    }
  }
  if (column === null) return null;

  if (column === "lane") {
    const lane = layout.cols.lane;
    const laneFraction = Math.min(1, Math.max(0, (x - lane.x) / lane.w));
    const timeMs = scene.axis.startMs + laneFraction * (scene.axis.endMs - scene.axis.startMs);
    return { rowIndex, row, column, laneFraction, timeMs };
  }
  return { rowIndex, row, column, laneFraction: null, timeMs: null };
}
