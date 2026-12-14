import { inDirectionArcs, solarEventsForDate } from "@azohra/meteo.core";
import type { ForecastHour } from "../../contract.js";
import { localDateKey } from "../../derive/day-window.js";
import { p50 } from "../../derive/ensemble.js";
import { componentsToWind, windToComponents } from "../../derive/wind.js";
import { windowTouchedDays, type ThermalWindowFinding } from "./thermal-window.js";
import {
  leadHoursTo,
  resolveLaunchArcs,
  round2,
  roundDirectionDeg,
  type CitedInstant,
  type Context,
  type LocalDayKey,
} from "./shared.js";

/**
 * Contiguous daylight hours with soarable, on-launch, laminar ridge wind —
 * emitted even on non-thermal `quietDay`s so ridge-soarable days surface
 * alongside thermal days. Deterministic forecasts only.
 */
export interface RidgeWindowFinding {
  kind: "ridgeWindow";
  day: LocalDayKey;
  /** Forecast lead time in hours from `run.referenceTime` to `start`. */
  leadHours: number;
  start: CitedInstant;
  end: CitedInstant;
  durationHours: number;
  stepHours: number;
  meanSpeedMps: number;
  peakSpeedMps: number;
  peakGustMps: number | null;
  meanDirectionDeg: number;
  /** True when the day has no `thermalWindow` — ridge lift is the primary flyable mode. */
  onQuietThermalDay: boolean;
  clippedAtStart: boolean;
  clippedAtEnd: boolean;
  thresholds: {
    minSpeedMps: number;
    maxSpeedMps: number;
    maxGustMps: number;
    maxGustSpreadMps: number;
    maxPrecipMmHr: number;
  };
  evidence: {
    hours: string[];
    windSpeedMps: number[];
    windGustMps: Array<number | null>;
    windDirectionDeg: number[];
  };
}

const TWILIGHT_BUFFER_MS = 30 * 60_000;

export function findRidgeWindows(
  context: Context,
  windows: ThermalWindowFinding[],
): RidgeWindowFinding[] {
  if (!context.deterministic) return [];
  const resolved = resolveLaunchArcs(
    context.launchWindows,
    context.siteContextEntry,
    context.thresholds.launchWindow.aspectHalfWidthDeg,
  );
  if (!resolved) return [];

  const { profile, steps, timeZone } = context;
  const limits = context.thresholds.ridgeWindow;
  const thermalDays = new Set(windows.flatMap((window) => windowTouchedDays(window, timeZone)));

  const solarBoundsByDay = new Map<LocalDayKey, { startMs: number; endMs: number } | null>();
  const isDaylight = (hour: ForecastHour, day: LocalDayKey): boolean => {
    let bounds = solarBoundsByDay.get(day);
    if (bounds === undefined) {
      const events = solarEventsForDate(day, profile.site.latitude, profile.site.longitude);
      bounds =
        events === null
          ? null
          : {
              startMs: events.sunrise.getTime() - TWILIGHT_BUFFER_MS,
              endMs: events.sunset.getTime() + TWILIGHT_BUFFER_MS,
            };
      solarBoundsByDay.set(day, bounds);
    }
    if (bounds === null) return true;
    const ms = Date.parse(hour.validAt);
    return ms >= bounds.startMs && ms <= bounds.endMs;
  };

  const qualifies = (hour: ForecastHour): boolean => {
    const day = localDateKey(hour.validAt, timeZone);
    if (!isDaylight(hour, day)) return false;
    const speedMps = p50(hour.surface.windSpeedMps);
    const directionDeg = p50(hour.surface.windDirectionDeg);
    if (speedMps === null || directionDeg === null) return false;
    if (speedMps < limits.minSpeedMps || speedMps > limits.maxSpeedMps) return false;
    if (!inDirectionArcs(directionDeg, resolved.arcs)) return false;

    const gustMps = p50(hour.surface.windGustMps);
    if (gustMps !== null) {
      if (gustMps > limits.maxGustMps) return false;
      if (gustMps - speedMps > limits.maxGustSpreadMps) return false;
    }

    const precipMmHr = p50(hour.surface.precipitationMmHr);
    if (precipMmHr !== null && precipMmHr > limits.maxPrecipMmHr) return false;

    return true;
  };

  const runs: Array<{ first: number; last: number }> = [];
  let index = 0;
  while (index < profile.hours.length) {
    if (!qualifies(profile.hours[index])) {
      index += 1;
      continue;
    }
    let last = index;
    while (last + 1 < profile.hours.length && qualifies(profile.hours[last + 1])) last += 1;
    runs.push({ first: index, last });
    index = last + 1;
  }

  const findings: RidgeWindowFinding[] = [];
  for (const { first, last } of runs) {
    const hours = profile.hours.slice(first, last + 1);
    const day = localDateKey(hours[0].validAt, timeZone);
    const speeds = hours.map((hour) => p50(hour.surface.windSpeedMps)!);
    const gusts = hours.map((hour) => p50(hour.surface.windGustMps));
    const directions = hours.map((hour) => p50(hour.surface.windDirectionDeg)!);

    let uSum = 0;
    let vSum = 0;
    for (let i = 0; i < hours.length; i += 1) {
      const { uMps, vMps } = windToComponents(speeds[i], directions[i]);
      uSum += uMps;
      vSum += vMps;
    }
    const meanWind = componentsToWind(uSum / hours.length, vSum / hours.length);
    const validGusts = gusts.filter((g): g is number => g !== null);

    findings.push({
      kind: "ridgeWindow",
      day,
      leadHours: leadHoursTo(profile.run.referenceTime, hours[0].validAt),
      start: context.cite(hours[0].validAt),
      end: context.cite(hours[hours.length - 1].validAt),
      durationHours: steps.after.slice(first, last + 1).reduce((sum, span) => sum + span, 0),
      stepHours: Math.max(...steps.after.slice(first, last + 1)),
      meanSpeedMps: round2(speeds.reduce((sum, v) => sum + v, 0) / speeds.length),
      peakSpeedMps: round2(Math.max(...speeds)),
      peakGustMps: validGusts.length > 0 ? round2(Math.max(...validGusts)) : null,
      meanDirectionDeg: roundDirectionDeg(meanWind.directionDeg),
      onQuietThermalDay: !thermalDays.has(day),
      clippedAtStart: hours[0].validAt === profile.hours[0].validAt,
      clippedAtEnd:
        hours[hours.length - 1].validAt === profile.hours[profile.hours.length - 1].validAt,
      thresholds: { ...limits },
      evidence: {
        hours: hours.map((hour) => hour.validAt),
        windSpeedMps: speeds.map(round2),
        windGustMps: gusts.map((g) => (g === null ? null : round2(g))),
        windDirectionDeg: directions.map(roundDirectionDeg),
      },
    });
  }

  return findings;
}
