import { describe, expect, it } from "vitest";
import { speedToMps } from "../src/derive.js";
import {
  loadMetarHistory,
  loadMetarStation,
  metarStationConfigSchema,
  parseMetarObservations,
} from "../src/server/index.js";
import { stubEnvironment } from "./support.js";

const config = metarStationConfigSchema.parse({
  vendor: "metar",
  id: "cycg",
  name: "Castlegar Airport",
  icao: "cycg",
});

function metarPayload(): string {
  return JSON.stringify([
    {
      icaoId: "CYCG",
      obsTime: Math.floor(Date.parse("2026-08-05T22:00:00Z") / 1_000),
      temp: 22.0,
      dewp: 8.0,
      wdir: 290,
      wspd: 12,
      wgst: 18,
      altim: 1015.2,
      slp: 1014.8,
      lat: 49.296,
      lon: -117.632,
      elev: 495,
    },
    {
      icaoId: "CYCG",
      obsTime: Math.floor(Date.parse("2026-08-05T21:00:00Z") / 1_000),
      temp: 21.0,
      dewp: 7.5,
      wdir: "VRB",
      wspd: 4,
      wgst: null,
      altim: 1015.6,
      lat: 49.296,
      lon: -117.632,
      elev: 495,
    },
    {
      icaoId: "CYCG",
      obsTime: Math.floor(Date.parse("2026-08-05T20:00:00Z") / 1_000),
      temp: 19.5,
      dewp: 7.0,
      wdir: 0,
      wspd: 0,
      wgst: null,
      altim: 1016.0,
      lat: 49.296,
      lon: -117.632,
      elev: 495,
    },
  ]);
}

describe("parseMetarObservations", () => {
  it("normalizes ICAO uppercase, converts knots to m/s, handles VRB and calm, and sorts ascending", () => {
    expect(config.icao).toBe("CYCG");
    const observations = parseMetarObservations(metarPayload(), "CYCG");
    expect(observations).toHaveLength(3);

    /* Oldest first: calm */
    expect(observations[0]?.reading.observedAt).toBe("2026-08-05T20:00:00.000Z");
    expect(observations[0]?.reading.windAvgMps).toBe(0);
    expect(observations[0]?.reading.windDirectionDeg).toBeNull();

    /* Variable wind ("VRB") carries speed with null direction. */
    expect(observations[1]?.reading.windAvgMps).toBeCloseTo(speedToMps(4, "kt"), 5);
    expect(observations[1]?.reading.windDirectionDeg).toBeNull();
    expect(observations[1]?.reading.conditions?.seaLevelPressureHpa).toBe(1015.6);

    /* Latest: gusting from 290, prefers slp over altim. */
    expect(observations[2]?.reading.windAvgMps).toBeCloseTo(speedToMps(12, "kt"), 5);
    expect(observations[2]?.reading.windGustMps).toBeCloseTo(speedToMps(18, "kt"), 5);
    expect(observations[2]?.reading.windLullMps).toBeNull();
    expect(observations[2]?.reading.windDirectionDeg).toBe(290);
    expect(observations[2]?.reading.temperatureC).toBe(22);
    expect(observations[2]?.reading.conditions?.dewPointC).toBe(8);
    expect(observations[2]?.reading.conditions?.seaLevelPressureHpa).toBe(1014.8);
  });

  it("handles empty 204 bodies cleanly", () => {
    expect(parseMetarObservations("", "CYCG")).toEqual([]);
    expect(parseMetarObservations("[]", "CYCG")).toEqual([]);
  });

  it("parses space-separated reportTime with existing Z or offset without double-appending Z", () => {
    const payload = JSON.stringify([
      { icaoId: "CYCG", reportTime: "2026-08-05 22:00:00Z", wspd: 10, wdir: 270 },
      { icaoId: "CYCG", reportTime: "2026-08-05 16:00:00-07:00", wspd: 12, wdir: 280 },
    ]);
    const obs = parseMetarObservations(payload, "CYCG");
    expect(obs.map((entry) => entry.reading.observedAt)).toEqual([
      "2026-08-05T22:00:00.000Z",
      "2026-08-05T23:00:00.000Z",
    ]);
  });
});

describe("loadMetarStation & loadMetarHistory", () => {
  it("loads latest reading + multi-hour history and enriches metadata from AWC JSON", async () => {
    const { environment, requests } = stubEnvironment(() => metarPayload());
    const station = await loadMetarStation(config, { environment, historyHours: 6 });

    expect(station.status).toBe("ok");
    if (station.status !== "ok") return;
    expect(station.sourceLabel).toBe("METAR");
    expect(station.pageUrl).toBe("https://aviationweather.gov/data/metar/?ids=CYCG");
    expect(station.latitude).toBe(49.296);
    expect(station.longitude).toBe(-117.632);
    expect(station.elevationM).toBe(495);
    expect(station.history?.periodMinutes).toBe(60);
    expect(station.history?.points).toHaveLength(3);
    expect(requests[0]?.pathname).toBe("/api/data/metar");
    expect(requests[0]?.searchParams.get("ids")).toBe("CYCG");
    expect(requests[0]?.searchParams.get("format")).toBe("json");
  });

  it("treats HTTP 204 No Content as not_reporting", async () => {
    const { environment } = stubEnvironment(() => new Response(null, { status: 204 }));
    const station = await loadMetarStation(config, { environment });
    expect(station.status === "unavailable" && station.reason).toBe("not_reporting");
  });

  it("queries historical windows via loadMetarHistory", async () => {
    const { environment, requests } = stubEnvironment(() => metarPayload());
    const history = await loadMetarHistory(
      config,
      {
        fromMs: Date.parse("2026-08-05T20:30:00Z"),
        toMs: Date.parse("2026-08-05T22:30:00Z"),
        periodMinutes: 60,
      },
      { environment },
    );
    expect(history.points).toHaveLength(2);
    expect(requests[0]?.searchParams.get("date")).toBe("2026-08-06T00:00:00.000Z");
  });
});
