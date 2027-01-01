import { describe, expect, it } from "vitest";
import { parseStationClimatology, parseStationFeed, parseStationHistory } from "../src/index.js";
import {
  aggregateArchivePoints,
  createStationFeedHandler,
  loadStationClimatology,
  loadStationFeed,
  loadStationHistory,
  memoryStationArchive,
  parseArchiveJsonl,
  serializeArchiveJsonl,
  standardOffsetForTimeZone,
  type StationConfigInput,
  type StationSample,
} from "../src/server/index.js";
import { stubEnvironment, tempestPayload } from "./support.js";

function sample(iso: string, windAvgMps: number, dir: number | null = 270): StationSample {
  return {
    observedAt: iso,
    windAvgMps,
    windGustMps: windAvgMps + 2,
    windLullMps: Math.max(0, windAvgMps - 1),
    windDirectionDeg: dir,
    temperatureC: 18,
    seaLevelPressureHpa: 1014,
  };
}

describe("memoryStationArchive & JSONL persistence", () => {
  it("appends, deduplicates by observedAt, reads ranges, and caps capacity", async () => {
    const archive = memoryStationArchive({ maxSamplesPerStation: 3 });
    await archive.append("s1", [
      sample("2026-08-05T12:00:00.000Z", 4),
      sample("2026-08-05T12:05:00.000Z", 5),
      sample("2026-08-05T12:05:00.000Z", 6),
      sample("2026-08-05T12:10:00.000Z", 7),
      sample("2026-08-05T12:15:00.000Z", 8),
    ]);
    const all = await archive.readAll?.("s1");
    expect(all?.map((p) => [p.observedAt, p.windAvgMps])).toEqual([
      ["2026-08-05T12:05:00.000Z", 6],
      ["2026-08-05T12:10:00.000Z", 7],
      ["2026-08-05T12:15:00.000Z", 8],
    ]);

    const range = await archive.readRange(
      "s1",
      Date.parse("2026-08-05T12:05:00.000Z"),
      Date.parse("2026-08-05T12:15:00.000Z"),
    );
    expect(range).toHaveLength(2);
  });

  it("round-trips samples through JSONL and rejects malformed lines", () => {
    const input = [sample("2026-08-05T12:10:00.000Z", 7), sample("2026-08-05T12:00:00.000Z", 4)];
    const jsonl = serializeArchiveJsonl(input);
    const parsed = parseArchiveJsonl(`${jsonl}\n`);
    expect(parsed.map((p) => p.observedAt)).toEqual([
      "2026-08-05T12:00:00.000Z",
      "2026-08-05T12:10:00.000Z",
    ]);
    expect(parsed[0]?.windAvgMps).toBe(4);
    expect(() => parseArchiveJsonl('{"bad":true}\n')).toThrow();
    expect(() => parseArchiveJsonl("not json\n")).toThrow("line 1");
  });

  it("aggregates samples into coarser buckets with vector-averaged direction", () => {
    const points = [
      sample("2026-08-05T12:00:00.000Z", 4, 350),
      sample("2026-08-05T12:05:00.000Z", 6, 10),
    ];
    const aggregated = aggregateArchivePoints(points, 15);
    expect(aggregated).toHaveLength(1);
    expect(aggregated[0]?.windAvgMps).toBe(5);
    expect(aggregated[0]?.windGustMps).toBe(8);
    expect(aggregated[0]?.windLullMps).toBe(3);
    expect(aggregated[0]?.windDirectionDeg).toBeCloseTo(2, 0);
  });

  it("includes calms in vector mean divisor so windVectorAvgMps never exceeds windAvgMps, and preserves pressure min/max", () => {
    const points: StationSample[] = [
      { ...sample("2026-08-05T12:00:00.000Z", 0.2, null), seaLevelPressureHpa: 1012.4 },
      { ...sample("2026-08-05T12:05:00.000Z", 4.0, 90), seaLevelPressureHpa: 1016.8 },
    ];
    const aggregated = aggregateArchivePoints(points, 15);
    expect(aggregated).toHaveLength(1);
    expect(aggregated[0]?.windAvgMps).toBeCloseTo(2.1, 5);
    expect(aggregated[0]?.windVectorAvgMps).toBeCloseTo(2.0, 5);
    expect(aggregated[0]?.windVectorAvgMps).toBeLessThanOrEqual(aggregated[0]!.windAvgMps);
    expect(aggregated[0]?.seaLevelPressureHpa).toBeCloseTo(1014.6, 5);
    expect(aggregated[0]?.seaLevelPressureMinHpa).toBe(1012.4);
    expect(aggregated[0]?.seaLevelPressureMaxHpa).toBe(1016.8);

    /* Opposing equal winds cancel to zero vector -> windDirectionDeg is null. */
    const opposing = aggregateArchivePoints(
      [sample("2026-08-05T12:00:00.000Z", 4.0, 90), sample("2026-08-05T12:05:00.000Z", 4.0, 270)],
      15,
    );
    expect(opposing[0]?.windVectorAvgMps).toBeCloseTo(0, 5);
    expect(opposing[0]?.windDirectionDeg).toBeNull();
  });

  it("handles out-of-order appends in memoryStationArchive without breaking sorted range reads", async () => {
    const archive = memoryStationArchive();
    await archive.append("s1", [
      sample("2026-08-05T12:10:00.000Z", 7),
      sample("2026-08-05T12:00:00.000Z", 4),
      sample("2026-08-05T12:05:00.000Z", 5),
      sample("2026-08-05T12:05:00.000Z", 6),
    ]);
    const all = await archive.readAll?.("s1");
    expect(all?.map((p) => [p.observedAt, p.windAvgMps])).toEqual([
      ["2026-08-05T12:00:00.000Z", 4],
      ["2026-08-05T12:05:00.000Z", 6],
      ["2026-08-05T12:10:00.000Z", 7],
    ]);
  });

  it("merges large reversed backfill batches with exact overwrite and capacity trimming semantics", async () => {
    const archive = memoryStationArchive({ maxSamplesPerStation: 5 });
    const baseMs = Date.parse("2026-08-05T12:00:00.000Z");
    await archive.append("s1", [
      sample(new Date(baseMs + 2 * 60_000).toISOString(), 2),
      sample(new Date(baseMs + 4 * 60_000).toISOString(), 4),
      sample(new Date(baseMs + 6 * 60_000).toISOString(), 6),
    ]);
    /* Incoming batch has newer + older + duplicate overwrites of existing timestamps. */
    await archive.append("s1", [
      sample(new Date(baseMs + 8 * 60_000).toISOString(), 8),
      sample(new Date(baseMs + 4 * 60_000).toISOString(), 40),
      sample(new Date(baseMs + 4 * 60_000).toISOString(), 41),
      sample(new Date(baseMs + 1 * 60_000).toISOString(), 1),
      sample(new Date(baseMs + 3 * 60_000).toISOString(), 3),
      sample(new Date(baseMs + 5 * 60_000).toISOString(), 5),
    ]);
    const all = await archive.readAll?.("s1");
    expect(all?.map((p) => [p.observedAt, p.windAvgMps])).toEqual([
      [new Date(baseMs + 3 * 60_000).toISOString(), 3],
      [new Date(baseMs + 4 * 60_000).toISOString(), 41],
      [new Date(baseMs + 5 * 60_000).toISOString(), 5],
      [new Date(baseMs + 6 * 60_000).toISOString(), 6],
      [new Date(baseMs + 8 * 60_000).toISOString(), 8],
    ]);

    /* Large reversed batch stays strictly sorted ascending. */
    const big = memoryStationArchive();
    const reversed = Array.from({ length: 2_000 }, (_, i) =>
      sample(new Date(baseMs + (1_999 - i) * 60_000).toISOString(), (i % 10) + 1),
    );
    await big.append("s2", reversed);
    const bigAll = (await big.readAll?.("s2")) ?? [];
    expect(bigAll).toHaveLength(2_000);
    expect(bigAll[0]?.observedAt).toBe(new Date(baseMs).toISOString());
    expect(bigAll[1_999]?.observedAt).toBe(new Date(baseMs + 1_999 * 60_000).toISOString());
  });

  it("parseArchiveJsonl strips unknown keys, preserves optional metrics, handles CRLF, and rejects schema violations", () => {
    const rich = {
      ...sample("2026-08-05T12:00:00.000Z", 5, 180),
      windVectorAvgMps: 4.5,
      temperatureMinC: 16,
      temperatureMaxC: 20,
      seaLevelPressureMinHpa: 1012,
      seaLevelPressureMaxHpa: 1015,
      unknownExtraKey: "drop-me",
    };
    const parsed = parseArchiveJsonl(`${JSON.stringify(rich)}\r\n`);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).not.toHaveProperty("unknownExtraKey");
    expect(parsed[0]?.windVectorAvgMps).toBe(4.5);
    expect(parsed[0]?.seaLevelPressureMaxHpa).toBe(1015);

    /* Rejects every schema constraint just like historyPointSchema.parse. */
    expect(() => parseArchiveJsonl("[]\n")).toThrow();
    expect(() => parseArchiveJsonl("null\n")).toThrow();
    expect(() => parseArchiveJsonl(`${JSON.stringify(sample("not-a-date", 5))}\n`)).toThrow();
    expect(() =>
      parseArchiveJsonl(`${JSON.stringify(sample("2026-08-05T12:00:00.000Z", -1))}\n`),
    ).toThrow();
    expect(() =>
      parseArchiveJsonl(`${JSON.stringify(sample("2026-08-05T12:00:00.000Z", 5, 360))}\n`),
    ).toThrow();
    expect(() =>
      parseArchiveJsonl(
        `${JSON.stringify({ ...sample("2026-08-05T12:00:00.000Z", 5), seaLevelPressureHpa: 0 })}\n`,
      ),
    ).toThrow();
    expect(() => parseArchiveJsonl("\nnot json\n")).toThrow("line 2");
  });

  it("skips redundant archive.append calls on repeated polls with unchanged observations", async () => {
    const backing = memoryStationArchive();
    let appendCalls = 0;
    const spiedArchive = {
      append(stationId: string, samples: ReadonlyArray<StationSample>) {
        appendCalls += 1;
        return backing.append(stationId, samples);
      },
      readRange(stationId: string, fromMs: number, toMs: number) {
        return backing.readRange(stationId, fromMs, toMs);
      },
    };
    const stations: StationConfigInput[] = [
      {
        vendor: "tempest",
        id: "base",
        name: "Ridge Meadow",
        stationId: 12345,
        token: "tok",
        archive: spiedArchive,
      },
    ];
    const { environment } = stubEnvironment(
      () => tempestPayload({ timestamp: Math.floor(Date.parse("2026-08-05T22:00:00Z") / 1_000) }),
      "2026-08-05T22:13:00Z",
    );
    await loadStationFeed({ stations, environment });
    expect(appendCalls).toBe(1);
    await loadStationFeed({ stations, environment });
    expect(appendCalls).toBe(1);
  });

  it("computes non-DST standard offsets for IANA time zones", () => {
    expect(standardOffsetForTimeZone("America/Vancouver", 2026)).toBe(-480);
    expect(standardOffsetForTimeZone("Europe/Zurich", 2026)).toBe(60);
    expect(standardOffsetForTimeZone("Australia/Sydney", 2026)).toBe(600);
    expect(standardOffsetForTimeZone("UTC")).toBe(0);
    expect(standardOffsetForTimeZone(null)).toBe(0);
  });
});

describe("StationArchive integration in feed, /history, and /climatology", () => {
  it("populates rolling history, /history, and /climatology for a history-less Tempest station", async () => {
    const archive = memoryStationArchive();
    await archive.append("base", [
      sample("2026-08-05T20:00:00.000Z", 4.0, 270),
      sample("2026-08-05T21:00:00.000Z", 5.0, 280),
    ]);
    const stations: StationConfigInput[] = [
      {
        vendor: "tempest",
        id: "base",
        name: "Ridge Meadow",
        stationId: 12345,
        token: "tok",
        timeZone: "America/Vancouver",
        archive,
      },
    ];
    const { environment } = stubEnvironment(
      () => tempestPayload({ timestamp: Math.floor(Date.parse("2026-08-05T22:00:00Z") / 1_000) }),
      "2026-08-05T22:13:00Z",
    );

    const feed = await loadStationFeed({ stations, environment });
    expect(parseStationFeed(feed)).not.toBeNull();
    const base = feed.stations[0];
    expect(base?.capabilities.history).toBe(true);
    expect(base?.status === "ok" && base.history?.points).toHaveLength(3);

    const history = await loadStationHistory({
      stations,
      stationId: "base",
      fromMs: Date.parse("2026-08-05T19:00:00Z"),
      toMs: Date.parse("2026-08-05T23:00:00Z"),
      periodMinutes: 60,
      environment,
    });
    expect(parseStationHistory(history)).not.toBeNull();
    expect(history.history.points).toHaveLength(3);

    const climo = await loadStationClimatology({
      stations,
      stationId: "base",
      thresholds: { unit: "kmh", values: [12, 20, 28] },
      environment,
    });
    expect(parseStationClimatology(climo)).not.toBeNull();
    expect(climo.utcOffsetMinutes).toBe(-480);
    expect(climo.years.at(-1)?.sampleCount).toBe(3);

    const handler = createStationFeedHandler({
      stations,
      climatology: { thresholds: { unit: "kmh", values: [12, 20, 28] } },
      environment,
    });
    expect(
      (
        await handler(
          new Request(
            "http://host/api/history?station=base&from=2026-08-05T19:00:00Z&to=2026-08-05T23:00:00Z&period=60",
          ),
        )
      ).status,
    ).toBe(200);
    expect((await handler(new Request("http://host/api/climatology?station=base"))).status).toBe(
      200,
    );
  });
});
