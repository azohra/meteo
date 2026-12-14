/**
 * Structural observation input types shared by the Meteogram live-station
 * overlay and the forecast-vs-observation verification scorer.
 *
 * Deliberately decoupled from `@azohra/meteo.station`: a plain `{ observedAt,
 * windSpeedMps, ... }` object, `@azohra/meteo.station`'s `Reading`,
 * `HistoryPoint`, `LiveSample`, `Station`, `StationHistory`, `History`, and
 * `LiveSamples` all satisfy these interfaces structurally with zero adapter
 * boilerplate.
 */

/** One timestamped surface station measurement. */
export interface ObservedWindPoint {
  readonly observedAt: string;
  /** Mean or instantaneous wind speed, m/s. */
  readonly windSpeedMps?: number | null;
  /** Structural alias for `@azohra/meteo.station`'s `Reading` and `HistoryPoint`. */
  readonly windAvgMps?: number | null;
  /** Structural alias for `@azohra/meteo.station`'s `LiveSample`. */
  readonly windMps?: number | null;
  /** Peak wind gust, m/s. */
  readonly windGustMps?: number | null;
  /** Meteorological wind direction (degrees FROM, 0-359); null when calm or unknown. */
  readonly windDirectionDeg?: number | null;
  /** Air temperature, degC. */
  readonly temperatureC?: number | null;
  /** Measured downward shortwave irradiance, W/m². */
  readonly irradianceWm2?: number | null;
  /** Structural alias for `@azohra/meteo.station`'s `Reading.conditions`. */
  readonly conditions?: {
    readonly solarRadiationWm2?: number | null;
  } | null;
}

/**
 * A surface station time series or live snapshot. Structurally satisfied by:
 * - `{ stationName?, points: ObservedWindPoint[] }`
 * - `@azohra/meteo.station`'s `Station` (ok or unavailable)
 * - `@azohra/meteo.station`'s `StationHistory`, `History`, and `LiveSamples`
 */
export interface ObservedStationSeries {
  readonly stationId?: string;
  readonly id?: string;
  readonly stationName?: string;
  readonly name?: string;
  readonly elevationM?: number | null;
  readonly points?: ReadonlyArray<ObservedWindPoint>;
  readonly reading?: ObservedWindPoint | null;
  readonly history?: { readonly points: ReadonlyArray<ObservedWindPoint> } | null;
  readonly samples?: { readonly points: ReadonlyArray<ObservedWindPoint> } | null;
}

/** Normalized, chronological station sample ready for plotting or scoring. */
export interface NormalizedObservationPoint {
  readonly observedAt: string;
  readonly timestampMs: number;
  readonly windSpeedMps: number | null;
  readonly windGustMps: number | null;
  readonly windDirectionDeg: number | null;
  readonly temperatureC: number | null;
  readonly irradianceWm2: number | null;
}

export interface NormalizedStationSeries {
  readonly stationId: string | null;
  readonly stationName: string;
  readonly elevationM: number | null;
  readonly points: ReadonlyArray<NormalizedObservationPoint>;
}

function finiteOrNull(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Normalizes one `ObservedWindPoint`, reconciling `windSpeedMps` / `windAvgMps` / `windMps` and nested `conditions.solarRadiationWm2`. */
export function normalizeObservedPoint(
  point: ObservedWindPoint,
): NormalizedObservationPoint | null {
  const timestampMs = Date.parse(point.observedAt);
  if (Number.isNaN(timestampMs)) return null;
  const windSpeedMps =
    finiteOrNull(point.windSpeedMps) ??
    finiteOrNull(point.windAvgMps) ??
    finiteOrNull(point.windMps);
  const windGustMps = finiteOrNull(point.windGustMps);
  const windDirectionDeg = finiteOrNull(point.windDirectionDeg);
  const temperatureC = finiteOrNull(point.temperatureC);
  const irradianceWm2 =
    finiteOrNull(point.irradianceWm2) ?? finiteOrNull(point.conditions?.solarRadiationWm2);
  return {
    observedAt: point.observedAt,
    timestampMs,
    windSpeedMps,
    windGustMps,
    windDirectionDeg,
    temperatureC,
    irradianceWm2,
  };
}

function fieldRichness(point: NormalizedObservationPoint): number {
  return (
    (point.windSpeedMps !== null ? 1 : 0) +
    (point.windGustMps !== null ? 1 : 0) +
    (point.windDirectionDeg !== null ? 1 : 0) +
    (point.temperatureC !== null ? 1 : 0) +
    (point.irradianceWm2 !== null ? 1 : 0)
  );
}

/**
 * Extracts and deduplicates all chronological samples from an
 * `ObservedStationSeries` (accepting `points`, `history.points`,
 * `samples.points`, and `reading`), keeping the richer record on identical
 * timestamps.
 */
export function extractObservedStationSeries(
  input: ObservedStationSeries | ReadonlyArray<ObservedWindPoint>,
): NormalizedStationSeries {
  const series: ObservedStationSeries = Array.isArray(input)
    ? { points: input }
    : (input as ObservedStationSeries);
  const raw: ObservedWindPoint[] = [];
  if (series.points) raw.push(...series.points);
  if (series.history?.points) raw.push(...series.history.points);
  if (series.samples?.points) raw.push(...series.samples.points);
  if (series.reading) raw.push(series.reading);

  const byTimestamp = new Map<number, NormalizedObservationPoint>();
  for (const item of raw) {
    const normalized = normalizeObservedPoint(item);
    if (normalized === null) continue;
    const existing = byTimestamp.get(normalized.timestampMs);
    if (!existing || fieldRichness(normalized) >= fieldRichness(existing)) {
      byTimestamp.set(normalized.timestampMs, normalized);
    }
  }

  const points = [...byTimestamp.values()].sort((a, b) => a.timestampMs - b.timestampMs);
  const stationId = series.stationId ?? series.id ?? null;
  const stationName = series.stationName ?? series.name ?? stationId ?? "station";
  const elevationM = finiteOrNull(series.elevationM);

  return { stationId, stationName, elevationM, points };
}

/** Binary-search lookup of the nearest normalized point within `maxOffsetMs` of `targetMs`. */
export function nearestNormalizedPoint(
  points: ReadonlyArray<NormalizedObservationPoint>,
  targetMs: number,
  maxOffsetMs: number,
): NormalizedObservationPoint | null {
  if (points.length === 0) return null;
  let low = 0;
  let high = points.length - 1;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (points[mid].timestampMs < targetMs) low = mid + 1;
    else high = mid;
  }
  let best: NormalizedObservationPoint | null = null;
  let bestDiff = Number.POSITIVE_INFINITY;
  for (const candidateIndex of [low - 1, low]) {
    if (candidateIndex < 0 || candidateIndex >= points.length) continue;
    const candidate = points[candidateIndex];
    const diff = Math.abs(candidate.timestampMs - targetMs);
    if (diff <= maxOffsetMs && diff < bestDiff) {
      bestDiff = diff;
      best = candidate;
    }
  }
  return best;
}
