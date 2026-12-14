import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  byteRange,
  coalesceRecords,
  fetchIndex,
  fetchRecord,
  fetchRecordBatch,
  findRecord,
  MissingRecordError,
  pairSpan,
  parseIdx,
} from "../src/index.js";
import type { IdxFetch, IdxRecord } from "../src/index.js";

function fixture(name: string): string {
  return readFileSync(fileURLToPath(new URL(`./fixtures-idx/${name}`, import.meta.url)), "utf8");
}

const hrrrRecords = () => parseIdx(fixture("hrrr.t12z.wrfprsf24.excerpt.idx"));
const gfsRecords = () => parseIdx(fixture("gfs.t12z.pgrb2.0p25.f024.excerpt.idx"));
const nestRecords = () => parseIdx(fixture("nam.t12z.conusnest.hiresf24.tm00.excerpt.idx"));
const rrfsRecords = () => parseIdx(fixture("rrfs.t06z.2dfld.3km.f012.conus.excerpt.idx"));

describe("parseIdx", () => {
  it("parses idx lines into offsets and lengths", () => {
    const records = hrrrRecords();
    expect(records[0]!.variable).toBe("VVEL");
    expect(records[0]!.level).toBe("600 mb");
    expect(records[0]!.forecast).toBe("24 hour fcst");
    expect(records[0]!.offset).toBe(150408432);
    expect(records[0]!.length).toBe(records[1]!.offset - records[0]!.offset);
    expect(records[0]!.length).toBe(13631698);
  });

  it("reads the last record to end of file", () => {
    const records = hrrrRecords();
    expect(records[records.length - 1]!.length).toBeUndefined();
    expect(byteRange(records[records.length - 1]!)).toBe(
      `bytes=${records[records.length - 1]!.offset}-`,
    );
  });

  it("skips malformed HTML/error lines instead of emitting NaN offsets", () => {
    const html = [
      "<html><body>Error:502:Bad:Gateway:at:12:34:56</body></html>",
      "1:notanumber:d=2026081200:TMP:850 mb:6 hour fcst:",
      "1:0:d=2026081200:TMP:850 mb:6 hour fcst:",
      "2:128:d=2026081200:UGRD:850 mb:6 hour fcst:",
    ].join("\n");
    const records = parseIdx(html);
    expect(records).toHaveLength(2);
    expect(records[0]!.offset).toBe(0);
    expect(records[0]!.length).toBe(128);
    expect(records[1]!.offset).toBe(128);
    expect(records[1]!.length).toBeUndefined();
    expect(parseIdx("<html><p>a:b:c:d:e:f</p></html>")).toEqual([]);
  });

  it("rejects non-monotonic decreasing byte offsets", () => {
    const bad = [
      "1:200:d=2026081200:TMP:850 mb:6 hour fcst:",
      "2:100:d=2026081200:UGRD:850 mb:6 hour fcst:",
    ].join("\n");
    expect(() => parseIdx(bad)).toThrow(/non-monotonic/);
  });
});

describe("byteRange", () => {
  it("is inclusive", () => {
    expect(byteRange(hrrrRecords()[0]!)).toBe("bytes=150408432-164040129");
  });
});

describe("findRecord", () => {
  it("finds a record by variable, level, and forecast", () => {
    expect(findRecord(hrrrRecords(), "TMP", "850 mb", "24 hour fcst").offset).toBe(216778075);
  });

  it("separates instantaneous from averaged cloud cover by the forecast field", () => {
    const records = gfsRecords();
    const instantaneous = findRecord(records, "TCDC", "entire atmosphere", "24 hour fcst");
    const averaged = findRecord(records, "TCDC", "entire atmosphere", "18-24 hour ave fcst");
    expect(instantaneous.offset).not.toBe(averaged.offset);
  });

  it("separates windowed from run-total accumulations by the forecast field", () => {
    const records = gfsRecords();
    const windowed = findRecord(records, "APCP", "surface", "18-24 hour acc fcst");
    const runTotal = findRecord(records, "APCP", "surface", "0-1 day acc fcst");
    expect(windowed.offset).not.toBe(runTotal.offset);
  });

  it("raises MissingRecordError for an absent record", () => {
    expect(() => findRecord(gfsRecords(), "DPT", "850 mb", "24 hour fcst")).toThrow(
      MissingRecordError,
    );
    expect(() => findRecord(gfsRecords(), "DPT", "850 mb", "24 hour fcst")).toThrow(/DPT:850 mb/);
  });
});

describe("qualified records (RRFS-SD's speciated aerosols)", () => {
  const SMOKE = "aerosol=Particulate organic matter dry:aerosol_size <2.5e-06";
  const DUST = "aerosol=Dust dry:aerosol_size <2.5e-06";

  it("parses the tokens past the forecast field into qualifier", () => {
    const records = rrfsRecords();
    const smoke = records.find((record) => record.qualifier === SMOKE);
    expect(smoke).toBeDefined();
    expect(smoke!.variable).toBe("MASSDEN");
    // Ordinary records carry an empty qualifier, not an absent one.
    const ordinary = findRecord(records, "TMP", "2 m above ground", "12 hour fcst");
    expect(ordinary.qualifier).toBe("");
  });

  it("selects a species by qualifier where variable, level, and forecast collide", () => {
    const records = rrfsRecords();
    const smoke = findRecord(records, "MASSDEN", "8 m above ground", "12 hour fcst", SMOKE);
    const dust = findRecord(records, "MASSDEN", "8 m above ground", "12 hour fcst", DUST);
    expect(smoke.offset).not.toBe(dust.offset);
  });

  it("an empty qualifier demands an unqualified record", () => {
    const records = rrfsRecords();
    // AOTK is published unqualified — the empty qualifier finds it.
    findRecord(
      records,
      "AOTK",
      "entire atmosphere (considered as a single layer)",
      "12 hour fcst",
      "",
    );
    // Every MASSDEN record is speciated, so demanding an unqualified one fails.
    expect(() => findRecord(records, "MASSDEN", "8 m above ground", "12 hour fcst", "")).toThrow(
      MissingRecordError,
    );
  });

  it("omitting the qualifier keeps the first-match behaviour", () => {
    const records = rrfsRecords();
    const first = findRecord(records, "MASSDEN", "8 m above ground", "12 hour fcst");
    const bySpecies = findRecord(records, "MASSDEN", "8 m above ground", "12 hour fcst", SMOKE);
    expect(first.offset).toBe(bySpecies.offset); // smoke happens to be listed first
  });
});

describe("pairSpan (NCEP N.1/N.2 paired submessages)", () => {
  it("gives the shared-offset pair a zero-length first and a spanning second", () => {
    const records = nestRecords();
    const u = findRecord(records, "UGRD", "850 mb", "24 hour fcst");
    const v = findRecord(records, "VGRD", "850 mb", "24 hour fcst");
    const absv = findRecord(records, "ABSV", "850 mb", "24 hour fcst");
    expect(u.offset).toBe(v.offset);
    expect(u.length).toBe(0);
    expect(v.length).toBe(absv.offset - v.offset);

    const span = pairSpan(u, v);
    expect(span.offset).toBe(u.offset);
    expect(span.length).toBe(absv.offset - u.offset);
  });

  it("handles an end-of-file pair", () => {
    const u: IdxRecord = {
      variable: "UGRD",
      level: "10 m above ground",
      forecast: "24 hour fcst",
      offset: 100,
      length: 0,
    };
    const v: IdxRecord = {
      variable: "VGRD",
      level: "10 m above ground",
      forecast: "24 hour fcst",
      offset: 100,
      length: undefined,
    };
    expect(pairSpan(u, v)).toBe(v);
    expect(pairSpan(v, u)).toBe(v);
  });
});

function stubFetch(
  status: number,
  body: Uint8Array | string,
): IdxFetch & { calls: Array<{ url: string; range?: string }> } {
  const calls: Array<{ url: string; range?: string }> = [];
  const fetchImpl = async (url: string, init?: { headers?: Record<string, string> }) => {
    calls.push({ url, range: init?.headers?.Range });
    return {
      status,
      text: async () => (typeof body === "string" ? body : new TextDecoder().decode(body)),
      arrayBuffer: async () => {
        const bytes = typeof body === "string" ? new TextEncoder().encode(body) : body;
        return bytes.buffer.slice(
          bytes.byteOffset,
          bytes.byteOffset + bytes.byteLength,
        ) as ArrayBuffer;
      },
    };
  };
  return Object.assign(fetchImpl, { calls });
}

describe("fetchRecord", () => {
  const record: IdxRecord = {
    variable: "TMP",
    level: "850 mb",
    forecast: "6 hour fcst",
    offset: 10,
    length: 4,
  };

  it("sends the record's inclusive Range and accepts 206", async () => {
    const stub = stubFetch(206, new Uint8Array([1, 2, 3, 4]));
    const bytes = await fetchRecord(stub, "https://example.test/file.grib2", record);
    expect([...bytes]).toEqual([1, 2, 3, 4]);
    expect(stub.calls[0]!.range).toBe("bytes=10-13");
  });

  it("a 200 answering a Range request fails rather than masquerading as a ranged read", async () => {
    const stub = stubFetch(200, new Uint8Array([1, 2, 3, 4]));
    await expect(fetchRecord(stub, "https://example.test/file.grib2", record)).rejects.toThrow(
      /answered 200 to a Range request/,
    );
  });

  it("sends an open range for an end-of-file record", async () => {
    const stub = stubFetch(206, new Uint8Array([9]));
    await fetchRecord(stub, "https://example.test/f", { ...record, length: undefined });
    expect(stub.calls[0]!.range).toBe("bytes=10-");
  });
});

describe("fetchIndex", () => {
  it("parses a 200 body", async () => {
    const stub = stubFetch(
      200,
      "1:0:d=2026081200:TMP:850 mb:6 hour fcst:\n2:100:d=2026081200:UGRD:850 mb:6 hour fcst:\n",
    );
    const records = await fetchIndex(stub, "https://example.test/file.grib2.idx");
    expect(records).toHaveLength(2);
    expect(records[0]!.length).toBe(100);
    expect(records[1]!.length).toBeUndefined();
  });

  it("fails on any non-200 status", async () => {
    const stub = stubFetch(404, "");
    await expect(fetchIndex(stub, "https://example.test/missing.idx")).rejects.toThrow(/404/);
  });
});

describe("parseIdx CRLF handling", () => {
  it("strips trailing \\r from CRLF lines in both ordinary and qualified records", () => {
    const crlf = [
      "1:0:d=2026081200:TMP:850 mb:6 hour fcst:\r\n",
      "2:100:d=2026081200:MASSDEN:8 m above ground:12 hour fcst:aerosol=Dust dry:aerosol_size <2.5e-06\r\n",
    ].join("");
    const records = parseIdx(crlf);
    expect(records).toHaveLength(2);
    expect(records[0]!.qualifier).toBe("");
    expect(records[1]!.qualifier).toBe("aerosol=Dust dry:aerosol_size <2.5e-06");
    expect(findRecord(records, "TMP", "850 mb", "6 hour fcst", "")).toBe(records[0]);
    expect(
      findRecord(
        records,
        "MASSDEN",
        "8 m above ground",
        "12 hour fcst",
        "aerosol=Dust dry:aerosol_size <2.5e-06",
      ),
    ).toBe(records[1]);
  });
});

function rec(offset: number, length: number | undefined, variable = "TMP"): IdxRecord {
  return { variable, level: "850 mb", forecast: "6 hour fcst", offset, length };
}

describe("coalesceRecords", () => {
  it("returns empty for empty input", () => {
    expect(coalesceRecords([])).toEqual([]);
  });

  it("merges contiguous records into one span and keeps gapped records separate by default", () => {
    const a = rec(100, 50, "HGT");
    const b = rec(150, 75, "TMP");
    const c = rec(300, 40, "RH");
    // Unsorted input is sorted by offset before coalescing.
    const spans = coalesceRecords([c, b, a]);
    expect(spans).toHaveLength(2);
    expect(spans[0]).toEqual({
      offset: 100,
      length: 125,
      range: "bytes=100-224",
      records: [a, b],
    });
    expect(spans[1]).toEqual({
      offset: 300,
      length: 40,
      range: "bytes=300-339",
      records: [c],
    });
  });

  it("bridges gaps up to maxGapBytes and splits spans exceeding maxSpanBytes", () => {
    const a = rec(0, 100, "A");
    const b = rec(120, 80, "B"); // gap 20
    const c = rec(210, 90, "C"); // gap 10 -> total span 300
    expect(coalesceRecords([a, b, c], { maxGapBytes: 20 })).toEqual([
      { offset: 0, length: 300, range: "bytes=0-299", records: [a, b, c] },
    ]);
    // With maxSpanBytes 250, [a, b] (span 200) stays together and c splits off.
    const split = coalesceRecords([a, b, c], { maxGapBytes: 20, maxSpanBytes: 250 });
    expect(split).toHaveLength(2);
    expect(split[0]!.range).toBe("bytes=0-199");
    expect(split[0]!.records).toEqual([a, b]);
    expect(split[1]!.range).toBe("bytes=210-299");
    expect(split[1]!.records).toEqual([c]);

    // A single record wider than maxSpanBytes still emits cleanly in its own span,
    // and any record contained inside it stays merged.
    const huge = rec(0, 500, "HUGE");
    const inner = rec(100, 50, "INNER");
    const after = rec(500, 50, "AFTER");
    const capped = coalesceRecords([huge, inner, after], { maxSpanBytes: 200 });
    expect(capped).toHaveLength(2);
    expect(capped[0]!.records).toEqual([huge, inner]);
    expect(capped[0]!.range).toBe("bytes=0-499");
    expect(capped[1]!.records).toEqual([after]);
  });

  it("coalesces overlapping paired U/V records and open-ended EOF records", () => {
    const u = rec(100, 0, "UGRD");
    const v = rec(100, 200, "VGRD");
    const eof = rec(300, undefined, "EOF");
    const merged = coalesceRecords([u, v, eof]);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toEqual({
      offset: 100,
      length: undefined,
      range: "bytes=100-",
      records: [u, v, eof],
    });

    // Under finite maxSpanBytes, an open-ended record past curOffset splits off.
    const splitEof = coalesceRecords([u, v, eof], { maxSpanBytes: 500 });
    expect(splitEof).toHaveLength(2);
    expect(splitEof[0]!.range).toBe("bytes=100-299");
    expect(splitEof[1]!.range).toBe("bytes=300-");
  });

  it("rejects invalid maxGapBytes and maxSpanBytes", () => {
    expect(() => coalesceRecords([], { maxGapBytes: -1 })).toThrow(RangeError);
    expect(() => coalesceRecords([], { maxSpanBytes: 0 })).toThrow(RangeError);
  });
});

function rangedFileFetch(
  file: Uint8Array,
  options: { status?: number; delayMs?: number } = {},
): IdxFetch & { calls: string[]; maxInFlight: number } {
  const calls: string[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const fetchImpl: IdxFetch = async (_url, init) => {
    const range = init?.headers?.Range ?? "";
    calls.push(range);
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    if (options.delayMs) await new Promise((r) => setTimeout(r, options.delayMs));
    inFlight -= 1;
    const status = options.status ?? 206;
    const match = range.match(/^bytes=(\d+)-(\d*)$/);
    const start = match ? Number(match[1]) : 0;
    const end = match && match[2] !== "" ? Number(match[2]) + 1 : file.length;
    const slice = file.subarray(start, end);
    return {
      status,
      text: async () => new TextDecoder().decode(slice),
      arrayBuffer: async () =>
        slice.buffer.slice(slice.byteOffset, slice.byteOffset + slice.byteLength) as ArrayBuffer,
    };
  };
  return Object.assign(fetchImpl, {
    calls,
    get maxInFlight() {
      return maxInFlight;
    },
  });
}

describe("fetchRecordBatch", () => {
  it("coalesces contiguous and within-gap records and slices each record back cleanly", async () => {
    const file = Uint8Array.from({ length: 100 }, (_, i) => i);
    const a = rec(10, 5, "A"); // 10..14
    const b = rec(15, 5, "B"); // 15..19 (contiguous)
    const c = rec(24, 6, "C"); // 24..29 (gap 4)
    const d = rec(80, 10, "D"); // 80..89 (far away)
    const eof = rec(90, undefined, "EOF"); // 90..99 (contiguous with D)
    const zero = rec(10, 0, "ZERO"); // shared offset with A

    const stub = rangedFileFetch(file);
    const batch = await fetchRecordBatch(
      stub,
      "https://example.test/gfs.grib2",
      [eof, c, a, d, b, zero],
      { maxGapBytes: 5 },
    );

    expect(stub.calls.sort()).toEqual(["bytes=10-29", "bytes=80-"]);
    expect([...batch.get(a)!]).toEqual([10, 11, 12, 13, 14]);
    expect([...batch.get(b)!]).toEqual([15, 16, 17, 18, 19]);
    expect([...batch.get(c)!]).toEqual([24, 25, 26, 27, 28, 29]);
    expect([...batch.get(d)!]).toEqual([80, 81, 82, 83, 84, 85, 86, 87, 88, 89]);
    expect([...batch.get(eof)!]).toEqual([90, 91, 92, 93, 94, 95, 96, 97, 98, 99]);
    expect([...batch.get(zero)!]).toEqual([]);
  });

  it("coalesces real contiguous .idx records into a single Range request", () => {
    const records = parseIdx(fixture("nam.t12z.awphys24.tm00.excerpt.idx"));
    const hgt = findRecord(records, "HGT", "600 mb", "24 hour fcst");
    const tmp = findRecord(records, "TMP", "600 mb", "24 hour fcst");
    const rh = findRecord(records, "RH", "600 mb", "24 hour fcst");
    const spans = coalesceRecords([rh, hgt, tmp]);
    expect(spans).toHaveLength(1);
    expect(spans[0]!.offset).toBe(hgt.offset);
    expect(spans[0]!.length).toBe(hgt.length! + tmp.length! + rh.length!);
  });

  it("fails loudly on non-206 status or truncated Range response", async () => {
    const file = new Uint8Array(20);
    const badStatus = rangedFileFetch(file, { status: 200 });
    await expect(
      fetchRecordBatch(badStatus, "https://example.test/f", [rec(0, 10)]),
    ).rejects.toThrow(/answered 200 to a Range request/);

    const truncated = rangedFileFetch(new Uint8Array(5));
    await expect(
      fetchRecordBatch(truncated, "https://example.test/f", [rec(0, 10)]),
    ).rejects.toThrow(/returned 5 bytes.*needed at least 10/);
  });

  it("honours concurrency cap and rejects invalid concurrency", async () => {
    const file = new Uint8Array(200);
    const records = [rec(0, 10), rec(40, 10), rec(80, 10), rec(120, 10), rec(160, 10)];
    const stub = rangedFileFetch(file, { delayMs: 5 });
    const result = await fetchRecordBatch(stub, "https://example.test/f", records, {
      concurrency: 2,
    });
    expect(result.size).toBe(5);
    expect(stub.maxInFlight).toBeLessThanOrEqual(2);
    await expect(
      fetchRecordBatch(stub, "https://example.test/f", records, { concurrency: 0 }),
    ).rejects.toThrow(RangeError);
  });
});
