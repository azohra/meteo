import { dewPointC, dewPointDepressionC } from "@azohra/meteo.briefing/derive";
import { exists, type TransportFetch } from "../providers/transport.js";

export const KELVIN = 273.15;

const LEVEL_FIELDS = [
  "pressureHpa",
  "heightM",
  "temperatureC",
  "dewPointDepressionC",
  "windDirectionDeg",
  "windSpeedMps",
] as const;

export type BuilderLevel = Record<string, number>;

export interface BuilderHour {
  [field: string]: unknown;
  cloudCoverPercent: number;
  dewPointDepressionC: number;
  latentHeatFluxWm2: number;
  levels: Record<number, BuilderLevel>;
  precipitationMm: number;
  seaLevelPressureHpa: number;
  sensibleHeatFluxWm2: number;
  temperatureC: number;
  validAt: string;
  windDirectionDeg: number;
  windSpeedMps: number;
}

export function isCompleteLevel(level: BuilderLevel): boolean {
  return LEVEL_FIELDS.every((field) => field in level);
}

export function emptyHour(validAt: string): BuilderHour {
  return {
    cloudCoverPercent: Number.NaN,
    dewPointDepressionC: Number.NaN,
    latentHeatFluxWm2: Number.NaN,
    levels: {},
    precipitationMm: Number.NaN,
    seaLevelPressureHpa: Number.NaN,
    sensibleHeatFluxWm2: Number.NaN,
    temperatureC: Number.NaN,
    validAt,
    windDirectionDeg: Number.NaN,
    windSpeedMps: Number.NaN,
  };
}

export interface NamedSite {
  name: string;
}

export function requiredValue(
  provider: string,
  value: number | null | undefined,
  fieldName: string,
  site: NamedSite,
): number {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    throw new Error(`${provider} returned no ${fieldName} for ${site.name}`);
  }
  return value;
}

export function memberRequiredValue(
  value: number | null | undefined,
  field: string,
  site: NamedSite,
  member: number,
): number {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    throw new Error(`No ${field} for ${site.name} (member ${member})`);
  }
  return value;
}

export function withDewPointDepression(level: BuilderLevel): BuilderLevel {
  const { relativeHumidityPercent, ...rest } = level;
  return {
    ...rest,
    dewPointDepressionC: dewPointDepressionC(
      level["temperatureC"]!,
      dewPointC(level["temperatureC"]!, relativeHumidityPercent!),
    ),
  };
}

export function validTime(referenceTime: string, forecastHour: number): string {
  const instantMs = Date.parse(referenceTime) + forecastHour * 3_600_000;
  return new Date(instantMs).toISOString().slice(0, 19) + "Z";
}

/** A provider cycle as its feed names it: YYYYMMDD date, zero-padded UTC hour. */
export interface CycleRun {
  date: string;
  hour: string;
}

/** The ISO reference time of a provider cycle. */
export function runReferenceTime(run: CycleRun): string {
  const date = run.date;
  return `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6)}T${run.hour}:00:00Z`;
}

/** Validates a pinned reference time against a model's cycle hours. */
export function parseCycleStamp(
  referenceTime: string,
  runHours: readonly string[],
  name: string,
): CycleRun {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):00:00Z$/.exec(referenceTime);
  if (match === null) {
    throw new Error(
      `referenceTime ${referenceTime} is not a ${name} cycle stamp (YYYY-MM-DDTHH:00:00Z)`,
    );
  }
  const year = Number.parseInt(match[1]!, 10);
  const month = Number.parseInt(match[2]!, 10);
  const day = Number.parseInt(match[3]!, 10);
  const hourNum = Number.parseInt(match[4]!, 10);
  const check = new Date(Date.UTC(year, month - 1, day, hourNum, 0, 0));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day ||
    check.getUTCHours() !== hourNum
  ) {
    throw new Error(`referenceTime ${referenceTime} is not a valid calendar UTC date`);
  }
  const hour = match[4]!;
  if (!runHours.includes(hour)) {
    throw new Error(`referenceTime hour ${hour} is not a ${name} cycle (${runHours.join("/")})`);
  }
  return { date: `${match[1]}${match[2]}${match[3]}`, hour };
}

/**
 * Probes the last two UTC calendar days against `runHours` (newest-first) and
 * returns the first cycle for which every URL from `probeUrls` answers 200.
 */
export async function probeLatestCompleteRun(
  runHours: readonly string[],
  probeUrls: (date: string, hour: string) => readonly string[],
  fetchImpl: TransportFetch,
  now: () => Date = () => new Date(),
): Promise<CycleRun | null> {
  const current = now();
  for (const dayOffset of [0, 1]) {
    const day = new Date(current.getTime() - dayOffset * 86_400_000);
    const date = day.toISOString().slice(0, 10).replaceAll("-", "");
    for (const hour of runHours) {
      if (dayOffset === 0 && Number.parseInt(hour, 10) > current.getUTCHours()) {
        continue;
      }
      let complete = true;
      for (const url of probeUrls(date, hour)) {
        if (!(await exists(url, fetchImpl))) {
          complete = false;
          break;
        }
      }
      if (complete) {
        return { date, hour };
      }
    }
  }
  return null;
}

export function manifestInstant(): string {
  return new Date().toISOString().slice(0, 23) + "Z";
}

export function profileInstant(): string {
  return new Date().toISOString().slice(0, 19) + "Z";
}

export async function runConcurrent(
  tasks: ReadonlyArray<() => Promise<unknown>>,
  maxWorkers: number,
): Promise<void> {
  let next = 0;
  let failure: unknown;
  let failed = false;
  const worker = async (): Promise<void> => {
    while (!failed && next < tasks.length) {
      const task = tasks[next]!;
      next += 1;
      try {
        await task();
      } catch (error) {
        if (!failed) {
          failed = true;
          failure = error;
        }
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(maxWorkers, tasks.length) }, () => worker()));
  if (failed) {
    throw failure;
  }
}
