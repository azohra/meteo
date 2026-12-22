import { p50 } from "../../derive/ensemble.js";
import type { ThermalWindowFinding } from "./thermal-window.js";
import { dayCoverage } from "./quiet-day.js";
import {
  groupByDayMap,
  round2,
  type CitedInstant,
  type Context,
  type LocalDayKey,
} from "./shared.js";

/**
 * Daily peak CAPE and precipitation timing for deterministic hourly forecasts
 * that publish CAPE without CIN. `capIsJudgeable` is always false because
 * missing CIN does not mean the atmosphere is uncapped. Do not compare
 * `peakCapeJkg` across different models.
 */
export interface ConvectiveDayFinding {
  kind: "convectiveDay";
  day: LocalDayKey;
  peakCapeJkg: number;
  /** Null when the day's published CAPE is zero throughout. */
  peakCapeAt: CitedInstant | null;
  /** Always false because this finding is only emitted when the model omits CIN and cap strength cannot be determined. */
  capIsJudgeable: false;
  capNotJudgeableReason: "modelPublishesNoCin";
  /** First covered hour in which precipitation exceeds `thresholds.precipMinMmHr`. */
  precipStartsAt?: CitedInstant;
  peakPrecipMmHr?: number;
  /** True when every covered hour with a published precipitation rate is at or below `thresholds.precipMinMmHr` (distinguishes a dry forecast from missing precipitation data). */
  noPrecipAboveThreshold?: true;
  /** Echo of the document's `semantics.precipitation`, when declared. */
  precipSemantics?: "instantRate" | "windowMeanRate";
  /** Maximum gap in hours between consecutive cited rows on this day. */
  stepHours: number;
  /** End time of the same-day `thermalWindow`, when present. */
  thermalWindowEndsAt?: CitedInstant;
  /** Day coverage summary (same shape as `QuietDayFinding.coverage`). When `truncated` is true, values cover only a partial day and are excluded from comparisons. */
  coverage: {
    hours: number;
    first: CitedInstant;
    last: CitedInstant;
    truncated: boolean;
  };
  thresholds: { precipMinMmHr: number };
  evidence: {
    hours: string[];
    capeJkg: number[];
    /** Aligned with hours; null where the hour publishes no rate. */
    precipitationMmHr: Array<number | null>;
  };
}

export function findConvectiveDays(
  context: Context,
  windows: ThermalWindowFinding[],
): ConvectiveDayFinding[] {
  const { profile, thresholds } = context;
  if (!context.deterministic) return [];
  const publishesCape = profile.hours.some((hour) => hour.surface.capeJkg !== undefined);
  const publishesCin = profile.hours.some((hour) => hour.surface.cinJkg !== undefined);
  if (!publishesCape || publishesCin) return [];

  const rows = profile.hours
    .map((hour) => ({ hour, cape: p50(hour.surface.capeJkg) }))
    .filter((row): row is typeof row & { cape: number } => row.cape !== null);

  const { precipMinMmHr } = thresholds.convectiveDay;
  const byDay = groupByDayMap(rows, (row) => row.hour.validAt, context.timeZone);
  const windowEndByDay = new Map(windows.map((window) => [window.day, window.end]));

  const findings: ConvectiveDayFinding[] = [];
  for (const [day, dayRows] of byDay) {
    const hourly =
      dayRows.length >= 2 &&
      dayRows.every(
        (row, i) =>
          i === 0 ||
          Date.parse(row.hour.validAt) - Date.parse(dayRows[i - 1].hour.validAt) === 3_600_000,
      );
    if (!hourly) continue;

    const peak = dayRows.reduce((best, row) => (row.cape > best.cape ? row : best));
    const roundedPeakCape = Math.round(peak.cape);
    const rates = dayRows.map((row) => p50(row.hour.surface.precipitationMmHr));
    const wet = dayRows
      .map((row, i) => ({ row, rate: rates[i] }))
      .filter(
        (entry): entry is { row: (typeof dayRows)[number]; rate: number } =>
          entry.rate !== null && entry.rate > precipMinMmHr,
      );

    // Omit noisy zero-CAPE or sub-threshold quiet-day findings when there is no precipitation to report.
    if (
      wet.length === 0 &&
      (roundedPeakCape <= 0 ||
        (!windowEndByDay.has(day) && peak.cape < thresholds.capTiming.instabilityMinCapeJkg))
    ) {
      continue;
    }

    const finding: ConvectiveDayFinding = {
      kind: "convectiveDay",
      day,
      peakCapeJkg: roundedPeakCape,
      peakCapeAt: peak.cape > 0 ? context.cite(peak.hour.validAt) : null,
      capIsJudgeable: false,
      capNotJudgeableReason: "modelPublishesNoCin",
      ...(profile.semantics?.precipitation
        ? { precipSemantics: profile.semantics.precipitation }
        : {}),
      stepHours: 1,
      ...(windowEndByDay.has(day) ? { thermalWindowEndsAt: windowEndByDay.get(day)! } : {}),
      coverage: dayCoverage(
        context,
        dayRows.map((row) => row.hour),
      ),
      thresholds: { precipMinMmHr },
      evidence: {
        hours: dayRows.map((row) => row.hour.validAt),
        capeJkg: dayRows.map((row) => Math.round(row.cape)),
        precipitationMmHr: rates.map((rate) => (rate === null ? null : round2(rate))),
      },
    };
    if (wet.length > 0) {
      finding.precipStartsAt = context.cite(wet[0].row.hour.validAt);
      finding.peakPrecipMmHr = round2(Math.max(...wet.map((entry) => entry.rate)));
    } else if (rates.some((rate) => rate !== null)) {
      finding.noPrecipAboveThreshold = true;
    }
    findings.push(finding);
  }
  return findings;
}
