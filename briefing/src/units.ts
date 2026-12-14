import { KMH_PER_MPS } from "@azohra/meteo.core";

/** Metres to feet conversion factor (international foot, exact 1 / 0.3048). */
export const M_TO_FT = 3.28084;

/** Metres per second to knots (1 kt = 1852 / 3600 m/s). */
export const KT_PER_MPS = 3600 / 1852;

/** Metres per second to statute miles per hour (1 mph = 0.44704 m/s). */
export const MPH_PER_MPS = 1 / 0.44704;

export type SpeedUnit = "kmh" | "kt" | "mph" | "mps";
export type AltitudeUnit = "m" | "ft";
export type TemperatureUnit = "C" | "F";
export type PressureUnit = "hPa" | "kPa";

/**
 * Display unit preferences accepted by Meteogram, Sounding, Hodograph, and
 * Compare-Board builders, serializers, and interactive components.
 * Wire and derived scene quantities always remain SI (m/s, m, °C, hPa);
 * conversion happens strictly at presentation boundaries.
 *
 * Vertical thermal velocity (`w*`) stays in `m/s` for `kmh`, `mph`, and `mps`
 * wind-speed preferences and displays in `kt` when `speed` is `"kt"`.
 */
export interface DisplayUnits {
  speed?: SpeedUnit;
  altitude?: AltitudeUnit;
  temperature?: TemperatureUnit;
  pressure?: PressureUnit;
}

export interface ResolvedDisplayUnits {
  speed: SpeedUnit;
  altitude: AltitudeUnit;
  temperature: TemperatureUnit;
  pressure: PressureUnit;
}

/** Default display units for Meteogram and Hodograph views. */
export const DEFAULT_DISPLAY_UNITS: Readonly<ResolvedDisplayUnits> = {
  speed: "kmh",
  altitude: "m",
  temperature: "C",
  pressure: "kPa",
};

/** Resolves partial display units against per-view defaults. */
export function resolveDisplayUnits(
  units?: DisplayUnits,
  defaults: Partial<ResolvedDisplayUnits> = {},
): ResolvedDisplayUnits {
  return {
    speed: units?.speed ?? defaults.speed ?? DEFAULT_DISPLAY_UNITS.speed,
    altitude: units?.altitude ?? defaults.altitude ?? DEFAULT_DISPLAY_UNITS.altitude,
    temperature: units?.temperature ?? defaults.temperature ?? DEFAULT_DISPLAY_UNITS.temperature,
    pressure: units?.pressure ?? defaults.pressure ?? DEFAULT_DISPLAY_UNITS.pressure,
  };
}

/** Converts wind or vertical speed from m/s to the requested display unit. */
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

/** Converts altitude from metres to the requested display unit. */
export function convertAltitude(altitudeM: number, unit: AltitudeUnit): number {
  return unit === "ft" ? altitudeM * M_TO_FT : altitudeM;
}

export function altitudeUnitLabel(unit: AltitudeUnit): string {
  return unit;
}

/** Converts temperature from °C to the requested display unit. */
export function convertTemperature(temperatureC: number, unit: TemperatureUnit): number {
  return unit === "F" ? (temperatureC * 9) / 5 + 32 : temperatureC;
}

/** Converts a temperature difference (ΔT) from °C to the requested display unit. */
export function convertTemperatureDelta(deltaC: number, unit: TemperatureUnit): number {
  return unit === "F" ? (deltaC * 9) / 5 : deltaC;
}

export function temperatureUnitLabel(unit: TemperatureUnit): string {
  return unit === "F" ? "°F" : "°C";
}

/** Converts pressure from hPa to the requested display unit. */
export function convertPressure(pressureHpa: number, unit: PressureUnit): number {
  return unit === "kPa" ? pressureHpa / 10 : pressureHpa;
}

export function pressureUnitLabel(unit: PressureUnit): string {
  return unit;
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function formatSpeed(speedMps: number, unit: SpeedUnit, decimals?: number): string {
  const d = decimals ?? (unit === "mps" ? 1 : 0);
  return `${roundTo(convertSpeed(speedMps, unit), d)} ${speedUnitLabel(unit)}`;
}

export function formatAltitude(altitudeM: number, unit: AltitudeUnit): string {
  return `${Math.round(convertAltitude(altitudeM, unit))} ${altitudeUnitLabel(unit)}`;
}

export function formatTemperature(
  temperatureC: number,
  unit: TemperatureUnit,
  decimals = 1,
): string {
  return `${roundTo(convertTemperature(temperatureC, unit), decimals)} ${temperatureUnitLabel(unit)}`;
}

export function formatPressure(pressureHpa: number, unit: PressureUnit, decimals?: number): string {
  const d = decimals ?? (unit === "kPa" ? 1 : 0);
  return `${roundTo(convertPressure(pressureHpa, unit), d)} ${pressureUnitLabel(unit)}`;
}
