import {
  buildCorridorSlab,
  corridorSampleTargets,
  finiteOrNull,
  type CorridorDefinition,
  type CorridorSampleTarget,
  type CorridorSlabFile,
} from "../corridors.js";
import type { DatasetOptions } from "../dataset.js";
import {
  FETCH_CONCURRENCY,
  TASK_CONCURRENCY,
  datamartBase,
  liveDatamartWire,
  type DatamartWire,
} from "../providers/datamart.js";
import { SMOKE_SCHEMA_VERSION } from "@azohra/meteo.briefing/contract";
import type { Site } from "../sites.js";
import {
  DownloadCounters,
  concurrencyLimit,
  keepAliveFetch,
  type TransportFetch,
} from "../providers/transport.js";
import {
  parseCycleStamp,
  probeLatestCompleteRun,
  profileInstant,
  runConcurrent,
  runReferenceTime,
  validTime,
} from "./common.js";
import { publishRun } from "./publication.js";

export { FETCH_CONCURRENCY };

export const SLUG = "raqdps";
export const PATH = "model_raqdps/10km/grib2";
export const FILE_PREFIX = "MSC_RAQDPS";
export const GRID_TOKEN = "RLatLon0.09";
export const RUN_HOURS = ["12", "00"] as const; // probed newest-first
export const FORECAST_HOURS = 72;
export const MAX_NEAREST_KM = 15.0;

export const SMOKE_FIELDS: Record<string, [variable: string, convert: (v: number) => number]> = {
  pm25Ugm3: ["PM2.5_Sfc", (v) => v * 1e9],
  smokePlumeSurfaceUgm3: ["PM2.5-WildfireSmokePlume_Sfc", (v) => v * 1e9],
  smokePlumeColumnMgm2: ["PM2.5-WildfireSmokePlume_EAtm", (v) => v * 1e6],
};

export function fileUrl(
  date: string,
  runHour: string,
  forecastHour: number,
  variable: string,
): string {
  const step = String(forecastHour).padStart(3, "0");
  const name = `${date}T${runHour}Z_${FILE_PREFIX}_${variable}_${GRID_TOKEN}_PT${step}H.grib2`;
  return `${datamartBase()}/${date}/WXO-DD/${PATH}/${runHour}/${step}/${name}`;
}

export interface RaqdpsRun {
  date: string;
  hour: string;
}

export async function latestCompleteRun(
  fetchImpl: TransportFetch = keepAliveFetch,
  now: () => Date = () => new Date(),
): Promise<RaqdpsRun | null> {
  return probeLatestCompleteRun(
    RUN_HOURS,
    (date, hour) => [fileUrl(date, hour, FORECAST_HOURS, SMOKE_FIELDS["pm25Ugm3"]![0])],
    fetchImpl,
    now,
  );
}

export interface BuildDocumentsOptions {
  maxSteps?: number;
  wire?: DatamartWire;
  generatedAt?: () => string;
  corridors?: readonly CorridorDefinition[];
}

export interface SmokeDocument {
  schemaVersion: number;
  model: string;
  run: { referenceTime: string; generatedAt: string };
  site: {
    id: string;
    name: string;
    latitude: number;
    longitude: number;
    timeZone?: string;
  };
  hours: Array<Record<string, unknown>>;
}

export interface BuildDocumentsResult {
  firstForecastHour: number;
  forecastHours: number;
  lastForecastHour: number;
  sites: Site[];
  documents: SmokeDocument[];
  corridorSlab?: CorridorSlabFile | null;
}

export async function buildDocuments(
  run: RaqdpsRun,
  referenceTime: string,
  sites: readonly Site[],
  stats: DownloadCounters,
  options: BuildDocumentsOptions = {},
): Promise<BuildDocumentsResult> {
  const wire = options.wire ?? liveDatamartWire({ stats });
  try {
    return await sampleDocuments(run, referenceTime, sites, wire, options);
  } finally {
    if (options.wire === undefined) {
      await wire.close?.();
    }
  }
}

async function sampleDocuments(
  run: RaqdpsRun,
  referenceTime: string,
  requestedSites: readonly Site[],
  wire: DatamartWire,
  options: BuildDocumentsOptions,
): Promise<BuildDocumentsResult> {
  const cap = options.maxSteps;
  let forecastSlots = Array.from({ length: FORECAST_HOURS }, (_, index) => ({
    forecastHour: index + 1,
    validAt: validTime(referenceTime, index + 1),
  }));
  if (cap !== undefined) {
    forecastSlots = forecastSlots.slice(0, cap);
  }

  const corridorDefinitions = options.corridors ?? [];
  const corridorTargets =
    corridorDefinitions.length > 0 ? corridorSampleTargets(corridorDefinitions) : [];

  let activeSites: readonly Site[] = requestedSites;
  let activeCorridors: readonly CorridorSampleTarget[] = corridorTargets;
  const fetchGate = concurrencyLimit(FETCH_CONCURRENCY);
  const sample = async (
    variable: string,
    forecastHour: number,
    includeCorridors = false,
  ): Promise<Record<string, number | null>> => {
    const url = fileUrl(run.date, run.hour, forecastHour, variable);
    const message = await fetchGate(() => wire.fetchBytes(url));
    const targets =
      includeCorridors && activeCorridors.length > 0
        ? [...activeSites, ...activeCorridors]
        : activeSites;
    return wire.sampleSites(message, targets, MAX_NEAREST_KM);
  };

  const smokeEntries = Object.entries(SMOKE_FIELDS);
  const [firstFieldName, [firstVariable, firstConvert]] = smokeEntries[0]!;
  const firstUrl = fileUrl(run.date, run.hour, forecastSlots[0]!.forecastHour, firstVariable);
  const firstMessage = await fetchGate(() => wire.fetchBytes(firstUrl));
  const firstTargets =
    activeCorridors.length > 0 ? [...requestedSites, ...activeCorridors] : requestedSites;
  const firstValues = await wire.sampleSites(firstMessage, firstTargets, MAX_NEAREST_KM);
  const inDomain = requestedSites.filter((site) => site.slug in firstValues);
  if (inDomain.length === 0 && activeCorridors.length > 0) {
    await wire.sampleSites(firstMessage, requestedSites, MAX_NEAREST_KM);
  }
  const sites: Site[] = inDomain.length > 0 ? inDomain : [...requestedSites];
  activeSites = sites;
  activeCorridors = corridorTargets.filter((point) => point.slug in firstValues);

  const valuesBySite: Record<string, Array<Record<string, number>>> = Object.fromEntries(
    sites.map((site) => [site.slug, forecastSlots.map(() => ({}))]),
  );
  const corridorPm25BySlug: Record<string, Array<number | null>> = Object.fromEntries(
    activeCorridors.map((point) => [point.slug, forecastSlots.map(() => null)]),
  );

  const recordField = (
    hourIndex: number,
    fieldName: string,
    convert: (v: number) => number,
    values: Record<string, number | null>,
  ): void => {
    for (const site of sites) {
      const value = values[site.slug];
      if (value === null || value === undefined || !Number.isFinite(value)) {
        throw new Error(`Datamart returned no ${fieldName} for ${site.name}`);
      }
      valuesBySite[site.slug]![hourIndex]![fieldName] = Math.max(0.0, convert(value));
    }
    if (fieldName === "pm25Ugm3" && activeCorridors.length > 0) {
      for (const point of activeCorridors) {
        const raw = finiteOrNull(values[point.slug]);
        corridorPm25BySlug[point.slug]![hourIndex] =
          raw !== null ? Math.max(0.0, convert(raw)) : null;
      }
    }
  };

  recordField(0, firstFieldName, firstConvert, firstValues);

  const fieldTask =
    (hourIndex: number, fieldName: string, variable: string, convert: (v: number) => number) =>
    async (): Promise<void> => {
      const values = await sample(
        variable,
        forecastSlots[hourIndex]!.forecastHour,
        fieldName === "pm25Ugm3",
      );
      recordField(hourIndex, fieldName, convert, values);
    };

  await runConcurrent(
    forecastSlots.flatMap((_slot, hourIndex) =>
      smokeEntries
        .filter(([fieldName]) => !(hourIndex === 0 && fieldName === firstFieldName))
        .map(([fieldName, [variable, convert]]) =>
          fieldTask(hourIndex, fieldName, variable, convert),
        ),
    ),
    TASK_CONCURRENCY,
  );

  const generatedAt = (options.generatedAt ?? profileInstant)();
  const documents: SmokeDocument[] = sites.map((site) => ({
    schemaVersion: SMOKE_SCHEMA_VERSION,
    model: SLUG,
    run: { referenceTime, generatedAt },
    site: {
      id: site.slug,
      name: site.name,
      latitude: site.latitude,
      longitude: site.longitude,
      ...(site.timeZone ? { timeZone: site.timeZone } : {}),
    },
    hours: forecastSlots.map((slot, hourIndex) => ({
      validAt: slot.validAt,
      ...Object.fromEntries(
        Object.keys(SMOKE_FIELDS).map((fieldName) => [
          fieldName,
          valuesBySite[site.slug]![hourIndex]![fieldName]!,
        ]),
      ),
    })),
  }));
  const corridorSlab =
    activeCorridors.length > 0
      ? buildCorridorSlab({
          model: SLUG,
          run: referenceTime,
          generatedAt,
          validTimes: forecastSlots.map((slot) => slot.validAt),
          corridors: corridorDefinitions,
          points: activeCorridors.map((point) => ({
            corridor: point.corridor,
            lat: point.lat,
            lon: point.lon,
            elevationM: null,
          })),
          samples: activeCorridors.map((point) =>
            corridorPm25BySlug[point.slug]!.map((pm25Ugm3) => ({ pm25Ugm3 })),
          ),
        })
      : undefined;

  return {
    firstForecastHour: forecastSlots[0]!.forecastHour,
    forecastHours: forecastSlots.length,
    lastForecastHour: forecastSlots[forecastSlots.length - 1]!.forecastHour,
    sites,
    documents,
    ...(corridorSlab !== undefined ? { corridorSlab } : {}),
  };
}

export interface RaqdpsBuildOptions {
  sitesPath: string;
  sites?: readonly Site[];
  corridorsPath?: string;
  corridors?: readonly CorridorDefinition[];
  history?: boolean;
  outputRoot?: string;
  maxSteps?: number;
  referenceTime?: string;
  dataset?: DatasetOptions;
  wire?: DatamartWire;
  fetch?: TransportFetch;
  log?: (line: string) => void;
  now?: () => Date;
  generatedAt?: () => string;
}

export async function buildRaqdps(options: RaqdpsBuildOptions): Promise<boolean> {
  let run: RaqdpsRun;
  return publishRun(
    {
      slug: SLUG,
      label: "RAQDPS",
      publishedNoun: "RAQDPS smoke documents",
      resolveRun: async () => {
        if (options.referenceTime !== undefined) {
          run = pinnedRun(options.referenceTime);
          return options.referenceTime;
        }
        const probed = await latestCompleteRun(options.fetch, options.now);
        if (probed === null) {
          return null;
        }
        run = probed;
        return runReferenceTime(probed);
      },
      build: async (referenceTime, sites, stats, corridors) => {
        const buildOptions: BuildDocumentsOptions = {};
        if (options.maxSteps !== undefined) buildOptions.maxSteps = options.maxSteps;
        if (options.wire !== undefined) buildOptions.wire = options.wire;
        if (options.generatedAt !== undefined) buildOptions.generatedAt = options.generatedAt;
        if (corridors !== undefined) buildOptions.corridors = corridors;
        return buildDocuments(run, referenceTime, sites, stats, buildOptions);
      },
    },
    options,
  );
}

export function pinnedRun(referenceTime: string): RaqdpsRun {
  return parseCycleStamp(referenceTime, RUN_HOURS, "raqdps");
}
