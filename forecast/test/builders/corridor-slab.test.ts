import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  lambertEarthWind,
  nearestGridpoint,
  parseFields,
  parseGrid,
  splitMessages,
  type DecodeJ2k,
  type IdxRecord,
} from "@azohra/meteo.grib";
import {
  CORRIDOR_SLAB_FILENAME,
  MPS_TO_KMH,
  slabIndex,
  type CorridorDefinition,
  type CorridorSlabFile,
} from "../../src/corridors.js";
import {
  GDPS,
  HRDPS,
  buildEccc,
  buildProfiles as buildEcccProfiles,
} from "../../src/builders/eccc.js";
import { HRDPS_WEST } from "../../src/builders/hrdps-west.js";
import {
  GFS,
  HRRR,
  buildNoaa,
  buildProfiles as buildNoaaProfiles,
  type NoaaWire,
} from "../../src/builders/noaa.js";
import { buildDocuments as buildRaqdpsDocuments, buildRaqdps } from "../../src/builders/raqdps.js";
import {
  GEPS,
  PERTURBATION_NUMBERS,
  REPS,
  buildDocuments as buildEnsembleDocuments,
  buildGeps,
  resetEnsembleGridCache,
} from "../../src/builders/eccc-ensemble.js";
import {
  resetGridPointsCache,
  sampleDatamartField,
  type DatamartWire,
} from "../../src/providers/datamart.js";
import { windFromUv, type GridPointValue, type SampleSite } from "../../src/providers/noaa.js";
import { DownloadCounters } from "../../src/providers/transport.js";
import type { Site } from "../../src/sites.js";
import { stubFetch, useCleanWireEnv } from "../helpers/wire.js";

useCleanWireEnv();
beforeEach(() => {
  resetGridPointsCache();
  resetEnsembleGridCache();
});

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), "meteo-corridor-slab-"));
  tempDirs.push(dir);
  return dir;
}

const DUNDEE: Site = {
  slug: "dundee",
  name: "Dundee",
  latitude: 49.292,
  longitude: -117.184,
  timeZone: "America/Vancouver",
};

const FAR_AWAY_SITE: Site = {
  slug: "alps",
  name: "Alps",
  latitude: 46.5,
  longitude: 8.0,
  timeZone: "Europe/Zurich",
};

// Spans inside the synthetic 11x8 grid (48.9..49.6N, -118.0..-117.0W) AND
// extends east outside the grid (-116.0W) to verify partial domain filtering.
const PARTIAL_CORRIDOR: CorridorDefinition = {
  slug: "kootenay-test",
  name: "Kootenay Test Corridor",
  bounds: [-117.6, 49.0, -116.0, 49.5],
  spacingKm: 40,
};

// Completely outside the 11x8 grid.
const OUTSIDE_CORRIDOR: CorridorDefinition = {
  slug: "east-prairies",
  name: "Outside Grid Corridor",
  bounds: [-105.0, 50.0, -104.0, 51.0],
  spacingKm: 50,
};

/* --- Minimal synthetic GRIB2 message builders (DRT 5.0 constant fields) --- */

function u16be(value: number): number[] {
  return [(value >> 8) & 0xff, value & 0xff];
}
function u32be(value: number): number[] {
  return [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
}
function i32sm(value: number): number[] {
  return u32be((Math.abs(value) | (value < 0 ? 0x80000000 : 0)) >>> 0);
}
function f32be(value: number): number[] {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setFloat32(0, value, false);
  return [...bytes];
}
function section(number: number, body: number[]): number[] {
  return [...u32be(body.length + 5), number, ...body];
}
function microSigned(degrees: number): number[] {
  const bytes = u32be(Math.round(Math.abs(degrees) * 1e6));
  if (degrees < 0) bytes[0] = bytes[0]! | 0x80;
  return bytes;
}
function microUnsigned(degrees: number): number[] {
  return u32be(Math.round((((degrees % 360) + 360) % 360) * 1e6));
}

function makeLatLonGrib(
  value: number,
  {
    ni = 11,
    nj = 8,
    firstLat = 49.6,
    firstLon = 242.0, // -118.0 E -> -117.0 E
    stepDeg = 0.1,
    missingIndexes = [] as readonly number[],
  } = {},
): Uint8Array {
  const missing = new Set(missingIndexes);
  const section1 = section(1, [
    ...u16be(54),
    ...u16be(0),
    28,
    0,
    1,
    ...u16be(2026),
    8,
    8,
    0,
    0,
    0,
    0,
    1,
  ]);
  const section3 = section(3, [
    0,
    ...u32be(ni * nj),
    0,
    0,
    ...u16be(0), // regular lat/lon
    6,
    0,
    ...u32be(0),
    0,
    ...u32be(0),
    0,
    ...u32be(0),
    ...u32be(ni),
    ...u32be(nj),
    ...u32be(0),
    ...u32be(0),
    ...microSigned(firstLat),
    ...microUnsigned(firstLon),
    0x30,
    ...microSigned(firstLat - (nj - 1) * stepDeg),
    ...microUnsigned(firstLon + (ni - 1) * stepDeg),
    ...u32be(Math.round(stepDeg * 1e6)),
    ...u32be(Math.round(stepDeg * 1e6)),
    0x00, // j scans negatively (north to south)
  ]);
  const section4 = section(4, [
    ...u16be(0),
    ...u16be(0),
    0,
    0,
    2,
    0,
    0,
    ...u16be(0),
    0,
    1,
    ...u32be(1),
    1,
    0,
    ...u32be(0),
    255,
    0,
    ...u32be(0),
  ]);
  const nDataPoints = ni * nj - missing.size;
  const section5 = section(5, [
    ...u32be(nDataPoints),
    ...u16be(0), // DRT 5.0 simple packing
    ...f32be(value),
    ...u16be(0),
    ...u16be(0),
    0, // bitsPerValue = 0 (constant field)
    0,
  ]);
  let section6: number[];
  if (missing.size === 0) {
    section6 = section(6, [255]);
  } else {
    const bitmap = new Uint8Array(Math.ceil((ni * nj) / 8));
    for (let idx = 0; idx < ni * nj; idx += 1) {
      if (!missing.has(idx)) {
        bitmap[idx >> 3] = bitmap[idx >> 3]! | (0x80 >> (idx & 7));
      }
    }
    section6 = section(6, [0, ...bitmap]);
  }
  const section7 = section(7, []);
  const body = [...section1, ...section3, ...section4, ...section5, ...section6, ...section7];
  const totalLength = 16 + body.length + 4;
  return new Uint8Array([
    0x47,
    0x52,
    0x49,
    0x42,
    0,
    0,
    0,
    2,
    ...u32be(0),
    ...u32be(totalLength),
    ...body,
    0x37,
    0x37,
    0x37,
    0x37,
  ]);
}

function makeEnsembleFile(
  valueByMember: (member: number) => number,
  {
    regular = true,
    uvRelative = 0,
    missingForMember,
  }: {
    regular?: boolean;
    uvRelative?: number;
    missingForMember?: (member: number) => readonly number[];
  } = {},
): Uint8Array {
  const ni = 11;
  const nj = 8;
  const MICRO = 1e6;
  const gridBody = [
    0,
    ...u32be(ni * nj),
    0,
    0,
    ...u16be(regular ? 0 : 1),
    6,
    0,
    ...u32be(0),
    0,
    ...u32be(0),
    0,
    ...u32be(0),
    ...u32be(ni),
    ...u32be(nj),
    ...u32be(0),
    ...u32be(0),
    ...i32sm(Math.round(48.9 * MICRO)),
    ...u32be(Math.round(242.0 * MICRO)),
    0x30 | (uvRelative ? 0x08 : 0),
    ...i32sm(Math.round(49.6 * MICRO)),
    ...u32be(Math.round(243.0 * MICRO)),
    ...u32be(Math.round(0.1 * MICRO)),
    ...u32be(Math.round(0.1 * MICRO)),
    0x40, // j scans positively (south to north)
  ];
  if (!regular) {
    // Identity rotated pole (matching reps.test.ts) so geographic bounds sit directly on the rotated grid.
    gridBody.push(...i32sm(-90 * MICRO), ...u32be(0), ...f32be(0.0));
  }
  const section3 = section(3, gridBody);
  const messages: Uint8Array[] = [];
  for (const member of PERTURBATION_NUMBERS) {
    const missing = new Set(missingForMember?.(member) ?? []);
    const section1 = section(1, [
      ...u16be(54),
      ...u16be(0),
      28,
      0,
      1,
      ...u16be(2026),
      8,
      7,
      0,
      0,
      0,
      0,
      4,
    ]);
    const section4 = section(4, [
      ...u16be(0),
      ...u16be(1), // PDT 4.1 perturbed forecast
      0,
      0,
      4,
      0,
      0,
      ...u16be(0),
      0,
      1,
      ...u32be(3),
      1,
      0,
      ...u32be(0),
      255,
      0,
      ...u32be(0),
      3, // type of ensemble forecast
      member,
      PERTURBATION_NUMBERS.length,
    ]);
    const section5 = section(5, [
      ...u32be(ni * nj - missing.size),
      ...u16be(0),
      ...f32be(valueByMember(member)),
      ...u16be(0),
      ...u16be(0),
      0,
      0,
    ]);
    let section6: number[];
    if (missing.size === 0) {
      section6 = section(6, [255]);
    } else {
      const bitmap = new Uint8Array(Math.ceil((ni * nj) / 8));
      for (let idx = 0; idx < ni * nj; idx += 1) {
        if (!missing.has(idx)) {
          bitmap[idx >> 3] = bitmap[idx >> 3]! | (0x80 >> (idx & 7));
        }
      }
      section6 = section(6, [0, ...bitmap]);
    }
    const body = [
      ...section1,
      ...section3,
      ...section4,
      ...section5,
      ...section6,
      ...section(7, []),
    ];
    const totalLength = 16 + body.length + 4;
    messages.push(
      new Uint8Array([
        0x47,
        0x52,
        0x49,
        0x42,
        0,
        0,
        0,
        2,
        ...u32be(0),
        ...u32be(totalLength),
        ...body,
        0x37,
        0x37,
        0x37,
        0x37,
      ]),
    );
  }
  const totalBytes = messages.reduce((sum, msg) => sum + msg.byteLength, 0);
  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const msg of messages) {
    combined.set(msg, offset);
    offset += msg.byteLength;
  }
  return combined;
}

const LEVEL_HEIGHTS: Record<number, number> = {
  1015: 200,
  1000: 300,
  985: 420,
  970: 550,
  950: 700,
  925: 900,
  900: 1100,
  875: 1320,
  850: 1550,
  800: 2050,
  750: 2550,
  700: 3100,
  650: 3700,
  600: 4350,
  500: 5750,
};

function levelTempK(pressureHpa: number): number {
  // Convective daytime sounding: warm surface (22-24C) buoyant through ~2200 m MSL, then stable capping inversion above.
  const height = LEVEL_HEIGHTS[pressureHpa]!;
  if (height <= 2200) {
    return 273.15 + 21.0 - (height - 800) * 0.0092;
  }
  return 273.15 + 10.5 - (height - 2200) * 0.003;
}

function ecccGribWire(
  options: {
    missingCapeIndex?: number;
    precipByHour?: Record<number, number>;
  } = {},
): { wire: DatamartWire; fetchCount: () => number; fetchedBytes: () => number } {
  let requests = 0;
  let bytes = 0;
  const gribForUrl = (url: string): Uint8Array => {
    const stepMatch = /P(?:T)?(\d{3})/.exec(url);
    const hour = stepMatch ? Number.parseInt(stepMatch[1]!, 10) : 0;
    if (
      url.includes("HGT_Sfc") ||
      url.includes("HGT_SFC_0") ||
      url.includes("GeopotentialHeight_Sfc")
    ) {
      return makeLatLonGrib(800.0);
    }
    if (url.includes("TMP_AGL-2m") || url.includes("TMP_TGL_2") || url.includes("AirTemp_AGL-2m")) {
      return makeLatLonGrib(273.15 + 23.0 + hour * 0.5);
    }
    if (url.includes("DPT_AGL-2m") || url.includes("DewPoint_AGL-2m")) {
      return makeLatLonGrib(273.15 + 10.0);
    }
    if (url.includes("DEPR_TGL_2")) {
      return makeLatLonGrib(13.0 + hour * 0.5);
    }
    if (url.includes("TCDC_") || url.includes("TotalCloudCover_")) {
      return makeLatLonGrib(35.0);
    }
    if (url.includes("SHTFL_") || url.includes("SensibleHeatNetFlux_")) {
      return makeLatLonGrib(220.0);
    }
    if (url.includes("LHTFL_") || url.includes("LatentHeatNetFlux_")) {
      return makeLatLonGrib(80.0);
    }
    if (url.includes("PRMSL_") || url.includes("Pressure_MSL")) {
      return makeLatLonGrib(101500.0);
    }
    if (
      url.includes("WDIR_AGL-10m") ||
      url.includes("WDIR_TGL_10") ||
      url.includes("WindDir_AGL-10m")
    ) {
      return makeLatLonGrib(225.0);
    }
    if (
      url.includes("WIND_AGL-10m") ||
      url.includes("WIND_TGL_10") ||
      url.includes("WindSpeed_AGL-10m")
    ) {
      return makeLatLonGrib(5.0);
    }
    if (url.includes("APCP-Accum1h_") || url.includes("Precip-Accum1h_")) {
      return makeLatLonGrib(0.25);
    }
    if (url.includes("Precip-Accum_Sfc")) {
      return makeLatLonGrib(options.precipByHour?.[hour] ?? hour * 0.6);
    }
    if (url.includes("PRATE_SFC_0")) {
      return makeLatLonGrib(0.5 / 3600);
    }
    if (url.includes("GUST-Max_") || url.includes("GUST_MAX_") || url.includes("WindGust-Max_")) {
      return makeLatLonGrib(9.5);
    }
    if (
      url.includes("GUST_AGL-10m") ||
      url.includes("GUST_TGL_10") ||
      url.includes("WindGust_AGL-10m")
    ) {
      return makeLatLonGrib(8.0);
    }
    if (url.includes("CAPE_")) {
      return makeLatLonGrib(420.0, {
        missingIndexes: options.missingCapeIndex !== undefined ? [options.missingCapeIndex] : [],
      });
    }
    if (url.includes("CIN_")) {
      return makeLatLonGrib(-15.0);
    }
    if (url.includes("HPBL_") || url.includes("PlanetaryBoundaryLayerHeight_")) {
      return makeLatLonGrib(1750.0);
    }
    const levelMatch = /(?:ISBL|IsbL)[_-](\d{4})/.exec(url);
    if (levelMatch) {
      const pressureHpa = Number.parseInt(levelMatch[1]!, 10);
      if (url.includes("HGT_") || url.includes("GeopotentialHeight_")) {
        return makeLatLonGrib(LEVEL_HEIGHTS[pressureHpa]!);
      }
      if (url.includes("TMP_") || url.includes("AirTemp_")) {
        return makeLatLonGrib(levelTempK(pressureHpa));
      }
      if (url.includes("DEPR_") || url.includes("DewPointDepression_")) {
        return makeLatLonGrib(11.0);
      }
      if (url.includes("WIND_") || url.includes("WindSpeed_")) {
        return makeLatLonGrib(pressureHpa === 700 ? 12.0 : 8.0);
      }
      if (url.includes("WDIR_") || url.includes("WindDir_")) {
        return makeLatLonGrib(pressureHpa === 700 ? 275.0 : 250.0);
      }
      if (url.includes("VVEL_") || url.includes("VerticalVelocity_")) {
        return makeLatLonGrib(-0.1);
      }
    }
    throw new Error(`unexpected ECCC fixture URL: ${url}`);
  };
  return {
    wire: {
      fetchBytes: async (url) => {
        requests += 1;
        const payload = gribForUrl(url);
        bytes += payload.byteLength;
        return payload;
      },
      sampleSites: (message, sites, maxDistanceKm) =>
        sampleDatamartField(message, sites, maxDistanceKm),
    },
    fetchCount: () => requests,
    fetchedBytes: () => bytes,
  };
}

describe("ECCC corridor slab integration (HRDPS, HRDPS-West, GDPS)", () => {
  it("samples in-domain corridor points with ZERO extra downloads, drops out-of-domain points, and writes corridor-slab.json", async () => {
    const baselineWire = ecccGribWire();
    const baseline = await buildEcccProfiles(
      HRDPS,
      { date: "20260808", hour: "12" },
      "2026-08-08T12:00:00Z",
      [DUNDEE],
      new DownloadCounters(),
      { maxSteps: 2, wire: baselineWire.wire, generatedAt: () => "2026-08-08T13:00:00Z" },
    );
    expect(baseline.corridorSlab).toBeUndefined();

    const outRoot = scratch();
    const sitesPath = join(outRoot, "sites.json");
    writeFileSync(sitesPath, JSON.stringify({ schemaVersion: 2, sites: [DUNDEE] }));
    const corridorsPath = join(outRoot, "corridors.json");
    writeFileSync(
      corridorsPath,
      JSON.stringify({ schemaVersion: 1, corridors: [PARTIAL_CORRIDOR, OUTSIDE_CORRIDOR] }),
    );

    const slabWire = ecccGribWire();
    const published = await buildEccc(HRDPS, {
      sitesPath,
      corridorsPath,
      outputRoot: outRoot,
      maxSteps: 2,
      referenceTime: "2026-08-08T12:00:00Z",
      history: false,
      dataset: { fetch: stubFetch([{ status: 404, body: "" }]).fetch },
      wire: slabWire.wire,
      generatedAt: () => "2026-08-08T13:00:00Z",
      log: () => {},
    });

    expect(published).toBe(true);
    // ZERO extra GRIB2 fetches or bytes compared to the no-corridor build.
    expect(slabWire.fetchCount()).toBe(baselineWire.fetchCount());
    expect(slabWire.fetchedBytes()).toBe(baselineWire.fetchedBytes());

    const slabPath = join(outRoot, "hrdps-continental", CORRIDOR_SLAB_FILENAME);
    expect(existsSync(slabPath)).toBe(true);
    const slab = JSON.parse(readFileSync(slabPath, "utf-8")) as CorridorSlabFile;

    expect(slab.schemaVersion).toBe(1);
    expect(slab.model).toBe("hrdps-continental");
    expect(slab.run).toBe("2026-08-08T12:00:00Z");
    expect(slab.validTimes).toEqual(["2026-08-08T13:00:00Z", "2026-08-08T14:00:00Z"]);
    // Outside corridor is omitted; partial corridor retains only its in-domain subset.
    expect(slab.corridors).toHaveLength(1);
    expect(slab.corridors[0]!.slug).toBe(PARTIAL_CORRIDOR.slug);
    expect(slab.corridors[0]!.pointCount).toBe(slab.points.length);
    expect(slab.points.length).toBeGreaterThan(0);
    expect(slab.points.every((pt) => pt.lon <= -117.0)).toBe(true);
    expect(slab.points[0]!.elevationM).toBe(800);

    const T = slab.validTimes.length;
    const expectedLen = slab.points.length * T;
    expect(slab.fields.blhM).toHaveLength(expectedLen);
    expect(slab.fields.blhM![slabIndex(0, 0, T)]).toBe(1750);
    expect(slab.fields.wStarMs![slabIndex(0, 0, T)]).toBeGreaterThan(1.5);
    expect(slab.fields.temp2mC![slabIndex(0, 0, T)]).toBe(23.5);
    expect(slab.fields.temp2mC![slabIndex(0, 1, T)]).toBe(24);
    expect(slab.fields.dewpoint2mC![slabIndex(0, 0, T)]).toBe(10);
    expect(slab.fields.wind10mKmh![slabIndex(0, 0, T)]).toBe(18); // 5 m/s * 3.6
    expect(slab.fields.wind10mDirDeg![slabIndex(0, 0, T)]).toBe(225);
    expect(slab.fields.gust10mKmh![slabIndex(0, 0, T)]).toBe(34.2); // 9.5 * 3.6
    expect(slab.fields.wind850Kmh![slabIndex(0, 0, T)]).toBe(28.8); // 8 * 3.6
    expect(slab.fields.wind850DirDeg![slabIndex(0, 0, T)]).toBe(250);
    expect(slab.fields.wind700Kmh![slabIndex(0, 0, T)]).toBe(43.2); // 12 * 3.6
    expect(slab.fields.wind700DirDeg![slabIndex(0, 0, T)]).toBe(275);
    expect(slab.fields.cloudCoverPct![slabIndex(0, 0, T)]).toBe(35);
    expect(slab.fields.precipMm![slabIndex(0, 0, T)]).toBe(0.25);
    expect(slab.fields.capeJkg![slabIndex(0, 0, T)]).toBe(420);
    expect(slab.fields.pm25Ugm3).toBeUndefined();
    expect(slab.fields.aod550).toBeUndefined();
  });

  it("skips writing corridor-slab.json cleanly when 0 corridor points fall in domain", async () => {
    const outRoot = scratch();
    const sitesPath = join(outRoot, "sites.json");
    writeFileSync(sitesPath, JSON.stringify({ schemaVersion: 2, sites: [DUNDEE] }));
    const logs: string[] = [];

    const published = await buildEccc(HRDPS, {
      sitesPath,
      corridors: [OUTSIDE_CORRIDOR],
      outputRoot: outRoot,
      maxSteps: 1,
      referenceTime: "2026-08-08T12:00:00Z",
      history: false,
      dataset: { fetch: stubFetch([{ status: 404, body: "" }]).fetch },
      wire: ecccGribWire().wire,
      log: (line) => logs.push(line),
    });

    expect(published).toBe(true);
    expect(existsSync(join(outRoot, "hrdps-continental", "manifest.json"))).toBe(true);
    expect(existsSync(join(outRoot, "hrdps-continental", CORRIDOR_SLAB_FILENAME))).toBe(false);
    expect(logs.some((line) => line.includes("0 corridor points in domain"))).toBe(true);
  });

  it("still throws out-of-grid when all catalogued sites are outside domain even if a corridor point is inside", async () => {
    await expect(
      buildEcccProfiles(
        HRDPS,
        { date: "20260808", hour: "12" },
        "2026-08-08T12:00:00Z",
        [FAR_AWAY_SITE],
        new DownloadCounters(),
        { maxSteps: 1, wire: ecccGribWire().wire, corridors: [PARTIAL_CORRIDOR] },
      ),
    ).rejects.toThrow(/outside the model grid/);
  });

  it("turns bitmap-masked corridor cells into null without failing catalogued sites", async () => {
    // Mask the grid cell nearest to (-117.6, 49.0) — a corridor point, not DUNDEE (-117.184, 49.292).
    const grid = parseGrid(parseFields(makeLatLonGrib(0))[0]!.section3);
    const maskedIdx = nearestGridpoint(grid, 49.0, -117.6).index;
    const dundeeIdx = nearestGridpoint(grid, DUNDEE.latitude, DUNDEE.longitude).index;
    expect(maskedIdx).not.toBe(dundeeIdx);

    const result = await buildEcccProfiles(
      HRDPS,
      { date: "20260808", hour: "12" },
      "2026-08-08T12:00:00Z",
      [DUNDEE],
      new DownloadCounters(),
      {
        maxSteps: 1,
        wire: ecccGribWire({ missingCapeIndex: maskedIdx }).wire,
        corridors: [PARTIAL_CORRIDOR],
      },
    );
    const slab = result.corridorSlab!;
    const maskedPointIdx = slab.points.findIndex((pt) => pt.lat === 49 && pt.lon === -117.6);
    expect(maskedPointIdx).toBeGreaterThanOrEqual(0);
    expect(slab.fields.capeJkg![maskedPointIdx]).toBeNull();
    // Other unmasked corridor points still report valid CAPE.
    expect(slab.fields.capeJkg!.some((v) => v === 420)).toBe(true);
  });

  it("handles HRDPS-West direct DEPR/PRATE and GDPS run-total precipitation differencing", async () => {
    const west = await buildEcccProfiles(
      HRDPS_WEST,
      { date: "20260808", hour: "12" },
      "2026-08-08T12:00:00Z",
      [DUNDEE],
      new DownloadCounters(),
      { maxSteps: 1, wire: ecccGribWire().wire, corridors: [PARTIAL_CORRIDOR] },
    );
    expect(west.corridorSlab!.fields.temp2mC![0]).toBe(23.5);
    expect(west.corridorSlab!.fields.dewpoint2mC![0]).toBe(10);
    expect(west.corridorSlab!.fields.precipMm![0]).toBe(0.5);

    const gdps = await buildEcccProfiles(
      GDPS,
      { date: "20260808", hour: "12" },
      "2026-08-08T12:00:00Z",
      [DUNDEE],
      new DownloadCounters(),
      {
        maxSteps: 2,
        wire: ecccGribWire({ precipByHour: { 3: 1.5, 6: 4.5 } }).wire,
        corridors: [PARTIAL_CORRIDOR],
      },
    );
    const T = gdps.corridorSlab!.validTimes.length;
    expect(gdps.corridorSlab!.fields.precipMm![slabIndex(0, 0, T)]).toBe(0.5); // 1.5 / 3h
    expect(gdps.corridorSlab!.fields.precipMm![slabIndex(0, 1, T)]).toBe(1); // (4.5 - 1.5) / 3h
  });
});

describe("NOAA corridor slab integration (HRRR with smoke + GFS windowed fluxes)", () => {
  function fakeNoaaWire(
    model: typeof HRRR | typeof GFS,
    { inDomainLonMin = -118.0, inDomainLonMax = -117.0 } = {},
  ): { wire: NoaaWire; indexCount: () => number; batchCount: () => number } {
    let idxCalls = 0;
    let batchCalls = 0;

    const buildIdx = (forecastHour: number): IdxRecord[] => {
      const rows: Array<[string, string, string?, string?]> = [
        ["HGT", "surface"],
        ["TMP", "2 m above ground"],
        ["DPT", "2 m above ground"],
        ["UGRD", "10 m above ground"],
        ["VGRD", "10 m above ground"],
        ["TCDC", "entire atmosphere"],
        ["GUST", "surface"],
        ["CAPE", "surface"],
        ["CIN", "surface"],
        ["HPBL", "surface"],
        ["LCDC", "low cloud layer"],
        ["MCDC", "middle cloud layer"],
        ["HCDC", "high cloud layer"],
      ];
      if (model === HRRR) {
        rows.push(
          ["LHTFL", "surface"],
          ["SHTFL", "surface"],
          ["PRATE", "surface"],
          ["MSLMA", "mean sea level"],
          ["MASSDEN", "8 m above ground"],
          ["COLMD", "entire atmosphere (considered as a single layer)"],
          ["AOTK", "entire atmosphere (considered as a single layer)"],
        );
      } else {
        rows.push(["PRMSL", "mean sea level"]);
        const start = Math.floor((forecastHour - 3) / 6) * 6;
        rows.push(
          ["LHTFL", "surface", `${start}-${forecastHour} hour ave fcst`],
          ["SHTFL", "surface", `${start}-${forecastHour} hour ave fcst`],
          ["APCP", "surface", `${start}-${forecastHour} hour acc fcst`],
        );
      }
      for (const level of model.pressureLevels) {
        const token = `${level} mb`;
        rows.push(
          ["TMP", token],
          [model.levelDewPoint ? "DPT" : "RH", token],
          ["HGT", token],
          ["UGRD", token],
          ["VGRD", token],
          ["VVEL", token],
        );
        if (model.levelCloudFraction) {
          rows.push(["TCDC", token]);
        }
      }
      return rows.map(([variable, level, forecast, qualifier], index) => ({
        number: index + 1,
        offset: index * 100,
        length: 100,
        date: "2026080812",
        variable,
        level,
        forecast: forecast ?? `${forecastHour} hour fcst`,
        qualifier: qualifier ?? "",
      }));
    };

    const valueForRecord = (record: IdxRecord): number => {
      const { variable, level, forecast } = record;
      if (variable === "HGT" && level === "surface") return 800.0;
      if (variable === "TMP" && level === "2 m above ground") return 273.15 + 24.0;
      if (variable === "DPT" && level === "2 m above ground") return 273.15 + 11.0;
      if (variable === "UGRD" && level === "10 m above ground") return 3.0;
      if (variable === "VGRD" && level === "10 m above ground") return 4.0;
      if (variable === "TCDC" && level === "entire atmosphere") return 25.0;
      if (variable === "MSLMA" || variable === "PRMSL") return 101600.0;
      if (variable === "PRATE") return 0.75 / 3600;
      if (variable === "SHTFL") return forecast.includes("0-6") ? 210.0 : 180.0;
      if (variable === "LHTFL") return 70.0;
      if (variable === "APCP") return forecast.includes("0-6") ? 3.6 : 1.2;
      if (variable === "GUST") return 8.5;
      if (variable === "CAPE") return 650.0;
      if (variable === "CIN") return -10.0;
      if (variable === "HPBL") return 1900.0;
      if (variable === "LCDC" || variable === "MCDC" || variable === "HCDC") return 10.0;
      if (variable === "MASSDEN") return 1.85e-8; // 18.5 ug/m3
      if (variable === "COLMD") return 4.0e-6;
      if (variable === "AOTK") return 0.34;
      const mbMatch = /^(\d+) mb$/.exec(level);
      if (mbMatch) {
        const pressure = Number.parseInt(mbMatch[1]!, 10);
        if (variable === "HGT") return LEVEL_HEIGHTS[pressure]!;
        if (variable === "TMP") return levelTempK(pressure);
        if (variable === "DPT") return levelTempK(pressure) - 10.0;
        if (variable === "RH") return 55.0;
        if (variable === "UGRD") return pressure === 700 ? 10.0 : 6.0;
        if (variable === "VGRD") return 0.0;
        if (variable === "VVEL") return -0.05;
        if (variable === "TCDC") return 15.0;
      }
      throw new Error(`unexpected NOAA fixture record: ${variable} ${level}`);
    };

    const sample = (
      message: unknown,
      sites: readonly SampleSite[],
    ): Record<string, GridPointValue> => {
      const record = message as IdxRecord;
      const value = valueForRecord(record);
      const out: Record<string, GridPointValue> = {};
      for (const site of sites) {
        if (site.longitude < inDomainLonMin || site.longitude > inDomainLonMax) {
          continue;
        }
        out[site.slug] = {
          value,
          latitude: site.latitude,
          longitude: site.longitude < 0 ? site.longitude + 360 : site.longitude,
          distanceKm: 1.0,
        };
      }
      if (Object.keys(out).length === 0 && sites.length > 0) {
        throw new Error(
          `${sites[0]!.name} is outside the model grid (nearest gridpoint 500 km away)`,
        );
      }
      return out;
    };

    return {
      wire: {
        fetchIndex: async (url) => {
          idxCalls += 1;
          const match = /f(\d{2,3})\b/.exec(url);
          return buildIdx(Number.parseInt(match![1]!, 10));
        },
        fetchRecord: async (_url, record) => record,
        fetchRecordBatch: async (_url, records) => {
          batchCalls += 1;
          return new Map(records.map((record) => [record, record]));
        },
        sampleSites: (message, sites) => sample(message, sites),
      },
      indexCount: () => idxCalls,
      batchCount: () => batchCalls,
    };
  }

  it("samples HRRR corridors with Lambert rotation, smoke pm25/aod550, and ZERO extra fetches", async () => {
    const baseWire = fakeNoaaWire(HRRR);
    await buildNoaaProfiles(
      HRRR,
      { date: "20260808", hour: "12" },
      "2026-08-08T12:00:00Z",
      [DUNDEE],
      new DownloadCounters(),
      { maxSteps: 2, wire: baseWire.wire, generatedAt: () => "2026-08-08T13:00:00Z" },
    );

    const outRoot = scratch();
    const sitesPath = join(outRoot, "sites.json");
    writeFileSync(sitesPath, JSON.stringify({ schemaVersion: 2, sites: [DUNDEE] }));

    const slabWire = fakeNoaaWire(HRRR);
    const published = await buildNoaa(HRRR, {
      sitesPath,
      corridors: [PARTIAL_CORRIDOR, OUTSIDE_CORRIDOR],
      outputRoot: outRoot,
      maxSteps: 2,
      referenceTime: "2026-08-08T12:00:00Z",
      history: false,
      dataset: { fetch: stubFetch([{ status: 404, body: "" }]).fetch },
      wire: slabWire.wire,
      generatedAt: () => "2026-08-08T13:00:00Z",
      log: () => {},
    });

    expect(published).toBe(true);
    expect(slabWire.indexCount()).toBe(baseWire.indexCount());
    expect(slabWire.batchCount()).toBe(baseWire.batchCount());

    const slab = JSON.parse(
      readFileSync(join(outRoot, "hrrr-conus", CORRIDOR_SLAB_FILENAME), "utf-8"),
    ) as CorridorSlabFile;
    expect(slab.model).toBe("hrrr-conus");
    expect(slab.corridors).toHaveLength(1);
    expect(slab.points.length).toBeGreaterThan(0);

    const firstPoint = slab.points[0]!;
    const [uEarth, vEarth] = lambertEarthWind(
      3.0,
      4.0,
      firstPoint.lon + 360,
      HRRR.lambert!.orientationDeg,
      HRRR.lambert!.cone,
    );
    const [expectedSpeed, expectedDir] = windFromUv(uEarth, vEarth);

    expect(slab.fields.blhM![0]).toBe(1900);
    expect(slab.fields.wStarMs![0]).toBeGreaterThan(1.5);
    expect(slab.fields.wind10mKmh![0]).toBeCloseTo(expectedSpeed * MPS_TO_KMH, 1);
    expect(slab.fields.wind10mDirDeg![0]).toBe(Math.round(expectedDir) % 360);
    expect(slab.fields.gust10mKmh![0]).toBe(30.6); // 8.5 * 3.6
    expect(slab.fields.pm25Ugm3![0]).toBe(18.5);
    expect(slab.fields.aod550![0]).toBe(0.34);
    expect(slab.fields.precipMm![0]).toBe(0.75);
  });

  it("samples GFS windowed fluxes and 3h precipitation rates on corridor points", async () => {
    const slabWire = fakeNoaaWire(GFS);
    const result = await buildNoaaProfiles(
      GFS,
      { date: "20260808", hour: "12" },
      "2026-08-08T12:00:00Z",
      [DUNDEE],
      new DownloadCounters(),
      {
        maxSteps: 2,
        wire: slabWire.wire,
        corridors: [PARTIAL_CORRIDOR],
        generatedAt: () => "2026-08-08T13:00:00Z",
      },
    );
    const slab = result.corridorSlab!;
    const T = slab.validTimes.length;
    // f003: APCP 0-3h = 1.2 mm -> 0.40 mm/h. f006: APCP 0-6h = 3.6 -> diff = 2.4 -> 0.80 mm/h.
    expect(slab.fields.precipMm![slabIndex(0, 0, T)]).toBe(0.4);
    expect(slab.fields.precipMm![slabIndex(0, 1, T)]).toBe(0.8);
    expect(slab.fields.wStarMs![slabIndex(0, 0, T)]).toBeGreaterThan(1.5);
    expect(slab.fields.wStarMs![slabIndex(0, 1, T)]).toBeGreaterThan(
      slab.fields.wStarMs![slabIndex(0, 0, T)]!,
    );
    expect(slab.fields.pm25Ugm3).toBeUndefined();
    expect(slab.fields.aod550).toBeUndefined();
  });
});

describe("RAQDPS corridor slab integration", () => {
  it("writes smoke-only pm25Ugm3 slab with null elevationM and ZERO extra downloads", async () => {
    let fetchesWithCorridors = 0;
    let fetchesWithoutCorridors = 0;
    const makeWire = (onFetch: () => void): DatamartWire => ({
      fetchBytes: async (url) => {
        onFetch();
        if (url.includes("PM2.5_Sfc")) return makeLatLonGrib(2.5e-8);
        if (url.includes("WildfireSmokePlume_Sfc")) return makeLatLonGrib(1.5e-8);
        return makeLatLonGrib(5.0e-6);
      },
      sampleSites: (message, sites, maxDistanceKm) =>
        sampleDatamartField(message, sites, maxDistanceKm),
    });

    await buildRaqdpsDocuments(
      { date: "20260809", hour: "12" },
      "2026-08-09T12:00:00Z",
      [DUNDEE],
      new DownloadCounters(),
      { maxSteps: 2, wire: makeWire(() => void (fetchesWithoutCorridors += 1)) },
    );

    const outRoot = scratch();
    const sitesPath = join(outRoot, "sites.json");
    writeFileSync(sitesPath, JSON.stringify({ schemaVersion: 2, sites: [DUNDEE] }));

    const published = await buildRaqdps({
      sitesPath,
      corridors: [PARTIAL_CORRIDOR, OUTSIDE_CORRIDOR],
      outputRoot: outRoot,
      maxSteps: 2,
      referenceTime: "2026-08-09T12:00:00Z",
      history: false,
      dataset: { fetch: stubFetch([{ status: 404, body: "" }]).fetch },
      wire: makeWire(() => void (fetchesWithCorridors += 1)),
      generatedAt: () => "2026-08-09T13:00:00Z",
      log: () => {},
    });

    expect(published).toBe(true);
    expect(fetchesWithCorridors).toBe(fetchesWithoutCorridors);

    const slab = JSON.parse(
      readFileSync(join(outRoot, "raqdps", CORRIDOR_SLAB_FILENAME), "utf-8"),
    ) as CorridorSlabFile;
    expect(slab.model).toBe("raqdps");
    expect(slab.corridors).toHaveLength(1);
    expect(slab.points.every((pt) => pt.elevationM === null)).toBe(true);
    expect(Object.keys(slab.fields)).toEqual(["pm25Ugm3"]);
    expect(slab.fields.pm25Ugm3![0]).toBe(25);
  });
});

describe("ECCC Ensemble corridor slab integration (GEPS & REPS)", () => {
  const noJ2k: DecodeJ2k = () => {
    throw new Error("fixture uses DRT 5.0 simple packing only");
  };

  function ensembleFetcher(
    model: typeof GEPS | typeof REPS,
    { missingControlIndex }: { missingControlIndex?: number } = {},
  ): { fetchBytes: (url: string) => Promise<Uint8Array>; count: () => number } {
    let calls = 0;
    const regular = model === GEPS;
    const uvRelative = model === GEPS ? 0 : 1;
    return {
      fetchBytes: async (url) => {
        calls += 1;
        if (url.includes("HGT_SFC_0") || url.includes("HGT_SFC_")) {
          // GEPS encodes terrain in decametres (80 dam = 800 m); REPS in metres (800 m).
          return makeEnsembleFile(() => (model === GEPS ? 80.0 : 800.0), { regular });
        }
        if (url.includes("PRES_SFC_0")) {
          return makeEnsembleFile(() => 92000.0, { regular });
        }
        if (url.includes("TMP_TGL_2m") || url.includes("TMP_AGL-2m")) {
          // Members span 22..24C -> mean 23C.
          return makeEnsembleFile((m) => 273.15 + 22.0 + m / 10, {
            regular,
            missingForMember:
              missingControlIndex !== undefined
                ? (m) => (m === 0 ? [missingControlIndex] : [])
                : undefined,
          });
        }
        if (url.includes("RH_TGL_2m") || url.includes("RH_AGL-2m")) {
          return makeEnsembleFile(() => 50.0, { regular });
        }
        if (url.includes("PRMSL_MSL")) {
          return makeEnsembleFile(() => 101500.0, { regular });
        }
        if (url.includes("TCDC_SFC")) {
          return makeEnsembleFile(() => 40.0, { regular });
        }
        if (url.includes("CAPE_SFC_0")) {
          return makeEnsembleFile((m) => (m === 0 ? -1.0 : 300.0), { regular });
        }
        if (url.includes("CIN_SFC_0")) {
          return makeEnsembleFile(() => -20.0, { regular });
        }
        if (url.includes("APCP_SFC")) {
          return makeEnsembleFile(() => 0.9, { regular }); // 0.3 mm/h over 3h
        }
        if (url.includes("SHTFL_SFC")) {
          // GEPS accumulates J/m^2 over 3h (200 W/m^2 * 10800s); REPS is W/m^2.
          return makeEnsembleFile(() => (model === GEPS ? 200.0 * 10800 : 200.0), { regular });
        }
        if (url.includes("LHTFL_SFC")) {
          return makeEnsembleFile(() => (model === GEPS ? 60.0 * 10800 : 60.0), { regular });
        }
        if (url.includes("UGRD_")) {
          return makeEnsembleFile(() => 4.0, { regular, uvRelative });
        }
        if (url.includes("VGRD_")) {
          return makeEnsembleFile(() => 3.0, { regular, uvRelative });
        }
        const levelMatch = /ISBL[_-](\d{4})/.exec(url);
        if (levelMatch) {
          const pressureHpa = Number.parseInt(levelMatch[1]!, 10);
          if (url.includes("HGT_")) {
            return makeEnsembleFile(() => LEVEL_HEIGHTS[pressureHpa]!, { regular });
          }
          if (url.includes("TMP_")) {
            return makeEnsembleFile(() => levelTempK(pressureHpa), { regular });
          }
          if (url.includes("RH_")) {
            return makeEnsembleFile(() => 55.0, { regular });
          }
        }
        throw new Error(`unexpected ensemble fixture URL: ${url}`);
      },
      count: () => calls,
    };
  }

  it("samples GEPS ensemble mean corridor slab with ZERO extra downloads and writes corridor-slab.json", async () => {
    const base = ensembleFetcher(GEPS);
    await buildEnsembleDocuments(
      GEPS,
      "2026-08-07T12:00:00Z",
      [{ forecastHour: 3, validAt: "2026-08-07T15:00:00Z" }],
      [DUNDEE],
      new DownloadCounters(),
      { fetchBytes: base.fetchBytes, decodeJ2k: async (c) => noJ2k(c) },
    );

    const outRoot = scratch();
    const sitesPath = join(outRoot, "sites.json");
    writeFileSync(sitesPath, JSON.stringify({ schemaVersion: 2, sites: [DUNDEE] }));

    const slabFetch = ensembleFetcher(GEPS);
    const published = await buildGeps({
      sitesPath,
      corridors: [PARTIAL_CORRIDOR],
      outputRoot: outRoot,
      maxSteps: 1,
      referenceTime: "2026-08-07T12:00:00Z",
      history: false,
      dataset: { fetch: stubFetch([{ status: 404, body: "" }]).fetch },
      fetchBytes: slabFetch.fetchBytes,
      decodeJ2k: async (c) => noJ2k(c),
      generatedAt: () => "2026-08-07T14:00:00Z",
      log: () => {},
    });

    expect(published).toBe(true);
    expect(slabFetch.count()).toBe(base.count());

    const slab = JSON.parse(
      readFileSync(join(outRoot, "geps", CORRIDOR_SLAB_FILENAME), "utf-8"),
    ) as CorridorSlabFile;
    expect(slab.model).toBe("geps");
    expect(slab.points.length).toBeGreaterThan(0);
    expect(slab.points[0]!.elevationM).toBe(800); // 80 dam * 10
    expect(slab.fields.temp2mC![0]).toBe(23); // mean of 22.0..24.0
    expect(slab.fields.blhM![0]).toBeGreaterThan(1000); // parcel-derived BLH
    expect(slab.fields.wStarMs![0]).toBeGreaterThan(1.4);
    expect(slab.fields.wind10mKmh![0]).toBe(18); // hypot(4, 3) = 5 m/s * 3.6
    expect(slab.fields.wind850Kmh![0]).toBe(18);
    expect(slab.fields.wind700Kmh![0]).toBe(18);
    expect(slab.fields.precipMm![0]).toBe(0.3);
    // Member 0 CAPE was sentinel -1.0 (masked), members 1..20 were 300 -> mean 300.
    expect(slab.fields.capeJkg![0]).toBe(300);
    expect(slab.fields.gust10mKmh).toBeUndefined();
  });

  it("handles bitmap-masked corridor cell in an ensemble member without failing sites", async () => {
    // Mask control member's 2 m temperature at a corridor gridpoint (not DUNDEE).
    const sampleFile = makeEnsembleFile(() => 295.0, { regular: true });
    const grid = parseGrid(parseFields(splitMessages(sampleFile)[0]!)[0]!.section3);
    const maskedIdx = nearestGridpoint(grid, 49.0, -117.6).index;
    const dundeeIdx = nearestGridpoint(grid, DUNDEE.latitude, DUNDEE.longitude).index;
    expect(maskedIdx).not.toBe(dundeeIdx);

    const result = await buildEnsembleDocuments(
      GEPS,
      "2026-08-07T12:00:00Z",
      [{ forecastHour: 3, validAt: "2026-08-07T15:00:00Z" }],
      [DUNDEE],
      new DownloadCounters(),
      {
        fetchBytes: ensembleFetcher(GEPS, { missingControlIndex: maskedIdx }).fetchBytes,
        decodeJ2k: async (c) => noJ2k(c),
        corridors: [PARTIAL_CORRIDOR],
      },
    );
    const slab = result.corridorSlab!;
    const maskedPointIdx = slab.points.findIndex((pt) => pt.lat === 49 && pt.lon === -117.6);
    expect(maskedPointIdx).toBeGreaterThanOrEqual(0);
    // Members 1..20 span 22.1..24.0 -> mean 23.05 -> rounds to 23.1 (still finite, member 0 excluded).
    expect(slab.fields.temp2mC![maskedPointIdx]).toBe(23.1);
  });

  it("drops out-of-domain corridor points on REPS rotated grid cleanly", async () => {
    const repsFetch = ensembleFetcher(REPS);
    const result = await buildEnsembleDocuments(
      REPS,
      "2026-08-07T12:00:00Z",
      [{ forecastHour: 3, validAt: "2026-08-07T15:00:00Z" }],
      [DUNDEE],
      new DownloadCounters(),
      {
        fetchBytes: repsFetch.fetchBytes,
        decodeJ2k: async (c) => noJ2k(c),
        corridors: [OUTSIDE_CORRIDOR],
      },
    );
    expect(result.corridorSlab).toBeUndefined();
  });
});
