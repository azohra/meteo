export interface UsableLiftInputs {
  /** site.modelElevationM from the profile document. */
  modelElevationM: number;
  /** derived.boundaryLayerTopM (MSL); null when the hour has no boundary layer. */
  boundaryLayerTopM: number | null;
  /** derived.thermalVelocityMps (W*). */
  thermalVelocityMps: number;
  /** derived.cloudBaseM (MSL). */
  cloudBaseM: number;
  /** hours[].levels — only heightM is read; must be ascending like the document. */
  levels: ReadonlyArray<{ heightM: number }>;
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
 * Exact analytical crossing height z ∈ [0.3125, 1.0] where `coreUpdraftMps(w*, z) = sinkRateMps`,
 * used when published levels do not resolve the updraft falloff inside the boundary layer
 * (e.g., levels-free models or columns that end before the updraft drops below sink).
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
 * climb, or null when the strongest core never beats the sink rate. The
 * default 1.0 m/s reproduces the published usableLiftTopM convention; other
 * sink rates answer "what about my glider?" without republishing anything.
 */
export function usableLiftTopM(inputs: UsableLiftInputs, sinkRateMps = 1.0): number | null {
  const { modelElevationM, boundaryLayerTopM, thermalVelocityMps, cloudBaseM, levels } = inputs;
  if (boundaryLayerTopM === null || !Number.isFinite(sinkRateMps)) return null;
  const boundaryLayerDepthM = boundaryLayerTopM - modelElevationM;
  if (boundaryLayerDepthM <= 0 || thermalVelocityMps <= 0) return null;
  if (sinkRateMps <= 0) return Math.min(cloudBaseM, boundaryLayerTopM);
  if (thermalVelocityMps * 2.02 < sinkRateMps) return null;

  let previousAltitudeAglM = boundaryLayerDepthM * 0.2;
  let previousUpdraftMps = thermalVelocityMps * 1.97;
  let evaluatedAnyLevel = false;

  for (const level of levels) {
    const altitudeAglM = level.heightM - modelElevationM;
    if (altitudeAglM < boundaryLayerDepthM * 0.25) continue;
    evaluatedAnyLevel = true;

    const normalizedHeight = altitudeAglM / boundaryLayerDepthM;
    const updraftMps = coreUpdraftMps(thermalVelocityMps, normalizedHeight);
    if (updraftMps <= sinkRateMps) {
      const deltaUpdraft = updraftMps - previousUpdraftMps;
      const fraction =
        deltaUpdraft === 0 ? 0 : clamp((sinkRateMps - previousUpdraftMps) / deltaUpdraft, 0, 1);
      return Math.min(
        cloudBaseM,
        modelElevationM + previousAltitudeAglM + fraction * (altitudeAglM - previousAltitudeAglM),
      );
    }
    if (level.heightM >= cloudBaseM) return cloudBaseM;
    previousAltitudeAglM = altitudeAglM;
    previousUpdraftMps = updraftMps;
  }

  // No published level resolved the updraft falloff below cloudBaseM: fall back
  // to the analytical core profile inside the boundary layer rather than
  // blindly claiming full boundary-layer height on marginal w*.
  if (!evaluatedAnyLevel) {
    const topAglM = analyticalNormalizedTop(thermalVelocityMps, sinkRateMps) * boundaryLayerDepthM;
    return Math.min(cloudBaseM, modelElevationM + topAglM);
  }
  const topUpdraftMps = coreUpdraftMps(thermalVelocityMps, 1.0);
  if (topUpdraftMps <= sinkRateMps && previousAltitudeAglM < boundaryLayerDepthM) {
    const deltaUpdraft = topUpdraftMps - previousUpdraftMps;
    const fraction =
      deltaUpdraft === 0 ? 0 : clamp((sinkRateMps - previousUpdraftMps) / deltaUpdraft, 0, 1);
    return Math.min(
      cloudBaseM,
      modelElevationM +
        previousAltitudeAglM +
        fraction * (boundaryLayerDepthM - previousAltitudeAglM),
    );
  }
  return Math.min(cloudBaseM, boundaryLayerTopM);
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}
