import {
  accumulatedCells,
  createClimatologyAccumulator,
  coveredSlotCountByYear,
  foldClimatologyPoints,
} from "../../climatology.js";
import {
  STATION_CLIMATOLOGY_SCHEMA_VERSION,
  type ClimatologyYear,
  type StationClimatology,
} from "../../contract-climatology.js";
import type { HistoryPoint } from "../../contract.js";
import { thresholdsToMps } from "../../derive.js";
import type { SpeedThresholds } from "../../derive.js";
import type { WindnerdStationConfig } from "../config.js";
import {
  fetchUpstreamText,
  logUpstreamFailure,
  resolveEnvironment,
  type ResolvedEnvironment,
  type ServerEnvironment,
} from "../environment.js";
import {
  WINDNERD_RECORDS_URL,
  loadWindnerdLocation,
  parseWindnerdRecords,
  windnerdHistoryPoints,
} from "./windnerd.js";

/* The vendor's own climatology road: its rose and daily pattern fan out one
 * records request per calendar year at the 180-minute period (verified
 * live 2026-08-19). */
export const CLIMATOLOGY_RECORD_PERIOD_MINUTES = 180;
/* TRIAL craft parameters, caller-movable: how far back the fan-out reaches
 * (the vendor's own views reach 8 years) and how the cube is bucketed. */
export const CLIMATOLOGY_DEFAULT_YEARS = 8;
export const CLIMATOLOGY_DEFAULT_SECTOR_COUNT = 16;
/* Owners can delete records in any year, so a closed year is no more final than
 * the running one. */
const YEAR_CACHE_TTL_SECONDS = 21_600;
const YEAR_FETCH_CONCURRENCY = 4;

export type WindnerdClimatologyOptions = {
  /** The consumer's speed-band bounds — a judgment parameter with no
   * default; it shapes every bandCounts stack during folding (the raw
   * yearly records cache is threshold-independent). */
  thresholds: SpeedThresholds;
  /** Calendar years to reach back, the current one included. */
  years?: number;
  sectorCount?: number;
  /** Slot width in minutes: a multiple of the 180-minute record period that
   * divides 1440 (180, 360, or 720). */
  slotMinutes?: number;
  environment?: ServerEnvironment;
  recordsUrl?: string;
  liveUrl?: string;
};

/** Builds the climatology cube from the vendor's yearly archive: one
 * records request per station-standard-time calendar year (cached 6 hours,
 * fetched with bounded concurrency), folded into (month, slot, sector) sums in
 * the station's STANDARD time. Any refused year fails the whole document —
 * a silently missing year would read as an outage. */
export async function loadWindnerdClimatology(
  config: WindnerdStationConfig,
  options: WindnerdClimatologyOptions,
): Promise<StationClimatology> {
  const environment = resolveEnvironment(options.environment);
  const yearsBack = options.years ?? CLIMATOLOGY_DEFAULT_YEARS;
  if (!Number.isInteger(yearsBack) || yearsBack < 1) {
    throw new Error(`WindNerd location ${config.locationId}: years must be a positive integer`);
  }
  const sectorCount = options.sectorCount ?? CLIMATOLOGY_DEFAULT_SECTOR_COUNT;
  const slotMinutes = options.slotMinutes ?? CLIMATOLOGY_RECORD_PERIOD_MINUTES;
  if (slotMinutes % CLIMATOLOGY_RECORD_PERIOD_MINUTES !== 0 || 1440 % slotMinutes !== 0) {
    throw new Error(
      `WindNerd location ${config.locationId}: slotMinutes must be a multiple of ` +
        `${CLIMATOLOGY_RECORD_PERIOD_MINUTES} that divides 1440, got ${slotMinutes}`,
    );
  }
  const thresholdsMps = thresholdsToMps(options.thresholds);
  const utcOffsetMinutes = await standardOffsetMinutes(config, environment, options);

  const accumulator = createClimatologyAccumulator({
    sectorCount,
    slotMinutes,
    thresholdsMps,
    utcOffsetMinutes,
  });
  const now = environment.now();
  const offsetMs = utcOffsetMinutes * 60_000;
  /* Year boundaries follow the station's standard clock so each slice matches
   * the local-standard-time year bucketed by foldClimatologyPoints. */
  const currentYear = new Date(now.getTime() + offsetMs).getUTCFullYear();
  const yearList = Array.from(
    { length: yearsBack },
    (_, index) => currentYear - (yearsBack - 1) + index,
  );

  const slices = await mapWithConcurrency(
    yearList,
    YEAR_FETCH_CONCURRENCY,
    async (year): Promise<{ year: number; from: number; to: number; points: HistoryPoint[] }> => {
      const from = Date.UTC(year, 0, 1) - offsetMs;
      const yearEnd = Date.UTC(year + 1, 0, 1) - offsetMs;
      const to = Math.min(yearEnd, now.getTime());
      const url = new URL(options.recordsUrl ?? WINDNERD_RECORDS_URL);
      url.searchParams.set("location_id", String(config.locationId));
      url.searchParams.set("from", new Date(from).toISOString());
      url.searchParams.set("to", new Date(yearEnd).toISOString());
      url.searchParams.set("period", String(CLIMATOLOGY_RECORD_PERIOD_MINUTES));
      const records = parseWindnerdRecords(
        await fetchUpstreamText(environment, {
          url,
          cacheKey: `windnerd/climo/${config.locationId}/${year}/${utcOffsetMinutes}/${CLIMATOLOGY_RECORD_PERIOD_MINUTES}`,
          cacheTtlSeconds: YEAR_CACHE_TTL_SECONDS,
          subject: `WindNerd location ${config.locationId} climatology ${year}`,
        }),
        config.locationId,
        config.hasPressure,
        config.hasTemperature,
      );
      return { year, from, to, points: windnerdHistoryPoints(records, config) };
    },
  );

  const years: ClimatologyYear[] = [];
  for (const slice of slices) {
    foldClimatologyPoints(accumulator, slice.points);
    const elapsedMs = Math.max(0, slice.to - slice.from);
    years.push({
      year: slice.year,
      sampleCount: slice.points.length,
      expectedCount: Math.floor(elapsedMs / (CLIMATOLOGY_RECORD_PERIOD_MINUTES * 60_000)),
      coveredSlotCount: 0 /* filled from the fold below */,
      expectedSlotCount: Math.floor(elapsedMs / (slotMinutes * 60_000)),
    });
  }
  const coveredByYear = coveredSlotCountByYear(accumulator);
  for (const ledger of years) {
    ledger.coveredSlotCount = coveredByYear.get(ledger.year) ?? 0;
  }

  /* A leading year with nothing at all predates the station; it neither
   * counts against coverage nor pads the ledger. An interior silent year
   * stays — that is a real outage. */
  while (years.length > 1 && years[0]?.sampleCount === 0) years.shift();

  return {
    schemaVersion: STATION_CLIMATOLOGY_SCHEMA_VERSION,
    servedAt: now.toISOString(),
    stationId: config.id,
    sectorCount,
    slotMinutes,
    thresholdsMps,
    utcOffsetMinutes,
    years,
    cells: accumulatedCells(accumulator),
  };
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  mapper: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = Array.from<R>({ length: items.length });
  let nextIndex = 0;
  const workerCount = Math.min(limit, items.length);
  const workers = Array.from({ length: workerCount }, async () => {
    while (nextIndex < items.length) {
      const current = nextIndex;
      nextIndex += 1;
      results[current] = await mapper(items[current] as T, current);
    }
  });
  await Promise.all(workers);
  return results;
}

/* The station's standard offset, from the cached location block. Unknown
 * degrades to UTC bucketing — and the document says so by echoing 0. */
async function standardOffsetMinutes(
  config: WindnerdStationConfig,
  environment: ResolvedEnvironment,
  options: WindnerdClimatologyOptions,
): Promise<number> {
  try {
    const cached = await loadWindnerdLocation(config, environment, { liveUrl: options.liveUrl });
    return cached.location?.standardUtcOffsetMinutes ?? 0;
  } catch (error) {
    logUpstreamFailure(
      environment,
      `${config.name} standard offset unavailable, bucketing in UTC`,
      error,
      { station: config.id },
    );
    return 0;
  }
}
