import { describe, expect, it } from "vitest";
import {
  buildLegendGradientCss,
  buildObservationTileUrl,
  buildPgLaunchesTileUrl,
  buildRasterTileUrl,
  buildWindVectorTileUrl,
  findClosestForecastFrame,
  formatObservationDateUtc,
  formatTileDateUtc,
  formatTileTimeUtc,
  isDailyRasterLayer,
  pickLegendStops,
  rgbaToCss,
} from "../src/tiles.js";
import type { ForecastAvailability, LayerLegend, PartnerTileSession } from "../src/types.js";

const SIGNED_QUERY =
  "Policy=eyJTdGF0ZW1lbnQiOlt7fV19__&Signature=sig~abc-123_&Key-Pair-Id=APKAEXAMPLE";

const TILE_SESSION: PartnerTileSession = {
  serverTime: 1797994800,
  expiresAt: 1797996600,
  refreshAfterSeconds: 900,
  tileOrigin: "https://edge3.skysight.io",
  authorizationQuery: SIGNED_QUERY,
  satelliteStatusUrl: `https://edge3.skysight.io/satellite/status?${SIGNED_QUERY}`,
  tileTemplates: {
    pgLaunches: `https://edge3.skysight.io/vector/v1/skysight/{date}/{time}/pg-launches/{pgArea}/{z}/{x}/{y}?${SIGNED_QUERY}`,
    windVectors: `https://edge3.skysight.io/vector/v1/{model}/{date}/{time}/{style}/{z}/{x}/{y}?${SIGNED_QUERY}`,
    raster: `https://edge3.skysight.io/raster/v1/global/{date}/{time}/{style}/{z}/{x}/{y}?${SIGNED_QUERY}`,
    rasterModel: `https://edge3.skysight.io/raster/v1/{model}/{date}/{time}/{style}/{z}/{x}/{y}?${SIGNED_QUERY}`,
    rasterDaily: `https://edge3.skysight.io/raster/v1/global/{date}/{style}/{z}/{x}/{y}?${SIGNED_QUERY}`,
    rasterDailyModel: `https://edge3.skysight.io/raster/v1/{model}/{date}/{style}/{z}/{x}/{y}?${SIGNED_QUERY}`,
    satellite: `https://edge3.skysight.io/satellite/tiles/{z}/{x}/{y}?date={date}&${SIGNED_QUERY}`,
    radar: `https://edge3.skysight.io/satellite/radar/{z}/{x}/{y}?date={date}&${SIGNED_QUERY}`,
    lightning: `https://edge3.skysight.io/satellite/lightning/{z}/{x}/{y}?date={date}&${SIGNED_QUERY}`,
    satelliteMotion: `https://edge3.skysight.io/satellite/motion/{z}/{x}/{y}?date={date}&${SIGNED_QUERY}`,
    radarMotion: `https://edge3.skysight.io/satellite/radar-motion/{z}/{x}/{y}?date={date}&${SIGNED_QUERY}`,
  },
};

describe("UTC tile date and time formatters", () => {
  it("formats dates from Date, YYYY-MM-DD, YYYYMMDD, and ISO strings", () => {
    expect(formatTileDateUtc(new Date("2026-12-23T03:00:00Z"))).toBe("20261223");
    expect(formatTileDateUtc("2026-12-23")).toBe("20261223");
    expect(formatTileDateUtc("20261223")).toBe("20261223");
    expect(formatTileDateUtc("2026-12-23T23:30:00-02:00")).toBe("20261224");
    expect(() => formatTileDateUtc("2026-02-30")).toThrow(RangeError);
  });

  it("formats times from Date, HHMM, HH:MM, and ISO strings", () => {
    expect(formatTileTimeUtc(new Date("2026-12-23T03:30:00Z"))).toBe("0330");
    expect(formatTileTimeUtc("0330")).toBe("0330");
    expect(formatTileTimeUtc("03:30")).toBe("0330");
    expect(formatTileTimeUtc("2026-12-23T03:00:00Z")).toBe("0300");
    expect(() => formatTileTimeUtc("25:00")).toThrow(RangeError);
  });

  it("formats observation dates from Date, Unix seconds, ISO, and preformatted strings", () => {
    expect(formatObservationDateUtc(new Date("2026-12-23T00:30:00Z"))).toBe("2026/12/23/0030");
    expect(formatObservationDateUtc(1797985800)).toBe("2026/12/23/0030");
    expect(formatObservationDateUtc("2026-12-23T00:30:00+00:00")).toBe("2026/12/23/0030");
    expect(formatObservationDateUtc("2026/12/23/0300")).toBe("2026/12/23/0300");
  });

  it("identifies daily raster layers", () => {
    expect(isDailyRasterLayer("potential-flight-distance")).toBe(true);
    expect(isDailyRasterLayer("thermal-height")).toBe(false);
  });
});

describe("signed tile URL builders", () => {
  it("builds global and named-model instant raster URLs preserving XYZ and signed query verbatim", () => {
    const globalUrl = buildRasterTileUrl(TILE_SESSION, {
      layerId: "thermal-height",
      date: "2026-12-23",
      time: "03:00",
    });
    expect(globalUrl).toBe(
      `https://edge3.skysight.io/raster/v1/global/20261223/0300/thermal-height/{z}/{x}/{y}?${SIGNED_QUERY}`,
    );

    const modelUrl = buildRasterTileUrl(TILE_SESSION, {
      model: "icon-d2",
      layerId: "wind-2000m",
      date: "2026-12-23T03:30:00Z",
      time: "2026-12-23T03:30:00Z",
    });
    expect(modelUrl).toBe(
      `https://edge3.skysight.io/raster/v1/icon-d2/20261223/0330/wind-2000m/{z}/{x}/{y}?${SIGNED_QUERY}`,
    );
  });

  it("builds daily potential-flight-distance URLs without a time segment", () => {
    const globalDaily = buildRasterTileUrl(TILE_SESSION, {
      layerId: "potential-flight-distance",
      date: "2026-12-23",
    });
    expect(globalDaily).toBe(
      `https://edge3.skysight.io/raster/v1/global/20261223/potential-flight-distance/{z}/{x}/{y}?${SIGNED_QUERY}`,
    );

    const modelDaily = buildRasterTileUrl(TILE_SESSION, {
      model: "skysight",
      layerId: "potential-flight-distance",
      date: "2026-12-23",
    });
    expect(modelDaily).toBe(
      `https://edge3.skysight.io/raster/v1/skysight/20261223/potential-flight-distance/{z}/{x}/{y}?${SIGNED_QUERY}`,
    );
  });

  it("throws clear errors when time is omitted for instant layers or templates are missing", () => {
    expect(() =>
      buildRasterTileUrl(TILE_SESSION, {
        layerId: "thermal-height",
        date: "2026-12-23",
      }),
    ).toThrow(/requires an explicit UTC time/);

    const emptySession: PartnerTileSession = { ...TILE_SESSION, tileTemplates: {} };
    expect(() =>
      buildRasterTileUrl(emptySession, {
        layerId: "thermal-height",
        date: "2026-12-23",
        time: "0300",
      }),
    ).toThrow(/raster/);
  });

  it("builds MLT pg-launches and wind-vector tile URLs preserving signed queries verbatim", () => {
    const launchesUrl = buildPgLaunchesTileUrl(TILE_SESSION, {
      date: "2026-12-23T03:00:00Z",
      time: "2026-12-23T03:00:00Z",
      pgArea: "p03",
    });
    expect(launchesUrl).toBe(
      `https://edge3.skysight.io/vector/v1/skysight/20261223/0300/pg-launches/p03/{z}/{x}/{y}?${SIGNED_QUERY}`,
    );

    const windUrl = buildWindVectorTileUrl(TILE_SESSION, {
      model: "global",
      date: "2026-12-23",
      time: "04:00",
      style: "surface-wind",
    });
    expect(windUrl).toBe(
      `https://edge3.skysight.io/vector/v1/global/20261223/0400/surface-wind/{z}/{x}/{y}?${SIGNED_QUERY}`,
    );
  });

  it("builds observation tile URLs for all five observation products", () => {
    const cases: Array<
      ["satellite" | "radar" | "lightning" | "satelliteMotion" | "radarMotion", string]
    > = [
      ["satellite", "tiles"],
      ["radar", "radar"],
      ["lightning", "lightning"],
      ["satelliteMotion", "motion"],
      ["radarMotion", "radar-motion"],
    ];

    for (const [kind, segment] of cases) {
      const url = buildObservationTileUrl(TILE_SESSION, {
        kind,
        date: 1797985800,
      });
      expect(url).toBe(
        `https://edge3.skysight.io/satellite/${segment}/{z}/{x}/{y}?date=2026/12/23/0030&${SIGNED_QUERY}`,
      );
    }
  });
});

describe("forecast frame matching and legend helpers", () => {
  const availability: ForecastAvailability = {
    location: { latitude: -33.36, longitude: 148.1 },
    date: "2026-12-23",
    timeZone: "UTC",
    updatedAt: "2026-12-23T01:42:08Z",
    links: { layers: "/api/v2/layers?model=global", tileSession: "/api/v2/tiles/session" },
    daily: [],
    frames: [
      { validTime: "2026-12-23T03:00:00Z", updatedAt: "2026-12-23T01:35:12Z", pgArea: "p03" },
      { validTime: "2026-12-23T04:00:00Z", updatedAt: "2026-12-23T01:35:12Z" },
      { validTime: "2026-12-23T06:00:00Z", updatedAt: "2026-12-23T01:35:12Z", pgArea: "p03" },
    ],
    models: [
      {
        id: "ecmwf",
        name: "ECMWF",
        updatedAt: "2026-12-23T01:10:05Z",
        daily: [],
        frames: [{ validTime: "2026-12-23T04:00:00Z", updatedAt: "2026-12-23T01:10:05Z" }],
      },
    ],
  };

  it("finds closest forecast frames with modelId, requirePgArea, and maxDiffMinutes", () => {
    expect(findClosestForecastFrame(availability, "2026-12-23T03:50:00Z")?.validTime).toBe(
      "2026-12-23T04:00:00Z",
    );

    expect(
      findClosestForecastFrame(availability, "2026-12-23T03:50:00Z", { requirePgArea: true })
        ?.validTime,
    ).toBe("2026-12-23T03:00:00Z");

    expect(
      findClosestForecastFrame(availability, "2026-12-23T12:00:00Z", { maxDiffMinutes: 90 }),
    ).toBeNull();

    expect(
      findClosestForecastFrame(availability, "2026-12-23T03:45:00Z", { modelId: "ecmwf" })
        ?.validTime,
    ).toBe("2026-12-23T04:00:00Z");
  });

  it("converts RGBA tuples and builds CSS legend gradients and compact stops", () => {
    expect(rgbaToCss([0, 104, 255, 255])).toBe("rgba(0, 104, 255, 1)");
    expect(rgbaToCss([255, 180, 0, 128])).toBe("rgba(255, 180, 0, 0.502)");

    const legend: LayerLegend = {
      mode: "stepped",
      colorStops: [
        { value: 300, rgba: [0, 0, 143, 255] },
        { value: 900, rgba: [0, 104, 255, 255] },
        { value: 1500, rgba: [1, 236, 193, 255] },
        { value: 2100, rgba: [34, 187, 13, 255] },
        { value: 2700, rgba: [243, 251, 1, 255] },
        { value: 3300, rgba: [255, 180, 0, 255] },
        { value: 3900, rgba: [255, 52, 0, 255] },
      ],
    };

    const css = buildLegendGradientCss(legend);
    expect(css.startsWith("linear-gradient(90deg, rgba(0, 0, 143, 1) 0%,")).toBe(true);
    expect(css.endsWith("rgba(255, 52, 0, 1) 100%)")).toBe(true);

    const compact = pickLegendStops(legend, 4);
    expect(compact.map((stop) => stop.value)).toEqual([300, 1500, 2700, 3900]);
  });
});
