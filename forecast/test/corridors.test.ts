import { describe, expect, it } from "vitest";
import {
  CORRIDORS_SCHEMA_VERSION,
  CORRIDOR_SLAB_FILENAME,
  CORRIDOR_SLAB_SCHEMA_VERSION,
  buildCorridorSlab,
  corridorSampleTargets,
  corridorSlabPath,
  deriveCorridorBlhAndWStar,
  generateCorridorLattice,
  mergeCorridors,
  parseCorridors,
  slabIndex,
  type CorridorDefinition,
} from "../src/corridors.js";
import { deriveSiteForecast } from "../src/derive.js";

const PRAIRIES: CorridorDefinition = {
  slug: "ab-sk-prairies",
  name: "Alberta-Saskatchewan Prairie Corridor",
  bounds: [-114.5, 49.0, -104.5, 54.0],
  spacingKm: 45,
};

const KOOTENAYS: CorridorDefinition = {
  slug: "bc-kootenays",
  name: "BC Kootenays",
  bounds: [-118.0, 49.0, -116.0, 50.5],
  spacingKm: 30,
};

describe("parseCorridors", () => {
  it("parses a valid corridors.json document from text or object", () => {
    const doc = { schemaVersion: CORRIDORS_SCHEMA_VERSION, corridors: [PRAIRIES] };
    expect(parseCorridors(JSON.stringify(doc))).toEqual([PRAIRIES]);
    expect(parseCorridors(doc)).toEqual([PRAIRIES]);
  });

  it("rejects wrong or missing schemaVersion", () => {
    expect(() => parseCorridors({ schemaVersion: 2, corridors: [PRAIRIES] })).toThrow(
      /schemaVersion 2/,
    );
    expect(() => parseCorridors({ corridors: [PRAIRIES] })).toThrow(/schemaVersion undefined/);
  });

  it("rejects empty corridors list, unknown fields, missing fields, and duplicate slugs", () => {
    expect(() => parseCorridors({ schemaVersion: 1, corridors: [] })).toThrow(/lists no corridors/);
    expect(() =>
      parseCorridors({
        schemaVersion: 1,
        corridors: [{ ...PRAIRIES, extra: true }],
      }),
    ).toThrow(/unknown fields extra/);
    expect(() =>
      parseCorridors({
        schemaVersion: 1,
        corridors: [{ slug: "only-slug" }],
      }),
    ).toThrow(/missing name, bounds, spacingKm/);
    expect(() =>
      parseCorridors({
        schemaVersion: 1,
        corridors: [PRAIRIES, PRAIRIES],
      }),
    ).toThrow(/duplicate corridor slug 'ab-sk-prairies'/);
  });

  it("rejects invalid slugs, inverted or out-of-range bounds, and non-positive spacingKm", () => {
    expect(() =>
      parseCorridors({
        schemaVersion: 1,
        corridors: [{ ...PRAIRIES, slug: "Bad Slug" }],
      }),
    ).toThrow(/corridors contract/);
    expect(() =>
      parseCorridors({
        schemaVersion: 1,
        corridors: [{ ...PRAIRIES, bounds: [-104.5, 49.0, -114.5, 54.0] }],
      }),
    ).toThrow(/west must be <= east/);
    expect(() =>
      parseCorridors({
        schemaVersion: 1,
        corridors: [{ ...PRAIRIES, bounds: [-114.5, 54.0, -104.5, 49.0] }],
      }),
    ).toThrow(/south must be <= north/);
    expect(() =>
      parseCorridors({
        schemaVersion: 1,
        corridors: [{ ...PRAIRIES, bounds: [-200, 49.0, -104.5, 54.0] }],
      }),
    ).toThrow(/corridors contract/);
    expect(() =>
      parseCorridors({
        schemaVersion: 1,
        corridors: [{ ...PRAIRIES, spacingKm: 0 }],
      }),
    ).toThrow(/corridors contract/);
    expect(() =>
      parseCorridors({
        schemaVersion: 1,
        corridors: [{ ...PRAIRIES, spacingKm: -10 }],
      }),
    ).toThrow(/corridors contract/);
  });
});

describe("mergeCorridors", () => {
  it("merges multiple catalogues deterministically sorted by slug and deduplicates identical entries", () => {
    const merged = mergeCorridors([[PRAIRIES], [KOOTENAYS, PRAIRIES]]);
    expect(merged).toEqual([PRAIRIES, KOOTENAYS]);
  });

  it("throws on conflicting definitions for the same slug", () => {
    expect(() => mergeCorridors([[PRAIRIES], [{ ...PRAIRIES, spacingKm: 30 }]])).toThrow(
      /conflicting definitions for corridor 'ab-sk-prairies'/,
    );
    expect(() =>
      mergeCorridors([[PRAIRIES], [{ ...PRAIRIES, bounds: [-115, 49.0, -104.5, 54.0] }]]),
    ).toThrow(/conflicting definitions for corridor 'ab-sk-prairies'/);
  });
});

describe("generateCorridorLattice", () => {
  it("generates deterministic points rounded to 3 decimals within bounds", () => {
    const first = generateCorridorLattice([PRAIRIES]);
    const second = generateCorridorLattice([PRAIRIES]);
    expect(first).toEqual(second);
    expect(first.length).toBeGreaterThan(100);

    const [west, south, east, north] = PRAIRIES.bounds;
    for (const point of first) {
      expect(point.corridor).toBe(PRAIRIES.slug);
      expect(point.lat).toBeGreaterThanOrEqual(south);
      expect(point.lat).toBeLessThanOrEqual(north);
      expect(point.lon).toBeGreaterThanOrEqual(west);
      expect(point.lon).toBeLessThanOrEqual(east);
      expect(Object.is(point.lat, -0)).toBe(false);
      expect(Object.is(point.lon, -0)).toBe(false);
      expect(Math.round(point.lat * 1000) / 1000).toBe(point.lat);
      expect(Math.round(point.lon * 1000) / 1000).toBe(point.lon);
    }
  });

  it("accounts for cos(lat) in longitude spacing so cells stay roughly square in km", () => {
    const equator: CorridorDefinition = {
      slug: "equator",
      name: "Equator Strip",
      bounds: [0, 0, 10, 0],
      spacingKm: 50,
    };
    const highLat: CorridorDefinition = {
      slug: "north-60",
      name: "60N Strip",
      bounds: [0, 60, 10, 60],
      spacingKm: 50,
    };

    const eqPoints = generateCorridorLattice([equator]);
    const hiPoints = generateCorridorLattice([highLat]);

    // At 60N, cos(60 deg) = 0.5, so the same 10-degree longitude span is half
    // as wide in km and needs roughly half as many longitude columns.
    expect(hiPoints.length).toBeLessThan(eqPoints.length);
    const ratio = (hiPoints.length - 1) / (eqPoints.length - 1);
    expect(ratio).toBeCloseTo(0.5, 1);

    // Check physical km spacing between adjacent points on both rows.
    const eqStepKm = (eqPoints[1]!.lon - eqPoints[0]!.lon) * 111.32;
    const hiStepKm =
      (hiPoints[1]!.lon - hiPoints[0]!.lon) * 111.32 * Math.cos((60 * Math.PI) / 180);
    expect(eqStepKm).toBeGreaterThan(40);
    expect(eqStepKm).toBeLessThan(60);
    expect(hiStepKm).toBeGreaterThan(40);
    expect(hiStepKm).toBeLessThan(60);
  });

  it("handles point corridors, narrow strips, and polar latitudes cleanly", () => {
    const single = generateCorridorLattice([
      {
        slug: "point",
        name: "Point",
        bounds: [-117.1234, 49.5678, -117.1234, 49.5678],
        spacingKm: 45,
      },
    ]);
    expect(single).toEqual([{ corridor: "point", lat: 49.568, lon: -117.123 }]);

    const narrow = generateCorridorLattice([
      { slug: "narrow", name: "Narrow", bounds: [-117.05, 49.0, -116.95, 49.05], spacingKm: 45 },
    ]);
    expect(narrow).toEqual([{ corridor: "narrow", lat: 49.025, lon: -117 }]);

    const pole = generateCorridorLattice([
      { slug: "pole", name: "North Pole", bounds: [-10, 90, 10, 90], spacingKm: 50 },
    ]);
    expect(pole).toEqual([{ corridor: "pole", lat: 90, lon: 0 }]);
  });

  it("assigns collision-free sample target slugs carrying the # delimiter", () => {
    const targets = corridorSampleTargets([KOOTENAYS]);
    expect(targets.length).toBeGreaterThan(0);
    for (const target of targets) {
      expect(target.slug).toMatch(/^corridor#\d+$/);
      expect(target.latitude).toBe(target.lat);
      expect(target.longitude).toBe(target.lon);
    }
  });
});

describe("deriveCorridorBlhAndWStar", () => {
  const levels = [
    { pressureHpa: 900, heightM: 1000, temperatureC: 19.0 },
    { pressureHpa: 850, heightM: 1500, temperatureC: 14.5 },
    { pressureHpa: 800, heightM: 2000, temperatureC: 10.5 },
    { pressureHpa: 700, heightM: 3100, temperatureC: 3.5 },
  ];

  it("prefers model pblHeightM for blhM while matching deriveSiteForecast for wStarMs", () => {
    const siteForecast = deriveSiteForecast(
      {
        generatedAt: "2026-08-08T18:00:00Z",
        referenceTime: "2026-08-08T12:00:00Z",
        latitude: 49.3,
        longitude: -117.2,
        modelElevationM: 800,
        siteId: "dundee",
        siteName: "Dundee",
        hours: [
          {
            validAt: "2026-08-08T19:00:00Z",
            seaLevelPressureHpa: 1015,
            temperatureC: 23.0,
            dewPointDepressionC: 12.0,
            windSpeedMps: 4.0,
            windDirectionDeg: 220,
            cloudCoverPercent: 20,
            precipitationMm: 0,
            sensibleHeatFluxWm2: 240,
            latentHeatFluxWm2: 90,
            pblHeightM: 1650,
            levels: levels.map((level) => ({
              ...level,
              dewPointDepressionC: 10,
              windSpeedMps: 6,
              windDirectionDeg: 240,
            })),
          },
        ],
      },
      "hrdps-continental",
      { precipitation: "windowMeanRate" },
    );

    const derived = deriveCorridorBlhAndWStar({
      elevationM: 800,
      pblHeightM: 1650,
      temp2mC: 23.0,
      seaLevelPressureHpa: 1015,
      sensibleHeatFluxWm2: 240,
      latentHeatFluxWm2: 90,
      levels,
    });

    expect(derived.blhM).toBe(1650);
    expect(derived.wStarMs).toBeCloseTo(
      siteForecast.hours[0]!.derived.thermalVelocityMps as number,
      9,
    );
    expect(derived.wStarMs!).toBeGreaterThan(1.5);
  });

  it("falls back to parcel-derived boundary-layer depth when pblHeightM is absent", () => {
    const derived = deriveCorridorBlhAndWStar({
      elevationM: 800,
      temp2mC: 23.0,
      seaLevelPressureHpa: 1015,
      sensibleHeatFluxWm2: 240,
      latentHeatFluxWm2: 90,
      levels,
    });
    expect(derived.blhM).not.toBeNull();
    expect(derived.blhM!).toBeGreaterThan(1000);
    expect(derived.wStarMs!).toBeGreaterThan(1.5);
  });

  it("falls back to pblHeightM + seaLevelPressureHpa when no pressure levels sit above terrain", () => {
    const derived = deriveCorridorBlhAndWStar({
      elevationM: 3500,
      pblHeightM: 1200,
      temp2mC: 12.0,
      seaLevelPressureHpa: 1018,
      sensibleHeatFluxWm2: 200,
      latentHeatFluxWm2: 50,
      levels, // all levels are below 3500 m
    });
    expect(derived.blhM).toBe(1200);
    expect(derived.wStarMs).not.toBeNull();
    expect(derived.wStarMs!).toBeGreaterThan(1.0);
  });

  it("yields wStarMs = 0 during negative heat flux or surface inversion and null when inputs are missing", () => {
    const night = deriveCorridorBlhAndWStar({
      elevationM: 800,
      pblHeightM: 150,
      temp2mC: 10.0,
      seaLevelPressureHpa: 1015,
      sensibleHeatFluxWm2: -25,
      latentHeatFluxWm2: -5,
      levels,
    });
    expect(night.blhM).toBe(150);
    expect(night.wStarMs).toBe(0);

    const missing = deriveCorridorBlhAndWStar({
      elevationM: null,
      temp2mC: 15,
    });
    expect(missing).toEqual({ blhM: null, wStarMs: null });
  });
});

describe("buildCorridorSlab", () => {
  it("quantizes fields to contract precision, sorts validTimes, indexes row-major, and drops empty corridors/fields", () => {
    const slab = buildCorridorSlab({
      model: "hrrr-conus",
      run: "2026-08-08T12:00:00Z",
      generatedAt: "2026-08-08T13:05:00Z",
      // Deliberately out of order to verify chronological sorting + sample permutation.
      validTimes: ["2026-08-08T14:00:00Z", "2026-08-08T13:00:00Z"],
      corridors: [PRAIRIES, KOOTENAYS],
      points: [
        { corridor: PRAIRIES.slug, lat: 49.0004, lon: -114.5004, elevationM: 1123.46 },
        { corridor: PRAIRIES.slug, lat: 49.4166, lon: -113.8752, elevationM: null },
      ],
      samples: [
        [
          {
            blhM: 2145.6,
            wStarMs: 2.34,
            temp2mC: 24.16,
            dewpoint2mC: 8.24,
            wind10mKmh: 18.74,
            wind10mDirDeg: 359.7,
            gust10mKmh: 31.26,
            wind850Kmh: 28.44,
            wind850DirDeg: -0.2,
            wind700Kmh: 41.86,
            wind700DirDeg: 270.4,
            cloudCoverPct: 104.2,
            precipMm: 0.126,
            capeJkg: 540.6,
            pm25Ugm3: 12.36,
            aod550: 0.236,
          },
          {
            blhM: 1410.4,
            wStarMs: 1.56,
            temp2mC: 21.04,
            dewpoint2mC: 7.56,
            wind10mKmh: 14.04,
            wind10mDirDeg: 180.4,
            gust10mKmh: null,
            wind850Kmh: 22.14,
            wind850DirDeg: 225.2,
            wind700Kmh: 35.14,
            wind700DirDeg: 260.1,
            cloudCoverPct: -2.0,
            precipMm: -0.001,
            capeJkg: 0,
            pm25Ugm3: 8.14,
            aod550: 0.114,
          },
        ],
        [
          {
            blhM: null,
            wStarMs: Number.NaN,
            temp2mC: 23.5,
            dewpoint2mC: 9.0,
            wind10mKmh: 12.0,
            wind10mDirDeg: 90.0,
            cloudCoverPct: 45.4,
            precipMm: 1.254,
            capeJkg: 210.2,
            pm25Ugm3: null,
            aod550: null,
          },
          {
            blhM: 980.2,
            wStarMs: 0.85,
            temp2mC: 19.2,
            dewpoint2mC: 8.1,
            wind10mKmh: 9.5,
            wind10mDirDeg: 135.0,
            cloudCoverPct: 12.6,
            precipMm: 0.0,
            capeJkg: null,
            pm25Ugm3: 4.5,
            aod550: 0.05,
          },
        ],
      ],
    });

    expect(slab).not.toBeNull();
    expect(slab!.schemaVersion).toBe(CORRIDOR_SLAB_SCHEMA_VERSION);
    expect(slab!.model).toBe("hrrr-conus");
    expect(slab!.run).toBe("2026-08-08T12:00:00Z");
    expect(slab!.generatedAt).toBe("2026-08-08T13:05:00Z");
    expect(slab!.validTimes).toEqual(["2026-08-08T13:00:00Z", "2026-08-08T14:00:00Z"]);
    // KOOTENAYS had 0 in-domain points, so it is omitted from corridors[].
    expect(slab!.corridors).toEqual([
      {
        slug: PRAIRIES.slug,
        name: PRAIRIES.name,
        spacingKm: PRAIRIES.spacingKm,
        bounds: PRAIRIES.bounds,
        pointCount: 2,
      },
    ]);
    expect(slab!.points).toEqual([
      { corridor: PRAIRIES.slug, lat: 49, lon: -114.5, elevationM: 1123.5 },
      { corridor: PRAIRIES.slug, lat: 49.417, lon: -113.875, elevationM: null },
    ]);

    const T = slab!.validTimes.length;
    // Point 0, time 0 (13Z — originally index 1)
    expect(slab!.fields.blhM![slabIndex(0, 0, T)]).toBe(1410);
    expect(slab!.fields.wStarMs![slabIndex(0, 0, T)]).toBe(1.6);
    expect(slab!.fields.cloudCoverPct![slabIndex(0, 0, T)]).toBe(0);
    expect(slab!.fields.precipMm![slabIndex(0, 0, T)]).toBe(0);
    expect(slab!.fields.gust10mKmh![slabIndex(0, 0, T)]).toBeNull();

    // Point 0, time 1 (14Z — originally index 0)
    expect(slab!.fields.blhM![slabIndex(0, 1, T)]).toBe(2146);
    expect(slab!.fields.wStarMs![slabIndex(0, 1, T)]).toBe(2.3);
    expect(slab!.fields.temp2mC![slabIndex(0, 1, T)]).toBe(24.2);
    expect(slab!.fields.dewpoint2mC![slabIndex(0, 1, T)]).toBe(8.2);
    expect(slab!.fields.wind10mKmh![slabIndex(0, 1, T)]).toBe(18.7);
    expect(slab!.fields.wind10mDirDeg![slabIndex(0, 1, T)]).toBe(0); // 359.7 -> 360 -> 0
    expect(slab!.fields.gust10mKmh![slabIndex(0, 1, T)]).toBe(31.3);
    expect(slab!.fields.wind850Kmh![slabIndex(0, 1, T)]).toBe(28.4);
    expect(slab!.fields.wind850DirDeg![slabIndex(0, 1, T)]).toBe(0); // -0.2 -> 0
    expect(slab!.fields.wind700Kmh![slabIndex(0, 1, T)]).toBe(41.9);
    expect(slab!.fields.wind700DirDeg![slabIndex(0, 1, T)]).toBe(270);
    expect(slab!.fields.cloudCoverPct![slabIndex(0, 1, T)]).toBe(100); // clamped
    expect(slab!.fields.precipMm![slabIndex(0, 1, T)]).toBe(0.13);
    expect(slab!.fields.capeJkg![slabIndex(0, 1, T)]).toBe(541);
    expect(slab!.fields.pm25Ugm3![slabIndex(0, 1, T)]).toBe(12.4);
    expect(slab!.fields.aod550![slabIndex(0, 1, T)]).toBe(0.24);

    // Point 1, time 1 (14Z): NaN became null
    expect(slab!.fields.blhM![slabIndex(1, 1, T)]).toBeNull();
    expect(slab!.fields.wStarMs![slabIndex(1, 1, T)]).toBeNull();
    expect(slab!.fields.precipMm![slabIndex(1, 1, T)]).toBe(1.25);
  });

  it("omits fields that are all null and returns null when no points fall in domain", () => {
    const smokeOnly = buildCorridorSlab({
      model: "raqdps",
      run: "2026-08-08T12:00:00Z",
      generatedAt: "2026-08-08T13:05:00Z",
      validTimes: ["2026-08-08T13:00:00Z"],
      corridors: [PRAIRIES],
      points: [{ corridor: PRAIRIES.slug, lat: 50, lon: -110, elevationM: null }],
      samples: [[{ pm25Ugm3: 18.44 }]],
    });
    expect(Object.keys(smokeOnly!.fields)).toEqual(["pm25Ugm3"]);
    expect(smokeOnly!.fields.pm25Ugm3).toEqual([18.4]);

    expect(
      buildCorridorSlab({
        model: "hrdps-west",
        run: "2026-08-08T12:00:00Z",
        generatedAt: "2026-08-08T13:05:00Z",
        validTimes: ["2026-08-08T13:00:00Z"],
        corridors: [PRAIRIES],
        points: [],
        samples: [],
      }),
    ).toBeNull();
  });

  it("builds root-relative slab keys consistently", () => {
    expect(corridorSlabPath("hrrr-conus")).toBe(`hrrr-conus/${CORRIDOR_SLAB_FILENAME}`);
  });
});
