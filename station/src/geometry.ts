import type { History, HistoryPoint } from "./contract.js";
import {
  componentsToWind,
  inDirectionArcs,
  meanDirectionDeg as meanOfDirections,
  windToComponents,
  type DirectionArc,
} from "@azohra/meteo.core";
import { CALM_THRESHOLD_MPS, KMH_PER_MPS, isCalm, normalizeDegrees, radians } from "./derive.js";

export type ChartFrame = {
  height: number;
  labelRow: number;
  left: number;
  plotBottom: number;
  plotTop: number;
  right: number;
  vaneLabelRow: number;
  vaneRow: number;
  valueRow: number;
  width: number;
};

export const CHART_FALLBACK_WIDTH = 360;
const CHART_AXIS_GUTTER = 46;
const CHART_RIGHT_GUTTER = 14;
export const VANE_TARGET = 13;

/* The measure-before-framing rule: build the frame at the container's
 * measured pixel width, falling back only while nothing has been measured.
 * A fixed viewBox stretched by CSS magnifies every label and stroke. */
export function measuredChartWidth(measured: number): number {
  return measured > 0 ? Math.round(measured) : CHART_FALLBACK_WIDTH;
}

export type TickAnchor = "end" | "middle" | "start";

/* Edge time labels anchor inward so the first and last never clip. */
export function tickAnchor(index: number, lastIndex: number): TickAnchor {
  return index === 0 ? "start" : index === lastIndex ? "end" : "middle";
}

export function chartFrame(width: number): ChartFrame {
  const plotHeight = width < 520 ? 76 : 116;
  const plotTop = 10;
  const plotBottom = plotTop + plotHeight;
  return {
    height: plotBottom + 64,
    labelRow: plotBottom + 58,
    left: CHART_AXIS_GUTTER,
    plotBottom,
    plotTop,
    right: Math.max(CHART_AXIS_GUTTER + 40, width - CHART_RIGHT_GUTTER),
    vaneLabelRow: plotBottom + 12,
    vaneRow: plotBottom + 26,
    valueRow: plotBottom + 40,
    width,
  };
}

export type ChartScales = {
  startMs: number;
  endMs: number;
  durationMs: number;
  scaleMax: number;
  xAtMs: (ms: number) => number;
  xAt: (observedAt: string) => number;
  yAt: (speedMps: number) => number;
};

export type ChartScaleOptions = {
  niceStepMps?: number;
  floorMps?: number;
};

/* Axis defaults: 5 km/h steps, a 10 km/h floor. */
const DEFAULT_NICE_STEP_MPS = 5 / KMH_PER_MPS;
const DEFAULT_FLOOR_MPS = 10 / KMH_PER_MPS;

type ParsedTimestamps = {
  length: number;
  firstAt: string | undefined;
  lastAt: string | undefined;
  ms: Float64Array;
  monotonic: boolean;
};

const timestampCache = new WeakMap<ReadonlyArray<{ observedAt: string }>, ParsedTimestamps>();

/** Pre-parses `observedAt` ISO timestamps into a cached Float64Array of epoch ms. */
export function parsedTimestampsOf(points: ReadonlyArray<{ observedAt: string }>): {
  readonly ms: Float64Array;
  readonly monotonic: boolean;
} {
  const length = points.length;
  const firstAt = length > 0 ? points[0]?.observedAt : undefined;
  const lastAt = length > 0 ? points[length - 1]?.observedAt : undefined;
  const cached = timestampCache.get(points);
  if (
    cached !== undefined &&
    cached.length === length &&
    cached.firstAt === firstAt &&
    cached.lastAt === lastAt
  ) {
    return cached;
  }
  const ms = new Float64Array(length);
  let monotonic = true;
  let previous = Number.NEGATIVE_INFINITY;
  for (let index = 0; index < length; index += 1) {
    const value = Date.parse((points[index] as { observedAt: string }).observedAt);
    ms[index] = value;
    if (!Number.isFinite(value) || value < previous) monotonic = false;
    previous = value;
  }
  const entry: ParsedTimestamps = { length, firstAt, lastAt, ms, monotonic };
  timestampCache.set(points, entry);
  return entry;
}

function lowerBoundFloat64(values: Float64Array, target: number): number {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if ((values[mid] as number) < target) low = mid + 1;
    else high = mid;
  }
  return low;
}

function upperBoundFloat64(values: Float64Array, target: number): number {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if ((values[mid] as number) <= target) low = mid + 1;
    else high = mid;
  }
  return low;
}

/* The chart math is written once over accessors; the history-typed forms
 * here and the sample-typed forms in samples.ts are thin bindings. */
export function chartScalesOf<P extends { observedAt: string }>(
  points: ReadonlyArray<P>,
  frame: ChartFrame,
  speedOf: (point: P) => number,
  options: ChartScaleOptions = {},
): ChartScales {
  const niceStepMps = options.niceStepMps ?? DEFAULT_NICE_STEP_MPS;
  const floorMps = options.floorMps ?? DEFAULT_FLOOR_MPS;
  const { ms } = parsedTimestampsOf(points);
  const startMs = ms.length > 0 ? (ms[0] as number) : 0;
  const endMs = ms.length > 0 ? (ms[ms.length - 1] as number) : startMs;
  const durationMs = Math.max(1, endMs - startMs);
  let top = 0;
  for (let index = 0; index < points.length; index += 1) {
    const speed = speedOf(points[index] as P);
    if (speed > top) top = speed;
  }
  const scaleMax = Math.max(floorMps, Math.ceil(top / niceStepMps) * niceStepMps);
  const xAtMs = (valueMs: number) =>
    frame.left + ((valueMs - startMs) / durationMs) * (frame.right - frame.left);
  return {
    startMs,
    endMs,
    durationMs,
    scaleMax,
    xAtMs,
    xAt: (observedAt) => xAtMs(Date.parse(observedAt)),
    yAt: (speedMps) =>
      frame.plotBottom - (speedMps / scaleMax) * (frame.plotBottom - frame.plotTop),
  };
}

/* Top of scale is the fastest gust, falling back to the mean where the
 * record carries none. */
export function chartScales(
  points: ReadonlyArray<HistoryPoint>,
  frame: ChartFrame,
  options: ChartScaleOptions = {},
): ChartScales {
  return chartScalesOf(points, frame, (point) => point.windGustMps ?? point.windAvgMps, options);
}

export function valueScale(
  values: ReadonlyArray<number | null>,
  frame: ChartFrame,
  options: { paddingMin: number },
): { min: number; max: number; yAt(value: number): number } {
  let low = Infinity;
  let high = -Infinity;
  for (const value of values) {
    if (value == null) continue;
    if (value < low) low = value;
    if (value > high) high = value;
  }
  if (low > high) {
    low = 0;
    high = 0;
  }
  const min = low - options.paddingMin;
  const max = high + options.paddingMin;
  return {
    min,
    max,
    yAt: (value) =>
      frame.plotBottom - ((value - min) / (max - min)) * (frame.plotBottom - frame.plotTop),
  };
}

const coordinate = (x: number, y: number) => `${x.toFixed(1)},${y.toFixed(1)}`;

export function bandPoints(
  points: ReadonlyArray<HistoryPoint>,
  scales: ChartScales,
): string | null {
  const count = points.length;
  if (count === 0) return null;
  for (let index = 0; index < count; index += 1) {
    const point = points[index] as HistoryPoint;
    if (point.windGustMps == null || point.windLullMps == null) return null;
  }
  const { ms } = parsedTimestampsOf(points);
  const coords = Array.from<string>({ length: count * 2 });
  for (let index = 0; index < count; index += 1) {
    const point = points[index] as HistoryPoint;
    const x = scales.xAtMs(ms[index] as number);
    coords[index] = coordinate(x, scales.yAt(point.windGustMps as number));
    coords[count * 2 - 1 - index] = coordinate(x, scales.yAt(point.windLullMps as number));
  }
  return coords.join(" ");
}

export function tracePointsOf<P extends { observedAt: string }>(
  points: ReadonlyArray<P>,
  scales: ChartScales,
  speedOf: (point: P) => number,
): string {
  const { ms } = parsedTimestampsOf(points);
  const coords: string[] = [];
  for (let index = 0; index < points.length; index += 1) {
    coords.push(
      coordinate(scales.xAtMs(ms[index] as number), scales.yAt(speedOf(points[index] as P))),
    );
  }
  return coords.join(" ");
}

export function averagePoints(points: ReadonlyArray<HistoryPoint>, scales: ChartScales): string {
  return tracePointsOf(points, scales, (point) => point.windAvgMps);
}

/* The circular mean over the points blowing from a known direction; null
 * when there are none. */
export function meanDirectionDegOf<P>(
  points: ReadonlyArray<P>,
  speedOf: (point: P) => number,
  directionOf: (point: P) => number | null,
): number | null {
  const blowing = points.filter((point) => !isCalm(speedOf(point)) && directionOf(point) != null);
  return meanOfDirections(blowing.map((point) => directionOf(point) as number));
}

export function meanDirectionDeg(points: ReadonlyArray<HistoryPoint>): number | null {
  return meanDirectionDegOf(
    points,
    (point) => point.windAvgMps,
    (point) => point.windDirectionDeg,
  );
}

export type WindVector = { windDirectionDeg: number | null; speedMps: number };

/* Calm is a near-zero vector; windy with no known direction is none at all. */
function hasWindVector(point: HistoryPoint): boolean {
  return isCalm(point.windAvgMps) || point.windDirectionDeg != null;
}

export function vectorMeanWind(history: ReadonlyArray<HistoryPoint>): WindVector {
  const points = history.filter(hasWindVector);
  if (points.length === 0) return { windDirectionDeg: null, speedMps: 0 };
  let u = 0;
  let v = 0;
  for (const point of points) {
    if (point.windDirectionDeg == null) continue;
    const components = windToComponents(point.windAvgMps, point.windDirectionDeg);
    u += components.uMps;
    v += components.vMps;
  }
  const mean = componentsToWind(u / points.length, v / points.length);
  return {
    windDirectionDeg: mean.speedMps < CALM_THRESHOLD_MPS ? null : mean.directionDeg,
    speedMps: mean.speedMps,
  };
}

export type Vane = {
  windAvgMps: number;
  windDirectionDeg: number | null;
  endIndex: number;
  midMs: number;
  startIndex: number;
};

/* Thins to on-chart vanes, one per bucket of points. The vane's speed is
 * the bucket's mean; its bearing is the circular mean of the blowing ones,
 * null when none of them has a known direction. */
export function thinVanesOf<P extends { observedAt: string }>(
  points: ReadonlyArray<P>,
  speedOf: (point: P) => number,
  directionOf: (point: P) => number | null,
  target: number = VANE_TARGET,
): Vane[] {
  if (points.length === 0) return [];
  const { ms } = parsedTimestampsOf(points);
  const step = Math.max(1, Math.round(points.length / target));
  const vaneCount = Math.ceil(points.length / step);
  const vanes: Vane[] = [];
  for (let index = 0; index < vaneCount; index += 1) {
    const startIndex = index * step;
    const endIndex = startIndex + step;
    const actualEnd = Math.min(endIndex, points.length);
    const window = points.slice(startIndex, actualEnd);
    let speedSum = 0;
    for (let i = startIndex; i < actualEnd; i += 1) {
      speedSum += speedOf(points[i] as P);
    }
    const first = ms[startIndex] as number;
    const last = ms[actualEnd - 1] as number;
    vanes.push({
      windAvgMps: speedSum / (actualEnd - startIndex),
      windDirectionDeg: meanDirectionDegOf(window, speedOf, directionOf),
      endIndex,
      midMs: first + (last - first) / 2,
      startIndex,
    });
  }
  return vanes;
}

export function thinVanes(
  points: ReadonlyArray<HistoryPoint>,
  target: number = VANE_TARGET,
): Vane[] {
  return thinVanesOf(
    points,
    (point) => point.windAvgMps,
    (point) => point.windDirectionDeg,
    target,
  );
}

export function vanePath(
  cx: number,
  cy: number,
  fromBearingDeg: number,
  { reach = 7, spread = 3.2 }: { reach?: number; spread?: number } = {},
): string {
  const angle = radians(fromBearingDeg + 180);
  const sin = Math.sin(angle);
  const cos = Math.cos(angle);
  const tip = [cx + sin * reach, cy - cos * reach] as const;
  const tail = [cx - sin * reach, cy + cos * reach] as const;
  const left = [
    tip[0] - sin * spread + cos * spread,
    tip[1] + cos * spread + sin * spread,
  ] as const;
  const right = [
    tip[0] - sin * spread - cos * spread,
    tip[1] + cos * spread - sin * spread,
  ] as const;
  const at = ([px, py]: readonly [number, number]) => `${px.toFixed(1)} ${py.toFixed(1)}`;
  return `M ${at(tail)} L ${at(tip)} M ${at(left)} L ${at(tip)} L ${at(right)}`;
}

export type ChartTick = { index: number; timeMs: number; x: number };

export function vaneTicks(
  vanes: ReadonlyArray<Vane>,
  scales: ChartScales,
  labelCount = 5,
): ChartTick[] {
  if (vanes.length === 0) return [];
  /* Floor 2 (the ends), ceiling 5; the caller passes what its width seats. */
  const count = Math.max(2, Math.min(5, Math.floor(labelCount)));
  return Array.from({ length: count }, (_, index) => index / (count - 1)).map((fraction, index) => {
    const vane = vanes[Math.round(fraction * (vanes.length - 1))] as Vane;
    return { index, timeMs: vane.midMs, x: scales.xAtMs(vane.midMs) };
  });
}

/* Typed on the instant alone, so history points and live samples inspect
 * through the same cursor math. */
export function nearestIndex(
  points: ReadonlyArray<{ observedAt: string }>,
  chartX: number,
  frame: ChartFrame,
  scales: ChartScales,
): number | null {
  if (points.length === 0) return null;
  const targetMs =
    scales.startMs + ((chartX - frame.left) / (frame.right - frame.left)) * scales.durationMs;
  if (!Number.isFinite(targetMs)) return 0;
  const { ms, monotonic } = parsedTimestampsOf(points);
  if (monotonic) {
    const lo = lowerBoundFloat64(ms, targetMs);
    if (lo === 0) return 0;
    let chosen: number;
    if (lo === ms.length) {
      chosen = ms.length - 1;
    } else if ((ms[lo] as number) - targetMs < targetMs - (ms[lo - 1] as number)) {
      return lo;
    } else {
      chosen = lo - 1;
    }
    /* Match strict-< tie breaking when duplicate timestamps sit at the chosen instant. */
    while (chosen > 0 && ms[chosen - 1] === ms[chosen]) chosen -= 1;
    return chosen;
  }
  let nearest = 0;
  let bestDist = Math.abs((ms[0] as number) - targetMs);
  for (let index = 1; index < ms.length; index += 1) {
    const dist = Math.abs((ms[index] as number) - targetMs);
    if (dist < bestDist) {
      bestDist = dist;
      nearest = index;
    }
  }
  return nearest;
}

export function isCalmHistory(points: ReadonlyArray<HistoryPoint>): boolean {
  return points.every((point) => isCalm(point.windGustMps ?? point.windAvgMps));
}

export function speedBand(speedMps: number, thresholdsMps: ReadonlyArray<number>): number {
  let band = 0;
  for (const bound of thresholdsMps) {
    if (speedMps < bound) return band;
    band += 1;
  }
  return band;
}

export type RoseSector = {
  bearingDeg: number;
  frequency: number;
  meanSpeedMps: number | null;
  maxGustMps: number | null;
  count: number;
  /** Non-calm records per speed band, present only when the caller passed
   * bandThresholdsMps — stacking is a judgment the consumer supplies. */
  bandCounts?: number[] | undefined;
};

export type WindRoseSummary = {
  sectors: RoseSector[];
  calmFraction: number;
  sampleCount: number;
};

export function windRose(
  points: ReadonlyArray<HistoryPoint>,
  sectorCount = 16,
  options: { bandThresholdsMps?: ReadonlyArray<number> } = {},
): WindRoseSummary {
  const sectorWidth = 360 / sectorCount;
  const bounds = options.bandThresholdsMps ?? null;
  const sectors = Array.from({ length: sectorCount }, (_, index) => ({
    bearingDeg: index * sectorWidth,
    speeds: [] as number[],
    gusts: [] as number[],
    bandCounts: bounds == null ? null : Array.from({ length: bounds.length + 1 }, () => 0),
  }));
  let calm = 0;
  let directed = 0;
  let counted = 0;
  for (const point of points) {
    counted += 1;
    if (isCalm(point.windAvgMps)) {
      calm += 1;
      continue;
    }
    if (point.windDirectionDeg == null) continue;
    directed += 1;
    const index = Math.round(normalizeDegrees(point.windDirectionDeg) / sectorWidth) % sectorCount;
    const sector = sectors[index] as (typeof sectors)[number];
    sector.speeds.push(point.windAvgMps);
    if (point.windGustMps != null) sector.gusts.push(point.windGustMps);
    if (bounds != null && sector.bandCounts != null) {
      const band = speedBand(point.windAvgMps, bounds);
      sector.bandCounts[band] = (sector.bandCounts[band] ?? 0) + 1;
    }
  }
  return {
    sampleCount: counted,
    calmFraction: counted === 0 ? 0 : calm / counted,
    sectors: sectors.map((sector) => ({
      bearingDeg: sector.bearingDeg,
      count: sector.speeds.length,
      frequency: directed === 0 ? 0 : sector.speeds.length / directed,
      meanSpeedMps:
        sector.speeds.length === 0
          ? null
          : sector.speeds.reduce((sum, speed) => sum + speed, 0) / sector.speeds.length,
      maxGustMps: sector.gusts.length === 0 ? null : Math.max(...sector.gusts),
      ...(sector.bandCounts == null ? {} : { bandCounts: sector.bandCounts }),
    })),
  };
}

export const DAILY_PATTERN_DEFAULT_SLOT_MINUTES = 180;

export type DailyPatternSlot = {
  startMinuteOfDay: number;
  sampleCount: number;
  windDirectionDeg: number | null;
  speedMps: number;
};

export function dailyPattern(
  points: ReadonlyArray<HistoryPoint>,
  options: { slotMinutes?: number; utcOffsetMinutes?: number } = {},
): DailyPatternSlot[] {
  const slotMinutes = options.slotMinutes ?? DAILY_PATTERN_DEFAULT_SLOT_MINUTES;
  if (slotMinutes <= 0 || 1440 % slotMinutes !== 0) {
    throw new Error(`dailyPattern: slotMinutes must evenly divide 1440, got ${slotMinutes}`);
  }
  const utcOffsetMinutes = options.utcOffsetMinutes ?? 0;
  const slotCount = 1440 / slotMinutes;
  const { ms } = parsedTimestampsOf(points);
  const buckets: HistoryPoint[][] = Array.from({ length: slotCount }, () => []);
  for (let index = 0; index < points.length; index += 1) {
    const point = points[index] as HistoryPoint;
    if (!hasWindVector(point)) continue;
    const minuteOfDay = floorMod(
      Math.floor((ms[index] as number) / 60_000) + utcOffsetMinutes,
      1440,
    );
    (buckets[Math.floor(minuteOfDay / slotMinutes)] as HistoryPoint[]).push(point);
  }
  return buckets.map((bucket, index) => ({
    startMinuteOfDay: index * slotMinutes,
    sampleCount: bucket.length,
    ...vectorMeanWind(bucket),
  }));
}

function floorMod(value: number, modulus: number): number {
  return ((value % modulus) + modulus) % modulus;
}

export const METEOROLOGICAL_SEASON_MONTHS: Record<
  "fall" | "spring" | "summer" | "winter",
  number[]
> = {
  winter: [12, 1, 2],
  spring: [3, 4, 5],
  summer: [6, 7, 8],
  fall: [9, 10, 11],
};

export function filterByMonth(
  points: ReadonlyArray<HistoryPoint>,
  months: ReadonlyArray<number>,
  utcOffsetMinutes = 0,
): HistoryPoint[] {
  const wanted = new Set(months);
  const { ms } = parsedTimestampsOf(points);
  const offsetMs = utcOffsetMinutes * 60_000;
  return points.filter((_, index) =>
    wanted.has(new Date((ms[index] as number) + offsetMs).getUTCMonth() + 1),
  );
}

export function filterByTimeOfDay(
  points: ReadonlyArray<HistoryPoint>,
  fromMinute: number,
  toMinute: number,
  utcOffsetMinutes = 0,
): HistoryPoint[] {
  const wraps = fromMinute > toMinute;
  const { ms } = parsedTimestampsOf(points);
  return points.filter((_, index) => {
    const minute = floorMod(Math.floor((ms[index] as number) / 60_000) + utcOffsetMinutes, 1440);
    return wraps
      ? minute >= fromMinute || minute < toMinute
      : minute >= fromMinute && minute < toMinute;
  });
}

/** The share of non-calm history with a known direction blowing from inside
 * the consumer's arcs; null when there is none. */
export function favorableShare(
  points: ReadonlyArray<HistoryPoint>,
  arcs: ReadonlyArray<DirectionArc>,
): number | null {
  let blowing = 0;
  let favorable = 0;
  for (const point of points) {
    if (isCalm(point.windAvgMps) || point.windDirectionDeg == null) continue;
    blowing += 1;
    if (inDirectionArcs(point.windDirectionDeg, arcs)) favorable += 1;
  }
  return blowing === 0 ? null : favorable / blowing;
}

export type HistoryCoverage = {
  actualCount: number;
  expectedCount: number;
  ratio: number;
};

/** Coverage of a requested window: points held against the count the period
 * implies for [fromMs, toMs). Expected comes from the request, never from the
 * first-to-last point span, so leading and trailing dropouts lower the ratio
 * instead of hiding. */
export function historyCoverage(
  points: ReadonlyArray<HistoryPoint>,
  periodMinutes: number,
  fromMs: number,
  toMs: number,
): HistoryCoverage {
  const expectedCount = Math.max(0, Math.floor((toMs - fromMs) / (periodMinutes * 60_000)));
  const { ms } = parsedTimestampsOf(points);
  let actualCount = 0;
  for (let index = 0; index < ms.length; index += 1) {
    const observedMs = ms[index] as number;
    if (observedMs >= fromMs && observedMs < toMs) actualCount += 1;
  }
  return {
    actualCount,
    expectedCount,
    ratio: expectedCount === 0 ? 0 : actualCount / expectedCount,
  };
}

export const HISTORY_GAP_TOLERANCE_FACTOR = 2.5;

export function historyGaps(
  history: History,
  toleranceFactor = HISTORY_GAP_TOLERANCE_FACTOR,
): Array<[number, number]> {
  const gaps: Array<[number, number]> = [];
  const { ms } = parsedTimestampsOf(history.points);
  const limit = history.periodMinutes * 60_000 * toleranceFactor;
  for (let index = 1; index < ms.length; index += 1) {
    const previous = ms[index - 1] as number;
    const current = ms[index] as number;
    if (current - previous > limit) gaps.push([previous, current]);
  }
  return gaps;
}

export const CHART_WIDE_PLOT_HEIGHT = 160;
export const CHART_WIDE_PLOT_MIN_WIDTH = 520;

export function stretchFrame(frame: ChartFrame, plotHeight: number): ChartFrame {
  const delta = plotHeight - (frame.plotBottom - frame.plotTop);
  if (delta === 0) return frame;
  return {
    ...frame,
    height: frame.height + delta,
    labelRow: frame.labelRow + delta,
    plotBottom: frame.plotBottom + delta,
    vaneLabelRow: frame.vaneLabelRow + delta,
    vaneRow: frame.vaneRow + delta,
    valueRow: frame.valueRow + delta,
  };
}

export type TrendSeries = "temperature" | "pressure";

export function trendValueOf(point: HistoryPoint, series: TrendSeries): number | null {
  return series === "temperature" ? point.temperatureC : (point.seaLevelPressureHpa ?? null);
}

export function trendSeriesPad(series: TrendSeries): number {
  return series === "temperature" ? 1 : 2;
}

export type TrendRun = { startedAt: string; samples: Array<readonly [number, number]> };

export function trendRuns(
  points: ReadonlyArray<HistoryPoint>,
  series: TrendSeries,
  periodMinutes: number,
): TrendRun[] {
  const gapLimitMs = periodMinutes * 60_000 * HISTORY_GAP_TOLERANCE_FACTOR;
  const { ms: timestamps } = parsedTimestampsOf(points);
  const runs: TrendRun[] = [];
  let run: TrendRun | null = null;
  let previousMs = Number.NEGATIVE_INFINITY;
  for (let index = 0; index < points.length; index += 1) {
    const point = points[index] as HistoryPoint;
    const value = trendValueOf(point, series);
    const ms = timestamps[index] as number;
    if ((value == null || ms - previousMs > gapLimitMs) && run != null) {
      runs.push(run);
      run = null;
    }
    if (value != null) {
      run ??= { startedAt: point.observedAt, samples: [] };
      run.samples.push([ms, value] as const);
    }
    previousMs = ms;
  }
  if (run != null) runs.push(run);
  return runs;
}

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

export function windowPoints(
  points: ReadonlyArray<HistoryPoint>,
  hours?: number,
): ReadonlyArray<HistoryPoint> {
  if (hours == null || points.length === 0) return points;
  const { ms, monotonic } = parsedTimestampsOf(points);
  const lastMs = ms[points.length - 1] as number;
  const cutoffMs = lastMs - hours * HOUR_MS;
  if (monotonic) {
    const start = lowerBoundFloat64(ms, cutoffMs);
    return start === 0 ? points : points.slice(start);
  }
  return points.filter((_, index) => (ms[index] as number) >= cutoffMs);
}

export function compareWindow(
  points: ReadonlyArray<HistoryPoint>,
  offsetDays: number,
  windowHours?: number,
): HistoryPoint[] | null {
  const displayed = windowPoints(points, windowHours);
  if (displayed.length === 0) return null;
  const displayedMs = parsedTimestampsOf(displayed).ms;
  const shiftMs = offsetDays * DAY_MS;
  const startMs = (displayedMs[0] as number) - shiftMs;
  const endMs = (displayedMs[displayed.length - 1] as number) - shiftMs;
  const { ms, monotonic } = parsedTimestampsOf(points);
  let window: HistoryPoint[];
  if (monotonic) {
    const lo = lowerBoundFloat64(ms, startMs);
    const hi = upperBoundFloat64(ms, endMs);
    if (lo >= hi) return null;
    window = points.slice(lo, hi);
  } else {
    window = points.filter((_, index) => {
      const value = ms[index] as number;
      return value >= startMs && value <= endMs;
    });
    if (window.length === 0) return null;
  }
  const firstMs = ms[0] as number;
  const lastMs = ms[points.length - 1] as number;
  const averagePeriodMs = points.length > 1 ? (lastMs - firstMs) / (points.length - 1) : 0;
  const tolerance = averagePeriodMs * HISTORY_GAP_TOLERANCE_FACTOR;
  const windowMs = parsedTimestampsOf(window).ms;
  const matchedStartMs = windowMs[0] as number;
  const matchedEndMs = windowMs[window.length - 1] as number;
  if (matchedStartMs - startMs > tolerance || endMs - matchedEndMs > tolerance) return null;
  return window;
}

export function compareTracePoints(
  comparePoints: ReadonlyArray<HistoryPoint>,
  scales: ChartScales,
  offsetDays: number,
): string {
  const shiftMs = offsetDays * DAY_MS;
  const { ms } = parsedTimestampsOf(comparePoints);
  const coords: string[] = [];
  for (let index = 0; index < comparePoints.length; index += 1) {
    coords.push(
      coordinate(
        scales.xAtMs((ms[index] as number) + shiftMs),
        scales.yAt((comparePoints[index] as HistoryPoint).windAvgMps),
      ),
    );
  }
  return coords.join(" ");
}
