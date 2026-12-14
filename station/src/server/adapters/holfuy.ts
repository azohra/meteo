import {
  emptyConditions,
  type History,
  type HistoryPoint,
  type Reading,
  type StationMeta,
  type StationTelemetry,
} from "../../contract.js";
import { isCalm, normalizeDegrees, speedToMps, type SpeedUnit } from "../../derive.js";
import { UpstreamError, plausibleWindMps } from "@azohra/meteo.core";
import type { HolfuyStationConfig } from "../config.js";
import { defineStationAdapter, type StationAdapterOptions } from "../adapter.js";
import { inferArchivePeriodMinutes } from "../archive.js";
import { fetchUpstreamText } from "../environment.js";

export const HOLFUY_LIVE_URL = "https://api.holfuy.com/live/";
const CACHE_TTL_SECONDS = 60;

export type HolfuyAdapterOptions = StationAdapterOptions & {
  liveUrl?: string;
};

export type HolfuyObservation = {
  reading: Reading;
  telemetry: StationTelemetry | null;
  history: History | null;
  secondsBack: number | null;
};

export function holfuyStationMeta(config: HolfuyStationConfig): StationMeta {
  return {
    id: config.id,
    name: config.name,
    sourceLabel: "Holfuy",
    pageUrl: config.pageUrl ?? `https://holfuy.com/en/weather/${config.stationId}`,
    latitude: config.latitude ?? null,
    longitude: config.longitude ?? null,
    timeZone: config.timeZone ?? null,
    elevationM: config.elevationM ?? null,
    capabilities: {
      gustLull: true,
      temperature: config.hasTemperature,
      conditions: config.hasConditions,
      history: config.archive != null,
      battery: config.hasBattery,
    },
    samplingWindowSeconds: 60,
    recommendedPollSeconds: 60,
  };
}

export const loadHolfuyStation = defineStationAdapter<HolfuyStationConfig, HolfuyAdapterOptions>({
  meta: holfuyStationMeta,
  load: async (config, { environment, historyHours, options }) => {
    const url = new URL(options.liveUrl ?? HOLFUY_LIVE_URL);
    url.searchParams.set("s", String(config.stationId));
    url.searchParams.set("pw", config.password);
    url.searchParams.set("m", "JSON");
    url.searchParams.set("tu", "C");
    url.searchParams.set("su", "km/h");
    url.searchParams.set("utc", "");

    const now = environment.now();
    const observation = parseHolfuyLive(
      await fetchUpstreamText(environment, {
        url,
        /* Keyed without the password so credentials never enter a shared cache. */
        cacheKey: `holfuy/${config.stationId}`,
        cacheTtlSeconds: CACHE_TTL_SECONDS,
        subject: `Holfuy station ${config.stationId}`,
      }),
      config,
      now,
    );
    if (observation == null) return { unavailable: "not_reporting" };

    const ageMs =
      observation.secondsBack != null
        ? observation.secondsBack * 1_000
        : now.getTime() - Date.parse(observation.reading.observedAt);
    if (ageMs > historyHours * 3_600_000) {
      return { unavailable: "not_reporting" };
    }

    return {
      reading: observation.reading,
      history: observation.history,
      telemetry: config.hasBattery ? observation.telemetry : null,
    };
  },
});

export function parseHolfuyLive(
  value: string,
  config: Pick<
    HolfuyStationConfig,
    "stationId" | "hasTemperature" | "hasConditions" | "hasBattery"
  >,
  now: Date = new Date(),
): HolfuyObservation | null {
  const data: unknown = JSON.parse(value);
  if (!isRecord(data)) throw new Error(`Holfuy station ${config.stationId} returned invalid JSON`);
  if (typeof data.error === "string" && data.error.trim() !== "") {
    const message = `Holfuy refused station ${config.stationId}: ${data.error}`;
    const rateLimited = /limit|too many|quota/i.test(data.error);
    throw new UpstreamError(message, rateLimited ? "rate_limited" : "upstream_error");
  }

  let record: Record<string, unknown> = data;
  let extraHistory: History | null = null;
  if (Array.isArray(data.measurements)) {
    const entries = data.measurements.filter(isRecord);
    if (entries.length === 0) return null;
    const matching = entries.filter(
      (entry) => entry.stationId == null || Number(entry.stationId) === config.stationId,
    );
    if (matching.length === 0) {
      throw new Error(`Holfuy returned no measurement for station ${config.stationId}`);
    }
    const validRecords = matching.filter(
      (entry) => isRecord(entry.wind) && entry.wind.speed != null,
    );
    if (validRecords.length === 0) return null;
    const timed = validRecords.map((entry) => {
      const sb = optionalNumber(entry.secondsBack, "secondsBack", config.stationId);
      const iso = parseHolfuyTimestamp(entry.dateTime, sb, now, config.stationId);
      return { entry, ms: Date.parse(iso) };
    });
    timed.sort((a, b) => a.ms - b.ms);
    const ordered = timed.map((item) => item.entry);
    record = ordered[ordered.length - 1] as Record<string, unknown>;
    if (ordered.length > 1) {
      const points = ordered
        .map((entry) => parseHolfuyPoint(entry, config, now))
        .filter((point): point is HistoryPoint => point != null);
      if (points.length >= 2) {
        extraHistory = {
          periodMinutes: inferArchivePeriodMinutes(points, 15),
          points,
        };
      }
    }
  } else if (record.stationId != null && Number(record.stationId) !== config.stationId) {
    throw new Error(`Holfuy returned the wrong station (${String(record.stationId)})`);
  }

  const wind = isRecord(record.wind) ? record.wind : null;
  if (!wind || wind.speed == null) return null;

  const speedUnit = holfuySpeedUnit(wind.unit);
  const windAvgMps = holfuyWindMps(
    requiredNumber(wind.speed, "wind.speed", config.stationId),
    speedUnit,
    config.stationId,
  );
  const windGustMps = optionalHolfuyWindMps(wind.gust, speedUnit, "wind.gust", config.stationId);
  const windLullMps = optionalHolfuyWindMps(wind.min, speedUnit, "wind.min", config.stationId);
  const rawDirection = optionalNumber(wind.direction, "wind.direction", config.stationId);
  const windDirectionDeg =
    isCalm(windAvgMps) || rawDirection == null
      ? null
      : normalizeDegrees(directionDegrees(rawDirection, config.stationId));

  const secondsBack = optionalNumber(record.secondsBack, "secondsBack", config.stationId);
  const observedAt = parseHolfuyTimestamp(record.dateTime, secondsBack, now, config.stationId);

  const temperatureC = config.hasTemperature
    ? optionalNumber(record.temperature, "temperature", config.stationId)
    : null;
  const humidity = optionalNumber(record.humidity, "humidity", config.stationId);
  const pressure = optionalNumber(record.pressure, "pressure", config.stationId);
  if (humidity != null && (humidity < 0 || humidity > 100)) {
    throw new Error(`Holfuy station ${config.stationId} returned an invalid humidity`);
  }
  if (pressure != null && pressure <= 0) {
    throw new Error(`Holfuy station ${config.stationId} returned an invalid pressure`);
  }

  const conditions =
    config.hasConditions || humidity != null || pressure != null
      ? emptyConditions({
          relativeHumidityPercent: humidity,
          seaLevelPressureHpa: pressure,
        })
      : null;

  const batteryRaw = optionalNumber(record.battery, "battery", config.stationId);
  const telemetry: StationTelemetry | null =
    config.hasBattery && batteryRaw != null && batteryRaw > 0
      ? { batteryVoltage: batteryRaw }
      : null;

  return {
    reading: {
      observedAt,
      windAvgMps,
      windDirectionDeg,
      windGustMps,
      windLullMps,
      temperatureC,
      windChillC: null,
      conditions,
    },
    telemetry,
    history: extraHistory,
    secondsBack,
  };
}

function parseHolfuyPoint(
  record: Record<string, unknown>,
  config: Pick<HolfuyStationConfig, "stationId" | "hasTemperature">,
  now: Date,
): HistoryPoint | null {
  const wind = isRecord(record.wind) ? record.wind : null;
  if (!wind || wind.speed == null) return null;
  const speedUnit = holfuySpeedUnit(wind.unit);
  const windAvgMps = holfuyWindMps(
    requiredNumber(wind.speed, "wind.speed", config.stationId),
    speedUnit,
    config.stationId,
  );
  const rawDirection = optionalNumber(wind.direction, "wind.direction", config.stationId);
  const secondsBack = optionalNumber(record.secondsBack, "secondsBack", config.stationId);
  const pressure = optionalNumber(record.pressure, "pressure", config.stationId);
  return {
    observedAt: parseHolfuyTimestamp(record.dateTime, secondsBack, now, config.stationId),
    windAvgMps,
    windGustMps: optionalHolfuyWindMps(wind.gust, speedUnit, "wind.gust", config.stationId),
    windLullMps: optionalHolfuyWindMps(wind.min, speedUnit, "wind.min", config.stationId),
    windDirectionDeg:
      isCalm(windAvgMps) || rawDirection == null
        ? null
        : normalizeDegrees(directionDegrees(rawDirection, config.stationId)),
    temperatureC: config.hasTemperature
      ? optionalNumber(record.temperature, "temperature", config.stationId)
      : null,
    ...(pressure != null && pressure > 0 ? { seaLevelPressureHpa: pressure } : {}),
  };
}

function holfuySpeedUnit(unit: unknown): SpeedUnit {
  if (typeof unit !== "string") return "kmh";
  const normalized = unit.trim().toLowerCase();
  if (normalized === "m/s" || normalized === "mps") return "mps";
  if (
    normalized === "knots" ||
    normalized === "knot" ||
    normalized === "kt" ||
    normalized === "kts"
  ) {
    return "kt";
  }
  if (normalized === "mph") return "mph";
  return "kmh";
}

function holfuyWindMps(value: number, unit: SpeedUnit, stationId: number): number {
  return plausibleWindMps(speedToMps(value, unit), `Holfuy station ${stationId}`);
}

function optionalHolfuyWindMps(
  value: unknown,
  unit: SpeedUnit,
  field: string,
  stationId: number,
): number | null {
  const parsed = optionalNumber(value, field, stationId);
  return parsed == null ? null : holfuyWindMps(parsed, unit, stationId);
}

function parseHolfuyTimestamp(
  rawDateTime: unknown,
  secondsBack: number | null,
  now: Date,
  stationId: number,
): string {
  if (typeof rawDateTime === "string" && rawDateTime.trim() !== "") {
    const normalized = rawDateTime
      .trim()
      .replace(/^(\d{4}-\d{2}-\d{2})\s+/, "$1T")
      .replace(/\s+(?=(?:Z|[+-]\d{2}:?\d{2})$)/i, "");
    const isoCandidate = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(normalized)
      ? normalized
      : `${normalized}Z`;
    const parsed = Date.parse(isoCandidate);
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
  }
  if (secondsBack != null && secondsBack >= 0) {
    return new Date(now.getTime() - secondsBack * 1_000).toISOString();
  }
  throw new Error(`Holfuy station ${stationId} returned an invalid timestamp`);
}

function requiredNumber(value: unknown, field: string, stationId: number): number {
  const parsed =
    typeof value === "number"
      ? value
      : typeof value === "string" && value !== ""
        ? Number(value)
        : NaN;
  if (!Number.isFinite(parsed)) {
    throw new Error(`Holfuy station ${stationId} is missing ${field}`);
  }
  return parsed;
}

function optionalNumber(value: unknown, field: string, stationId: number): number | null {
  if (value == null || value === "") return null;
  const parsed =
    typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(parsed)) {
    throw new Error(`Holfuy station ${stationId} returned an invalid ${field}`);
  }
  return parsed;
}

function directionDegrees(value: number, stationId: number): number {
  if (value < 0 || value > 360) {
    throw new Error(`Holfuy station ${stationId} returned an invalid wind direction`);
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
