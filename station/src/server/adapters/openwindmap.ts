import {
  emptyConditions,
  type History,
  type HistoryPoint,
  type Reading,
  type StationMeta,
} from "../../contract.js";
import { isCalm, normalizeDegrees, pressureTendency, seaLevelPressureHpa } from "../../derive.js";
import { kmhToMps, plausibleWindMps } from "@azohra/meteo.core";
import type { OpenWindMapStationConfig } from "../config.js";
import { defineStationAdapter, type StationAdapterOptions } from "../adapter.js";
import { aggregateArchivePoints, inferArchivePeriodMinutes } from "../archive.js";
import {
  fetchUpstreamText,
  logUpstreamFailure,
  resolveEnvironment,
  type ResolvedEnvironment,
} from "../environment.js";

export const OPENWINDMAP_LIVE_URL = "https://api.pioupiou.fr/v1/live-with-meta";
export const OPENWINDMAP_ARCHIVE_URL = "https://api.pioupiou.fr/v1/archive";
const LIVE_CACHE_TTL_SECONDS = 60;
const ARCHIVE_PAST_CACHE_TTL_SECONDS = 21_600;
const ARCHIVE_LIVE_CACHE_TTL_SECONDS = 300;
const DAY_MS = 86_400_000;
const DEFAULT_PERIOD_MINUTES = 12;

export type OpenWindMapAdapterOptions = StationAdapterOptions & {
  liveUrl?: string;
  archiveUrl?: string;
};

export type OpenWindMapHistoryQuery = {
  fromMs: number;
  toMs: number;
  periodMinutes?: number;
};

export type OpenWindMapObservation = {
  reading: Reading;
  latitude: number | null;
  longitude: number | null;
};

export function openWindMapStationMeta(config: OpenWindMapStationConfig): StationMeta {
  return {
    id: config.id,
    name: config.name,
    sourceLabel: "OpenWindMap",
    pageUrl: config.pageUrl ?? `https://www.openwindmap.org/PP${config.stationId}`,
    latitude: config.latitude ?? null,
    longitude: config.longitude ?? null,
    timeZone: config.timeZone ?? null,
    elevationM: config.elevationM ?? null,
    capabilities: {
      gustLull: true,
      temperature: false,
      conditions: config.hasPressure,
      history: true,
    },
    samplingWindowSeconds: 240,
    recommendedPollSeconds: 120,
  };
}

export const loadOpenWindMapStation = defineStationAdapter<
  OpenWindMapStationConfig,
  OpenWindMapAdapterOptions
>({
  meta: openWindMapStationMeta,
  load: async (config, { environment, historyHours, mode, options }) => {
    const liveBase = stripTrailingSlash(options.liveUrl ?? OPENWINDMAP_LIVE_URL);
    const liveUrl = new URL(`${liveBase}/${config.stationId}`);
    const nowMs = environment.now().getTime();
    const fromMs = nowMs - historyHours * 3_600_000;

    const [liveText, archiveSettled] = await Promise.all([
      fetchUpstreamText(environment, {
        url: liveUrl,
        cacheKey: `openwindmap/live/${config.stationId}`,
        cacheTtlSeconds: LIVE_CACHE_TTL_SECONDS,
        subject: `OpenWindMap station ${config.stationId}`,
      }),
      mode === "full"
        ? fetchArchiveRaw(config, fromMs, nowMs, environment, options).then(
            (text) => ({ ok: true as const, text }),
            (error: unknown) => ({ ok: false as const, error }),
          )
        : Promise.resolve(null),
    ]);

    const observation = parseOpenWindMapLive(liveText, config);
    if (observation == null) return { unavailable: "not_reporting" };
    if (nowMs - Date.parse(observation.reading.observedAt) > historyHours * 3_600_000) {
      return { unavailable: "not_reporting" };
    }

    let history: History | null = null;
    if (archiveSettled != null) {
      if (archiveSettled.ok) {
        try {
          const parsed = parseOpenWindMapArchive(archiveSettled.text, config);
          const points = parsed.points.filter((point) => {
            const ms = Date.parse(point.observedAt);
            return ms >= fromMs && ms <= nowMs;
          });
          history = { periodMinutes: parsed.periodMinutes, points };
        } catch (error) {
          logUpstreamFailure(environment, `${config.name} archive unavailable`, error, {
            station: config.id,
          });
        }
      } else {
        logUpstreamFailure(
          environment,
          `${config.name} archive unavailable`,
          archiveSettled.error,
          {
            station: config.id,
          },
        );
      }
    }

    const reading =
      config.hasPressure && observation.reading.conditions != null && history != null
        ? {
            ...observation.reading,
            conditions: {
              ...observation.reading.conditions,
              pressureTrend: pressureTendency(history.points),
            },
          }
        : observation.reading;

    return {
      reading,
      history,
      meta: {
        latitude: config.latitude ?? observation.latitude ?? null,
        longitude: config.longitude ?? observation.longitude ?? null,
      },
    };
  },
});

async function fetchArchiveRaw(
  config: OpenWindMapStationConfig,
  fromMs: number,
  toMs: number,
  environment: ResolvedEnvironment,
  options: OpenWindMapAdapterOptions,
): Promise<string> {
  const fromDayMs = Math.floor(fromMs / DAY_MS) * DAY_MS;
  const toDayMs = Math.ceil(toMs / DAY_MS) * DAY_MS;
  const base = stripTrailingSlash(options.archiveUrl ?? OPENWINDMAP_ARCHIVE_URL);
  const url = new URL(`${base}/${config.stationId}`);
  url.searchParams.set("start", new Date(fromDayMs).toISOString());
  url.searchParams.set("stop", new Date(toDayMs).toISOString());

  const fromDay = new Date(fromDayMs).toISOString().slice(0, 10);
  const toDay = new Date(toDayMs).toISOString().slice(0, 10);
  const past = toDayMs <= environment.now().getTime();
  return fetchUpstreamText(environment, {
    url,
    cacheKey: `openwindmap/archive/${config.stationId}/${fromDay}-${toDay}`,
    cacheTtlSeconds: past ? ARCHIVE_PAST_CACHE_TTL_SECONDS : ARCHIVE_LIVE_CACHE_TTL_SECONDS,
    subject: `OpenWindMap station ${config.stationId} archive`,
  });
}

export async function loadOpenWindMapHistory(
  config: OpenWindMapStationConfig,
  query: OpenWindMapHistoryQuery,
  options: OpenWindMapAdapterOptions = {},
): Promise<History> {
  if (
    !Number.isFinite(query.fromMs) ||
    !Number.isFinite(query.toMs) ||
    query.fromMs >= query.toMs
  ) {
    throw new Error(`OpenWindMap station ${config.stationId}: history window is empty`);
  }
  const environment = resolveEnvironment(options.environment);
  const text = await fetchArchiveRaw(config, query.fromMs, query.toMs, environment, options);
  const parsed = parseOpenWindMapArchive(text, config);
  const sliced = parsed.points.filter((point) => {
    const ms = Date.parse(point.observedAt);
    return ms >= query.fromMs && ms < query.toMs;
  });
  if (query.periodMinutes != null && query.periodMinutes > parsed.periodMinutes) {
    return {
      periodMinutes: query.periodMinutes,
      points: aggregateArchivePoints(sliced, query.periodMinutes),
    };
  }
  return { periodMinutes: parsed.periodMinutes, points: sliced };
}

export function parseOpenWindMapLive(
  value: string,
  config: Pick<OpenWindMapStationConfig, "stationId" | "elevationM" | "hasPressure">,
): OpenWindMapObservation | null {
  const envelope: unknown = JSON.parse(value);
  if (!isRecord(envelope) || !isRecord(envelope.data)) {
    throw new Error(`OpenWindMap station ${config.stationId} returned no data`);
  }
  const data = envelope.data;
  if (data.id != null && Number(data.id) !== config.stationId) {
    throw new Error(`OpenWindMap returned the wrong station (${String(data.id)})`);
  }
  const status = isRecord(data.status) ? data.status : null;
  if (status?.state === "off") return null;

  const measurements = isRecord(data.measurements) ? data.measurements : null;
  if (
    !measurements ||
    typeof measurements.date !== "string" ||
    measurements.wind_speed_avg == null
  ) {
    return null;
  }

  const observedMs = Date.parse(measurements.date);
  if (!Number.isFinite(observedMs)) {
    throw new Error(`OpenWindMap station ${config.stationId} returned an invalid timestamp`);
  }

  const windAvgMps = owmSpeedMps(measurements.wind_speed_avg, "wind_speed_avg", config.stationId);
  const windGustMps = optionalOwmSpeedMps(
    measurements.wind_speed_max,
    "wind_speed_max",
    config.stationId,
  );
  const windLullMps = optionalOwmSpeedMps(
    measurements.wind_speed_min,
    "wind_speed_min",
    config.stationId,
  );
  const heading = optionalDirection(measurements.wind_heading, config.stationId);
  const stationPressure = optionalPositive(measurements.pressure, "pressure", config.stationId);

  const location = isRecord(data.location) ? data.location : null;
  const latitude = location ? validLatitude(location.latitude) : null;
  const longitude = location ? validLongitude(location.longitude) : null;

  const conditions = config.hasPressure
    ? emptyConditions({
        seaLevelPressureHpa:
          stationPressure != null && config.elevationM != null
            ? seaLevelPressureHpa(stationPressure, config.elevationM, null)
            : null,
      })
    : null;

  return {
    latitude,
    longitude,
    reading: {
      observedAt: new Date(observedMs).toISOString(),
      windAvgMps,
      windDirectionDeg: isCalm(windAvgMps) || heading == null ? null : normalizeDegrees(heading),
      windGustMps,
      windLullMps,
      temperatureC: null,
      windChillC: null,
      conditions,
    },
  };
}

export function parseOpenWindMapArchive(
  value: string,
  config: Pick<OpenWindMapStationConfig, "stationId" | "elevationM" | "hasPressure">,
): History {
  const payload: unknown = JSON.parse(value);
  if (!isRecord(payload) || !Array.isArray(payload.legend) || !Array.isArray(payload.data)) {
    throw new Error(`OpenWindMap station ${config.stationId} returned an invalid archive`);
  }
  const columns = new Map<string, number>();
  for (let index = 0; index < payload.legend.length; index += 1) {
    const col = payload.legend[index];
    if (typeof col === "string") columns.set(col, index);
  }
  const timeIdx = columns.get("time");
  const avgIdx = columns.get("wind_avg");
  if (timeIdx === undefined || avgIdx === undefined) {
    throw new Error(`OpenWindMap station ${config.stationId} archive is missing required columns`);
  }
  const gustIdx = columns.get("wind_max");
  const lullIdx = columns.get("wind_min");
  const dirIdx = columns.get("wind_heading");
  const pressureIdx = columns.get("pressure");

  const points: HistoryPoint[] = [];
  for (const row of payload.data) {
    if (!Array.isArray(row)) continue;
    const rawTime = row[timeIdx];
    const rawAvg = row[avgIdx];
    if (typeof rawTime !== "string" || rawAvg == null) continue;
    const ms = Date.parse(rawTime);
    if (!Number.isFinite(ms)) {
      throw new Error(`OpenWindMap station ${config.stationId} archive has invalid time`);
    }
    const windAvgMps = owmSpeedMps(rawAvg, "wind_avg", config.stationId);
    const windGustMps =
      gustIdx === undefined
        ? null
        : optionalOwmSpeedMps(row[gustIdx], "wind_max", config.stationId);
    const windLullMps =
      lullIdx === undefined
        ? null
        : optionalOwmSpeedMps(row[lullIdx], "wind_min", config.stationId);
    const heading = dirIdx === undefined ? null : optionalDirection(row[dirIdx], config.stationId);
    const stationPressure =
      config.hasPressure && pressureIdx !== undefined
        ? optionalPositive(row[pressureIdx], "pressure", config.stationId)
        : null;

    points.push({
      observedAt: new Date(ms).toISOString(),
      windAvgMps,
      windGustMps,
      windLullMps,
      windDirectionDeg: isCalm(windAvgMps) || heading == null ? null : normalizeDegrees(heading),
      temperatureC: null,
      ...(config.hasPressure
        ? {
            seaLevelPressureHpa:
              stationPressure != null && config.elevationM != null
                ? seaLevelPressureHpa(stationPressure, config.elevationM, null)
                : null,
          }
        : {}),
    });
  }

  points.sort((a, b) => Date.parse(a.observedAt) - Date.parse(b.observedAt));
  return {
    periodMinutes: inferArchivePeriodMinutes(points, DEFAULT_PERIOD_MINUTES),
    points,
  };
}

function owmSpeedMps(value: unknown, field: string, stationId: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`OpenWindMap station ${stationId} returned invalid ${field}`);
  }
  return plausibleWindMps(kmhToMps(value), `OpenWindMap station ${stationId}`);
}

function optionalOwmSpeedMps(value: unknown, field: string, stationId: number): number | null {
  return value == null ? null : owmSpeedMps(value, field, stationId);
}

function optionalDirection(value: unknown, stationId: number): number | null {
  if (value == null) return null;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 360) {
    throw new Error(`OpenWindMap station ${stationId} returned an invalid wind direction`);
  }
  return value;
}

function optionalPositive(value: unknown, field: string, stationId: number): number | null {
  if (value == null) return null;
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new Error(`OpenWindMap station ${stationId} returned an invalid ${field}`);
  }
  return value;
}

function validLatitude(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= -90 && value <= 90
    ? value
    : null;
}

function validLongitude(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= -180 && value <= 180
    ? value
    : null;
}

function stripTrailingSlash(url: string): string {
  return url.endsWith("/") ? url.slice(0, -1) : url;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
