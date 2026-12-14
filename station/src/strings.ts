import type { UnavailableReason } from "./contract.js";
import { speedUnitLabel } from "./derive.js";
import type { CompassPoint, FreshnessStatus, SpeedUnit } from "./derive.js";

export const EM_DASH = "—";

export type StationStrings = {
  averageLabel: string;
  avgLabel: string;
  calm: string;
  calmHistory: string;
  degC: string;
  feelsLikeLabel: string;
  fromLabel: string;
  gustLabel: string;
  inspectHint: string;
  km: string;
  lullLabel: string;
  minLabel: string;
  noHistory: string;
  noSamples: string;
  notMeasured: string;
  notReporting: string;
  peakLabel: string;
  tempRangeLabel: string;
  trendPressure: string;
  trendTemperature: string;
  toLabel: string;
  windRunLabel: string;
  elevation: (metres: number) => string;
  percentCalm: (percent: number) => string;
  percentShare: (percent: number) => string;
  favorableLabel: string;
  percentFavorable: (percent: number) => string;
  noClimatology: string;
  recentWindowLabel: (windowMinutes: number) => string;
  lastNightLowLabel: string;
  pressureDeltaLabel: (windowHours: number) => string;
  dailyPatternSamples: (sampleCount: number) => string;
  dailyPatternCoverage: (sampleCount: number, coveragePercent: number) => string;
  compassSpoken: Record<CompassPoint, string>;
  updated: {
    justNow: string;
    minutesAgo: (minutes: number) => string;
    hoursAgo: (hours: number) => string;
  };
  freshness: Record<FreshnessStatus, string>;
  reasons: Record<UnavailableReason, string>;
  speedUnits: Record<SpeedUnit, string>;
  table: {
    station: string;
    wind: string;
    lull: string;
    gust: string;
    from: string;
    temp: string;
    updated: string;
  };
  air: {
    title: string;
    summaryFallback: string;
    summaryHumidity: (percent: number) => string;
    summaryRaining: (mmPerHour: number) => string;
    summaryRainToday: (mm: number) => string;
    summaryDry: string;
    summaryStrikes: (count: number) => string;
    noStrike: string;
    lastStrike: (distanceKm: number, time: string) => string;
    lastStrikeNoDistance: (time: string) => string;
    trendFalling: string;
    trendRising: string;
    trendSteady: string;
    feelsLike: string;
    humidity: string;
    dewPoint: string;
    pressure: string;
    pressureTrend: string;
    solar: string;
    uv: string;
    rainRate: string;
    rainToday: string;
    rainMinutes: string;
    lightning: string;
    unitPercent: string;
    unitHpa: string;
    unitWm2: string;
    unitIndex: string;
    unitMmPerHour: string;
    unitMm: string;
    unitMinutes: string;
    unitStrikesPastHour: string;
  };
  aria: {
    air: (stationCount: number) => string;
    chart: (stationName: string) => string;
    table: (stationCount: number) => string;
    current: (stationName: string) => string;
    dailyPattern: (stationName: string) => string;
    dailyPatternGeneric: string;
    direction: (spoken: string, deg: number) => string;
    favorable: string;
    unfavorable: string;
    favorableShare: (stationName: string) => string;
    readout: (stationName: string) => string;
    rose: (stationName: string) => string;
    roseFavorable: (sectors: string) => string;
    roseGeneric: string;
    sampleStrip: (stationName: string) => string;
    compassFan: (stationName: string) => string;
    recentSummaries: (stationName: string) => string;
    airExtremes: (stationName: string) => string;
    sparkline: (stationName: string) => string;
    strip: (stationName: string) => string;
    summary: (endedAtFormatted: string) => string;
    trend: (stationName: string, seriesName: string) => string;
  };
};

export const defaultStrings: StationStrings = {
  averageLabel: "Average",
  avgLabel: "avg",
  calm: "Calm",
  calmHistory: "Calm for the entire period",
  degC: "°C",
  feelsLikeLabel: "feels like",
  fromLabel: "from",
  gustLabel: "gust",
  inspectHint: "hover or tap to inspect",
  km: "km",
  lullLabel: "lull",
  minLabel: "Min",
  noHistory: "No history available",
  noSamples: "No live samples",
  notMeasured: "Not measured",
  notReporting: "Not reporting",
  peakLabel: "Peak",
  tempRangeLabel: "Temp",
  trendPressure: "Pressure",
  trendTemperature: "Temperature",
  toLabel: "to",
  windRunLabel: "Wind run",
  elevation: (metres) => `${metres} m`,
  percentCalm: (percent) => `${percent}% calm`,
  percentShare: (percent) => `${percent}%`,
  favorableLabel: "Favourable",
  percentFavorable: (percent) => `${percent}% favourable`,
  noClimatology: "No climatology available",
  recentWindowLabel: (windowMinutes) =>
    windowMinutes % 60 === 0 && windowMinutes >= 60
      ? `Last ${windowMinutes / 60} h`
      : `Last ${windowMinutes} min`,
  lastNightLowLabel: "Last night low",
  pressureDeltaLabel: (windowHours) => `Pressure ${windowHours} h`,
  dailyPatternSamples: (sampleCount) =>
    `${sampleCount} ${sampleCount === 1 ? "sample" : "samples"}`,
  dailyPatternCoverage: (sampleCount, coveragePercent) =>
    `${sampleCount} ${sampleCount === 1 ? "sample" : "samples"} · ${coveragePercent}%`,
  compassSpoken: {
    N: "north",
    NNE: "north-northeast",
    NE: "northeast",
    ENE: "east-northeast",
    E: "east",
    ESE: "east-southeast",
    SE: "southeast",
    SSE: "south-southeast",
    S: "south",
    SSW: "south-southwest",
    SW: "southwest",
    WSW: "west-southwest",
    W: "west",
    WNW: "west-northwest",
    NW: "northwest",
    NNW: "north-northwest",
  },
  updated: {
    justNow: "just now",
    minutesAgo: (minutes) => `${minutes} min ago`,
    hoursAgo: (hours) => `${hours} h ago`,
  },
  freshness: {
    live: "Live",
    aging: "Aging",
    stale: "Stale",
  },
  reasons: {
    upstream_error: "Station not responding",
    contract_break: "Station sent unreadable data",
    timeout: "Station timed out",
    not_configured: "Station not configured",
    not_reporting: "Station not reporting",
    rate_limited: "Update limit reached",
  },
  speedUnits: {
    kmh: speedUnitLabel("kmh"),
    kt: speedUnitLabel("kt"),
    mph: speedUnitLabel("mph"),
    mps: speedUnitLabel("mps"),
  },
  table: {
    station: "Station",
    wind: "Wind",
    lull: "Lull",
    gust: "Gust",
    from: "From",
    temp: "Temp",
    updated: "Updated",
  },
  air: {
    title: "Air and precipitation",
    summaryFallback: "Humidity, pressure, rain and lightning",
    summaryHumidity: (percent) => `humidity ${percent}%`,
    summaryRaining: (mmPerHour) => `raining ${mmPerHour} mm/h`,
    summaryRainToday: (mm) => `rain ${mm} mm today`,
    summaryDry: "dry today",
    summaryStrikes: (count) => `${count} ${count === 1 ? "strike" : "strikes"} past hour`,
    noStrike: "No lightning strike on record.",
    lastStrike: (distanceKm, time) => `Last recorded strike ${distanceKm} km away, ${time}.`,
    lastStrikeNoDistance: (time) => `Last recorded strike ${time}, distance unknown.`,
    trendFalling: "falling",
    trendRising: "rising",
    trendSteady: "steady",
    feelsLike: "Feels like",
    humidity: "Humidity",
    dewPoint: "Dew point",
    pressure: "Pressure",
    pressureTrend: "Trend",
    solar: "Solar",
    uv: "UV index",
    rainRate: "Rain rate",
    rainToday: "Rain today",
    rainMinutes: "Rain duration today",
    lightning: "Lightning",
    unitPercent: "%",
    unitHpa: "hPa",
    unitWm2: "W/m²",
    unitIndex: "index",
    unitMmPerHour: "mm/h",
    unitMm: "mm",
    unitMinutes: "minutes",
    unitStrikesPastHour: "strikes past hour",
  },
  aria: {
    air: (stationCount) =>
      `Air and precipitation readings from ${stationCount} ${stationCount === 1 ? "station" : "stations"}`,
    chart: (stationName) =>
      `Wind history at ${stationName}: the band spans lull to gust, the line is the average, and the vanes below point where the wind blew to.`,
    table: (stationCount) =>
      `Live readings from ${stationCount} ${stationCount === 1 ? "station" : "stations"}`,
    current: (stationName) => `Current conditions at ${stationName}`,
    dailyPattern: (stationName) =>
      `Typical day at ${stationName}, averaged across the full history`,
    dailyPatternGeneric: "Typical day, averaged across the full history",
    direction: (spoken, deg) => `from ${spoken}, ${deg} degrees`,
    favorable: "a favourable direction",
    unfavorable: "an unfavourable direction",
    favorableShare: (stationName) =>
      `Share of the non-calm wind at ${stationName} from a favourable direction`,
    readout: (stationName) => `Inspected reading at ${stationName}`,
    rose: (stationName) => `Wind direction distribution at ${stationName}`,
    roseFavorable: (sectors) => `The outer ring marks favourable directions: from ${sectors}.`,
    roseGeneric: "Wind direction distribution",
    sampleStrip: (stationName) =>
      `Live wind at ${stationName}: each point is a single sample, and the vanes below point where the wind blew to.`,
    compassFan: (stationName) => {
      const subject = stationName.trim()
        ? `Live wind compass at ${stationName.trim()}`
        : "Live wind compass";
      return `${subject}: the solid needle shows the newest sample and the faint arrows show earlier samples in the window. A tight cluster indicates steady wind direction.`;
    },
    recentSummaries: (stationName) =>
      stationName.trim()
        ? `Recent wind summaries at ${stationName.trim()}`
        : "Recent wind summaries",
    airExtremes: (stationName) => `Air extremes at ${stationName}`,
    sparkline: (stationName) =>
      stationName.trim() ? `Wind history at ${stationName.trim()}` : "Wind history",
    strip: (stationName) => `Latest reading at ${stationName}`,
    summary: (endedAtFormatted) => `Summary of the period ending ${endedAtFormatted}`,
    trend: (stationName, seriesName) => `${seriesName} history at ${stationName}`,
  },
};

export type StationStringOverrides = Partial<
  Omit<
    StationStrings,
    "compassSpoken" | "updated" | "freshness" | "reasons" | "speedUnits" | "table" | "air" | "aria"
  > & {
    compassSpoken: Partial<StationStrings["compassSpoken"]>;
    updated: Partial<StationStrings["updated"]>;
    freshness: Partial<StationStrings["freshness"]>;
    reasons: Partial<StationStrings["reasons"]>;
    speedUnits: Partial<StationStrings["speedUnits"]>;
    table: Partial<StationStrings["table"]>;
    air: Partial<StationStrings["air"]>;
    aria: Partial<StationStrings["aria"]>;
  }
>;

export function resolveStrings(overrides?: StationStringOverrides): StationStrings {
  if (!overrides) return defaultStrings;
  return {
    ...defaultStrings,
    ...overrides,
    compassSpoken: { ...defaultStrings.compassSpoken, ...overrides.compassSpoken },
    updated: { ...defaultStrings.updated, ...overrides.updated },
    freshness: { ...defaultStrings.freshness, ...overrides.freshness },
    reasons: { ...defaultStrings.reasons, ...overrides.reasons },
    speedUnits: { ...defaultStrings.speedUnits, ...overrides.speedUnits },
    table: { ...defaultStrings.table, ...overrides.table },
    air: { ...defaultStrings.air, ...overrides.air },
    aria: { ...defaultStrings.aria, ...overrides.aria },
  };
}

export function mergeStringOverrides(
  outer: StationStringOverrides | undefined,
  inner: StationStringOverrides | undefined,
): StationStringOverrides | undefined {
  if (!outer) return inner;
  if (!inner) return outer;
  return {
    ...outer,
    ...inner,
    compassSpoken: { ...outer.compassSpoken, ...inner.compassSpoken },
    updated: { ...outer.updated, ...inner.updated },
    freshness: { ...outer.freshness, ...inner.freshness },
    reasons: { ...outer.reasons, ...inner.reasons },
    speedUnits: { ...outer.speedUnits, ...inner.speedUnits },
    table: { ...outer.table, ...inner.table },
    air: { ...outer.air, ...inner.air },
    aria: { ...outer.aria, ...inner.aria },
  };
}

export type FormatTime = (date: Date) => string;

/* An undefined locale means "this runtime's default", which can differ between
 * an SSR pass and hydration; pin an explicit locale when markup must match. */
const timeFormats = new Map<string, Intl.DateTimeFormat>();
const timeFormatsWithSeconds = new Map<string, Intl.DateTimeFormat>();
const secondsTwins = new WeakMap<FormatTime, FormatTime>();

function timeFormat(locale: string | undefined, seconds = false): Intl.DateTimeFormat {
  const key = locale ?? "";
  const cache = seconds ? timeFormatsWithSeconds : timeFormats;
  let format = cache.get(key);
  if (format == null) {
    format = new Intl.DateTimeFormat(locale, {
      hour: "numeric",
      minute: "2-digit",
      ...(seconds ? { second: "2-digit" } : {}),
    });
    cache.set(key, format);
  }
  return format;
}

export function defaultFormatTime(date: Date): string {
  return timeFormat(undefined).format(date);
}

const defaultFormatTimeWithSeconds: FormatTime = (date) => timeFormat(undefined, true).format(date);
secondsTwins.set(defaultFormatTime, defaultFormatTimeWithSeconds);

const localeFormatTimes = new Map<string, FormatTime>();

export function localeFormatTime(locale: string): FormatTime {
  let format = localeFormatTimes.get(locale);
  if (format == null) {
    format = (date) => timeFormat(locale).format(date);
    secondsTwins.set(format, (date) => timeFormat(locale, true).format(date));
    localeFormatTimes.set(locale, format);
  }
  return format;
}

/** Upgrades a minute-resolution time formatter to include seconds for sub-10-minute spans.
 * Custom formatters that already distinguish seconds are returned unchanged. */
export function withSecondsFormatTime(formatTime: FormatTime): FormatTime {
  const twin = secondsTwins.get(formatTime);
  if (twin != null) return twin;
  const sampleA = formatTime(new Date(0));
  const sampleB = formatTime(new Date(30_000));
  if (sampleA !== sampleB) return formatTime;
  return (date) => {
    const base = formatTime(date);
    const sec = String(date.getSeconds()).padStart(2, "0");
    return /:\d{2}/.test(base) ? base.replace(/(:\d{2})/, `$1:${sec}`) : `${base}:${sec}`;
  };
}
