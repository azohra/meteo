import {
  emptyConditions,
  type History,
  type HistoryPoint,
  type Reading,
  type StationMeta,
} from "../../contract.js";
import { isCalm, normalizeDegrees, pressureTendency, speedToMps } from "../../derive.js";
import { plausibleWindMps } from "@azohra/meteo.core";
import type { MetarStationConfig } from "../config.js";
import { defineStationAdapter, type StationAdapterOptions } from "../adapter.js";
import { aggregateArchivePoints, inferArchivePeriodMinutes } from "../archive.js";
import { fetchUpstreamText, resolveEnvironment } from "../environment.js";

export const METAR_API_URL = "https://aviationweather.gov/api/data/metar";
const CACHE_TTL_SECONDS = 300;
const ARCHIVE_PAST_CACHE_TTL_SECONDS = 21_600;
const DAY_MS = 86_400_000;
const DEFAULT_METAR_PERIOD_MINUTES = 60;

export type MetarAdapterOptions = StationAdapterOptions & {
  apiUrl?: string;
};

export type MetarHistoryQuery = {
  fromMs: number;
  toMs: number;
  periodMinutes?: number;
};

export type MetarObservation = {
  reading: Reading;
  point: HistoryPoint;
  latitude: number | null;
  longitude: number | null;
  elevationM: number | null;
};

export function metarStationMeta(config: MetarStationConfig): StationMeta {
  return {
    id: config.id,
    name: config.name,
    sourceLabel: "METAR",
    pageUrl: config.pageUrl ?? `https://aviationweather.gov/data/metar/?ids=${config.icao}`,
    latitude: config.latitude ?? null,
    longitude: config.longitude ?? null,
    timeZone: config.timeZone ?? null,
    elevationM: config.elevationM ?? null,
    capabilities: {
      gustLull: true,
      temperature: true,
      conditions: true,
      history: true,
    },
    samplingWindowSeconds: 120,
    recommendedPollSeconds: 300,
  };
}

export const loadMetarStation = defineStationAdapter<MetarStationConfig, MetarAdapterOptions>({
  meta: metarStationMeta,
  load: async (config, { environment, historyHours, mode, options }) => {
    const hours = mode === "current" ? 2 : Math.max(1, Math.ceil(historyHours));
    const url = new URL(options.apiUrl ?? METAR_API_URL);
    url.searchParams.set("ids", config.icao);
    url.searchParams.set("format", "json");
    url.searchParams.set("hours", String(hours));

    const text = await fetchUpstreamText(environment, {
      url,
      cacheKey: `metar/${config.icao}/${hours}`,
      cacheTtlSeconds: CACHE_TTL_SECONDS,
      subject: `METAR ${config.icao}`,
    });

    const observations = parseMetarObservations(text, config.icao);
    const latest = observations[observations.length - 1];
    if (!latest) return { unavailable: "not_reporting" };

    const points = observations.map((obs) => obs.point);
    const periodMinutes = inferArchivePeriodMinutes(points, DEFAULT_METAR_PERIOD_MINUTES);
    const reading: Reading =
      latest.reading.conditions != null
        ? {
            ...latest.reading,
            conditions: {
              ...latest.reading.conditions,
              pressureTrend: pressureTendency(points),
            },
          }
        : latest.reading;

    return {
      reading,
      history: mode === "current" ? null : { periodMinutes, points },
      meta: {
        latitude: config.latitude ?? latest.latitude ?? null,
        longitude: config.longitude ?? latest.longitude ?? null,
        elevationM: config.elevationM ?? latest.elevationM ?? null,
      },
    };
  },
});

export async function loadMetarHistory(
  config: MetarStationConfig,
  query: MetarHistoryQuery,
  options: MetarAdapterOptions = {},
): Promise<History> {
  if (
    !Number.isFinite(query.fromMs) ||
    !Number.isFinite(query.toMs) ||
    query.fromMs >= query.toMs
  ) {
    throw new Error(`METAR ${config.icao}: history window is empty`);
  }
  const environment = resolveEnvironment(options.environment);
  const fromDayMs = Math.floor(query.fromMs / DAY_MS) * DAY_MS;
  const toDayMs = Math.ceil(query.toMs / DAY_MS) * DAY_MS;
  const spanHours = Math.max(1, Math.ceil((toDayMs - fromDayMs) / 3_600_000));
  const dateIso = new Date(toDayMs).toISOString();

  const url = new URL(options.apiUrl ?? METAR_API_URL);
  url.searchParams.set("ids", config.icao);
  url.searchParams.set("format", "json");
  url.searchParams.set("date", dateIso);
  url.searchParams.set("hours", String(spanHours));

  const fromDay = new Date(fromDayMs).toISOString().slice(0, 10);
  const toDay = new Date(toDayMs).toISOString().slice(0, 10);
  const past = toDayMs <= environment.now().getTime();
  const text = await fetchUpstreamText(environment, {
    url,
    cacheKey: `metar/history/${config.icao}/${fromDay}-${toDay}`,
    cacheTtlSeconds: past ? ARCHIVE_PAST_CACHE_TTL_SECONDS : CACHE_TTL_SECONDS,
    subject: `METAR ${config.icao} history`,
  });

  const observations = parseMetarObservations(text, config.icao);
  const sliced = observations
    .map((obs) => obs.point)
    .filter((point) => {
      const ms = Date.parse(point.observedAt);
      return ms >= query.fromMs && ms < query.toMs;
    });
  const basePeriod = inferArchivePeriodMinutes(sliced, DEFAULT_METAR_PERIOD_MINUTES);
  if (query.periodMinutes != null && query.periodMinutes > basePeriod) {
    return {
      periodMinutes: query.periodMinutes,
      points: aggregateArchivePoints(sliced, query.periodMinutes),
    };
  }
  return { periodMinutes: basePeriod, points: sliced };
}

export function parseMetarObservations(value: string, expectedIcao: string): MetarObservation[] {
  if (value.trim() === "") return [];
  const data: unknown = JSON.parse(value);
  if (!Array.isArray(data)) {
    throw new Error(`METAR ${expectedIcao} returned a non-array response`);
  }
  const target = expectedIcao.toUpperCase();
  const byTime = new Map<string, MetarObservation>();

  for (const entry of data) {
    if (!isRecord(entry)) {
      throw new Error(`METAR ${expectedIcao} returned an invalid observation`);
    }
    if (typeof entry.icaoId === "string" && entry.icaoId.toUpperCase() !== target) {
      continue;
    }
    if (entry.wspd == null) continue;
    if (typeof entry.wspd !== "number" || !Number.isFinite(entry.wspd)) {
      throw new Error(`METAR ${expectedIcao} returned an invalid wind speed`);
    }
    const windAvgMps = plausibleWindMps(speedToMps(entry.wspd, "kt"), `METAR ${expectedIcao}`);
    const windGustMps =
      entry.wgst == null
        ? null
        : typeof entry.wgst === "number" && Number.isFinite(entry.wgst)
          ? plausibleWindMps(speedToMps(entry.wgst, "kt"), `METAR ${expectedIcao}`)
          : (() => {
              throw new Error(`METAR ${expectedIcao} returned an invalid wind gust`);
            })();

    const windDirectionDeg = parseMetarDirection(entry.wdir, windAvgMps, expectedIcao);
    const observedAt = parseMetarTime(entry, expectedIcao);
    const temperatureC = optionalFinite(entry.temp, "temp", expectedIcao);
    const dewPointC = optionalFinite(entry.dewp, "dewp", expectedIcao);
    const slp = optionalPositive(entry.slp, "slp", expectedIcao);
    const altim = optionalPositive(entry.altim, "altim", expectedIcao);
    const seaLevelPressureHpa = slp ?? altim ?? null;

    const reading: Reading = {
      observedAt,
      windAvgMps,
      windDirectionDeg,
      windGustMps,
      /* METARs report sustained wind and gusts, never a lull. */
      windLullMps: null,
      temperatureC,
      windChillC: null,
      conditions: emptyConditions({
        dewPointC,
        seaLevelPressureHpa,
      }),
    };

    const point: HistoryPoint = {
      observedAt,
      windAvgMps,
      windGustMps,
      windLullMps: null,
      windDirectionDeg,
      temperatureC,
      seaLevelPressureHpa,
    };

    byTime.set(observedAt, {
      reading,
      point,
      latitude: validLatitude(entry.lat),
      longitude: validLongitude(entry.lon),
      elevationM: typeof entry.elev === "number" && Number.isFinite(entry.elev) ? entry.elev : null,
    });
  }

  return [...byTime.values()].sort(
    (a, b) => Date.parse(a.reading.observedAt) - Date.parse(b.reading.observedAt),
  );
}

function parseMetarDirection(
  raw: unknown,
  windAvgMps: number,
  expectedIcao: string,
): number | null {
  if (raw == null || isCalm(windAvgMps)) return null;
  /* Variable wind ("VRB") carries no single bearing. */
  if (typeof raw === "string") {
    if (raw.trim().toUpperCase() === "VRB") return null;
    const numeric = Number(raw);
    if (Number.isFinite(numeric) && numeric >= 0 && numeric <= 360) {
      return normalizeDegrees(numeric);
    }
    throw new Error(`METAR ${expectedIcao} returned an invalid wind direction`);
  }
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0 || raw > 360) {
    throw new Error(`METAR ${expectedIcao} returned an invalid wind direction`);
  }
  return normalizeDegrees(raw);
}

function parseMetarTime(entry: Record<string, unknown>, expectedIcao: string): string {
  if (typeof entry.obsTime === "number" && Number.isFinite(entry.obsTime) && entry.obsTime > 0) {
    return new Date(entry.obsTime * 1_000).toISOString();
  }
  if (typeof entry.reportTime === "string" && entry.reportTime.trim() !== "") {
    const normalized = entry.reportTime
      .trim()
      .replace(/^(\d{4}-\d{2}-\d{2})\s+/, "$1T")
      .replace(/\s+(?=(?:Z|[+-]\d{2}:?\d{2})$)/i, "");
    const isoCandidate = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(normalized)
      ? normalized
      : `${normalized}Z`;
    const parsed = Date.parse(isoCandidate);
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
  }
  throw new Error(`METAR ${expectedIcao} returned an invalid observation time`);
}

function optionalFinite(value: unknown, field: string, expectedIcao: string): number | null {
  if (value == null) return null;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`METAR ${expectedIcao} returned an invalid ${field}`);
  }
  return value;
}

function optionalPositive(value: unknown, field: string, expectedIcao: string): number | null {
  const num = optionalFinite(value, field, expectedIcao);
  if (num != null && num <= 0) {
    throw new Error(`METAR ${expectedIcao} returned an invalid ${field}`);
  }
  return num;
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
