import { normalizeDegrees, solarEventsForDate, type DirectionArc } from "@azohra/meteo.core";
import type { ForecastHour, SiteContext, SiteContextEntry, SiteForecast } from "../../contract.js";
import { ensureTimeZone, localDateKey, localIsoMinute } from "../../derive/day-window.js";
import { p50 } from "../../derive/ensemble.js";
import type { AnalyzeThresholds, WindCeilings } from "../vocabulary.js";

/** Timestamp cited by a finding: UTC `validAt` paired with its local clock reading in the analysis timezone. */
export interface CitedInstant {
  validAt: string;
  /** Local timestamp formatted as YYYY-MM-DDTHH:MM (24-hour clock, minute precision) for machine consumption; format for display downstream. */
  local: string;
}

/** Local calendar date key (YYYY-MM-DD) in the analysis `timeZone`. */
export type LocalDayKey = string;

/** Per-analysis context shared across extractors. */
export interface Context {
  profile: SiteForecast;
  timeZone: string;
  deterministic: boolean;
  /** Leading cadence in hours (for display only). Use `steps` for spacing calculations because documents can change cadence mid-horizon. */
  stepHours: number;
  /** Per-hour spacing intervals at the document's actual cadence. */
  steps: HourSteps;
  /** Fast lookup from `validAt` to the corresponding `ForecastHour`. */
  hourByValidAt: Map<string, ForecastHour>;
  /** Supplied launch elevation in metres MSL (`AnalyzeOptions.launch` or `siteContext`), or null if omitted. */
  launchElevationM: number | null;
  /** Launch elevation in metres MSL, falling back to `profile.site.modelElevationM`. */
  launchReferenceM: number;
  /** Optional explicit launch-wind arcs supplied by the caller. */
  launchWindows?: ReadonlyArray<DirectionArc> | null;
  /** Optional resolved ground-truth entry for this site. */
  siteContextEntry?: SiteContextEntry | null;
  cite: (validAt: string) => CitedInstant;
  thresholds: AnalyzeThresholds;
  /** Supplied wind limits; when omitted, `windExceedance` emits no findings. */
  windCeilings?: WindCeilings;
}

/**
 * Per-hour spacing aligned with `profile.hours` under the covered-span
 * convention: each published step covers the interval from its timestamp to
 * the next published sample (`after[i]`), with the last sample mirroring its
 * preceding gap.
 */
export interface HourSteps {
  /** Hours from the previous published sample to hour i; the first hour mirrors its forward gap (1 for single-hour documents). */
  before: number[];
  /** Hours from hour i to the next published sample (the covered span); the last hour mirrors its preceding gap (1 for single-hour documents). */
  after: number[];
  /** Widest gap in hours between adjacent samples; 1 for documents with fewer than two hours. */
  maxStepHours: number;
  /** Map from `validAt` to hour index in `profile.hours`. */
  indexOf: Map<string, number>;
}

export function hourStepsOf(profile: SiteForecast): HourSteps {
  const n = profile.hours.length;
  const indexOf = new Map(profile.hours.map((hour, index) => [hour.validAt, index]));
  if (n < 2) {
    return { before: n ? [1] : [], after: n ? [1] : [], maxStepHours: 1, indexOf };
  }
  const times = profile.hours.map((hour) => Date.parse(hour.validAt));
  const gaps: number[] = [];
  for (let i = 1; i < n; i += 1) {
    gaps.push(Math.max(1, Math.round((times[i] - times[i - 1]) / 3_600_000)));
  }
  const before = [gaps[0], ...gaps];
  const after = [...gaps, gaps[gaps.length - 1]];
  return { before, after, maxStepHours: Math.max(...gaps), indexOf };
}

/** Forecast lead time in hours from `referenceTime` to `validAt`, rounded to one decimal place. */
export function leadHoursTo(referenceTime: string, validAt: string): number {
  return round1((Date.parse(validAt) - Date.parse(referenceTime)) / 3_600_000);
}

/** Leading cadence in hours between the first two forecast hours (see `Context.stepHours`). */
export function stepHoursOf(profile: SiteForecast): number {
  if (profile.hours.length < 2) return 1;
  const first = Date.parse(profile.hours[0].validAt);
  const second = Date.parse(profile.hours[1].validAt);
  return Math.max(1, Math.round((second - first) / 3_600_000));
}

export function citedInstantFactory(timeZone: string): (validAt: string) => CitedInstant {
  ensureTimeZone(timeZone);
  return (validAt: string) => ({
    validAt,
    local: localIsoMinute(validAt, timeZone),
  });
}

/** Rounds to one decimal place (contract precision for altitude and distance values in metres). */
export function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/** Rounds to two decimal places (contract precision for speed values in m/s). */
export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Rounds a compass bearing to integer degrees in [0, 359] — never emits 360 or -0. */
export function roundDirectionDeg(degrees: number): number {
  const rounded = normalizeDegrees(Math.round(degrees));
  return rounded === 0 ? 0 : rounded;
}

/** Groups chronological items by local calendar day, preserving first-encounter day and item order. */
export function groupByDayMap<T>(
  items: readonly T[],
  validAtOf: (item: T) => string,
  timeZone: string,
): Map<LocalDayKey, T[]> {
  const byDay = new Map<LocalDayKey, T[]>();
  for (const item of items) {
    const day = localDateKey(validAtOf(item), timeZone);
    const bucket = byDay.get(day);
    if (bucket) bucket.push(item);
    else byDay.set(day, [item]);
  }
  return byDay;
}

/** Collects thermal-window evidence hour timestamps keyed by window day. */
export function windowHoursByDayMap(
  windows: ReadonlyArray<{ day: LocalDayKey; evidence: { hours: readonly string[] } }>,
): Map<LocalDayKey, string[]> {
  const byDay = new Map<LocalDayKey, string[]>();
  for (const window of windows) {
    const bucket = byDay.get(window.day);
    if (bucket) bucket.push(...window.evidence.hours);
    else byDay.set(window.day, [...window.evidence.hours]);
  }
  return byDay;
}

export interface ClimbBandLevelSample {
  heightM: number;
  windSpeedMps: number;
  windDirectionDeg: number | null;
  pressureHpa: number | null;
}

/**
 * Levels inside the unified climb band `[launchReferenceM - bandMarginM, usableLiftTopM + bandMarginM]`,
 * sorted ascending by height. Shared by `windSummary`, `windExceedance`, `windDirection`, and `bandShear`
 * so all four evaluate the exact same altitude slab. Null when `usableLiftTopM` is absent.
 */
export function climbBandLevels(
  hour: ForecastHour,
  launchReferenceM: number,
  bandMarginM: number,
): ClimbBandLevelSample[] | null {
  const top = p50(hour.derived.usableLiftTopM);
  if (top === null) return null;
  const lowM = launchReferenceM - bandMarginM;
  const highM = top + bandMarginM;
  const levels: ClimbBandLevelSample[] = [];
  for (const level of hour.levels) {
    const heightM = p50(level.heightM);
    const windSpeedMps = p50(level.windSpeedMps);
    if (heightM === null || windSpeedMps === null) continue;
    if (heightM < lowM || heightM > highM) continue;
    levels.push({
      heightM,
      windSpeedMps,
      windDirectionDeg: p50(level.windDirectionDeg),
      pressureHpa: p50(level.pressureHpa),
    });
  }
  levels.sort((a, b) => a.heightM - b.heightM);
  return levels;
}

/** Resolves a `SiteContext` document or single `SiteContextEntry` for one site slug. */
export function resolveSiteContextEntry(
  siteContext: SiteContext | SiteContextEntry | null | undefined,
  siteId: string,
): SiteContextEntry | null {
  if (!siteContext) return null;
  if ("sites" in siteContext) {
    return siteContext.sites[siteId] ?? null;
  }
  return siteContext;
}

const TWILIGHT_BUFFER_MS = 30 * 60_000;

/**
 * Returns a cached predicate checking whether a forecast hour falls within
 * civil daylight / flying hours (sunrise − 30 min to sunset + 30 min) for its
 * local day. Falls back to `true` when polar solar bounds are unavailable.
 */
export function createDaylightChecker(
  latitude: number,
  longitude: number,
): (validAt: string, day: LocalDayKey) => boolean {
  const boundsByDay = new Map<LocalDayKey, { startMs: number; endMs: number } | null>();
  return (validAt, day) => {
    let bounds = boundsByDay.get(day);
    if (bounds === undefined) {
      const events = solarEventsForDate(day, latitude, longitude);
      bounds =
        events === null
          ? null
          : {
              startMs: events.sunrise.getTime() - TWILIGHT_BUFFER_MS,
              endMs: events.sunset.getTime() + TWILIGHT_BUFFER_MS,
            };
      boundsByDay.set(day, bounds);
    }
    if (bounds === null) return true;
    const ms = Date.parse(validAt);
    return ms >= bounds.startMs && ms <= bounds.endMs;
  };
}

export interface ResolvedLaunchArcs {
  arcs: DirectionArc[];
  source: "launchWindows" | "siteContextAspect";
  lowConfidenceAspect: boolean;
}

/**
 * Resolves acceptable launch-wind arcs from explicit `launchWindows` or, when
 * omitted, a symmetric ±`aspectHalfWidthDeg` arc centered on `siteContext.terrain.aspectDeg`.
 */
export function resolveLaunchArcs(
  launchWindows: ReadonlyArray<DirectionArc> | null | undefined,
  siteContextEntry: SiteContextEntry | null | undefined,
  aspectHalfWidthDeg: number,
): ResolvedLaunchArcs | null {
  if (launchWindows && launchWindows.length > 0) {
    return {
      arcs: launchWindows.map((arc) => ({ fromDeg: arc.fromDeg, toDeg: arc.toDeg })),
      source: "launchWindows",
      lowConfidenceAspect: false,
    };
  }
  if (!siteContextEntry) return null;
  const aspect = siteContextEntry.terrain.aspectDeg;
  const relief1km =
    siteContextEntry.terrain.relief.find((disc) => disc.radiusKm <= 1.5) ??
    siteContextEntry.terrain.relief[0];
  return {
    arcs: [
      {
        fromDeg: normalizeDegrees(aspect - aspectHalfWidthDeg),
        toDeg: normalizeDegrees(aspect + aspectHalfWidthDeg),
      },
    ],
    source: "siteContextAspect",
    lowConfidenceAspect: (relief1km?.percentile ?? 0) >= 90,
  };
}
