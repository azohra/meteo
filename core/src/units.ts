export const KMH_PER_MPS = 3.6;
export const KT_PER_MPS = 3600 / 1852;
export const MPH_PER_MPS = 3600 / 1609.344;

export type SpeedUnit = "kmh" | "kt" | "mph" | "mps";

export const SPEED_UNITS: readonly SpeedUnit[] = ["kmh", "kt", "mph", "mps"];

const SPEED_UNIT_SET: ReadonlySet<string> = new Set(SPEED_UNITS);

export function isSpeedUnit(value: unknown): value is SpeedUnit {
  return typeof value === "string" && SPEED_UNIT_SET.has(value);
}

export function kmhToMps(value: number): number {
  return value / KMH_PER_MPS;
}

/** m/s → km/h — the unit conversion behind every km/h readout. */
export function msToKmh(speedMps: number): number {
  return speedMps * KMH_PER_MPS;
}

export function convertSpeed(speedMps: number, unit: SpeedUnit): number {
  switch (unit) {
    case "kmh":
      return speedMps * KMH_PER_MPS;
    case "kt":
      return speedMps * KT_PER_MPS;
    case "mph":
      return speedMps * MPH_PER_MPS;
    case "mps":
      return speedMps;
  }
}

export function speedToMps(value: number, unit: SpeedUnit): number {
  switch (unit) {
    case "kmh":
      return value / KMH_PER_MPS;
    case "kt":
      return value / KT_PER_MPS;
    case "mph":
      return value / MPH_PER_MPS;
    case "mps":
      return value;
  }
}

export function speedUnitLabel(unit: SpeedUnit): string {
  switch (unit) {
    case "kmh":
      return "km/h";
    case "kt":
      return "kt";
    case "mph":
      return "mph";
    case "mps":
      return "m/s";
  }
}

/* Returns the wind speed unchanged, or throws when it is non-finite or outside the plausible 0–140 m/s range. */
export function plausibleWindMps(value: number, subject: string): number {
  if (!Number.isFinite(value) || value < 0 || value > 140) {
    throw new Error(`${subject} returned an invalid wind speed`);
  }
  return value;
}
