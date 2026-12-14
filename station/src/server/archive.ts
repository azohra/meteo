import { componentsToWind, windToComponents } from "@azohra/meteo.core";
import {
  accumulatedCells,
  coveredSlotCountByYear,
  createClimatologyAccumulator,
  foldClimatologyPoints,
} from "../climatology.js";
import {
  STATION_CLIMATOLOGY_SCHEMA_VERSION,
  type ClimatologyYear,
  type StationClimatology,
} from "../contract-climatology.js";
import { historyPointSchema, type HistoryPoint, type Reading } from "../contract.js";
import { isCalm, thresholdsToMps, type SpeedThresholds } from "../derive.js";

/** One archived observation sample; reuses the canonical HistoryPoint shape. */
export type StationSample = HistoryPoint;

/**
 * Pluggable persistence interface for station history and climatology.
 * Any backing store (in-memory, JSONL on disk/R2, SQLite/D1) implements this
 * contract to give polling or push-only stations rolling history, /history,
 * and /climatology support.
 */
export type StationArchive = {
  /** Append one or more samples for a station; identical observedAt overwrites. */
  append(stationId: string, samples: ReadonlyArray<StationSample>): Promise<void> | void;
  /** Read samples in [fromMs, toMs), sorted ascending by observedAt. */
  readRange(
    stationId: string,
    fromMs: number,
    toMs: number,
  ): Promise<StationSample[]> | StationSample[];
  /** Optional full scan used by climatology folding when available. */
  readAll?(stationId: string): Promise<StationSample[]> | StationSample[];
};

const DEFAULT_MAX_SAMPLES_PER_STATION = 100_000;
const ARCHIVE_CLIMATOLOGY_DEFAULT_YEARS = 8;
const ARCHIVE_CLIMATOLOGY_DEFAULT_SECTORS = 16;
const ARCHIVE_CLIMATOLOGY_DEFAULT_SLOT_MINUTES = 180;

/** Converts a current Reading into an archive sample. */
export function readingToArchiveSample(reading: Reading): StationSample {
  return {
    observedAt: reading.observedAt,
    windAvgMps: reading.windAvgMps,
    windGustMps: reading.windGustMps,
    windLullMps: reading.windLullMps,
    windDirectionDeg: reading.windDirectionDeg,
    temperatureC: reading.temperatureC,
    seaLevelPressureHpa: reading.conditions?.seaLevelPressureHpa ?? null,
  };
}

/** Bounded in-memory StationArchive, deduplicated by observedAt and sorted ascending. */
export function memoryStationArchive(
  options: { maxSamplesPerStation?: number } = {},
): StationArchive {
  const maxSamples = options.maxSamplesPerStation ?? DEFAULT_MAX_SAMPLES_PER_STATION;
  const byStation = new Map<string, Map<string, StationSample>>();

  const sortedFor = (stationId: string): StationSample[] => {
    const store = byStation.get(stationId);
    if (!store || store.size === 0) return [];
    return [...store.values()].sort((a, b) => Date.parse(a.observedAt) - Date.parse(b.observedAt));
  };

  return {
    append(stationId, samples) {
      if (samples.length === 0) return;
      let store = byStation.get(stationId);
      if (!store) {
        store = new Map();
        byStation.set(stationId, store);
      }
      for (const sample of samples) {
        store.set(sample.observedAt, sample);
      }
      if (store.size > maxSamples) {
        const sorted = sortedFor(stationId);
        const keep = sorted.slice(sorted.length - maxSamples);
        store.clear();
        for (const sample of keep) store.set(sample.observedAt, sample);
      }
    },
    readRange(stationId, fromMs, toMs) {
      return sortedFor(stationId).filter((sample) => {
        const ms = Date.parse(sample.observedAt);
        return ms >= fromMs && ms < toMs;
      });
    },
    readAll(stationId) {
      return sortedFor(stationId);
    },
  };
}

/** Serializes archive samples to newline-delimited JSON, sorted ascending by time. */
export function serializeArchiveJsonl(samples: ReadonlyArray<StationSample>): string {
  const deduped = new Map<string, StationSample>();
  for (const sample of samples) deduped.set(sample.observedAt, sample);
  const sorted = [...deduped.values()].sort(
    (a, b) => Date.parse(a.observedAt) - Date.parse(b.observedAt),
  );
  if (sorted.length === 0) return "";
  return `${sorted.map((sample) => JSON.stringify(sample)).join("\n")}\n`;
}

/** Parses newline-delimited JSON into validated, deduplicated, ascending StationSample records. */
export function parseArchiveJsonl(text: string): StationSample[] {
  const deduped = new Map<string, StationSample>();
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = (lines[index] ?? "").trim();
    if (line === "") continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      throw new Error(`archive JSONL line ${index + 1} is not valid JSON`);
    }
    const sample = historyPointSchema.parse(parsed);
    deduped.set(sample.observedAt, sample);
  }
  return [...deduped.values()].sort((a, b) => Date.parse(a.observedAt) - Date.parse(b.observedAt));
}

/** Infers the median sample spacing in minutes (at least 1), or returns fallbackMinutes. */
export function inferArchivePeriodMinutes(
  samples: ReadonlyArray<StationSample>,
  fallbackMinutes = 5,
): number {
  if (samples.length < 2) return fallbackMinutes;
  const gaps: number[] = [];
  for (let index = 1; index < samples.length; index += 1) {
    const delta =
      Date.parse((samples[index] as StationSample).observedAt) -
      Date.parse((samples[index - 1] as StationSample).observedAt);
    if (delta > 0) gaps.push(delta);
  }
  if (gaps.length === 0) return fallbackMinutes;
  gaps.sort((a, b) => a - b);
  const medianMs = gaps[Math.floor(gaps.length / 2)] as number;
  return Math.max(1, Math.round(medianMs / 60_000));
}

/** Aggregates samples into fixed periodMinutes buckets; single-sample buckets pass through intact. */
export function aggregateArchivePoints(
  samples: ReadonlyArray<StationSample>,
  periodMinutes: number,
): HistoryPoint[] {
  if (samples.length === 0) return [];
  const bucketMs = periodMinutes * 60_000;
  const buckets = new Map<number, StationSample[]>();
  for (const sample of samples) {
    const ms = Date.parse(sample.observedAt);
    const key = Math.floor(ms / bucketMs) * bucketMs;
    const list = buckets.get(key);
    if (list) list.push(sample);
    else buckets.set(key, [sample]);
  }
  const orderedKeys = [...buckets.keys()].sort((a, b) => a - b);
  return orderedKeys.map((bucketStart): HistoryPoint => {
    const group = buckets.get(bucketStart) as StationSample[];
    if (group.length === 1) return group[0] as StationSample;

    let speedSum = 0;
    let gustMax: number | null = null;
    let lullMin: number | null = null;
    let uSum = 0;
    let vSum = 0;
    let directed = 0;
    let tempSum = 0;
    let tempCount = 0;
    let tempMin: number | null = null;
    let tempMax: number | null = null;
    let pressureSum = 0;
    let pressureCount = 0;

    for (const point of group) {
      speedSum += point.windAvgMps;
      if (point.windGustMps != null) {
        gustMax = gustMax == null ? point.windGustMps : Math.max(gustMax, point.windGustMps);
      }
      if (point.windLullMps != null) {
        lullMin = lullMin == null ? point.windLullMps : Math.min(lullMin, point.windLullMps);
      }
      if (!isCalm(point.windAvgMps) && point.windDirectionDeg != null) {
        const components = windToComponents(point.windAvgMps, point.windDirectionDeg);
        uSum += components.uMps;
        vSum += components.vMps;
        directed += 1;
      }
      if (point.temperatureC != null) {
        tempSum += point.temperatureC;
        tempCount += 1;
        tempMin = tempMin == null ? point.temperatureC : Math.min(tempMin, point.temperatureC);
        tempMax = tempMax == null ? point.temperatureC : Math.max(tempMax, point.temperatureC);
      }
      if (point.seaLevelPressureHpa != null) {
        pressureSum += point.seaLevelPressureHpa;
        pressureCount += 1;
      }
    }

    const windAvgMps = speedSum / group.length;
    const vector = directed > 0 ? componentsToWind(uSum / directed, vSum / directed) : null;
    return {
      observedAt: new Date(bucketStart).toISOString(),
      windAvgMps,
      windGustMps: gustMax,
      windLullMps: lullMin,
      windDirectionDeg: isCalm(windAvgMps) || vector == null ? null : vector.directionDeg,
      ...(vector != null ? { windVectorAvgMps: vector.speedMps } : {}),
      temperatureC: tempCount > 0 ? tempSum / tempCount : null,
      ...(tempMin != null ? { temperatureMinC: tempMin } : {}),
      ...(tempMax != null ? { temperatureMaxC: tempMax } : {}),
      ...(pressureCount > 0 ? { seaLevelPressureHpa: pressureSum / pressureCount } : {}),
    };
  });
}

/** Standard-time (non-DST) UTC offset in minutes for an IANA time zone; 0 when absent or unknown. */
export function standardOffsetForTimeZone(timeZone: string | null | undefined): number {
  if (!timeZone) return 0;
  try {
    const formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    const offsetAt = (ms: number): number => {
      const parts: Record<string, string> = {};
      for (const { type, value } of formatter.formatToParts(new Date(ms))) {
        parts[type] = value;
      }
      const asUtc = Date.UTC(
        Number(parts.year),
        Number(parts.month) - 1,
        Number(parts.day),
        Number(parts.hour),
        Number(parts.minute),
        Number(parts.second),
      );
      return Math.round((asUtc - ms) / 60_000);
    };
    /* Daylight saving always shifts clocks forward, so standard time is the minimum offset. */
    return Math.min(
      offsetAt(Date.UTC(2026, 0, 1, 12, 0, 0)),
      offsetAt(Date.UTC(2026, 6, 1, 12, 0, 0)),
    );
  } catch {
    return 0;
  }
}

/** Folds a StationArchive into a StationClimatology cube using standard-time year buckets. */
export async function buildArchiveClimatology(input: {
  stationId: string;
  archive: StationArchive;
  thresholds: SpeedThresholds;
  now: Date;
  utcOffsetMinutes?: number;
  years?: number;
  sectorCount?: number;
  slotMinutes?: number;
}): Promise<StationClimatology> {
  const yearsBack = input.years ?? ARCHIVE_CLIMATOLOGY_DEFAULT_YEARS;
  if (!Number.isInteger(yearsBack) || yearsBack < 1) {
    throw new Error(`station "${input.stationId}": years must be a positive integer`);
  }
  const sectorCount = input.sectorCount ?? ARCHIVE_CLIMATOLOGY_DEFAULT_SECTORS;
  const slotMinutes = input.slotMinutes ?? ARCHIVE_CLIMATOLOGY_DEFAULT_SLOT_MINUTES;
  const utcOffsetMinutes = input.utcOffsetMinutes ?? 0;
  const thresholdsMps = thresholdsToMps(input.thresholds);

  const accumulator = createClimatologyAccumulator({
    sectorCount,
    slotMinutes,
    thresholdsMps,
    utcOffsetMinutes,
  });

  const offsetMs = utcOffsetMinutes * 60_000;
  const nowMs = input.now.getTime();
  const currentYear = new Date(nowMs + offsetMs).getUTCFullYear();
  const firstYear = currentYear - (yearsBack - 1);
  const rangeFromMs = Date.UTC(firstYear, 0, 1) - offsetMs;

  const rawPoints = input.archive.readAll
    ? await input.archive.readAll(input.stationId)
    : await input.archive.readRange(input.stationId, rangeFromMs, nowMs + 1);

  const points = rawPoints.filter((point) => {
    const ms = Date.parse(point.observedAt);
    return ms >= rangeFromMs && ms <= nowMs;
  });

  foldClimatologyPoints(accumulator, points);

  const sampleCountByYear = new Map<number, number>();
  for (const point of points) {
    const localYear = new Date(Date.parse(point.observedAt) + offsetMs).getUTCFullYear();
    sampleCountByYear.set(localYear, (sampleCountByYear.get(localYear) ?? 0) + 1);
  }
  const coveredByYear = coveredSlotCountByYear(accumulator);
  const periodMinutes = inferArchivePeriodMinutes(points, slotMinutes);

  const years: ClimatologyYear[] = [];
  for (let year = firstYear; year <= currentYear; year += 1) {
    const from = Date.UTC(year, 0, 1) - offsetMs;
    const to = Math.min(Date.UTC(year + 1, 0, 1) - offsetMs, nowMs);
    const elapsedMs = Math.max(0, to - from);
    years.push({
      year,
      sampleCount: sampleCountByYear.get(year) ?? 0,
      expectedCount: Math.floor(elapsedMs / (periodMinutes * 60_000)),
      coveredSlotCount: coveredByYear.get(year) ?? 0,
      expectedSlotCount: Math.floor(elapsedMs / (slotMinutes * 60_000)),
    });
  }
  while (years.length > 1 && years[0]?.sampleCount === 0) years.shift();

  return {
    schemaVersion: STATION_CLIMATOLOGY_SCHEMA_VERSION,
    servedAt: input.now.toISOString(),
    stationId: input.stationId,
    sectorCount,
    slotMinutes,
    thresholdsMps,
    utcOffsetMinutes,
    years,
    cells: accumulatedCells(accumulator),
  };
}
