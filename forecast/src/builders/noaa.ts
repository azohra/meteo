import {
  MissingRecordError,
  findRecord,
  lambertConeConstant,
  lambertEarthWind,
  type FetchRecordBatchOptions,
  type IdxRecord,
} from "@azohra/meteo.grib";
import type { ForecastSemantics } from "@azohra/meteo.briefing/contract";
import {
  buildCorridorSlab,
  corridorSampleTargets,
  emptyCorridorRawHour,
  finiteOrNull,
  sampleFromCorridorRawHour,
  type CorridorDefinition,
  type CorridorRawHour,
  type CorridorSampleTarget,
  type CorridorSlabFile,
} from "../corridors.js";
import type { DatasetOptions } from "../dataset.js";
import { deriveSiteForecast, type SourceHour } from "../derive.js";
import type { ArchivableProfile } from "../history.js";
import { dewPointC, dewPointDepressionC } from "@azohra/meteo.briefing/derive";
import {
  fetchIndex,
  fetchRecord,
  fetchRecordBatch,
  sampleSites,
  windFromUv,
  type GridPointValue,
  type NoaaOptions,
  type SampleSite,
} from "../providers/noaa.js";
import type { Site } from "../sites.js";
import { DownloadCounters, type TransportFetch } from "../providers/transport.js";
import {
  KELVIN,
  emptyHour,
  isCompleteLevel,
  parseCycleStamp,
  probeLatestCompleteRun,
  profileInstant,
  requiredValue,
  runConcurrent,
  runReferenceTime,
  validTime,
  type BuilderHour,
  type BuilderLevel,
} from "./common.js";
import { publishRun } from "./publication.js";

/** Maximum byte gap merged into a single coalesced HTTP 206 Range request. */
export const COALESCE_MAX_GAP_BYTES = 256 * 1024;
/** Maximum total span of a single coalesced HTTP 206 Range request. */
export const COALESCE_MAX_SPAN_BYTES = 16 * 1024 * 1024;

export interface NoaaWire {
  fetchIndex(url: string): Promise<IdxRecord[]>;
  fetchRecord(url: string, record: IdxRecord): Promise<unknown>;
  fetchRecordBatch?(
    url: string,
    records: readonly IdxRecord[],
    options?: FetchRecordBatchOptions,
  ): Promise<Map<IdxRecord, unknown>>;
  sampleSites(
    message: unknown,
    sites: readonly SampleSite[],
    maxDistanceKm: number,
  ): Record<string, GridPointValue>;
}

function liveWire(options: NoaaOptions): NoaaWire {
  return {
    fetchIndex: (url) => fetchIndex(url, options),
    fetchRecord: (url, record) => fetchRecord(url, record, options),
    fetchRecordBatch: (url, records, batchOptions) =>
      fetchRecordBatch(url, records, { ...options, ...batchOptions }),
    sampleSites: (message, sites, maxDistanceKm) =>
      sampleSites(message as Uint8Array, sites, maxDistanceKm),
  };
}

/** What a model-specific hour task may reach: samples from the surface
 * file's records (any file hour, for windowed companions) and field
 * writes into the hour under construction. */
export interface NoaaHourTools {
  forecastHour: number;
  runHour: string;
  sites: readonly Site[];
  corridors?: readonly CorridorSampleTarget[];
  values(
    fileHour: number,
    variable: string,
    level: string,
    forecast?: string,
  ): Promise<Record<string, GridPointValue>>;
  set(siteSlug: string, fieldName: string, value: number): void;
  setCorridor?(corridorSlug: string, fieldName: string, value: number): void;
}

export type NoaaHourTask = (tools: NoaaHourTools) => Promise<void>;

export interface NoaaPlannedRecord {
  token: string;
  fileHour: number;
  variable: string;
  level: string;
  forecast?: string;
  qualifier?: string;
}

type Convert = (value: number) => number;

/**
 * One NOAA idx-record model: the provider facts the shared engine below
 * consumes. File tokens name the distinct GRIB files a run publishes
 * (RRFS prslev/2dfld); single-file models use "" and their fileUrl ignores
 * the token.
 */
export interface NoaaModel {
  slug: string;
  label: string;
  /** The pinned-cycle grammar's name. */
  cycleName: string;
  runHours: readonly string[];
  forecastHours: readonly number[];
  fetchConcurrency: number;
  maxNearestKm: number;
  semantics: ForecastSemantics;
  pressureLevels: readonly number[];
  surfaceToken: string;
  pressureToken: string;
  fileUrl(token: string, date: string, runHour: string, forecastHour: number): string;
  completionUrls(date: string, runHour: string): string[];
  /** Extra surface-file index hours beyond the slots (GFS windowed companions). */
  extraIndexHours?(slotHours: readonly number[]): number[];
  /** Records read by hourTasks so they coalesce into each file's single batch. */
  plannedRecords?(slotHours: readonly number[]): ReadonlyArray<NoaaPlannedRecord>;
  surfaceFields: Record<string, [variable: string, level: string, convert: Convert]>;
  optionalSurfaceFields: Record<string, [variable: string, level: string]>;
  smokeFields?: Record<
    string,
    [variable: string, level: string, qualifier: string | undefined, convert: Convert]
  >;
  /** True: the level file carries DPT; false: RH, inverted through Magnus. */
  levelDewPoint: boolean;
  /** GFS publishes TCDC per pressure level. */
  levelCloudFraction?: boolean;
  verticalVelocity: {
    variable: string;
    levels: readonly number[];
    /** RRFS publishes geometric DZDT; the hydrostatic conversion to omega. */
    toOmega?: (wMps: number, pressureHpa: number, temperatureK: number) => number;
  };
  /** Lambert-conformal wind rotation; absent on lat-lon grids (GFS). */
  lambert?: { orientationDeg: number; cone: number };
  /** Model-specific per-hour work: precipitation algebra, GFS's windowed fluxes. */
  hourTasks: readonly NoaaHourTask[];
}

function range(start: number, stop: number, step = 1): number[] {
  const values: number[] = [];
  for (let value = start; value < stop; value += step) {
    values.push(value);
  }
  return values;
}

export interface NoaaRun {
  date: string;
  hour: string;
}

export async function latestCompleteRun(
  model: NoaaModel,
  fetchImpl: TransportFetch = globalThis.fetch,
  now: () => Date = () => new Date(),
): Promise<NoaaRun | null> {
  return probeLatestCompleteRun(
    model.runHours,
    (date, hour) => model.completionUrls(date, hour),
    fetchImpl,
    now,
  );
}

export interface BuildProfilesOptions {
  maxSteps?: number;
  wire?: NoaaWire;
  generatedAt?: () => string;
  corridors?: readonly CorridorDefinition[];
}

export interface BuildProfilesResult {
  firstForecastHour: number;
  forecastHours: number;
  lastForecastHour: number;
  sites: Site[];
  profiles: ArchivableProfile[];
  corridorSlab?: CorridorSlabFile | null;
}

export async function buildProfiles(
  model: NoaaModel,
  run: NoaaRun,
  referenceTime: string,
  requestedSites: readonly Site[],
  stats: DownloadCounters,
  options: BuildProfilesOptions = {},
): Promise<BuildProfilesResult> {
  const wire = options.wire ?? liveWire({ stats });
  const corridorDefinitions = options.corridors ?? [];
  const corridorTargets =
    corridorDefinitions.length > 0 ? corridorSampleTargets(corridorDefinitions) : [];
  const allTargets: readonly SampleSite[] =
    corridorTargets.length > 0 ? [...requestedSites, ...corridorTargets] : requestedSites;
  const forecastSlots = model.forecastHours
    .map((hour) => ({ forecastHour: hour, validAt: validTime(referenceTime, hour) }))
    .slice(0, options.maxSteps);
  const firstForecastHour = forecastSlots[0]!.forecastHour;
  const slotHours = forecastSlots.map((slot) => slot.forecastHour);

  const tokens = [...new Set([model.surfaceToken, model.pressureToken])];
  const recordStores = new Map(tokens.map((token) => [token, new Map<number, IdxRecord[]>()]));
  const indexHoursFor = (token: string): number[] =>
    token === model.surfaceToken
      ? [...new Set([...slotHours, ...(model.extraIndexHours?.(slotHours) ?? [])])].sort(
          (a, b) => a - b,
        )
      : slotHours;

  const indexTask = (token: string, forecastHour: number) => async (): Promise<void> => {
    const url = model.fileUrl(token, run.date, run.hour, forecastHour) + ".idx";
    recordStores.get(token)!.set(forecastHour, await wire.fetchIndex(url));
  };

  await runConcurrent(
    tokens.flatMap((token) => indexHoursFor(token).map((hour) => indexTask(token, hour))),
    model.fetchConcurrency,
  );

  // Plan every needed .idx record per (token, forecastHour) file so contiguous
  // and near-contiguous fields coalesce into minimal HTTP 206 Range GETs, and
  // memoize decoded samples so companion fields (e.g. GFS windowed fluxes and
  // precip) are never fetched or decoded twice across adjacent forecast steps.
  const recordKey = (token: string, forecastHour: number, record: IdxRecord): string =>
    `${token}#${forecastHour}#${record.offset}#${record.length ?? "eof"}`;
  const sampledCache = new Map<string, Promise<Record<string, GridPointValue>>>();

  const plannedByFile = new Map<
    string,
    { token: string; forecastHour: number; records: Set<IdxRecord> }
  >();
  const addPlannedRecord = (
    token: string,
    forecastHour: number,
    variable: string,
    level: string,
    forecast?: string,
    qualifier?: string,
    optional = false,
  ): void => {
    const indexRecords = recordStores.get(token)?.get(forecastHour);
    if (indexRecords === undefined) return;
    let record: IdxRecord;
    try {
      record = findRecord(
        indexRecords,
        variable,
        level,
        forecast ?? `${forecastHour} hour fcst`,
        qualifier,
      );
    } catch (error) {
      if (optional && isMissingRecord(error)) return;
      throw error;
    }
    const fileKey = `${token}#${forecastHour}`;
    let entry = plannedByFile.get(fileKey);
    if (entry === undefined) {
      entry = { token, forecastHour, records: new Set() };
      plannedByFile.set(fileKey, entry);
    }
    entry.records.add(record);
  };

  addPlannedRecord(model.surfaceToken, firstForecastHour, "HGT", "surface");
  for (const slot of forecastSlots) {
    const h = slot.forecastHour;
    addPlannedRecord(model.surfaceToken, h, "TMP", "2 m above ground");
    addPlannedRecord(model.surfaceToken, h, "DPT", "2 m above ground");
    addPlannedRecord(model.surfaceToken, h, "UGRD", "10 m above ground");
    addPlannedRecord(model.surfaceToken, h, "VGRD", "10 m above ground");
    for (const [variable, level] of Object.values(model.surfaceFields)) {
      addPlannedRecord(model.surfaceToken, h, variable, level);
    }
    for (const [variable, level] of Object.values(model.optionalSurfaceFields)) {
      addPlannedRecord(model.surfaceToken, h, variable, level, undefined, undefined, true);
    }
    if (model.smokeFields !== undefined) {
      const indexRecords = recordStores.get(model.surfaceToken)!.get(h)!;
      const smokeRecords: IdxRecord[] = [];
      let allSmokePresent = true;
      for (const [variable, level, qualifier] of Object.values(model.smokeFields)) {
        try {
          smokeRecords.push(findRecord(indexRecords, variable, level, `${h} hour fcst`, qualifier));
        } catch (error) {
          if (isMissingRecord(error)) {
            allSmokePresent = false;
            break;
          }
          throw error;
        }
      }
      if (allSmokePresent) {
        const fileKey = `${model.surfaceToken}#${h}`;
        let entry = plannedByFile.get(fileKey);
        if (entry === undefined) {
          entry = { token: model.surfaceToken, forecastHour: h, records: new Set() };
          plannedByFile.set(fileKey, entry);
        }
        for (const record of smokeRecords) {
          entry.records.add(record);
        }
      }
    }
    for (const pressureHpa of model.pressureLevels) {
      const level = `${pressureHpa} mb`;
      addPlannedRecord(model.pressureToken, h, "TMP", level);
      addPlannedRecord(model.pressureToken, h, model.levelDewPoint ? "DPT" : "RH", level);
      addPlannedRecord(model.pressureToken, h, "HGT", level);
      addPlannedRecord(model.pressureToken, h, "UGRD", level);
      addPlannedRecord(model.pressureToken, h, "VGRD", level);
      if (model.levelCloudFraction) {
        addPlannedRecord(model.pressureToken, h, "TCDC", level, undefined, undefined, true);
      }
      if (model.verticalVelocity.levels.includes(pressureHpa)) {
        addPlannedRecord(
          model.pressureToken,
          h,
          model.verticalVelocity.variable,
          level,
          undefined,
          undefined,
          true,
        );
      }
    }
  }
  for (const extra of model.plannedRecords?.(slotHours) ?? []) {
    addPlannedRecord(
      extra.token,
      extra.fileHour,
      extra.variable,
      extra.level,
      extra.forecast,
      extra.qualifier,
    );
  }

  const plannedFiles = [...plannedByFile.values()];
  const perFileConcurrency = Math.max(
    1,
    Math.floor(
      model.fetchConcurrency / Math.max(1, Math.min(model.fetchConcurrency, plannedFiles.length)),
    ),
  );
  await runConcurrent(
    plannedFiles.map(({ token, forecastHour, records }) => async (): Promise<void> => {
      const url = model.fileUrl(token, run.date, run.hour, forecastHour);
      const recordList = [...records];
      if (wire.fetchRecordBatch !== undefined) {
        const fetched = await wire.fetchRecordBatch(url, recordList, {
          maxGapBytes: COALESCE_MAX_GAP_BYTES,
          maxSpanBytes: COALESCE_MAX_SPAN_BYTES,
          concurrency: perFileConcurrency,
        });
        for (const [record, data] of fetched) {
          sampledCache.set(
            recordKey(token, forecastHour, record),
            Promise.resolve(wire.sampleSites(data, allTargets, model.maxNearestKm)),
          );
        }
      } else {
        for (const record of recordList) {
          const data = await wire.fetchRecord(url, record);
          sampledCache.set(
            recordKey(token, forecastHour, record),
            Promise.resolve(wire.sampleSites(data, allTargets, model.maxNearestKm)),
          );
        }
      }
    }),
    model.fetchConcurrency,
  );

  const recordValues = (
    token: string,
    forecastHour: number,
    variable: string,
    level: string,
    forecast?: string,
    qualifier?: string,
  ): Promise<Record<string, GridPointValue>> => {
    const record = findRecord(
      recordStores.get(token)!.get(forecastHour)!,
      variable,
      level,
      forecast ?? `${forecastHour} hour fcst`,
      qualifier,
    );
    const key = recordKey(token, forecastHour, record);
    let cached = sampledCache.get(key);
    if (cached === undefined) {
      cached = (async () => {
        const data = await wire.fetchRecord(
          model.fileUrl(token, run.date, run.hour, forecastHour),
          record,
        );
        return wire.sampleSites(data, allTargets, model.maxNearestKm);
      })();
      sampledCache.set(key, cached);
    }
    return cached;
  };

  const terrain = await recordValues(model.surfaceToken, firstForecastHour, "HGT", "surface");
  const inDomain = requestedSites.filter((site) => site.slug in terrain);
  const activeCorridors = corridorTargets.filter((point) => point.slug in terrain);
  if (inDomain.length === 0 && activeCorridors.length > 0 && requestedSites.length > 0) {
    throw new Error(`${requestedSites[0]!.name} is outside the model grid`);
  }
  const sites: Site[] = inDomain.length > 0 ? inDomain : [...requestedSites];
  const modelElevationBySite: Record<string, number> = Object.fromEntries(
    sites.map((site) => [
      site.slug,
      requiredValue("NOAA", terrain[site.slug]!.value, "model elevation", site),
    ]),
  );
  const corridorElevationBySlug: Record<string, number | null> = Object.fromEntries(
    activeCorridors.map((point) => [point.slug, finiteOrNull(terrain[point.slug]?.value)]),
  );

  const windValues = async (
    token: string,
    forecastHour: number,
    level: string,
    includeCorridors = true,
  ): Promise<Record<string, [number, number] | null>> => {
    const u = await recordValues(token, forecastHour, "UGRD", level);
    const v = await recordValues(token, forecastHour, "VGRD", level);
    const winds: Record<string, [number, number] | null> = {};
    const targets: readonly SampleSite[] =
      includeCorridors && activeCorridors.length > 0 ? [...sites, ...activeCorridors] : sites;
    for (const target of targets) {
      const slug = target.slug;
      const uSample = u[slug];
      const vSample = v[slug];
      if (
        uSample === undefined ||
        vSample === undefined ||
        uSample.value === null ||
        vSample.value === null
      ) {
        winds[slug] = null;
        continue;
      }
      let uEarth = uSample.value;
      let vEarth = vSample.value;
      if (model.lambert !== undefined) {
        [uEarth, vEarth] = lambertEarthWind(
          uSample.value,
          vSample.value,
          uSample.longitude,
          model.lambert.orientationDeg,
          model.lambert.cone,
        );
      }
      winds[slug] = windFromUv(uEarth, vEarth);
    }
    return winds;
  };

  const hoursBySite: Record<string, BuilderHour[]> = Object.fromEntries(
    sites.map((site) => [site.slug, forecastSlots.map((slot) => emptyHour(slot.validAt))]),
  );
  const corridorHoursBySlug: Record<string, CorridorRawHour[]> = Object.fromEntries(
    activeCorridors.map((point) => [point.slug, forecastSlots.map(() => emptyCorridorRawHour())]),
  );

  const surfaceTask =
    (hourIndex: number, fieldName: string, variable: string, level: string, convert: Convert) =>
    async (): Promise<void> => {
      const values = await recordValues(
        model.surfaceToken,
        forecastSlots[hourIndex]!.forecastHour,
        variable,
        level,
      );
      for (const site of sites) {
        const hour = hoursBySite[site.slug]![hourIndex]!;
        hour[fieldName] = convert(requiredValue("NOAA", values[site.slug]!.value, fieldName, site));
      }
      for (const point of activeCorridors) {
        const raw = finiteOrNull(values[point.slug]?.value);
        if (raw !== null) {
          (corridorHoursBySlug[point.slug]![hourIndex]! as unknown as Record<string, number>)[
            fieldName
          ] = convert(raw);
        }
      }
    };

  const temperatureTask = (hourIndex: number) => async (): Promise<void> => {
    const forecastHour = forecastSlots[hourIndex]!.forecastHour;
    const temperature = await recordValues(
      model.surfaceToken,
      forecastHour,
      "TMP",
      "2 m above ground",
    );
    const dewPoint = await recordValues(
      model.surfaceToken,
      forecastHour,
      "DPT",
      "2 m above ground",
    );
    for (const site of sites) {
      const slug = site.slug;
      const t = requiredValue("NOAA", temperature[slug]!.value, "temperatureC", site);
      const d = requiredValue("NOAA", dewPoint[slug]!.value, "dewPointDepressionC", site);
      const hour = hoursBySite[slug]![hourIndex]!;
      hour.temperatureC = t - KELVIN;
      hour.dewPointDepressionC = t - d;
    }
    for (const point of activeCorridors) {
      const slug = point.slug;
      const t = finiteOrNull(temperature[slug]?.value);
      const d = finiteOrNull(dewPoint[slug]?.value);
      const hour = corridorHoursBySlug[slug]![hourIndex]!;
      if (t !== null) {
        hour.temperatureC = t - KELVIN;
      }
      if (d !== null) {
        hour.dewPointC = d - KELVIN;
      }
    }
  };

  const surfaceWindTask = (hourIndex: number) => async (): Promise<void> => {
    const winds = await windValues(
      model.surfaceToken,
      forecastSlots[hourIndex]!.forecastHour,
      "10 m above ground",
      true,
    );
    for (const site of sites) {
      const slug = site.slug;
      const wind = winds[slug];
      if (wind === null || wind === undefined) {
        throw new Error(`NOAA returned no 10 m wind for ${site.name}`);
      }
      const hour = hoursBySite[slug]![hourIndex]!;
      [hour.windSpeedMps, hour.windDirectionDeg] = wind;
    }
    for (const point of activeCorridors) {
      const wind = winds[point.slug];
      if (wind !== null && wind !== undefined) {
        const hour = corridorHoursBySlug[point.slug]![hourIndex]!;
        [hour.windSpeedMps, hour.windDirectionDeg] = wind;
      }
    }
  };

  const optionalSurfaceTask =
    (hourIndex: number, fieldName: string, variable: string, level: string, token: string) =>
    async (): Promise<void> => {
      const forecastHour = forecastSlots[hourIndex]!.forecastHour;
      let values: Record<string, GridPointValue>;
      try {
        values = await recordValues(token, forecastHour, variable, level);
      } catch (error) {
        if (isMissingRecord(error)) {
          return; // optional field: absence stays out of the document
        }
        throw error;
      }
      for (const site of sites) {
        const value = values[site.slug]!.value;
        if (value !== null) {
          hoursBySite[site.slug]![hourIndex]![fieldName] = value;
        }
      }
      if (
        activeCorridors.length > 0 &&
        (fieldName === "windGustMps" || fieldName === "capeJkg" || fieldName === "pblHeightM")
      ) {
        for (const point of activeCorridors) {
          const value = finiteOrNull(values[point.slug]?.value);
          if (value !== null) {
            corridorHoursBySlug[point.slug]![hourIndex]![fieldName] = value;
          }
        }
      }
    };

  const smokeTask = (hourIndex: number) => async (): Promise<void> => {
    const smokeFields = model.smokeFields!;
    const forecastHour = forecastSlots[hourIndex]!.forecastHour;
    const valuesByField: Array<
      [fieldName: string, values: Record<string, GridPointValue>, convert: Convert]
    > = [];
    try {
      for (const [fieldName, [variable, level, qualifier, convert]] of Object.entries(
        smokeFields,
      )) {
        valuesByField.push([
          fieldName,
          await recordValues(
            model.surfaceToken,
            forecastHour,
            variable,
            level,
            undefined,
            qualifier,
          ),
          convert,
        ]);
      }
    } catch (error) {
      if (isMissingRecord(error)) {
        return; // all-or-nothing block: absence stays out of the document
      }
      throw error;
    }
    for (const site of sites) {
      const slug = site.slug;
      const block: Record<string, number> = {};
      for (const [fieldName, values, convert] of valuesByField) {
        const value = values[slug]!.value;
        if (value === null) {
          break;
        }
        block[fieldName] = convert(value);
      }
      if (Object.keys(block).length === Object.keys(smokeFields).length) {
        hoursBySite[slug]![hourIndex]!["smoke"] = block;
      }
    }
    for (const point of activeCorridors) {
      const hour = corridorHoursBySlug[point.slug]![hourIndex]!;
      for (const [fieldName, values, convert] of valuesByField) {
        const raw = finiteOrNull(values[point.slug]?.value);
        if (raw === null) continue;
        if (fieldName === "surfaceUgm3") {
          hour.pm25Ugm3 = Math.max(0.0, convert(raw));
        } else if (fieldName === "aot") {
          hour.aod550 = Math.max(0.0, convert(raw));
        }
      }
    }
  };

  const pressureTask = (hourIndex: number, pressureHpa: number) => async (): Promise<void> => {
    const forecastHour = forecastSlots[hourIndex]!.forecastHour;
    const level = `${pressureHpa} mb`;
    const token = model.pressureToken;
    const temperature = await recordValues(token, forecastHour, "TMP", level);
    const moisture = await recordValues(
      token,
      forecastHour,
      model.levelDewPoint ? "DPT" : "RH",
      level,
    );
    const height = await recordValues(token, forecastHour, "HGT", level);
    const winds = await windValues(
      token,
      forecastHour,
      level,
      pressureHpa === 850 || pressureHpa === 700,
    );
    let cloud: Record<string, GridPointValue> | null = null;
    if (model.levelCloudFraction) {
      try {
        cloud = await recordValues(token, forecastHour, "TCDC", level);
      } catch (error) {
        if (!isMissingRecord(error)) {
          throw error;
        }
      }
    }
    let verticalVelocity: Record<string, GridPointValue> | null = null;
    if (model.verticalVelocity.levels.includes(pressureHpa)) {
      try {
        verticalVelocity = await recordValues(
          token,
          forecastHour,
          model.verticalVelocity.variable,
          level,
        );
      } catch (error) {
        if (!isMissingRecord(error)) {
          throw error; // optional field: absence stays out of the document
        }
      }
    }
    for (const site of sites) {
      const slug = site.slug;
      const t = temperature[slug]!.value;
      const m = moisture[slug]!.value;
      const h = height[slug]!.value;
      const wind = winds[slug];
      if (t === null || m === null || h === null || wind === null || wind === undefined) {
        continue;
      }
      const entry: BuilderLevel = {
        pressureHpa,
        heightM: h,
        temperatureC: t - KELVIN,
        dewPointDepressionC: model.levelDewPoint
          ? t - m
          : dewPointDepressionC(t - KELVIN, dewPointC(t - KELVIN, m)),
        windDirectionDeg: wind[1],
        windSpeedMps: wind[0],
      };
      if (cloud !== null && cloud[slug]!.value !== null) {
        entry["cloudFractionPercent"] = cloud[slug]!.value!;
      }
      const w = verticalVelocity?.[slug]!.value;
      if (w !== null && w !== undefined) {
        entry["verticalVelocityPaS"] =
          model.verticalVelocity.toOmega === undefined
            ? w
            : model.verticalVelocity.toOmega(w, pressureHpa, t);
      }
      hoursBySite[slug]![hourIndex]!.levels[pressureHpa] = entry;
    }
    for (const point of activeCorridors) {
      const slug = point.slug;
      const hour = corridorHoursBySlug[slug]![hourIndex]!;
      const t = finiteOrNull(temperature[slug]?.value);
      const h = finiteOrNull(height[slug]?.value);
      if (t !== null && h !== null) {
        hour.levels[pressureHpa] = { pressureHpa, heightM: h, temperatureC: t - KELVIN };
      }
      if (pressureHpa === 850 || pressureHpa === 700) {
        const wind = winds[slug];
        if (wind !== null && wind !== undefined) {
          if (pressureHpa === 850) {
            hour.wind850SpeedMps = wind[0];
            hour.wind850DirectionDeg = wind[1];
          } else {
            hour.wind700SpeedMps = wind[0];
            hour.wind700DirectionDeg = wind[1];
          }
        }
      }
    }
  };

  const hourTools = (hourIndex: number): NoaaHourTools => ({
    forecastHour: forecastSlots[hourIndex]!.forecastHour,
    runHour: run.hour,
    sites,
    ...(activeCorridors.length > 0 ? { corridors: activeCorridors } : {}),
    values: (fileHour, variable, level, forecast) =>
      recordValues(model.surfaceToken, fileHour, variable, level, forecast),
    set: (siteSlug, fieldName, value) => {
      hoursBySite[siteSlug]![hourIndex]![fieldName] = value;
    },
    ...(activeCorridors.length > 0
      ? {
          setCorridor: (corridorSlug: string, fieldName: string, value: number) => {
            (corridorHoursBySlug[corridorSlug]![hourIndex]! as unknown as Record<string, number>)[
              fieldName
            ] = value;
          },
        }
      : {}),
  });

  const tasksForHour = (hourIndex: number): Array<() => Promise<void>> => [
    temperatureTask(hourIndex),
    surfaceWindTask(hourIndex),
    ...model.hourTasks.map((task) => () => task(hourTools(hourIndex))),
    ...Object.entries(model.surfaceFields).map(([fieldName, [variable, level, convert]]) =>
      surfaceTask(hourIndex, fieldName, variable, level, convert),
    ),
    ...Object.entries(model.optionalSurfaceFields).map(([fieldName, [variable, level]]) =>
      optionalSurfaceTask(hourIndex, fieldName, variable, level, model.surfaceToken),
    ),
    ...(model.smokeFields !== undefined ? [smokeTask(hourIndex)] : []),
    ...model.pressureLevels.map((level) => pressureTask(hourIndex, level)),
  ];

  await runConcurrent(
    forecastSlots.flatMap((_slot, index) => tasksForHour(index)),
    model.fetchConcurrency,
  );

  const generatedAt = (options.generatedAt ?? profileInstant)();
  const profiles: ArchivableProfile[] = [];
  for (const site of sites) {
    const sourceHours: SourceHour[] = [];
    for (const hour of hoursBySite[site.slug]!) {
      const levels = Object.values(hour.levels)
        .filter((level) => isCompleteLevel(level))
        .sort((a, b) => a["heightM"]! - b["heightM"]!);
      if (levels.length < 3) {
        throw new Error(`NOAA returned too few pressure levels for ${site.name}`);
      }
      sourceHours.push({ ...hour, levels } as unknown as SourceHour);
    }
    profiles.push(
      deriveSiteForecast(
        {
          generatedAt,
          hours: sourceHours,
          latitude: site.latitude,
          longitude: site.longitude,
          modelElevationM: modelElevationBySite[site.slug]!,
          referenceTime,
          siteId: site.slug,
          siteName: site.name,
          siteTimeZone: site.timeZone,
        },
        model.slug,
        model.semantics,
      ) as unknown as ArchivableProfile,
    );
  }
  const corridorSlab =
    activeCorridors.length > 0
      ? buildCorridorSlab({
          model: model.slug,
          run: referenceTime,
          generatedAt,
          validTimes: forecastSlots.map((slot) => slot.validAt),
          corridors: corridorDefinitions,
          points: activeCorridors.map((point) => ({
            corridor: point.corridor,
            lat: point.lat,
            lon: point.lon,
            elevationM: corridorElevationBySlug[point.slug] ?? null,
          })),
          samples: activeCorridors.map((point) =>
            corridorHoursBySlug[point.slug]!.map((hour) =>
              sampleFromCorridorRawHour(hour, corridorElevationBySlug[point.slug] ?? null),
            ),
          ),
        })
      : undefined;

  return {
    firstForecastHour,
    forecastHours: forecastSlots.length,
    lastForecastHour: forecastSlots[forecastSlots.length - 1]!.forecastHour,
    sites,
    profiles,
    ...(corridorSlab !== undefined ? { corridorSlab } : {}),
  };
}

function isMissingRecord(error: unknown): boolean {
  return error instanceof MissingRecordError;
}

export interface NoaaBuildOptions {
  sitesPath: string;
  sites?: readonly Site[];
  corridorsPath?: string;
  corridors?: readonly CorridorDefinition[];
  history?: boolean;
  outputRoot?: string;
  maxSteps?: number;
  referenceTime?: string;
  dataset?: DatasetOptions;
  wire?: NoaaWire;
  fetch?: TransportFetch;
  log?: (line: string) => void;
  now?: () => Date;
  generatedAt?: () => string;
}

export async function buildNoaa(model: NoaaModel, options: NoaaBuildOptions): Promise<boolean> {
  let run: NoaaRun;
  return publishRun(
    {
      slug: model.slug,
      label: model.label,
      publishedNoun: `${model.label} profiles`,
      resolveRun: async () => {
        if (options.referenceTime !== undefined) {
          run = parseCycleStamp(options.referenceTime, model.runHours, model.cycleName);
          return options.referenceTime;
        }
        const probed = await latestCompleteRun(model, options.fetch, options.now);
        if (probed === null) {
          return null;
        }
        run = probed;
        return runReferenceTime(probed);
      },
      build: async (referenceTime, sites, stats, corridors) => {
        const buildOptions: BuildProfilesOptions = {};
        if (options.maxSteps !== undefined) buildOptions.maxSteps = options.maxSteps;
        if (options.wire !== undefined) buildOptions.wire = options.wire;
        if (options.generatedAt !== undefined) buildOptions.generatedAt = options.generatedAt;
        if (corridors !== undefined) buildOptions.corridors = corridors;
        const result = await buildProfiles(model, run, referenceTime, sites, stats, buildOptions);
        return { ...result, documents: result.profiles };
      },
    },
    options,
  );
}

// ---------------------------------------------------------------------------
// HRRR
// ---------------------------------------------------------------------------

const HRRR_BASE_URL = "https://noaa-hrrr-bdp-pds.s3.amazonaws.com";
const HRRR_PRESSURE_LEVELS = [925, 900, 875, 850, 800, 750, 700, 650, 600] as const;

function hrrrFileUrl(_token: string, date: string, runHour: string, forecastHour: number): string {
  const step = String(forecastHour).padStart(2, "0");
  return `${HRRR_BASE_URL}/hrrr.${date}/conus/hrrr.t${runHour}z.wrfprsf${step}.grib2`;
}

export const HRRR: NoaaModel = {
  slug: "hrrr-conus",
  label: "HRRR",
  cycleName: "HRRR",
  runHours: ["18", "12", "06", "00"], // Only the synoptic cycles run to 48 h.
  forecastHours: range(1, 49),
  fetchConcurrency: 10,
  maxNearestKm: 5.0,
  semantics: { gust: "instant", precipitation: "instantRate", smoke: "radiativelyCoupled" },
  pressureLevels: HRRR_PRESSURE_LEVELS,
  surfaceToken: "",
  pressureToken: "",
  fileUrl: hrrrFileUrl,
  completionUrls: (date, runHour) => [hrrrFileUrl("", date, runHour, 48) + ".idx"],
  surfaceFields: {
    cloudCoverPercent: ["TCDC", "entire atmosphere", (v) => v],
    latentHeatFluxWm2: ["LHTFL", "surface", (v) => v],
    precipitationMm: ["PRATE", "surface", (v) => v * 3600],
    seaLevelPressureHpa: ["MSLMA", "mean sea level", (v) => v / 100.0],
    sensibleHeatFluxWm2: ["SHTFL", "surface", (v) => v],
  },
  optionalSurfaceFields: {
    windGustMps: ["GUST", "surface"],
    capeJkg: ["CAPE", "surface"],
    cinJkg: ["CIN", "surface"],
    pblHeightM: ["HPBL", "surface"],
    lowCloudPercent: ["LCDC", "low cloud layer"],
    midCloudPercent: ["MCDC", "middle cloud layer"],
    highCloudPercent: ["HCDC", "high cloud layer"],
  },
  smokeFields: {
    surfaceUgm3: ["MASSDEN", "8 m above ground", undefined, (v) => v * 1e9],
    columnMgm2: [
      "COLMD",
      "entire atmosphere (considered as a single layer)",
      undefined,
      (v) => v * 1e6,
    ],
    aot: ["AOTK", "entire atmosphere (considered as a single layer)", undefined, (v) => v],
  },
  levelDewPoint: true,
  verticalVelocity: { variable: "VVEL", levels: HRRR_PRESSURE_LEVELS },
  lambert: { orientationDeg: 262.5, cone: lambertConeConstant(38.5, 38.5) },
  hourTasks: [],
};

// ---------------------------------------------------------------------------
// GFS
// ---------------------------------------------------------------------------

const GFS_BASE_URL = "https://noaa-gfs-bdp-pds.s3.amazonaws.com";
const GFS_STEP_HOURS = 3;
const GFS_PRESSURE_LEVELS = [925, 900, 850, 800, 750, 700, 650, 600] as const;

function gfsFileUrl(_token: string, date: string, runHour: string, forecastHour: number): string {
  const step = String(forecastHour).padStart(3, "0");
  return `${GFS_BASE_URL}/gfs.${date}/${runHour}/atmos/gfs.t${runHour}z.pgrb2.0p25.f${step}`;
}

export function windowStart(forecastHour: number): number {
  return Math.floor((forecastHour - GFS_STEP_HOURS) / 6) * 6;
}

export function deaveraged(current: number, companion: number): number {
  return 2 * current - companion;
}

export function differenced(current: number, companion: number): number {
  return current - companion;
}

async function gfsWindowedValues(
  tools: NoaaHourTools,
  variable: string,
  kind: string,
  fileHour: number,
): Promise<Record<string, number | null>> {
  const forecast = `${windowStart(fileHour)}-${fileHour} hour ${kind} fcst`;
  const samples = await tools.values(fileHour, variable, "surface", forecast);
  return Object.fromEntries(Object.entries(samples).map(([slug, sample]) => [slug, sample.value]));
}

async function gfsThreeHourValues(
  tools: NoaaHourTools,
  variable: string,
  kind: string,
  targetHour: number,
): Promise<Record<string, number | null>> {
  const current = await gfsWindowedValues(tools, variable, kind, targetHour);
  if (windowStart(targetHour) === targetHour - GFS_STEP_HOURS) {
    return current;
  }
  const companion = await gfsWindowedValues(tools, variable, kind, targetHour - GFS_STEP_HOURS);
  const recover = kind === "ave" ? deaveraged : differenced;
  return Object.fromEntries(
    Object.keys(current).map((slug) => [
      slug,
      current[slug] === null ||
      current[slug] === undefined ||
      companion[slug] === null ||
      companion[slug] === undefined
        ? null
        : recover(current[slug]!, companion[slug]!),
    ]),
  );
}

export const GFS: NoaaModel = {
  slug: "gfs",
  label: "GFS",
  cycleName: "GFS",
  runHours: ["18", "12", "06", "00"],
  forecastHours: range(GFS_STEP_HOURS, 384 + GFS_STEP_HOURS, GFS_STEP_HOURS),
  fetchConcurrency: 10,
  maxNearestKm: 30.0,
  semantics: { gust: "instant", precipitation: "windowMeanRate" },
  pressureLevels: GFS_PRESSURE_LEVELS,
  surfaceToken: "",
  pressureToken: "",
  fileUrl: gfsFileUrl,
  completionUrls: (date, runHour) => [gfsFileUrl("", date, runHour, 384) + ".idx"],
  extraIndexHours: (slotHours) =>
    slotHours
      .filter((hour) => windowStart(hour) !== hour - GFS_STEP_HOURS)
      .map((hour) => hour - GFS_STEP_HOURS),
  plannedRecords: (slotHours) => {
    const hours = [
      ...new Set([
        ...slotHours,
        ...slotHours
          .filter((hour) => windowStart(hour) !== hour - GFS_STEP_HOURS)
          .map((hour) => hour - GFS_STEP_HOURS),
      ]),
    ];
    const planned: NoaaPlannedRecord[] = [];
    for (const fileHour of hours) {
      const window = `${windowStart(fileHour)}-${fileHour} hour`;
      planned.push(
        {
          token: "",
          fileHour,
          variable: "LHTFL",
          level: "surface",
          forecast: `${window} ave fcst`,
        },
        {
          token: "",
          fileHour,
          variable: "SHTFL",
          level: "surface",
          forecast: `${window} ave fcst`,
        },
        {
          token: "",
          fileHour,
          variable: "APCP",
          level: "surface",
          forecast: `${window} acc fcst`,
        },
      );
    }
    return planned;
  },
  surfaceFields: {
    cloudCoverPercent: ["TCDC", "entire atmosphere", (v) => v],
    seaLevelPressureHpa: ["PRMSL", "mean sea level", (v) => v / 100.0],
  },
  optionalSurfaceFields: {
    windGustMps: ["GUST", "surface"],
    capeJkg: ["CAPE", "surface"],
    cinJkg: ["CIN", "surface"],
    pblHeightM: ["HPBL", "surface"],
    lowCloudPercent: ["LCDC", "low cloud layer"],
    midCloudPercent: ["MCDC", "middle cloud layer"],
    highCloudPercent: ["HCDC", "high cloud layer"],
  },
  levelDewPoint: false,
  levelCloudFraction: true,
  verticalVelocity: { variable: "VVEL", levels: GFS_PRESSURE_LEVELS },
  hourTasks: [
    // The fluxes publish as window averages; recover each 3 h mean from
    // the 6 h window's companion file when the window spans two steps.
    async (tools) => {
      for (const [fieldName, variable] of [
        ["latentHeatFluxWm2", "LHTFL"],
        ["sensibleHeatFluxWm2", "SHTFL"],
      ] as const) {
        const means = await gfsThreeHourValues(tools, variable, "ave", tools.forecastHour);
        for (const site of tools.sites) {
          tools.set(site.slug, fieldName, requiredValue("NOAA", means[site.slug], fieldName, site));
        }
        for (const point of tools.corridors ?? []) {
          const value = finiteOrNull(means[point.slug]);
          if (value !== null) {
            tools.setCorridor?.(point.slug, fieldName, value);
          }
        }
      }
    },
    // Precipitation publishes as window accumulations on the same cadence.
    async (tools) => {
      const accumulations = await gfsThreeHourValues(tools, "APCP", "acc", tools.forecastHour);
      for (const site of tools.sites) {
        tools.set(
          site.slug,
          "precipitationMm",
          requiredValue("NOAA", accumulations[site.slug], "precipitationMm", site) / 3.0,
        );
      }
      for (const point of tools.corridors ?? []) {
        const value = finiteOrNull(accumulations[point.slug]);
        if (value !== null) {
          tools.setCorridor?.(point.slug, "precipitationMm", value / 3.0);
        }
      }
    },
  ],
};

// ---------------------------------------------------------------------------
// RRFS
// ---------------------------------------------------------------------------

// Operational RRFS v1.0 S3 bucket per SCN 26-48, with .idx sidecars.
// METEO_RRFS_BASE re-points the builder without a release.
export const DEFAULT_BASE_URL = "https://noaa-rrfs-ops-pds.s3.amazonaws.com";
export function baseUrl(): string {
  return (process.env["METEO_RRFS_BASE"] ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
}

const RRFS_PRESSURE_LEVELS = [925, 900, 875, 850, 800, 750, 700, 650, 600] as const;

// RRFS-SD speciates its aerosols where HRRR carried one unspeciated smoke
// tracer, so the same variable name appears once per species and only the
// idx qualifier separates smoke from dust — selecting MASSDEN by name alone
// returns an arbitrary species. The smoke block reads the biomass-burning
// tracer (particulate organic matter, PM2.5); AOTK is the model's one
// column optical thickness, published unqualified over all species.
export const SMOKE_QUALIFIER = "aerosol=Particulate organic matter dry:aerosol_size <2.5e-06";

const DRY_AIR_GAS_CONSTANT_J_KG_K = 287.05;
const STANDARD_GRAVITY_M_S2 = 9.80665;

/**
 * RRFS publishes geometric vertical velocity (DZDT, m/s), not omega. The
 * hydrostatic conversion ω ≈ −ρgw with dry-air density ρ = p/(R_d·T) turns it
 * into the contract's pressure tendency; the catalogue declares the
 * provenance as `verticalVelocity: "fromGeometricW"`.
 */
export function omegaFromGeometricW(
  wMps: number,
  pressureHpa: number,
  temperatureK: number,
): number {
  const densityKgM3 = (pressureHpa * 100.0) / (DRY_AIR_GAS_CONSTANT_J_KG_K * temperatureK);
  return -densityKgM3 * STANDARD_GRAVITY_M_S2 * wMps;
}

function rrfsFileUrl(token: string, date: string, runHour: string, forecastHour: number): string {
  const step = String(forecastHour).padStart(3, "0");
  return `${baseUrl()}/rrfs.${date}/${runHour}/rrfs.t${runHour}z.${token}.3km.f${step}.conus.grib2`;
}

export const RRFS: NoaaModel = {
  slug: "rrfs",
  label: "RRFS",
  cycleName: "RRFS",
  // Only the synoptic cycles publish the isobaric prslev files; the other
  // hourly cycles carry sub-hourly 2dfld output only, which cannot build a
  // profile.
  runHours: ["18", "12", "06", "00"],
  forecastHours: range(1, 85),
  fetchConcurrency: 10,
  maxNearestKm: 5.0,
  semantics: { gust: "instant", precipitation: "windowMeanRate", smoke: "radiativelyCoupled" },
  pressureLevels: RRFS_PRESSURE_LEVELS,
  // Every surface and science field lives in the 2dfld companion; the prslev
  // file carries the isobaric column. MSLET is RRFS's one MSL pressure record
  // (HRRR publishes MSLMA, GFS PRMSL). The un-suffixed SHTFL/LHTFL records are
  // instantaneous; the hour-average twins are distinguished by the idx window
  // token and skipped.
  surfaceToken: "2dfld",
  pressureToken: "prslev",
  fileUrl: rrfsFileUrl,
  completionUrls: (date, runHour) => [
    rrfsFileUrl("prslev", date, runHour, 84) + ".idx",
    rrfsFileUrl("2dfld", date, runHour, 84) + ".idx",
  ],
  plannedRecords: (slotHours) =>
    slotHours.map((fileHour) => ({
      token: "2dfld",
      fileHour,
      variable: "APCP",
      level: "surface",
      forecast: `${fileHour - 1}-${fileHour} hour acc fcst`,
    })),
  surfaceFields: {
    cloudCoverPercent: ["TCDC", "entire atmosphere (considered as a single layer)", (v) => v],
    latentHeatFluxWm2: ["LHTFL", "surface", (v) => v],
    seaLevelPressureHpa: ["MSLET", "mean sea level", (v) => v / 100.0],
    sensibleHeatFluxWm2: ["SHTFL", "surface", (v) => v],
  },
  optionalSurfaceFields: {
    windGustMps: ["GUST", "surface"],
    capeJkg: ["CAPE", "surface"],
    cinJkg: ["CIN", "surface"],
    pblHeightM: ["HPBL", "surface"],
    lowCloudPercent: ["LCDC", "low cloud layer"],
    midCloudPercent: ["MCDC", "middle cloud layer"],
    highCloudPercent: ["HCDC", "high cloud layer"],
  },
  smokeFields: {
    surfaceUgm3: ["MASSDEN", "8 m above ground", SMOKE_QUALIFIER, (v) => v * 1e9],
    columnMgm2: [
      "COLMD",
      "entire atmosphere (considered as a single layer)",
      SMOKE_QUALIFIER,
      (v) => v * 1e6,
    ],
    aot: ["AOTK", "entire atmosphere (considered as a single layer)", "", (v) => v],
  },
  levelDewPoint: true,
  verticalVelocity: {
    variable: "DZDT",
    levels: RRFS_PRESSURE_LEVELS,
    toOmega: omegaFromGeometricW,
  },
  // The CONUS cutout is exactly HRRR's Lambert conformal grid.
  lambert: { orientationDeg: 262.5, cone: lambertConeConstant(38.5, 38.5) },
  hourTasks: [
    // APCP publishes a fixed one-hour bucket at every step ((h−1)–h acc)
    // beside the run total; mm over one hour is mm/h directly.
    async (tools) => {
      const values = await tools.values(
        tools.forecastHour,
        "APCP",
        "surface",
        `${tools.forecastHour - 1}-${tools.forecastHour} hour acc fcst`,
      );
      for (const site of tools.sites) {
        tools.set(
          site.slug,
          "precipitationMm",
          requiredValue("NOAA", values[site.slug]!.value, "precipitationMm", site),
        );
      }
      for (const point of tools.corridors ?? []) {
        const value = finiteOrNull(values[point.slug]?.value);
        if (value !== null) {
          tools.setCorridor?.(point.slug, "precipitationMm", value);
        }
      }
    },
  ],
};
