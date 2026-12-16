import type { History, HistoryPoint, Reading, Station, StationMeta } from "../../contract.js";
import { isCalm, normalizeDegrees, speedToMps, type SpeedUnit } from "../../derive.js";
import { plausibleWindMps } from "@azohra/meteo.core";
import type { CampbellStationConfig } from "../config.js";
import { defineStationAdapter, type StationAdapterOptions } from "../adapter.js";
import { fetchUpstreamText, logUpstreamFailure, type ResolvedEnvironment } from "../environment.js";

const HISTORY_CACHE_TTL_SECONDS = 120;
const MAX_RESPONSE_BYTES = 524_288;
const MAX_HISTORY_PAGES = 10;

export type CampbellAdapterOptions = StationAdapterOptions;

type CampbellField = {
  name: string;
  process: string;
  type: string;
  units: string;
};

type CampbellRecord = {
  time: string;
  no?: number;
  vals: unknown[];
};

export type CampbellTable = {
  fields: CampbellField[];
  records: CampbellRecord[];
  more: boolean;
};

type TableRole = "current" | "history";

export type CampbellFieldContract = {
  name: string;
  process?: string;
  type?: string;
  units?: string;
};

export type CampbellFieldMap = {
  current?: {
    windAvg?: string | CampbellFieldContract;
    windGust?: string | CampbellFieldContract;
    windLull?: string | CampbellFieldContract;
    windDirection?: string | CampbellFieldContract;
    speedUnit?: SpeedUnit;
  };
  history?: {
    windAvg?: string | CampbellFieldContract;
    windGust?: string | CampbellFieldContract;
    windLull?: string | CampbellFieldContract;
    windDirection?: string | CampbellFieldContract;
    temperature?: string | CampbellFieldContract | null;
    windChill?: string | CampbellFieldContract | null;
    speedUnit?: SpeedUnit;
  };
};

export const CAMPBELL_FIELD_CONTRACTS = {
  current: [
    { name: "Wind_Speed", process: "Avg", type: "xsd:float", units: "kilometers/hour" },
    { name: "Wind_Lull", process: "Min", type: "xsd:float", units: "kilometers/hour" },
    { name: "Wind_Gust", process: "Max", type: "xsd:float", units: "kilometers/hour" },
    { name: "WindDir", process: "Smp", type: "xsd:float", units: "degrees" },
  ],
  history: [
    { name: "Temp", process: "Smp", type: "xsd:float", units: "Deg C" },
    { name: "Wind_Chill", process: "Smp", type: "xsd:float", units: "Deg C" },
    { name: "WindDir", process: "Smp", type: "xsd:float", units: "degrees" },
    { name: "WS_kph_Max", process: "Max", type: "xsd:float", units: "kilometers/hour" },
    { name: "WS_kph_Avg", process: "Avg", type: "xsd:float", units: "kilometers/hour" },
    { name: "WS_kph_Min", process: "Min", type: "xsd:float", units: "kilometers/hour" },
  ],
} as const;

export type CampbellTableExpectation = {
  role: TableRole;
  tableName: string;
  stationName: string;
  intervalMs: number;
  subject: string;
  contracts?: readonly CampbellFieldContract[];
};

type ResolvedCurrentFields = {
  windAvg: CampbellFieldContract;
  windGust: CampbellFieldContract;
  windLull: CampbellFieldContract;
  windDirection: CampbellFieldContract;
  speedUnit: SpeedUnit;
};

type ResolvedHistoryFields = {
  windAvg: CampbellFieldContract;
  windGust: CampbellFieldContract;
  windLull: CampbellFieldContract;
  windDirection: CampbellFieldContract;
  temperature: CampbellFieldContract | null;
  windChill: CampbellFieldContract | null;
  speedUnit: SpeedUnit;
};

function toContract(
  override: string | CampbellFieldContract | undefined,
  fallback: CampbellFieldContract,
): CampbellFieldContract {
  if (override === undefined) return fallback;
  return typeof override === "string" ? { name: override } : override;
}

function resolveCurrentFields(fields?: CampbellFieldMap): ResolvedCurrentFields {
  const custom = fields?.current;
  return {
    windAvg: toContract(custom?.windAvg, CAMPBELL_FIELD_CONTRACTS.current[0]),
    windLull: toContract(custom?.windLull, CAMPBELL_FIELD_CONTRACTS.current[1]),
    windGust: toContract(custom?.windGust, CAMPBELL_FIELD_CONTRACTS.current[2]),
    windDirection: toContract(custom?.windDirection, CAMPBELL_FIELD_CONTRACTS.current[3]),
    speedUnit: custom?.speedUnit ?? "kmh",
  };
}

function resolveHistoryFields(fields?: CampbellFieldMap): ResolvedHistoryFields {
  const custom = fields?.history;
  return {
    temperature:
      custom?.temperature === null
        ? null
        : toContract(custom?.temperature, CAMPBELL_FIELD_CONTRACTS.history[0]),
    windChill:
      custom?.windChill === null
        ? null
        : toContract(custom?.windChill, CAMPBELL_FIELD_CONTRACTS.history[1]),
    windDirection: toContract(custom?.windDirection, CAMPBELL_FIELD_CONTRACTS.history[2]),
    windGust: toContract(custom?.windGust, CAMPBELL_FIELD_CONTRACTS.history[3]),
    windAvg: toContract(custom?.windAvg, CAMPBELL_FIELD_CONTRACTS.history[4]),
    windLull: toContract(custom?.windLull, CAMPBELL_FIELD_CONTRACTS.history[5]),
    speedUnit: custom?.speedUnit ?? "kmh",
  };
}

function sourceStationName(source: string): string {
  const colon = source.indexOf(":");
  return colon >= 0 ? source.slice(colon + 1) : source;
}

function tableExpectation(
  config: CampbellStationConfig,
  role: TableRole,
  contracts: readonly CampbellFieldContract[],
): CampbellTableExpectation {
  const tableName = role === "current" ? config.currentTable : config.historyTable;
  return {
    role,
    tableName,
    stationName: sourceStationName(config.source),
    intervalMs:
      role === "current"
        ? config.currentIntervalSeconds * 1_000
        : config.historyPeriodMinutes * 60_000,
    subject: `${config.name} ${tableName}`,
    contracts,
  };
}

function stationMeta(config: CampbellStationConfig): StationMeta {
  const hasTemp = config.fields?.history?.temperature !== null;
  return {
    id: config.id,
    name: config.name,
    sourceLabel: "Campbell logger",
    pageUrl: config.pageUrl ?? null,
    latitude: config.latitude ?? null,
    longitude: config.longitude ?? null,
    timeZone: config.timeZone,
    elevationM: config.elevationM ?? null,
    capabilities: { gustLull: true, temperature: hasTemp, conditions: false, history: true },
    samplingWindowSeconds: config.currentIntervalSeconds,
    recommendedPollSeconds: Math.max(config.currentIntervalSeconds, config.currentCacheTtlSeconds),
  };
}

type LatestAir = { temperatureC: number | null; windChillC: number | null };

function latestAirCacheKey(config: CampbellStationConfig): string {
  return `campbell/${config.baseUrl}/${config.source}/${config.historyTable}/latest-air`;
}

export const loadCampbellStation = defineStationAdapter<
  CampbellStationConfig,
  CampbellAdapterOptions
>({
  meta: stationMeta,
  load: async (config, { environment, historyHours, mode }) => {
    if (mode === "current") {
      const currentText = await fetchCurrentTable(config, environment);
      const nowMs = environment.now().getTime();
      const reading = parseCampbellCurrent(currentText, config, nowMs);
      warnOnHourSkew(environment, config, reading.observedAt, nowMs);
      const air = await peekLatestAir(config, environment);
      return {
        reading: { ...reading, temperatureC: air.temperatureC, windChillC: air.windChillC },
        history: null,
      };
    }

    const [currentSettled, historySettled] = await Promise.allSettled([
      fetchCurrentTable(config, environment),
      fetchHistoryTables(config, environment, historyHours),
    ]);

    if (currentSettled.status === "rejected") throw currentSettled.reason;
    const nowMs = environment.now().getTime();
    const current = parseCampbellCurrent(currentSettled.value, config, nowMs);
    warnOnHourSkew(environment, config, current.observedAt, nowMs);

    let air: LatestAir = { temperatureC: null, windChillC: null };
    let history: History | null = null;
    try {
      if (historySettled.status === "rejected") throw historySettled.reason;
      const parsed = extractCampbellHistory(historySettled.value, config);
      air = { temperatureC: parsed.latestTemperatureC, windChillC: parsed.latestWindChillC };
      history = { periodMinutes: config.historyPeriodMinutes, points: parsed.points };
      await environment.cache.put(
        latestAirCacheKey(config),
        JSON.stringify(air),
        HISTORY_CACHE_TTL_SECONDS,
      );
    } catch (error) {
      logUpstreamFailure(environment, `${config.name} history unavailable`, error, {
        station: config.id,
      });
    }

    return {
      reading: {
        ...current,
        temperatureC: air.temperatureC,
        windChillC: air.windChillC,
      },
      history,
    };
  },
});

export function loadCampbellCurrent(
  config: CampbellStationConfig,
  options: CampbellAdapterOptions = {},
): Promise<Station> {
  return loadCampbellStation(config, { ...options, mode: "current" });
}

async function peekLatestAir(
  config: CampbellStationConfig,
  environment: ResolvedEnvironment,
): Promise<LatestAir> {
  const cached = await environment.cache.get(latestAirCacheKey(config));
  if (cached == null) return { temperatureC: null, windChillC: null };
  try {
    const parsed: unknown = JSON.parse(cached);
    if (!isRecord(parsed)) throw new Error("not a record");
    return {
      temperatureC: finiteOrNull(parsed.temperatureC),
      windChillC: finiteOrNull(parsed.windChillC),
    };
  } catch {
    return { temperatureC: null, windChillC: null };
  }
}

function finiteOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

const HOUR_MS = 3_600_000;
const HOUR_SKEW_TOLERANCE_MS = 5 * 60_000;

function warnOnHourSkew(
  environment: ResolvedEnvironment,
  config: CampbellStationConfig,
  observedAtIso: string,
  nowMs: number,
): void {
  const skewMs = Math.abs(Date.parse(observedAtIso) - nowMs);
  if (Math.abs(skewMs - HOUR_MS) > HOUR_SKEW_TOLERANCE_MS) return;
  environment.logger({
    level: "warn",
    code: "clock_skew",
    message:
      `${config.name} current reading is ${Math.round(skewMs / 60_000)} min from now — ` +
      "the logger clock appears pinned to standard time; configure the fixed-offset zone " +
      `(Etc/GMT+8 for Pacific) instead of ${config.timeZone}, or vice versa`,
    detail: { station: config.id, timeZone: config.timeZone, skewMs },
  });
}

function fetchCurrentTable(config: CampbellStationConfig, environment: ResolvedEnvironment) {
  return fetchCampbellTable(config, environment, {
    table: config.currentTable,
    mode: "most-recent",
    p1: 1,
    order: "real-time",
    cacheTtlSeconds: config.currentCacheTtlSeconds,
  });
}

function historyExpectation(config: CampbellStationConfig): {
  mapping: ResolvedHistoryFields;
  expectation: CampbellTableExpectation;
} {
  const mapping = resolveHistoryFields(config.fields);
  const contracts: CampbellFieldContract[] = [
    ...(mapping.temperature != null ? [mapping.temperature] : []),
    ...(mapping.windChill != null ? [mapping.windChill] : []),
    mapping.windDirection,
    mapping.windGust,
    mapping.windAvg,
    mapping.windLull,
  ];
  return { mapping, expectation: tableExpectation(config, "history", contracts) };
}

async function fetchHistoryTables(
  config: CampbellStationConfig,
  environment: ResolvedEnvironment,
  historyHours: number,
): Promise<CampbellTable> {
  const { expectation } = historyExpectation(config);
  const firstText = await fetchCampbellTable(config, environment, {
    table: config.historyTable,
    mode: "backfill",
    p1: historyHours * 3_600,
    order: "collected",
    cacheTtlSeconds: HISTORY_CACHE_TTL_SECONDS,
  });
  let page = parseCampbellTable(firstText, expectation);
  const records: CampbellRecord[] = [...page.records];
  let pagesFetched = 1;

  while (page.more && pagesFetched < MAX_HISTORY_PAGES) {
    const last = records[records.length - 1];
    if (!last) break;
    const nextText = await fetchCampbellTable(config, environment, {
      table: config.historyTable,
      mode: last.no != null ? "since-record" : "since-time",
      p1: last.no != null ? last.no + 1 : last.time,
      order: "collected",
      cacheTtlSeconds: HISTORY_CACHE_TTL_SECONDS,
    });
    const next = parseCampbellTable(nextText, expectation);
    pagesFetched += 1;
    const added = next.records.filter((record) =>
      last.no != null && record.no != null ? record.no > last.no : record.time > last.time,
    );
    if (added.length === 0) break;
    records.push(...added);
    page = next;
  }

  return { fields: page.fields, records, more: page.more };
}

function fetchCampbellTable(
  config: CampbellStationConfig,
  environment: ResolvedEnvironment,
  query: {
    table: string;
    mode: "backfill" | "most-recent" | "since-record" | "since-time";
    p1: number | string;
    order: "collected" | "real-time";
    cacheTtlSeconds: number;
  },
) {
  const url = new URL(config.baseUrl);
  url.searchParams.set("command", "DataQuery");
  url.searchParams.set("uri", `${config.source}.${query.table}`);
  url.searchParams.set("format", "json");
  url.searchParams.set("mode", query.mode);
  url.searchParams.set("p1", String(query.p1));
  url.searchParams.set("p2", "");
  url.searchParams.set("headsig", "0");
  url.searchParams.set("nextpoll", "60000");
  url.searchParams.set("order", query.order);

  return fetchUpstreamText(environment, {
    url,
    cacheKey: `campbell/${config.baseUrl}/${config.source}/${query.table}/${query.mode}/${query.p1}/${query.order}`,
    cacheTtlSeconds: query.cacheTtlSeconds,
    subject: `${config.name} ${query.table}`,
    limitBytes: MAX_RESPONSE_BYTES,
  });
}

export function parseCampbellCurrent(
  value: string,
  config: CampbellStationConfig,
  nowMs: number = Date.now(),
): Reading {
  const mapping = resolveCurrentFields(config.fields);
  const contracts = [mapping.windAvg, mapping.windLull, mapping.windGust, mapping.windDirection];
  const expectation = tableExpectation(config, "current", contracts);
  const table = parseCampbellTable(value, expectation);
  const columns = columnIndexMap(table);
  if (table.records.length === 0) {
    throw new Error(`${expectation.subject} returned no readings`);
  }
  let chosenRecord: CampbellRecord | null = null;
  let windAvgMps: number | null = null;
  for (let index = table.records.length - 1; index >= 0; index -= 1) {
    const candidate = table.records[index] as CampbellRecord;
    const speed = campbellNullableSpeedMps(
      columns,
      candidate,
      mapping.windAvg.name,
      mapping.speedUnit,
      expectation.subject,
    );
    if (speed != null) {
      chosenRecord = candidate;
      windAvgMps = speed;
      break;
    }
  }
  if (chosenRecord == null || windAvgMps == null) {
    throw new Error(`${expectation.subject} is missing ${mapping.windAvg.name}`);
  }
  const rawDirection = campbellNullableDirection(
    columns,
    chosenRecord,
    mapping.windDirection.name,
    expectation.subject,
  );
  return {
    observedAt: naiveLocalToIso(chosenRecord.time, config.timeZone, { nearMs: nowMs }),
    windAvgMps,
    windDirectionDeg:
      isCalm(windAvgMps) || rawDirection == null ? null : normalizeDegrees(rawDirection),
    windGustMps: campbellNullableSpeedMps(
      columns,
      chosenRecord,
      mapping.windGust.name,
      mapping.speedUnit,
      expectation.subject,
    ),
    windLullMps: campbellNullableSpeedMps(
      columns,
      chosenRecord,
      mapping.windLull.name,
      mapping.speedUnit,
      expectation.subject,
    ),
    temperatureC: null,
    windChillC: null,
    conditions: null,
  };
}

export function parseCampbellHistory(
  value: string,
  config: CampbellStationConfig,
): { points: HistoryPoint[]; latestTemperatureC: number | null; latestWindChillC: number | null } {
  const { expectation } = historyExpectation(config);
  const table = parseCampbellTable(value, expectation);
  return extractCampbellHistory(table, config);
}

function extractCampbellHistory(
  table: CampbellTable,
  config: CampbellStationConfig,
): { points: HistoryPoint[]; latestTemperatureC: number | null; latestWindChillC: number | null } {
  const { mapping, expectation } = historyExpectation(config);
  const columns = columnIndexMap(table);
  const latest = lastRecord(table, expectation.subject);
  let previousMs: number | null = null;
  const points: HistoryPoint[] = [];
  for (const record of table.records) {
    const observedMs = naiveLocalToMs(record.time, config.timeZone, { afterMs: previousMs });
    previousMs = observedMs;
    const observedAt = new Date(observedMs).toISOString();
    const windAvgMps = campbellNullableSpeedMps(
      columns,
      record,
      mapping.windAvg.name,
      mapping.speedUnit,
      expectation.subject,
    );
    if (windAvgMps == null) continue;
    const rawDirection = campbellNullableDirection(
      columns,
      record,
      mapping.windDirection.name,
      expectation.subject,
    );
    points.push({
      observedAt,
      windAvgMps,
      windGustMps: campbellNullableSpeedMps(
        columns,
        record,
        mapping.windGust.name,
        mapping.speedUnit,
        expectation.subject,
      ),
      windLullMps: campbellNullableSpeedMps(
        columns,
        record,
        mapping.windLull.name,
        mapping.speedUnit,
        expectation.subject,
      ),
      windDirectionDeg:
        isCalm(windAvgMps) || rawDirection == null ? null : normalizeDegrees(rawDirection),
      temperatureC:
        mapping.temperature == null
          ? null
          : campbellNullableNumber(columns, record, mapping.temperature.name, expectation.subject),
    });
  }
  return {
    points,
    latestTemperatureC:
      mapping.temperature == null
        ? null
        : campbellNullableNumber(columns, latest, mapping.temperature.name, expectation.subject),
    latestWindChillC:
      mapping.windChill == null
        ? null
        : campbellNullableNumber(columns, latest, mapping.windChill.name, expectation.subject),
  };
}

export function parseCampbellTable(
  value: string,
  expectation: CampbellTableExpectation,
): CampbellTable {
  const subject = expectation.subject;
  const data: unknown = JSON.parse(value);
  if (!isRecord(data) || typeof data.more !== "boolean") {
    throw new Error(`${subject} returned an incomplete response`);
  }
  const head = data.head;
  if (!isRecord(head) || !isRecord(head.environment)) {
    throw new Error(`${subject} returned no table definition`);
  }
  if (
    head.environment.station_name !== expectation.stationName ||
    head.environment.table_name !== expectation.tableName ||
    head.environment.interval !== expectation.intervalMs
  ) {
    throw new Error(`${subject} returned the wrong table`);
  }
  if (!Array.isArray(head.fields) || !Array.isArray(data.data)) {
    throw new Error(`${subject} returned invalid records`);
  }

  const fields = head.fields.map((field): CampbellField => {
    if (
      !isRecord(field) ||
      typeof field.name !== "string" ||
      typeof field.process !== "string" ||
      typeof field.type !== "string" ||
      typeof field.units !== "string"
    ) {
      throw new Error(`${subject} returned an invalid field`);
    }
    return { name: field.name, process: field.process, type: field.type, units: field.units };
  });
  const records = data.data.map((record): CampbellRecord => {
    if (!isRecord(record) || typeof record.time !== "string" || !Array.isArray(record.vals)) {
      throw new Error(`${subject} returned an invalid record`);
    }
    if (record.vals.length !== fields.length) {
      throw new Error(`${subject} record does not match its fields`);
    }
    return {
      time: record.time,
      ...(typeof record.no === "number" && Number.isInteger(record.no) ? { no: record.no } : {}),
      vals: record.vals,
    };
  });

  const fieldByName = new Map(fields.map((field) => [field.name, field]));
  const contracts = expectation.contracts ?? CAMPBELL_FIELD_CONTRACTS[expectation.role];
  for (const contract of contracts) {
    const field = fieldByName.get(contract.name);
    if (
      !field ||
      (contract.type !== undefined && field.type !== contract.type) ||
      (contract.process !== undefined && field.process !== contract.process) ||
      (contract.units !== undefined && field.units !== contract.units)
    ) {
      throw new Error(`${subject} field ${contract.name} changed`);
    }
  }

  return { fields, records, more: data.more };
}

function columnIndexMap(table: CampbellTable): Map<string, number> {
  const columns = new Map<string, number>();
  for (let index = 0; index < table.fields.length; index += 1) {
    columns.set((table.fields[index] as CampbellField).name, index);
  }
  return columns;
}

function lastRecord(table: CampbellTable, subject: string): CampbellRecord {
  const record = table.records[table.records.length - 1];
  if (!record) throw new Error(`${subject} returned no readings`);
  return record;
}

/* Campbell CRBasic loggers emit "NAN" or null when a sensor opens or skips a
 * scan; treat those cells as absent instead of discarding the whole table. */
function campbellNullableNumber(
  columns: Map<string, number>,
  record: CampbellRecord,
  fieldName: string,
  subject: string,
): number | null {
  const index = columns.get(fieldName);
  if (index === undefined) throw new Error(`${subject} is missing ${fieldName}`);
  const value = record.vals[index];
  if (value == null) return null;
  if (typeof value === "string" && value.trim().toUpperCase() === "NAN") return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  throw new Error(`${subject} returned an invalid ${fieldName}`);
}

function campbellNullableSpeedMps(
  columns: Map<string, number>,
  record: CampbellRecord,
  fieldName: string,
  speedUnit: SpeedUnit,
  subject: string,
): number | null {
  const raw = campbellNullableNumber(columns, record, fieldName, subject);
  if (raw == null) return null;
  const mps = speedToMps(raw, speedUnit);
  try {
    return plausibleWindMps(mps, subject);
  } catch {
    throw new Error(`${subject} returned an invalid ${fieldName}`);
  }
}

function campbellNullableDirection(
  columns: Map<string, number>,
  record: CampbellRecord,
  fieldName: string,
  subject: string,
): number | null {
  const value = campbellNullableNumber(columns, record, fieldName, subject);
  if (value == null) return null;
  if (value < 0 || value > 360) {
    throw new Error(`${subject} returned an invalid ${fieldName}`);
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

const NAIVE_LOCAL_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/;
const DAY_MS = 86_400_000;
const BRACKET_STEP_MS = 14 * DAY_MS;

type ZoneTransition = {
  atMs: number;
  afterOffsetMs: number;
  afterEndMs: number;
};

type ZoneOffsetBracket = {
  startMs: number;
  endMs: number;
  offsetMs: number;
  /** Inclusive lower bound on naive local wall-clock (`guess`) guaranteed unique to `offsetMs`. */
  localStartMs: number;
  /** Exclusive upper bound on naive local wall-clock (`guess`) guaranteed unique to `offsetMs`. */
  localEndMs: number;
  startExact: boolean;
  endExact: boolean;
  transition: ZoneTransition | null;
};

const zoneFormatters = new Map<string, Intl.DateTimeFormat>();
const zoneBrackets = new Map<string, ZoneOffsetBracket>();

function zoneFormatter(timeZone: string): Intl.DateTimeFormat {
  const cached = zoneFormatters.get(timeZone);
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
  zoneFormatters.set(timeZone, formatter);
  return formatter;
}

function zoneOffsetMs(instantMs: number, timeZone: string): number {
  let year = 0;
  let month = 0;
  let day = 0;
  let hour = 0;
  let minute = 0;
  let second = 0;
  for (const { type, value } of zoneFormatter(timeZone).formatToParts(new Date(instantMs))) {
    switch (type) {
      case "year":
        year = Number(value);
        break;
      case "month":
        month = Number(value);
        break;
      case "day":
        day = Number(value);
        break;
      case "hour":
        hour = Number(value);
        break;
      case "minute":
        minute = Number(value);
        break;
      case "second":
        second = Number(value);
        break;
    }
  }
  return Date.UTC(year, month - 1, day, hour, minute, second) - instantMs;
}

/* Every probe stays on a whole second: Intl truncates sub-second parts, so
 * zoneOffsetMs is only exact there — and transitions sit on whole seconds. */
function findOffsetTransition(
  lowMs: number,
  highMs: number,
  lowOffsetMs: number,
  timeZone: string,
): number {
  let low = lowMs;
  let high = highMs;
  while (high - low > 1_000) {
    const middle = low + Math.floor((high - low) / 2_000) * 1_000;
    if (zoneOffsetMs(middle, timeZone) === lowOffsetMs) {
      low = middle;
    } else {
      high = middle;
    }
  }
  return high;
}

function lookupBracketOffsetMs(guess: number, timeZone: string): number | null {
  let bracket = zoneBrackets.get(timeZone);
  if (bracket === undefined) return null;

  if (guess >= bracket.localStartMs && guess < bracket.localEndMs) {
    return bracket.offsetMs;
  }

  /* Advancing past a previously discovered transition into the post-transition regime. */
  if (bracket.transition != null) {
    const { atMs, afterOffsetMs, afterEndMs } = bracket.transition;
    const postLocalStartMs = Math.max(atMs + bracket.offsetMs, atMs + afterOffsetMs);
    if (guess >= postLocalStartMs) {
      bracket = {
        startMs: atMs,
        endMs: afterEndMs,
        offsetMs: afterOffsetMs,
        localStartMs: postLocalStartMs,
        localEndMs: afterEndMs - DAY_MS,
        startExact: true,
        endExact: false,
        transition: null,
      };
      zoneBrackets.set(timeZone, bracket);
      if (guess < bracket.localEndMs) return bracket.offsetMs;
    }
  }

  /* Forward lazy extension in 14-day steps (below the 28-day minimum transition spacing
   * across IANA zones, so at most one transition can sit inside any step). */
  if (
    !bracket.endExact &&
    guess >= bracket.localEndMs &&
    guess < bracket.localEndMs + BRACKET_STEP_MS
  ) {
    const nextEnd = bracket.endMs + BRACKET_STEP_MS;
    const nextOffset = zoneOffsetMs(nextEnd, timeZone);
    if (nextOffset === bracket.offsetMs) {
      bracket.endMs = nextEnd;
      bracket.localEndMs = nextEnd - DAY_MS;
      if (guess >= bracket.localStartMs && guess < bracket.localEndMs) return bracket.offsetMs;
    } else {
      const transitionAt = findOffsetTransition(bracket.endMs, nextEnd, bracket.offsetMs, timeZone);
      const afterOffsetMs = zoneOffsetMs(transitionAt, timeZone);
      bracket.endMs = transitionAt;
      bracket.endExact = true;
      bracket.localEndMs = Math.min(transitionAt + bracket.offsetMs, transitionAt + afterOffsetMs);
      bracket.transition =
        afterOffsetMs === nextOffset
          ? { atMs: transitionAt, afterOffsetMs, afterEndMs: nextEnd }
          : null;
      if (guess >= bracket.localStartMs && guess < bracket.localEndMs) return bracket.offsetMs;
      if (bracket.transition != null) {
        const postLocalStartMs = Math.max(
          transitionAt + bracket.offsetMs,
          transitionAt + afterOffsetMs,
        );
        if (guess >= postLocalStartMs) {
          bracket = {
            startMs: transitionAt,
            endMs: nextEnd,
            offsetMs: afterOffsetMs,
            localStartMs: postLocalStartMs,
            localEndMs: nextEnd - DAY_MS,
            startExact: true,
            endExact: false,
            transition: null,
          };
          zoneBrackets.set(timeZone, bracket);
          if (guess < bracket.localEndMs) return bracket.offsetMs;
        }
      }
    }
    return null;
  }

  /* Symmetric backward extension for reverse-chronological scans within 14 days. */
  if (
    !bracket.startExact &&
    guess < bracket.localStartMs &&
    guess >= bracket.localStartMs - BRACKET_STEP_MS
  ) {
    const nextStart = bracket.startMs - BRACKET_STEP_MS;
    const prevOffset = zoneOffsetMs(nextStart, timeZone);
    if (prevOffset === bracket.offsetMs) {
      bracket.startMs = nextStart;
      bracket.localStartMs = nextStart + DAY_MS;
      if (guess >= bracket.localStartMs && guess < bracket.localEndMs) return bracket.offsetMs;
    } else {
      const transitionAt = findOffsetTransition(nextStart, bracket.startMs, prevOffset, timeZone);
      const beforeOffsetMs = zoneOffsetMs(transitionAt - 1_000, timeZone);
      bracket.startMs = transitionAt;
      bracket.startExact = true;
      bracket.localStartMs = Math.max(
        transitionAt + beforeOffsetMs,
        transitionAt + bracket.offsetMs,
      );
      if (guess >= bracket.localStartMs && guess < bracket.localEndMs) return bracket.offsetMs;
    }
    return null;
  }

  return null;
}

function pickCandidate(
  candidates: number[],
  context: { afterMs?: number | null; nearMs?: number },
): number {
  const earliest = candidates[0] as number;
  if (candidates.length === 1) return earliest;
  if (context.afterMs != null) {
    const afterMs = context.afterMs;
    return (
      candidates.find((candidate) => candidate > afterMs) ??
      (candidates[candidates.length - 1] as number)
    );
  }
  if (context.nearMs != null) {
    const nearMs = context.nearMs;
    return candidates.reduce((best, candidate) =>
      Math.abs(candidate - nearMs) < Math.abs(best - nearMs) ? candidate : best,
    );
  }
  return earliest;
}

function naiveLocalToMs(
  naive: string,
  timeZone: string,
  context: { afterMs?: number | null; nearMs?: number } = {},
): number {
  const match = NAIVE_LOCAL_TIME.exec(naive);
  if (!match) throw new Error(`invalid station-local time: ${naive}`);
  const [, yearText, monthText, dayText, hourText, minuteText, secondText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  const guess = Date.UTC(year, month - 1, day, hour, minute, second);
  const normalized = new Date(guess);
  if (
    normalized.getUTCFullYear() !== year ||
    normalized.getUTCMonth() !== month - 1 ||
    normalized.getUTCDate() !== day ||
    normalized.getUTCHours() !== hour ||
    normalized.getUTCMinutes() !== minute ||
    normalized.getUTCSeconds() !== second
  ) {
    throw new Error(`invalid station-local time: ${naive}`);
  }

  const cachedOffset = lookupBracketOffsetMs(guess, timeZone);
  if (cachedOffset !== null) return guess - cachedOffset;

  const prevOffset = zoneOffsetMs(guess - DAY_MS, timeZone);
  const curOffset = zoneOffsetMs(guess, timeZone);
  const nextOffset = zoneOffsetMs(guess + DAY_MS, timeZone);
  if (prevOffset === curOffset && curOffset === nextOffset) {
    zoneBrackets.set(timeZone, {
      startMs: guess - DAY_MS,
      endMs: guess + DAY_MS,
      offsetMs: curOffset,
      localStartMs: guess,
      localEndMs: guess,
      startExact: false,
      endExact: false,
      transition: null,
    });
    return guess - curOffset;
  }

  const offsets = [...new Set([prevOffset, curOffset, nextOffset])];
  const valid = offsets
    .map((offset) => guess - offset)
    .filter((candidate) => zoneOffsetMs(candidate, timeZone) === guess - candidate)
    .sort((a, b) => a - b);

  if (valid.length > 0) return pickCandidate(valid, context);

  const before = Math.min(...offsets);
  const after = Math.max(...offsets);
  const low = guess - after;
  const high = guess - before;
  const lowOffset = zoneOffsetMs(low, timeZone);
  return findOffsetTransition(low, high, lowOffset, timeZone);
}

export function naiveLocalToIso(
  naive: string,
  timeZone: string,
  context: { afterMs?: number | null; nearMs?: number } = {},
): string {
  return new Date(naiveLocalToMs(naive, timeZone, context)).toISOString();
}
