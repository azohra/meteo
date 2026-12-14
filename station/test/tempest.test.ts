import { afterEach, describe, expect, it, vi } from "vitest";
import {
  loadTempestHistory,
  loadTempestStation,
  openTempestLive,
  parseTempestDeviceHistory,
  parseTempestRapidWind,
  parseTempestWind,
  tempestStationConfigSchema,
  type TempestWebSocketLike,
} from "../src/server/index.js";
import { stubEnvironment, tempestPayload, timeoutError } from "./support.js";

const config = tempestStationConfigSchema.parse({
  vendor: "tempest",
  id: "base",
  name: "Ridge Meadow",
  stationId: 12345,
  token: "secret-token",
  elevationM: 1100,
});

describe("parseTempestWind", () => {
  it("keeps the observation's native m/s on the wire", () => {
    const { reading } = parseTempestWind(tempestPayload(), 12345);
    expect(reading.windAvgMps).toBe(2.5);
    expect(reading.windGustMps).toBe(4.2);
    expect(reading.windLullMps).toBe(1.1);
    expect(reading.windDirectionDeg).toBe(273);
    expect(reading.observedAt).toBe(new Date(1754431980 * 1000).toISOString());
    expect(reading.temperatureC).toBe(21.5);
    expect(reading.windChillC).toBe(20.9);
  });

  it("fills the whole air conditions block", () => {
    const { reading } = parseTempestWind(tempestPayload(), 12345);
    expect(reading.conditions).toEqual({
      dewPointC: 7.5,
      lastLightningStrikeAt: new Date(1754429000 * 1000).toISOString(),
      lastLightningStrikeDistanceKm: 12,
      lightningStrikeCountLastHour: 2,
      precipitationMinutesToday: 15,
      precipitationRateMmPerHour: 1.2,
      precipitationTodayMm: 1.2,
      pressureTrend: "steady",
      relativeHumidityPercent: 40,
      seaLevelPressureHpa: 1014.2,
      solarRadiationWm2: 645,
      uvIndex: 5.8,
    });
  });

  it("keeps absent conditions null rather than zero", () => {
    const { reading } = parseTempestWind(
      tempestPayload({
        dew_point: null,
        lightning_strike_last_epoch: null,
        lightning_strike_last_distance: null,
        lightning_strike_count_last_1hr: null,
        precip: null,
        precip_accum_local_day: null,
        precip_minutes_local_day: null,
        pressure_trend: null,
        relative_humidity: null,
        sea_level_pressure: null,
        solar_radiation: null,
        wind_lull: null,
        wind_chill: null,
        uv: null,
      }),
      12345,
    );
    expect(reading.conditions).toEqual({
      dewPointC: null,
      lastLightningStrikeAt: null,
      lastLightningStrikeDistanceKm: null,
      lightningStrikeCountLastHour: null,
      precipitationMinutesToday: null,
      precipitationRateMmPerHour: null,
      precipitationTodayMm: null,
      pressureTrend: null,
      relativeHumidityPercent: null,
      seaLevelPressureHpa: null,
      solarRadiationWm2: null,
      uvIndex: null,
    });
    expect(reading.windLullMps).toBeNull();
    expect(reading.windChillC).toBeNull();
  });

  it("parses the UV index and rejects a negative one", () => {
    expect(parseTempestWind(tempestPayload(), 12345).reading.conditions?.uvIndex).toBe(5.8);
    expect(() => parseTempestWind(tempestPayload({ uv: -0.5 }), 12345)).toThrow("negative value");
  });

  it("reports the station's own position", () => {
    const observation = parseTempestWind(tempestPayload(), 12345);
    expect(observation.latitude).toBe(49.08);
    expect(observation.longitude).toBe(-117.81);
  });

  it("rejects a position outside the globe", () => {
    expect(() => parseTempestWind(tempestPayload({}, { latitude: 91 }), 12345)).toThrow(
      "invalid latitude",
    );
    expect(() => parseTempestWind(tempestPayload({}, { longitude: -200 }), 12345)).toThrow(
      "invalid longitude",
    );
  });

  it("gives calm no direction, below the WMO threshold and not only at zero", () => {
    const dead = parseTempestWind(tempestPayload({ wind_avg: 0 }), 12345);
    expect(dead.reading.windAvgMps).toBe(0);
    expect(dead.reading.windDirectionDeg).toBeNull();

    const drifting = parseTempestWind(tempestPayload({ wind_avg: 0.4 }), 12345);
    expect(drifting.reading.windAvgMps).toBe(0.4);
    expect(drifting.reading.windDirectionDeg).toBeNull();

    const light = parseTempestWind(tempestPayload({ wind_avg: 0.6 }), 12345);
    expect(light.reading.windDirectionDeg).toBe(273);
  });

  it("rejects a wind speed beyond the adapter's 0-140 m/s bounds", () => {
    expect(() => parseTempestWind(tempestPayload({ wind_avg: 150 }), 12345)).toThrow(
      "invalid wind speed",
    );
    expect(() => parseTempestWind(tempestPayload({ wind_gust: -1 }), 12345)).toThrow(
      "invalid wind speed",
    );
  });

  it("reports the station's own elevation", () => {
    expect(parseTempestWind(tempestPayload(), 12345).elevationM).toBe(1023.5);
  });

  it("rejects the wrong station and a missing observation", () => {
    expect(() => parseTempestWind(tempestPayload(), 67890)).toThrow(
      "Tempest returned the wrong station",
    );
    expect(() => parseTempestWind(tempestPayload({}, { obs: [] }), 12345)).toThrow(
      "Tempest returned no observation",
    );
  });

  it("rejects a direction outside the compass and an invalid trend", () => {
    expect(() => parseTempestWind(tempestPayload({ wind_direction: 361 }), 12345)).toThrow(
      "invalid wind direction",
    );
    expect(() => parseTempestWind(tempestPayload({ pressure_trend: "sideways" }), 12345)).toThrow(
      "invalid pressure trend",
    );
  });
});

describe("loadTempestStation", () => {
  it("serves the official endpoint with the configured token", async () => {
    const { environment, requests } = stubEnvironment(() => tempestPayload());
    const station = await loadTempestStation(config, { environment });

    expect(station.status).toBe("ok");
    if (station.status !== "ok") return;
    expect(station.history).toBeNull();
    expect(station.capabilities).toEqual({
      gustLull: true,
      temperature: true,
      conditions: true,
      history: false,
    });
    expect(station.samplingWindowSeconds).toBe(60);
    expect(station.recommendedPollSeconds).toBe(60);
    expect(station.pageUrl).toBe("https://tempestwx.com/station/12345");
    expect(station.elevationM).toBe(1023.5);
    expect(station.latitude).toBe(49.08);
    expect(station.longitude).toBe(-117.81);
    expect(station.timeZone).toBeNull();

    const url = requests[0];
    expect(url?.origin).toBe("https://swd.weatherflow.com");
    expect(url?.pathname).toBe("/swd/rest/observations/station/12345");
    expect(url?.searchParams.get("token")).toBe("secret-token");
  });

  it("falls back to the configured elevation and position when the API omits them", async () => {
    const { environment } = stubEnvironment(() =>
      tempestPayload({}, { elevation: null, latitude: null, longitude: null }),
    );
    const positioned = tempestStationConfigSchema.parse({
      vendor: "tempest",
      id: "base",
      name: "Ridge Meadow",
      stationId: 12345,
      token: "secret-token",
      elevationM: 1100,
      latitude: 49.1,
      longitude: -117.8,
      timeZone: "America/Vancouver",
    });
    const station = await loadTempestStation(positioned, { environment });
    if (station.status !== "ok") throw new Error("expected ok");
    expect(station.elevationM).toBe(1100);
    expect(station.latitude).toBe(49.1);
    expect(station.longitude).toBe(-117.8);
    expect(station.timeZone).toBe("America/Vancouver");
  });

  it("prefers the API's position over a configured one", async () => {
    const { environment } = stubEnvironment(() => tempestPayload());
    const positioned = tempestStationConfigSchema.parse({
      vendor: "tempest",
      id: "base",
      name: "Ridge Meadow",
      stationId: 12345,
      token: "secret-token",
      latitude: 0,
      longitude: 0,
    });
    const station = await loadTempestStation(positioned, { environment });
    if (station.status !== "ok") throw new Error("expected ok");
    expect(station.latitude).toBe(49.08);
    expect(station.longitude).toBe(-117.81);
  });

  it("degrades with a reason on failure", async () => {
    const upstream = await loadTempestStation(config, {
      environment: stubEnvironment(() => new Response("nope", { status: 500 })).environment,
    });
    if (upstream.status !== "unavailable") throw new Error("expected unavailable");
    expect(upstream.reason).toBe("upstream_error");

    const timeout = await loadTempestStation(config, {
      environment: stubEnvironment(() => timeoutError()).environment,
    });
    if (timeout.status !== "unavailable") throw new Error("expected unavailable");
    expect(timeout.reason).toBe("timeout");

    const broken = await loadTempestStation(config, {
      environment: stubEnvironment(() => tempestPayload({ wind_avg: "brisk" })).environment,
    });
    if (broken.status !== "unavailable") throw new Error("expected unavailable");
    expect(broken.reason).toBe("contract_break");
  });

  it("reads battery voltage from station observations when present", () => {
    const obs = parseTempestWind(tempestPayload({ battery: 2.68 }), 12345);
    expect(obs.batteryV).toBe(2.68);
  });

  it("fetches device history and exposes history/live capabilities when deviceId is configured", async () => {
    const withDevice = tempestStationConfigSchema.parse({
      vendor: "tempest",
      id: "base",
      name: "Ridge Meadow",
      stationId: 12345,
      deviceId: 98765,
      token: "secret-token",
      elevationM: 1100,
      hasBattery: true,
    });
    const deviceObs = JSON.stringify({
      device_id: 98765,
      type: "obs_st",
      obs: [
        [1785966600, 1.0, 2.2, 3.8, 270, 3, 900.2, 21.0, 42, 0, 5, 600, 0, 0, 0, 0, 2.71, 1],
        [1785966660, 1.2, 2.6, 4.4, 275, 3, 900.4, 21.2, 41, 0, 5, 610, 0, 0, 0, 0, 2.72, 1],
      ],
    });
    const { environment, requests } = stubEnvironment((url) =>
      url.pathname.includes("/observations/device/") ? deviceObs : tempestPayload(),
    );

    const station = await loadTempestStation(withDevice, { environment, historyHours: 6 });
    expect(station.status).toBe("ok");
    if (station.status !== "ok") return;
    expect(station.capabilities).toEqual({
      gustLull: true,
      temperature: true,
      conditions: true,
      history: true,
      live: true,
      battery: true,
    });
    expect(station.history?.periodMinutes).toBe(1);
    expect(station.history?.points).toHaveLength(2);
    expect(station.telemetry).toEqual({ batteryVoltage: 2.72 });
    expect(requests.some((url) => url.pathname === "/swd/rest/observations/device/98765")).toBe(
      true,
    );

    const parsedHistory = parseTempestDeviceHistory(deviceObs, 98765, 1100);
    expect(parsedHistory.latestBatteryV).toBe(2.72);
    expect(parsedHistory.history.points[0]?.seaLevelPressureHpa).toBeGreaterThan(1000);

    const queried = await loadTempestHistory(
      withDevice,
      { fromMs: 1785966600 * 1_000, toMs: 1785966720 * 1_000, periodMinutes: 5 },
      { environment },
    );
    expect(queried.periodMinutes).toBe(5);
    expect(queried.points).toHaveLength(1);
  });

  it("streams rapid_wind samples and obs_st readings via openTempestLive", async () => {
    const withDevice = tempestStationConfigSchema.parse({
      vendor: "tempest",
      id: "base",
      name: "Ridge Meadow",
      stationId: 12345,
      deviceId: 98765,
      token: "secret-token",
      elevationM: 1100,
    });
    const listeners = new Map<string, Array<(event: unknown) => void>>();
    const sent: string[] = [];
    let closed = false;
    const fakeSocket: TempestWebSocketLike = {
      addEventListener(type, listener) {
        listeners.set(type, [...(listeners.get(type) ?? []), listener]);
      },
      send(data) {
        sent.push(data);
      },
      close() {
        closed = true;
      },
    };
    const emit = (type: string, event: unknown = {}) => {
      for (const fn of listeners.get(type) ?? []) fn(event);
    };

    const { environment } = stubEnvironment(() => tempestPayload());
    const stream = await openTempestLive(withDevice, {
      environment,
      createWebSocket: () => fakeSocket,
    });
    const reader = stream.getReader();

    const first = await reader.read();
    expect(first.value?.type).toBe("init");

    emit("open");
    expect(sent.map((entry) => (JSON.parse(entry) as { type: string }).type)).toEqual([
      "listen_rapid_start",
      "listen_start",
    ]);

    emit("message", {
      data: JSON.stringify({ type: "rapid_wind", device_id: 98765, ob: [1785966663, 4.8, 282] }),
    });
    const sampleFrame = await reader.read();
    expect(sampleFrame.value?.type).toBe("samples");
    if (sampleFrame.value?.type === "samples") {
      expect(sampleFrame.value.samples.intervalSeconds).toBe(3);
      expect(sampleFrame.value.samples.points[0]?.windMps).toBe(4.8);
      expect(sampleFrame.value.samples.points[0]?.windDirectionDeg).toBe(282);
    }

    emit("message", {
      data: JSON.stringify({
        type: "obs_st",
        device_id: 98765,
        obs: [[1785966720, 1.5, 3.3, 5.2, 290, 3, 900.5, 21.4, 40, 0, 5, 600, 0, 0, 0, 0, 2.75, 1]],
      }),
    });
    const readingFrame = await reader.read();
    expect(readingFrame.value?.type).toBe("reading");
    if (readingFrame.value?.type === "reading") {
      expect(readingFrame.value.reading.windAvgMps).toBe(3.3);
      expect(readingFrame.value.telemetry).toEqual({ batteryVoltage: 2.75 });
    }

    await reader.cancel();
    expect(closed).toBe(true);

    expect(parseTempestRapidWind({ type: "rapid_wind", ob: [1785966663, 0.2, 180] })).toEqual({
      observedAt: new Date(1785966663 * 1_000).toISOString(),
      windMps: 0.2,
      windDirectionDeg: null,
    });
  });

  it("aligns device history requests to full UTC day bounds so 6 h polls never poison full-day cache keys", async () => {
    const withDevice = tempestStationConfigSchema.parse({
      vendor: "tempest",
      id: "base",
      name: "Ridge Meadow",
      stationId: 12345,
      deviceId: 98765,
      token: "secret-token",
      elevationM: 1100,
    });
    const earlyMorningEpoch = Math.floor(Date.parse("2026-08-05T02:00:00Z") / 1_000);
    const lateEveningEpoch = Math.floor(Date.parse("2026-08-05T21:00:00Z") / 1_000);
    const { environment, requests } = stubEnvironment((url) => {
      if (!url.pathname.includes("/observations/device/")) return tempestPayload();
      const start = Number(url.searchParams.get("time_start"));
      const end = Number(url.searchParams.get("time_end"));
      const allRows = [
        [earlyMorningEpoch, 1.0, 2.0, 3.0, 260, 3, 900.2, 15.0, 50, 0, 0, 0, 0, 0, 0, 0, 2.71, 1],
        [lateEveningEpoch, 1.2, 3.0, 4.5, 280, 3, 900.4, 21.0, 40, 0, 5, 600, 0, 0, 0, 0, 2.72, 1],
      ];
      return JSON.stringify({
        device_id: 98765,
        type: "obs_st",
        obs: allRows.filter((row) => (row[0] as number) >= start && (row[0] as number) <= end),
      });
    }, "2026-08-05T22:13:00Z");

    /* First: a 6-hour feed poll. */
    const station = await loadTempestStation(withDevice, { environment, historyHours: 6 });
    expect(station.status === "ok" && station.history?.points).toHaveLength(1);
    const deviceReq = requests.find(
      (url) => url.pathname === "/swd/rest/observations/device/98765",
    );
    expect(deviceReq?.searchParams.get("time_start")).toBe(
      String(Math.floor(Date.parse("2026-08-05T00:00:00Z") / 1_000)),
    );
    expect(deviceReq?.searchParams.get("time_end")).toBe(
      String(Math.floor(Date.parse("2026-08-06T00:00:00Z") / 1_000)),
    );

    /* Second: a history query for early morning of the same UTC day hits the full-day cache intact. */
    const morning = await loadTempestHistory(
      withDevice,
      { fromMs: Date.parse("2026-08-05T01:00:00Z"), toMs: Date.parse("2026-08-05T04:00:00Z") },
      { environment },
    );
    expect(morning.points).toHaveLength(1);
    expect(morning.points[0]?.observedAt).toBe("2026-08-05T02:00:00.000Z");
  });

  it("rejects openTempestLive when initial station load fails, preserves AirConditions on obs_st, cleans up abort listener, and enforces connect/idle timeouts", async () => {
    const withDevice = tempestStationConfigSchema.parse({
      vendor: "tempest",
      id: "base",
      name: "Ridge Meadow",
      stationId: 12345,
      deviceId: 98765,
      token: "secret-token",
      elevationM: 1100,
    });

    /* Initial station load failure rejects openTempestLive before opening a WebSocket. */
    const wsFactory = vi.fn();
    await expect(
      openTempestLive(withDevice, {
        environment: stubEnvironment(() => new Response("down", { status: 503 })).environment,
        createWebSocket: wsFactory,
      }),
    ).rejects.toMatchObject({ name: "UpstreamError", reason: "upstream_error" });
    expect(wsFactory).not.toHaveBeenCalled();

    /* Preserve full AirConditions on obs_st and remove abort listener on cancel(). */
    const listeners = new Map<string, Array<(event: unknown) => void>>();
    const fakeSocket: TempestWebSocketLike = {
      addEventListener(type, listener) {
        listeners.set(type, [...(listeners.get(type) ?? []), listener]);
      },
      send() {},
      close() {},
    };
    const emit = (type: string, event: unknown = {}) => {
      for (const fn of listeners.get(type) ?? []) fn(event);
    };
    const controller = new AbortController();
    const removeSpy = vi.spyOn(controller.signal, "removeEventListener");

    const { environment } = stubEnvironment(() => tempestPayload());
    const stream = await openTempestLive(withDevice, {
      environment,
      signal: controller.signal,
      createWebSocket: () => fakeSocket,
    });
    const reader = stream.getReader();
    await reader.read(); /* init */
    emit("open");
    emit("message", {
      data: JSON.stringify({
        type: "obs_st",
        device_id: 98765,
        obs: [
          [1785966720, 1.5, 3.3, 5.2, 290, 3, 900.5, 21.4, 52, 0, 6.4, 710, 0.05, 1, 9, 2, 2.75, 1],
        ],
      }),
    });
    const frame = await reader.read();
    expect(frame.value?.type).toBe("reading");
    if (frame.value?.type === "reading") {
      expect(frame.value.reading.conditions).toMatchObject({
        dewPointC: 7.5,
        precipitationTodayMm: 1.2,
        pressureTrend: "steady",
        relativeHumidityPercent: 52,
        uvIndex: 6.4,
        solarRadiationWm2: 710,
        precipitationRateMmPerHour: 3,
        lastLightningStrikeDistanceKm: 9,
        lastLightningStrikeAt: new Date(1785966720 * 1_000).toISOString(),
      });
      expect(frame.value.reading.conditions?.seaLevelPressureHpa).toBeGreaterThan(1000);
    }

    await reader.cancel();
    expect(removeSpy).toHaveBeenCalledWith("abort", expect.any(Function));

    /* Connect timeout emits terminal unavailable timeout frame. */
    vi.useFakeTimers();
    try {
      const timeoutStream = await openTempestLive(withDevice, {
        environment: stubEnvironment(() => tempestPayload()).environment,
        connectTimeoutMs: 50,
        createWebSocket: () => ({ addEventListener() {}, send() {}, close() {} }),
      });
      const timeoutReader = timeoutStream.getReader();
      expect((await timeoutReader.read()).value?.type).toBe("init");
      await vi.advanceTimersByTimeAsync(60);
      expect((await timeoutReader.read()).value).toEqual({
        type: "unavailable",
        stationId: "base",
        reason: "timeout",
      });
      expect((await timeoutReader.read()).done).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});
