import type { Observation, ObservationDocument } from "../contract.js";

/** Clear-sky global horizontal irradiance, W/m², from the cosine of the solar zenith angle alone (Haurwitz: GHI = 1098 · cosθz · exp(−0.059 / cosθz)); zero when the sun is at or below the horizon. */
export function clearSkyGhiWm2(cosZenith: number): number {
  if (cosZenith <= 0) return 0;
  return 1098 * cosZenith * Math.exp(-0.059 / cosZenith);
}

const MIN_COS_ZENITH = 0.15;
const MAX_TRANSMITTANCE = 1.5;

/**
 * The fraction of the clear-sky expectation that actually arrived:
 * measured GHI over Haurwitz. Null when the sun is too low for the ratio
 * to mean anything; values modestly above 1 are real, and the result is
 * capped at 1.5 as an input-sanity bound.
 */
export function observedTransmittance(measuredWm2: number, cosZenith: number): number | null {
  if (cosZenith < MIN_COS_ZENITH) return null;
  if (!(measuredWm2 >= 0)) return null;
  const expectation = clearSkyGhiWm2(cosZenith);
  return Math.min(measuredWm2 / expectation, MAX_TRANSMITTANCE);
}

interface ParsedObservationIndex {
  timesMs: number[];
  sorted: boolean;
}

const observationIndexCache = new WeakMap<ReadonlyArray<Observation>, ParsedObservationIndex>();

function indexForObservations(observations: ReadonlyArray<Observation>): ParsedObservationIndex {
  let cached = observationIndexCache.get(observations);
  if (!cached) {
    const timesMs: number[] = [];
    let sorted = true;
    for (let i = 0; i < observations.length; i += 1) {
      const ms = Date.parse(observations[i].observedAt);
      timesMs.push(ms);
      if (i > 0 && (Number.isNaN(ms) || ms < timesMs[i - 1])) sorted = false;
    }
    cached = { timesMs, sorted };
    observationIndexCache.set(observations, cached);
  }
  return cached;
}

/**
 * The observation nearest an instant, within a tolerance — the join
 * primitive for putting measurements beside forecast hours: observations
 * sit at the product's native cadence, so an exact-key join never
 * matches. Null when nothing lies within the tolerance.
 */
export function nearestObservation(
  document: ObservationDocument,
  instant: string,
  maxOffsetMinutes = 30,
): { observation: Observation; offsetMinutes: number } | null {
  const target = Date.parse(instant);
  if (Number.isNaN(target) || document.observations.length === 0) return null;
  const { timesMs, sorted } = indexForObservations(document.observations);
  const maxOffsetMs = maxOffsetMinutes * 60_000;

  if (sorted) {
    let low = 0;
    let high = timesMs.length - 1;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (timesMs[mid] < target) low = mid + 1;
      else high = mid;
    }
    let bestIndex = -1;
    let bestDiffMs = Number.POSITIVE_INFINITY;
    for (const candidate of [low - 1, low]) {
      if (candidate < 0 || candidate >= timesMs.length) continue;
      const diffMs = Math.abs(timesMs[candidate] - target);
      if (diffMs <= maxOffsetMs && diffMs < bestDiffMs) {
        bestDiffMs = diffMs;
        bestIndex = candidate;
      }
    }
    return bestIndex === -1
      ? null
      : { observation: document.observations[bestIndex], offsetMinutes: bestDiffMs / 60_000 };
  }

  let best: { observation: Observation; offsetMinutes: number } | null = null;
  for (let i = 0; i < document.observations.length; i += 1) {
    const offsetMinutes = Math.abs(timesMs[i] - target) / 60_000;
    if (offsetMinutes > maxOffsetMinutes) continue;
    if (best === null || offsetMinutes < best.offsetMinutes) {
      best = { observation: document.observations[i], offsetMinutes };
    }
  }
  return best;
}
