import { describe, expect, it } from "vitest";
import { seaLevelPressureHpa } from "../src/derive.js";
import {
  loadOpenWindMapHistory,
  loadOpenWindMapStation,
  openwindmapStationConfigSchema,
  parseOpenWindMapArchive,
  parseOpenWindMapLive,
} from "../src/server/index.js";
import { stubEnvironment } from "./support.js";

const config = openwindmapStationConfigSchema.parse({
  vendor: "openwindmap",
  id: "st-hilaire",
  name: "Saint-Hilaire",
  stationId: 123,
  elevationM: 1000,
  hasPressure: true,
});

function owmLivePayload(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    data: {
      id: 123,
      meta: { name: "Saint-Hilaire" },
      location: { latitude: 45.306, longitude: 5.887, success: true },
      measurements: {
        date: "2026-08-05T22:12:00.000Z",
        pressure: 905.2,
        wind_heading: 225,
        wind_speed_avg: 18.0,
        wind_speed_max: 25.2,
        wind_speed_min: 10.8,
      },
      status: { state: "on" },
      ...overrides,
    },
  });
}

function owmArchivePayload(): string {
  return JSON.stringify({
    legend: [
      "time",
      "latitude",
      "longitude",
      "wind_min",
      "wind_avg",
      "wind_max",
      "wind_heading",
      "pressure",
    ],
    data: [
      ["2026-08-05T21:48:00.000Z", 45.306, 5.887, 7.2, 14.4, 21.6, 220, 905.4],
      ["2026-08-05T22:00:00.000Z", 45.306, 5.887, 9.0, 16.2, 23.4, 224, 905.3],
      ["2026-08-05T22:12:00.000Z", 45.306, 5.887, 10.8, 18.0, 25.2, 225, 905.2],
    ],
  });
}

describe("parseOpenWindMapLive & parseOpenWindMapArchive", () => {
  it("converts km/h wind to m/s, enriches coordinates, and reduces station pressure", () => {
    const obs = parseOpenWindMapLive(owmLivePayload(), config);
    expect(obs).not.toBeNull();
    if (obs == null) return;
    expect(obs.latitude).toBe(45.306);
    expect(obs.longitude).toBe(5.887);
    expect(obs.reading.windAvgMps).toBeCloseTo(5.0, 5);
    expect(obs.reading.windGustMps).toBeCloseTo(7.0, 5);
    expect(obs.reading.windLullMps).toBeCloseTo(3.0, 5);
    expect(obs.reading.windDirectionDeg).toBe(225);
    expect(obs.reading.conditions?.seaLevelPressureHpa).toBeCloseTo(
      seaLevelPressureHpa(905.2, 1000, null),
      3,
    );
  });

  it("returns null when station state is off or measurements are absent", () => {
    expect(parseOpenWindMapLive(owmLivePayload({ status: { state: "off" } }), config)).toBeNull();
    expect(parseOpenWindMapLive(owmLivePayload({ measurements: {} }), config)).toBeNull();
  });

  it("parses archive legend columns dynamically and infers cadence", () => {
    const history = parseOpenWindMapArchive(owmArchivePayload(), config);
    expect(history.periodMinutes).toBe(12);
    expect(history.points).toHaveLength(3);
    expect(history.points[0]?.windAvgMps).toBeCloseTo(4.0, 5);
    expect(history.points[2]?.windGustMps).toBeCloseTo(7.0, 5);
  });
});

describe("loadOpenWindMapStation & loadOpenWindMapHistory", () => {
  it("fetches live-with-meta and archive in parallel in full mode", async () => {
    const { environment, requests } = stubEnvironment((url) =>
      url.pathname.includes("/archive/") ? owmArchivePayload() : owmLivePayload(),
    );
    const station = await loadOpenWindMapStation(config, { environment, historyHours: 6 });
    expect(station.status).toBe("ok");
    if (station.status !== "ok") return;
    expect(station.sourceLabel).toBe("OpenWindMap");
    expect(station.pageUrl).toBe("https://www.openwindmap.org/PP123");
    expect(station.latitude).toBe(45.306);
    expect(station.history?.points).toHaveLength(3);
    expect(requests.map((u) => u.pathname)).toEqual(["/v1/live-with-meta/123", "/v1/archive/123"]);
  });

  it("supports /history queries via loadOpenWindMapHistory with downsampling", async () => {
    const { environment } = stubEnvironment(() => owmArchivePayload());
    const history = await loadOpenWindMapHistory(
      config,
      {
        fromMs: Date.parse("2026-08-05T21:45:00Z"),
        toMs: Date.parse("2026-08-05T22:15:00Z"),
        periodMinutes: 30,
      },
      { environment },
    );
    expect(history.periodMinutes).toBe(30);
    expect(history.points).toHaveLength(2);
  });
});
