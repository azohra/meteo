import { roundContract } from "@azohra/meteo.briefing/contract";
import { deriveBoundaryLayerDepthM, deriveThermalVelocityMps } from "@azohra/meteo.briefing/derive";
import { z } from "zod";

export const CORRIDORS_SCHEMA_VERSION = 1;
export const CORRIDOR_SLAB_SCHEMA_VERSION = 1;
export const CORRIDOR_SLAB_FILENAME = "corridor-slab.json";
export const MPS_TO_KMH = 3.6;

/** Mean meridional km per degree latitude (matches terrain.ts WGS84 scale). */
const KM_PER_DEG_LAT = 111.132;
/** Equatorial km per degree longitude (matches terrain.ts WGS84 scale). */
const KM_PER_DEG_LON_AT_EQUATOR = 111.32;

const corridorSlugSchema = z
  .string()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "expected a lowercase hyphenated slug");

export const corridorDefinitionSchema = z
  .object({
    slug: corridorSlugSchema,
    name: z.string().min(1),
    bounds: z
      .tuple([
        z.number().finite().min(-180).max(180),
        z.number().finite().min(-90).max(90),
        z.number().finite().min(-180).max(180),
        z.number().finite().min(-90).max(90),
      ])
      .refine(([west, , east]) => west <= east, {
        message: "bounds west must be <= east",
      })
      .refine(([, south, , north]) => south <= north, {
        message: "bounds south must be <= north",
      }),
    spacingKm: z.number().finite().positive(),
  })
  .strict();

export const corridorsDocumentSchema = z.object({
  schemaVersion: z.literal(CORRIDORS_SCHEMA_VERSION),
  corridors: z.array(corridorDefinitionSchema).min(1),
});

export const CORRIDOR_FIELDS = ["slug", "name", "bounds", "spacingKm"] as const;

/** Bounding box in [west, south, east, north] geographic degrees. */
export type CorridorBounds = [west: number, south: number, east: number, north: number];

/** One corridor region declared in corridors.json. */
export interface CorridorDefinition {
  slug: string;
  name: string;
  bounds: CorridorBounds;
  spacingKm: number;
}

/** Top-level corridors.json envelope. */
export interface CorridorsDocument {
  schemaVersion: typeof CORRIDORS_SCHEMA_VERSION;
  corridors: CorridorDefinition[];
}

/** One deterministically generated lattice point belonging to a corridor. */
export interface CorridorLatticePoint {
  corridor: string;
  lat: number;
  lon: number;
}

/**
 * A corridor lattice point adapted for gridpoint samplers (ECCC Datamart,
 * NOAA, and ensemble builders). The `#` separator in `slug` cannot appear in
 * any valid catalogued site slug, preventing key collisions during joint
 * site + corridor sampling passes.
 */
export interface CorridorSampleTarget {
  slug: string;
  name: string;
  latitude: number;
  longitude: number;
  corridor: string;
  lat: number;
  lon: number;
}

export interface CorridorSlabCorridor {
  slug: string;
  name: string;
  spacingKm: number;
  bounds: CorridorBounds;
  pointCount: number;
}

export interface CorridorSlabPoint {
  corridor: string;
  lat: number;
  lon: number;
  elevationM: number | null;
}

export interface CorridorSlabFields {
  blhM?: (number | null)[];
  wStarMs?: (number | null)[];
  temp2mC?: (number | null)[];
  dewpoint2mC?: (number | null)[];
  wind10mKmh?: (number | null)[];
  wind10mDirDeg?: (number | null)[];
  gust10mKmh?: (number | null)[];
  wind850Kmh?: (number | null)[];
  wind850DirDeg?: (number | null)[];
  wind700Kmh?: (number | null)[];
  wind700DirDeg?: (number | null)[];
  cloudCoverPct?: (number | null)[];
  precipMm?: (number | null)[];
  capeJkg?: (number | null)[];
  pm25Ugm3?: (number | null)[];
  aod550?: (number | null)[];
}

export type CorridorSlabFieldName = keyof CorridorSlabFields;

/** Published `<model>/corridor-slab.json` 4D weather slab document. */
export interface CorridorSlabFile {
  schemaVersion: typeof CORRIDOR_SLAB_SCHEMA_VERSION;
  model: string;
  run: string;
  generatedAt: string;
  validTimes: string[];
  corridors: CorridorSlabCorridor[];
  points: CorridorSlabPoint[];
  fields: CorridorSlabFields;
}

/** Unrounded physical sample values for one (point, hour) cell. */
export interface CorridorSlabSample {
  blhM?: number | null;
  wStarMs?: number | null;
  temp2mC?: number | null;
  dewpoint2mC?: number | null;
  wind10mKmh?: number | null;
  wind10mDirDeg?: number | null;
  gust10mKmh?: number | null;
  wind850Kmh?: number | null;
  wind850DirDeg?: number | null;
  wind700Kmh?: number | null;
  wind700DirDeg?: number | null;
  cloudCoverPct?: number | null;
  precipMm?: number | null;
  capeJkg?: number | null;
  pm25Ugm3?: number | null;
  aod550?: number | null;
}

/** Mutable per-hour accumulator used by deterministic GRIB2 builders. */
export interface CorridorRawHour {
  temperatureC?: number;
  dewPointC?: number;
  dewPointDepressionC?: number;
  seaLevelPressureHpa?: number;
  sensibleHeatFluxWm2?: number;
  latentHeatFluxWm2?: number;
  windSpeedMps?: number;
  windDirectionDeg?: number;
  windGustMps?: number;
  wind850SpeedMps?: number;
  wind850DirectionDeg?: number;
  wind700SpeedMps?: number;
  wind700DirectionDeg?: number;
  cloudCoverPercent?: number;
  precipitationMm?: number;
  capeJkg?: number;
  pblHeightM?: number;
  pm25Ugm3?: number;
  aod550?: number;
  levels: Record<number, { pressureHpa: number; heightM?: number; temperatureC?: number }>;
}

export interface CorridorThermalInputs {
  elevationM: number | null;
  pblHeightM?: number | null;
  temp2mC: number | null;
  seaLevelPressureHpa?: number | null;
  sensibleHeatFluxWm2?: number | null;
  latentHeatFluxWm2?: number | null;
  levels?: ReadonlyArray<{ pressureHpa: number; heightM: number; temperatureC: number }>;
}

export interface BuildCorridorSlabInput {
  model: string;
  run: string;
  generatedAt: string;
  validTimes: readonly string[];
  corridors: readonly CorridorDefinition[];
  points: readonly CorridorSlabPoint[];
  /** Samples indexed by `[pointIdx][timeIdx]`. */
  samples: ReadonlyArray<ReadonlyArray<CorridorSlabSample>>;
}

/** Root-relative object key for a model's corridor weather slab. */
export function corridorSlabPath(modelSlug: string): string {
  return `${modelSlug}/${CORRIDOR_SLAB_FILENAME}`;
}

/** Row-major flat array index for `(pointIdx, timeIdx)` in `CorridorSlabFile.fields`. */
export function slabIndex(pointIdx: number, timeIdx: number, timeCount: number): number {
  return pointIdx * timeCount + timeIdx;
}

export function emptyCorridorRawHour(): CorridorRawHour {
  return { levels: {} };
}

/**
 * Parses corridor definitions from raw JSON text or an already-parsed object,
 * rejecting unknown fields, invalid bounds/spacing, and duplicate slugs.
 */
export function parseCorridors(
  input: string | unknown,
  source = "corridors.json",
): CorridorDefinition[] {
  const document: unknown = typeof input === "string" ? JSON.parse(input) : input;
  const version =
    typeof document === "object" && document !== null && !Array.isArray(document)
      ? (document as { schemaVersion?: unknown }).schemaVersion
      : undefined;
  if (version !== CORRIDORS_SCHEMA_VERSION) {
    throw new Error(
      `${source} declares schemaVersion ${String(version)}; ` +
        `this pipeline reads version ${CORRIDORS_SCHEMA_VERSION}`,
    );
  }
  const rawCorridors = (document as { corridors?: unknown }).corridors;
  if (!Array.isArray(rawCorridors) || rawCorridors.length === 0) {
    throw new Error(`${source} lists no corridors`);
  }
  for (const entry of rawCorridors) {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error(`${source} contains a non-object corridor entry`);
    }
    const record = entry as Record<string, unknown>;
    const label = `${source} corridor '${String(record.slug ?? "<unnamed>")}'`;
    const missing = CORRIDOR_FIELDS.filter((field) => !(field in record));
    if (missing.length > 0) {
      throw new Error(`${label} is missing ${missing.join(", ")}`);
    }
    const unknown = Object.keys(record)
      .filter((field) => !(CORRIDOR_FIELDS as readonly string[]).includes(field))
      .sort();
    if (unknown.length > 0) {
      throw new Error(`${label} carries unknown fields ${unknown.join(", ")}`);
    }
  }
  const parsed = corridorsDocumentSchema.safeParse(document);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    throw new Error(
      `${source} fails the corridors contract at ${issue.path.join(".")}: ${issue.message}`,
    );
  }
  const seen = new Set<string>();
  for (const corridor of parsed.data.corridors) {
    if (seen.has(corridor.slug)) {
      throw new Error(`${source} lists duplicate corridor slug '${corridor.slug}'`);
    }
    seen.add(corridor.slug);
  }
  return parsed.data.corridors.map((corridor) => ({
    slug: corridor.slug,
    name: corridor.name,
    bounds: [...corridor.bounds] as CorridorBounds,
    spacingKm: corridor.spacingKm,
  }));
}

/**
 * Merges one or more validated corridor catalogues into a single sorted list.
 * Identical duplicate slugs collapse; conflicting definitions throw loudly.
 */
export function mergeCorridors(
  catalogues: readonly (readonly CorridorDefinition[])[],
): CorridorDefinition[] {
  const bySlug = new Map<string, CorridorDefinition>();
  for (const catalogue of catalogues) {
    for (const corridor of catalogue) {
      const existing = bySlug.get(corridor.slug);
      if (existing !== undefined) {
        if (
          existing.name !== corridor.name ||
          existing.spacingKm !== corridor.spacingKm ||
          existing.bounds[0] !== corridor.bounds[0] ||
          existing.bounds[1] !== corridor.bounds[1] ||
          existing.bounds[2] !== corridor.bounds[2] ||
          existing.bounds[3] !== corridor.bounds[3]
        ) {
          throw new Error(
            `conflicting definitions for corridor '${corridor.slug}' across merged catalogues`,
          );
        }
        continue;
      }
      bySlug.set(corridor.slug, {
        slug: corridor.slug,
        name: corridor.name,
        bounds: [...corridor.bounds] as CorridorBounds,
        spacingKm: corridor.spacingKm,
      });
    }
  }
  if (bySlug.size === 0) {
    throw new Error("merged corridor catalogues list no corridors");
  }
  return [...bySlug.values()].sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
}

function roundZeroSafe(value: number, decimals: number): number {
  const rounded = roundContract(value, decimals);
  return Object.is(rounded, -0) ? 0 : rounded;
}

function roundCoord(value: number): number {
  return roundZeroSafe(value, 3);
}

/**
 * Deterministically generates lattice points (`lat`, `lon` rounded to 3
 * decimals) covering each corridor's `[west, south, east, north]` bounds with
 * approximately `spacingKm × spacingKm` cells (adjusting longitude step by
 * `cos(lat)` per latitude row).
 */
export function generateCorridorLattice(
  corridors: readonly CorridorDefinition[],
): CorridorLatticePoint[] {
  const points: CorridorLatticePoint[] = [];
  for (const corridor of corridors) {
    const [west, south, east, north] = corridor.bounds;
    const dLat = corridor.spacingKm / KM_PER_DEG_LAT;
    const latSpan = north - south;
    const rawLats: number[] = [];
    if (latSpan === 0) {
      rawLats.push(south);
    } else if (latSpan < dLat * 0.5) {
      rawLats.push((south + north) / 2);
    } else {
      const latSteps = Math.max(1, Math.round(latSpan / dLat));
      for (let i = 0; i <= latSteps; i += 1) {
        rawLats.push(south + (latSpan * i) / latSteps);
      }
    }

    const seen = new Set<string>();
    const lonSpan = east - west;
    for (const rawLat of rawLats) {
      const lat = roundCoord(rawLat);
      const cosLat = Math.cos((rawLat * Math.PI) / 180);
      const rawLons: number[] = [];
      if (lonSpan === 0) {
        rawLons.push(west);
      } else if (cosLat <= 1e-4) {
        rawLons.push((west + east) / 2);
      } else {
        const dLon = corridor.spacingKm / (KM_PER_DEG_LON_AT_EQUATOR * cosLat);
        if (lonSpan < dLon * 0.5) {
          rawLons.push((west + east) / 2);
        } else {
          const lonSteps = Math.max(1, Math.round(lonSpan / dLon));
          for (let j = 0; j <= lonSteps; j += 1) {
            rawLons.push(west + (lonSpan * j) / lonSteps);
          }
        }
      }
      for (const rawLon of rawLons) {
        const lon = roundCoord(rawLon);
        const key = `${lat},${lon}`;
        if (seen.has(key)) continue;
        seen.add(key);
        points.push({ corridor: corridor.slug, lat, lon });
      }
    }
  }
  return points;
}

/** Converts corridor definitions into sampler targets with collision-free internal slugs. */
export function corridorSampleTargets(
  corridors: readonly CorridorDefinition[],
): CorridorSampleTarget[] {
  return generateCorridorLattice(corridors).map((point, index) => ({
    slug: `corridor#${index}`,
    name: `${point.corridor} (${point.lat}, ${point.lon})`,
    latitude: point.lat,
    longitude: point.lon,
    corridor: point.corridor,
    lat: point.lat,
    lon: point.lon,
  }));
}

export function finiteOrNull(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * Derives `blhM` (AGL boundary-layer height) and Deardorff `wStarMs` (m/s)
 * from already-sampled GRIB2 variables using the canonical soaring formulas in
 * `@azohra/meteo.briefing/derive`.
 */
export function deriveCorridorBlhAndWStar(inputs: CorridorThermalInputs): {
  blhM: number | null;
  wStarMs: number | null;
} {
  const elevationM = finiteOrNull(inputs.elevationM);
  const pblHeightM = finiteOrNull(inputs.pblHeightM);
  const temp2mC = finiteOrNull(inputs.temp2mC);
  const seaLevelPressureHpa = finiteOrNull(inputs.seaLevelPressureHpa);
  const sensibleHeatFluxWm2 = finiteOrNull(inputs.sensibleHeatFluxWm2);
  const latentHeatFluxWm2 = finiteOrNull(inputs.latentHeatFluxWm2);

  const retainedLevels =
    elevationM !== null && inputs.levels !== undefined
      ? inputs.levels
          .filter(
            (level) =>
              Number.isFinite(level.heightM) &&
              Number.isFinite(level.temperatureC) &&
              Number.isFinite(level.pressureHpa) &&
              level.heightM > elevationM + 20,
          )
          .sort((a, b) => a.heightM - b.heightM)
      : [];

  const parcelBlhM =
    elevationM !== null && temp2mC !== null && retainedLevels.length > 0
      ? deriveBoundaryLayerDepthM({
          surfaceTemperatureC: temp2mC,
          modelElevationM: elevationM,
          levels: retainedLevels,
        })
      : null;

  const blhM =
    pblHeightM !== null
      ? Math.max(0, pblHeightM)
      : parcelBlhM !== null
        ? Math.max(0, parcelBlhM)
        : null;

  const wStarDepthM = parcelBlhM !== null ? parcelBlhM : blhM;
  let wStarMs: number | null = null;
  if (
    elevationM !== null &&
    temp2mC !== null &&
    sensibleHeatFluxWm2 !== null &&
    latentHeatFluxWm2 !== null &&
    wStarDepthM !== null
  ) {
    const firstLevel = retainedLevels.length > 0 ? retainedLevels[0]! : null;
    if (firstLevel !== null || (seaLevelPressureHpa !== null && seaLevelPressureHpa > 0)) {
      const value = deriveThermalVelocityMps({
        surfaceTemperatureC: temp2mC,
        modelElevationM: elevationM,
        firstLevel,
        seaLevelPressureHpa,
        sensibleHeatFluxWm2,
        latentHeatFluxWm2,
        boundaryLayerDepthM: wStarDepthM,
      });
      if (Number.isFinite(value)) {
        wStarMs = Math.max(0, value);
      }
    }
  }
  return { blhM, wStarMs };
}

/** Converts one deterministic builder's accumulated corridor hour into a slab sample. */
export function sampleFromCorridorRawHour(
  hour: CorridorRawHour,
  elevationM: number | null,
): CorridorSlabSample {
  const temp2mC = finiteOrNull(hour.temperatureC);
  const directDewPoint = finiteOrNull(hour.dewPointC);
  const depression = finiteOrNull(hour.dewPointDepressionC);
  const dewpoint2mC =
    directDewPoint !== null
      ? directDewPoint
      : temp2mC !== null && depression !== null
        ? temp2mC - depression
        : null;

  const levels: Array<{ pressureHpa: number; heightM: number; temperatureC: number }> = [];
  for (const level of Object.values(hour.levels)) {
    if (
      level.heightM !== undefined &&
      level.temperatureC !== undefined &&
      Number.isFinite(level.heightM) &&
      Number.isFinite(level.temperatureC)
    ) {
      levels.push({
        pressureHpa: level.pressureHpa,
        heightM: level.heightM,
        temperatureC: level.temperatureC,
      });
    }
  }

  const { blhM, wStarMs } = deriveCorridorBlhAndWStar({
    elevationM,
    pblHeightM: hour.pblHeightM,
    temp2mC,
    seaLevelPressureHpa: hour.seaLevelPressureHpa,
    sensibleHeatFluxWm2: hour.sensibleHeatFluxWm2,
    latentHeatFluxWm2: hour.latentHeatFluxWm2,
    levels,
  });

  const wind10mMps = finiteOrNull(hour.windSpeedMps);
  const gust10mMps = finiteOrNull(hour.windGustMps);
  const wind850Mps = finiteOrNull(hour.wind850SpeedMps);
  const wind700Mps = finiteOrNull(hour.wind700SpeedMps);

  return {
    blhM,
    wStarMs,
    temp2mC,
    dewpoint2mC,
    wind10mKmh: wind10mMps !== null ? Math.max(0, wind10mMps) * MPS_TO_KMH : null,
    wind10mDirDeg: finiteOrNull(hour.windDirectionDeg),
    gust10mKmh: gust10mMps !== null ? Math.max(0, gust10mMps) * MPS_TO_KMH : null,
    wind850Kmh: wind850Mps !== null ? Math.max(0, wind850Mps) * MPS_TO_KMH : null,
    wind850DirDeg: finiteOrNull(hour.wind850DirectionDeg),
    wind700Kmh: wind700Mps !== null ? Math.max(0, wind700Mps) * MPS_TO_KMH : null,
    wind700DirDeg: finiteOrNull(hour.wind700DirectionDeg),
    cloudCoverPct: finiteOrNull(hour.cloudCoverPercent),
    precipMm: finiteOrNull(hour.precipitationMm),
    capeJkg: finiteOrNull(hour.capeJkg),
    pm25Ugm3: finiteOrNull(hour.pm25Ugm3),
    aod550: finiteOrNull(hour.aod550),
  };
}

interface FieldSpec {
  name: CorridorSlabFieldName;
  quantize: (value: number | null | undefined) => number | null;
}

function quantizeScalar(
  value: number | null | undefined,
  decimals: number,
  options?: { min?: number; max?: number },
): number | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  let clamped = value;
  if (options?.min !== undefined && clamped < options.min) clamped = options.min;
  if (options?.max !== undefined && clamped > options.max) clamped = options.max;
  return roundZeroSafe(clamped, decimals);
}

function quantizeDirection(value: number | null | undefined): number | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  const wrapped = ((roundContract(value, 0) % 360) + 360) % 360;
  return Object.is(wrapped, -0) ? 0 : wrapped;
}

const SLAB_FIELD_SPECS: readonly FieldSpec[] = [
  { name: "blhM", quantize: (v) => quantizeScalar(v, 0, { min: 0 }) },
  { name: "wStarMs", quantize: (v) => quantizeScalar(v, 1, { min: 0 }) },
  { name: "temp2mC", quantize: (v) => quantizeScalar(v, 1) },
  { name: "dewpoint2mC", quantize: (v) => quantizeScalar(v, 1) },
  { name: "wind10mKmh", quantize: (v) => quantizeScalar(v, 1, { min: 0 }) },
  { name: "wind10mDirDeg", quantize: quantizeDirection },
  { name: "gust10mKmh", quantize: (v) => quantizeScalar(v, 1, { min: 0 }) },
  { name: "wind850Kmh", quantize: (v) => quantizeScalar(v, 1, { min: 0 }) },
  { name: "wind850DirDeg", quantize: quantizeDirection },
  { name: "wind700Kmh", quantize: (v) => quantizeScalar(v, 1, { min: 0 }) },
  { name: "wind700DirDeg", quantize: quantizeDirection },
  { name: "cloudCoverPct", quantize: (v) => quantizeScalar(v, 0, { min: 0, max: 100 }) },
  { name: "precipMm", quantize: (v) => quantizeScalar(v, 2, { min: 0 }) },
  { name: "capeJkg", quantize: (v) => quantizeScalar(v, 0, { min: 0 }) },
  { name: "pm25Ugm3", quantize: (v) => quantizeScalar(v, 1, { min: 0 }) },
  { name: "aod550", quantize: (v) => quantizeScalar(v, 2, { min: 0 }) },
];

/**
 * Quantizes and serializes in-domain corridor point samples into the compact
 * row-major `CorridorSlabFile` contract. Returns `null` when 0 points fall in
 * domain or `validTimes` is empty.
 */
export function buildCorridorSlab(input: BuildCorridorSlabInput): CorridorSlabFile | null {
  const pointCount = input.points.length;
  const timeCount = input.validTimes.length;
  if (pointCount === 0 || timeCount === 0) {
    return null;
  }

  const countByCorridor = new Map<string, number>();
  for (const point of input.points) {
    countByCorridor.set(point.corridor, (countByCorridor.get(point.corridor) ?? 0) + 1);
  }
  const slabCorridors: CorridorSlabCorridor[] = [];
  for (const corridor of input.corridors) {
    const count = countByCorridor.get(corridor.slug) ?? 0;
    if (count === 0) continue;
    slabCorridors.push({
      slug: corridor.slug,
      name: corridor.name,
      spacingKm: corridor.spacingKm,
      bounds: [...corridor.bounds] as CorridorBounds,
      pointCount: count,
    });
  }

  const slabPoints: CorridorSlabPoint[] = input.points.map((point) => ({
    corridor: point.corridor,
    lat: roundCoord(point.lat),
    lon: roundCoord(point.lon),
    elevationM:
      point.elevationM !== null && Number.isFinite(point.elevationM)
        ? roundZeroSafe(point.elevationM, 1)
        : null,
  }));

  const timeOrder = Array.from({ length: timeCount }, (_, index) => index).sort((a, b) => {
    const left = input.validTimes[a]!;
    const right = input.validTimes[b]!;
    return left < right ? -1 : left > right ? 1 : a - b;
  });
  const sortedValidTimes = timeOrder.map((index) => input.validTimes[index]!);

  const fields: CorridorSlabFields = {};
  const totalCells = pointCount * timeCount;
  for (const spec of SLAB_FIELD_SPECS) {
    const values = Array.from<number | null>({ length: totalCells });
    let hasValue = false;
    for (let p = 0; p < pointCount; p += 1) {
      const pointSamples = input.samples[p]!;
      const rowOffset = p * timeCount;
      for (let t = 0; t < timeCount; t += 1) {
        const quantized = spec.quantize(pointSamples[timeOrder[t]!]?.[spec.name]);
        values[rowOffset + t] = quantized;
        if (quantized !== null) {
          hasValue = true;
        }
      }
    }
    if (hasValue) {
      fields[spec.name] = values;
    }
  }

  return {
    schemaVersion: CORRIDOR_SLAB_SCHEMA_VERSION,
    model: input.model,
    run: input.run,
    generatedAt: input.generatedAt,
    validTimes: sortedValidTimes,
    corridors: slabCorridors,
    points: slabPoints,
    fields,
  };
}
