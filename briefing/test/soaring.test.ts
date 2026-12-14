import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseSiteForecast } from "../src/contract.js";
import {
  CP_DRY_J_PER_KG_K,
  RD_J_PER_KG_K,
  RD_OVER_CP,
  SATURATED_DEPRESSION_C,
  STANDARD_GRAVITY_MPS2,
  airDensityKgM3,
  assessEveningGlassOff,
  climbBandDiagnostics,
  climbToDriftRatio,
  daylightWindowForDate,
  deriveBoundaryLayerDepthM,
  deriveCloudBaseM,
  deriveThermalVelocityMps,
  estimateSurfacePressureHpa,
  firstSaturatedAltitudeM,
  mountainWaveProfile,
  p50,
  parcelLclAglM,
  potentialTemperatureK,
} from "../src/derive/index.js";
import { deterministicProfile } from "./fixtures.js";

describe("shared soaring constants", () => {
  it("exports canonical physical constants from derive/", () => {
    expect(SATURATED_DEPRESSION_C).toBe(0.5);
    expect(RD_J_PER_KG_K).toBe(287.05);
    expect(STANDARD_GRAVITY_MPS2).toBe(9.80665);
    expect(RD_OVER_CP).toBe(0.2857);
    expect(CP_DRY_J_PER_KG_K).toBe(1004.67);
  });
});

describe("canonical cloud base and LCL derivation", () => {
  it("computes Bolton LCL above ground and clamps saturated surfaces to zero", () => {
    expect(parcelLclAglM(25, 15)).toBeCloseTo(1252.6, 0);
    expect(parcelLclAglM(12, 12)).toBe(0);
    expect(parcelLclAglM(10, 12)).toBe(0);
  });

  it("finds first saturated altitude from either dewPointDepressionC or temperatureC/dewPointC", () => {
    const byDepression = firstSaturatedAltitudeM(6, 1000, [
      { heightM: 1500, dewPointDepressionC: 2.5 },
      { heightM: 2000, dewPointDepressionC: 0.5 },
    ]);
    const byDewPoint = firstSaturatedAltitudeM(6, 1000, [
      { heightM: 1500, temperatureC: 15, dewPointC: 12.5 },
      { heightM: 2000, temperatureC: 10, dewPointC: 9.5 },
    ]);
    expect(byDepression).toBeCloseTo(2000, 6);
    expect(byDewPoint).toBeCloseTo(2000, 6);
  });

  it("ignores subterranean pressure levels below or at modelElevationM so underground saturation never produces false 0 m AGL fog", () => {
    const alt = firstSaturatedAltitudeM(12, 1400, [
      { heightM: 900, dewPointDepressionC: 0 }, // underground extrapolated 1000 hPa
      { heightM: 1400, dewPointDepressionC: 0.1 }, // exactly at surface elevation
      { heightM: 2000, dewPointDepressionC: 4 },
      { heightM: 2600, dewPointDepressionC: 0.5 },
    ]);
    expect(alt).toBeCloseTo(2600, 6);

    const allUnderground = firstSaturatedAltitudeM(10, 1400, [
      { heightM: 800, dewPointDepressionC: 0 },
      { heightM: 1200, dewPointDepressionC: 0.2 },
    ]);
    expect(allUnderground).toBeNull();
  });

  it("picks the lower of Bolton LCL and first saturated column altitude", () => {
    const cloudBaseM = deriveCloudBaseM({
      surfaceTemperatureC: 25,
      surfaceDewPointC: 10, // Bolton LCL ~ 1900 m AGL -> 2900 m MSL
      modelElevationM: 1000,
      levels: [
        { heightM: 1500, temperatureC: 18, dewPointC: 14 },
        { heightM: 2000, temperatureC: 14, dewPointC: 13.7 }, // saturated at 0.3C depression
      ],
    });
    expect(cloudBaseM).toBeGreaterThan(1500);
    expect(cloudBaseM).toBeLessThan(2000);
  });
});

describe("deriveBoundaryLayerDepthM", () => {
  it("returns 0 (so boundaryLayerTopM is null) under a surface inversion instead of the first level height", () => {
    // Real morning inversion from pipeline-parity.json 2026-08-08T14:00:00Z:
    // surface 17.85C at 1072.5m, first level 20.91C at 1265.7m.
    const fixture = parseSiteForecast(
      JSON.parse(readFileSync(join(__dirname, "pipeline-parity.json"), "utf-8")),
    )!;
    const morning = fixture.hours[0];
    const depth = deriveBoundaryLayerDepthM({
      surfaceTemperatureC: p50(morning.surface.temperatureC)!,
      modelElevationM: fixture.site.modelElevationM,
      levels: morning.levels.map((level) => ({
        heightM: p50(level.heightM)!,
        temperatureC: p50(level.temperatureC)!,
      })),
    });
    expect(depth).toBe(0);
  });

  it("interpolates the neutral-buoyancy crossing between bracketing levels when buoyant", () => {
    const depth = deriveBoundaryLayerDepthM({
      surfaceTemperatureC: 25,
      modelElevationM: 1000,
      levels: [
        { heightM: 1500, temperatureC: 18 }, // parcel = 20.1 > 18 (buoyant)
        { heightM: 2500, temperatureC: 13 }, // parcel = 10.3 < 13 (capped)
      ],
    });
    // Parcel: 25 - 0.0098*z; Env between 500..1500 AGL: 18 - 0.005*(z - 500) = 20.5 - 0.005*z
    // Crossing: 4.5 / 0.0048 = 937.5 m AGL
    expect(depth).toBeCloseTo(937.5, 4);
  });

  it("handles duplicate level heights and empty levels without NaN", () => {
    expect(
      deriveBoundaryLayerDepthM({ surfaceTemperatureC: 20, modelElevationM: 1000, levels: [] }),
    ).toBe(0);
    const dup = deriveBoundaryLayerDepthM({
      surfaceTemperatureC: 25,
      modelElevationM: 1000,
      levels: [
        { heightM: 1500, temperatureC: 18 },
        { heightM: 1500, temperatureC: 22 },
      ],
    });
    expect(Number.isFinite(dup)).toBe(true);
    expect(dup).toBeCloseTo(500, 6);
  });
});

describe("deriveThermalVelocityMps", () => {
  it("uses local air density rho(p, T) and local surface temperature T (or virtual T_v) without Exner-factor bias at elevation", () => {
    const seaLevel = deriveThermalVelocityMps({
      surfaceTemperatureC: 20,
      modelElevationM: 0,
      surfacePressureHpa: 1013.25,
      sensibleHeatFluxWm2: 250,
      latentHeatFluxWm2: 50,
      boundaryLayerDepthM: 1500,
    });
    const mountain = deriveThermalVelocityMps({
      surfaceTemperatureC: 20,
      modelElevationM: 2000,
      surfacePressureHpa: 800,
      sensibleHeatFluxWm2: 250,
      latentHeatFluxWm2: 50,
      boundaryLayerDepthM: 1500,
    });
    expect(seaLevel).toBeGreaterThan(1.8);
    expect(seaLevel).toBeLessThan(2.5);
    // At 800 hPa vs 1013 hPa, rho is ~21% lower at equal T, so w* scales by (1013.25 / 800)^(1/3) ≈ 1.082.
    expect(mountain / seaLevel).toBeCloseTo(Math.cbrt(1013.25 / 800), 6);

    // Direct Deardorff formula verification at 800 hPa, 20C (dividing by local T_sfc, NOT 1000 hPa theta):
    const rho = airDensityKgM3(800, 20);
    const surfaceTemperatureK = 20 + 273.15;
    const hv = 250 + 0.000245268 * surfaceTemperatureK * 50;
    const expected = Math.cbrt(
      (STANDARD_GRAVITY_MPS2 / surfaceTemperatureK) * (hv / (rho * CP_DRY_J_PER_KG_K)) * 1500,
    );
    expect(mountain).toBeCloseTo(expected, 10);

    // Providing surfaceDewPointC switches denominator from dry T to virtual temperature T_v (> T).
    const moistMountain = deriveThermalVelocityMps({
      surfaceTemperatureC: 20,
      surfaceDewPointC: 15,
      modelElevationM: 2000,
      surfacePressureHpa: 800,
      sensibleHeatFluxWm2: 250,
      latentHeatFluxWm2: 50,
      boundaryLayerDepthM: 1500,
    });
    expect(moistMountain).toBeLessThan(mountain);
    expect(moistMountain).toBeGreaterThan(mountain * 0.99);
    // Still well above the biased 1000-hPa-potential-temperature formula:
    const theta = potentialTemperatureK(20, 800);
    const biased = Math.cbrt(
      (STANDARD_GRAVITY_MPS2 / theta) * (hv / (rho * CP_DRY_J_PER_KG_K)) * 1500,
    );
    expect(moistMountain).toBeGreaterThan(biased + 0.04);
  });

  it("estimates surface pressure from firstLevel or seaLevelPressureHpa fallback", () => {
    const fromLevel = estimateSurfacePressureHpa({
      surfaceTemperatureC: 20,
      modelElevationM: 1000,
      firstLevel: { pressureHpa: 875, heightM: 1250, temperatureC: 18 },
    });
    const fromMslp = estimateSurfacePressureHpa({
      surfaceTemperatureC: 20,
      modelElevationM: 1000,
      seaLevelPressureHpa: 1013.25,
    });
    expect(fromLevel!).toBeGreaterThan(895);
    expect(fromLevel!).toBeLessThan(910);
    expect(fromMslp!).toBeGreaterThan(895);
    expect(fromMslp!).toBeLessThan(910);
    expect(
      deriveThermalVelocityMps({
        surfaceTemperatureC: 20,
        modelElevationM: 1000,
        seaLevelPressureHpa: 1013.25,
        sensibleHeatFluxWm2: 200,
        latentHeatFluxWm2: 0,
        boundaryLayerDepthM: 0,
      }),
    ).toBe(0);
  });
});

describe("climb-to-drift and cumulus diagnostics", () => {
  it("computes climb-to-drift ratio, cloud-base AGL, and cumulus penetration depth", () => {
    expect(climbToDriftRatio(2.0, 4.0)).toBeCloseTo(0.5, 6);
    expect(climbToDriftRatio(2.0, 0)).toBe(Number.POSITIVE_INFINITY);
    expect(climbToDriftRatio(0, 4.0)).toBeNull();

    const diag = climbBandDiagnostics({
      modelElevationM: 1000,
      launchElevationM: 1500,
      surface: { windSpeedMps: 3, windDirectionDeg: 240 },
      derived: {
        thermalVelocityMps: 2.0,
        cloudBaseM: 2800,
        boundaryLayerTopM: 3200,
        usableLiftTopM: 2800,
      },
      levels: [
        { heightM: 1600, windSpeedMps: 4, windDirectionDeg: 250 },
        { heightM: 2400, windSpeedMps: 6, windDirectionDeg: 260 },
        { heightM: 4000, windSpeedMps: 18, windDirectionDeg: 270 }, // outside climb band
      ],
    });
    expect(diag.cloudBaseAglM).toBe(1800);
    expect(diag.cloudBaseAboveLaunchM).toBe(1300);
    expect(diag.cumulusDepthM).toBe(400);
    expect(diag.meanWindSpeedMps).toBeCloseTo(5, 6);
    expect(diag.climbToDriftRatio).toBeCloseTo(0.4, 6);
    expect(diag.vectorMeanWind).not.toBeNull();
  });

  it("does not silently fall back to valley-floor surface wind when a high launch sits above a shallow valley BL", () => {
    const diag = climbBandDiagnostics({
      modelElevationM: 600,
      launchElevationM: 2200,
      surface: { windSpeedMps: 1.5, windDirectionDeg: 180 },
      derived: {
        thermalVelocityMps: 1.4,
        cloudBaseM: 1700,
        boundaryLayerTopM: 1600,
        usableLiftTopM: 1500,
      },
      levels: [
        { heightM: 1200, windSpeedMps: 4, windDirectionDeg: 220 },
        { heightM: 2500, windSpeedMps: 14, windDirectionDeg: 270 },
      ],
    });
    expect(diag.meanWindSpeedMps).toBeNull();
    expect(diag.vectorMeanWind).toBeNull();
    expect(diag.climbToDriftRatio).toBeNull();
  });
});

describe("mountainWaveProfile (Brunt-Väisälä N² and Scorer l²)", () => {
  it("flags trapped lee-wave layers where l² drops sharply aloft under coherent flow", () => {
    const profile = mountainWaveProfile([
      // Strong lower stable layer (inversion) with moderate 8 m/s westerly wind -> high l²
      { pressureHpa: 850, heightM: 1500, temperatureC: 6, windSpeedMps: 8, windDirectionDeg: 270 },
      { pressureHpa: 800, heightM: 2000, temperatureC: 8, windSpeedMps: 9, windDirectionDeg: 275 },
      // Weakly stable upper layer with strong 22 m/s westerly jet -> very low l²
      { pressureHpa: 700, heightM: 3000, temperatureC: 0, windSpeedMps: 22, windDirectionDeg: 270 },
    ]);
    expect(profile.layers).toHaveLength(2);
    expect(profile.layers[0].bruntVaisalaSquaredS2).toBeGreaterThan(0);
    expect(profile.layers[0].scorerSquaredPerM2).toBeGreaterThan(0);
    expect(profile.layers[0].naturalWavelengthM).toBeGreaterThan(1000);
    expect(profile.hasTrappedLeeWave).toBe(true);
    expect(profile.trappedWaveLayers).toHaveLength(1);
    expect(profile.trappedWaveLayers[0].transitionHeightM).toBe(2000);
    expect(profile.minScorerDropRatio!).toBeLessThan(0.2);
  });

  it("does not flag calm or strongly backing/reversing layers as trapped lee waves", () => {
    const calm = mountainWaveProfile([
      {
        pressureHpa: 850,
        heightM: 1500,
        temperatureC: 6,
        windSpeedMps: 1.5,
        windDirectionDeg: 270,
      },
      {
        pressureHpa: 800,
        heightM: 2000,
        temperatureC: 8,
        windSpeedMps: 2.0,
        windDirectionDeg: 270,
      },
      {
        pressureHpa: 700,
        heightM: 3000,
        temperatureC: 0,
        windSpeedMps: 2.0,
        windDirectionDeg: 270,
      },
    ]);
    expect(calm.hasTrappedLeeWave).toBe(false);

    const reversing = mountainWaveProfile([
      { pressureHpa: 850, heightM: 1500, temperatureC: 6, windSpeedMps: 8, windDirectionDeg: 90 },
      { pressureHpa: 800, heightM: 2000, temperatureC: 8, windSpeedMps: 9, windDirectionDeg: 90 },
      { pressureHpa: 700, heightM: 3000, temperatureC: 0, windSpeedMps: 20, windDirectionDeg: 270 },
    ]);
    expect(reversing.hasTrappedLeeWave).toBe(false);
    // The 2000->3000 m layer reverses 180° (90° -> 270°) so its Scorer parameter must be null.
    expect(reversing.layers[1].scorerSquaredPerM2).toBeNull();
  });

  it("rejects critical-level sign reversals across a ridge and uses vector mean speed when bearing is omitted", () => {
    // 180° cross-ridge reversal (270° -> 90° across a 270° cross-ridge bearing): uLower > 0, uUpper < 0.
    const critical = mountainWaveProfile(
      [
        {
          pressureHpa: 850,
          heightM: 1500,
          temperatureC: 6,
          windSpeedMps: 10,
          windDirectionDeg: 270,
        },
        {
          pressureHpa: 800,
          heightM: 2200,
          temperatureC: 8,
          windSpeedMps: 10,
          windDirectionDeg: 90,
        },
      ],
      { crossRidgeBearingDeg: 270 },
    );
    expect(critical.layers).toHaveLength(1);
    expect(critical.layers[0].scorerSquaredPerM2).toBeNull();
    expect(critical.layers[0].naturalWavelengthM).toBeNull();
    expect(critical.hasTrappedLeeWave).toBe(false);

    // Coherent cross-ridge flow (270° -> 270°): signed mean = +10 m/s -> positive Scorer l².
    const aligned = mountainWaveProfile(
      [
        {
          pressureHpa: 850,
          heightM: 1500,
          temperatureC: 6,
          windSpeedMps: 10,
          windDirectionDeg: 270,
        },
        {
          pressureHpa: 800,
          heightM: 2200,
          temperatureC: 8,
          windSpeedMps: 10,
          windDirectionDeg: 270,
        },
      ],
      { crossRidgeBearingDeg: 270 },
    );
    expect(aligned.layers[0].scorerSquaredPerM2).toBeGreaterThan(0);

    // Without crossRidgeBearingDeg, a 70° intra-layer shift (> default 60°) rejects the layer.
    const sheared = mountainWaveProfile([
      { pressureHpa: 850, heightM: 1500, temperatureC: 6, windSpeedMps: 10, windDirectionDeg: 200 },
      { pressureHpa: 800, heightM: 2200, temperatureC: 8, windSpeedMps: 10, windDirectionDeg: 275 },
    ]);
    expect(sheared.layers[0].scorerSquaredPerM2).toBeNull();
  });
});

describe("daylightWindowForDate and assessEveningGlassOff", () => {
  it("computes sunrise, sunset, solar noon, twilight, and evening glass-off window", () => {
    const daylight = daylightWindowForDate("2026-08-09", 49.29, -117.18);
    expect(daylight).not.toBeNull();
    expect(daylight!.daylightMinutes).toBeGreaterThan(840);
    expect(daylight!.civilDawn.getTime()).toBeLessThan(daylight!.sunrise.getTime());
    expect(daylight!.civilDusk.getTime()).toBeGreaterThan(daylight!.sunset.getTime());
    expect(daylight!.eveningGlassOff.end.getTime()).toBe(daylight!.sunset.getTime());
    expect(
      (daylight!.eveningGlassOff.end.getTime() - daylight!.eveningGlassOff.start.getTime()) /
        60_000,
    ).toBeCloseTo(120, 6);
  });

  it("identifies a favorable smooth dry evening glass-off after daytime thermals", () => {
    const base = deterministicProfile();
    // 2026-08-09 sunset at Dundee (49.29N, -117.18W) is ~03:20Z on 2026-08-10 (20:20 PDT).
    const midday = {
      ...base.hours[0],
      validAt: "2026-08-09T21:00:00Z", // 14:00 PDT
      derived: { ...base.hours[0].derived, thermalVelocityMps: 2.2 },
    };
    const glassOff = {
      ...base.hours[0],
      validAt: "2026-08-10T02:00:00Z", // 19:00 PDT, inside pre-sunset window
      surface: {
        ...base.hours[0].surface,
        windSpeedMps: 2.5,
        precipitationMmHr: 0,
      },
      derived: { ...base.hours[0].derived, thermalVelocityMps: 0.7 },
    };
    const assessment = assessEveningGlassOff([midday, glassOff], {
      dateKey: "2026-08-09",
      latitude: 49.29,
      longitude: -117.18,
      timeZone: "America/Vancouver",
    });
    expect(assessment).not.toBeNull();
    expect(assessment!.favorable).toBe(true);
    expect(assessment!.convectionSettling).toBe(true);
    expect(assessment!.dry).toBe(true);
    expect(assessment!.hours).toEqual(["2026-08-10T02:00:00Z"]);
  });

  it("does not report convectionSettling without stronger prior daytime convection", () => {
    const base = deterministicProfile();
    const eveningOnly = {
      ...base.hours[0],
      validAt: "2026-08-10T02:00:00Z", // 19:00 PDT, inside pre-sunset window
      surface: { ...base.hours[0].surface, windSpeedMps: 2.5, precipitationMmHr: 0 },
      derived: { ...base.hours[0].derived, thermalVelocityMps: 0.7 },
    };
    const noPrior = assessEveningGlassOff([eveningOnly], {
      dateKey: "2026-08-09",
      latitude: 49.29,
      longitude: -117.18,
      timeZone: "America/Vancouver",
    });
    expect(noPrior).not.toBeNull();
    expect(noPrior!.convectionSettling).toBe(false);
    expect(noPrior!.favorable).toBe(false);

    // Even with a prior hour, if daytime w* never exceeded evening w*, convection is NOT settling.
    const weakMidday = {
      ...base.hours[0],
      validAt: "2026-08-09T21:00:00Z",
      derived: { ...base.hours[0].derived, thermalVelocityMps: 0.6 },
    };
    const risingIntoEvening = assessEveningGlassOff([weakMidday, eveningOnly], {
      dateKey: "2026-08-09",
      latitude: 49.29,
      longitude: -117.18,
      timeZone: "America/Vancouver",
    });
    expect(risingIntoEvening!.convectionSettling).toBe(false);
    expect(risingIntoEvening!.favorable).toBe(false);
  });
});
