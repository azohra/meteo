import { isEnsembleValue } from "../../ensemble-guard.js";
import { p50 } from "../../derive/ensemble.js";
import { round1, type CitedInstant, type Context } from "./shared.js";

/**
 * Emitted when a launch elevation is supplied and the model grid elevation
 * differs from launch by at least `thresholds.minAbsDeltaM`. Reports the
 * elevation offset and whether any hour's published lift top exceeds launch.
 */
export interface TerrainMismatchFinding {
  kind: "terrainMismatch";
  modelElevationM: number;
  /** Supplied launch elevation (`AnalyzeOptions.launch`) in metres MSL. */
  siteAltitudeM: number;
  /** `modelElevationM - siteAltitudeM`; negative when model terrain lies below launch. */
  deltaM: number;
  /** True if at least one hour's published lift top exceeds launch elevation. */
  liftTopEverReachesLaunch: boolean;
  thresholds: { minAbsDeltaM: number };
  evidence: {
    maxUsableLiftTopM: number | null;
    maxUsableLiftTopAt: CitedInstant | null;
    /** Maximum published p90 lift top for ensemble forecasts (null for deterministic forecasts), allowing comparison against the upper spread as well as the median. */
    maxUsableLiftTopP90M: number | null;
  };
}

export function findTerrainMismatch(context: Context): TerrainMismatchFinding[] {
  const { profile, thresholds } = context;
  const launch = context.launchElevationM;
  if (launch === null) return [];
  const delta = profile.site.modelElevationM - launch;
  if (Math.abs(delta) < thresholds.terrainMismatch.minAbsDeltaM) return [];

  let maxTop: number | null = null;
  let maxTopAt: CitedInstant | null = null;
  let maxTopP90: number | null = null;
  for (const hour of profile.hours) {
    const value = hour.derived.usableLiftTopM;
    const top = p50(value);
    if (top !== null && (maxTop === null || top > maxTop)) {
      maxTop = top;
      maxTopAt = context.cite(hour.validAt);
    }
    if (value !== null && isEnsembleValue(value) && value.p90 !== null) {
      if (maxTopP90 === null || value.p90 > maxTopP90) maxTopP90 = value.p90;
    }
  }
  return [
    {
      kind: "terrainMismatch",
      modelElevationM: profile.site.modelElevationM,
      siteAltitudeM: launch,
      deltaM: round1(delta),
      liftTopEverReachesLaunch: maxTop !== null && maxTop > launch,
      thresholds: { ...thresholds.terrainMismatch },
      evidence: {
        maxUsableLiftTopM: maxTop === null ? null : round1(maxTop),
        maxUsableLiftTopAt: maxTopAt,
        maxUsableLiftTopP90M: maxTopP90 === null ? null : round1(maxTopP90),
      },
    },
  ];
}
