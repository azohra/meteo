import { describe, expect, it } from "vitest";
import * as rootBarrel from "../src/index.js";
import {
  analyzeForecast,
  findingsByKind,
  findingsByKindForDay,
  findingsForDay,
} from "../src/analyze/index.js";
import {
  compareRuns,
  compareSites,
  rankModelScorecards,
  scoreForecastAgainstObservations,
  type ObservedStationSeries,
} from "../src/compare.js";
import type { ObservationDocument, SiteContext, SiteForecast } from "../src/contract.js";
import {
  buildKeySpec,
  buildMeteogramScene,
  cursorReading,
  renderKeySvg,
  renderMeteogramSvg,
  xForHour,
  yForAltitude,
} from "../src/meteogram.js";
import { deterministicHour, deterministicProfile } from "./fixtures.js";
import { deterministicSceneProfile, SCENE_LAUNCH } from "./scene-fixtures.js";

function hourlySiteForecast(args: {
  siteId: string;
  siteName: string;
  model?: string;
  referenceTime?: string;
  modelElevationM?: number;
  hours: Array<{
    validAt: string;
    windSpeedMps: number;
    windDirectionDeg: number;
    windGustMps?: number;
    temperatureC?: number;
    cloudCoverPercent?: number;
    precipitationMmHr?: number;
    wStar: number;
    usableLiftTopM: number | null;
    boundaryLayerTopM?: number | null;
    cloudBaseM?: number;
    capeJkg?: number;
    cinJkg?: number;
    smokeAot?: number;
    waveLevels?: boolean;
  }>;
}): SiteForecast {
  const base = deterministicProfile();
  const modelElevationM = args.modelElevationM ?? 1000;
  return {
    ...base,
    model: args.model ?? "hrdps-continental",
    run: {
      referenceTime: args.referenceTime ?? "2026-08-09T12:00:00Z",
      generatedAt: "2026-08-09T13:30:00Z",
    },
    site: {
      ...base.site,
      id: args.siteId,
      name: args.siteName,
      modelElevationM,
      timeZone: "America/Vancouver",
    },
    semantics: { gust: "hourMax", precipitation: "windowMeanRate", smoke: "passive" },
    hours: args.hours.map((spec) =>
      deterministicHour({
        validAt: spec.validAt,
        surface: {
          ...base.hours[0].surface,
          temperatureC: spec.temperatureC ?? 22,
          dewPointC: 8,
          windSpeedMps: spec.windSpeedMps,
          windDirectionDeg: spec.windDirectionDeg,
          cloudCoverPercent: spec.cloudCoverPercent ?? 15,
          precipitationMmHr: spec.precipitationMmHr ?? 0,
          ...(spec.windGustMps !== undefined ? { windGustMps: spec.windGustMps } : {}),
          ...(spec.capeJkg !== undefined ? { capeJkg: spec.capeJkg } : {}),
          ...(spec.cinJkg !== undefined ? { cinJkg: spec.cinJkg } : {}),
        },
        levels: spec.waveLevels
          ? [
              {
                pressureHpa: 850,
                heightM: 1500,
                temperatureC: 6,
                dewPointC: 0,
                windSpeedMps: 8,
                windDirectionDeg: 270,
              },
              {
                pressureHpa: 800,
                heightM: 2000,
                temperatureC: 8,
                dewPointC: -2,
                windSpeedMps: 9,
                windDirectionDeg: 270,
              },
              {
                pressureHpa: 700,
                heightM: 3000,
                temperatureC: 0,
                dewPointC: -12,
                windSpeedMps: 22,
                windDirectionDeg: 270,
              },
            ]
          : [
              {
                pressureHpa: 850,
                heightM: 1500,
                temperatureC: 16,
                dewPointC: 4,
                windSpeedMps: spec.windSpeedMps + 1,
                windDirectionDeg: spec.windDirectionDeg,
              },
              {
                pressureHpa: 800,
                heightM: 2100,
                temperatureC: 11,
                dewPointC: -1,
                windSpeedMps: spec.windSpeedMps + 2,
                windDirectionDeg: spec.windDirectionDeg,
              },
              {
                pressureHpa: 750,
                heightM: 2700,
                temperatureC: 6,
                dewPointC: -6,
                windSpeedMps: spec.windSpeedMps + 3,
                windDirectionDeg: spec.windDirectionDeg,
              },
            ],
        derived: {
          boundaryLayerTopM:
            spec.boundaryLayerTopM !== undefined
              ? spec.boundaryLayerTopM
              : spec.usableLiftTopM === null
                ? null
                : spec.usableLiftTopM + 200,
          thermalVelocityMps: spec.wStar,
          cloudBaseM: spec.cloudBaseM ?? 3200,
          usableLiftTopM: spec.usableLiftTopM,
        },
        ...(spec.smokeAot !== undefined
          ? { smoke: { surfaceUgm3: 65, columnMgm2: 140, aot: spec.smokeAot } }
          : {}),
      }),
    ),
  };
}

describe("launch-aware analysis, ridge windows, smoke adjustment, and query helpers", () => {
  it("emits launchWindow (including leeRotorFlag) and ridgeWindow on quiet thermal days", () => {
    const profile = hourlySiteForecast({
      siteId: "coastal-ridge",
      siteName: "Coastal Ridge",
      hours: [
        {
          validAt: "2026-08-09T18:00:00Z", // 11:00 PDT — laminar WSW on-launch ridge wind
          windSpeedMps: 6.2,
          windDirectionDeg: 245,
          windGustMps: 8.1,
          wStar: 0.3,
          usableLiftTopM: null,
        },
        {
          validAt: "2026-08-09T19:00:00Z", // 12:00 PDT — laminar WSW on-launch ridge wind
          windSpeedMps: 6.8,
          windDirectionDeg: 255,
          windGustMps: 8.5,
          wStar: 0.4,
          usableLiftTopM: null,
        },
        {
          validAt: "2026-08-09T20:00:00Z", // 13:00 PDT — switches over the back (ENE = 70°) at >= 5 m/s
          windSpeedMps: 5.5,
          windDirectionDeg: 70,
          windGustMps: 8.0,
          wStar: 0.2,
          usableLiftTopM: null,
        },
      ],
    });

    const analysis = analyzeForecast(profile, {
      launch: { elevationM: 1200 },
      launchWindows: [{ fromDeg: 220, toDeg: 280 }],
    });

    expect(findingsByKind(analysis, "thermalWindow")).toHaveLength(0);
    expect(findingsByKind(analysis, "quietDay")).toHaveLength(1);

    const launchFindings = findingsByKindForDay(analysis, "launchWindow", "2026-08-09");
    expect(launchFindings).toHaveLength(1);
    expect(launchFindings[0].source).toBe("launchWindows");
    expect(launchFindings[0].hours.onLaunch).toBe(2);
    expect(launchFindings[0].hours.overTheBack).toBe(1);
    expect(launchFindings[0].leeRotorFlag).toBe(true);
    expect(launchFindings[0].overTheBackRuns).toHaveLength(1);

    const ridgeFindings = findingsByKindForDay(analysis, "ridgeWindow", "2026-08-09");
    expect(ridgeFindings).toHaveLength(1);
    expect(ridgeFindings[0].onQuietThermalDay).toBe(true);
    expect(ridgeFindings[0].durationHours).toBe(2);
    expect(ridgeFindings[0].meanDirectionDeg).toBe(250);

    expect(findingsForDay(analysis, "2026-08-09").map((f) => f.kind)).toContain("ridgeWindow");
  });

  it("suppresses leeRotorFlag for light daytime over-the-back breezes (< 5 m/s) and overnight hours, while honoring explicit threshold overrides", () => {
    const calmWinterProfile = hourlySiteForecast({
      siteId: "winter-hill",
      siteName: "Winter Hill",
      hours: [
        {
          validAt: "2026-01-15T10:00:00Z", // 02:00 PST — overnight strong over-the-back wind
          windSpeedMps: 7.5,
          windDirectionDeg: 70,
          wStar: 0,
          usableLiftTopM: null,
        },
        {
          validAt: "2026-01-15T20:00:00Z", // 12:00 PST — light daytime 2.8 m/s (10 km/h) over-the-back breeze
          windSpeedMps: 2.8,
          windDirectionDeg: 70,
          wStar: 0.1,
          usableLiftTopM: null,
        },
        {
          validAt: "2026-01-15T21:00:00Z", // 13:00 PST — moderate 4.2 m/s (15 km/h) over-the-back breeze
          windSpeedMps: 4.2,
          windDirectionDeg: 70,
          wStar: 0.1,
          usableLiftTopM: null,
        },
      ],
    });

    const defaultAnalysis = analyzeForecast(calmWinterProfile, {
      launch: { elevationM: 1200 },
      launchWindows: [{ fromDeg: 220, toDeg: 280 }],
    });
    const defaultLaunch = findingsByKindForDay(defaultAnalysis, "launchWindow", "2026-01-15")[0];
    expect(defaultLaunch.leeRotorFlag).toBe(false);
    expect(defaultLaunch.overTheBackRuns).toHaveLength(0);

    // Caller override still allows lowering the speed floor for daylight hours while keeping overnight ignored.
    const sensitiveAnalysis = analyzeForecast(calmWinterProfile, {
      launch: { elevationM: 1200 },
      launchWindows: [{ fromDeg: 220, toDeg: 280 }],
      thresholds: { launchWindow: { leeRotorMinSpeedMps: 2.5 } },
    });
    const sensitiveLaunch = findingsByKindForDay(
      sensitiveAnalysis,
      "launchWindow",
      "2026-01-15",
    )[0];
    expect(sensitiveLaunch.leeRotorFlag).toBe(true);
    expect(sensitiveLaunch.overTheBackRuns).toHaveLength(1);
    expect(sensitiveLaunch.overTheBackRuns[0].start.validAt).toBe("2026-01-15T20:00:00Z");
  });

  it("derives launch orientation and elevation from siteContext when launchWindows/launch are omitted", () => {
    const profile = hourlySiteForecast({
      siteId: "dundee",
      siteName: "Dundee",
      hours: [
        {
          validAt: "2026-08-09T19:00:00Z",
          windSpeedMps: 3.5,
          windDirectionDeg: 185,
          wStar: 1.5,
          usableLiftTopM: 2600,
        },
      ],
    });
    const siteContext: SiteContext = {
      schemaVersion: 3,
      generatedAt: "2026-08-01T00:00:00Z",
      sources: [
        {
          id: "lidarbc",
          product: "LiDAR BC",
          kind: "bareEarthModel",
          resolutionM: 1,
          licence: "OGL-BC",
          attribution: "BC",
          url: "https://example.test",
        },
      ],
      sites: {
        dundee: {
          point: { latitude: 49.29, longitude: -117.18 },
          elevation: { source: "lidarbc", elevationM: 1485 },
          terrain: {
            source: "lidarbc",
            elevationM: 1485,
            slopeDeg: 22,
            aspectDeg: 180, // south-facing launch
            relief: [{ radiusKm: 1, minM: 900, maxM: 1520, percentile: 94 }],
          },
          landCover: {
            source: "lidarbc",
            atLaunch: "grassland",
            fractions: [{ radiusKm: 1, byClass: { grassland: 0.6, treeCover: 0.4 } }],
          },
        },
      },
    };

    const analysis = analyzeForecast(profile, { siteContext });
    expect(analysis.site.launchAltitudeM).toBe(1485);
    const lw = findingsByKind(analysis, "launchWindow")[0];
    expect(lw.source).toBe("siteContextAspect");
    expect(lw.lowConfidenceAspect).toBe(true);
    expect(lw.hours.onLaunch).toBe(1);
    expect(lw.leeRotorFlag).toBe(false);
  });

  it("derates passive smoke before thermal-window classification when smokeAdjusted is true", () => {
    const profile = hourlySiteForecast({
      siteId: "erie",
      siteName: "Erie",
      hours: [
        {
          validAt: "2026-08-09T20:00:00Z", // midday marginal w* = 0.96 m/s under heavy AOT 3.0 smoke
          windSpeedMps: 2.5,
          windDirectionDeg: 240,
          wStar: 0.96,
          usableLiftTopM: 2200,
          boundaryLayerTopM: 2500,
          smokeAot: 3.0,
        },
      ],
    });
    const unadjusted = analyzeForecast(profile, { launch: { elevationM: 1200 } });
    const adjusted = analyzeForecast(profile, {
      launch: { elevationM: 1200 },
      smokeAdjusted: true,
    });
    expect(findingsByKind(unadjusted, "thermalWindow")).toHaveLength(1);
    expect(unadjusted.smokeAdjusted).toBeUndefined();
    expect(adjusted.smokeAdjusted).toBe(true);
    // Heavy passive smoke dims w* below the 0.9 m/s threshold.
    expect(findingsByKind(adjusted, "thermalWindow")).toHaveLength(0);
  });
});

describe("compareSites multi-site day overview", () => {
  it("compares thermal, ridge, launch alignment, storms, smoke, and wave across sites", () => {
    const goodThermal = hourlySiteForecast({
      siteId: "dundee",
      siteName: "Dundee",
      hours: [
        {
          validAt: "2026-08-09T19:00:00Z",
          windSpeedMps: 3.2,
          windDirectionDeg: 220,
          windGustMps: 5.0,
          wStar: 2.1,
          usableLiftTopM: 3100,
          cloudBaseM: 3100,
        },
        {
          validAt: "2026-08-09T20:00:00Z",
          windSpeedMps: 3.5,
          windDirectionDeg: 225,
          windGustMps: 5.5,
          wStar: 2.3,
          usableLiftTopM: 3200,
          cloudBaseM: 3200,
        },
      ],
    });
    const ridgeOnly = hourlySiteForecast({
      siteId: "coastal",
      siteName: "Coastal Ridge",
      hours: [
        {
          validAt: "2026-08-09T19:00:00Z",
          windSpeedMps: 6.5,
          windDirectionDeg: 250,
          windGustMps: 8.0,
          wStar: 0.4,
          usableLiftTopM: null,
        },
        {
          validAt: "2026-08-09T20:00:00Z",
          windSpeedMps: 6.0,
          windDirectionDeg: 255,
          windGustMps: 7.8,
          wStar: 0.4,
          usableLiftTopM: null,
        },
      ],
    });
    const blownOutLeeWave = hourlySiteForecast({
      siteId: "lee-peak",
      siteName: "Lee Peak",
      hours: [
        {
          validAt: "2026-08-09T19:00:00Z",
          windSpeedMps: 7.5,
          windDirectionDeg: 90, // over the back of a west-facing launch
          windGustMps: 14.0,
          wStar: 1.6,
          usableLiftTopM: 2800,
          capeJkg: 900,
          cinJkg: -10,
          smokeAot: 1.5,
          waveLevels: true,
        },
        {
          validAt: "2026-08-09T20:00:00Z",
          windSpeedMps: 8.0,
          windDirectionDeg: 95,
          windGustMps: 15.0,
          wStar: 1.8,
          usableLiftTopM: 2900,
          capeJkg: 1100,
          cinJkg: -5,
          smokeAot: 1.8,
          waveLevels: true,
        },
      ],
    });

    const overview = compareSites(
      [
        {
          analysis: analyzeForecast(blownOutLeeWave, {
            launch: { elevationM: 1400 },
            launchWindows: [{ fromDeg: 240, toDeg: 300 }],
            windCeilings: { surfaceMps: 7 },
          }),
          profile: blownOutLeeWave,
        },
        {
          analysis: analyzeForecast(ridgeOnly, {
            launch: { elevationM: 1200 },
            launchWindows: [{ fromDeg: 220, toDeg: 280 }],
          }),
          profile: ridgeOnly,
        },
        {
          analysis: analyzeForecast(goodThermal, {
            launch: { elevationM: 1485 },
            launchWindows: [{ fromDeg: 180, toDeg: 260 }],
          }),
          profile: goodThermal,
        },
      ],
      "2026-08-09",
    );

    expect(overview.day).toBe("2026-08-09");
    expect(overview.flyableSiteIds).toEqual(["dundee", "coastal"]);

    const dundee = overview.sites.find((s) => s.siteId === "dundee")!;
    expect(dundee.modes).toEqual(["thermal"]);
    expect(dundee.ceiling?.cloudCapped).toBe(true);
    expect(dundee.launchAlignment?.leeRotorFlag).toBe(false);

    const coastal = overview.sites.find((s) => s.siteId === "coastal")!;
    expect(coastal.modes).toEqual(["ridge"]);
    expect(coastal.ridgeWindow?.durationHours).toBe(2);

    const lee = overview.sites.find((s) => s.siteId === "lee-peak")!;
    expect(lee.launchAlignment?.leeRotorFlag).toBe(true);
    expect(lee.wind.exceededLimits).toContain("surfaceWind");
    expect(lee.storms.peakCapeJkg).toBe(1100);
    expect(lee.smoke?.peakAot).toBe(1.8);
    expect(lee.wave?.hasTrappedLeeWave).toBe(true);

    // A genuinely truncated quiet day (no thermal, no ridge, short horizon) is flagged and excluded.
    const quietTruncated = hourlySiteForecast({
      siteId: "quiet-hill",
      siteName: "Quiet Hill",
      hours: [
        {
          validAt: "2026-08-09T19:00:00Z",
          windSpeedMps: 1.0,
          windDirectionDeg: 250,
          wStar: 0.2,
          usableLiftTopM: null,
        },
      ],
    });
    const quietOverview = compareSites(
      [
        {
          analysis: analyzeForecast(quietTruncated, {
            launch: { elevationM: 1200 },
            launchWindows: [{ fromDeg: 220, toDeg: 280 }],
          }),
          profile: quietTruncated,
        },
      ],
      "2026-08-09",
    );
    expect(quietOverview.sites[0]!.truncatedOrMissing).toBe(true);
    expect(quietOverview.flyableSiteIds).toEqual([]);
  });
});

describe("live station overlay on Meteogram (zero coupling with station types)", () => {
  it("renders station marks, provenance, key entry, and cursorReading from station-shaped data", () => {
    const profile = deterministicSceneProfile();
    // Structurally identical to @azohra/meteo.station's Station shape (`windAvgMps`, `history.points`, `reading`).
    const stationLike: ObservedStationSeries = {
      id: "dundee-top",
      name: "Dundee Summit",
      elevationM: 1485,
      reading: {
        observedAt: "2026-08-09T18:00:00Z",
        windAvgMps: 4.5,
        windGustMps: 6.2,
        windDirectionDeg: 235,
        temperatureC: 21.4,
      },
      history: {
        points: [
          {
            observedAt: "2026-08-09T16:00:00Z",
            windAvgMps: 2.8,
            windGustMps: 4.0,
            windDirectionDeg: 220,
            temperatureC: 18.2,
          },
          {
            observedAt: "2026-08-09T17:00:00Z",
            windAvgMps: 3.6,
            windGustMps: 5.1,
            windDirectionDeg: 230,
            temperatureC: 19.8,
          },
        ],
      },
    };

    const scene = buildMeteogramScene(profile, {
      timeZone: "America/Vancouver",
      launch: SCENE_LAUNCH,
      stationObservations: stationLike,
    });

    expect(scene.stationOverlay).not.toBeNull();
    expect(scene.stationOverlay!.stationName).toBe("Dundee Summit");
    expect(scene.stationOverlay!.marks).toHaveLength(3);
    expect(scene.stationOverlay!.provenanceLabel).toContain("Observed · Dundee Summit");

    // Dedicated Observed comparison lane sits cleanly below plotBottom and hourLabelY (zero barb collision).
    const plotBottom = scene.scales.plotTop + scene.scales.plotHeight;
    const lane = scene.stationOverlay!.lane;
    expect(lane.dividerY).toBeGreaterThan(scene.scales.hourLabelY);
    expect(lane.top).toBeGreaterThan(plotBottom);
    expect(lane.top + lane.height).toBeLessThan(scene.height);
    for (const mark of scene.stationOverlay!.marks) {
      expect(mark.y).toBeGreaterThan(lane.top);
      expect(mark.y).toBeLessThan(lane.windLabelY);
      expect(mark.windLabel).not.toBeNull();
      expect(mark.tempLabel).not.toBeNull();
    }

    // Hour index 4 is 2026-08-09T18:00:00Z.
    const reading = cursorReading(scene, xForHour(scene, 4), yForAltitude(scene, 1500));
    expect(reading).not.toBeNull();
    expect(reading!.observedWindSpeedMps).toBe(4.5);
    expect(reading!.observedWindGustMps).toBe(6.2);
    expect(reading!.observedWindDirectionDeg).toBe(235);
    expect(reading!.observedTemperatureC).toBe(21.4);

    // svgHeightPx accounts for the Observed lane cleanly.
    const fixedHeight = buildMeteogramScene(profile, {
      timeZone: "America/Vancouver",
      launch: SCENE_LAUNCH,
      stationObservations: stationLike,
      svgHeightPx: 500,
    });
    expect(fixedHeight.height).toBe(500);

    const svg = renderMeteogramSvg(scene);
    expect(svg).toContain('class="meteo-gram-station-lane"');
    expect(svg).toContain('class="meteo-gram-station-anchor"');
    expect(svg).toContain('class="meteo-gram-station-barb"');
    expect(svg).toContain('class="meteo-gram-station-barb-halo"');
    expect(svg).toContain('class="meteo-gram-station-wind meteo-gram-mono"');
    expect(svg).toContain("Observed · Dundee Summit");
    // Provenance is anchored above the Observed lane divider, never stamped over plotTop upper-air barbs.
    expect(svg).not.toContain(
      `y="${scene.scales.plotTop + 12}" text-anchor="end" class="meteo-gram-station-provenance"`,
    );

    const keySpec = buildKeySpec(scene);
    expect(keySpec.stationObservation).not.toBeNull();
    // Key uses concise swatch label rather than repeating the full "Observed · <station> to <timestamp>" provenance.
    expect(keySpec.stationObservation!.label).toBe("Station observation");
    const keySvg = renderKeySvg(keySpec);
    expect(keySvg).toContain('class="meteo-gram-station-anchor"');
    expect(keySvg).not.toContain("Dundee Summit");

    // Pre-window observations (e.g. 25 min before chart start) and edge-clipped marks are excluded cleanly.
    const withPreWindow: ObservedStationSeries = {
      ...stationLike,
      history: {
        points: [
          {
            observedAt: "2026-08-09T13:35:00Z", // 25 min before first forecast hour (14:00Z)
            windAvgMps: 4.1,
            windDirectionDeg: 210,
            temperatureC: 11.5,
          },
          ...(stationLike.history?.points ?? []),
          {
            observedAt: "2026-08-09T21:25:00Z", // 25 min after last forecast hour (21:00Z)
            windAvgMps: 3.9,
            windDirectionDeg: 250,
            temperatureC: 20.1,
          },
        ],
      },
    };
    const clippedScene = buildMeteogramScene(profile, {
      timeZone: "America/Vancouver",
      launch: SCENE_LAUNCH,
      stationObservations: withPreWindow,
      widthPx: 360,
      minColumnWidthPx: 12,
    });
    expect(clippedScene.stationOverlay).not.toBeNull();
    const leftBound = clippedScene.scales.plotLeft + 12;
    const rightBound = clippedScene.scales.plotLeft + clippedScene.scales.plotWidth - 12;
    for (const mark of clippedScene.stationOverlay!.marks) {
      expect(mark.observedAt >= profile.hours[0].validAt).toBe(true);
      expect(mark.observedAt <= profile.hours[profile.hours.length - 1].validAt).toBe(true);
      expect(mark.x).toBeGreaterThanOrEqual(leftBound);
      expect(mark.x).toBeLessThanOrEqual(rightBound);
    }
  });
});

describe("forecast-vs-observation verification scorer and model ranking", () => {
  it("computes wind bias/MAE/RMSE, calm-gated circular direction MAE, temperature, and irradiance across lead buckets", () => {
    const modelA = hourlySiteForecast({
      siteId: "dundee",
      siteName: "Dundee",
      model: "hrdps-continental",
      referenceTime: "2026-08-09T00:00:00Z",
      hours: [
        // Lead 6h (0-12h bucket): calm obs (0.8 m/s) -> excluded from direction MAE
        {
          validAt: "2026-08-09T06:00:00Z",
          windSpeedMps: 1.8,
          windDirectionDeg: 180,
          temperatureC: 11.0,
          cloudCoverPercent: 0,
          wStar: 0,
          usableLiftTopM: null,
        },
        // Lead 18h (12-24h bucket): blowing, forecast 355° vs obs 5° -> 10° circular error!
        {
          validAt: "2026-08-09T18:00:00Z",
          windSpeedMps: 5.0,
          windDirectionDeg: 355,
          temperatureC: 21.0,
          cloudCoverPercent: 0,
          wStar: 1.8,
          usableLiftTopM: 2500,
        },
        // Lead 30h (24-48h bucket): blowing, forecast 210° vs obs 200° -> 10° error
        {
          validAt: "2026-08-10T06:00:00Z",
          windSpeedMps: 4.0,
          windDirectionDeg: 210,
          temperatureC: 12.0,
          cloudCoverPercent: 20,
          wStar: 0,
          usableLiftTopM: null,
        },
      ],
    });

    const modelB = hourlySiteForecast({
      siteId: "dundee",
      siteName: "Dundee",
      model: "gfs",
      referenceTime: "2026-08-09T00:00:00Z",
      hours: [
        {
          validAt: "2026-08-09T06:00:00Z",
          windSpeedMps: 4.8,
          windDirectionDeg: 90,
          temperatureC: 15.0,
          cloudCoverPercent: 50,
          wStar: 0,
          usableLiftTopM: null,
        },
        {
          validAt: "2026-08-09T18:00:00Z",
          windSpeedMps: 9.0,
          windDirectionDeg: 95,
          temperatureC: 26.0,
          cloudCoverPercent: 80,
          wStar: 1.2,
          usableLiftTopM: 2000,
        },
        {
          validAt: "2026-08-10T06:00:00Z",
          windSpeedMps: 8.0,
          windDirectionDeg: 110,
          temperatureC: 16.0,
          cloudCoverPercent: 50,
          wStar: 0,
          usableLiftTopM: null,
        },
      ],
    });

    const stationObservations: ObservedStationSeries = {
      stationId: "dundee",
      points: [
        {
          observedAt: "2026-08-09T06:05:00Z",
          windSpeedMps: 0.8,
          windDirectionDeg: 20,
          temperatureC: 10.0,
        },
        {
          observedAt: "2026-08-09T18:00:00Z",
          windSpeedMps: 4.0,
          windDirectionDeg: 5,
          temperatureC: 20.0,
        },
        {
          observedAt: "2026-08-10T05:55:00Z",
          windSpeedMps: 5.0,
          windDirectionDeg: 200,
          temperatureC: 13.0,
        },
      ],
    };

    const dsrObs: ObservationDocument = {
      schemaVersion: 1,
      model: "goes18-dsr",
      quantity: "downwardShortwave",
      observed: {
        firstObservedAt: "2026-08-09T18:00:00Z",
        lastObservedAt: "2026-08-09T18:00:00Z",
        generatedAt: "2026-08-09T18:10:00Z",
      },
      site: { id: "dundee", name: "Dundee", latitude: 49.29, longitude: -117.18 },
      observations: [{ observedAt: "2026-08-09T18:00:00Z", downwardShortwaveWm2: 820 }],
    };

    const result = scoreForecastAgainstObservations([modelA, modelB], stationObservations, {
      irradianceObservations: dsrObs,
    });

    expect(result.runsEvaluated).toBe(2);
    expect(result.scorecards).toHaveLength(2);

    const hrdps = result.scorecards.find((s) => s.model === "hrdps-continental")!;
    // Wind errors for HRDPS: +1.0, +1.0, -1.0 -> bias = +1/3, MAE = 1.0, RMSE = 1.0
    expect(hrdps.overall.windSpeed.n).toBe(3);
    expect(hrdps.overall.windSpeed.bias).toBeCloseTo(0.333, 3);
    expect(hrdps.overall.windSpeed.mae).toBe(1);
    expect(hrdps.overall.windSpeed.rmse).toBe(1);
    // Direction: calm 06Z excluded; 18Z error = 10° (355 vs 5), 06Z+24 error = 10° -> MAE = 10°
    expect(hrdps.overall.windDirection.n).toBe(2);
    expect(hrdps.overall.windDirection.maeDeg).toBe(10);
    // Temperature errors: +1, +1, -1 -> MAE = 1.0
    expect(hrdps.overall.temperature.n).toBe(3);
    expect(hrdps.overall.temperature.mae).toBe(1);
    // Irradiance scored on daytime 18Z GOES DSR retrieval
    expect(hrdps.overall.irradiance.n).toBe(1);
    expect(hrdps.overall.irradiance.mae).not.toBeNull();

    // Lead-time bucketing check
    const bucket0to12 = hrdps.byLeadBucket.find((b) => b.label === "0-12h")!;
    const bucket12to24 = hrdps.byLeadBucket.find((b) => b.label === "12-24h")!;
    const bucket48plus = hrdps.byLeadBucket.find((b) => b.label === "48h+")!;
    expect(bucket0to12.windSpeed.n).toBe(1);
    expect(bucket0to12.windDirection.n).toBe(0); // calm excluded
    expect(bucket12to24.windDirection.maeDeg).toBe(10);
    expect(bucket48plus.windSpeed.n).toBe(0);
    expect(bucket48plus.windSpeed.rmse).toBeNull();

    const ranked = rankModelScorecards(result.scorecards);
    expect(ranked[0].model).toBe("hrdps-continental");
    expect(ranked[0].rank).toBe(1);
    expect(ranked[1].model).toBe("gfs");
    expect(ranked[1].rank).toBe(2);
    expect(ranked[0].score!).toBeLessThan(ranked[1].score!);

    const strictRank = rankModelScorecards(result.scorecards, { minSamples: 10 });
    expect(
      strictRank.every((r) => r.rank === null && r.disqualifiedReason === "insufficientSamples"),
    ).toBe(true);
  });
});

describe("browser-safe ./compare and curated root barrel", () => {
  it("exports compareRuns from ./compare and core workflow from root index", () => {
    expect(typeof compareRuns).toBe("function");
    expect(typeof rootBarrel.parseSiteForecast).toBe("function");
    expect(typeof rootBarrel.safeParseSiteForecast).toBe("function");
    expect(typeof rootBarrel.deriveBoundaryLayerDepthM).toBe("function");
    expect(typeof rootBarrel.deriveThermalVelocityMps).toBe("function");
    expect(typeof rootBarrel.mountainWaveProfile).toBe("function");
    expect(typeof rootBarrel.analyzeForecast).toBe("function");
    expect(typeof rootBarrel.findingsByKind).toBe("function");
    expect(typeof rootBarrel.compareForecasts).toBe("function");
    expect(typeof rootBarrel.compareSites).toBe("function");
    expect(typeof rootBarrel.compareRuns).toBe("function");
    expect(typeof rootBarrel.scoreForecastAgainstObservations).toBe("function");
    expect(typeof rootBarrel.loadModels).toBe("function");
    expect(typeof rootBarrel.loadSites).toBe("function");
    expect(typeof rootBarrel.loadSiteContext).toBe("function");
  });
});
