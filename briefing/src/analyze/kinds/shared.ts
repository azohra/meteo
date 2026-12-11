import type { SiteForecast } from "../../contract.js";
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
  /** Supplied launch elevation in metres MSL, or null if omitted. */
  launchElevationM: number | null;
  /** Launch elevation in metres MSL, falling back to `profile.site.modelElevationM`. */
  launchReferenceM: number;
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

const localClockFormatters = new Map<string, Intl.DateTimeFormat>();

export function citedInstantFactory(timeZone: string): (validAt: string) => CitedInstant {
  let formatter = localClockFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-CA", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      timeZone,
    });
    localClockFormatters.set(timeZone, formatter);
  }
  const format = formatter;
  return (validAt: string) => {
    const parts = Object.fromEntries(
      format.formatToParts(new Date(validAt)).map(({ type, value }) => [type, value]),
    );
    return {
      validAt,
      local: `${parts["year"]}-${parts["month"]}-${parts["day"]}T${parts["hour"]}:${parts["minute"]}`,
    };
  };
}

/** Rounds to one decimal place (contract precision for altitude and distance values in metres). */
export function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/** Rounds to two decimal places (contract precision for speed values in m/s). */
export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
