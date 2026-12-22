import type { SmokeDocument } from "../../contract.js";
import { localDateKey } from "../../derive/day-window.js";
import { p50 } from "../../derive/ensemble.js";
import { isSmokeAwareProfile, smokeHoursByValidAt } from "../../derive/smoke.js";
import type { ThermalWindowFinding } from "./thermal-window.js";
import {
  groupByDayMap,
  round1,
  windowHoursByDayMap,
  type CitedInstant,
  type Context,
  type LocalDayKey,
} from "./shared.js";

/**
 * Daily smoke summary from either `hours[].smoke` (`source: "profile"`) or a
 * same-site `SmokeDocument` joined by `validAt` (`source: "joined"`).
 * Threshold-free: reports magnitudes and timing without verdicts or adjusted
 * thermal velocity.
 */
export type SmokeImpactFinding = SmokeImpactProfileFinding | SmokeImpactJoinedFinding;

interface SmokeImpactBase {
  kind: "smokeImpact";
  day: LocalDayKey;
  /** Echo of `semantics.smoke`. `"radiativelyCoupled"` means the model's radiation scheme already includes smoke attenuation (do not apply an additional derating); `"passive"` means lift values do not account for smoke. */
  semantics: "radiativelyCoupled" | "passive";
  /** Daily peak near-surface smoke concentration in µg/m³. */
  peakSurfaceUgm3: number;
  peakSurfaceAt: CitedInstant;
}

/** Smoke summary from the profile's own smoke blocks: surface concentration and column AOT. */
export interface SmokeImpactProfileFinding extends SmokeImpactBase {
  source: "profile";
  /** Daily peak published aerosol optical thickness (dimensionless). */
  peakAot: number;
  peakAotAt: CitedInstant;
  /** Maxima over smoke hours inside the day's thermal windows, or null when none overlap. */
  duringWindow: { maxSurfaceUgm3: number; maxAot: number } | null;
  evidence: { hours: string[]; surfaceUgm3: number[]; aot: number[] };
}

/** Smoke summary joined from a separate `SmokeDocument` for a profile without built-in smoke. Reports surface concentration and column mass; omits AOT because column mass is not converted into derived optical depth. */
export interface SmokeImpactJoinedFinding extends SmokeImpactBase {
  source: "joined";
  /** Always `"passive"` because the joined smoke forecast is independent of the profile model's radiation scheme. */
  semantics: "passive";
  /** Daily peak wildfire-smoke column mass in mg/m², as published. */
  peakColumnMgm2: number;
  peakColumnAt: CitedInstant;
  /** Model and reference time of the joined smoke run, recorded separately so run age stays visible alongside the wind forecast run. */
  smokeRun: { model: string; referenceTime: string };
  /** Number of profile hours on this local day matched by the joined smoke document. */
  coverage: { joinedHours: number; profileHours: number };
  /** Maxima over smoke hours inside the day's thermal windows, or null when none overlap. */
  duringWindow: { maxSurfaceUgm3: number; maxColumnMgm2: number } | null;
  evidence: { hours: string[]; surfaceUgm3: number[]; columnMgm2: number[] };
}

/** Rounds to three decimal places (contract precision for AOT). */
function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** One smoke hour: the surface concentration plus the source's second number (profile: aot; joined: columnMgm2). */
interface SmokeRow {
  validAt: string;
  surfaceUgm3: number;
  companion: number;
}

export interface SmokeImpactResult {
  findings: SmokeImpactFinding[];
  /** True when either profile smoke or a joined smoke document matched at least one hour (even if smoke concentration was zero). */
  matched: boolean;
}

export function findSmokeImpact(
  context: Context,
  windows: ThermalWindowFinding[],
  smoke: SmokeDocument | null,
): SmokeImpactResult {
  const { profile } = context;

  const windowHoursByDay = new Map<LocalDayKey, Set<string>>();
  for (const [day, hours] of windowHoursByDayMap(windows)) {
    windowHoursByDay.set(day, new Set(hours));
  }

  const profileRows: SmokeRow[] = [];
  for (const hour of profile.hours) {
    if (!hour.smoke) continue;
    const surfaceUgm3 = p50(hour.smoke.surfaceUgm3);
    const companion = p50(hour.smoke.aot);
    if (surfaceUgm3 === null || companion === null) continue;
    profileRows.push({ validAt: hour.validAt, surfaceUgm3, companion });
  }
  if (profileRows.length > 0) {
    const semantics = isSmokeAwareProfile(profile) ? "radiativelyCoupled" : "passive";
    const findings: SmokeImpactProfileFinding[] = [];
    for (const [day, rows] of groupByDay(profileRows, context)) {
      const surfacePeak = surfacePeakOf(rows, context);
      if (surfacePeak.peakSurfaceUgm3 <= 0) continue;
      const window = duringWindowOf(rows, windowHoursByDay.get(day));
      const aotPeak = companionPeakOf(rows);
      findings.push({
        kind: "smokeImpact",
        source: "profile",
        day,
        semantics,
        ...surfacePeak,
        peakAot: round3(aotPeak.companion),
        peakAotAt: context.cite(aotPeak.validAt),
        duringWindow: window && {
          maxSurfaceUgm3: window.maxSurfaceUgm3,
          maxAot: round3(window.maxCompanion),
        },
        evidence: {
          hours: rows.map((row) => row.validAt),
          surfaceUgm3: rows.map((row) => round1(row.surfaceUgm3)),
          aot: rows.map((row) => round3(row.companion)),
        },
      });
    }
    return { findings, matched: true };
  }

  if (!smoke) return { findings: [], matched: false };
  const smokeByValidAt = smokeHoursByValidAt(smoke);
  const joinedRows: SmokeRow[] = [];
  for (const hour of profile.hours) {
    const match = smokeByValidAt.get(hour.validAt);
    if (!match) continue;
    const surfaceUgm3 = p50(match.smokePlumeSurfaceUgm3);
    const companion = p50(match.smokePlumeColumnMgm2);
    if (surfaceUgm3 === null || companion === null) continue;
    joinedRows.push({ validAt: hour.validAt, surfaceUgm3, companion });
  }
  if (joinedRows.length === 0) return { findings: [], matched: false };

  const profileHoursByDay = new Map<LocalDayKey, number>();
  for (const hour of profile.hours) {
    const day = localDateKey(hour.validAt, context.timeZone);
    profileHoursByDay.set(day, (profileHoursByDay.get(day) ?? 0) + 1);
  }

  const findings: SmokeImpactJoinedFinding[] = [];
  for (const [day, rows] of groupByDay(joinedRows, context)) {
    const surfacePeak = surfacePeakOf(rows, context);
    if (surfacePeak.peakSurfaceUgm3 <= 0) continue;
    const window = duringWindowOf(rows, windowHoursByDay.get(day));
    const columnPeak = companionPeakOf(rows);
    findings.push({
      kind: "smokeImpact",
      source: "joined",
      day,
      semantics: "passive",
      ...surfacePeak,
      peakColumnMgm2: round1(columnPeak.companion),
      peakColumnAt: context.cite(columnPeak.validAt),
      smokeRun: { model: smoke.model, referenceTime: smoke.run.referenceTime },
      coverage: { joinedHours: rows.length, profileHours: profileHoursByDay.get(day) ?? 0 },
      duringWindow: window && {
        maxSurfaceUgm3: window.maxSurfaceUgm3,
        maxColumnMgm2: round1(window.maxCompanion),
      },
      evidence: {
        hours: rows.map((row) => row.validAt),
        surfaceUgm3: rows.map((row) => round1(row.surfaceUgm3)),
        columnMgm2: rows.map((row) => round1(row.companion)),
      },
    });
  }
  return { findings, matched: true };
}

function groupByDay(rows: SmokeRow[], context: Context): Map<LocalDayKey, SmokeRow[]> {
  return groupByDayMap(rows, (row) => row.validAt, context.timeZone);
}

/** Day-peak surface concentration with its cited instant (first hour wins a tie). */
function surfacePeakOf(
  rows: SmokeRow[],
  context: Context,
): { peakSurfaceUgm3: number; peakSurfaceAt: CitedInstant } {
  const peak = rows.reduce((best, row) => (row.surfaceUgm3 > best.surfaceUgm3 ? row : best));
  return { peakSurfaceUgm3: round1(peak.surfaceUgm3), peakSurfaceAt: context.cite(peak.validAt) };
}

function companionPeakOf(rows: SmokeRow[]): SmokeRow {
  return rows.reduce((best, row) => (row.companion > best.companion ? row : best));
}

/** Raw during-window maxima over the day's smoke rows that land on the day's window hours; null when there is no window or no such row. */
function duringWindowOf(
  rows: SmokeRow[],
  windowHours: Set<string> | undefined,
): { maxSurfaceUgm3: number; maxCompanion: number } | null {
  if (!windowHours) return null;
  const inWindow = rows.filter((row) => windowHours.has(row.validAt));
  if (inWindow.length === 0) return null;
  return {
    maxSurfaceUgm3: round1(Math.max(...inWindow.map((row) => row.surfaceUgm3))),
    maxCompanion: Math.max(...inWindow.map((row) => row.companion)),
  };
}
