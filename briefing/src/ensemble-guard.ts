import type { DeterministicSiteForecast, EnsembleValue, Scalar, SiteForecast } from "./contract.js";

/** Schema-free runtime guard for ensemble percentile objects (keeps chart/derive entrypoints free of Zod). */
export function isEnsembleValue(value: Scalar): value is EnsembleValue {
  return typeof value === "object" && value !== null;
}

/** True for a full-dropout ensemble position — members: 0, every percentile null. */
export function isEnsembleDropout(value: Scalar): boolean {
  return isEnsembleValue(value) && value.members === 0;
}

function isPlainNumericScalar(value: Scalar | null | undefined): boolean {
  return value === undefined || value === null || typeof value === "number";
}

function recordHasOnlyNumericScalars(record: Record<string, unknown>): boolean {
  for (const value of Object.values(record)) {
    if (!isPlainNumericScalar(value as Scalar | null | undefined)) return false;
  }
  return true;
}

/**
 * Narrows a parsed profile to `DeterministicSiteForecast`: requires
 * `run.members === undefined` and verifies every scalar position across `hours`
 * is a plain number (or null/undefined), never an ensemble percentile object.
 */
export function isDeterministicProfile(
  profile: SiteForecast,
): profile is DeterministicSiteForecast {
  if (profile.run.members !== undefined) return false;
  for (const hour of profile.hours) {
    if (!recordHasOnlyNumericScalars(hour.surface)) return false;
    if (!recordHasOnlyNumericScalars(hour.derived)) return false;
    if (hour.smoke !== undefined && !recordHasOnlyNumericScalars(hour.smoke)) return false;
    for (const level of hour.levels) {
      if (!recordHasOnlyNumericScalars(level)) return false;
    }
  }
  return true;
}
