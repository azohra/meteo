import type { ForecastHour, ObservationDocument, SiteForecast } from "./contract.js";
import { p50 } from "./derive/ensemble.js";
import { clearSkyGhiWm2, nearestObservation } from "./derive/irradiance.js";
import { cosSolarZenith, isSmokeAwareProfile, smokeTransmittance } from "./derive/smoke.js";
import {
  extractObservedStationSeries,
  nearestNormalizedPoint,
  type NormalizedObservationPoint,
  type ObservedStationSeries,
  type ObservedWindPoint,
} from "./observations.js";

/** One forecast lead-time bin: `[minLeadHours, maxLeadHours)`. */
export interface LeadTimeBucket {
  label: string;
  /** Inclusive lower bound in hours from `run.referenceTime`. */
  minLeadHours: number;
  /** Exclusive upper bound in hours from `run.referenceTime` (`Infinity` for open-ended). */
  maxLeadHours: number;
}

export const DEFAULT_LEAD_TIME_BUCKETS: ReadonlyArray<LeadTimeBucket> = [
  { label: "0-12h", minLeadHours: 0, maxLeadHours: 12 },
  { label: "12-24h", minLeadHours: 12, maxLeadHours: 24 },
  { label: "24-48h", minLeadHours: 24, maxLeadHours: 48 },
  { label: "48h+", minLeadHours: 48, maxLeadHours: Number.POSITIVE_INFINITY },
];

export interface VerificationOptions {
  /** Lead-time bins; defaults to `DEFAULT_LEAD_TIME_BUCKETS` (0-12h, 12-24h, 24-48h, 48h+). */
  leadBuckets?: ReadonlyArray<LeadTimeBucket>;
  /** Maximum time difference (minutes) allowed when pairing a forecast hour with an observation. Default 30. */
  maxOffsetMinutes?: number;
  /** Minimum wind speed (m/s) required on BOTH forecast and observation before scoring circular direction error. Default 1.5. */
  calmThresholdMps?: number;
  /** Optional GOES-style satellite irradiance `ObservationDocument` for scoring downward shortwave error. */
  irradianceObservations?: ObservationDocument | null;
  /** Optional custom forecast irradiance estimator (W/m²); defaults to Kasten-Czeplak cloud attenuation over Haurwitz clear-sky GHI. */
  forecastIrradianceWm2?: (hour: ForecastHour, forecast: SiteForecast) => number | null;
}

/** Signed bias (forecast − observed), MAE, and RMSE over `n` matched samples. Null metrics when `n === 0`. */
export interface ScalarVerificationMetric {
  n: number;
  bias: number | null;
  mae: number | null;
  rmse: number | null;
}

/** Circular direction MAE (degrees, 0–180) over `n` non-calm matched samples. */
export interface DirectionVerificationMetric {
  n: number;
  maeDeg: number | null;
}

export interface VerificationMetrics {
  /** Total matched forecast hours that paired with at least one metric in this slice. */
  pairedHours: number;
  windSpeed: ScalarVerificationMetric;
  windDirection: DirectionVerificationMetric;
  temperature: ScalarVerificationMetric;
  irradiance: ScalarVerificationMetric;
}

export interface LeadBucketVerification extends VerificationMetrics {
  label: string;
  minLeadHours: number;
  maxLeadHours: number;
}

export interface ModelVerificationScorecard {
  model: string;
  siteId: string;
  runsEvaluated: number;
  pairedHours: number;
  overall: VerificationMetrics;
  byLeadBucket: ReadonlyArray<LeadBucketVerification>;
}

export interface VerificationResult {
  scorecards: ReadonlyArray<ModelVerificationScorecard>;
  overall: VerificationMetrics;
  byLeadBucket: ReadonlyArray<LeadBucketVerification>;
  runsEvaluated: number;
  pairedHours: number;
}

export type ScorecardRankingMetric =
  | "windSpeedRmse"
  | "windSpeedMae"
  | "windDirectionMae"
  | "temperatureMae"
  | "irradianceMae"
  | "composite";

export interface RankScorecardsOptions {
  /** Metric used to rank models (lower is better). Default `"composite"` (normalized average of available windSpeedRmse, windDirectionMae/30, and temperatureMae). */
  metric?: ScorecardRankingMetric;
  /** Minimum paired sample count required for a model to receive a numeric rank. Default 1. */
  minSamples?: number;
}

export interface RankedModelScorecard {
  /** 1-based rank among qualifying models, or null when disqualified by insufficient samples or missing metric. */
  rank: number | null;
  model: string;
  siteId: string;
  /** Lower is better; null when unrankable. */
  score: number | null;
  metric: ScorecardRankingMetric;
  scorecard: ModelVerificationScorecard;
  disqualifiedReason?: "insufficientSamples" | "metricUnavailable";
}

interface ScalarAccumulator {
  n: number;
  errorSum: number;
  absSum: number;
  sqSum: number;
}

interface BucketAccumulator {
  pairedHours: number;
  windSpeed: ScalarAccumulator;
  windDirectionN: number;
  windDirectionAbsSum: number;
  temperature: ScalarAccumulator;
  irradiance: ScalarAccumulator;
}

function createScalarAccumulator(): ScalarAccumulator {
  return { n: 0, errorSum: 0, absSum: 0, sqSum: 0 };
}

function createBucketAccumulator(): BucketAccumulator {
  return {
    pairedHours: 0,
    windSpeed: createScalarAccumulator(),
    windDirectionN: 0,
    windDirectionAbsSum: 0,
    temperature: createScalarAccumulator(),
    irradiance: createScalarAccumulator(),
  };
}

function addScalar(acc: ScalarAccumulator, forecastValue: number, observedValue: number): void {
  const err = forecastValue - observedValue;
  acc.n += 1;
  acc.errorSum += err;
  acc.absSum += Math.abs(err);
  acc.sqSum += err * err;
}

function roundMetric(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function finalizeScalar(acc: ScalarAccumulator): ScalarVerificationMetric {
  if (acc.n === 0) return { n: 0, bias: null, mae: null, rmse: null };
  return {
    n: acc.n,
    bias: roundMetric(acc.errorSum / acc.n),
    mae: roundMetric(acc.absSum / acc.n),
    rmse: roundMetric(Math.sqrt(acc.sqSum / acc.n)),
  };
}

function finalizeBucket(acc: BucketAccumulator): VerificationMetrics {
  return {
    pairedHours: acc.pairedHours,
    windSpeed: finalizeScalar(acc.windSpeed),
    windDirection: {
      n: acc.windDirectionN,
      maeDeg:
        acc.windDirectionN === 0 ? null : roundMetric(acc.windDirectionAbsSum / acc.windDirectionN),
    },
    temperature: finalizeScalar(acc.temperature),
    irradiance: finalizeScalar(acc.irradiance),
  };
}

function circularAbsErrorDeg(forecastDeg: number, observedDeg: number): number {
  const diff = ((((forecastDeg - observedDeg) % 360) + 540) % 360) - 180;
  return Math.abs(diff);
}

const MIN_DAYLIGHT_COS_ZENITH = 0.15;

/**
 * Default Kasten & Czeplak (1980) cloud-attenuated GHI estimate from a
 * forecast hour's `cloudCoverPercent` (and passive smoke AOT if present) over
 * Haurwitz clear-sky irradiance; null below the daylight zenith floor.
 */
function defaultForecastIrradianceWm2(hour: ForecastHour, forecast: SiteForecast): number | null {
  const cosZ = cosSolarZenith(hour.validAt, forecast.site.latitude, forecast.site.longitude);
  if (cosZ < MIN_DAYLIGHT_COS_ZENITH) return null;
  const cloudCover = p50(hour.surface.cloudCoverPercent);
  if (cloudCover === null) return null;
  const cloudFraction = Math.min(1, Math.max(0, cloudCover / 100));
  const cloudTransmittance = 1 - 0.75 * cloudFraction ** 3.4;
  let ghi = clearSkyGhiWm2(cosZ) * cloudTransmittance;
  if (hour.smoke && !isSmokeAwareProfile(forecast)) {
    const aot = p50(hour.smoke.aot);
    if (aot !== null && aot > 0) {
      ghi *= smokeTransmittance(aot, cosZ);
    }
  }
  return ghi;
}

function isObservationDocument(
  value: ObservedStationSeries | ReadonlyArray<ObservedWindPoint> | ObservationDocument | null,
): value is ObservationDocument {
  return (
    value !== null &&
    !Array.isArray(value) &&
    "observations" in value &&
    Array.isArray(value.observations)
  );
}

/**
 * Aligns one or more `SiteForecast` runs (archived or current) against surface
 * station observations and/or satellite DSR irradiance documents, computing
 * honest bias, MAE, RMSE, and calm-gated circular wind-direction MAE binned by
 * forecast lead time.
 */
export function scoreForecastAgainstObservations(
  forecasts: SiteForecast | ReadonlyArray<SiteForecast>,
  observations:
    | ObservedStationSeries
    | ReadonlyArray<ObservedWindPoint>
    | ObservationDocument
    | null,
  options: VerificationOptions = {},
): VerificationResult {
  const forecastList = Array.isArray(forecasts) ? forecasts : [forecasts];
  const buckets = options.leadBuckets ?? DEFAULT_LEAD_TIME_BUCKETS;
  const maxOffsetMinutes = options.maxOffsetMinutes ?? 30;
  const maxOffsetMs = maxOffsetMinutes * 60_000;
  const calmThresholdMps = options.calmThresholdMps ?? 1.5;
  const estimateIrradiance = options.forecastIrradianceWm2 ?? defaultForecastIrradianceWm2;

  let stationPoints: ReadonlyArray<NormalizedObservationPoint> = [];
  let dsrDocument: ObservationDocument | null = options.irradianceObservations ?? null;

  if (isObservationDocument(observations)) {
    dsrDocument = dsrDocument ?? observations;
  } else if (observations !== null) {
    stationPoints = extractObservedStationSeries(observations).points;
  }

  interface GroupState {
    model: string;
    siteId: string;
    runsEvaluated: number;
    overall: BucketAccumulator;
    buckets: BucketAccumulator[];
  }

  const groups = new Map<string, GroupState>();
  const globalOverall = createBucketAccumulator();
  const globalBuckets = buckets.map(() => createBucketAccumulator());

  const getGroup = (model: string, siteId: string): GroupState => {
    const key = `${model}\u0000${siteId}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        model,
        siteId,
        runsEvaluated: 0,
        overall: createBucketAccumulator(),
        buckets: buckets.map(() => createBucketAccumulator()),
      };
      groups.set(key, group);
    }
    return group;
  };

  for (const forecast of forecastList) {
    const group = getGroup(forecast.model, forecast.site.id);
    group.runsEvaluated += 1;
    const referenceMs = Date.parse(forecast.run.referenceTime);
    if (Number.isNaN(referenceMs)) continue;

    for (const hour of forecast.hours) {
      const validMs = Date.parse(hour.validAt);
      if (Number.isNaN(validMs)) continue;
      const leadHours = (validMs - referenceMs) / 3_600_000;
      if (leadHours < 0) continue;

      const bucketIndex = buckets.findIndex(
        (bucket) => leadHours >= bucket.minLeadHours && leadHours < bucket.maxLeadHours,
      );

      const stationPoint = nearestNormalizedPoint(stationPoints, validMs, maxOffsetMs);
      let dsrIrradiance: number | null = null;
      if (dsrDocument) {
        const matched = nearestObservation(dsrDocument, hour.validAt, maxOffsetMinutes);
        if (
          matched &&
          "downwardShortwaveWm2" in matched.observation &&
          (matched.observation.quality ?? 0) === 0
        ) {
          dsrIrradiance = matched.observation.downwardShortwaveWm2;
        }
      }
      const observedIrradiance = dsrIrradiance ?? stationPoint?.irradianceWm2 ?? null;

      const targetAccumulators: BucketAccumulator[] = [group.overall, globalOverall];
      if (bucketIndex >= 0) {
        targetAccumulators.push(group.buckets[bucketIndex], globalBuckets[bucketIndex]);
      }

      let hourPaired = false;

      if (stationPoint) {
        const fcWind = p50(hour.surface.windSpeedMps);
        const fcDir = p50(hour.surface.windDirectionDeg);
        const fcTemp = p50(hour.surface.temperatureC);

        if (fcWind !== null && stationPoint.windSpeedMps !== null) {
          hourPaired = true;
          for (const acc of targetAccumulators) {
            addScalar(acc.windSpeed, fcWind, stationPoint.windSpeedMps);
          }
          if (
            fcDir !== null &&
            stationPoint.windDirectionDeg !== null &&
            fcWind >= calmThresholdMps &&
            stationPoint.windSpeedMps >= calmThresholdMps
          ) {
            const dirError = circularAbsErrorDeg(fcDir, stationPoint.windDirectionDeg);
            for (const acc of targetAccumulators) {
              acc.windDirectionN += 1;
              acc.windDirectionAbsSum += dirError;
            }
          }
        }

        if (fcTemp !== null && stationPoint.temperatureC !== null) {
          hourPaired = true;
          for (const acc of targetAccumulators) {
            addScalar(acc.temperature, fcTemp, stationPoint.temperatureC);
          }
        }
      }

      if (observedIrradiance !== null) {
        const fcIrradiance = estimateIrradiance(hour, forecast);
        if (fcIrradiance !== null && Number.isFinite(fcIrradiance)) {
          hourPaired = true;
          for (const acc of targetAccumulators) {
            addScalar(acc.irradiance, fcIrradiance, observedIrradiance);
          }
        }
      }

      if (hourPaired) {
        for (const acc of targetAccumulators) {
          acc.pairedHours += 1;
        }
      }
    }
  }

  const scorecards: ModelVerificationScorecard[] = [...groups.values()]
    .sort((a, b) => a.model.localeCompare(b.model) || a.siteId.localeCompare(b.siteId))
    .map((group) => {
      const overall = finalizeBucket(group.overall);
      return {
        model: group.model,
        siteId: group.siteId,
        runsEvaluated: group.runsEvaluated,
        pairedHours: overall.pairedHours,
        overall,
        byLeadBucket: buckets.map((bucket, idx) => ({
          label: bucket.label,
          minLeadHours: bucket.minLeadHours,
          maxLeadHours: bucket.maxLeadHours,
          ...finalizeBucket(group.buckets[idx]),
        })),
      };
    });

  const overall = finalizeBucket(globalOverall);
  return {
    scorecards,
    overall,
    byLeadBucket: buckets.map((bucket, idx) => ({
      label: bucket.label,
      minLeadHours: bucket.minLeadHours,
      maxLeadHours: bucket.maxLeadHours,
      ...finalizeBucket(globalBuckets[idx]),
    })),
    runsEvaluated: forecastList.length,
    pairedHours: overall.pairedHours,
  };
}

function metricScore(
  scorecard: ModelVerificationScorecard,
  metric: ScorecardRankingMetric,
  minSamples: number,
): { score: number | null; reason?: "insufficientSamples" | "metricUnavailable" } {
  const m = scorecard.overall;
  if (metric === "windSpeedRmse") {
    if (m.windSpeed.n < minSamples) return { score: null, reason: "insufficientSamples" };
    return m.windSpeed.rmse === null
      ? { score: null, reason: "metricUnavailable" }
      : { score: m.windSpeed.rmse };
  }
  if (metric === "windSpeedMae") {
    if (m.windSpeed.n < minSamples) return { score: null, reason: "insufficientSamples" };
    return m.windSpeed.mae === null
      ? { score: null, reason: "metricUnavailable" }
      : { score: m.windSpeed.mae };
  }
  if (metric === "windDirectionMae") {
    if (m.windDirection.n < minSamples) return { score: null, reason: "insufficientSamples" };
    return m.windDirection.maeDeg === null
      ? { score: null, reason: "metricUnavailable" }
      : { score: m.windDirection.maeDeg };
  }
  if (metric === "temperatureMae") {
    if (m.temperature.n < minSamples) return { score: null, reason: "insufficientSamples" };
    return m.temperature.mae === null
      ? { score: null, reason: "metricUnavailable" }
      : { score: m.temperature.mae };
  }
  if (metric === "irradianceMae") {
    if (m.irradiance.n < minSamples) return { score: null, reason: "insufficientSamples" };
    return m.irradiance.mae === null
      ? { score: null, reason: "metricUnavailable" }
      : { score: m.irradiance.mae };
  }

  // Composite: average of dimensionless normalized errors across available
  // metrics (1 m/s wind RMSE ≈ 30° direction MAE ≈ 1.5 °C temperature MAE ≈ 100 W/m² GHI MAE).
  if (scorecard.pairedHours < minSamples) {
    return { score: null, reason: "insufficientSamples" };
  }
  const components: number[] = [];
  if (m.windSpeed.n >= minSamples && m.windSpeed.rmse !== null) {
    components.push(m.windSpeed.rmse);
  }
  if (m.windDirection.n >= minSamples && m.windDirection.maeDeg !== null) {
    components.push(m.windDirection.maeDeg / 30);
  }
  if (m.temperature.n >= minSamples && m.temperature.mae !== null) {
    components.push(m.temperature.mae / 1.5);
  }
  if (m.irradiance.n >= minSamples && m.irradiance.mae !== null) {
    components.push(m.irradiance.mae / 100);
  }
  if (components.length === 0) return { score: null, reason: "metricUnavailable" };
  const mean = components.reduce((sum, v) => sum + v, 0) / components.length;
  return { score: roundMetric(mean) };
}

/**
 * Ranks per-model verification scorecards from lowest error to highest.
 * Models below `minSamples` or missing the chosen metric trail at the end with
 * `rank: null` and an explicit `disqualifiedReason`.
 */
export function rankModelScorecards(
  scorecards: ReadonlyArray<ModelVerificationScorecard>,
  options: RankScorecardsOptions = {},
): RankedModelScorecard[] {
  const metric = options.metric ?? "composite";
  const minSamples = options.minSamples ?? 1;

  const evaluated = scorecards.map((scorecard) => {
    const result = metricScore(scorecard, metric, minSamples);
    return { scorecard, ...result };
  });

  const ranked = evaluated
    .filter((entry): entry is typeof entry & { score: number } => entry.score !== null)
    .sort(
      (a, b) =>
        a.score - b.score ||
        a.scorecard.model.localeCompare(b.scorecard.model) ||
        a.scorecard.siteId.localeCompare(b.scorecard.siteId),
    )
    .map<RankedModelScorecard>((entry, index) => ({
      rank: index + 1,
      model: entry.scorecard.model,
      siteId: entry.scorecard.siteId,
      score: entry.score,
      metric,
      scorecard: entry.scorecard,
    }));

  const unranked = evaluated
    .filter((entry) => entry.score === null)
    .sort(
      (a, b) =>
        a.scorecard.model.localeCompare(b.scorecard.model) ||
        a.scorecard.siteId.localeCompare(b.scorecard.siteId),
    )
    .map<RankedModelScorecard>((entry) => ({
      rank: null,
      model: entry.scorecard.model,
      siteId: entry.scorecard.siteId,
      score: null,
      metric,
      scorecard: entry.scorecard,
      ...(entry.reason ? { disqualifiedReason: entry.reason } : {}),
    }));

  return [...ranked, ...unranked];
}
