import type { ForecastHour } from "../../contract.js";
import { p50 } from "../../derive/ensemble.js";
import type { ThermalWindowFinding } from "./thermal-window.js";
import { climbBandMaxWind } from "./wind-summary.js";
import { round2, type CitedInstant, type Context, type LocalDayKey } from "./shared.js";

/**
 * Consecutive thermal-window hours where surface wind, gusts, or climb-band
 * wind meets or exceeds a supplied limit (`AnalyzeOptions.windCeilings`).
 * No limits are built in: omitted limits emit nothing, and gust limits apply
 * only when the document declares a matching `semantics.gust`. Days without
 * a thermal window emit no exceedance findings.
 */
export interface WindExceedanceFinding {
  kind: "windExceedance";
  day: LocalDayKey;
  quantity: "surfaceWind" | "gust" | "bandWind";
  /** Applied wind limit in m/s, echoed from `AnalyzeOptions.windCeilings`. */
  thresholdMps: number;
  /** Echo of `semantics.gust`; present only when `quantity` is `"gust"`. */
  gustSemantics?: "hourMax" | "instant";
  /** Widest covered step in hours among the day's window hours (quantization bound on run duration). */
  stepHours: number;
  runs: Array<{
    start: CitedInstant;
    end: CitedInstant;
    /** Covered span of the run's cited hours at the actual cadence. */
    hours: number;
    peakMps: number;
    peakAt: CitedInstant;
  }>;
  /** Per-hour series over the day's thermal-window hours (null where unpublished). */
  evidence: { hours: string[]; valueMps: (number | null)[] };
}

export function findWindExceedance(
  context: Context,
  windows: ThermalWindowFinding[],
): WindExceedanceFinding[] {
  const ceilings = context.windCeilings;
  if (!ceilings) return [];
  const { profile, launchReferenceM, steps } = context;
  const { bandMarginM } = context.thresholds.windSummary;

  const hourByValidAt = new Map(profile.hours.map((hour) => [hour.validAt, hour]));
  const windowHoursByDay = new Map<string, string[]>();
  for (const window of windows) {
    const bucket = windowHoursByDay.get(window.day) ?? [];
    bucket.push(...window.evidence.hours);
    windowHoursByDay.set(window.day, bucket);
  }

  const gustSemantics = profile.semantics?.gust;
  const gustCeilingMps =
    gustSemantics === "hourMax"
      ? ceilings.gust?.hourMaxMps
      : gustSemantics === "instant"
        ? ceilings.gust?.instantMps
        : undefined;
  const quantities: Array<{
    quantity: WindExceedanceFinding["quantity"];
    thresholdMps: number;
    gustSemantics?: "hourMax" | "instant";
    valueOf: (hour: ForecastHour) => number | null;
  }> = [];
  if (ceilings.surfaceMps !== undefined) {
    quantities.push({
      quantity: "surfaceWind",
      thresholdMps: ceilings.surfaceMps,
      valueOf: (hour) => p50(hour.surface.windSpeedMps),
    });
  }
  if (gustSemantics !== undefined && gustCeilingMps !== undefined) {
    quantities.push({
      quantity: "gust",
      thresholdMps: gustCeilingMps,
      gustSemantics,
      valueOf: (hour) => p50(hour.surface.windGustMps),
    });
  }
  if (ceilings.bandMps !== undefined) {
    quantities.push({
      quantity: "bandWind",
      thresholdMps: ceilings.bandMps,
      valueOf: (hour) => climbBandMaxWind(hour, launchReferenceM, bandMarginM)?.windMps ?? null,
    });
  }
  if (quantities.length === 0) return [];

  const findings: WindExceedanceFinding[] = [];
  for (const [day, windowHours] of windowHoursByDay) {
    const indices = windowHours.map((validAt) => steps.indexOf.get(validAt)!);
    for (const entry of quantities) {
      const values = windowHours.map((validAt) => entry.valueOf(hourByValidAt.get(validAt)!));

      const runs: WindExceedanceFinding["runs"] = [];
      let index = 0;
      while (index < windowHours.length) {
        const value = values[index];
        if (value === null || value < entry.thresholdMps) {
          index += 1;
          continue;
        }
        let last = index;
        while (
          last + 1 < windowHours.length &&
          indices[last + 1] === indices[last] + 1 &&
          values[last + 1] !== null &&
          values[last + 1]! >= entry.thresholdMps
        ) {
          last += 1;
        }
        let peakIndex = index;
        let coveredHours = 0;
        for (let i = index; i <= last; i += 1) {
          coveredHours += steps.after[indices[i]];
          if (values[i]! > values[peakIndex]!) peakIndex = i;
        }
        runs.push({
          start: context.cite(windowHours[index]),
          end: context.cite(windowHours[last]),
          hours: coveredHours,
          peakMps: round2(values[peakIndex]!),
          peakAt: context.cite(windowHours[peakIndex]),
        });
        index = last + 1;
      }
      if (runs.length === 0) continue;

      findings.push({
        kind: "windExceedance",
        day,
        quantity: entry.quantity,
        thresholdMps: entry.thresholdMps,
        ...(entry.gustSemantics ? { gustSemantics: entry.gustSemantics } : {}),
        stepHours: Math.max(...indices.map((i) => steps.after[i])),
        runs,
        evidence: {
          hours: [...windowHours],
          valueMps: values.map((value) => (value === null ? null : round2(value))),
        },
      });
    }
  }
  return findings;
}
