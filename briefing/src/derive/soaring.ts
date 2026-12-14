import { solarEventsForDate, type SolarEvents } from "@azohra/meteo.core";
import type { ForecastHour } from "../contract.js";
import { localDateKey } from "./day-window.js";
import { p50 } from "./ensemble.js";
import { mixingRatioKgKg, virtualTemperatureC } from "./moisture.js";
import {
  DRY_ADIABATIC_LAPSE_C_PER_M,
  RD_J_PER_KG_K,
  SATURATED_DEPRESSION_C,
  STANDARD_GRAVITY_MPS2,
} from "./parcel.js";
import { componentsToWind, windToComponents } from "./wind.js";

/** Specific heat of dry air at constant pressure, J/(kg·K). */
export const CP_DRY_J_PER_KG_K = 1004.67;

/** Poisson exponent Rd / Cp for dry-air potential temperature (dimensionless). */
export const RD_OVER_CP = 0.2857;

/** Virtual heat-flux moisture coupling coefficient: 0.61 * cp / Lv (K⁻¹). */
const VIRTUAL_LATENT_FACTOR_PER_K = 0.000245268;

/** Reference pressure for potential temperature, hPa. */
const REFERENCE_PRESSURE_HPA = 1000;

/** Standard tropospheric lapse rate used when reducing sea-level pressure to terrain, K/m. */
const STANDARD_LAPSE_K_PER_M = 0.0065;

export type SaturatedLevelInput =
  | { heightM: number; dewPointDepressionC: number }
  | { heightM: number; temperatureC: number; dewPointC: number };

export interface DeriveCloudBaseInputs {
  surfaceTemperatureC: number;
  /** 2 m dew point, degC. Supply either `surfaceDewPointC` or `surfaceDewPointDepressionC`. */
  surfaceDewPointC?: number;
  /** 2 m dew-point depression (T - Td), degC. */
  surfaceDewPointDepressionC?: number;
  modelElevationM: number;
  levels: ReadonlyArray<SaturatedLevelInput>;
}

export interface DeriveBoundaryLayerInputs {
  surfaceTemperatureC: number;
  modelElevationM: number;
  /** Levels ascending in height; levels at or below `modelElevationM` are ignored. */
  levels: ReadonlyArray<{ heightM: number; temperatureC: number }>;
}

export interface SurfacePressureInputs {
  surfaceTemperatureC: number;
  modelElevationM: number;
  /** Direct surface station pressure, hPa — wins when supplied. */
  surfacePressureHpa?: number | null;
  /** First retained isobaric level above ground, used for short-range hydrostatic reduction. */
  firstLevel?: { pressureHpa: number; heightM: number; temperatureC?: number } | null;
  /** Mean-sea-level pressure, hPa — hypsometric fallback when no level is available. */
  seaLevelPressureHpa?: number | null;
}

export interface DeriveThermalVelocityInputs extends SurfacePressureInputs {
  /** Optional 2 m dew point, degC — when supplied, buoyancy uses surface virtual temperature T_v. */
  surfaceDewPointC?: number | null;
  sensibleHeatFluxWm2: number;
  latentHeatFluxWm2: number;
  boundaryLayerDepthM: number;
}

/**
 * Lifting condensation level above ground, metres — Bolton (1980, Mon. Wea. Rev. 108, eq. 15).
 * Returns 0 when already saturated (`dewPointC >= temperatureC`).
 */
export function parcelLclAglM(temperatureC: number, dewPointC: number): number {
  if (!Number.isFinite(temperatureC) || !Number.isFinite(dewPointC)) return 0;
  if (dewPointC >= temperatureC) return 0;
  const temperatureK = temperatureC + 273.15;
  const dewPointK = dewPointC + 273.15;
  if (dewPointK <= 56) return 0;
  const lclTemperatureK =
    1 / (1 / (dewPointK - 56) + Math.log(temperatureK / dewPointK) / 800) + 56;
  return Math.max(0, (temperatureK - lclTemperatureK) / DRY_ADIABATIC_LAPSE_C_PER_M);
}

function levelDepressionC(level: SaturatedLevelInput): number {
  return "dewPointDepressionC" in level
    ? level.dewPointDepressionC
    : level.temperatureC - level.dewPointC;
}

/**
 * Lowest altitude (metres MSL) where the column's dew-point depression reaches
 * `SATURATED_DEPRESSION_C` (0.5 degC), linearly interpolated between bracketing nodes.
 * Null when the column stays drier than the threshold everywhere.
 */
export function firstSaturatedAltitudeM(
  surfaceDewPointDepressionC: number,
  modelElevationM: number,
  levels: ReadonlyArray<SaturatedLevelInput>,
): number | null {
  const profile: Array<[number, number]> = [
    [modelElevationM, surfaceDewPointDepressionC] as [number, number],
    ...levels
      .filter((level) => Number.isFinite(level.heightM) && level.heightM > modelElevationM)
      .map((level): [number, number] => [level.heightM, levelDepressionC(level)]),
  ]
    .filter(([heightM, depression]) => Number.isFinite(heightM) && Number.isFinite(depression))
    .sort((a, b) => a[0] - b[0]);

  if (profile.length === 0) return null;
  if (profile[0][1] <= SATURATED_DEPRESSION_C) return profile[0][0];

  for (let index = 1; index < profile.length; index += 1) {
    const [belowM, belowC] = profile[index - 1];
    const [aboveM, aboveC] = profile[index];
    if (aboveC <= SATURATED_DEPRESSION_C) {
      const spanC = belowC - aboveC;
      const fraction = spanC === 0 ? 0 : (belowC - SATURATED_DEPRESSION_C) / spanC;
      return belowM + fraction * (aboveM - belowM);
    }
  }
  return null;
}

/**
 * Effective cloud base (metres MSL): the lower of the Bolton surface-parcel LCL
 * and the first saturated column altitude, clamped to at least `modelElevationM`.
 */
export function deriveCloudBaseM(inputs: DeriveCloudBaseInputs): number {
  const depressionC =
    inputs.surfaceDewPointDepressionC ??
    (inputs.surfaceDewPointC !== undefined
      ? inputs.surfaceTemperatureC - inputs.surfaceDewPointC
      : 0);
  const dewPointC = inputs.surfaceDewPointC ?? inputs.surfaceTemperatureC - depressionC;

  let cloudBaseM = inputs.modelElevationM + parcelLclAglM(inputs.surfaceTemperatureC, dewPointC);
  const firstSaturatedM = firstSaturatedAltitudeM(
    depressionC,
    inputs.modelElevationM,
    inputs.levels,
  );
  if (firstSaturatedM !== null) {
    cloudBaseM = Math.min(cloudBaseM, firstSaturatedM);
  }
  return Number.isFinite(cloudBaseM)
    ? Math.max(inputs.modelElevationM, cloudBaseM)
    : inputs.modelElevationM;
}

/**
 * Parcel-derived convective boundary-layer depth (metres AGL): the height where a
 * dry-adiabatically lifted surface parcel ceases to be warmer than the model
 * environment. Returns `0` when the parcel is not buoyant at the first retained
 * level (a surface inversion or stable lowest layer — so `boundaryLayerTopM` is
 * honestly `null`) or when no levels exist above ground.
 */
export function deriveBoundaryLayerDepthM(inputs: DeriveBoundaryLayerInputs): number {
  const { surfaceTemperatureC, modelElevationM } = inputs;
  const levels = inputs.levels
    .filter((level) => Number.isFinite(level.heightM) && level.heightM > modelElevationM)
    .sort((a, b) => a.heightM - b.heightM);
  if (levels.length === 0) return 0;

  for (let index = 0; index < levels.length; index += 1) {
    const level = levels[index];
    const altitudeAglM = level.heightM - modelElevationM;
    const liftedParcelTemperatureC =
      surfaceTemperatureC - altitudeAglM * DRY_ADIABATIC_LAPSE_C_PER_M;
    if (liftedParcelTemperatureC > level.temperatureC) {
      continue;
    }

    // Surface inversion / stable lowest layer: the parcel was never buoyant
    // at the first retained level, so convective boundary-layer depth is zero.
    if (index === 0) {
      return 0;
    }

    const previous = levels[index - 1];
    const previousAglM = previous.heightM - modelElevationM;
    const layerThicknessM = level.heightM - previous.heightM;
    if (layerThicknessM <= 0) {
      return Math.max(0, previousAglM);
    }
    const lapse = (level.temperatureC - previous.temperatureC) / layerThicknessM;
    const denominator = DRY_ADIABATIC_LAPSE_C_PER_M + lapse;
    if (Math.abs(denominator) < 1e-5) {
      return Math.max(0, previousAglM);
    }
    return Math.max(
      0,
      (surfaceTemperatureC - previous.temperatureC + lapse * previousAglM) / denominator,
    );
  }

  return Math.max(0, levels[levels.length - 1].heightM - modelElevationM);
}

/**
 * Estimates local surface pressure (hPa) at `modelElevationM`: prefers explicit
 * `surfacePressureHpa`, then short-range hydrostatic reduction from `firstLevel`,
 * then hypsometric reduction from `seaLevelPressureHpa`. Null when no pressure
 * input is valid.
 */
export function estimateSurfacePressureHpa(inputs: SurfacePressureInputs): number | null {
  if (
    typeof inputs.surfacePressureHpa === "number" &&
    Number.isFinite(inputs.surfacePressureHpa) &&
    inputs.surfacePressureHpa > 0
  ) {
    return inputs.surfacePressureHpa;
  }

  const surfaceTempK = Math.max(150, inputs.surfaceTemperatureC + 273.15);

  if (
    inputs.firstLevel &&
    Number.isFinite(inputs.firstLevel.pressureHpa) &&
    inputs.firstLevel.pressureHpa > 0 &&
    Number.isFinite(inputs.firstLevel.heightM)
  ) {
    const levelTempK =
      inputs.firstLevel.temperatureC !== undefined &&
      Number.isFinite(inputs.firstLevel.temperatureC)
        ? Math.max(150, inputs.firstLevel.temperatureC + 273.15)
        : surfaceTempK;
    const meanTempK = (surfaceTempK + levelTempK) / 2;
    const dz = inputs.firstLevel.heightM - inputs.modelElevationM;
    return (
      inputs.firstLevel.pressureHpa *
      Math.exp((STANDARD_GRAVITY_MPS2 * dz) / (RD_J_PER_KG_K * meanTempK))
    );
  }

  if (
    typeof inputs.seaLevelPressureHpa === "number" &&
    Number.isFinite(inputs.seaLevelPressureHpa) &&
    inputs.seaLevelPressureHpa > 0 &&
    Number.isFinite(inputs.modelElevationM)
  ) {
    const meanColumnTempK = Math.max(
      150,
      surfaceTempK + (STANDARD_LAPSE_K_PER_M * inputs.modelElevationM) / 2,
    );
    return (
      inputs.seaLevelPressureHpa *
      Math.exp(
        (-STANDARD_GRAVITY_MPS2 * inputs.modelElevationM) / (RD_J_PER_KG_K * meanColumnTempK),
      )
    );
  }

  return null;
}

/** Local dry-air density rho = p / (Rd · T), kg/m³, with `pressureHpa` in hPa and `temperatureC` in degC. */
export function airDensityKgM3(pressureHpa: number, temperatureC: number): number {
  const temperatureK = Math.max(150, temperatureC + 273.15);
  return (pressureHpa * 100) / (RD_J_PER_KG_K * temperatureK);
}

/** Potential temperature theta = T · (1000 / p)^(Rd / Cp), kelvin. */
export function potentialTemperatureK(temperatureC: number, pressureHpa: number): number {
  const temperatureK = Math.max(150, temperatureC + 273.15);
  return temperatureK * (REFERENCE_PRESSURE_HPA / pressureHpa) ** RD_OVER_CP;
}

/**
 * Deardorff convective velocity scale w* (m/s):
 *   w* = [ (g / T_v) · (H_v / (ρ · c_p)) · z_i ]^(1/3)
 * Because the Exner factor `(1000 / p)^(Rd/Cp)` cancels identically between
 * `w'θ_v'` and `θ_v`, kinematic buoyancy flux divides by local absolute
 * (virtual when `surfaceDewPointC` is provided) temperature `T_v` rather than
 * potential temperature `θ`, avoiding a spurious elevation bias at mountain
 * sites while reflecting local air density `ρ(p_sfc, T_sfc)`. Returns 0 when
 * depth, virtual heat flux, or surface pressure is non-positive/missing.
 */
export function deriveThermalVelocityMps(inputs: DeriveThermalVelocityInputs): number {
  if (!(inputs.boundaryLayerDepthM > 0)) return 0;
  const surfacePressureHpa = estimateSurfacePressureHpa(inputs);
  if (surfacePressureHpa === null || !(surfacePressureHpa > 0)) return 0;

  const surfaceTemperatureK = Math.max(150, inputs.surfaceTemperatureC + 273.15);
  const virtualHeatFluxWm2 =
    inputs.sensibleHeatFluxWm2 +
    VIRTUAL_LATENT_FACTOR_PER_K * surfaceTemperatureK * inputs.latentHeatFluxWm2;
  if (!(virtualHeatFluxWm2 > 0)) return 0;

  const rho = airDensityKgM3(surfacePressureHpa, inputs.surfaceTemperatureC);
  const referenceTempK =
    typeof inputs.surfaceDewPointC === "number" && Number.isFinite(inputs.surfaceDewPointC)
      ? Math.max(
          150,
          virtualTemperatureC(
            inputs.surfaceTemperatureC,
            mixingRatioKgKg(
              Math.min(inputs.surfaceDewPointC, inputs.surfaceTemperatureC),
              surfacePressureHpa,
            ),
          ) + 273.15,
        )
      : surfaceTemperatureK;
  const kinematicVirtualHeatFlux = virtualHeatFluxWm2 / (rho * CP_DRY_J_PER_KG_K);
  return Math.cbrt(
    (STANDARD_GRAVITY_MPS2 / referenceTempK) *
      kinematicVirtualHeatFlux *
      inputs.boundaryLayerDepthM,
  );
}

/**
 * Climb-to-drift ratio: thermal velocity `w*` divided by mean climb-band wind speed.
 * Dimensionless measure of how upright thermals sit: low values (< 0.2) mean
 * wind-dominated drifted climbs; higher values (> 0.5) mean upright climbs.
 * Null when `thermalVelocityMps <= 0` or inputs are non-finite; `Infinity` when
 * calm (`meanWindSpeedMps === 0`) with positive lift.
 */
export function climbToDriftRatio(
  thermalVelocityMps: number,
  meanWindSpeedMps: number,
): number | null {
  if (
    !Number.isFinite(thermalVelocityMps) ||
    !Number.isFinite(meanWindSpeedMps) ||
    thermalVelocityMps <= 0 ||
    meanWindSpeedMps < 0
  ) {
    return null;
  }
  if (meanWindSpeedMps === 0) return Number.POSITIVE_INFINITY;
  return thermalVelocityMps / meanWindSpeedMps;
}

export interface ClimbBandDiagnosticsInputs {
  modelElevationM: number;
  launchElevationM?: number | null;
  surface: { windSpeedMps: number; windDirectionDeg: number };
  derived: {
    thermalVelocityMps: number;
    cloudBaseM: number;
    boundaryLayerTopM: number | null;
    usableLiftTopM: number | null;
  };
  levels: ReadonlyArray<{ heightM: number; windSpeedMps: number; windDirectionDeg: number }>;
  /** Altitude margin around [launch, lift top] when selecting in-band levels, metres. Default 200. */
  bandMarginM?: number;
}

export interface ClimbBandDiagnostics {
  /** Cloud base above model ground, metres AGL. */
  cloudBaseAglM: number;
  /** Cloud base above launch elevation, metres; null when no launch elevation was supplied. */
  cloudBaseAboveLaunchM: number | null;
  /** Depth of convective penetration above cloud base (`max(0, boundaryLayerTopM - cloudBaseM)`), metres. */
  cumulusDepthM: number;
  /** Scalar mean wind speed across the climb band, m/s; null when no climb band exists. */
  meanWindSpeedMps: number | null;
  /** Vector mean wind across the climb band; null when no climb band exists. */
  vectorMeanWind: { speedMps: number; directionDeg: number } | null;
  /** w* / meanWindSpeedMps; null when no positive lift or wind band exists. */
  climbToDriftRatio: number | null;
}

/**
 * Pure soaring climb-band diagnostics for one forecast hour: cloud-base AGL,
 * cumulus penetration depth, climb-band mean wind, and climb-to-drift ratio.
 */
export function climbBandDiagnostics(inputs: ClimbBandDiagnosticsInputs): ClimbBandDiagnostics {
  const { modelElevationM, launchElevationM = null, surface, derived, levels } = inputs;
  const bandMarginM = inputs.bandMarginM ?? 200;
  const cloudBaseAglM = Math.max(0, derived.cloudBaseM - modelElevationM);
  const cloudBaseAboveLaunchM =
    launchElevationM !== null ? derived.cloudBaseM - launchElevationM : null;
  const cumulusDepthM =
    derived.boundaryLayerTopM !== null && derived.boundaryLayerTopM > derived.cloudBaseM
      ? derived.boundaryLayerTopM - derived.cloudBaseM
      : 0;

  const effectiveLaunchM = launchElevationM ?? modelElevationM;
  const bandBottomM = effectiveLaunchM - bandMarginM;
  const bandTopM = derived.usableLiftTopM ?? derived.boundaryLayerTopM;
  if (bandTopM === null || effectiveLaunchM > bandTopM + bandMarginM) {
    return {
      cloudBaseAglM,
      cloudBaseAboveLaunchM,
      cumulusDepthM,
      meanWindSpeedMps: null,
      vectorMeanWind: null,
      climbToDriftRatio: null,
    };
  }

  const inBand = levels.filter(
    (level) =>
      level.heightM > modelElevationM &&
      level.heightM >= bandBottomM &&
      level.heightM <= bandTopM + bandMarginM,
  );
  if (inBand.length === 0 && effectiveLaunchM > modelElevationM + bandMarginM) {
    return {
      cloudBaseAglM,
      cloudBaseAboveLaunchM,
      cumulusDepthM,
      meanWindSpeedMps: null,
      vectorMeanWind: null,
      climbToDriftRatio: null,
    };
  }
  const samples =
    inBand.length > 0
      ? inBand
      : [{ windSpeedMps: surface.windSpeedMps, windDirectionDeg: surface.windDirectionDeg }];

  let speedSum = 0;
  let uSum = 0;
  let vSum = 0;
  for (const sample of samples) {
    speedSum += sample.windSpeedMps;
    const { uMps, vMps } = windToComponents(sample.windSpeedMps, sample.windDirectionDeg);
    uSum += uMps;
    vSum += vMps;
  }
  const meanWindSpeedMps = speedSum / samples.length;
  const vectorMeanWind = componentsToWind(uSum / samples.length, vSum / samples.length);

  return {
    cloudBaseAglM,
    cloudBaseAboveLaunchM,
    cumulusDepthM,
    meanWindSpeedMps,
    vectorMeanWind,
    climbToDriftRatio: climbToDriftRatio(derived.thermalVelocityMps, meanWindSpeedMps),
  };
}

export interface WaveLevelInput {
  pressureHpa: number;
  heightM: number;
  temperatureC: number;
  windSpeedMps: number;
  windDirectionDeg: number;
}

export interface MountainWaveOptions {
  /** Minimum layer mean wind speed (m/s) for computing a meaningful Scorer parameter and wave trapping. Default 4. */
  minWindSpeedMps?: number;
  /** Maximum ratio `l²_upper / l²_lower` between adjacent stable layers that flags a trapped lee-wave drop aloft. Default 0.4. */
  scorerDropRatio?: number;
  /** Maximum wind direction shift (degrees) between adjacent layers to remain a coherent flow for lee-wave trapping. Default 60. */
  maxDirectionShiftDeg?: number;
  /** Optional cross-ridge bearing (degrees FROM, normal to the ridge) onto which horizontal wind is projected. */
  crossRidgeBearingDeg?: number;
}

export interface WaveLayerDiagnostic {
  lowerHeightM: number;
  upperHeightM: number;
  midHeightM: number;
  thicknessM: number;
  /** Brunt-Väisälä frequency squared N² = (g / θ) · (dθ / dz), s⁻². Positive is statically stable. */
  bruntVaisalaSquaredS2: number;
  /** Brunt-Väisälä frequency N = √N², s⁻¹; null when statically neutral or unstable (N² <= 0). */
  bruntVaisalaPerS: number | null;
  /** Layer mean wind speed (or cross-ridge component when `crossRidgeBearingDeg` is set), m/s. */
  meanWindSpeedMps: number;
  /** Layer vector-mean wind direction, degrees FROM. */
  meanWindDirectionDeg: number;
  /** Scorer parameter squared l² = N² / U², m⁻²; null when unstable or below `minWindSpeedMps`. */
  scorerSquaredPerM2: number | null;
  /** Natural trapped lee wavelength λ = 2π / l, metres; null when `scorerSquaredPerM2` is null. */
  naturalWavelengthM: number | null;
}

export interface TrappedWaveLayer {
  /** Altitude (metres MSL) of the transition where l² drops sharply aloft. */
  transitionHeightM: number;
  lowerScorerSquaredPerM2: number;
  upperScorerSquaredPerM2: number;
  /** `upperScorerSquaredPerM2 / lowerScorerSquaredPerM2` — smaller values mean stronger trapping. */
  dropRatio: number;
  /** Natural wavelength estimated from the lower stable wave-bearing layer, metres. */
  wavelengthM: number | null;
}

export interface MountainWaveProfile {
  layers: ReadonlyArray<WaveLayerDiagnostic>;
  trappedWaveLayers: ReadonlyArray<TrappedWaveLayer>;
  hasTrappedLeeWave: boolean;
  /** Smallest `upper / lower` Scorer ratio across flagged trapped-wave transitions; null when none flagged. */
  minScorerDropRatio: number | null;
}

function circularDiffDeg(aDeg: number, bDeg: number): number {
  const delta = Math.abs(aDeg - bDeg) % 360;
  return delta > 180 ? 360 - delta : delta;
}

/**
 * Mountain-wave and lee-turbulence vertical profile across adjacent published
 * levels: Brunt-Väisälä frequency squared `N² = (g/θ) dθ/dz` and Scorer
 * parameter `l² = N² / U²`, flagging trapped lee-wave layers where `l²` drops
 * sharply aloft through coherent wind flow (Scorer 1949).
 */
export function mountainWaveProfile(
  levels: ReadonlyArray<WaveLevelInput>,
  options: MountainWaveOptions = {},
): MountainWaveProfile {
  const minWindSpeedMps = options.minWindSpeedMps ?? 4;
  const scorerDropRatio = options.scorerDropRatio ?? 0.4;
  const maxDirectionShiftDeg = options.maxDirectionShiftDeg ?? 60;
  const crossRidgeRad =
    options.crossRidgeBearingDeg !== undefined
      ? (options.crossRidgeBearingDeg * Math.PI) / 180
      : null;

  const sorted = levels
    .filter(
      (level) =>
        Number.isFinite(level.heightM) &&
        Number.isFinite(level.pressureHpa) &&
        level.pressureHpa > 0 &&
        Number.isFinite(level.temperatureC) &&
        Number.isFinite(level.windSpeedMps) &&
        Number.isFinite(level.windDirectionDeg),
    )
    .sort((a, b) => a.heightM - b.heightM);

  const layers: WaveLayerDiagnostic[] = [];
  const layerCoherent: boolean[] = [];
  const layerCrossSign: number[] = [];
  for (let i = 0; i + 1 < sorted.length; i += 1) {
    const lower = sorted[i];
    const upper = sorted[i + 1];
    const thicknessM = upper.heightM - lower.heightM;
    if (thicknessM <= 0) continue;

    const thetaLower = potentialTemperatureK(lower.temperatureC, lower.pressureHpa);
    const thetaUpper = potentialTemperatureK(upper.temperatureC, upper.pressureHpa);
    const thetaMean = (thetaLower + thetaUpper) / 2;
    const bruntVaisalaSquaredS2 =
      (STANDARD_GRAVITY_MPS2 / thetaMean) * ((thetaUpper - thetaLower) / thicknessM);
    const bruntVaisalaPerS = bruntVaisalaSquaredS2 > 0 ? Math.sqrt(bruntVaisalaSquaredS2) : null;

    const lowerVec = windToComponents(lower.windSpeedMps, lower.windDirectionDeg);
    const upperVec = windToComponents(upper.windSpeedMps, upper.windDirectionDeg);
    const vecMean = componentsToWind(
      (lowerVec.uMps + upperVec.uMps) / 2,
      (lowerVec.vMps + upperVec.vMps) / 2,
    );

    let meanWindSpeedMps: number;
    let coherent: boolean;
    let crossSign = 0;
    if (crossRidgeRad !== null) {
      const uLower =
        lower.windSpeedMps * Math.cos((lower.windDirectionDeg * Math.PI) / 180 - crossRidgeRad);
      const uUpper =
        upper.windSpeedMps * Math.cos((upper.windDirectionDeg * Math.PI) / 180 - crossRidgeRad);
      // Critical level (sign reversal or zero cross-ridge component inside layer) absorbs wave energy.
      coherent = uLower * uUpper > 0;
      const signedMean = (uLower + uUpper) / 2;
      meanWindSpeedMps = Math.abs(signedMean);
      crossSign = coherent ? Math.sign(signedMean) : 0;
    } else {
      meanWindSpeedMps = vecMean.speedMps;
      const intraLayerShift =
        lower.windSpeedMps > 0 && upper.windSpeedMps > 0
          ? circularDiffDeg(lower.windDirectionDeg, upper.windDirectionDeg)
          : 0;
      coherent = intraLayerShift <= maxDirectionShiftDeg;
    }

    const scorerSquaredPerM2 =
      coherent && bruntVaisalaSquaredS2 > 0 && meanWindSpeedMps >= minWindSpeedMps
        ? bruntVaisalaSquaredS2 / (meanWindSpeedMps * meanWindSpeedMps)
        : null;
    const naturalWavelengthM =
      scorerSquaredPerM2 !== null && scorerSquaredPerM2 > 0
        ? (2 * Math.PI) / Math.sqrt(scorerSquaredPerM2)
        : null;

    layers.push({
      lowerHeightM: lower.heightM,
      upperHeightM: upper.heightM,
      midHeightM: (lower.heightM + upper.heightM) / 2,
      thicknessM,
      bruntVaisalaSquaredS2,
      bruntVaisalaPerS,
      meanWindSpeedMps,
      meanWindDirectionDeg: vecMean.directionDeg,
      scorerSquaredPerM2,
      naturalWavelengthM,
    });
    layerCoherent.push(coherent);
    layerCrossSign.push(crossSign);
  }

  const trappedWaveLayers: TrappedWaveLayer[] = [];
  for (let i = 0; i + 1 < layers.length; i += 1) {
    const lower = layers[i];
    const upper = layers[i + 1];
    if (!layerCoherent[i] || !layerCoherent[i + 1]) continue;
    if (crossRidgeRad !== null && layerCrossSign[i] * layerCrossSign[i + 1] <= 0) continue;
    if (lower.scorerSquaredPerM2 === null || lower.scorerSquaredPerM2 <= 0) continue;
    if (upper.meanWindSpeedMps < minWindSpeedMps) continue;
    if (
      circularDiffDeg(lower.meanWindDirectionDeg, upper.meanWindDirectionDeg) > maxDirectionShiftDeg
    ) {
      continue;
    }
    // Upper layer either has much lower l² or turns neutral/unstable while coherent wind remains strong.
    const upperL2 = upper.scorerSquaredPerM2 ?? 0;
    const dropRatio = upperL2 / lower.scorerSquaredPerM2;
    if (dropRatio <= scorerDropRatio) {
      trappedWaveLayers.push({
        transitionHeightM: lower.upperHeightM,
        lowerScorerSquaredPerM2: lower.scorerSquaredPerM2,
        upperScorerSquaredPerM2: upperL2,
        dropRatio,
        wavelengthM: lower.naturalWavelengthM,
      });
    }
  }

  return {
    layers,
    trappedWaveLayers,
    hasTrappedLeeWave: trappedWaveLayers.length > 0,
    minScorerDropRatio:
      trappedWaveLayers.length > 0
        ? Math.min(...trappedWaveLayers.map((entry) => entry.dropRatio))
        : null,
  };
}

export interface DaylightWindowOptions {
  /** Nominal civil-twilight margin before sunrise and after sunset, minutes. Default 30. */
  twilightMinutes?: number;
  /** Lead time before sunset defining the evening glass-off window, minutes. Default 120. */
  glassOffLeadMinutes?: number;
}

export interface DaylightWindow extends SolarEvents {
  dateKey: string;
  solarNoon: Date;
  daylightMinutes: number;
  civilDawn: Date;
  civilDusk: Date;
  /** Pre-sunset evening glass-off window (`[sunset - glassOffLeadMinutes, sunset]`). */
  eveningGlassOff: { start: Date; end: Date };
}

/**
 * Daylight, twilight, and evening glass-off timing for a local calendar date at a
 * site, wired directly to `solarEventsForDate`. Null on polar day/night or invalid inputs.
 */
export function daylightWindowForDate(
  dateKey: string,
  latitude: number,
  longitude: number,
  options: DaylightWindowOptions = {},
): DaylightWindow | null {
  const events = solarEventsForDate(dateKey, latitude, longitude);
  if (events === null) return null;

  const twilightMs = (options.twilightMinutes ?? 30) * 60_000;
  const glassOffLeadMs = (options.glassOffLeadMinutes ?? 120) * 60_000;
  const sunriseMs = events.sunrise.getTime();
  const sunsetMs = events.sunset.getTime();

  return {
    dateKey,
    sunrise: events.sunrise,
    sunset: events.sunset,
    solarNoon: new Date((sunriseMs + sunsetMs) / 2),
    daylightMinutes: (sunsetMs - sunriseMs) / 60_000,
    civilDawn: new Date(sunriseMs - twilightMs),
    civilDusk: new Date(sunsetMs + twilightMs),
    eveningGlassOff: {
      start: new Date(Math.max(sunriseMs, sunsetMs - glassOffLeadMs)),
      end: events.sunset,
    },
  };
}

export interface GlassOffAssessmentOptions extends DaylightWindowOptions {
  dateKey: string;
  latitude: number;
  longitude: number;
  timeZone: string;
  /** Maximum surface wind speed considered smooth for evening glass-off, m/s. Default 6. */
  maxSurfaceWindMps?: number;
  /** Maximum surface gust considered smooth for evening glass-off, m/s. Default 9. */
  maxGustMps?: number;
  /** Maximum w* in the glass-off window (convection settling down), m/s. Default 1.4. */
  maxThermalVelocityMps?: number;
  /** Maximum precipitation rate, mm/h. Default 0.2. */
  maxPrecipMmHr?: number;
}

export interface EveningGlassOffAssessment {
  dateKey: string;
  window: { start: Date; end: Date };
  /** Forecast hours falling inside the pre-sunset glass-off window. */
  hours: ReadonlyArray<string>;
  /** True when the day had prior daytime heating that decays into smooth, dry evening air. */
  favorable: boolean;
  /** Whether daytime thermals peaked higher earlier in the day than during the glass-off window. */
  convectionSettling: boolean;
  dayPeakThermalVelocityMps: number | null;
  windowMaxThermalVelocityMps: number | null;
  windowMaxWindMps: number | null;
  windowMaxGustMps: number | null;
  dry: boolean;
}

/**
 * Evaluates a site forecast's evening glass-off potential on `dateKey` using the
 * pre-sunset window from `daylightWindowForDate`. Null when solar events are
 * unavailable or the forecast has no hours inside the glass-off window.
 */
export function assessEveningGlassOff(
  hours: ReadonlyArray<ForecastHour>,
  options: GlassOffAssessmentOptions,
): EveningGlassOffAssessment | null {
  const daylight = daylightWindowForDate(
    options.dateKey,
    options.latitude,
    options.longitude,
    options,
  );
  if (daylight === null) return null;

  const maxSurfaceWindMps = options.maxSurfaceWindMps ?? 6;
  const maxGustMps = options.maxGustMps ?? 9;
  const maxThermalVelocityMps = options.maxThermalVelocityMps ?? 1.4;
  const maxPrecipMmHr = options.maxPrecipMmHr ?? 0.2;

  const startMs = daylight.eveningGlassOff.start.getTime();
  const endMs = daylight.eveningGlassOff.end.getTime();

  const dayHours = hours.filter(
    (hour) => localDateKey(hour.validAt, options.timeZone) === options.dateKey,
  );
  const windowHours = dayHours.filter((hour) => {
    const ms = Date.parse(hour.validAt);
    return ms >= startMs && ms <= endMs;
  });
  if (windowHours.length === 0) return null;

  const dayWstars = dayHours
    .map((hour) => p50(hour.derived.thermalVelocityMps))
    .filter((v): v is number => v !== null);
  const dayPeakThermalVelocityMps = dayWstars.length > 0 ? Math.max(...dayWstars) : null;

  const priorDayWstars = dayHours
    .filter((hour) => Date.parse(hour.validAt) < startMs)
    .map((hour) => p50(hour.derived.thermalVelocityMps))
    .filter((v): v is number => v !== null);
  const priorPeakWstar = priorDayWstars.length > 0 ? Math.max(...priorDayWstars) : null;

  const windowWstars = windowHours
    .map((hour) => p50(hour.derived.thermalVelocityMps))
    .filter((v): v is number => v !== null);
  const windowWinds = windowHours
    .map((hour) => p50(hour.surface.windSpeedMps))
    .filter((v): v is number => v !== null);
  const windowGusts = windowHours
    .map((hour) => p50(hour.surface.windGustMps))
    .filter((v): v is number => v !== null);
  const windowPrecips = windowHours
    .map((hour) => p50(hour.surface.precipitationMmHr))
    .filter((v): v is number => v !== null);

  const windowMaxThermalVelocityMps = windowWstars.length > 0 ? Math.max(...windowWstars) : null;
  const windowMaxWindMps = windowWinds.length > 0 ? Math.max(...windowWinds) : null;
  const windowMaxGustMps = windowGusts.length > 0 ? Math.max(...windowGusts) : null;
  const dry = windowPrecips.every((rate) => rate <= maxPrecipMmHr);

  const convectionSettling =
    priorPeakWstar !== null &&
    windowMaxThermalVelocityMps !== null &&
    priorPeakWstar > 0.5 &&
    windowMaxThermalVelocityMps <= maxThermalVelocityMps &&
    windowMaxThermalVelocityMps < priorPeakWstar;

  const windSmooth =
    (windowMaxWindMps === null || windowMaxWindMps <= maxSurfaceWindMps) &&
    (windowMaxGustMps === null || windowMaxGustMps <= maxGustMps);

  return {
    dateKey: options.dateKey,
    window: daylight.eveningGlassOff,
    hours: windowHours.map((hour) => hour.validAt),
    favorable: convectionSettling && windSmooth && dry,
    convectionSettling,
    dayPeakThermalVelocityMps,
    windowMaxThermalVelocityMps,
    windowMaxWindMps,
    windowMaxGustMps,
    dry,
  };
}
