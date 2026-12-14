import {
  emptyConditions,
  STATION_SCHEMA_VERSION,
  type AirConditions,
  type History,
  type HistoryPoint,
  type LiveSample,
  type Reading,
  type StationLiveFrame,
  type StationMeta,
  type StationTelemetry,
  type UnavailableReason,
} from "../../contract.js";
import { isCalm, normalizeDegrees, seaLevelPressureHpa } from "../../derive.js";
import { plausibleWindMps, UpstreamError } from "@azohra/meteo.core";
import type { TempestStationConfig } from "../config.js";
import { defineStationAdapter, type StationAdapterOptions } from "../adapter.js";
import { aggregateArchivePoints } from "../archive.js";
import {
  fetchUpstreamText,
  logUpstreamFailure,
  resolveEnvironment,
  unavailableReasonForError,
  type ResolvedEnvironment,
  type ServerEnvironment,
} from "../environment.js";

const TEMPEST_OBSERVATIONS_URL = "https://swd.weatherflow.com/swd/rest/observations/station";
const TEMPEST_DEVICE_OBSERVATIONS_URL = "https://swd.weatherflow.com/swd/rest/observations/device";
const TEMPEST_WS_URL = "wss://ws.weatherflow.com/swd/data";
const CACHE_TTL_SECONDS = 60;
const HISTORY_PAST_CACHE_TTL_SECONDS = 21_600;
const HISTORY_LIVE_CACHE_TTL_SECONDS = 300;
const DAY_MS = 86_400_000;
export const TEMPEST_RAPID_WIND_INTERVAL_SECONDS = 3;

export type TempestAdapterOptions = StationAdapterOptions & {
  observationsUrl?: string;
  deviceObservationsUrl?: string;
};

export type TempestHistoryQuery = {
  fromMs: number;
  toMs: number;
  periodMinutes?: number;
};

export type TempestObservation = {
  reading: Reading;
  elevationM: number | null;
  latitude: number | null;
  longitude: number | null;
  batteryV: number | null;
};

export type TempestWebSocketLike = {
  addEventListener(type: string, listener: (event: unknown) => void): void;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  readonly readyState?: number;
};

export type TempestLiveOptions = {
  environment?: ServerEnvironment;
  signal?: AbortSignal;
  wsUrl?: string;
  observationsUrl?: string;
  createWebSocket?: (url: string) => TempestWebSocketLike;
};

export function tempestStationMeta(config: TempestStationConfig): StationMeta {
  return {
    id: config.id,
    name: config.name,
    sourceLabel: "Tempest",
    pageUrl: config.pageUrl ?? `https://tempestwx.com/station/${config.stationId}`,
    latitude: config.latitude ?? null,
    longitude: config.longitude ?? null,
    timeZone: config.timeZone ?? null,
    elevationM: config.elevationM ?? null,
    capabilities: {
      gustLull: true,
      temperature: true,
      conditions: true,
      history: config.deviceId != null || config.archive != null,
      ...(config.deviceId != null ? { live: true } : {}),
      ...(config.hasBattery != null ? { battery: config.hasBattery } : {}),
    },
    samplingWindowSeconds: 60,
    recommendedPollSeconds: 60,
  };
}

export const loadTempestStation = defineStationAdapter<TempestStationConfig, TempestAdapterOptions>(
  {
    meta: tempestStationMeta,
    load: async (config, { environment, historyHours, mode, options }) => {
      const url = new URL(
        `${options.observationsUrl ?? TEMPEST_OBSERVATIONS_URL}/${config.stationId}`,
      );
      url.searchParams.set("token", config.token);

      const nowMs = environment.now().getTime();
      const shouldFetchHistory = mode === "full" && config.deviceId != null;

      const [stationText, deviceHistorySettled] = await Promise.all([
        fetchUpstreamText(environment, {
          url,
          /* Keyed without the token: a credential must never leak into a shared cache. */
          cacheKey: `tempest/${config.stationId}`,
          cacheTtlSeconds: CACHE_TTL_SECONDS,
          subject: `Tempest station ${config.stationId}`,
        }),
        shouldFetchHistory
          ? fetchDeviceHistoryRaw(
              config,
              nowMs - historyHours * 3_600_000,
              nowMs,
              environment,
              options,
            ).then(
              (text) => ({ ok: true as const, text }),
              (error: unknown) => ({ ok: false as const, error }),
            )
          : Promise.resolve(null),
      ]);

      const observation = parseTempestWind(stationText, config.stationId);
      const elevationM = observation.elevationM ?? config.elevationM ?? null;

      let history: History | null = null;
      let latestBatteryV = observation.batteryV;
      if (deviceHistorySettled != null && config.deviceId != null) {
        if (deviceHistorySettled.ok) {
          try {
            const parsed = parseTempestDeviceHistory(
              deviceHistorySettled.text,
              config.deviceId,
              elevationM,
            );
            const fromMs = nowMs - historyHours * 3_600_000;
            const points = parsed.history.points.filter((point) => {
              const ms = Date.parse(point.observedAt);
              return ms >= fromMs && ms <= nowMs;
            });
            history = { periodMinutes: parsed.history.periodMinutes, points };
            if (latestBatteryV == null && parsed.latestBatteryV != null) {
              latestBatteryV = parsed.latestBatteryV;
            }
          } catch (error) {
            logUpstreamFailure(environment, `${config.name} device history unavailable`, error, {
              station: config.id,
            });
          }
        } else {
          logUpstreamFailure(
            environment,
            `${config.name} device history unavailable`,
            deviceHistorySettled.error,
            { station: config.id },
          );
        }
      }

      return {
        reading: observation.reading,
        history,
        telemetry: latestBatteryV != null ? { batteryVoltage: latestBatteryV } : null,
        meta: {
          elevationM,
          latitude: observation.latitude ?? config.latitude ?? null,
          longitude: observation.longitude ?? config.longitude ?? null,
        },
      };
    },
  },
);

async function fetchDeviceHistoryRaw(
  config: TempestStationConfig,
  fromMs: number,
  toMs: number,
  environment: ResolvedEnvironment,
  options: TempestAdapterOptions,
): Promise<string> {
  const deviceId = config.deviceId;
  if (deviceId == null) {
    throw new Error(`Tempest station ${config.stationId} has no deviceId configured`);
  }
  const fromSec = Math.floor(fromMs / 1_000);
  const toSec = Math.ceil(toMs / 1_000);
  const url = new URL(
    `${options.deviceObservationsUrl ?? TEMPEST_DEVICE_OBSERVATIONS_URL}/${deviceId}`,
  );
  url.searchParams.set("time_start", String(fromSec));
  url.searchParams.set("time_end", String(toSec));
  url.searchParams.set("token", config.token);

  const fromDay = new Date(Math.floor(fromMs / DAY_MS) * DAY_MS).toISOString().slice(0, 10);
  const toDay = new Date(Math.ceil(toMs / DAY_MS) * DAY_MS).toISOString().slice(0, 10);
  const past = toMs <= environment.now().getTime() - 5 * 60_000;
  return fetchUpstreamText(environment, {
    url,
    /* Keyed without the token: credentials must never enter a shared cache. */
    cacheKey: `tempest/device/${deviceId}/${fromDay}-${toDay}`,
    cacheTtlSeconds: past ? HISTORY_PAST_CACHE_TTL_SECONDS : HISTORY_LIVE_CACHE_TTL_SECONDS,
    subject: `Tempest device ${deviceId} history`,
  });
}

export async function loadTempestHistory(
  config: TempestStationConfig,
  query: TempestHistoryQuery,
  options: TempestAdapterOptions = {},
): Promise<History> {
  const deviceId = config.deviceId;
  if (deviceId == null) {
    throw new Error(`Tempest station ${config.stationId} requires deviceId for archive queries`);
  }
  if (
    !Number.isFinite(query.fromMs) ||
    !Number.isFinite(query.toMs) ||
    query.fromMs >= query.toMs
  ) {
    throw new Error(`Tempest device ${deviceId}: history window is empty`);
  }
  const environment = resolveEnvironment(options.environment);
  const fromDayMs = Math.floor(query.fromMs / DAY_MS) * DAY_MS;
  const toDayMs = Math.ceil(query.toMs / DAY_MS) * DAY_MS;
  const raw = await fetchDeviceHistoryRaw(config, fromDayMs, toDayMs, environment, options);
  const parsed = parseTempestDeviceHistory(raw, deviceId, config.elevationM ?? null);
  const sliced = parsed.history.points.filter((point) => {
    const ms = Date.parse(point.observedAt);
    return ms >= query.fromMs && ms < query.toMs;
  });
  const requestedPeriod = query.periodMinutes;
  if (requestedPeriod != null && requestedPeriod > parsed.history.periodMinutes) {
    return {
      periodMinutes: requestedPeriod,
      points: aggregateArchivePoints(sliced, requestedPeriod),
    };
  }
  return { periodMinutes: parsed.history.periodMinutes, points: sliced };
}

export function parseTempestDeviceHistory(
  value: string,
  expectedDeviceId: number,
  elevationM: number | null = null,
): { history: History; latestBatteryV: number | null } {
  const data: unknown = JSON.parse(value);
  if (!isRecord(data)) throw new Error("Tempest device history returned an invalid payload");
  if (typeof data.device_id === "number" && data.device_id !== expectedDeviceId) {
    throw new Error("Tempest returned the wrong device");
  }
  const type = typeof data.type === "string" ? data.type : "obs_st";
  if (data.obs == null) {
    return { history: { periodMinutes: 1, points: [] }, latestBatteryV: null };
  }
  if (!Array.isArray(data.obs)) {
    throw new Error("Tempest device history returned invalid obs");
  }

  let periodMinutes = 1;
  let latestBatteryV: number | null = null;
  const points: HistoryPoint[] = [];

  for (const row of data.obs) {
    if (!Array.isArray(row)) throw new Error("Tempest device history returned an invalid row");
    const epoch = finiteAt(row, 0);
    if (epoch == null) continue;

    if (type === "obs_sky") {
      const windAvg = finiteAt(row, 5);
      if (windAvg == null) continue;
      const windAvgMps = windSpeedMps(windAvg);
      const windLull = finiteAt(row, 4);
      const windGust = finiteAt(row, 6);
      const windDir = finiteAt(row, 7);
      const battery = finiteAt(row, 8);
      const interval = finiteAt(row, 9);
      if (interval != null && interval > 0) periodMinutes = interval;
      if (battery != null && battery > 0) latestBatteryV = battery;
      points.push({
        observedAt: new Date(epoch * 1_000).toISOString(),
        windAvgMps,
        windGustMps: windGust == null ? null : windSpeedMps(windGust),
        windLullMps: windLull == null ? null : windSpeedMps(windLull),
        windDirectionDeg:
          isCalm(windAvgMps) || windDir == null
            ? null
            : normalizeDegrees(directionDegrees(windDir)),
        temperatureC: null,
      });
      continue;
    }

    /* Standard obs_st tuple: [epoch, lull, avg, gust, dir, sampleInterval, pressure, temp, rh,
       illuminance, uv, solar, precip, precipType, strikeDist, strikeCount, battery, reportInterval] */
    const windAvg = finiteAt(row, 2);
    if (windAvg == null) continue;
    const windAvgMps = windSpeedMps(windAvg);
    const windLull = finiteAt(row, 1);
    const windGust = finiteAt(row, 3);
    const windDir = finiteAt(row, 4);
    const stationPressure = finiteAt(row, 6);
    const temperatureC = finiteAt(row, 7);
    const battery = finiteAt(row, 16);
    const interval = finiteAt(row, 17);
    if (interval != null && interval > 0) periodMinutes = interval;
    if (battery != null && battery > 0) latestBatteryV = battery;
    points.push({
      observedAt: new Date(epoch * 1_000).toISOString(),
      windAvgMps,
      windGustMps: windGust == null ? null : windSpeedMps(windGust),
      windLullMps: windLull == null ? null : windSpeedMps(windLull),
      windDirectionDeg:
        isCalm(windAvgMps) || windDir == null ? null : normalizeDegrees(directionDegrees(windDir)),
      temperatureC,
      seaLevelPressureHpa:
        stationPressure != null && stationPressure > 0 && elevationM != null
          ? seaLevelPressureHpa(stationPressure, elevationM, temperatureC)
          : null,
    });
  }

  points.sort((a, b) => Date.parse(a.observedAt) - Date.parse(b.observedAt));
  return { history: { periodMinutes, points }, latestBatteryV };
}

/** Parses one WeatherFlow WebSocket rapid_wind frame into a LiveSample, or null for other frames. */
export function parseTempestRapidWind(value: unknown): LiveSample | null {
  if (!isRecord(value) || value.type !== "rapid_wind" || !Array.isArray(value.ob)) return null;
  const epoch = finiteAt(value.ob, 0);
  const speed = finiteAt(value.ob, 1);
  const dir = finiteAt(value.ob, 2);
  if (epoch == null || speed == null) {
    throw new Error("Tempest rapid_wind frame is missing speed or timestamp");
  }
  const windMps = windSpeedMps(speed);
  return {
    observedAt: new Date(epoch * 1_000).toISOString(),
    windMps,
    windDirectionDeg:
      isCalm(windMps) || dir == null ? null : normalizeDegrees(directionDegrees(dir)),
  };
}

/**
 * Opens a Tempest live stream over WeatherFlow's WebSocket rapid_wind feed.
 * Emits a current init frame first, then 3-second rapid_wind sample batches and
 * obs_st reading updates as they arrive.
 */
export async function openTempestLive(
  config: TempestStationConfig,
  options: TempestLiveOptions = {},
): Promise<ReadableStream<StationLiveFrame>> {
  const deviceId = config.deviceId;
  if (deviceId == null) {
    throw new Error(`Tempest station ${config.stationId} requires deviceId for live streaming`);
  }
  const environment = resolveEnvironment(options.environment);
  const station = await loadTempestStation(config, {
    mode: "current",
    environment,
    observationsUrl: options.observationsUrl,
  });

  const wsUrl = new URL(options.wsUrl ?? TEMPEST_WS_URL);
  wsUrl.searchParams.set("token", config.token);
  const socketFactory =
    options.createWebSocket ??
    ((url: string) => {
      if (typeof WebSocket === "undefined") {
        throw new UpstreamError("WebSocket is not available in this runtime");
      }
      return new WebSocket(url) as unknown as TempestWebSocketLike;
    });

  const socket = socketFactory(wsUrl.toString());
  const elevationM = station.elevationM ?? config.elevationM ?? null;

  let closed = false;
  let aborted = false;

  const stopSocket = () => {
    try {
      socket.close(1000, "closed");
    } catch {
      /* best-effort */
    }
  };

  return new ReadableStream<StationLiveFrame>({
    start: (controller) => {
      const enqueue = (frame: StationLiveFrame) => {
        if (closed) return;
        try {
          controller.enqueue(frame);
        } catch {
          closed = true;
        }
      };
      const finish = (reason?: UnavailableReason) => {
        if (reason) enqueue({ type: "unavailable", stationId: config.id, reason });
        if (!closed) {
          closed = true;
          try {
            controller.close();
          } catch {
            /* already closed */
          }
        }
        options.signal?.removeEventListener("abort", onAbort);
        stopSocket();
      };
      const onAbort = () => {
        aborted = true;
        finish();
      };
      if (options.signal?.aborted) {
        onAbort();
        return;
      }
      options.signal?.addEventListener("abort", onAbort, { once: true });

      enqueue({
        type: "init",
        schemaVersion: STATION_SCHEMA_VERSION,
        servedAt: environment.now().toISOString(),
        station: station.status === "ok" ? { ...station, history: null } : station,
      });

      socket.addEventListener("open", () => {
        if (closed) return;
        socket.send(
          JSON.stringify({ type: "listen_rapid_start", device_id: deviceId, id: "meteo-rapid" }),
        );
        socket.send(JSON.stringify({ type: "listen_start", device_id: deviceId, id: "meteo-obs" }));
      });

      socket.addEventListener("message", (event: unknown) => {
        if (closed) return;
        const raw = isRecord(event) && typeof event.data === "string" ? event.data : null;
        if (raw == null) return;
        try {
          const parsed: unknown = JSON.parse(raw);
          const rapid = parseTempestRapidWind(parsed);
          if (rapid != null) {
            enqueue({
              type: "samples",
              stationId: config.id,
              samples: { intervalSeconds: TEMPEST_RAPID_WIND_INTERVAL_SECONDS, points: [rapid] },
            });
            return;
          }
          if (isRecord(parsed) && parsed.type === "obs_st" && Array.isArray(parsed.obs)) {
            const mapped = parseTempestDeviceHistory(raw, deviceId, elevationM);
            const latest = mapped.history.points[mapped.history.points.length - 1];
            if (latest != null) {
              const reading: Reading = {
                observedAt: latest.observedAt,
                windAvgMps: latest.windAvgMps,
                windDirectionDeg: latest.windDirectionDeg,
                windGustMps: latest.windGustMps,
                windLullMps: latest.windLullMps,
                temperatureC: latest.temperatureC,
                windChillC: null,
                conditions:
                  latest.seaLevelPressureHpa != null
                    ? emptyConditions({ seaLevelPressureHpa: latest.seaLevelPressureHpa })
                    : null,
              };
              const telemetry: StationTelemetry | null =
                mapped.latestBatteryV != null ? { batteryVoltage: mapped.latestBatteryV } : null;
              enqueue({
                type: "reading",
                stationId: config.id,
                servedAt: environment.now().toISOString(),
                reading,
                telemetry,
              });
            }
          }
        } catch (error) {
          logUpstreamFailure(environment, `${config.name} live WebSocket frame invalid`, error, {
            station: config.id,
          });
          finish(unavailableReasonForError(error));
        }
      });

      socket.addEventListener("error", () => {
        if (aborted || closed) return;
        finish("upstream_error");
      });

      socket.addEventListener("close", () => {
        if (aborted || closed) return;
        finish("upstream_error");
      });
    },
    cancel: () => {
      aborted = true;
      closed = true;
      stopSocket();
    },
  });
}

export function parseTempestWind(value: string, expectedStationId: number): TempestObservation {
  const data: unknown = JSON.parse(value);
  if (!isRecord(data) || data.station_id !== expectedStationId) {
    throw new Error("Tempest returned the wrong station");
  }
  const observation = Array.isArray(data.obs) ? data.obs[0] : null;
  if (!isRecord(observation)) throw new Error("Tempest returned no observation");

  const timestamp = numberField(observation, "timestamp");
  const windAvgMps = windSpeedMps(numberField(observation, "wind_avg"));
  const windDirectionDeg = directionDegrees(numberField(observation, "wind_direction"));

  const conditions: AirConditions = {
    dewPointC: nullableNumberField(observation, "dew_point"),
    lastLightningStrikeAt: nullableEpochField(observation, "lightning_strike_last_epoch"),
    lastLightningStrikeDistanceKm: nullableNumberField(
      observation,
      "lightning_strike_last_distance",
      nonnegativeNumber,
    ),
    lightningStrikeCountLastHour: nullableNumberField(
      observation,
      "lightning_strike_count_last_1hr",
      nonnegativeInteger,
    ),
    precipitationMinutesToday: nullableNumberField(
      observation,
      "precip_minutes_local_day",
      nonnegativeInteger,
    ),
    precipitationRateMmPerHour: nullableNumberField(
      observation,
      "precip",
      (parsed) => nonnegativeNumber(parsed) * 60,
    ),
    precipitationTodayMm: nullableNumberField(
      observation,
      "precip_accum_local_day",
      nonnegativeNumber,
    ),
    pressureTrend: nullablePressureTrend(observation, "pressure_trend"),
    relativeHumidityPercent: nullableNumberField(observation, "relative_humidity", percentage),
    seaLevelPressureHpa: nullableNumberField(observation, "sea_level_pressure", positiveNumber),
    solarRadiationWm2: nullableNumberField(observation, "solar_radiation", nonnegativeNumber),
    uvIndex: nullableNumberField(observation, "uv", nonnegativeNumber),
  };

  return {
    elevationM: nullableNumberField(data, "elevation"),
    latitude: nullableNumberField(data, "latitude", latitudeDegrees),
    longitude: nullableNumberField(data, "longitude", longitudeDegrees),
    batteryV: nullableNumberField(observation, "battery", positiveNumber),
    reading: {
      observedAt: new Date(timestamp * 1_000).toISOString(),
      windAvgMps,
      windDirectionDeg: isCalm(windAvgMps) ? null : normalizeDegrees(windDirectionDeg),
      windGustMps: windSpeedMps(numberField(observation, "wind_gust")),
      windLullMps: nullableNumberField(observation, "wind_lull", windSpeedMps),
      temperatureC: numberField(observation, "air_temperature"),
      windChillC: nullableNumberField(observation, "wind_chill"),
      conditions,
    },
  };
}

function finiteAt(row: unknown[], index: number): number | null {
  const value = row[index];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function numberField(value: Record<string, unknown>, name: string): number {
  const parsed = value[name];
  if (typeof parsed !== "number" || !Number.isFinite(parsed)) {
    throw new Error(`Tempest is missing ${name}`);
  }
  return parsed;
}

function nullableNumberField(
  value: Record<string, unknown>,
  name: string,
  transform: (value: number) => number = (parsed) => parsed,
): number | null {
  return value[name] == null ? null : transform(numberField(value, name));
}

function nullableEpochField(value: Record<string, unknown>, name: string): string | null {
  return value[name] == null
    ? null
    : new Date(nonnegativeInteger(numberField(value, name)) * 1_000).toISOString();
}

function nullablePressureTrend(
  value: Record<string, unknown>,
  name: string,
): AirConditions["pressureTrend"] {
  const parsed = value[name];
  if (parsed == null) return null;
  if (parsed === "falling" || parsed === "rising" || parsed === "steady" || parsed === "unknown") {
    return parsed;
  }
  throw new Error("Tempest returned an invalid pressure trend");
}

function nonnegativeNumber(value: number): number {
  if (value < 0) throw new Error("Tempest returned a negative value");
  return value;
}

function positiveNumber(value: number): number {
  if (value <= 0) throw new Error("Tempest returned a non-positive value");
  return value;
}

function nonnegativeInteger(value: number): number {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error("Tempest returned an invalid count");
  }
  return value;
}

function percentage(value: number): number {
  if (value < 0 || value > 100) throw new Error("Tempest returned an invalid percentage");
  return value;
}

function windSpeedMps(value: number): number {
  return plausibleWindMps(value, "Tempest");
}

function directionDegrees(value: number): number {
  if (value < 0 || value > 360) {
    throw new Error("Tempest returned an invalid wind direction");
  }
  return value;
}

function latitudeDegrees(value: number): number {
  if (value < -90 || value > 90) throw new Error("Tempest returned an invalid latitude");
  return value;
}

function longitudeDegrees(value: number): number {
  if (value < -180 || value > 180) throw new Error("Tempest returned an invalid longitude");
  return value === 180 ? -180 : value;
}
