export interface UsableLiftInputs {
  /** site.modelElevationM from the profile document. */
  modelElevationM: number;
  /** derived.boundaryLayerTopM (MSL); null when the hour has no boundary layer. */
  boundaryLayerTopM: number | null;
  /** derived.thermalVelocityMps (W*). */
  thermalVelocityMps: number;
  /** derived.cloudBaseM (MSL). */
  cloudBaseM: number;
  /** Optional levels kept for caller compatibility; the Deardorff core profile is evaluated analytically. */
  levels?: ReadonlyArray<{ heightM: number }>;
}

/** Normalized height where the Deardorff thermal core updraft profile peaks: z = 1 / 3.2 = 0.3125. */
const PEAK_NORMALIZED_HEIGHT = 0.3125;

/** Deardorff core updraft speed at normalized height z = altitudeAgl / boundaryLayerDepth. */
function coreUpdraftMps(thermalVelocityMps: number, normalizedHeight: number): number {
  return (
    thermalVelocityMps * 4 * Math.cbrt(Math.max(0, normalizedHeight)) * (1 - 0.8 * normalizedHeight)
  );
}

/**
 * Exact analytical crossing height z ∈ [0.3125, 1.0] where `coreUpdraftMps(w*, z) = sinkRateMps`.
 * Evaluating the closed-form Deardorff profile directly avoids coarse-grid overshoot
 * above `boundaryLayerTopM` and shallow-BL underestimation on sparse isobaric grids.
 */
function analyticalNormalizedTop(thermalVelocityMps: number, sinkRateMps: number): number {
  if (coreUpdraftMps(thermalVelocityMps, 1.0) >= sinkRateMps) return 1.0;
  let low = PEAK_NORMALIZED_HEIGHT;
  let high = 1.0;
  for (let step = 0; step < 32; step += 1) {
    const mid = (low + high) / 2;
    if (coreUpdraftMps(thermalVelocityMps, mid) > sinkRateMps) low = mid;
    else high = mid;
  }
  return (low + high) / 2;
}

/**
 * Height (MSL, metres) to which a pilot sinking at `sinkRateMps` can still
 * climb, or null when the strongest core never beats the sink rate. Always
 * satisfies `usableLiftTopM <= min(cloudBaseM, boundaryLayerTopM)`.
 */
export function usableLiftTopM(inputs: UsableLiftInputs, sinkRateMps = 1.0): number | null {
  const { modelElevationM, boundaryLayerTopM, thermalVelocityMps, cloudBaseM } = inputs;
  if (boundaryLayerTopM === null || !Number.isFinite(sinkRateMps)) return null;
  const boundaryLayerDepthM = boundaryLayerTopM - modelElevationM;
  if (boundaryLayerDepthM <= 0 || thermalVelocityMps <= 0) return null;
  if (sinkRateMps <= 0) return Math.min(cloudBaseM, boundaryLayerTopM);
  if (thermalVelocityMps * 2.02 < sinkRateMps) return null;

  const topAglM = analyticalNormalizedTop(thermalVelocityMps, sinkRateMps) * boundaryLayerDepthM;
  return Math.min(cloudBaseM, boundaryLayerTopM, modelElevationM + topAglM);
}
