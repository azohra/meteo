import {
  directionArcSpanDeg,
  inDirectionArcs,
  normalizeDegrees,
  type DirectionArc,
} from "@azohra/meteo.core";
import { p50 } from "../../derive/ensemble.js";
import type { ThermalWindowFinding } from "./thermal-window.js";
import {
  createDaylightChecker,
  groupByDayMap,
  resolveLaunchArcs,
  round2,
  roundDirectionDeg,
  windowHoursByDayMap,
  type CitedInstant,
  type Context,
  type LocalDayKey,
} from "./shared.js";

/** One hour's surface-wind alignment relative to the launch window. */
export type LaunchWindAlignment = "onLaunch" | "crosswind" | "overTheBack" | "calm";

/**
 * Daily surface-wind alignment against supplied `launchWindows` or
 * `siteContext.terrain.aspectDeg`: on-launch runs, crosswind hours, and
 * over-the-back / lee-rotor warnings. Emitted for deterministic forecasts
 * only (ensemble direction percentiles are not circular statistics).
 */
export interface LaunchWindowFinding {
  kind: "launchWindow";
  day: LocalDayKey;
  source: "launchWindows" | "siteContextAspect";
  /** Acceptable launch-wind FROM arcs evaluated against 10 m surface wind. */
  arcs: ReadonlyArray<DirectionArc>;
  /** True when derived from `siteContext.terrain.aspectDeg` on a near-summit site (1 km relief percentile >= 90). */
  lowConfidenceAspect?: boolean;
  /** Covered-span hours in each alignment class over the day's covered hours. */
  hours: {
    onLaunch: number;
    crosswind: number;
    overTheBack: number;
    calm: number;
  };
  /** Contiguous on-launch runs across the day. */
  onLaunchRuns: Array<{
    start: CitedInstant;
    end: CitedInstant;
    hours: number;
    meanSpeedMps: number;
    maxSpeedMps: number;
  }>;
  /** True when any daylight flying hour on this day blows over the back at or above `thresholds.leeRotorMinSpeedMps`. */
  leeRotorFlag: boolean;
  /** Contiguous daylight over-the-back runs meeting `thresholds.leeRotorMinSpeedMps`. */
  overTheBackRuns: Array<{
    start: CitedInstant;
    end: CitedInstant;
    hours: number;
    peakSpeedMps: number;
    peakAt: CitedInstant;
  }>;
  /** Alignment breakdown scoped to the day's thermal-window hours; present only on days with a thermal window. */
  duringWindow?: {
    onLaunchHours: number;
    crosswindHours: number;
    overTheBackHours: number;
    calmHours: number;
    leeRotorFlag: boolean;
  };
  thresholds: {
    directionFloorMps: number;
    leeRotorMinSpeedMps: number;
    aspectHalfWidthDeg: number;
  };
  evidence: {
    hours: string[];
    alignment: LaunchWindAlignment[];
    windSpeedMps: number[];
    windDirectionDeg: Array<number | null>;
  };
}

function oppositeArcsOf(arcs: ReadonlyArray<DirectionArc>): DirectionArc[] {
  return arcs
    .filter((arc) => directionArcSpanDeg(arc) < 360)
    .map((arc) => ({
      fromDeg: normalizeDegrees(arc.fromDeg + 180),
      toDeg: normalizeDegrees(arc.toDeg + 180),
    }));
}

export function classifyLaunchWind(
  speedMps: number,
  directionDeg: number | null,
  arcs: ReadonlyArray<DirectionArc>,
  oppositeArcs: ReadonlyArray<DirectionArc>,
  directionFloorMps: number,
): LaunchWindAlignment {
  if (directionDeg === null || speedMps < directionFloorMps) return "calm";
  if (inDirectionArcs(directionDeg, arcs)) return "onLaunch";
  if (oppositeArcs.length > 0 && inDirectionArcs(directionDeg, oppositeArcs)) return "overTheBack";
  return "crosswind";
}

export function findLaunchWindows(
  context: Context,
  windows: ThermalWindowFinding[],
): LaunchWindowFinding[] {
  if (!context.deterministic) return [];
  const limits = context.thresholds.launchWindow;
  const resolved = resolveLaunchArcs(
    context.launchWindows,
    context.siteContextEntry,
    limits.aspectHalfWidthDeg,
  );
  if (!resolved) return [];

  const { profile, steps } = context;
  const oppositeArcs = oppositeArcsOf(resolved.arcs);
  const isDaylight = createDaylightChecker(profile.site.latitude, profile.site.longitude);
  const byDay = groupByDayMap(profile.hours, (hour) => hour.validAt, context.timeZone);
  const windowHoursByDay = windowHoursByDayMap(windows);

  const findings: LaunchWindowFinding[] = [];
  for (const [day, dayHours] of byDay) {
    const rows = dayHours
      .map((hour) => {
        const speedMps = p50(hour.surface.windSpeedMps);
        if (speedMps === null) return null;
        const directionDeg = p50(hour.surface.windDirectionDeg);
        const alignment = classifyLaunchWind(
          speedMps,
          directionDeg,
          resolved.arcs,
          oppositeArcs,
          limits.directionFloorMps,
        );
        const span = steps.after[steps.indexOf.get(hour.validAt)!];
        const daylight = isDaylight(hour.validAt, day);
        return { hour, speedMps, directionDeg, alignment, span, daylight };
      })
      .filter((row): row is NonNullable<typeof row> => row !== null);
    if (rows.length === 0) continue;

    const hoursCount = { onLaunch: 0, crosswind: 0, overTheBack: 0, calm: 0 };
    for (const row of rows) {
      hoursCount[row.alignment] += row.span;
    }

    const onLaunchRuns: LaunchWindowFinding["onLaunchRuns"] = [];
    let i = 0;
    while (i < rows.length) {
      if (rows[i].alignment !== "onLaunch") {
        i += 1;
        continue;
      }
      let last = i;
      while (last + 1 < rows.length && rows[last + 1].alignment === "onLaunch") last += 1;
      const slice = rows.slice(i, last + 1);
      const runHours = slice.reduce((sum, entry) => sum + entry.span, 0);
      const meanSpeedMps = slice.reduce((sum, entry) => sum + entry.speedMps, 0) / slice.length;
      const maxSpeedMps = Math.max(...slice.map((entry) => entry.speedMps));
      onLaunchRuns.push({
        start: context.cite(slice[0].hour.validAt),
        end: context.cite(slice[slice.length - 1].hour.validAt),
        hours: runHours,
        meanSpeedMps: round2(meanSpeedMps),
        maxSpeedMps: round2(maxSpeedMps),
      });
      i = last + 1;
    }

    const isLeeRotorHour = (row: (typeof rows)[number]) =>
      row.daylight && row.alignment === "overTheBack" && row.speedMps >= limits.leeRotorMinSpeedMps;

    const overTheBackRuns: LaunchWindowFinding["overTheBackRuns"] = [];
    let j = 0;
    while (j < rows.length) {
      if (!isLeeRotorHour(rows[j])) {
        j += 1;
        continue;
      }
      let last = j;
      while (last + 1 < rows.length && isLeeRotorHour(rows[last + 1])) {
        last += 1;
      }
      const slice = rows.slice(j, last + 1);
      const peak = slice.reduce((best, entry) => (entry.speedMps > best.speedMps ? entry : best));
      overTheBackRuns.push({
        start: context.cite(slice[0].hour.validAt),
        end: context.cite(slice[slice.length - 1].hour.validAt),
        hours: slice.reduce((sum, entry) => sum + entry.span, 0),
        peakSpeedMps: round2(peak.speedMps),
        peakAt: context.cite(peak.hour.validAt),
      });
      j = last + 1;
    }

    const windowSet = windowHoursByDay.has(day) ? new Set(windowHoursByDay.get(day)) : null;
    let duringWindow: LaunchWindowFinding["duringWindow"];
    if (windowSet) {
      const scoped = rows.filter((row) => windowSet.has(row.hour.validAt));
      let onLaunchHours = 0;
      let crosswindHours = 0;
      let overTheBackHours = 0;
      let calmHours = 0;
      let windowRotor = false;
      for (const row of scoped) {
        if (row.alignment === "onLaunch") onLaunchHours += row.span;
        else if (row.alignment === "crosswind") crosswindHours += row.span;
        else if (row.alignment === "overTheBack") {
          overTheBackHours += row.span;
          if (isLeeRotorHour(row)) windowRotor = true;
        } else calmHours += row.span;
      }
      duringWindow = {
        onLaunchHours,
        crosswindHours,
        overTheBackHours,
        calmHours,
        leeRotorFlag: windowRotor,
      };
    }

    findings.push({
      kind: "launchWindow",
      day,
      source: resolved.source,
      arcs: resolved.arcs,
      ...(resolved.lowConfidenceAspect ? { lowConfidenceAspect: true } : {}),
      hours: hoursCount,
      onLaunchRuns,
      leeRotorFlag: overTheBackRuns.length > 0,
      overTheBackRuns,
      ...(duringWindow ? { duringWindow } : {}),
      thresholds: { ...limits },
      evidence: {
        hours: rows.map((row) => row.hour.validAt),
        alignment: rows.map((row) => row.alignment),
        windSpeedMps: rows.map((row) => round2(row.speedMps)),
        windDirectionDeg: rows.map((row) =>
          row.directionDeg === null || row.speedMps < limits.directionFloorMps
            ? null
            : roundDirectionDeg(row.directionDeg),
        ),
      },
    });
  }
  return findings;
}
