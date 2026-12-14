import {
  STATION_SCHEMA_VERSION,
  stationSchema,
  unavailableStation,
  type History,
  type Station,
  type StationCurrent,
  type StationFeed,
  type StationHistory,
  type StationLiveFrame,
  type StationMeta,
} from "../contract.js";
import { loadCampbellStation } from "./adapters/campbell.js";
import { loadEcowittHistory, loadEcowittStation } from "./adapters/ecowitt.js";
import { loadHolfuyStation } from "./adapters/holfuy.js";
import { loadMetarHistory, loadMetarStation } from "./adapters/metar.js";
import { loadOpenWindMapHistory, loadOpenWindMapStation } from "./adapters/openwindmap.js";
import { loadTempestHistory, loadTempestStation, openTempestLive } from "./adapters/tempest.js";
import { loadWindnerdHistory, loadWindnerdStation } from "./adapters/windnerd.js";
import type { WindnerdRecordPeriodMinutes } from "../windnerd.js";
import { loadWindnerdClimatology } from "./adapters/windnerd-climatology.js";
import { openWindnerdLive } from "./adapters/windnerd-live.js";
import {
  aggregateArchivePoints,
  buildArchiveClimatology,
  inferArchivePeriodMinutes,
  readingToArchiveSample,
  standardOffsetForTimeZone,
  type StationArchive,
} from "./archive.js";
import type { StationClimatology } from "../contract-climatology.js";
import type { SpeedThresholds } from "../derive.js";
import {
  stationConfigSchema,
  type CustomStationConfig,
  type CustomStationIdentity,
  type StationConfig,
  type StationConfigInput,
} from "./config.js";
import {
  logUpstreamFailure,
  resolveEnvironment,
  unavailableReasonForError,
  type ResolvedEnvironment,
  type ServerEnvironment,
} from "./environment.js";
import type { ZodError } from "zod";

export const DEFAULT_HISTORY_HOURS = 6;

export type StationsResolver = (
  request?: Request,
) => Promise<StationConfigInput[]> | StationConfigInput[];
export type StationsInput = StationConfigInput[] | StationsResolver;

export type AssembledStation = { config: StationConfig } | { degraded: Station };

export type LoadStationFeedOptions = {
  stations: StationsInput;
  primaryStationId?: string;
  historyHours?: number;
  maxHistoryHours?: number;
  environment?: ServerEnvironment;
  request?: Request;
};

export type LoadStationCurrentOptions = LoadStationFeedOptions & {
  stationId: string;
};

export class UnknownStationError extends Error {
  constructor(stationId: string) {
    super(`no station is configured with id "${stationId}"`);
    this.name = "UnknownStationError";
  }
}

export class StationLiveUnsupportedError extends Error {
  constructor(stationId: string) {
    super(`station "${stationId}" has no live stream`);
    this.name = "StationLiveUnsupportedError";
  }
}

export type OpenStationLiveOptions = {
  stations: StationsInput;
  stationId: string;
  environment?: ServerEnvironment;
  signal?: AbortSignal;
  request?: Request;
};

export function supportsStationLive(config: StationConfig): boolean {
  switch (config.vendor) {
    case "windnerd":
      return true;
    case "tempest":
      return config.deviceId != null;
    case "custom":
      return typeof config.openLive === "function";
    default:
      return false;
  }
}

/** Validates that a station exists and has a live stream without opening an upstream connection. */
export function assertAssembledStationLiveSupported(
  assembled: ReadonlyArray<AssembledStation>,
  stationId: string,
): StationConfig {
  const entry = findAssembledStation(assembled, stationId);
  if (!entry) throw new UnknownStationError(stationId);
  if ("degraded" in entry || !supportsStationLive(entry.config)) {
    throw new StationLiveUnsupportedError(stationId);
  }
  return entry.config;
}

/**
 * Opens the live stream for one configured station. Unknown ids throw
 * UnknownStationError; stations without a live stream — and stations whose
 * config failed validation — throw StationLiveUnsupportedError; connect
 * failures reject with the upstream error. One call is one upstream
 * connection.
 */
export async function openStationLive(
  options: OpenStationLiveOptions,
): Promise<ReadableStream<StationLiveFrame>> {
  const environment = resolveEnvironment(options.environment);
  const assembled = assembleStations(
    await resolveStations({ stations: options.stations, request: options.request }, environment),
    environment,
  );
  return openAssembledStationLive(assembled, options.stationId, environment, options.signal);
}

export async function openAssembledStationLive(
  assembled: ReadonlyArray<AssembledStation>,
  stationId: string,
  environment: ResolvedEnvironment,
  signal?: AbortSignal,
): Promise<ReadableStream<StationLiveFrame>> {
  const config = assertAssembledStationLiveSupported(assembled, stationId);
  switch (config.vendor) {
    case "windnerd":
      return openWindnerdLive(config, { environment, signal });
    case "tempest":
      return openTempestLive(config, { environment, signal });
    case "custom":
      if (config.openLive == null) throw new StationLiveUnsupportedError(stationId);
      return config.openLive({
        environment,
        signal,
        station: customStationIdentity(config),
      });
    default:
      throw new StationLiveUnsupportedError(stationId);
  }
}

export class StationHistoryUnsupportedError extends Error {
  constructor(stationId: string) {
    super(`station "${stationId}" has no browsable archive`);
    this.name = "StationHistoryUnsupportedError";
  }
}

export type LoadStationHistoryOptions = {
  stations: StationsInput;
  stationId: string;
  fromMs: number;
  toMs: number;
  periodMinutes: number;
  environment?: ServerEnvironment;
  request?: Request;
};

/**
 * Loads one requested archive window for one configured station — the
 * pan/zoom road. Unknown ids throw UnknownStationError; stations whose
 * vendor or configuration keeps no reachable archive — and stations whose
 * config failed validation — throw StationHistoryUnsupportedError.
 */
export async function loadStationHistory(
  options: LoadStationHistoryOptions,
): Promise<StationHistory> {
  const environment = resolveEnvironment(options.environment);
  const assembled = assembleStations(
    await resolveStations({ stations: options.stations, request: options.request }, environment),
    environment,
  );
  return loadAssembledStationHistory(assembled, options, environment);
}

export async function loadAssembledStationHistory(
  assembled: ReadonlyArray<AssembledStation>,
  options: Pick<LoadStationHistoryOptions, "stationId" | "fromMs" | "toMs" | "periodMinutes">,
  environment: ResolvedEnvironment,
): Promise<StationHistory> {
  const entry = findAssembledStation(assembled, options.stationId);
  if (!entry) throw new UnknownStationError(options.stationId);
  if ("degraded" in entry) throw new StationHistoryUnsupportedError(options.stationId);

  const history = await loadHistoryForConfig(entry.config, options, environment);
  return {
    schemaVersion: STATION_SCHEMA_VERSION,
    servedAt: environment.now().toISOString(),
    stationId: options.stationId,
    history,
  };
}

async function readArchiveHistory(
  stationId: string,
  archive: StationArchive,
  query: { fromMs: number; toMs: number; periodMinutes: number },
): Promise<History> {
  const raw = await archive.readRange(stationId, query.fromMs, query.toMs);
  const points = aggregateArchivePoints(raw, query.periodMinutes);
  return { periodMinutes: query.periodMinutes, points };
}

async function loadHistoryForConfig(
  config: StationConfig,
  query: { fromMs: number; toMs: number; periodMinutes: number },
  environment: ResolvedEnvironment,
): Promise<History> {
  switch (config.vendor) {
    case "windnerd":
      return loadWindnerdHistory(
        config,
        {
          fromMs: query.fromMs,
          toMs: query.toMs,
          periodMinutes: query.periodMinutes as WindnerdRecordPeriodMinutes,
        },
        { environment },
      );
    case "tempest":
      if (config.deviceId != null) {
        return loadTempestHistory(config, query, { environment });
      }
      if (config.archive != null) {
        return readArchiveHistory(config.id, config.archive, query);
      }
      throw new StationHistoryUnsupportedError(config.id);
    case "ecowitt":
      if (config.archive != null) {
        const archived = await readArchiveHistory(config.id, config.archive, query);
        if (archived.points.length > 0) return archived;
      }
      return loadEcowittHistory(config, query, { environment });
    case "openwindmap":
      return loadOpenWindMapHistory(config, query, { environment });
    case "metar":
      return loadMetarHistory(config, query, { environment });
    case "campbell":
    case "holfuy":
      if (config.archive != null) {
        return readArchiveHistory(config.id, config.archive, query);
      }
      throw new StationHistoryUnsupportedError(config.id);
    case "custom":
      if (config.loadHistory != null) {
        return config.loadHistory(query, {
          environment,
          station: customStationIdentity(config),
        });
      }
      if (config.archive != null) {
        return readArchiveHistory(config.id, config.archive, query);
      }
      throw new StationHistoryUnsupportedError(config.id);
  }
}

export class StationClimatologyUnsupportedError extends Error {
  constructor(stationId: string) {
    super(`station "${stationId}" has no climatology archive`);
    this.name = "StationClimatologyUnsupportedError";
  }
}

export type LoadStationClimatologyOptions = {
  stations: StationsInput;
  stationId: string;
  /** The consumer's speed-band bounds — a judgment parameter, no default. */
  thresholds: SpeedThresholds;
  years?: number;
  sectorCount?: number;
  slotMinutes?: number;
  environment?: ServerEnvironment;
  request?: Request;
};

/**
 * Builds the climatology document for one configured station. Unknown ids
 * throw UnknownStationError; stations without a climatology archive — and
 * stations whose config failed validation — throw
 * StationClimatologyUnsupportedError.
 */
export async function loadStationClimatology(
  options: LoadStationClimatologyOptions,
): Promise<StationClimatology> {
  const environment = resolveEnvironment(options.environment);
  const assembled = assembleStations(
    await resolveStations({ stations: options.stations, request: options.request }, environment),
    environment,
  );
  return loadAssembledStationClimatology(assembled, options, environment);
}

export async function loadAssembledStationClimatology(
  assembled: ReadonlyArray<AssembledStation>,
  options: Pick<
    LoadStationClimatologyOptions,
    "stationId" | "thresholds" | "years" | "sectorCount" | "slotMinutes"
  >,
  environment: ResolvedEnvironment,
): Promise<StationClimatology> {
  const entry = findAssembledStation(assembled, options.stationId);
  if (!entry) throw new UnknownStationError(options.stationId);
  if ("degraded" in entry) throw new StationClimatologyUnsupportedError(options.stationId);

  const config = entry.config;
  if (config.vendor === "windnerd") {
    return loadWindnerdClimatology(config, {
      thresholds: options.thresholds,
      years: options.years,
      sectorCount: options.sectorCount,
      slotMinutes: options.slotMinutes,
      environment,
    });
  }
  if (config.vendor === "custom" && config.loadClimatology != null) {
    return config.loadClimatology(
      {
        thresholds: options.thresholds,
        years: options.years,
        sectorCount: options.sectorCount,
        slotMinutes: options.slotMinutes,
      },
      { environment, station: customStationIdentity(config) },
    );
  }
  if (config.archive != null) {
    const now = environment.now();
    return buildArchiveClimatology({
      stationId: config.id,
      archive: config.archive,
      thresholds: options.thresholds,
      now,
      utcOffsetMinutes: standardOffsetForTimeZone(config.timeZone, now.getUTCFullYear()),
      years: options.years,
      sectorCount: options.sectorCount,
      slotMinutes: options.slotMinutes,
    });
  }
  throw new StationClimatologyUnsupportedError(options.stationId);
}

export async function loadStationFeed(options: LoadStationFeedOptions): Promise<StationFeed> {
  const environment = resolveEnvironment(options.environment);
  const assembled = assembleStations(await resolveStations(options, environment), environment);
  return loadAssembledStationFeed(assembled, options, environment);
}

export async function loadAssembledStationFeed(
  assembled: ReadonlyArray<AssembledStation>,
  options: Pick<LoadStationFeedOptions, "primaryStationId" | "historyHours" | "maxHistoryHours">,
  environment: ResolvedEnvironment,
): Promise<StationFeed> {
  const historyHours = effectiveHistoryHours(options);
  const stations = await Promise.all(
    assembled.map((entry) => loadAssembledStation(entry, environment, historyHours, "full")),
  );
  return {
    schemaVersion: STATION_SCHEMA_VERSION,
    servedAt: environment.now().toISOString(),
    primaryStationId: options.primaryStationId ?? null,
    stations,
  };
}

export async function loadStationCurrent(
  options: LoadStationCurrentOptions,
): Promise<StationCurrent> {
  const environment = resolveEnvironment(options.environment);
  const assembled = assembleStations(await resolveStations(options, environment), environment);
  return loadAssembledStationCurrent(assembled, options, environment);
}

export async function loadAssembledStationCurrent(
  assembled: ReadonlyArray<AssembledStation>,
  options: Pick<LoadStationCurrentOptions, "stationId" | "historyHours" | "maxHistoryHours">,
  environment: ResolvedEnvironment,
): Promise<StationCurrent> {
  const entry = findAssembledStation(assembled, options.stationId);
  if (!entry) throw new UnknownStationError(options.stationId);
  const station = await loadAssembledStation(
    entry,
    environment,
    effectiveHistoryHours(options),
    "current",
  );
  return {
    schemaVersion: STATION_SCHEMA_VERSION,
    servedAt: environment.now().toISOString(),
    station,
  };
}

export async function resolveAssembledStations(
  stations: StationsInput,
  environment: ResolvedEnvironment,
  request?: Request,
): Promise<AssembledStation[]> {
  return assembleStations(await resolveStations({ stations, request }, environment), environment);
}

function findAssembledStation(
  assembled: ReadonlyArray<AssembledStation>,
  stationId: string,
): AssembledStation | undefined {
  return assembled.find(
    (candidate) =>
      ("config" in candidate ? candidate.config.id : candidate.degraded.id) === stationId,
  );
}

async function resolveStations(
  options: { stations: StationsInput; request?: Request },
  environment: ResolvedEnvironment,
): Promise<StationConfigInput[]> {
  if (Array.isArray(options.stations)) return options.stations;
  const resolved = await options.stations(options.request);
  if (!Array.isArray(resolved)) {
    environment.logger({
      level: "error",
      code: "resolver_invalid",
      message: "stations resolver returned a non-array; serving an empty feed",
      detail: { returned: typeof resolved },
    });
    return [];
  }
  return resolved;
}

function effectiveHistoryHours(options: {
  historyHours?: number;
  maxHistoryHours?: number;
}): number {
  const ceiling = options.maxHistoryHours ?? DEFAULT_HISTORY_HOURS;
  const requested = options.historyHours;
  const wanted =
    requested != null && Number.isFinite(requested) && requested > 0 ? requested : ceiling;
  return options.maxHistoryHours != null ? Math.min(wanted, options.maxHistoryHours) : wanted;
}

export function assembleStations(
  candidates: StationConfigInput[],
  environment: ResolvedEnvironment,
): AssembledStation[] {
  const seen = new Set<string>();
  return candidates.map((candidate, index): AssembledStation => {
    const result = stationConfigSchema.safeParse(candidate);
    if (!result.success) {
      environment.logger({
        level: "warn",
        code: "config_invalid",
        message: `station config at index ${index} is invalid — serving it unavailable (not_configured)`,
        detail: { index, issues: describeIssues(result.error) },
      });
      const meta = scavengedMeta(candidate, index);
      seen.add(meta.id);
      return { degraded: unavailableStation(meta, "not_configured") };
    }
    if (seen.has(result.data.id)) {
      environment.logger({
        level: "warn",
        code: "duplicate_station",
        message:
          `duplicate station id "${result.data.id}" at index ${index} — ` +
          "serving the duplicate unavailable (not_configured); ids must be unique per feed",
        detail: { index, station: result.data.id },
      });
      return { degraded: unavailableStation(configFallbackMeta(result.data), "not_configured") };
    }
    seen.add(result.data.id);
    return { config: result.data };
  });
}

function describeIssues(error: ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.join(".") || "(config)"}: ${issue.message}`)
    .join("; ");
}

function scavengedMeta(candidate: unknown, index: number): StationMeta {
  const record =
    typeof candidate === "object" && candidate !== null
      ? (candidate as Record<string, unknown>)
      : {};
  const id = typeof record.id === "string" && record.id.length > 0 ? record.id : `station-${index}`;
  const name = typeof record.name === "string" && record.name.length > 0 ? record.name : id;
  return {
    id,
    name,
    sourceLabel: typeof record.vendor === "string" ? record.vendor : "unknown",
    pageUrl: null,
    latitude: null,
    longitude: null,
    timeZone: null,
    elevationM: null,
    capabilities: { gustLull: false, temperature: false, conditions: false, history: false },
    samplingWindowSeconds: null,
    recommendedPollSeconds: 60,
  };
}

function configFallbackMeta(config: StationConfig): StationMeta {
  return {
    id: config.id,
    name: config.name,
    sourceLabel: config.vendor,
    pageUrl: null,
    latitude: config.latitude ?? null,
    longitude: config.longitude ?? null,
    timeZone: config.timeZone ?? null,
    elevationM: config.elevationM ?? null,
    capabilities: {
      gustLull: false,
      temperature: false,
      conditions: false,
      history: config.archive != null,
    },
    samplingWindowSeconds: null,
    recommendedPollSeconds: 60,
  };
}

async function loadAssembledStation(
  entry: AssembledStation,
  environment: ResolvedEnvironment,
  historyHours: number,
  mode: "full" | "current",
): Promise<Station> {
  if ("degraded" in entry) return entry.degraded;
  const loaded = await loadStation(entry.config, environment, historyHours, mode).catch((error) =>
    neverThrewButDid(entry.config, environment, error),
  );
  return applyStationArchive(entry.config, loaded, environment, historyHours, mode);
}

type ArchiveWatermark = { minMs: number; maxMs: number };

const archiveWatermarks = new WeakMap<StationArchive, Map<string, ArchiveWatermark>>();

function watermarkFor(archive: StationArchive, stationId: string): ArchiveWatermark | undefined {
  return archiveWatermarks.get(archive)?.get(stationId);
}

function updateWatermark(
  archive: StationArchive,
  stationId: string,
  minMs: number,
  maxMs: number,
): void {
  let byStation = archiveWatermarks.get(archive);
  if (!byStation) {
    byStation = new Map();
    archiveWatermarks.set(archive, byStation);
  }
  const existing = byStation.get(stationId);
  if (!existing) {
    byStation.set(stationId, { minMs, maxMs });
  } else {
    existing.minMs = Math.min(existing.minMs, minMs);
    existing.maxMs = Math.max(existing.maxMs, maxMs);
  }
}

async function applyStationArchive(
  config: StationConfig,
  station: Station,
  environment: ResolvedEnvironment,
  historyHours: number,
  mode: "full" | "current",
): Promise<Station> {
  const archive = config.archive;
  if (archive == null) return station;

  const withHistoryCap: Station =
    station.capabilities.history === true
      ? station
      : { ...station, capabilities: { ...station.capabilities, history: true } };

  if (withHistoryCap.status !== "ok") return withHistoryCap;

  const deduped = new Map<string, ReturnType<typeof readingToArchiveSample>>();
  for (const point of withHistoryCap.history?.points ?? []) {
    deduped.set(point.observedAt, point);
  }
  const currentSample = readingToArchiveSample(withHistoryCap.reading);
  deduped.set(currentSample.observedAt, currentSample);

  const watermark = watermarkFor(archive, config.id);
  const toAppend: Array<ReturnType<typeof readingToArchiveSample>> = [];
  let batchMinMs = Infinity;
  let batchMaxMs = -Infinity;
  for (const sample of deduped.values()) {
    const ms = Date.parse(sample.observedAt);
    if (!Number.isFinite(ms)) continue;
    if (watermark != null && ms >= watermark.minMs && ms <= watermark.maxMs) continue;
    toAppend.push(sample);
    if (ms < batchMinMs) batchMinMs = ms;
    if (ms > batchMaxMs) batchMaxMs = ms;
  }

  if (toAppend.length > 0) {
    try {
      await archive.append(config.id, toAppend);
      updateWatermark(archive, config.id, batchMinMs, batchMaxMs);
    } catch (error) {
      logUpstreamFailure(environment, `${config.name} archive write failed`, error, {
        station: config.id,
      });
    }
  }

  if (mode === "current") return withHistoryCap;
  if (withHistoryCap.history != null && withHistoryCap.history.points.length >= 2) {
    return withHistoryCap;
  }

  try {
    const nowMs = environment.now().getTime();
    const fromMs = nowMs - historyHours * 3_600_000;
    const points = await archive.readRange(config.id, fromMs, nowMs + 1);
    if (points.length === 0) return withHistoryCap;
    const fallbackMinutes = Math.max(1, Math.round(withHistoryCap.recommendedPollSeconds / 60));
    const periodMinutes = inferArchivePeriodMinutes(points, fallbackMinutes);
    return {
      ...withHistoryCap,
      history: { periodMinutes, points },
    };
  } catch (error) {
    logUpstreamFailure(environment, `${config.name} archive read failed`, error, {
      station: config.id,
    });
    return withHistoryCap;
  }
}

async function loadStation(
  config: StationConfig,
  environment: ResolvedEnvironment,
  historyHours: number,
  mode: "full" | "current",
): Promise<Station> {
  switch (config.vendor) {
    case "windnerd":
      return loadWindnerdStation(config, { historyHours, mode, environment });
    case "tempest":
      return loadTempestStation(config, { historyHours, mode, environment });
    case "campbell":
      return loadCampbellStation(config, { historyHours, mode, environment });
    case "ecowitt":
      return loadEcowittStation(config, { historyHours, mode, environment });
    case "holfuy":
      return loadHolfuyStation(config, { historyHours, mode, environment });
    case "openwindmap":
      return loadOpenWindMapStation(config, { historyHours, mode, environment });
    case "metar":
      return loadMetarStation(config, { historyHours, mode, environment });
    case "custom":
      return loadCustomStation(config, environment, historyHours, mode);
  }
}

async function loadCustomStation(
  config: CustomStationConfig,
  environment: ResolvedEnvironment,
  historyHours: number,
  mode: "full" | "current",
): Promise<Station> {
  let returned: Station;
  try {
    returned = await config.load({
      environment,
      historyHours,
      mode,
      station: customStationIdentity(config),
    });
  } catch (error) {
    logUpstreamFailure(environment, `${config.name} live wind unavailable`, error, {
      station: config.id,
    });
    return unavailableStation(configFallbackMeta(config), unavailableReasonForError(error));
  }
  const parsed = stationSchema.safeParse(returned);
  if (!parsed.success) {
    environment.logger({
      level: "error",
      code: "custom_contract_break",
      message: `${config.name} custom loader returned an invalid Station`,
      detail: { station: config.id, issues: describeIssues(parsed.error) },
    });
    return unavailableStation(configFallbackMeta(config), "contract_break");
  }
  return mode === "current" && parsed.data.status === "ok"
    ? { ...parsed.data, history: null }
    : parsed.data;
}

function customStationIdentity(config: CustomStationConfig): CustomStationIdentity {
  return {
    id: config.id,
    name: config.name,
    elevationM: config.elevationM ?? null,
    latitude: config.latitude ?? null,
    longitude: config.longitude ?? null,
    timeZone: config.timeZone ?? null,
    pageUrl: config.pageUrl ?? null,
  };
}

function neverThrewButDid(
  config: StationConfig,
  environment: ResolvedEnvironment,
  error: unknown,
): Station {
  environment.logger({
    level: "error",
    code: "adapter_threw",
    message: `${config.name} adapter threw instead of degrading`,
    detail: { error: error instanceof Error ? error.message : String(error), station: config.id },
  });
  return unavailableStation(configFallbackMeta(config), "contract_break");
}
