import type { History, HistoryPoint, Reading, StationTelemetry } from "../../contract.js";
import { emptyConditions } from "../../contract.js";
import { isCalm, normalizeDegrees, seaLevelPressureHpa, speedToMps } from "../../derive.js";
import { UpstreamError, plausibleWindMps } from "@azohra/meteo.core";
import type { EcowittStationConfig } from "../config.js";
import { defineStationAdapter, type StationAdapterOptions } from "../adapter.js";
import { aggregateArchivePoints, readingToArchiveSample, type StationSample } from "../archive.js";
import { fetchUpstreamText, logUpstreamFailure, resolveEnvironment } from "../environment.js";

const ECOWITT_REAL_TIME_URL = "https://api.ecowitt.net/api/v3/device/real_time";
const ECOWITT_HISTORY_URL = "https://api.ecowitt.net/api/v3/device/history";
const CACHE_TTL_SECONDS = 60;
const HISTORY_PAST_CACHE_TTL_SECONDS = 21_600;
const HISTORY_LIVE_CACHE_TTL_SECONDS = 300;
const DAY_MS = 86_400_000;
const INHG_TO_HPA = 33.8638866667;
const INCH_TO_MM = 25.4;

/* The field groups this adapter reads; anything else the account's other
 * sensors publish is left off the request entirely. */
const ECOWITT_CALL_BACK = "outdoor,wind,pressure,rainfall,rainfall_piezo,solar_and_uvi,battery";
const ECOWITT_HISTORY_CALL_BACK = "outdoor.temperature,wind,pressure.absolute";

/* Every request pins SI units explicitly, so the payload never needs unit
 * parsing: °C, hPa, m/s, mm, W/m². The defaults are imperial. */
const ECOWITT_UNIT_PARAMS = {
  temp_unitid: "1",
  pressure_unitid: "3",
  wind_speed_unitid: "6",
  rainfall_unitid: "12",
  solar_irradiance_unitid: "16",
} as const;

/* Ecowitt reports supply voltage under sensor-specific keys: WS90 haptic array,
 * WS80 ultrasonic, WS68 wireless anemometer, WS85 ultrasonic/haptic, and WS69
 * (which reports binary 0/1 unless unit is "V"). */
const ECOWITT_VOLTAGE_KEYS = [
  "haptic_array_battery",
  "ws80_sensor",
  "ws68_sensor",
  "ws85_sensor",
  "ws69_sensor",
  "sensor_array",
] as const;

const ECOWITT_BINARY_FALLBACK_KEYS = new Set(["ws69_sensor", "sensor_array"]);

export type EcowittAdapterOptions = StationAdapterOptions & {
  realTimeUrl?: string;
  historyUrl?: string;
};

export type EcowittHistoryQuery = {
  fromMs: number;
  toMs: number;
  periodMinutes: number;
};

export type EcowittObservation = {
  reading: Reading;
  telemetry: StationTelemetry | null;
};

export type EcowittPushObservation = EcowittObservation & {
  sample: StationSample;
};

export const loadEcowittStation = defineStationAdapter<EcowittStationConfig, EcowittAdapterOptions>(
  {
    meta: (config) => ({
      id: config.id,
      name: config.name,
      sourceLabel: "Ecowitt",
      pageUrl: config.pageUrl ?? null,
      latitude: config.latitude ?? null,
      longitude: config.longitude ?? null,
      timeZone: config.timeZone ?? null,
      elevationM: config.elevationM ?? null,
      capabilities: {
        gustLull: true,
        temperature: true,
        conditions: true,
        history: true,
        battery: config.hasBattery,
      },
      samplingWindowSeconds: null,
      recommendedPollSeconds: 60,
    }),
    load: async (config, { environment, historyHours, mode, options }) => {
      const url = new URL(options.realTimeUrl ?? ECOWITT_REAL_TIME_URL);
      url.searchParams.set("application_key", config.applicationKey);
      url.searchParams.set("api_key", config.apiKey);
      url.searchParams.set("mac", config.mac);
      url.searchParams.set("call_back", ECOWITT_CALL_BACK);
      for (const [name, value] of Object.entries(ECOWITT_UNIT_PARAMS)) {
        url.searchParams.set(name, value);
      }

      const nowMs = environment.now().getTime();
      const shouldFetchHistory = mode === "full";

      const [realTimeText, historySettled] = await Promise.all([
        fetchUpstreamText(environment, {
          url,
          /* Keyed on the device alone: credentials must never leak into a shared cache. */
          cacheKey: `ecowitt/${config.mac}`,
          cacheTtlSeconds: CACHE_TTL_SECONDS,
          subject: `Ecowitt device ${config.mac}`,
        }),
        shouldFetchHistory
          ? loadEcowittHistory(
              config,
              {
                fromMs: nowMs - historyHours * 3_600_000,
                toMs: nowMs + 1,
                periodMinutes: 5,
              },
              { environment, historyUrl: options.historyUrl },
            ).then(
              (history) => ({ ok: true as const, history }),
              (error: unknown) => ({ ok: false as const, error }),
            )
          : Promise.resolve(null),
      ]);

      const observation = parseEcowittRealTime(realTimeText, config);
      if (observation == null) return { unavailable: "not_reporting" };

      let history: History | null = null;
      if (historySettled != null) {
        if (historySettled.ok) {
          if (historySettled.history.points.length > 0) {
            history = historySettled.history;
          }
        } else {
          logUpstreamFailure(
            environment,
            `${config.name} device history unavailable`,
            historySettled.error,
            { station: config.id },
          );
        }
      }

      return {
        reading: observation.reading,
        history,
        telemetry: config.hasBattery ? observation.telemetry : null,
      };
    },
  },
);

type EcowittCycleSpec = { cycleType: "5min" | "30min" | "4hour" | "1day"; periodMinutes: number };

function ecowittCycleFor(periodMinutes: number): EcowittCycleSpec {
  if (periodMinutes >= 1440) return { cycleType: "1day", periodMinutes: 1440 };
  if (periodMinutes >= 240) return { cycleType: "4hour", periodMinutes: 240 };
  if (periodMinutes >= 30) return { cycleType: "30min", periodMinutes: 30 };
  return { cycleType: "5min", periodMinutes: 5 };
}

function formatEcowittUtcDateTime(ms: number): string {
  return new Date(ms).toISOString().slice(0, 19).replace("T", " ");
}

/** Fetches a history window from Ecowitt Cloud API v3 `/api/v3/device/history`. */
export async function loadEcowittHistory(
  config: EcowittStationConfig,
  query: EcowittHistoryQuery,
  options: EcowittAdapterOptions = {},
): Promise<History> {
  if (
    !Number.isFinite(query.fromMs) ||
    !Number.isFinite(query.toMs) ||
    query.fromMs >= query.toMs
  ) {
    throw new Error(`Ecowitt device ${config.mac}: history window is empty`);
  }
  const environment = resolveEnvironment(options.environment);
  const cycle = ecowittCycleFor(query.periodMinutes);
  const fromDayMs = Math.floor(query.fromMs / DAY_MS) * DAY_MS;
  const toDayMs = Math.ceil(query.toMs / DAY_MS) * DAY_MS;

  const url = new URL(options.historyUrl ?? ECOWITT_HISTORY_URL);
  url.searchParams.set("application_key", config.applicationKey);
  url.searchParams.set("api_key", config.apiKey);
  url.searchParams.set("mac", config.mac);
  url.searchParams.set("start_date", formatEcowittUtcDateTime(fromDayMs));
  url.searchParams.set("end_date", formatEcowittUtcDateTime(toDayMs));
  url.searchParams.set("cycle_type", cycle.cycleType);
  url.searchParams.set("call_back", ECOWITT_HISTORY_CALL_BACK);
  url.searchParams.set("temp_unitid", ECOWITT_UNIT_PARAMS.temp_unitid);
  url.searchParams.set("pressure_unitid", ECOWITT_UNIT_PARAMS.pressure_unitid);
  url.searchParams.set("wind_speed_unitid", ECOWITT_UNIT_PARAMS.wind_speed_unitid);

  const fromDay = new Date(fromDayMs).toISOString().slice(0, 10);
  const toDay = new Date(toDayMs).toISOString().slice(0, 10);
  const past = toDayMs <= environment.now().getTime();
  const text = await fetchUpstreamText(environment, {
    url,
    cacheKey: `ecowitt/${config.mac}/history/${cycle.cycleType}/${fromDay}-${toDay}`,
    cacheTtlSeconds: past ? HISTORY_PAST_CACHE_TTL_SECONDS : HISTORY_LIVE_CACHE_TTL_SECONDS,
    subject: `Ecowitt device ${config.mac} history`,
  });

  const parsed = parseEcowittHistory(text, config, cycle.periodMinutes);
  const sliced = parsed.points.filter((point) => {
    const ms = Date.parse(point.observedAt);
    return ms >= query.fromMs && ms < query.toMs;
  });
  if (query.periodMinutes > cycle.periodMinutes) {
    return {
      periodMinutes: query.periodMinutes,
      points: aggregateArchivePoints(sliced, query.periodMinutes),
    };
  }
  return { periodMinutes: cycle.periodMinutes, points: sliced };
}

export function parseEcowittHistory(
  value: string,
  config: Pick<EcowittStationConfig, "mac" | "elevationM">,
  periodMinutes: number,
): History {
  const envelope: unknown = JSON.parse(value);
  if (!isRecord(envelope) || typeof envelope.code !== "number") {
    throw new Error("Ecowitt returned no response envelope");
  }
  if (envelope.code !== 0) {
    const message = `Ecowitt refused the request: ${String(envelope.msg)} (code ${envelope.code})`;
    throw envelope.code === -1 || envelope.code === 45001
      ? new UpstreamError(message, "rate_limited")
      : new UpstreamError(message);
  }
  const data = isRecord(envelope.data) ? envelope.data : {};
  const wind = section(data, "wind");
  if (!wind) return { periodMinutes, points: [] };

  const speedList = historySeriesMap(wind, "wind_speed");
  const gustList = historySeriesMap(wind, "wind_gust");
  const dirList = historySeriesMap(wind, "wind_direction");
  const outdoor = section(data, "outdoor");
  const tempList = outdoor ? historySeriesMap(outdoor, "temperature") : new Map<number, number>();
  const pressure = section(data, "pressure");
  const absPressureList = pressure
    ? historySeriesMap(pressure, "absolute")
    : new Map<number, number>();

  const timestamps = [...speedList.keys()].sort((a, b) => a - b);
  const points: HistoryPoint[] = [];
  for (const epochSec of timestamps) {
    const rawSpeed = speedList.get(epochSec);
    if (rawSpeed == null) continue;
    const windAvgMps = windSpeedMps(rawSpeed);
    const rawGust = gustList.get(epochSec);
    const rawDir = dirList.get(epochSec);
    const temperatureC = tempList.get(epochSec) ?? null;
    const stationPressure = absPressureList.get(epochSec) ?? null;

    points.push({
      observedAt: new Date(epochSec * 1_000).toISOString(),
      windAvgMps,
      windGustMps: rawGust == null ? null : windSpeedMps(rawGust),
      windLullMps: null,
      windDirectionDeg:
        isCalm(windAvgMps) || rawDir == null ? null : normalizeDegrees(directionDegrees(rawDir)),
      temperatureC,
      seaLevelPressureHpa:
        stationPressure != null && stationPressure > 0 && config.elevationM != null
          ? seaLevelPressureHpa(stationPressure, config.elevationM, temperatureC)
          : null,
    });
  }
  return { periodMinutes, points };
}

function historySeriesMap(group: Record<string, unknown>, name: string): Map<number, number> {
  const result = new Map<number, number>();
  const entry = leaf(group, name);
  if (!entry || !isRecord(entry.list)) return result;
  for (const [key, raw] of Object.entries(entry.list)) {
    const epoch = Number(key);
    const num =
      typeof raw === "number" ? raw : typeof raw === "string" && raw !== "" ? Number(raw) : NaN;
    if (Number.isFinite(epoch) && epoch >= 0 && Number.isFinite(num)) {
      result.set(epoch, num);
    }
  }
  return result;
}

/**
 * Parses a zero-cloud Ecowitt Custom Server HTTP POST payload (GW1100/GW2000/HP2551)
 * into a normalized Reading, StationSample (ready for StationArchive.append), and telemetry.
 */
export function parseEcowittPush(
  params: URLSearchParams | Record<string, string | undefined> | string,
  config: { elevationM?: number | null } = {},
): EcowittPushObservation {
  const get = (key: string): string | null => {
    if (typeof params === "string") {
      return new URLSearchParams(params).get(key);
    }
    if (params instanceof URLSearchParams) {
      return params.get(key);
    }
    const raw = params[key];
    return typeof raw === "string" ? raw : null;
  };
  const parsedParams =
    typeof params === "string"
      ? new URLSearchParams(params)
      : params instanceof URLSearchParams
        ? params
        : null;
  const lookup = (key: string): string | null => (parsedParams ? parsedParams.get(key) : get(key));

  const dateUtc = lookup("dateutc");
  if (!dateUtc) throw new Error("Ecowitt push is missing dateutc");
  const normalizedDate = dateUtc
    .trim()
    .replace(/^(\d{4}-\d{2}-\d{2})\s+/, "$1T")
    .replace(/\s+(?=(?:Z|[+-]\d{2}:?\d{2})$)/i, "");
  const isoDate = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(normalizedDate)
    ? normalizedDate
    : `${normalizedDate}Z`;
  const observedMs = Date.parse(isoDate);
  if (!Number.isFinite(observedMs)) {
    throw new Error(`Ecowitt push sent an invalid dateutc: ${dateUtc}`);
  }

  const pushNumber = (key: string): number | null => {
    const raw = lookup(key);
    if (raw == null || raw.trim() === "") return null;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) throw new Error(`Ecowitt push sent a non-numeric ${key}`);
    return parsed;
  };

  const rawSpeedMph = pushNumber("windspeedmph");
  if (rawSpeedMph == null) throw new Error("Ecowitt push is missing windspeedmph");
  const windAvgMps = windSpeedMps(speedToMps(rawSpeedMph, "mph"));
  const rawGustMph = pushNumber("windgustmph");
  const rawDir = pushNumber("winddir");
  const windDirectionDeg =
    isCalm(windAvgMps) || rawDir == null ? null : normalizeDegrees(directionDegrees(rawDir));

  const tempF = pushNumber("tempf");
  const temperatureC = tempF == null ? null : ((tempF - 32) * 5) / 9;
  const humidity = pushNumber("humidity");
  const absInHg = pushNumber("baromabsin");
  const stationPressureHpa = absInHg == null ? null : positiveNumber(absInHg * INHG_TO_HPA);

  const rainRateIn = pushNumber("rrain_piezo") ?? pushNumber("rainratein");
  const dailyRainIn = pushNumber("drain_piezo") ?? pushNumber("dailyrainin");
  const solar = pushNumber("solarradiation");
  const uv = pushNumber("uv");

  const conditions = emptyConditions({
    relativeHumidityPercent: humidity == null ? null : percentage(humidity),
    seaLevelPressureHpa:
      stationPressureHpa != null && config.elevationM != null
        ? seaLevelPressureHpa(stationPressureHpa, config.elevationM, temperatureC)
        : null,
    precipitationRateMmPerHour:
      rainRateIn == null ? null : nonnegativeNumber(rainRateIn * INCH_TO_MM),
    precipitationTodayMm: dailyRainIn == null ? null : nonnegativeNumber(dailyRainIn * INCH_TO_MM),
    solarRadiationWm2: solar == null ? null : nonnegativeNumber(solar),
    uvIndex: uv == null ? null : nonnegativeNumber(uv),
  });

  let batteryVoltage: number | null = null;
  for (const key of ["wh90batt", "wh80batt", "wh68batt", "wh85batt"]) {
    const value = pushNumber(key);
    if (value != null && value > 0) {
      batteryVoltage = value;
      break;
    }
  }

  const reading: Reading = {
    observedAt: new Date(observedMs).toISOString(),
    windAvgMps,
    windDirectionDeg,
    windGustMps: rawGustMph == null ? null : windSpeedMps(speedToMps(rawGustMph, "mph")),
    windLullMps: null,
    temperatureC,
    windChillC: null,
    conditions,
  };

  return {
    reading,
    sample: readingToArchiveSample(reading),
    telemetry: batteryVoltage != null ? { batteryVoltage } : null,
  };
}

export function parseEcowittRealTime(
  value: string,
  config: Pick<EcowittStationConfig, "mac" | "elevationM">,
): EcowittObservation | null {
  const envelope: unknown = JSON.parse(value);
  if (!isRecord(envelope) || typeof envelope.code !== "number") {
    throw new Error("Ecowitt returned no response envelope");
  }
  if (envelope.code !== 0) {
    const message = `Ecowitt refused the request: ${String(envelope.msg)} (code ${envelope.code})`;
    /* -1 is "system busy", 45001 is "over the limit" — both are try-later. */
    throw envelope.code === -1 || envelope.code === 45001
      ? new UpstreamError(message, "rate_limited")
      : new UpstreamError(message);
  }

  const data = isRecord(envelope.data) ? envelope.data : {};
  const wind = section(data, "wind");
  if (!wind) {
    /* code 0 with no wind group is a device the cloud has nothing fresh for
     * (real_time only serves reports from the last two hours). */
    return null;
  }

  const observedAtSeconds = leafTime(wind, "wind_speed");
  const windAvgMps = windSpeedMps(numberLeaf(wind, "wind_speed"));
  const windDirectionDeg = directionDegrees(numberLeaf(wind, "wind_direction"));

  const outdoor = section(data, "outdoor");
  const pressure = section(data, "pressure");
  const solar = section(data, "solar_and_uvi");
  /* A WS90 rains through its piezo group; a tipping bucket fills `rainfall`.
   * When both sensors exist the piezo group is preferred. */
  const rain = section(data, "rainfall_piezo") ?? section(data, "rainfall");

  const temperatureC = outdoor ? nullableNumberLeaf(outdoor, "temperature") : null;
  const stationPressureHpa = pressure
    ? nullableNumberLeaf(pressure, "absolute", positiveNumber)
    : null;

  const conditions = emptyConditions({
    dewPointC: outdoor ? nullableNumberLeaf(outdoor, "dew_point") : null,
    relativeHumidityPercent: outdoor ? nullableNumberLeaf(outdoor, "humidity", percentage) : null,
    seaLevelPressureHpa:
      stationPressureHpa != null && config.elevationM != null
        ? seaLevelPressureHpa(stationPressureHpa, config.elevationM, temperatureC)
        : null,
    precipitationRateMmPerHour: rain
      ? nullableNumberLeaf(rain, "rain_rate", nonnegativeNumber)
      : null,
    precipitationTodayMm: rain ? nullableNumberLeaf(rain, "daily", nonnegativeNumber) : null,
    solarRadiationWm2: solar ? nullableNumberLeaf(solar, "solar", nonnegativeNumber) : null,
    uvIndex: solar ? nullableNumberLeaf(solar, "uvi", nonnegativeNumber) : null,
  });

  const battery = section(data, "battery");
  const telemetry: StationTelemetry | null = battery
    ? { batteryVoltage: readBatteryVoltage(battery) }
    : null;

  return {
    telemetry,
    reading: {
      observedAt: new Date(observedAtSeconds * 1_000).toISOString(),
      windAvgMps,
      windDirectionDeg: isCalm(windAvgMps) ? null : normalizeDegrees(windDirectionDeg),
      windGustMps: nullableNumberLeaf(wind, "wind_gust", windSpeedMps),
      /* Ecowitt reports no lull; absence travels as null, never zero. */
      windLullMps: null,
      temperatureC,
      /* `outdoor.feels_like` is a blended comfort index, not wind chill. */
      windChillC: null,
      conditions,
    },
  };
}

function readBatteryVoltage(battery: Record<string, unknown>): number | null {
  for (const key of ECOWITT_VOLTAGE_KEYS) {
    const entry = leaf(battery, key);
    if (!entry) continue;
    /* WS69 / sensor_array sends a binary 0/1 health flag unless unit is "V". */
    if (ECOWITT_BINARY_FALLBACK_KEYS.has(key)) {
      const unit = typeof entry.unit === "string" ? entry.unit.trim().toLowerCase() : "";
      if (unit !== "v") continue;
    }
    return positiveNumber(leafNumber(entry, key, "value"));
  }
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function section(data: Record<string, unknown>, name: string): Record<string, unknown> | null {
  const parsed = data[name];
  return isRecord(parsed) && Object.keys(parsed).length > 0 ? parsed : null;
}

/* Every leaf is { time, unit, value } with the number serialized as a string. */
function leaf(group: Record<string, unknown>, name: string): Record<string, unknown> | null {
  const parsed = group[name];
  return isRecord(parsed) ? parsed : null;
}

function leafNumber(entry: Record<string, unknown>, name: string, field: string): number {
  const raw = entry[field];
  const parsed =
    typeof raw === "number" ? raw : typeof raw === "string" && raw !== "" ? Number(raw) : NaN;
  if (!Number.isFinite(parsed)) throw new Error(`Ecowitt sent a non-numeric ${name}.${field}`);
  return parsed;
}

function numberLeaf(
  group: Record<string, unknown>,
  name: string,
  transform: (value: number) => number = (parsed) => parsed,
): number {
  const entry = leaf(group, name);
  if (!entry) throw new Error(`Ecowitt is missing ${name}`);
  return transform(leafNumber(entry, name, "value"));
}

function nullableNumberLeaf(
  group: Record<string, unknown>,
  name: string,
  transform: (value: number) => number = (parsed) => parsed,
): number | null {
  return leaf(group, name) == null ? null : numberLeaf(group, name, transform);
}

function leafTime(group: Record<string, unknown>, name: string): number {
  const entry = leaf(group, name);
  if (!entry) throw new Error(`Ecowitt is missing ${name}`);
  return nonnegativeNumber(leafNumber(entry, name, "time"));
}

function nonnegativeNumber(value: number): number {
  if (value < 0) throw new Error("Ecowitt returned a negative value");
  return value;
}

function positiveNumber(value: number): number {
  if (value <= 0) throw new Error("Ecowitt returned a non-positive value");
  return value;
}

function percentage(value: number): number {
  if (value < 0 || value > 100) throw new Error("Ecowitt returned an invalid percentage");
  return value;
}

function windSpeedMps(value: number): number {
  return plausibleWindMps(value, "Ecowitt");
}

function directionDegrees(value: number): number {
  if (value < 0 || value > 360) {
    throw new Error("Ecowitt returned an invalid wind direction");
  }
  return value;
}
