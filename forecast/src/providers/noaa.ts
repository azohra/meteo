import {
  ECCODES_MISSING_VALUE,
  fetchIndex as gribFetchIndex,
  fetchRecord as gribFetchRecord,
  fetchRecordBatch as gribFetchRecordBatch,
  gridKey,
  nearestGridpoint,
  parseFields,
  parseGrid,
  parseProduct,
  sampleFieldValues,
  type FetchRecordBatchOptions,
  type GribField,
  type IdxFetch,
  type IdxRecord,
  type NearestGridpoint,
} from "@azohra/meteo.grib";
import {
  REQUEST_TIMEOUT_S,
  USER_AGENT,
  transportBackoff,
  type DownloadCounters,
  type TransportFetch,
} from "./transport.js";

export interface NoaaOptions {
  stats?: DownloadCounters;
  fetch?: TransportFetch;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

function retryingFetch(options: NoaaOptions): IdxFetch {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  return async (url, init) => {
    let lastError: Error | null = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      options.stats?.recordRequest(attempt > 0);
      const settle = options.stats?.timeRequest(url);
      try {
        const response = await fetchImpl(url, {
          headers: { "user-agent": USER_AGENT, ...init?.headers },
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_S * 1000),
        });
        if (response.status === 429 || response.status >= 500) {
          settle?.(0, false);
          lastError = new Error(`NOAA ${url} failed with ${response.status}`);
        } else {
          const raw = await response.arrayBuffer();
          const carried = response.status === 200 || response.status === 206;
          settle?.(carried ? raw.byteLength : 0, true);
          if (carried) {
            options.stats?.recordBytes(raw.byteLength);
          }
          return {
            status: response.status,
            text: async () => new TextDecoder().decode(new Uint8Array(raw)),
            arrayBuffer: async () => raw,
          };
        }
      } catch (error) {
        settle?.(0, false);
        lastError = error instanceof Error ? error : new Error(String(error));
      }
      if (attempt < 2) {
        await transportBackoff(attempt, options);
      }
    }
    throw lastError!;
  };
}

export async function fetchIndex(url: string, options: NoaaOptions = {}): Promise<IdxRecord[]> {
  return gribFetchIndex(retryingFetch(options), url);
}

export async function fetchRecord(
  url: string,
  record: IdxRecord,
  options: NoaaOptions = {},
): Promise<Uint8Array> {
  return gribFetchRecord(retryingFetch(options), url, record);
}

export async function fetchRecordBatch(
  url: string,
  records: readonly IdxRecord[],
  options: NoaaOptions & FetchRecordBatchOptions = {},
): Promise<Map<IdxRecord, Uint8Array>> {
  return gribFetchRecordBatch(retryingFetch(options), url, records, options);
}

export interface GridPointValue {
  value: number | null;
  latitude: number;
  longitude: number;
  distanceKm: number;
}

export interface SampleSite {
  slug: string;
  name: string;
  latitude: number;
  longitude: number;
}

export type NearestLookup = typeof nearestGridpoint;

export interface SampleOptions {
  nearest?: NearestLookup;
}

const gridPointsCache = new Map<string, Map<string, NearestGridpoint>>();

export function resetGridPointsCache(): void {
  gridPointsCache.clear();
}

function gridPoints(
  field: GribField,
  sites: readonly SampleSite[],
  maxDistanceKm: number,
  nearest: NearestLookup,
): Map<string, NearestGridpoint> {
  const key = [
    gridKey(field.section3),
    maxDistanceKm,
    ...sites.map((site) => `${site.slug},${site.latitude},${site.longitude}`),
  ].join("|");
  const cached = gridPointsCache.get(key);
  if (cached !== undefined) {
    return cached;
  }
  const grid = parseGrid(field.section3);
  const points = new Map<string, NearestGridpoint>();
  for (const site of sites) {
    const point = nearest(grid, site.latitude, site.longitude);
    if (point.distanceKm > maxDistanceKm) {
      throw new Error(
        `${site.name} is outside the model grid ` +
          `(nearest gridpoint ${point.distanceKm.toFixed(0)} km away)`,
      );
    }
    points.set(site.slug, point);
  }
  gridPointsCache.set(key, points);
  return points;
}

export function sampleSites(
  message: Uint8Array,
  sites: readonly SampleSite[],
  maxDistanceKm: number,
  options: SampleOptions = {},
): Record<string, GridPointValue> {
  const [field] = parseFields(message);
  if (field === undefined) {
    throw new Error("NOAA message contains no decodable field");
  }
  return sampleField(field, sites, maxDistanceKm, options.nearest ?? nearestGridpoint);
}

// GRIB2 code table 4.2, discipline 0 category 2.
const UGRD_PARAMETER_NUMBER = 2;
const VGRD_PARAMETER_NUMBER = 3;

export function sampleSitesUv(
  message: Uint8Array,
  sites: readonly SampleSite[],
  maxDistanceKm: number,
  options: SampleOptions = {},
): [Record<string, GridPointValue>, Record<string, GridPointValue>] {
  const nearest = options.nearest ?? nearestGridpoint;
  const byComponent = new Map<number, Record<string, GridPointValue>>();
  for (const field of parseFields(message)) {
    const component = parseProduct(field.section4).parameterNumber;
    byComponent.set(component, sampleField(field, sites, maxDistanceKm, nearest));
  }
  const u = byComponent.get(UGRD_PARAMETER_NUMBER);
  const v = byComponent.get(VGRD_PARAMETER_NUMBER);
  if (u === undefined || v === undefined) {
    throw new Error("NOAA paired-wind message is missing a U or V component");
  }
  return [u, v];
}

function sampleField(
  field: GribField,
  sites: readonly SampleSite[],
  maxDistanceKm: number,
  nearest: NearestLookup,
): Record<string, GridPointValue> {
  const points = gridPoints(field, sites, maxDistanceKm, nearest);
  const indices = Uint32Array.from(sites, (site) => points.get(site.slug)!.index);
  const sampled = sampleFieldValues(field, indices, { missingValue: ECCODES_MISSING_VALUE });
  const samples: Record<string, GridPointValue> = {};
  for (let i = 0; i < sites.length; i += 1) {
    const site = sites[i]!;
    const point = points.get(site.slug)!;
    const masked = sampled.missingMask !== undefined && sampled.missingMask[i] === 1;
    samples[site.slug] = {
      value: masked ? null : sampled.values[i]!,
      latitude: point.latitude,
      longitude: point.longitude,
      distanceKm: point.distanceKm,
    };
  }
  return samples;
}

// Not core's componentsToWind: that spells the conversion x/(π/180) and
// reports calm air as direction 0, either of which can move a published
// value. This multiply spelling is what the goldens pin.
export function windFromUv(uMs: number, vMs: number): [speedMps: number, directionDeg: number] {
  const speed = Math.hypot(uMs, vMs);
  const direction = (((Math.atan2(-uMs, -vMs) * (180 / Math.PI)) % 360) + 360) % 360;
  return [speed, direction];
}
