import { describe, expect, it } from "vitest";
import {
  holfuyStationConfigSchema,
  loadHolfuyStation,
  loadStationFeed,
  memoryStationArchive,
  parseHolfuyLive,
  parseStationConfig,
} from "../src/server/index.js";
import { stubEnvironment, timeoutError } from "./support.js";

const config = holfuyStationConfigSchema.parse({
  vendor: "holfuy",
  id: "niesen",
  name: "Niesen Launch",
  stationId: 123,
  password: "secret-pw",
  elevationM: 2362,
});

function holfuyPayload(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    stationId: 123,
    stationName: "Niesen",
    dateTime: "2026-08-05 22:12:45",
    secondsBack: 15,
    wind: {
      speed: 18.0,
      gust: 25.2,
      min: 10.8,
      unit: "km/h",
      direction: 290,
    },
    temperature: 14.5,
    humidity: 58,
    pressure: 1015.2,
    battery: 3.92,
    ...overrides,
  });
}

describe("parseHolfuyLive", () => {
  it("converts km/h to m/s and maps gust, lull, direction, temperature, conditions, and battery", () => {
    const obs = parseHolfuyLive(holfuyPayload(), config, new Date("2026-08-05T22:13:00Z"));
    expect(obs).not.toBeNull();
    if (obs == null) return;
    expect(obs.reading.observedAt).toBe("2026-08-05T22:12:45.000Z");
    expect(obs.reading.windAvgMps).toBeCloseTo(5.0, 5);
    expect(obs.reading.windGustMps).toBeCloseTo(7.0, 5);
    expect(obs.reading.windLullMps).toBeCloseTo(3.0, 5);
    expect(obs.reading.windDirectionDeg).toBe(290);
    expect(obs.reading.temperatureC).toBe(14.5);
    expect(obs.reading.conditions?.relativeHumidityPercent).toBe(58);
    expect(obs.reading.conditions?.seaLevelPressureHpa).toBe(1015.2);
    expect(obs.telemetry).toEqual({ batteryVoltage: 3.92 });
  });

  it("drops wind direction below calm threshold and supports m/s responses", () => {
    const obs = parseHolfuyLive(
      holfuyPayload({ wind: { speed: 0.3, gust: 0.8, min: 0.0, unit: "m/s", direction: 120 } }),
      config,
    );
    expect(obs?.reading.windAvgMps).toBe(0.3);
    expect(obs?.reading.windDirectionDeg).toBeNull();
  });

  it("returns null when wind is missing and throws UpstreamError on API error envelopes", () => {
    expect(parseHolfuyLive(holfuyPayload({ wind: null }), config)).toBeNull();
    expect(() => parseHolfuyLive(JSON.stringify({ error: "Rate limit exceeded" }), config)).toThrow(
      "Rate limit exceeded",
    );
  });

  it("extracts multi-point history when response wraps measurements[]", () => {
    const wrapped = JSON.stringify({
      measurements: [
        {
          stationId: 123,
          dateTime: "2026-08-05 22:00:00",
          wind: { speed: 14.4, gust: 21.6, min: 7.2, unit: "km/h", direction: 280 },
          temperature: 14.0,
        },
        {
          stationId: 123,
          dateTime: "2026-08-05 22:12:45",
          wind: { speed: 18.0, gust: 25.2, min: 10.8, unit: "km/h", direction: 290 },
          temperature: 14.5,
        },
      ],
    });
    const obs = parseHolfuyLive(wrapped, config);
    expect(obs?.history?.points).toHaveLength(2);
    expect(obs?.reading.windAvgMps).toBeCloseTo(5.0, 5);
  });

  it("picks the newest measurement regardless of array order, infers periodMinutes, and preserves timestamp offsets", () => {
    const descending = JSON.stringify({
      measurements: [
        {
          stationId: 123,
          dateTime: "2026-08-05 22:10:00+02:00",
          wind: { speed: 21.6, gust: 28.8, min: 14.4, unit: "km/h", direction: 300 },
          temperature: 15.0,
        },
        {
          stationId: 123,
          dateTime: "2026-08-05 22:05:00+02:00",
          wind: { speed: 18.0, gust: 25.2, min: 10.8, unit: "km/h", direction: 290 },
          temperature: 14.5,
        },
        {
          stationId: 123,
          dateTime: "2026-08-05 22:00:00+02:00",
          wind: { speed: 14.4, gust: 21.6, min: 7.2, unit: "km/h", direction: 280 },
          temperature: 14.0,
        },
      ],
    });
    const obs = parseHolfuyLive(descending, config);
    expect(obs?.reading.observedAt).toBe("2026-08-05T20:10:00.000Z");
    expect(obs?.reading.windAvgMps).toBeCloseTo(6.0, 5);
    expect(obs?.history?.periodMinutes).toBe(5);
    expect(obs?.history?.points.map((p) => p.observedAt)).toEqual([
      "2026-08-05T20:00:00.000Z",
      "2026-08-05T20:05:00.000Z",
      "2026-08-05T20:10:00.000Z",
    ]);
  });
});

describe("loadHolfuyStation", () => {
  it("queries api.holfuy.com with expected parameters and integrates with StationArchive", async () => {
    const archive = memoryStationArchive();
    const { environment, requests } = stubEnvironment(() => holfuyPayload());
    const parsed = parseStationConfig({
      vendor: "holfuy",
      id: "niesen",
      name: "Niesen Launch",
      stationId: 123,
      password: "secret-pw",
      archive,
    });
    const feed = await loadStationFeed({ stations: [parsed], environment });
    const station = feed.stations[0];
    expect(station?.status).toBe("ok");
    if (station?.status !== "ok") return;
    expect(station.sourceLabel).toBe("Holfuy");
    expect(station.pageUrl).toBe("https://holfuy.com/en/weather/123");
    expect(station.capabilities.history).toBe(true);
    expect(station.capabilities.battery).toBe(true);
    expect(requests[0]?.origin).toBe("https://api.holfuy.com");
    expect(requests[0]?.searchParams.get("s")).toBe("123");
    expect(requests[0]?.searchParams.get("pw")).toBe("secret-pw");
    expect(requests[0]?.searchParams.get("m")).toBe("JSON");
    expect(requests[0]?.searchParams.get("su")).toBe("km/h");
    expect(await archive.readAll?.("niesen")).toHaveLength(1);
  });

  it("marks stale stations not_reporting and degrades network timeouts cleanly", async () => {
    const stale = await loadHolfuyStation(config, {
      environment: stubEnvironment(() => holfuyPayload({ secondsBack: 8 * 3600 })).environment,
      historyHours: 6,
    });
    expect(stale.status === "unavailable" && stale.reason).toBe("not_reporting");

    const timedOut = await loadHolfuyStation(config, {
      environment: stubEnvironment(() => timeoutError()).environment,
    });
    expect(timedOut.status === "unavailable" && timedOut.reason).toBe("timeout");
  });
});
