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
import { parsedTimestampsOf } from "../geometry.js";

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

type IndexedSample = { ms: number; sample: StationSample };

function lowerBoundSample(list: ReadonlyArray<IndexedSample>, targetMs: number): number {
  let low = 0;
  let high = list.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if ((list[mid] as IndexedSample).ms < targetMs) low = mid + 1;
    else high = mid;
  }
  return low;
}

/** Bounded in-memory StationArchive, deduplicated by observedAt and sorted ascending. */
export function memoryStationArchive(
  options: { maxSamplesPerStation?: number } = {},
): StationArchive {
  const maxSamples = options.maxSamplesPerStation ?? DEFAULT_MAX_SAMPLES_PER_STATION;
  const byStation = new Map<string, IndexedSample[]>();

  return {
    append(stationId, samples) {
      if (samples.length === 0) return;
      let list = byStation.get(stationId);
      if (!list) {
        list = [];
        byStation.set(stationId, list);
      }

      /* Fast path: append strictly ascending / tail-overwriting samples in O(1) each. */
      let outOfOrderIndex = -1;
      for (let index = 0; index < samples.length; index += 1) {
        const sample = samples[index] as StationSample;
        const ms = Date.parse(sample.observedAt);
        const last = list[list.length - 1];
        if (!last || ms > last.ms) {
          list.push({ ms, sample });
        } else if (ms === last.ms) {
          list[list.length - 1] = { ms, sample };
        } else {
          outOfOrderIndex = index;
          break;
        }
      }

      /* Out-of-order / backfill batch: sort+dedupe the remaining incoming slice once
       * and merge with the existing sorted list in a single O(N + M) pass. */
      if (outOfOrderIndex !== -1) {
        const remaining = samples.length - outOfOrderIndex;
        if (remaining === 1) {
          const sample = samples[outOfOrderIndex] as StationSample;
          const ms = Date.parse(sample.observedAt);
          const pos = lowerBoundSample(list, ms);
          if (list[pos]?.ms === ms) {
            list[pos] = { ms, sample };
          } else {
            list.splice(pos, 0, { ms, sample });
          }
        } else {
          const batch: IndexedSample[] = [];
          for (let i = outOfOrderIndex; i < samples.length; i += 1) {
            const sample = samples[i] as StationSample;
            batch.push({ ms: Date.parse(sample.observedAt), sample });
          }
          /* Array.prototype.sort is stable, so later samples win on identical timestamps. */
          batch.sort((a, b) => a.ms - b.ms);
          let uniqueCount = 0;
          for (let i = 0; i < batch.length; i += 1) {
            const entry = batch[i] as IndexedSample;
            if (uniqueCount > 0 && (batch[uniqueCount - 1] as IndexedSample).ms === entry.ms) {
              batch[uniqueCount - 1] = entry;
            } else {
              batch[uniqueCount] = entry;
              uniqueCount += 1;
            }
          }
          batch.length = uniqueCount;

          const merged: IndexedSample[] = [];
          let i = 0;
          let j = 0;
          while (i < list.length && j < batch.length) {
            const existing = list[i] as IndexedSample;
            const incoming = batch[j] as IndexedSample;
            if (existing.ms < incoming.ms) {
              merged.push(existing);
              i += 1;
            } else if (incoming.ms < existing.ms) {
              merged.push(incoming);
              j += 1;
            } else {
              merged.push(incoming);
              i += 1;
              j += 1;
            }
          }
          while (i < list.length) {
            merged.push(list[i] as IndexedSample);
            i += 1;
          }
          while (j < batch.length) {
            merged.push(batch[j] as IndexedSample);
            j += 1;
          }
          list = merged;
          byStation.set(stationId, list);
        }
      }

      if (list.length > maxSamples) {
        list.splice(0, list.length - maxSamples);
      }
    },
    readRange(stationId, fromMs, toMs) {
      const list = byStation.get(stationId);
      if (!list || list.length === 0 || fromMs >= toMs) return [];
      const start = lowerBoundSample(list, fromMs);
      const end = lowerBoundSample(list, toMs);
      const out: StationSample[] = [];
      for (let index = start; index < end; index += 1) {
        out.push((list[index] as IndexedSample).sample);
      }
      return out;
    },
    readAll(stationId) {
      const list = byStation.get(stationId);
      if (!list || list.length === 0) return [];
      return list.map((entry) => entry.sample);
    },
  };
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isNonNegativeFinite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isPositiveFinite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/* Fast structural validator matching `historyPointSchema`; delegates to Zod on
 * any mismatch so invalid records report identical ZodError paths and messages. */
function parseArchiveSample(parsed: unknown): IndexedSample {
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    const sample = historyPointSchema.parse(parsed);
    return { ms: Date.parse(sample.observedAt), sample };
  }
  const raw = parsed as Record<string, unknown>;
  const observedAt = raw.observedAt;
  const windAvgMps = raw.windAvgMps;
  const windGustMps = raw.windGustMps;
  const windLullMps = raw.windLullMps;
  const windDirectionDeg = raw.windDirectionDeg;
  const temperatureC = raw.temperatureC;

  const ms = typeof observedAt === "string" ? Date.parse(observedAt) : Number.NaN;
  if (
    !Number.isFinite(ms) ||
    !isNonNegativeFinite(windAvgMps) ||
    !(windGustMps === null || isNonNegativeFinite(windGustMps)) ||
    !(windLullMps === null || isNonNegativeFinite(windLullMps)) ||
    !(
      windDirectionDeg === null ||
      (typeof windDirectionDeg === "number" &&
        Number.isFinite(windDirectionDeg) &&
        windDirectionDeg >= 0 &&
        windDirectionDeg < 360)
    ) ||
    !(temperatureC === null || isFiniteNumber(temperatureC))
  ) {
    const sample = historyPointSchema.parse(parsed);
    return { ms: Date.parse(sample.observedAt), sample };
  }

  const seaLevelPressureHpa = raw.seaLevelPressureHpa;
  const windVectorAvgMps = raw.windVectorAvgMps;
  const temperatureMinC = raw.temperatureMinC;
  const temperatureMaxC = raw.temperatureMaxC;
  const seaLevelPressureMinHpa = raw.seaLevelPressureMinHpa;
  const seaLevelPressureMaxHpa = raw.seaLevelPressureMaxHpa;

  if (
    !(
      seaLevelPressureHpa === undefined ||
      seaLevelPressureHpa === null ||
      isPositiveFinite(seaLevelPressureHpa)
    ) ||
    !(
      windVectorAvgMps === undefined ||
      windVectorAvgMps === null ||
      isNonNegativeFinite(windVectorAvgMps)
    ) ||
    !(
      temperatureMinC === undefined ||
      temperatureMinC === null ||
      isFiniteNumber(temperatureMinC)
    ) ||
    !(
      temperatureMaxC === undefined ||
      temperatureMaxC === null ||
      isFiniteNumber(temperatureMaxC)
    ) ||
    !(
      seaLevelPressureMinHpa === undefined ||
      seaLevelPressureMinHpa === null ||
      isPositiveFinite(seaLevelPressureMinHpa)
    ) ||
    !(
      seaLevelPressureMaxHpa === undefined ||
      seaLevelPressureMaxHpa === null ||
      isPositiveFinite(seaLevelPressureMaxHpa)
    )
  ) {
    const sample = historyPointSchema.parse(parsed);
    return { ms: Date.parse(sample.observedAt), sample };
  }

  const sample: StationSample = {
    observedAt: observedAt as string,
    windAvgMps,
    windGustMps,
    windLullMps,
    windDirectionDeg,
    temperatureC,
  };
  if (seaLevelPressureHpa !== undefined) sample.seaLevelPressureHpa = seaLevelPressureHpa;
  if (windVectorAvgMps !== undefined) sample.windVectorAvgMps = windVectorAvgMps;
  if (temperatureMinC !== undefined) sample.temperatureMinC = temperatureMinC;
  if (temperatureMaxC !== undefined) sample.temperatureMaxC = temperatureMaxC;
  if (seaLevelPressureMinHpa !== undefined) sample.seaLevelPressureMinHpa = seaLevelPressureMinHpa;
  if (seaLevelPressureMaxHpa !== undefined) sample.seaLevelPressureMaxHpa = seaLevelPressureMaxHpa;

  return { ms, sample };
}

/** Serializes archive samples to newline-delimited JSON, sorted ascending by time. */
export function serializeArchiveJsonl(samples: ReadonlyArray<StationSample>): string {
  if (samples.length === 0) return "";
  const deduped = new Map<string, StationSample>();
  for (const sample of samples) deduped.set(sample.observedAt, sample);
  const indexed: IndexedSample[] = [];
  let sorted = true;
  let prevMs = Number.NEGATIVE_INFINITY;
  for (const sample of deduped.values()) {
    const ms = Date.parse(sample.observedAt);
    if (ms < prevMs) sorted = false;
    prevMs = ms;
    indexed.push({ ms, sample });
  }
  if (!sorted) indexed.sort((a, b) => a.ms - b.ms);
  const lines: string[] = [];
  for (let i = 0; i < indexed.length; i += 1) {
    lines.push(JSON.stringify((indexed[i] as IndexedSample).sample));
  }
  return `${lines.join("\n")}\n`;
}

/** Parses newline-delimited JSON into validated, deduplicated, ascending StationSample records. */
export function parseArchiveJsonl(text: string): StationSample[] {
  const deduped = new Map<string, IndexedSample>();
  let lineNumber = 0;
  let pos = 0;
  const length = text.length;
  while (pos <= length) {
    lineNumber += 1;
    const newline = text.indexOf("\n", pos);
    const end = newline === -1 ? length : newline;
    const rawLine =
      end > pos && text.charCodeAt(end - 1) === 13
        ? text.slice(pos, end - 1)
        : text.slice(pos, end);
    const line = rawLine.trim();
    if (line !== "") {
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        throw new Error(`archive JSONL line ${lineNumber} is not valid JSON`);
      }
      const entry = parseArchiveSample(parsed);
      deduped.set(entry.sample.observedAt, entry);
    }
    if (newline === -1) break;
    pos = newline + 1;
  }
  const entries: IndexedSample[] = [];
  let sorted = true;
  let prevMs = Number.NEGATIVE_INFINITY;
  for (const entry of deduped.values()) {
    if (entry.ms < prevMs) sorted = false;
    prevMs = entry.ms;
    entries.push(entry);
  }
  if (!sorted) entries.sort((a, b) => a.ms - b.ms);
  const out: StationSample[] = [];
  for (let i = 0; i < entries.length; i += 1) {
    out.push((entries[i] as IndexedSample).sample);
  }
  return out;
}

/** Infers the median sample spacing in minutes (at least 1), or returns fallbackMinutes. */
export function inferArchivePeriodMinutes(
  samples: ReadonlyArray<StationSample>,
  fallbackMinutes = 5,
): number {
  if (samples.length < 2) return fallbackMinutes;
  const { ms } = parsedTimestampsOf(samples);
  const gaps: number[] = [];
  for (let index = 1; index < ms.length; index += 1) {
    const delta = (ms[index] as number) - (ms[index - 1] as number);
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
    let pressureMin: number | null = null;
    let pressureMax: number | null = null;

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
        const lo = point.temperatureMinC ?? point.temperatureC;
        const hi = point.temperatureMaxC ?? point.temperatureC;
        tempMin = tempMin == null ? lo : Math.min(tempMin, lo);
        tempMax = tempMax == null ? hi : Math.max(tempMax, hi);
      }
      if (point.seaLevelPressureHpa != null) {
        pressureSum += point.seaLevelPressureHpa;
        pressureCount += 1;
        const lo = point.seaLevelPressureMinHpa ?? point.seaLevelPressureHpa;
        const hi = point.seaLevelPressureMaxHpa ?? point.seaLevelPressureHpa;
        pressureMin = pressureMin == null ? lo : Math.min(pressureMin, lo);
        pressureMax = pressureMax == null ? hi : Math.max(pressureMax, hi);
      }
    }

    const windAvgMps = speedSum / group.length;
    /* Divide vector sums by the full bucket (including calms as zero vectors) so
     * the vector mean speed never exceeds the scalar mean speed. */
    const vector = directed > 0 ? componentsToWind(uSum / group.length, vSum / group.length) : null;
    return {
      observedAt: new Date(bucketStart).toISOString(),
      windAvgMps,
      windGustMps: gustMax,
      windLullMps: lullMin,
      windDirectionDeg:
        isCalm(windAvgMps) || vector == null || vector.speedMps < 1e-9 ? null : vector.directionDeg,
      ...(vector != null ? { windVectorAvgMps: vector.speedMps } : {}),
      temperatureC: tempCount > 0 ? tempSum / tempCount : null,
      ...(tempMin != null ? { temperatureMinC: tempMin } : {}),
      ...(tempMax != null ? { temperatureMaxC: tempMax } : {}),
      ...(pressureCount > 0 ? { seaLevelPressureHpa: pressureSum / pressureCount } : {}),
      ...(pressureMin != null ? { seaLevelPressureMinHpa: pressureMin } : {}),
      ...(pressureMax != null ? { seaLevelPressureMaxHpa: pressureMax } : {}),
    };
  });
}

const standardOffsetFormatters = new Map<string, Intl.DateTimeFormat>();

function getStandardOffsetFormatter(timeZone: string): Intl.DateTimeFormat {
  const cached = standardOffsetFormatters.get(timeZone);
  if (cached) return cached;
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
  standardOffsetFormatters.set(timeZone, formatter);
  return formatter;
}

/** Standard-time (non-DST) UTC offset in minutes for an IANA time zone; 0 when absent or unknown. */
export function standardOffsetForTimeZone(
  timeZone: string | null | undefined,
  referenceYear: number = new Date().getUTCFullYear(),
): number {
  if (!timeZone) return 0;
  try {
    const formatter = getStandardOffsetFormatter(timeZone);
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
      offsetAt(Date.UTC(referenceYear, 0, 1, 12, 0, 0)),
      offsetAt(Date.UTC(referenceYear, 6, 1, 12, 0, 0)),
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

  const rawMs = parsedTimestampsOf(rawPoints).ms;
  const points: StationSample[] = [];
  for (let index = 0; index < rawPoints.length; index += 1) {
    const ms = rawMs[index] as number;
    if (ms >= rangeFromMs && ms <= nowMs) points.push(rawPoints[index] as StationSample);
  }

  foldClimatologyPoints(accumulator, points);

  const sampleCountByYear = new Map<number, number>();
  const pointMs = parsedTimestampsOf(points).ms;
  const dayMs = 86_400_000;
  let lastDay = Number.NaN;
  let lastYear = 0;
  for (let index = 0; index < pointMs.length; index += 1) {
    const localMs = (pointMs[index] as number) + offsetMs;
    const day = Math.floor(localMs / dayMs);
    if (day !== lastDay) {
      lastDay = day;
      lastYear = new Date(day * dayMs).getUTCFullYear();
    }
    sampleCountByYear.set(lastYear, (sampleCountByYear.get(lastYear) ?? 0) + 1);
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
