import { z } from "zod";
import { httpUrl, ianaTimeZone, positionFields } from "@azohra/meteo.core/schema";
import type { History, Station, StationLiveFrame } from "../contract.js";
import type { StationClimatology } from "../contract-climatology.js";
import type { SpeedThresholds } from "../derive.js";
import { SPEED_UNITS } from "../derive.js";
import { normalizeWindnerdStationKey, windnerdStationUrl } from "../windnerd.js";
import type { StationArchive } from "./archive.js";
import type { CampbellFieldMap } from "./adapters/campbell.js";
import type { ResolvedEnvironment } from "./environment.js";

export { normalizeWindnerdStationKey, windnerdStationUrl };

const windnerdStationKey = z
  .string()
  .refine((value) => normalizeWindnerdStationKey(value) != null, {
    message: "not a WindNerd station key or windnerd.net station URL",
  })
  .transform((value) => normalizeWindnerdStationKey(value) as string);

const stationArchiveField = z
  .custom<StationArchive>(
    (value) =>
      typeof value === "object" &&
      value !== null &&
      typeof (value as StationArchive).append === "function" &&
      typeof (value as StationArchive).readRange === "function",
    {
      message:
        "archive must implement append(stationId, samples) and readRange(stationId, fromMs, toMs)",
    },
  )
  .optional();

const stationIdentity = {
  id: z.string().min(1),
  name: z.string().min(1),
  ...positionFields,
  timeZone: ianaTimeZone.nullish(),
  pageUrl: httpUrl.nullish(),
  archive: stationArchiveField,
};

export const windnerdStationConfigSchema = z
  .strictObject({
    vendor: z.literal("windnerd"),
    ...stationIdentity,
    stationKey: windnerdStationKey,
    locationId: z.number().int().positive(),
    hasTemperature: z.boolean().default(true),
    hasPressure: z.boolean().default(false),
    hasBattery: z.boolean().default(false),
  })
  .refine((config) => !config.hasPressure || config.elevationM != null, {
    message:
      "pressure needs the sensor's elevation to reduce to sea level — " +
      "set elevationM to the sensor's elevation, not the launch's",
    path: ["elevationM"],
  });
export type WindnerdStationConfig = z.output<typeof windnerdStationConfigSchema>;

export const tempestStationConfigSchema = z.strictObject({
  vendor: z.literal("tempest"),
  ...stationIdentity,
  stationId: z.number().int().positive(),
  token: z.string().min(1),
  deviceId: z.number().int().positive().optional(),
  hasBattery: z.boolean().optional(),
});
export type TempestStationConfig = z.output<typeof tempestStationConfigSchema>;

const ecowittMac = z
  .string()
  .regex(/^[0-9A-Fa-f]{2}(:[0-9A-Fa-f]{2}){5}$/, {
    message: "not a colon-separated MAC address (FF:FF:FF:FF:FF:FF)",
  })
  .transform((value) => value.toUpperCase());

export const ecowittStationConfigSchema = z.strictObject({
  vendor: z.literal("ecowitt"),
  ...stationIdentity,
  applicationKey: z.string().min(1),
  apiKey: z.string().min(1),
  mac: ecowittMac,
  hasBattery: z.boolean().default(true),
});
export type EcowittStationConfig = z.output<typeof ecowittStationConfigSchema>;

const campbellFieldContractSchema = z.union([
  z.string().min(1),
  z.strictObject({
    name: z.string().min(1),
    process: z.string().min(1).optional(),
    type: z.string().min(1).optional(),
    units: z.string().optional(),
  }),
]);

const campbellSpeedUnitSchema = z.enum(SPEED_UNITS);

const campbellFieldMapSchema: z.ZodType<CampbellFieldMap> = z.strictObject({
  current: z
    .strictObject({
      windAvg: campbellFieldContractSchema.optional(),
      windGust: campbellFieldContractSchema.optional(),
      windLull: campbellFieldContractSchema.optional(),
      windDirection: campbellFieldContractSchema.optional(),
      speedUnit: campbellSpeedUnitSchema.optional(),
    })
    .optional(),
  history: z
    .strictObject({
      windAvg: campbellFieldContractSchema.optional(),
      windGust: campbellFieldContractSchema.optional(),
      windLull: campbellFieldContractSchema.optional(),
      windDirection: campbellFieldContractSchema.optional(),
      temperature: campbellFieldContractSchema.nullable().optional(),
      windChill: campbellFieldContractSchema.nullable().optional(),
      speedUnit: campbellSpeedUnitSchema.optional(),
    })
    .optional(),
});

export const campbellStationConfigSchema = z.strictObject({
  vendor: z.literal("campbell"),
  ...stationIdentity,
  baseUrl: httpUrl,
  source: z.string().min(1),
  timeZone: ianaTimeZone,
  currentTable: z.string().min(1).default("I3Sec"),
  historyTable: z.string().min(1).default("I5Min"),
  currentIntervalSeconds: z.number().finite().positive().default(3),
  historyPeriodMinutes: z.number().finite().positive().default(5),
  currentCacheTtlSeconds: z.number().finite().min(3).default(15),
  fields: campbellFieldMapSchema.optional(),
});
export type CampbellStationConfig = z.output<typeof campbellStationConfigSchema>;

export const holfuyStationConfigSchema = z.strictObject({
  vendor: z.literal("holfuy"),
  ...stationIdentity,
  stationId: z.number().int().positive(),
  password: z.string().min(1),
  hasTemperature: z.boolean().default(true),
  hasConditions: z.boolean().default(false),
  hasBattery: z.boolean().default(true),
});
export type HolfuyStationConfig = z.output<typeof holfuyStationConfigSchema>;

export const openwindmapStationConfigSchema = z.strictObject({
  vendor: z.literal("openwindmap"),
  ...stationIdentity,
  stationId: z.number().int().positive(),
  hasPressure: z.boolean().default(false),
});
export type OpenWindMapStationConfig = z.output<typeof openwindmapStationConfigSchema>;

const icaoCode = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9]{4}$/, { message: "not a 4-character ICAO station code" })
  .transform((value) => value.toUpperCase());

export const metarStationConfigSchema = z.strictObject({
  vendor: z.literal("metar"),
  ...stationIdentity,
  icao: icaoCode,
});
export type MetarStationConfig = z.output<typeof metarStationConfigSchema>;

export type CustomStationIdentity = {
  readonly id: string;
  readonly name: string;
  readonly elevationM: number | null;
  readonly latitude: number | null;
  readonly longitude: number | null;
  readonly timeZone: string | null;
  readonly pageUrl: string | null;
};

export type CustomStationContext = {
  environment: ResolvedEnvironment;
  historyHours: number;
  mode: "full" | "current";
  station: CustomStationIdentity;
};

export type CustomStationLoader = (context: CustomStationContext) => Promise<Station>;

export type CustomStationHistoryQuery = {
  fromMs: number;
  toMs: number;
  periodMinutes: number;
};

export type CustomStationHistoryLoader = (
  query: CustomStationHistoryQuery,
  context: {
    environment: ResolvedEnvironment;
    station: CustomStationIdentity;
  },
) => Promise<History>;

export type CustomStationLiveOpener = (context: {
  environment: ResolvedEnvironment;
  signal?: AbortSignal;
  station: CustomStationIdentity;
}) => Promise<ReadableStream<StationLiveFrame>>;

export type CustomStationClimatologyLoader = (
  options: {
    thresholds: SpeedThresholds;
    years?: number;
    sectorCount?: number;
    slotMinutes?: number;
  },
  context: {
    environment: ResolvedEnvironment;
    station: CustomStationIdentity;
  },
) => Promise<StationClimatology>;

export const customStationConfigSchema = z.strictObject({
  vendor: z.literal("custom"),
  ...stationIdentity,
  load: z.custom<CustomStationLoader>((value) => typeof value === "function", {
    message: "load must be a function returning Promise<Station>",
  }),
  loadHistory: z
    .custom<CustomStationHistoryLoader>((value) => typeof value === "function", {
      message: "loadHistory must be a function returning Promise<History>",
    })
    .optional(),
  openLive: z
    .custom<CustomStationLiveOpener>((value) => typeof value === "function", {
      message: "openLive must be a function returning Promise<ReadableStream<StationLiveFrame>>",
    })
    .optional(),
  loadClimatology: z
    .custom<CustomStationClimatologyLoader>((value) => typeof value === "function", {
      message: "loadClimatology must be a function returning Promise<StationClimatology>",
    })
    .optional(),
});
export type CustomStationConfig = z.output<typeof customStationConfigSchema>;

export const stationConfigSchema = z.discriminatedUnion("vendor", [
  windnerdStationConfigSchema,
  tempestStationConfigSchema,
  campbellStationConfigSchema,
  ecowittStationConfigSchema,
  holfuyStationConfigSchema,
  openwindmapStationConfigSchema,
  metarStationConfigSchema,
  customStationConfigSchema,
]);
export type StationConfig = z.output<typeof stationConfigSchema>;
export type StationConfigInput = z.input<typeof stationConfigSchema>;

export function parseStationConfig(value: unknown): StationConfig {
  return stationConfigSchema.parse(value);
}
