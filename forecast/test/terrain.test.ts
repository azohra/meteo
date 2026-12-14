import { readFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseSiteContext } from "@azohra/meteo.briefing/contract";
import { describe, expect, it } from "vitest";
import { roundDocument, writeJson } from "../src/publish.js";
import {
  CogHttpError,
  MRDEM30_URL,
  SOURCES,
  buildDocument,
  classFractions,
  discIsCovered,
  discMask,
  generate,
  glo30Url,
  hornSlopeAspect,
  isWithinBcBounds,
  isWithinCanadaBounds,
  landCoverFromWindow,
  landCoverName,
  lidarbcCandidates,
  lidarbcUrls,
  mPerDegLon,
  openCog,
  percentileBelow,
  pickElevation,
  stitchedCogWindow,
  terrainFromWindow,
  worldcoverUrl,
  type CogDataset,
  type ElevationPick,
  type LandCoverBlock,
  type RasterWindow,
  type SiteContextDocument,
  type SitePoint,
  type TerrainBlock,
} from "../src/terrain.js";
import { useCleanWireEnv } from "./helpers/wire.js";

useCleanWireEnv();

const degreesOf = (x: number): number => x / (Math.PI / 180);

// ------------------------------------------------------------- tile keys

describe("tile keys", () => {
  it("glo30 tile urls match the probe-verified names", () => {
    const url = glo30Url(49.291977, -117.183569);
    expect(url).toMatch(
      /Copernicus_DSM_COG_10_N49_00_W118_00_DEM\/Copernicus_DSM_COG_10_N49_00_W118_00_DEM\.tif$/,
    );
    expect(url.startsWith("https://copernicus-dem-30m.s3.eu-central-1.amazonaws.com/")).toBe(true);
  });

  it("glo30 tile keys floor both axes at exact integer degrees", () => {
    expect(glo30Url(49.0, -117.0)).toContain("N49_00_W117_00");
    expect(glo30Url(49.5, -117.000001)).toContain("N49_00_W118_00");
    expect(glo30Url(46.5, 8.3)).toContain("N46_00_E008_00");
    expect(glo30Url(-33.9, 18.4)).toContain("S34_00_E018_00");
  });

  it("worldcover tile urls match the probe-verified names", () => {
    const url = worldcoverUrl(49.291977, -117.183569);
    expect(url.endsWith("v200/2021/map/ESA_WorldCover_10m_2021_v200_N48W120_Map.tif")).toBe(true);

    expect(worldcoverUrl(48.0, -120.0)).toContain("N48W120");
    expect(worldcoverUrl(47.999999, -117.000001)).toContain("N45W120");
    expect(worldcoverUrl(46.5, 8.3)).toContain("N45E006");
  });

  it("normalizes longitude 180 and out-of-range longitudes to W180 rather than nonexistent E180", () => {
    expect(glo30Url(-16.5, 180)).toContain("S17_00_W180_00");
    expect(glo30Url(-16.5, 180)).not.toContain("E180");
    expect(worldcoverUrl(-16.5, 180)).toContain("S18W180");
    expect(worldcoverUrl(-16.5, 180)).not.toContain("E180");
    expect(glo30Url(10.2, -180.5)).toContain("N10_00_E179_00");
    expect(worldcoverUrl(10.2, 181.0)).toContain("N09W180");
  });
});

/** A 3×3 north-up window of z = base + gx·east + gy·north. */
function plane(eastGradient: number, northGradient: number, resM: number): number[][] {
  const z: number[][] = [];
  for (let row = 0; row < 3; row++) {
    const line: number[] = [];
    for (let col = 0; col < 3; col++) {
      const east = (col - 1) * resM;
      const north = (1 - row) * resM;
      line.push(1000.0 + eastGradient * east + northGradient * north);
    }
    z.push(line);
  }
  return z;
}

describe("hornSlopeAspect", () => {
  it("measures synthetic inclined planes", () => {
    // Rising to the east — downslope faces west.
    let [slope, aspect] = hornSlopeAspect(plane(0.2, 0.0, 30.0), 30.0, 30.0);
    expect(slope).toBeCloseTo(degreesOf(Math.atan(0.2)), 9);
    expect(aspect).toBeCloseTo(270.0, 9);

    // Rising to the north — downslope faces south.
    [slope, aspect] = hornSlopeAspect(plane(0.0, 0.35, 30.0), 30.0, 30.0);
    expect(slope).toBeCloseTo(degreesOf(Math.atan(0.35)), 9);
    expect(aspect).toBeCloseTo(180.0, 9);

    // Rising to the north-east — downslope faces south-west.
    [slope, aspect] = hornSlopeAspect(plane(0.1, 0.1, 30.0), 30.0, 30.0);
    expect(slope).toBeCloseTo(degreesOf(Math.atan(Math.hypot(0.1, 0.1))), 9);
    expect(aspect).toBeCloseTo(225.0, 9);
  });

  it("is zero on a flat plane", () => {
    const [slope] = hornSlopeAspect(plane(0.0, 0.0, 30.0), 30.0, 30.0);
    expect(slope).toBe(0.0);
  });

  it("uses anisotropic metre spacings", () => {
    const z = plane(0.2, 0.0, 30.0);
    const [steep] = hornSlopeAspect(z, 15.0, 30.0);
    const [shallow] = hornSlopeAspect(z, 30.0, 30.0);
    expect(steep).toBeCloseTo(degreesOf(Math.atan(0.4)), 9);
    expect(shallow).toBeCloseTo(degreesOf(Math.atan(0.2)), 9);
  });
});

describe("disc statistics", () => {
  it("disc membership follows the pixel-centre rule", () => {
    // At 240 m radius the two-step diagonals (~248.7 m) sit outside; the
    // two-step axials (~222 m) inside.
    const lats = Array.from({ length: 5 }, (_, i) => 0.002 - i * 0.001);
    const lons = Array.from({ length: 5 }, (_, j) => -0.002 + j * 0.001);
    const inside = discMask(lats, lons, 0.0, 0.0, 240.0);
    expect(inside.reduce((sum, bit) => sum + bit, 0)).toBe(13);
    expect(inside[2 * 5 + 2]).toBe(1);
    expect(inside[2 * 5 + 0]).toBe(1);
    // eslint-disable-next-line oxc/erasing-op
    expect(inside[0 * 5 + 2]).toBe(1);
    // eslint-disable-next-line oxc/erasing-op
    expect(inside[0 * 5 + 0]).toBe(0);
    expect(inside[1 * 5 + 4]).toBe(0);
  });

  it("percentile rank on a ramp", () => {
    const ramp = Float64Array.from({ length: 101 }, (_, i) => i);
    expect(percentileBelow(ramp, 50.0)).toBeCloseTo(50.0, 9);
    expect(percentileBelow(ramp, 200.0)).toBe(100.0);
    expect(percentileBelow(ramp, -5.0)).toBe(0.0);
    expect(percentileBelow(new Float64Array(40).fill(7.0), 7.0)).toBe(50.0);
  });
});

/**
 * A synthetic GLO-30-like window: elevation a pure ramp eastward, built
 * with the same equirectangular scaling the analysis uses.
 */
function rampWindow(
  spacingDeg = 0.0005,
  size = 61,
  latitude = 49.0,
  longitude = -117.0,
): { window: RasterWindow; lats: number[]; lons: number[] } {
  const half = Math.floor(size / 2);
  const lats = Array.from({ length: size }, (_, i) => latitude + (half - i) * spacingDeg);
  const lons = Array.from({ length: size }, (_, j) => longitude + (j - half) * spacingDeg);
  const values = new Float64Array(size * size);
  for (let i = 0; i < size; i++) {
    for (let j = 0; j < size; j++) {
      const eastM = (lons[j] - longitude) * mPerDegLon(latitude);
      values[i * size + j] = 1000.0 + 0.2 * eastM;
    }
  }
  return {
    window: { values, mask: new Uint8Array(size * size), rows: size, cols: size },
    lats,
    lons,
  };
}

describe("terrainFromWindow", () => {
  const site: SitePoint = { slug: "ramp", latitude: 49.0, longitude: -117.0 };

  it("analyses a synthetic ramp", () => {
    const { window, lats, lons } = rampWindow();

    const block = terrainFromWindow(window, lats, lons, site, [500, 1000]);

    expect(block.source).toBe("glo30");
    expect(block.elevationM).toBeCloseTo(1000.0, 6);
    expect(block.slopeDeg).toBeCloseTo(degreesOf(Math.atan(0.2)), 6);
    expect(block.aspectDeg).toBeCloseTo(270.0, 6);
    expect(block.relief.map((entry) => entry.radiusKm)).toEqual([0.5, 1.0]);
    const disc = block.relief[0];
    expect(disc.minM).toBeLessThan(1000.0);
    expect(disc.maxM).toBeGreaterThan(1000.0);
    // Whether the centre column counts as ties or "above" hangs on float
    // epsilon in the bilinear, worth a couple of percent on a disc this small.
    expect(Math.abs(disc.percentile - 50.0)).toBeLessThanOrEqual(3.0);
  });

  it("fails loudly when a disc is truncated by the window edge", () => {
    // The window reaches ~1095 m east-west of the site.
    const { window, lats, lons } = rampWindow();

    expect(discIsCovered(lats, lons, 49.0, -117.0, 1000.0)).toBe(true);
    expect(discIsCovered(lats, lons, 49.0, -117.0, 1200.0)).toBe(false);
    expect(() => terrainFromWindow(window, lats, lons, site, [1200])).toThrowError(
      /extends past the GLO-30 window edge/,
    );
  });

  it("fails loudly on nodata at the point", () => {
    const { window, lats, lons } = rampWindow();
    for (let i = 29; i < 32; i++) {
      for (let j = 29; j < 32; j++) {
        (window.mask as Uint8Array)[i * window.cols + j] = 1;
      }
    }

    expect(() => terrainFromWindow(window, lats, lons, site, [500])).toThrowError(
      /GLO-30 returned nodata/,
    );
  });
});

describe("classFractions", () => {
  it("sums to one and omits absent classes", () => {
    const values = [...Array(97).fill(10), ...Array(2).fill(30), 60];

    const fractions = classFractions(values);

    expect(fractions).toEqual({ treeCover: 0.97, grassland: 0.02, bareSparse: 0.01 });
    const total = Object.values(fractions).reduce((sum, f) => sum + f, 0);
    expect(total).toBeCloseTo(1.0, 9);
    expect(Object.keys(fractions)).toEqual(["treeCover", "grassland", "bareSparse"]);
  });

  it("omits traces that would publish as zero", () => {
    const values = [...Array(9999).fill(10), 80];
    const fractions = classFractions(values);
    expect(Object.keys(fractions)).toEqual(["treeCover"]);
    expect(fractions.treeCover).toBeCloseTo(0.9999, 9);
    expect(() => classFractions([...Array(9999).fill(10), 42])).toThrowError(/class code 42/);
  });

  it("excludes nodata from the denominator", () => {
    expect(classFractions([10, 10, 10, 0, 0, 80])).toEqual({ treeCover: 0.75, water: 0.25 });
    expect(() => classFractions(Array(9).fill(0))).toThrowError(/only nodata/);
  });

  it("treats an unknown land-cover code as a hard failure", () => {
    expect(() => classFractions([10, 42])).toThrowError(/class code 42/);
    expect(() => landCoverName(255)).toThrowError(/class code 255/);
  });
});

describe("landCoverFromWindow", () => {
  it("reads the launch pixel and discs", () => {
    const size = 41;
    const half = Math.floor(size / 2);
    const lats = Array.from({ length: size }, (_, i) => 49.0 + (half - i) * 0.0005);
    const lons = Array.from({ length: size }, (_, j) => -117.0 + (j - half) * 0.0005);
    const values = new Uint8Array(size * size).fill(10);
    values[half * size + half] = 30;
    const window: RasterWindow = { values, mask: null, rows: size, cols: size };

    const block = landCoverFromWindow(
      window,
      lats,
      lons,
      { slug: "clearing", latitude: 49.0, longitude: -117.0 },
      [500],
    );

    expect(block.source).toBe("worldcover2021");
    expect(block.atLaunch).toBe("grassland");
    const byClass = block.fractions[0].byClass;
    expect(Object.keys(byClass).sort()).toEqual(["grassland", "treeCover"]);
    expect(byClass.treeCover).toBeGreaterThan(0.9);
  });

  it("treats nodata at the launch as a hard failure", () => {
    const lats = Array.from({ length: 3 }, (_, i) => 49.0005 - i * 0.0005);
    const lons = Array.from({ length: 3 }, (_, j) => -117.0005 + j * 0.0005);
    const window: RasterWindow = { values: new Uint8Array(9), mask: null, rows: 3, cols: 3 };

    expect(() =>
      landCoverFromWindow(
        window,
        lats,
        lons,
        { slug: "void", latitude: 49.0, longitude: -117.0 },
        [100],
      ),
    ).toThrowError(/WorldCover returned nodata/);
  });

  it("rejects out-of-bounds columns rather than indexing into an adjacent row", () => {
    const lats = [49.001, 49.0, 48.999];
    const lons = [-117.001, -117.0, -116.999];
    const values = new Uint8Array(9).fill(10);
    const window: RasterWindow = { values, mask: null, rows: 3, cols: 3 };

    // row = 1 (interior), col = 3 (one past right edge): 1 * 3 + 3 = 6 would hit row 2 col 0 without bounds check.
    expect(() =>
      landCoverFromWindow(
        window,
        lats,
        lons,
        { slug: "east-outside", latitude: 49.0, longitude: -116.998 },
        [100],
      ),
    ).toThrowError(/outside the WorldCover window/);
    // row = 1 (interior), col = -1: 1 * 3 - 1 = 2 would hit row 0 col 2 without bounds check.
    expect(() =>
      landCoverFromWindow(
        window,
        lats,
        lons,
        { slug: "west-outside", latitude: 49.0, longitude: -117.002 },
        [100],
      ),
    ).toThrowError(/outside the WorldCover window/);
  });
});

const LIDARBC_RESPONSE = {
  objectIdFieldName: "OBJECTID",
  features: [
    {
      attributes: {
        OBJECTID: 300,
        filename: "bc_082f025_xli1m_utm11_2017.tif",
        maptile: "082f025",
        year: 2017,
        projection: "utm11",
        s3Url:
          "https://nrs.objectstore.gov.bc.ca/gdwuts/082/082f/2017/dem/bc_082f025_xli1m_utm11_2017.tif",
      },
    },
    {
      attributes: {
        OBJECTID: 301,
        filename: "bc_082f025_xli1m_utm11_2022.tif",
        maptile: "082f025",
        year: 2022,
        projection: "utm11",
        s3Url:
          "https://nrs.objectstore.gov.bc.ca/gdwuts/082/082f/2022/dem/bc_082f025_xli1m_utm11_2022.tif",
      },
    },
  ],
};

describe("lidarbcCandidates", () => {
  it("prefers the newest acquisition", () => {
    const urls = lidarbcCandidates(LIDARBC_RESPONSE);
    expect(urls.map((url) => url.split("/").pop())).toEqual([
      "bc_082f025_xli1m_utm11_2022.tif",
      "bc_082f025_xli1m_utm11_2017.tif",
    ]);
  });

  it("tolerates empty and incomplete responses", () => {
    expect(lidarbcCandidates({ features: [] })).toEqual([]);
    expect(lidarbcCandidates({})).toEqual([]);
    expect(lidarbcCandidates({ features: [{ attributes: { year: 2020 } }] })).toEqual([]);
  });
});

const SITES: SitePoint[] = [
  { slug: "dundee", latitude: 49.291977, longitude: -117.183569 },
  { slug: "erie", latitude: 49.204789, longitude: -117.406951 },
];

function terrainBlock(site: SitePoint): TerrainBlock {
  // Unrounded floats; dundee's aspect sits at the north wrap.
  const aspect = site.slug === "dundee" ? 359.7 : 236.4;
  const elevation = site.slug === "dundee" ? 1492.0666 : 1254.0666;
  return {
    source: "glo30",
    elevationM: elevation,
    slopeDeg: 18.3399,
    aspectDeg: aspect,
    relief: [
      { radiusKm: 1.0, minM: 895.5, maxM: 1665.9, percentile: 80.4 },
      { radiusKm: 3.0, minM: 713.4, maxM: 1916.1, percentile: 78.7 },
    ],
  };
}

function elevationBlock(site: SitePoint): ElevationPick | null {
  if (site.slug === "dundee") {
    return null;
  }
  return { source: "lidarbc", elevationM: 1245.7789 };
}

function landCoverBlock(): LandCoverBlock {
  return {
    source: "worldcover2021",
    atLaunch: "grassland",
    fractions: [
      {
        radiusKm: 1.0,
        byClass: { treeCover: 0.96994, grassland: 0.0291, bareSparse: 0.00096 },
      },
    ],
  };
}

interface CapturedBuild {
  document: SiteContextDocument;
  out: string[];
  err: string[];
}

async function builtDocument(
  sites: SitePoint[] = SITES,
  elevationOf: (site: SitePoint) => ElevationPick | null = elevationBlock,
): Promise<CapturedBuild> {
  const out: string[] = [];
  const err: string[] = [];
  const document = await buildDocument(sites, {
    terrainOf: terrainBlock,
    elevationOf,
    landCoverOf: landCoverBlock,
    generatedAt: "2026-08-10T08:00:00Z",
    log: (line) => out.push(line),
    warn: (line) => err.push(line),
  });
  return { document, out, err };
}

describe("buildDocument", () => {
  it("round-trips through the published contract", async () => {
    const { document, out, err } = await builtDocument();
    const path = join(mkdtempSync(join(tmpdir(), "terrain-")), "site-context.json");
    writeJson(path, roundDocument(document), { compact: false });
    const published = JSON.parse(readFileSync(path, "utf-8")) as SiteContextDocument;

    expect(parseSiteContext(published)).not.toBeNull();

    expect(published.schemaVersion).toBe(3);
    const dundee = published.sites.dundee;
    // The measured point echoes the catalogue verbatim — never rounded, so
    // the staleness test's exact equality holds.
    expect(dundee.point).toEqual({ latitude: 49.291977, longitude: -117.183569 });
    expect(dundee.terrain.elevationM).toBe(1492.1);
    expect(dundee.terrain.slopeDeg).toBe(18.3);
    expect(dundee.terrain.aspectDeg).toBe(0); // 359.7 wraps to 0
    expect(Number.isInteger(dundee.terrain.aspectDeg)).toBe(true);
    expect(dundee.terrain.relief[0]).toEqual({
      radiusKm: 1,
      minM: 896,
      maxM: 1666,
      percentile: 80,
    });
    expect(dundee.landCover.fractions[0].byClass).toEqual({
      treeCover: 0.97,
      grassland: 0.029,
      bareSparse: 0.001,
    });
    expect(dundee.elevation).toEqual({ source: "glo30", elevationM: 1492.1 });
    expect(published.sites.erie.elevation).toEqual({ source: "lidarbc", elevationM: 1245.8 });
    expect("bareEarth" in dundee).toBe(false);
    expect("bareEarth" in published.sites.erie).toBe(false);
    const stderr = err.join("\n");
    expect(stderr).toContain("WARN dundee");
    expect(stderr).toContain("falls back to the GLO-30 surface model");
    const stdout = out.join("\n");
    expect(stdout).toContain("dundee: 1492.1 m (glo30)");
    expect(stdout).toContain("erie: 1245.8 m (lidarbc)");
  });

  it("lists exactly the referenced sources", async () => {
    const { document } = await builtDocument();

    expect(document.sources.map((source) => source.id)).toEqual([
      "glo30",
      "lidarbc",
      "worldcover2021",
    ]);
    for (const source of document.sources) {
      expect(source).toEqual(SOURCES[source.id]);
    }
  });

  it("warns on a cross-source disagreement but does not fail", async () => {
    const { document, err } = await builtDocument([SITES[0]], () => ({
      source: "lidarbc",
      elevationM: 985.0,
    }));

    expect(document.sites.dundee.elevation.elevationM).toBe(985.0);
    const stderr = err.join("\n");
    expect(stderr).toContain("WARN dundee");
    expect(stderr).toContain("different terrain");
  });

  it("does not warn on a close cross-source agreement", async () => {
    const { err } = await builtDocument([SITES[1]]);
    expect(err).toEqual([]);
  });
});

describe("pickElevation", () => {
  it("prefers lidarbc, then mrdem, then defers", async () => {
    const lidarbc = ["https://example.test/tile-2022.tif", "https://example.test/tile-2017.tif"];

    expect(
      await pickElevation(async (url) => (url === lidarbc[0] ? 1245.7 : null), lidarbc),
    ).toEqual({ source: "lidarbc", elevationM: 1245.7 });

    expect(
      await pickElevation(async (url) => (url === lidarbc[1] ? 1246.2 : null), lidarbc),
    ).toEqual({ source: "lidarbc", elevationM: 1246.2 });

    expect(
      await pickElevation(async (url) => (url === MRDEM30_URL ? 1476.4 : null), lidarbc),
    ).toEqual({ source: "mrdem30", elevationM: 1476.4 });

    expect(await pickElevation(async () => null, lidarbc)).toBeNull();

    // probeMrdem: false skips MRDEM-30 completely for non-Canada coordinates.
    const probed: string[] = [];
    expect(
      await pickElevation(
        async (url) => {
          probed.push(url);
          return 1234;
        },
        [],
        { probeMrdem: false },
      ),
    ).toBeNull();
    expect(probed).toEqual([]);
  });
});

// ------------------------------------------------------------- tile stitching & domain guards

/** Synthetic COG tile backed by an analytical value function over (lat, lon). */
function syntheticGlo30Tile(
  latTile: number,
  lonTile: number,
  valueAt: (lat: number, lon: number) => number,
  { colsPerDeg = Math.abs(latTile) >= 50 ? 2400 : 3600 }: { colsPerDeg?: number } = {},
): CogDataset {
  const rowsPerDeg = 3600;
  const a = 1 / colsPerDeg;
  const e = -1 / rowsPerDeg;
  // Matches Copernicus GLO-30 PixelIsPoint shifted to pixel corners (glo30-dundee.json):
  // pixel (0, 0) centre is at (lonTile, latTile + 1), last row centre is at latTile + 1/3600.
  const c = lonTile - 0.5 * a;
  const f = latTile + 1 + 0.5 * -e;
  return {
    width: colsPerDeg,
    height: rowsPerDeg,
    transform: [a, 0, c, 0, e, f],
    nodata: null,
    epsg: 4326,
    async readWindow(col0, row0, cols, rows) {
      const out = new Float32Array(rows * cols);
      for (let r = 0; r < rows; r += 1) {
        const lat = f + (row0 + r + 0.5) * e;
        for (let col = 0; col < cols; col += 1) {
          const lon = c + (col0 + col + 0.5) * a;
          out[r * cols + col] = valueAt(lat, lon);
        }
      }
      return out;
    },
  };
}

function syntheticWorldCoverTile(
  latTile: number,
  lonTile: number,
  codeAt: (lat: number, lon: number) => number,
): CogDataset {
  // Use a coarser 1200 px/3° synthetic resolution (0.0025° ≈ 278 m) so 3 km
  // edge-stitching tests stay fast while preserving exact PixelIsArea geometry.
  const size = 1200;
  const a = 3 / size;
  const e = -3 / size;
  const c = lonTile;
  const f = latTile + 3;
  return {
    width: size,
    height: size,
    transform: [a, 0, c, 0, e, f],
    nodata: 0,
    epsg: 4326,
    async readWindow(col0, row0, cols, rows) {
      const out = new Uint8Array(rows * cols);
      for (let r = 0; r < rows; r += 1) {
        const lat = f + (row0 + r + 0.5) * e;
        for (let col = 0; col < cols; col += 1) {
          const lon = c + (col0 + col + 0.5) * a;
          out[r * cols + col] = codeAt(lat, lon);
        }
      }
      return out;
    },
  };
}

function parseGlo30Coords(url: string): [number, number] {
  const match = /Copernicus_DSM_COG_10_([NS])(\d{2})_00_([EW])(\d{3})_00_DEM/.exec(url);
  if (match === null) throw new Error(`unexpected GLO-30 url: ${url}`);
  const lat = (match[1] === "S" ? -1 : 1) * Number.parseInt(match[2]!, 10);
  const lon = (match[3] === "W" ? -1 : 1) * Number.parseInt(match[4]!, 10);
  return [lat, lon];
}

function parseWorldCoverCoords(url: string): [number, number] {
  const match = /ESA_WorldCover_10m_2021_v200_([NS])(\d{2})([EW])(\d{3})_Map\.tif$/.exec(url);
  if (match === null) throw new Error(`unexpected WorldCover url: ${url}`);
  const lat = (match[1] === "S" ? -1 : 1) * Number.parseInt(match[2]!, 10);
  const lon = (match[3] === "W" ? -1 : 1) * Number.parseInt(match[4]!, 10);
  return [lat, lon];
}

describe("stitchedCogWindow", () => {
  it("stitches 2 neighboring 1° GLO-30 tiles across an east-west tile edge", async () => {
    const site: SitePoint = { slug: "meridian-launch", latitude: 49.5, longitude: -117.0 };
    const opened: string[] = [];
    const rampAt = (_lat: number, lon: number) =>
      1200.0 + 0.15 * (lon - site.longitude) * mPerDegLon(site.latitude);

    const { window, lats, lons } = await stitchedCogWindow(
      glo30Url,
      1,
      async (url) => {
        opened.push(url);
        const [latTile, lonTile] = parseGlo30Coords(url);
        return syntheticGlo30Tile(latTile, lonTile, rampAt);
      },
      site.latitude,
      site.longitude,
      10_200,
    );

    expect(opened).toHaveLength(2);
    expect(opened.map(parseGlo30Coords).sort((a, b) => a[0] - b[0] || a[1] - b[1])).toEqual([
      [49, -118],
      [49, -117],
    ]);
    const block = terrainFromWindow(window, lats, lons, site);
    expect(block.elevationM).toBeCloseTo(1200.0, 2);
    expect(block.slopeDeg).toBeCloseTo(degreesOf(Math.atan(0.15)), 2);
    expect(block.aspectDeg).toBeCloseTo(270.0, 2);
    expect(block.relief.map((entry) => entry.radiusKm)).toEqual([1, 3, 10]);
    for (const disc of block.relief) {
      expect(Math.abs(disc.percentile - 50.0)).toBeLessThan(1.0);
    }
  });

  it("stitches all 4 neighboring 1° GLO-30 tiles at a 4-tile corner", async () => {
    const site: SitePoint = { slug: "four-corners", latitude: 49.0, longitude: -117.0 };
    const opened: string[] = [];
    const planeAt = (lat: number, lon: number) =>
      1500.0 +
      0.1 * (lon - site.longitude) * mPerDegLon(site.latitude) +
      0.1 * (lat - site.latitude) * 111_132.0;

    const { window, lats, lons } = await stitchedCogWindow(
      glo30Url,
      1,
      async (url) => {
        opened.push(url);
        const [latTile, lonTile] = parseGlo30Coords(url);
        return syntheticGlo30Tile(latTile, lonTile, planeAt);
      },
      site.latitude,
      site.longitude,
      10_200,
    );

    expect(opened).toHaveLength(4);
    expect(window.mask).toBeNull();
    const block = terrainFromWindow(window, lats, lons, site);
    expect(block.elevationM).toBeCloseTo(1500.0, 2);
    expect(block.slopeDeg).toBeCloseTo(degreesOf(Math.atan(Math.hypot(0.1, 0.1))), 2);
    expect(block.aspectDeg).toBeCloseTo(225.0, 2);
    expect(block.relief).toHaveLength(3);
    expect(Math.abs(block.relief[2]!.percentile - 50.0)).toBeLessThan(1.0);
  });

  it("stitches across the 50°N GLO-30 longitude-resolution change (3600 px vs 2400 px)", async () => {
    const site: SitePoint = { slug: "parallel-50", latitude: 50.0, longitude: -117.5 };
    const opened: string[] = [];
    const rampAt = (lat: number, _lon: number) => 1000.0 + 0.12 * (lat - site.latitude) * 111_132.0;

    const { window, lats, lons } = await stitchedCogWindow(
      glo30Url,
      1,
      async (url) => {
        opened.push(url);
        const [latTile, lonTile] = parseGlo30Coords(url);
        return syntheticGlo30Tile(latTile, lonTile, rampAt);
      },
      site.latitude,
      site.longitude,
      10_200,
    );

    expect(opened).toHaveLength(2);
    expect(window.mask).toBeNull();
    const block = terrainFromWindow(window, lats, lons, site);
    expect(block.elevationM).toBeCloseTo(1000.0, 2);
    expect(block.slopeDeg).toBeCloseTo(degreesOf(Math.atan(0.12)), 2);
    expect(block.aspectDeg).toBeCloseTo(180.0, 2);
    expect(Math.abs(block.relief[2]!.percentile - 50.0)).toBeLessThan(1.0);
  });

  it("stitches 2 neighboring 3° WorldCover tiles across a 3° edge", async () => {
    const site: SitePoint = { slug: "border-meadow", latitude: 48.0, longitude: -118.5 };
    const opened: string[] = [];
    const { window, lats, lons } = await stitchedCogWindow(
      worldcoverUrl,
      3,
      async (url) => {
        opened.push(url);
        const [latTile, lonTile] = parseWorldCoverCoords(url);
        // North of 48°N (N48W120): grassland (30); south of 48°N (N45W120): treeCover (10).
        return syntheticWorldCoverTile(latTile, lonTile, (lat) => (lat >= 48.0 ? 30 : 10));
      },
      site.latitude,
      site.longitude,
      3_100,
    );

    expect(opened).toHaveLength(2);
    expect(opened.map(parseWorldCoverCoords).sort()).toEqual([
      [45, -120],
      [48, -120],
    ]);
    const block = landCoverFromWindow(window, lats, lons, site);
    expect(block.fractions).toHaveLength(2);
    const r3 = block.fractions[1]!.byClass;
    expect(Object.keys(r3).sort()).toEqual(["grassland", "treeCover"]);
    expect(r3.grassland).toBeGreaterThan(0.45);
    expect(r3.grassland).toBeLessThan(0.55);
    expect(r3.treeCover).toBeGreaterThan(0.45);
    expect(r3.treeCover).toBeLessThan(0.55);
  });

  it("detects real HTTP 404 from geotiff's custom client as a missing ocean tile and rethrows 500", async () => {
    let seenSignal: AbortSignal | undefined;
    let cancelledBodies = 0;
    const httpFetch = (status: number) => async (_url: string, init?: { signal?: AbortSignal }) => {
      seenSignal = init?.signal;
      return {
        status,
        headers: new Headers(),
        body: {
          cancel: async () => {
            cancelledBodies += 1;
          },
        },
        arrayBuffer: async () => new ArrayBuffer(0),
      };
    };

    let thrown: unknown;
    try {
      await openCog("https://example.test/ocean.tif", httpFetch(404));
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(CogHttpError);
    expect((thrown as CogHttpError).status).toBe(404);
    expect(seenSignal).toBeInstanceOf(AbortSignal);
    expect(cancelledBodies).toBe(1);

    // Coastal site straddling an ocean tile: openCog returning real HTTP 404 is skipped cleanly.
    const site: SitePoint = { slug: "coast", latitude: 49.5, longitude: -117.0 };
    const anchorUrl = glo30Url(site.latitude, site.longitude);
    const { window } = await stitchedCogWindow(
      glo30Url,
      1,
      async (url) => {
        if (url === anchorUrl) {
          const [latTile, lonTile] = parseGlo30Coords(url);
          return syntheticGlo30Tile(latTile, lonTile, () => 200);
        }
        return openCog(url, httpFetch(404));
      },
      site.latitude,
      site.longitude,
      10_200,
    );
    expect(window.mask).not.toBeNull();

    // Non-404 (e.g. HTTP 500) through real openCog must NOT be treated as a missing ocean tile.
    await expect(
      stitchedCogWindow(
        glo30Url,
        1,
        async (url) => {
          if (url === anchorUrl) {
            const [latTile, lonTile] = parseGlo30Coords(url);
            return syntheticGlo30Tile(latTile, lonTile, () => 200);
          }
          return openCog(url, httpFetch(500));
        },
        site.latitude,
        site.longitude,
        10_200,
      ),
    ).rejects.toBeInstanceOf(CogHttpError);
  });

  it("keeps edge rows and columns when a same-scale neighbor tile is sub-pixel misaligned", async () => {
    const site: SitePoint = { slug: "shifted-seam", latitude: 49.5, longitude: -117.0 };
    const anchorUrl = glo30Url(site.latitude, site.longitude);
    const { window } = await stitchedCogWindow(
      glo30Url,
      1,
      async (url) => {
        const [latTile, lonTile] = parseGlo30Coords(url);
        const base = syntheticGlo30Tile(latTile, lonTile, () => 1000);
        if (url === anchorUrl) return base;
        // Shift neighbor origin by half a pixel while keeping identical pixel scale.
        const [a, b, c, d, e, f] = base.transform;
        return {
          ...base,
          transform: [a, b, c + 0.5 * a, d, e, f + 0.5 * e] as const,
        };
      },
      site.latitude,
      site.longitude,
      2_000,
    );
    // No seam pixels should be dropped into nodata.
    expect(window.mask).toBeNull();
  });
});

describe("Canada-only elevation domain guards", () => {
  it("identifies BC and Canada bounds and skips LidarBC / MRDEM-30 outside them", async () => {
    expect(isWithinBcBounds(49.29, -117.18)).toBe(true);
    expect(isWithinCanadaBounds(49.29, -117.18)).toBe(true);
    expect(isWithinBcBounds(45.92, 6.87)).toBe(false);
    expect(isWithinCanadaBounds(45.92, 6.87)).toBe(false);
    expect(isWithinBcBounds(45.5, -73.5)).toBe(false); // Montreal: in Canada, outside BC
    expect(isWithinCanadaBounds(45.5, -73.5)).toBe(true);

    // Outside BC: lidarbcUrls returns [] without issuing any HTTP request.
    let httpCalls = 0;
    const urls = await lidarbcUrls(45.92, 6.87, async () => {
      httpCalls += 1;
      throw new Error("should not fetch LidarBC outside BC");
    });
    expect(urls).toEqual([]);
    expect(httpCalls).toBe(0);

    // End-to-end generate() for a European site (Chamonix) never touches LidarBC or MRDEM-30.
    const openedUrls: string[] = [];
    const outputPath = join(mkdtempSync(join(tmpdir(), "terrain-global-")), "site-context.json");
    const code = await generate(
      [{ slug: "chamonix", latitude: 45.92, longitude: 6.87 }],
      outputPath,
      {
        fetch: async () => {
          httpCalls += 1;
          throw new Error("should not query LidarBC for Chamonix");
        },
        openDataset: async (url) => {
          openedUrls.push(url);
          if (url.includes("Copernicus_DSM")) {
            const [latTile, lonTile] = parseGlo30Coords(url);
            return syntheticGlo30Tile(latTile, lonTile, () => 2525.0);
          }
          if (url.includes("ESA_WorldCover")) {
            const [latTile, lonTile] = parseWorldCoverCoords(url);
            return syntheticWorldCoverTile(latTile, lonTile, () => 60);
          }
          throw new Error(`unexpected dataset probe for Chamonix: ${url}`);
        },
        generatedAt: "2026-08-10T08:00:00Z",
        log: () => {},
        warn: () => {},
      },
    );

    expect(code).toBe(0);
    expect(httpCalls).toBe(0);
    expect(openedUrls.some((url) => url.includes("mrdem"))).toBe(false);
    const written = JSON.parse(readFileSync(outputPath, "utf-8")) as SiteContextDocument;
    expect(parseSiteContext(written)).not.toBeNull();
    expect(written.sites.chamonix!.elevation).toEqual({ source: "glo30", elevationM: 2525 });
  });
});
