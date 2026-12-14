import { describe, expect, it } from "vitest";
import {
  ecowittStationConfigSchema,
  loadEcowittHistory,
  loadEcowittStation,
  parseEcowittHistory,
  parseEcowittPush,
  parseEcowittRealTime,
} from "../src/server/index.js";
import { seaLevelPressureHpa } from "../src/derive.js";
import { ecowittPayload, stubEnvironment, timeoutError } from "./support.js";

const config = ecowittStationConfigSchema.parse({
  vendor: "ecowitt",
  id: "yard",
  name: "Home Yard",
  applicationKey: "app-key",
  apiKey: "api-key",
  mac: "34:94:54:aa:bb:cc",
  elevationM: 1000,
});

function requireObservation(payload: string, cfg = config) {
  const observation = parseEcowittRealTime(payload, cfg);
  if (observation == null) throw new Error("expected an Ecowitt observation");
  return observation;
}

describe("parseEcowittRealTime", () => {
  it("keeps the requested m/s on the wire and stamps the wind field's own time", () => {
    const { reading } = requireObservation(ecowittPayload());
    expect(reading.windAvgMps).toBe(2.5);
    expect(reading.windGustMps).toBe(4.2);
    expect(reading.windDirectionDeg).toBe(273);
    expect(reading.observedAt).toBe(new Date(1754431980 * 1000).toISOString());
    expect(reading.temperatureC).toBe(21.5);
  });

  it("never reports a lull or a wind chill — the hardware carries neither", () => {
    const { reading } = requireObservation(ecowittPayload());
    expect(reading.windLullMps).toBeNull();
    expect(reading.windChillC).toBeNull();
  });

  it("fills the conditions the sensors carry and reduces pressure itself", () => {
    const { reading } = requireObservation(ecowittPayload());
    expect(reading.conditions).toEqual({
      dewPointC: 7.5,
      lastLightningStrikeAt: null,
      lastLightningStrikeDistanceKm: null,
      lightningStrikeCountLastHour: null,
      precipitationMinutesToday: null,
      precipitationRateMmPerHour: 1.2,
      precipitationTodayMm: 3.4,
      pressureTrend: null,
      relativeHumidityPercent: 40,
      seaLevelPressureHpa: seaLevelPressureHpa(903.1, 1000, 21.5),
      solarRadiationWm2: 645,
      uvIndex: 5.8,
    });
  });

  it("reads battery volts across WS90 haptic, WS80, WS68, and WS69 voltage sensors", () => {
    expect(requireObservation(ecowittPayload()).telemetry).toEqual({ batteryVoltage: 2.78 });

    const ws80 = requireObservation(
      ecowittPayload({
        battery: { ws80_sensor: { time: "1754431980", unit: "V", value: "3.12" } },
      }),
    );
    expect(ws80.telemetry).toEqual({ batteryVoltage: 3.12 });

    const ws68 = requireObservation(
      ecowittPayload({
        battery: { ws68_sensor: { time: "1754431980", unit: "V", value: "1.56" } },
      }),
    );
    expect(ws68.telemetry).toEqual({ batteryVoltage: 1.56 });

    /* WS69 binary 0/1 health flags are never misreported as volts. */
    const ws69Binary = requireObservation(
      ecowittPayload({
        battery: { sensor_array: { time: "1754431980", unit: "", value: "0" } },
      }),
    );
    expect(ws69Binary.telemetry).toEqual({ batteryVoltage: null });

    const ws69Volts = requireObservation(
      ecowittPayload({
        battery: { ws69_sensor: { time: "1754431980", unit: "V", value: "2.95" } },
      }),
    );
    expect(ws69Volts.telemetry).toEqual({ batteryVoltage: 2.95 });
  });

  it("keeps absent groups null rather than zero", () => {
    const { reading, telemetry } = requireObservation(
      ecowittPayload({
        outdoor: {},
        pressure: {},
        rainfall_piezo: {},
        solar_and_uvi: {},
        battery: {},
      }),
    );
    expect(reading.temperatureC).toBeNull();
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
    expect(telemetry).toBeNull();
  });

  it("prefers the piezo rain group and falls back to a tipping bucket", () => {
    const bucket = {
      rain_rate: { time: "1754431980", unit: "mm/hr", value: "9.9" },
      daily: { time: "1754431980", unit: "mm", value: "8.8" },
    };
    const both = requireObservation(ecowittPayload({ rainfall: bucket }));
    expect(both.reading.conditions?.precipitationRateMmPerHour).toBe(1.2);

    const bucketOnly = requireObservation(ecowittPayload({ rainfall: bucket, rainfall_piezo: {} }));
    expect(bucketOnly.reading.conditions?.precipitationRateMmPerHour).toBe(9.9);
    expect(bucketOnly.reading.conditions?.precipitationTodayMm).toBe(8.8);
  });

  it("gives calm no direction, below the WMO threshold and not only at zero", () => {
    const drifting = requireObservation(
      ecowittPayload({
        wind: {
          wind_speed: { time: "1754431980", unit: "m/s", value: "0.4" },
          wind_gust: { time: "1754431980", unit: "m/s", value: "0.9" },
          wind_direction: { time: "1754431980", unit: "º", value: "273" },
        },
      }),
    );
    expect(drifting.reading.windAvgMps).toBe(0.4);
    expect(drifting.reading.windDirectionDeg).toBeNull();
  });

  it("rejects implausible wind, a direction off the compass, and non-numeric values", () => {
    const wind = (value: Record<string, string>) => ({
      wind: {
        wind_speed: { time: "1754431980", unit: "m/s", value: "2.5", ...value },
        wind_gust: { time: "1754431980", unit: "m/s", value: "4.2" },
        wind_direction: { time: "1754431980", unit: "º", value: value.direction ?? "273" },
      },
    });
    expect(() => parseEcowittRealTime(ecowittPayload(wind({ value: "150" })), config)).toThrow(
      "invalid wind speed",
    );
    expect(() => parseEcowittRealTime(ecowittPayload(wind({ direction: "361" })), config)).toThrow(
      "invalid wind direction",
    );
    expect(() => parseEcowittRealTime(ecowittPayload(wind({ value: "brisk" })), config)).toThrow(
      "non-numeric wind_speed.value",
    );
  });

  it("returns null on a fresh-but-windless payload so loadEcowittStation marks not_reporting", () => {
    expect(parseEcowittRealTime(ecowittPayload({ wind: {} }), config)).toBeNull();
  });

  it("maps the cloud's busy and over-limit codes to rate limiting", () => {
    for (const code of [-1, 45001]) {
      try {
        parseEcowittRealTime(ecowittPayload({}, { code, msg: "busy", data: [] }), config);
        throw new Error("expected a throw");
      } catch (error) {
        expect(error).toMatchObject({ name: "UpstreamError", reason: "rate_limited" });
      }
    }
  });

  it("surfaces a refusal with Ecowitt's own code and message", () => {
    try {
      parseEcowittRealTime(
        ecowittPayload({}, { code: 40012, msg: "Illegal Mac/Imei", data: [] }),
        config,
      );
      throw new Error("expected a throw");
    } catch (error) {
      expect(error).toMatchObject({ name: "UpstreamError", reason: "upstream_error" });
      expect((error as Error).message).toContain("Illegal Mac/Imei");
      expect((error as Error).message).toContain("40012");
    }
  });
});

describe("parseEcowittPush", () => {
  it("normalizes GW1100/GW2000 custom-server HTTP POST parameters to SI", () => {
    const form =
      "dateutc=2026-08-05+22%3A13%3A00&windspeedmph=11.1847&windgustmph=17.8955&winddir=285&" +
      "tempf=68&humidity=48&baromabsin=26.67&rrain_piezo=0.1&drain_piezo=0.25&" +
      "solarradiation=520&uv=5&wh90batt=2.84";
    const pushed = parseEcowittPush(form, { elevationM: 1000 });

    expect(pushed.reading.observedAt).toBe("2026-08-05T22:13:00.000Z");
    expect(pushed.reading.windAvgMps).toBeCloseTo(5.0, 3);
    expect(pushed.reading.windGustMps).toBeCloseTo(8.0, 3);
    expect(pushed.reading.windLullMps).toBeNull();
    expect(pushed.reading.windDirectionDeg).toBe(285);
    expect(pushed.reading.temperatureC).toBeCloseTo(20.0, 5);
    expect(pushed.reading.conditions?.relativeHumidityPercent).toBe(48);
    expect(pushed.reading.conditions?.seaLevelPressureHpa).toBeCloseTo(
      seaLevelPressureHpa(26.67 * 33.8638866667, 1000, 20),
      2,
    );
    expect(pushed.reading.conditions?.precipitationRateMmPerHour).toBeCloseTo(2.54, 4);
    expect(pushed.reading.conditions?.precipitationTodayMm).toBeCloseTo(6.35, 4);
    expect(pushed.telemetry).toEqual({ batteryVoltage: 2.84 });
    expect(pushed.sample.observedAt).toBe("2026-08-05T22:13:00.000Z");
    expect(pushed.sample.windAvgMps).toBeCloseTo(5.0, 3);
  });

  it("handles calm push readings and absent elevation cleanly", () => {
    const pushed = parseEcowittPush({
      dateutc: "2026-08-05 22:13:00",
      windspeedmph: "0.5",
      winddir: "180",
      baromabsin: "29.92",
    });
    expect(pushed.reading.windDirectionDeg).toBeNull();
    expect(pushed.reading.conditions?.seaLevelPressureHpa).toBeNull();
    expect(pushed.telemetry).toBeNull();
  });

  it("does not double-append Z when dateutc already carries Z or an explicit offset", () => {
    const withZ = parseEcowittPush({
      dateutc: "2026-08-05 22:13:00Z",
      windspeedmph: "5",
      winddir: "270",
    });
    expect(withZ.reading.observedAt).toBe("2026-08-05T22:13:00.000Z");

    const withOffset = parseEcowittPush({
      dateutc: "2026-08-05 15:13:00-07:00",
      windspeedmph: "5",
      winddir: "270",
    });
    expect(withOffset.reading.observedAt).toBe("2026-08-05T22:13:00.000Z");
  });
});

describe("parseEcowittHistory & loadEcowittHistory", () => {
  const historyPayload = () =>
    JSON.stringify({
      code: 0,
      msg: "success",
      data: {
        wind: {
          wind_speed: {
            unit: "m/s",
            list: {
              "1785963600": "3.2",
              "1785963900": "4.5",
              "1785964200": "0.3",
            },
          },
          wind_gust: {
            unit: "m/s",
            list: {
              "1785963600": "5.1",
              "1785963900": "6.8",
              "1785964200": "0.8",
            },
          },
          wind_direction: {
            unit: "º",
            list: {
              "1785963600": "270",
              "1785963900": "280",
              "1785964200": "290",
            },
          },
        },
        outdoor: {
          temperature: {
            unit: "℃",
            list: { "1785963600": "19.5", "1785963900": "20.0", "1785964200": "20.2" },
          },
        },
        pressure: {
          absolute: {
            unit: "hPa",
            list: { "1785963600": "903.0", "1785963900": "903.2", "1785964200": "903.1" },
          },
        },
      },
    });

  it("parses /api/v3/device/history maps into sorted HistoryPoints", () => {
    const history = parseEcowittHistory(historyPayload(), config, 5);
    expect(history.periodMinutes).toBe(5);
    expect(history.points).toHaveLength(3);
    expect(history.points[0]?.windAvgMps).toBe(3.2);
    expect(history.points[0]?.windGustMps).toBe(5.1);
    expect(history.points[0]?.windDirectionDeg).toBe(270);
    expect(history.points[2]?.windDirectionDeg).toBeNull();
  });

  it("queries /api/v3/device/history with SI unit parameters and slices the requested range", async () => {
    const { environment, requests } = stubEnvironment(() => historyPayload());
    const fromMs = 1785963600 * 1_000;
    const toMs = 1785964200 * 1_000;
    const history = await loadEcowittHistory(
      config,
      { fromMs, toMs, periodMinutes: 5 },
      { environment },
    );
    expect(history.points).toHaveLength(2);
    expect(requests[0]?.pathname).toBe("/api/v3/device/history");
    expect(requests[0]?.searchParams.get("cycle_type")).toBe("5min");
    expect(requests[0]?.searchParams.get("wind_speed_unitid")).toBe("6");
  });

  it("selects the coarsest native cycle <= requested period and aggregates intermediate periods", async () => {
    const fromMs = 1785963600 * 1_000;
    const toMs = 1785964800 * 1_000;

    for (const [periodMinutes, expectedCycle] of [
      [5, "5min"],
      [10, "5min"],
      [15, "5min"],
      [30, "30min"],
      [60, "30min"],
      [180, "30min"],
      [240, "4hour"],
      [360, "4hour"],
      [1440, "1day"],
    ] as const) {
      const { environment, requests } = stubEnvironment(() => historyPayload());
      const history = await loadEcowittHistory(
        config,
        { fromMs, toMs, periodMinutes },
        { environment },
      );
      expect(requests[0]?.searchParams.get("cycle_type")).toBe(expectedCycle);
      expect(history.periodMinutes).toBe(periodMinutes);
    }

    /* 15 min aggregates the three 5 min points into one bucket. */
    const { environment } = stubEnvironment(() => historyPayload());
    const aggregated = await loadEcowittHistory(
      config,
      { fromMs, toMs, periodMinutes: 15 },
      { environment },
    );
    expect(aggregated.periodMinutes).toBe(15);
    expect(aggregated.points).toHaveLength(1);
    expect(aggregated.points[0]?.windAvgMps).toBeCloseTo((3.2 + 4.5 + 0.3) / 3, 5);
  });
});

describe("loadEcowittStation", () => {
  it("serves the official endpoint with credentials, the MAC, and pinned SI units", async () => {
    const { environment, requests } = stubEnvironment(() => ecowittPayload());
    const station = await loadEcowittStation(config, { environment });

    expect(station.status).toBe("ok");
    if (station.status !== "ok") return;
    expect(station.history).toBeNull();
    expect(station.capabilities).toEqual({
      gustLull: true,
      temperature: true,
      conditions: true,
      history: true,
      battery: true,
    });
    expect(station.telemetry).toEqual({ batteryVoltage: 2.78 });
    expect(station.samplingWindowSeconds).toBeNull();
    expect(station.recommendedPollSeconds).toBe(60);
    expect(station.pageUrl).toBeNull();

    const url = requests[0];
    expect(url?.origin).toBe("https://api.ecowitt.net");
    expect(url?.pathname).toBe("/api/v3/device/real_time");
    expect(url?.searchParams.get("application_key")).toBe("app-key");
    expect(url?.searchParams.get("api_key")).toBe("api-key");
    expect(url?.searchParams.get("mac")).toBe("34:94:54:AA:BB:CC");
    expect(url?.searchParams.get("call_back")).toBe(
      "outdoor,wind,pressure,rainfall,rainfall_piezo,solar_and_uvi,battery",
    );
    expect(url?.searchParams.get("temp_unitid")).toBe("1");
    expect(url?.searchParams.get("pressure_unitid")).toBe("3");
    expect(url?.searchParams.get("wind_speed_unitid")).toBe("6");
    expect(url?.searchParams.get("rainfall_unitid")).toBe("12");
    expect(url?.searchParams.get("solar_irradiance_unitid")).toBe("16");
  });

  it("reports not_reporting when Ecowitt returns code 0 with no wind section", async () => {
    const { environment } = stubEnvironment(() => ecowittPayload({ wind: {} }));
    const station = await loadEcowittStation(config, { environment });
    expect(station.status).toBe("unavailable");
    if (station.status !== "unavailable") return;
    expect(station.reason).toBe("not_reporting");
  });

  it("keeps telemetry and the battery capability off when configured battery-less", async () => {
    const { environment } = stubEnvironment(() => ecowittPayload());
    const batteryless = ecowittStationConfigSchema.parse({
      vendor: "ecowitt",
      id: "yard",
      name: "Home Yard",
      applicationKey: "app-key",
      apiKey: "api-key",
      mac: "34:94:54:AA:BB:CC",
      elevationM: 1000,
      hasBattery: false,
    });
    const station = await loadEcowittStation(batteryless, { environment });
    if (station.status !== "ok") throw new Error("expected ok");
    expect(station.capabilities.battery).toBe(false);
    expect(station.telemetry).toBeNull();
  });

  it("degrades with a reason on failure", async () => {
    const upstream = await loadEcowittStation(config, {
      environment: stubEnvironment(() => new Response("nope", { status: 500 })).environment,
    });
    if (upstream.status !== "unavailable") throw new Error("expected unavailable");
    expect(upstream.reason).toBe("upstream_error");

    const timeout = await loadEcowittStation(config, {
      environment: stubEnvironment(() => timeoutError()).environment,
    });
    if (timeout.status !== "unavailable") throw new Error("expected unavailable");
    expect(timeout.reason).toBe("timeout");

    const busy = await loadEcowittStation(config, {
      environment: stubEnvironment(() => ecowittPayload({}, { code: 45001, msg: "Over the limit" }))
        .environment,
    });
    if (busy.status !== "unavailable") throw new Error("expected unavailable");
    expect(busy.reason).toBe("rate_limited");

    const broken = await loadEcowittStation(config, {
      environment: stubEnvironment(() => "not json").environment,
    });
    if (broken.status !== "unavailable") throw new Error("expected unavailable");
    expect(broken.reason).toBe("contract_break");
  });
});
