import { mixingRatioKgKg, saturationMixingRatioKgKg, virtualTemperatureC } from "./moisture.js";

/**
 * Dry adiabatic lapse in degC per metre — the same constant the pipeline
 * uses to lift the surface parcel for boundary-layer top.
 */
export const DRY_ADIABATIC_LAPSE_C_PER_M = 0.0098;

/** Standard gravity, m/s² (ISO 2533:1975). */
export const STANDARD_GRAVITY_MPS2 = 9.80665;

/** Specific gas constant of dry air, J/(kg·K) (WMO / Wallace & Hobbs). */
export const RD_J_PER_KG_K = 287.05;

/** Dew-point depression threshold (degC) treated as saturated cloud — shared by cloud-base derivation and the renderer's dense-cloud hatch. */
export const SATURATED_DEPRESSION_C = 0.5;

/** Latent heat of vaporization near 0 degC, J/kg — held constant over the flyable band (Wallace & Hobbs 2006, table, sec. 3.5). */
const LV_J_PER_KG = 2.501e6;

/** Ratio of dry-air to water-vapour gas constants, Rd/Rv ≈ 0.622 (Wallace & Hobbs 2006, sec. 3.5.1). */
const RD_OVER_RV = 0.622;

/**
 * Dry-air specific heat, J/(kg·K), derived as g / Γd from the pipeline's
 * dry lapse constant so the moist lapse converges exactly onto the dry
 * leg as saturation mixing ratio goes to zero — one dry adiabat, not two.
 */
const CPD_J_PER_KG_K = STANDARD_GRAVITY_MPS2 / DRY_ADIABATIC_LAPSE_C_PER_M;

/**
 * TRIAL default for `entrainmentPerM`: 0, an undiluted pseudo-adiabatic
 * ascent. Caller-movable; bulk fractional entrainment for boundary-layer
 * thermals is commonly taken near 2e-4 per metre (Stull 1988, ch. 13).
 */
export const DEFAULT_ENTRAINMENT_PER_M = 0;

/** Integration step for entraining ascent, metres; published levels are always landed on exactly. */
const ASCENT_STEP_M = 10;

/** RK4 step for the smooth undiluted moist pseudo-adiabat, metres (global error < 1e-9 °C). */
const MOIST_RK4_STEP_M = 200;

/** Root-finding height tolerance for the analytic dry-leg LCL, metres. */
const LCL_TOLERANCE_M = 1e-9;

export interface ParcelLevelSample {
  heightM: number; // MSL
  envTempC: number;
  envVirtualTempC: number;
  parcelTempC: number;
  parcelVirtualTempC: number;
  /** parcelVirtualTempC − envVirtualTempC: positive means the parcel is buoyant at this level. */
  buoyancyC: number;
}

export interface ParcelAscent {
  /** One sample per input level, in the levels' published order. */
  levels: ReadonlyArray<ParcelLevelSample>;
  /** MSL; null when the column never saturates below its top. */
  lclM: number | null;
}

export interface ParcelOptions {
  /**
   * TRIAL craft parameter, caller-movable: bulk fractional entrainment
   * rate, per metre — the entraining-parcel relaxation
   * dX_parcel/dz += −λ (X_parcel − X_environment) for temperature and
   * vapour (Stull 1988, ch. 13). Default `DEFAULT_ENTRAINMENT_PER_M` (0):
   * an undiluted parcel.
   */
  entrainmentPerM?: number;
}

/**
 * ICAO standard atmosphere pressure, hPa, troposphere leg
 * (ISO 2533:1975): p(z) = 1013.25 (1 − 2.25577e-5 z)^5.25588. Fallback
 * when the caller supplies no pressure profile (`levels[].pressureHpa`,
 * `surface.pressureHpa`, or `surface.seaLevelPressureHpa`).
 */
export function isaPressureHpa(heightM: number): number {
  const factor = Math.max(0.05, 1 - 2.25577e-5 * heightM);
  return 1013.25 * factor ** 5.25588;
}

/**
 * Moist pseudo-adiabatic lapse rate, degC per metre:
 * Γm = g (1 + Lv w_s / (Rd T)) / (cpd + Lv² w_s ε / (Rd T²))
 * (AMS Glossary, "moist-adiabatic lapse rate"; Bohren & Albrecht 1998),
 * with Lv held constant and w_s from the Magnus saturation curve.
 */
export function moistLapseCPerM(temperatureC: number, pressureHpa: number): number {
  const temperatureK = temperatureC + 273.15;
  const ws = saturationMixingRatioKgKg(temperatureC, pressureHpa);
  return (
    (STANDARD_GRAVITY_MPS2 * (1 + (LV_J_PER_KG * ws) / (RD_J_PER_KG_K * temperatureK))) /
    (CPD_J_PER_KG_K +
      (LV_J_PER_KG * LV_J_PER_KG * ws * RD_OVER_RV) / (RD_J_PER_KG_K * temperatureK ** 2))
  );
}

interface EnvNode {
  heightM: number;
  temperatureC: number;
  dewPointC: number;
}

interface PressureNode {
  heightM: number;
  lnPressure: number;
  temperatureC: number;
}

/** Monotonic-cursor linear interpolation of the environment column in height (zero per-call allocation). */
function createEnvironmentLookup(nodes: readonly EnvNode[]): {
  tempAt: (heightM: number) => number;
  dewPointAt: (heightM: number) => number;
} {
  let cursor = 0;
  const lastIdx = nodes.length - 1;
  const locate = (heightM: number): number => {
    if (heightM < nodes[cursor].heightM) cursor = 0;
    while (cursor + 1 < lastIdx && heightM > nodes[cursor + 1].heightM) cursor += 1;
    return cursor;
  };
  const tempAt = (heightM: number): number => {
    if (heightM <= nodes[0].heightM) return nodes[0].temperatureC;
    if (heightM >= nodes[lastIdx].heightM) return nodes[lastIdx].temperatureC;
    const idx = locate(heightM);
    const lower = nodes[idx];
    const upper = nodes[idx + 1];
    const span = upper.heightM - lower.heightM;
    if (span <= 0) return upper.temperatureC;
    return (
      lower.temperatureC +
      ((heightM - lower.heightM) / span) * (upper.temperatureC - lower.temperatureC)
    );
  };
  const dewPointAt = (heightM: number): number => {
    if (heightM <= nodes[0].heightM) return nodes[0].dewPointC;
    if (heightM >= nodes[lastIdx].heightM) return nodes[lastIdx].dewPointC;
    const idx = locate(heightM);
    const lower = nodes[idx];
    const upper = nodes[idx + 1];
    const span = upper.heightM - lower.heightM;
    if (span <= 0) return upper.dewPointC;
    return (
      lower.dewPointC + ((heightM - lower.heightM) / span) * (upper.dewPointC - lower.dewPointC)
    );
  };
  return { tempAt, dewPointAt };
}

/**
 * Builds a log-pressure vertical profile from published level pressures and/or
 * surface/sea-level pressure, falling back to ISA only when no pressure
 * information is supplied. Uses a monotonic level cursor for O(1) ascending lookup.
 */
function buildPressureLookup(
  surface: {
    elevationM: number;
    temperatureC: number;
    pressureHpa?: number;
    seaLevelPressureHpa?: number;
  },
  levels: ReadonlyArray<{ heightM: number; temperatureC: number; pressureHpa?: number }>,
  envTempAt: (heightM: number) => number,
): (heightM: number) => number {
  const rawNodes: PressureNode[] = [];
  if (
    typeof surface.pressureHpa === "number" &&
    Number.isFinite(surface.pressureHpa) &&
    surface.pressureHpa > 0
  ) {
    rawNodes.push({
      heightM: surface.elevationM,
      lnPressure: Math.log(surface.pressureHpa),
      temperatureC: surface.temperatureC,
    });
  }
  for (const level of levels) {
    if (
      typeof level.pressureHpa === "number" &&
      Number.isFinite(level.pressureHpa) &&
      level.pressureHpa > 0 &&
      Number.isFinite(level.heightM)
    ) {
      rawNodes.push({
        heightM: level.heightM,
        lnPressure: Math.log(level.pressureHpa),
        temperatureC: level.temperatureC,
      });
    }
  }

  if (rawNodes.length === 0) {
    if (
      typeof surface.seaLevelPressureHpa === "number" &&
      Number.isFinite(surface.seaLevelPressureHpa) &&
      surface.seaLevelPressureHpa > 0
    ) {
      const scale = surface.seaLevelPressureHpa / 1013.25;
      return (heightM: number) => Math.max(1, scale * isaPressureHpa(heightM));
    }
    return isaPressureHpa;
  }

  let sorted = true;
  for (let i = 1; i < rawNodes.length; i += 1) {
    if (rawNodes[i].heightM <= rawNodes[i - 1].heightM) {
      sorted = false;
      break;
    }
  }
  let nodes: PressureNode[];
  if (sorted) {
    nodes = rawNodes;
  } else {
    rawNodes.sort((a, b) => a.heightM - b.heightM);
    nodes = [];
    for (const node of rawNodes) {
      const prev = nodes[nodes.length - 1];
      if (prev && prev.heightM === node.heightM) {
        nodes[nodes.length - 1] = node;
      } else {
        nodes.push(node);
      }
    }
  }

  let cursor = 0;
  const lastIdx = nodes.length - 1;
  return (heightM: number): number => {
    const first = nodes[0];
    if (heightM <= first.heightM) {
      const envT = envTempAt(heightM);
      const meanK = Math.max(150, (envT + first.temperatureC) / 2 + 273.15);
      const lnP =
        first.lnPressure +
        (STANDARD_GRAVITY_MPS2 * (first.heightM - heightM)) / (RD_J_PER_KG_K * meanK);
      return Math.max(1, Math.exp(lnP));
    }
    const last = nodes[lastIdx];
    if (heightM >= last.heightM) {
      const envT = envTempAt(heightM);
      const meanK = Math.max(150, (envT + last.temperatureC) / 2 + 273.15);
      const lnP =
        last.lnPressure -
        (STANDARD_GRAVITY_MPS2 * (heightM - last.heightM)) / (RD_J_PER_KG_K * meanK);
      return Math.max(1, Math.exp(lnP));
    }
    if (heightM < nodes[cursor].heightM) cursor = 0;
    while (cursor + 1 < lastIdx && heightM > nodes[cursor + 1].heightM) cursor += 1;
    const lower = nodes[cursor];
    const upper = nodes[cursor + 1];
    const span = upper.heightM - lower.heightM;
    if (span <= 0) return Math.max(1, Math.exp(upper.lnPressure));
    const fraction = (heightM - lower.heightM) / span;
    return Math.max(
      1,
      Math.exp(lower.lnPressure + fraction * (upper.lnPressure - lower.lnPressure)),
    );
  };
}

/**
 * Finds the exact LCL height in `(zLo, zHi]` where conserved mixing ratio `w0`
 * meets `w_s(T_dry(z), p(z))` using Illinois false-position on `ln(w0 / w_s)`
 * (which is nearly linear in height, converging to < 1 mm in 3-5 iterations).
 */
function refineUndilutedLcl(
  zLo: number,
  wsLo: number,
  zHi: number,
  wsHi: number,
  surfaceHeightM: number,
  surfaceTempC: number,
  w0: number,
  pressureAt: (heightM: number) => number,
): number {
  const lnW0 = Math.log(w0);
  let lo = zLo;
  let hi = zHi;
  let fLo = lnW0 - Math.log(Math.max(Number.MIN_VALUE, wsLo));
  let fHi = lnW0 - Math.log(Math.max(Number.MIN_VALUE, wsHi));
  if (fHi <= 0) return hi;
  let side = 0;
  let zMid = lo;
  for (let iter = 0; iter < 32; iter += 1) {
    if (hi - lo <= LCL_TOLERANCE_M) {
      return 0.5 * (lo + hi);
    }
    const denom = fHi - fLo;
    let cand = denom > 0 ? lo - (fLo * (hi - lo)) / denom : 0.5 * (lo + hi);
    if (!(cand > lo && cand < hi)) {
      cand = 0.5 * (lo + hi);
    }
    const wsCand = saturationMixingRatioKgKg(
      surfaceTempC - DRY_ADIABATIC_LAPSE_C_PER_M * (cand - surfaceHeightM),
      pressureAt(cand),
    );
    const fCand = lnW0 - Math.log(Math.max(Number.MIN_VALUE, wsCand));
    zMid = cand;
    if (Math.abs(fCand) < 1e-14) return zMid;
    if (fCand < 0) {
      lo = cand;
      fLo = fCand;
      if (side === -1) fHi *= 0.5;
      side = -1;
    } else {
      hi = cand;
      fHi = fCand;
      if (side === 1) fLo *= 0.5;
      side = 1;
    }
  }
  return zMid;
}

/**
 * Lifts one surface parcel through the hour's published levels: dry
 * adiabatic below the LCL, moist pseudo-adiabatic above (condensate
 * removed), buoyancy in virtual temperature (Doswell & Rasmussen 1994).
 * Uses published level/surface pressures interpolated in log-pressure when
 * supplied, falling back to the ICAO standard atmosphere otherwise.
 * The LCL comes from the ascent itself — conserved mixing ratio meeting
 * the Magnus saturation curve — so the two legs share one saturation
 * physics; `lclM` is null when the column never saturates below its top
 * level. Plain scalars only (resolve ensembles first); dew points above
 * temperature clamp to it; levels at or below surface elevation get the
 * unlifted parcel; samples come out at exactly the published levels.
 */
export function parcelAscent(
  surface: {
    temperatureC: number;
    dewPointC: number;
    elevationM: number;
    pressureHpa?: number;
    seaLevelPressureHpa?: number;
  },
  levels: ReadonlyArray<{
    heightM: number;
    temperatureC: number;
    dewPointC: number;
    pressureHpa?: number;
  }>,
  options?: ParcelOptions,
): ParcelAscent {
  const entrainmentPerM = options?.entrainmentPerM ?? DEFAULT_ENTRAINMENT_PER_M;
  const surfaceHeightM = surface.elevationM;
  const surfaceDewPointC = Math.min(surface.dewPointC, surface.temperatureC);

  // Build sorted, deduplicated environment nodes only once, skipping sort when already ascending.
  let envNodes: EnvNode[] = [
    { heightM: surfaceHeightM, temperatureC: surface.temperatureC, dewPointC: surfaceDewPointC },
  ];
  let envSorted = true;
  let prevEnvHeight = surfaceHeightM;
  for (let i = 0; i < levels.length; i += 1) {
    const level = levels[i];
    if (level.heightM <= surfaceHeightM) continue;
    if (level.heightM <= prevEnvHeight) envSorted = false;
    prevEnvHeight = level.heightM;
    envNodes.push({
      heightM: level.heightM,
      temperatureC: level.temperatureC,
      dewPointC: Math.min(level.dewPointC, level.temperatureC),
    });
  }
  if (!envSorted) {
    const rest = envNodes.slice(1).sort((a, b) => a.heightM - b.heightM);
    const deduped: EnvNode[] = [envNodes[0]];
    for (const node of rest) {
      const prev = deduped[deduped.length - 1];
      if (prev.heightM === node.heightM) {
        deduped[deduped.length - 1] = node;
      } else {
        deduped.push(node);
      }
    }
    envNodes = deduped;
  }

  const envLookup = createEnvironmentLookup(envNodes);
  const pressureAt = buildPressureLookup(surface, levels, envLookup.tempAt);
  const surfacePressureHpa = pressureAt(surfaceHeightM);
  const surfaceVapourKgKg = mixingRatioKgKg(surfaceDewPointC, surfacePressureHpa);
  const surfaceSatVapour = saturationMixingRatioKgKg(surface.temperatureC, surfacePressureHpa);

  let heightM = surfaceHeightM;
  let tempC = surface.temperatureC;
  let vapourKgKg = surfaceVapourKgKg;
  let saturated = surfaceVapourKgKg >= surfaceSatVapour;
  let lclM: number | null = saturated ? surfaceHeightM : null;

  // Fast check whether levels are already strictly ascending (common case).
  let strictlyAscending = true;
  for (let i = 1; i < levels.length; i += 1) {
    if (levels[i].heightM <= levels[i - 1].heightM) {
      strictlyAscending = false;
      break;
    }
  }
  const targets: number[] = strictlyAscending
    ? levels.map((level) => level.heightM)
    : [...new Set(levels.map((level) => level.heightM))].sort((a, b) => a - b);

  const sampleByHeight = new Map<number, { parcelTempC: number; parcelVapourKgKg: number }>();

  if (entrainmentPerM === 0) {
    // Analytic dry leg below LCL + RK4 moist pseudo-adiabat above LCL.
    let prevDryZ = surfaceHeightM;
    let prevDryWs = surfaceSatVapour;
    let currentP = surfacePressureHpa;

    const stepMoistTo = (targetM: number): void => {
      while (heightM < targetM) {
        const stepM = Math.min(MOIST_RK4_STEP_M, targetM - heightM);
        const halfStep = stepM * 0.5;
        const pMid = pressureAt(heightM + halfStep);
        const pNext = pressureAt(heightM + stepM);
        const k1 = -moistLapseCPerM(tempC, currentP);
        const k2 = -moistLapseCPerM(tempC + k1 * halfStep, pMid);
        const k3 = -moistLapseCPerM(tempC + k2 * halfStep, pMid);
        const k4 = -moistLapseCPerM(tempC + k3 * stepM, pNext);
        tempC += ((k1 + 2 * k2 + 2 * k3 + k4) * stepM) / 6;
        heightM += stepM;
        currentP = pNext;
      }
    };

    for (let i = 0; i < targets.length; i += 1) {
      const targetM = targets[i];
      if (targetM <= surfaceHeightM) {
        sampleByHeight.set(targetM, {
          parcelTempC: surface.temperatureC,
          parcelVapourKgKg: surfaceVapourKgKg,
        });
        continue;
      }

      if (!saturated) {
        const dryTempC =
          surface.temperatureC - DRY_ADIABATIC_LAPSE_C_PER_M * (targetM - surfaceHeightM);
        const targetP = pressureAt(targetM);
        const targetWs = saturationMixingRatioKgKg(dryTempC, targetP);
        if (surfaceVapourKgKg < targetWs || surfaceVapourKgKg <= 0) {
          prevDryZ = targetM;
          prevDryWs = targetWs;
          heightM = targetM;
          tempC = dryTempC;
          sampleByHeight.set(targetM, {
            parcelTempC: dryTempC,
            parcelVapourKgKg: surfaceVapourKgKg,
          });
          continue;
        }
        // Saturation crossed in (prevDryZ, targetM]: locate the exact LCL and switch to moist leg.
        const crossM = refineUndilutedLcl(
          prevDryZ,
          prevDryWs,
          targetM,
          targetWs,
          surfaceHeightM,
          surface.temperatureC,
          surfaceVapourKgKg,
          pressureAt,
        );
        lclM = crossM;
        heightM = crossM;
        tempC = surface.temperatureC - DRY_ADIABATIC_LAPSE_C_PER_M * (crossM - surfaceHeightM);
        currentP = pressureAt(crossM);
        saturated = true;
      }

      stepMoistTo(targetM);
      vapourKgKg = saturationMixingRatioKgKg(tempC, currentP);
      sampleByHeight.set(targetM, { parcelTempC: tempC, parcelVapourKgKg: vapourKgKg });
    }
  } else {
    // Entraining ascent: 10 m RK2 integration with monotonic environment/pressure cursors.
    const stepTo = (targetM: number): void => {
      while (heightM < targetM) {
        const stepM = Math.min(ASCENT_STEP_M, targetM - heightM);
        const halfStep = stepM * 0.5;
        const p1 = pressureAt(heightM);
        const envT1 = envLookup.tempAt(heightM);
        let dT1: number;
        let dW1: number;
        if (saturated) {
          dT1 = -moistLapseCPerM(tempC, p1) - entrainmentPerM * (tempC - envT1);
          dW1 = 0;
        } else {
          dT1 = -DRY_ADIABATIC_LAPSE_C_PER_M - entrainmentPerM * (tempC - envT1);
          dW1 =
            -entrainmentPerM * (vapourKgKg - mixingRatioKgKg(envLookup.dewPointAt(heightM), p1));
        }

        const midZ = heightM + halfStep;
        const midT = tempC + dT1 * halfStep;
        const midW = vapourKgKg + dW1 * halfStep;
        const p2 = pressureAt(midZ);
        const envT2 = envLookup.tempAt(midZ);
        let dT2: number;
        let dW2: number;
        if (saturated) {
          dT2 = -moistLapseCPerM(midT, p2) - entrainmentPerM * (midT - envT2);
          dW2 = 0;
        } else {
          dT2 = -DRY_ADIABATIC_LAPSE_C_PER_M - entrainmentPerM * (midT - envT2);
          dW2 = -entrainmentPerM * (midW - mixingRatioKgKg(envLookup.dewPointAt(midZ), p2));
        }

        const nextTempC = tempC + dT2 * stepM;
        const nextVapour = saturated ? vapourKgKg : vapourKgKg + dW2 * stepM;
        const nextHeightM = heightM + stepM;

        if (!saturated) {
          const excessBefore = vapourKgKg - saturationMixingRatioKgKg(tempC, p1);
          const excessAfter =
            nextVapour - saturationMixingRatioKgKg(nextTempC, pressureAt(nextHeightM));
          if (excessAfter >= 0) {
            const fraction = excessBefore < 0 ? excessBefore / (excessBefore - excessAfter) : 0;
            const crossM = heightM + fraction * stepM;
            tempC = tempC + fraction * (nextTempC - tempC);
            heightM = crossM;
            saturated = true;
            lclM = crossM;
            vapourKgKg = saturationMixingRatioKgKg(tempC, pressureAt(heightM));
            continue;
          }
        }

        tempC = nextTempC;
        heightM = nextHeightM;
        vapourKgKg = saturated ? saturationMixingRatioKgKg(tempC, pressureAt(heightM)) : nextVapour;
      }
    };

    for (let i = 0; i < targets.length; i += 1) {
      const targetM = targets[i];
      if (targetM <= surfaceHeightM) {
        sampleByHeight.set(targetM, {
          parcelTempC: surface.temperatureC,
          parcelVapourKgKg: surfaceVapourKgKg,
        });
        continue;
      }
      stepTo(targetM);
      sampleByHeight.set(targetM, { parcelTempC: tempC, parcelVapourKgKg: vapourKgKg });
    }
  }

  const samples: ParcelLevelSample[] = levels.map((level) => {
    const parcel = sampleByHeight.get(level.heightM)!;
    const pressureHpa = level.pressureHpa ?? pressureAt(level.heightM);
    const envDewPointC = Math.min(level.dewPointC, level.temperatureC);
    const envVirtualTempC = virtualTemperatureC(
      level.temperatureC,
      mixingRatioKgKg(envDewPointC, pressureHpa),
    );
    const parcelVirtualTempC = virtualTemperatureC(parcel.parcelTempC, parcel.parcelVapourKgKg);
    return {
      heightM: level.heightM,
      envTempC: level.temperatureC,
      envVirtualTempC,
      parcelTempC: parcel.parcelTempC,
      parcelVirtualTempC,
      buoyancyC: parcelVirtualTempC - envVirtualTempC,
    };
  });

  return { levels: samples, lclM };
}

export interface TriggerTemperatureInput {
  surface: {
    temperatureC: number;
    dewPointC: number;
    elevationM: number;
    pressureHpa?: number;
    seaLevelPressureHpa?: number;
  };
  levels: ReadonlyArray<{
    heightM: number;
    temperatureC: number;
    dewPointC: number;
    pressureHpa?: number;
  }>;
  /** Optional launch elevation (MSL) used for dry-thermal fallback target altitude when the column never saturates. */
  launchElevationM?: number | null;
  /** Optional chronological same-day surface temperatures used to estimate the trigger UTC instant. */
  dayHours?: ReadonlyArray<{ validAt: string; temperatureC: number }>;
}

export interface TriggerTemperatureResult {
  /** Convective trigger surface temperature required to initiate deep thermals, degC. */
  temperatureC: number;
  /** Target altitude reached by the triggered dry thermal, metres MSL. */
  targetAltitudeM: number;
  /** Convective condensation level, metres MSL; null when the column stays unsaturated below its top. */
  cclM: number | null;
  /** True when the current surface temperature has reached or exceeded the trigger temperature. */
  reached: boolean;
  /** Estimated UTC instant when surface temperature crosses `temperatureC` upward during `dayHours`; null when not reached or `dayHours` omitted. */
  triggerAt: string | null;
}

/**
 * Computes convective trigger temperature (T_c): the surface temperature needed
 * for a dry surface parcel to erode any low-level cap and reach the Convective
 * Condensation Level (CCL), falling back to a minimum soaring depth above
 * ground/launch when the column stays unsaturated up to its top.
 */
export function triggerTemperature(
  input: TriggerTemperatureInput,
): TriggerTemperatureResult | null {
  const floorM = input.surface.elevationM;
  const above = [...input.levels]
    .filter((level) => Number.isFinite(level.heightM) && level.heightM > floorM)
    .sort((a, b) => a.heightM - b.heightM);
  if (above.length === 0) return null;

  const surfaceDewPointC = Math.min(input.surface.dewPointC, input.surface.temperatureC);
  const envNodes: EnvNode[] = [
    { heightM: floorM, temperatureC: input.surface.temperatureC, dewPointC: surfaceDewPointC },
    ...above.map((level) => ({
      heightM: level.heightM,
      temperatureC: level.temperatureC,
      dewPointC: Math.min(level.dewPointC, level.temperatureC),
    })),
  ];
  const envLookup = createEnvironmentLookup(envNodes);
  const pressureAt = buildPressureLookup(input.surface, above, envLookup.tempAt);
  const surfaceMixingRatio = mixingRatioKgKg(surfaceDewPointC, pressureAt(floorM));

  let cclM: number | null = null;
  const stepM = 20;
  const topHeightM = above[above.length - 1].heightM;
  let prevZ = floorM;
  let prevExcess =
    surfaceMixingRatio - saturationMixingRatioKgKg(input.surface.temperatureC, pressureAt(floorM));
  if (prevExcess >= 0) {
    cclM = floorM;
  } else {
    for (let z = floorM + stepM; z <= topHeightM + 1e-6; z += stepM) {
      const clampedZ = Math.min(z, topHeightM);
      const envT = envLookup.tempAt(clampedZ);
      const excess = surfaceMixingRatio - saturationMixingRatioKgKg(envT, pressureAt(clampedZ));
      if (excess >= 0) {
        const denom = prevExcess - excess;
        const fraction = denom === 0 ? 0 : prevExcess / denom;
        cclM = prevZ + fraction * (clampedZ - prevZ);
        break;
      }
      prevZ = clampedZ;
      prevExcess = excess;
      if (clampedZ >= topHeightM) break;
    }
  }

  const fallbackTargetM = Math.min(
    topHeightM,
    Math.max((input.launchElevationM ?? floorM) + 300, floorM + Math.min(800, topHeightM - floorM)),
  );
  const targetAltitudeM = cclM !== null && cclM > floorM + 50 ? cclM : fallbackTargetM;

  const sampleAltitudes: number[] = [
    ...above.filter((level) => level.heightM <= targetAltitudeM).map((level) => level.heightM),
    targetAltitudeM,
  ];
  let requiredTempC = Number.NEGATIVE_INFINITY;
  for (const z of sampleAltitudes) {
    const envT = envLookup.tempAt(z);
    const surfaceRequired = envT + DRY_ADIABATIC_LAPSE_C_PER_M * (z - floorM);
    if (surfaceRequired > requiredTempC) requiredTempC = surfaceRequired;
  }
  if (!Number.isFinite(requiredTempC)) return null;

  const REACHED_TOLERANCE_C = 0.05;
  const thresholdC = requiredTempC - REACHED_TOLERANCE_C;

  let triggerAt: string | null = null;
  if (input.dayHours && input.dayHours.length > 0) {
    const sortedHours = [...input.dayHours].sort(
      (a, b) => Date.parse(a.validAt) - Date.parse(b.validAt),
    );
    // Locate the daytime warming leg (lowest trough to subsequent highest peak) so
    // a warm pre-dawn midnight hour cooling toward dawn is never picked as triggerAt.
    let bestMinIdx = 0;
    let bestStart = 0;
    let bestEnd = 0;
    let bestGain = 0;
    for (let i = 1; i < sortedHours.length; i += 1) {
      if (sortedHours[i].temperatureC < sortedHours[bestMinIdx].temperatureC) {
        bestMinIdx = i;
      }
      const gain = sortedHours[i].temperatureC - sortedHours[bestMinIdx].temperatureC;
      if (gain > bestGain) {
        bestGain = gain;
        bestStart = bestMinIdx;
        bestEnd = i;
      }
    }

    if (bestGain > 0) {
      if (sortedHours[bestStart].temperatureC >= thresholdC) {
        triggerAt = sortedHours[bestStart].validAt;
      } else {
        for (let i = bestStart + 1; i <= bestEnd; i += 1) {
          const prev = sortedHours[i - 1];
          const next = sortedHours[i];
          if (next.temperatureC >= thresholdC) {
            const spanT = next.temperatureC - prev.temperatureC;
            const fraction =
              spanT <= 0
                ? 1
                : Math.min(1, Math.max(0, (requiredTempC - prev.temperatureC) / spanT));
            const t0 = Date.parse(prev.validAt);
            const t1 = Date.parse(next.validAt);
            const crossMs = Math.round((t0 + fraction * (t1 - t0)) / 60_000) * 60_000;
            triggerAt = new Date(crossMs).toISOString().replace(".000Z", "Z");
            break;
          }
        }
      }
    } else if (
      sortedHours[0].temperatureC === sortedHours[sortedHours.length - 1].temperatureC &&
      sortedHours[0].temperatureC >= thresholdC
    ) {
      triggerAt = sortedHours[0].validAt;
    }
  }

  return {
    temperatureC: Math.round(requiredTempC * 10) / 10,
    targetAltitudeM: Math.round(targetAltitudeM),
    cclM: cclM === null ? null : Math.round(cclM),
    reached: input.surface.temperatureC >= thresholdC,
    triggerAt,
  };
}
