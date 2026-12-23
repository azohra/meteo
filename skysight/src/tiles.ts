import type {
  ForecastAvailability,
  ForecastFrame,
  LayerColorStop,
  LayerLegend,
  PartnerTileSession,
  SkySightDailyLayerId,
  SkySightModelId,
  SkySightObservationProduct,
  SkySightRasterLayerId,
  SkySightTileModelId,
  SkySightWindVectorStyle,
} from "./types.js";

export interface BuildRasterTileUrlOptions {
  layerId: SkySightRasterLayerId;
  date: Date | string;
  time?: Date | string;
  model?: SkySightTileModelId;
}

export interface BuildPgLaunchesTileUrlOptions {
  date: Date | string;
  time: Date | string;
  pgArea: string;
}

export interface BuildWindVectorTileUrlOptions {
  model: SkySightTileModelId;
  date: Date | string;
  time: Date | string;
  style: SkySightWindVectorStyle;
}

export interface BuildObservationTileUrlOptions {
  kind: SkySightObservationProduct;
  date: Date | number | string;
}

export interface FindClosestForecastFrameOptions {
  modelId?: SkySightModelId;
  requirePgArea?: boolean;
  maxDiffMinutes?: number;
}

const DEFAULT_MAX_FRAME_DIFF_MINUTES = 90;

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function pad4(value: number): string {
  return String(value).padStart(4, "0");
}

function assertValidCalendarDate(year: number, month: number, day: number, raw: string): void {
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    throw new RangeError(`Invalid calendar date: "${raw}"`);
  }
}

function assertValidClockTime(hour: number, minute: number, raw: string): void {
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    throw new RangeError(`Invalid UTC time: "${raw}"`);
  }
}

/**
 * Format a Date, "YYYY-MM-DD", "YYYYMMDD", or ISO-8601 datetime string
 * into SkySight's UTC tile path date format ("YYYYMMDD").
 */
export function formatTileDateUtc(dateOrIso: Date | string): string {
  if (dateOrIso instanceof Date) {
    if (Number.isNaN(dateOrIso.getTime())) {
      throw new RangeError("Invalid Date provided to formatTileDateUtc.");
    }
    return (
      pad4(dateOrIso.getUTCFullYear()) +
      pad2(dateOrIso.getUTCMonth() + 1) +
      pad2(dateOrIso.getUTCDate())
    );
  }

  const trimmed = dateOrIso.trim();
  const compact = /^(\d{4})(\d{2})(\d{2})$/.exec(trimmed);
  if (compact) {
    assertValidCalendarDate(Number(compact[1]), Number(compact[2]), Number(compact[3]), trimmed);
    return trimmed;
  }

  const dashed = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (dashed) {
    assertValidCalendarDate(Number(dashed[1]), Number(dashed[2]), Number(dashed[3]), trimmed);
    return `${dashed[1]}${dashed[2]}${dashed[3]}`;
  }

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    throw new RangeError(`Invalid date value for tile URL: "${dateOrIso}"`);
  }
  return pad4(parsed.getUTCFullYear()) + pad2(parsed.getUTCMonth() + 1) + pad2(parsed.getUTCDate());
}

/**
 * Format a Date, "HHMM", "HH:MM", or ISO-8601 datetime string into SkySight's
 * UTC tile path time format ("HHMM").
 */
export function formatTileTimeUtc(dateOrIso: Date | string): string {
  if (dateOrIso instanceof Date) {
    if (Number.isNaN(dateOrIso.getTime())) {
      throw new RangeError("Invalid Date provided to formatTileTimeUtc.");
    }
    return pad2(dateOrIso.getUTCHours()) + pad2(dateOrIso.getUTCMinutes());
  }

  const trimmed = dateOrIso.trim();
  const compact = /^(\d{2})(\d{2})$/.exec(trimmed);
  if (compact) {
    assertValidClockTime(Number(compact[1]), Number(compact[2]), trimmed);
    return trimmed;
  }

  const colon = /^(\d{2}):(\d{2})$/.exec(trimmed);
  if (colon) {
    assertValidClockTime(Number(colon[1]), Number(colon[2]), trimmed);
    return `${colon[1]}${colon[2]}`;
  }

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    throw new RangeError(`Invalid time value for tile URL: "${dateOrIso}"`);
  }
  return pad2(parsed.getUTCHours()) + pad2(parsed.getUTCMinutes());
}

/**
 * Format a Date, Unix epoch timestamp (seconds), ISO-8601 string, or existing
 * "YYYY/MM/DD/HHmm" string into SkySight's observation tile date parameter.
 */
export function formatObservationDateUtc(dateOrIso: Date | number | string): string {
  if (typeof dateOrIso === "string") {
    const trimmed = dateOrIso.trim();
    const alreadyFormatted = /^(\d{4})\/(\d{2})\/(\d{2})\/(\d{2})(\d{2})$/.exec(trimmed);
    if (alreadyFormatted) {
      assertValidCalendarDate(
        Number(alreadyFormatted[1]),
        Number(alreadyFormatted[2]),
        Number(alreadyFormatted[3]),
        trimmed,
      );
      assertValidClockTime(Number(alreadyFormatted[4]), Number(alreadyFormatted[5]), trimmed);
      return trimmed;
    }
    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) {
      throw new RangeError(`Invalid observation date string: "${dateOrIso}"`);
    }
    return formatObservationDateFromDate(parsed);
  }

  if (typeof dateOrIso === "number") {
    if (!Number.isFinite(dateOrIso)) {
      throw new RangeError("Observation timestamp must be a finite Unix epoch in seconds.");
    }
    return formatObservationDateFromDate(new Date(dateOrIso * 1000));
  }

  if (Number.isNaN(dateOrIso.getTime())) {
    throw new RangeError("Invalid Date provided to formatObservationDateUtc.");
  }
  return formatObservationDateFromDate(dateOrIso);
}

function formatObservationDateFromDate(date: Date): string {
  return (
    `${pad4(date.getUTCFullYear())}/${pad2(date.getUTCMonth() + 1)}/${pad2(date.getUTCDate())}/` +
    `${pad2(date.getUTCHours())}${pad2(date.getUTCMinutes())}`
  );
}

/** Returns true when a raster layer uses the date-only daily endpoint (no time segment). */
export function isDailyRasterLayer(
  layerId: SkySightRasterLayerId | string,
): layerId is SkySightDailyLayerId {
  return layerId === "potential-flight-distance";
}

function fillTemplate(
  template: string,
  values: Record<string, string>,
  rawKeys: ReadonlySet<string> = new Set(),
): string {
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (match, key: string) => {
    if (!Object.prototype.hasOwnProperty.call(values, key)) {
      return match;
    }
    const value = values[key]!;
    return rawKeys.has(key) ? value : encodeURIComponent(value);
  });
}

function assertTemplatePresent(template: string | undefined, templateName: string): string {
  if (!template) {
    throw new Error(`SkySight tile session does not include the "${templateName}" tile template.`);
  }
  return template;
}

/**
 * Fill a signed raster tile URL template from `PartnerTileSession`, keeping
 * `{z}`, `{x}`, `{y}` and the opaque CloudFront authorization query verbatim.
 */
export function buildRasterTileUrl(
  session: PartnerTileSession,
  options: BuildRasterTileUrlOptions,
): string {
  const daily = isDailyRasterLayer(options.layerId);
  const model = options.model ?? "global";
  const isGlobal = model === "global";

  const templateKey = daily
    ? isGlobal
      ? "rasterDaily"
      : "rasterDailyModel"
    : isGlobal
      ? "raster"
      : "rasterModel";
  const template = assertTemplatePresent(session.tileTemplates[templateKey], templateKey);

  const date = formatTileDateUtc(options.date);
  const replacements: Record<string, string> = {
    model,
    date,
    style: options.layerId,
  };

  if (!daily) {
    if (options.time === undefined) {
      throw new RangeError(
        `Instant raster layer "${options.layerId}" requires an explicit UTC time.`,
      );
    }
    replacements.time = formatTileTimeUtc(options.time);
  }

  return fillTemplate(template, replacements);
}

/**
 * Fill the signed MLT paragliding launches tile URL template, preserving
 * `{z}`, `{x}`, `{y}` and the signed query string verbatim.
 */
export function buildPgLaunchesTileUrl(
  session: PartnerTileSession,
  options: BuildPgLaunchesTileUrlOptions,
): string {
  const template = assertTemplatePresent(session.tileTemplates.pgLaunches, "pgLaunches");
  const pgArea = options.pgArea.trim();
  if (!pgArea) {
    throw new RangeError("pgArea must be a non-empty string from a SkySight ForecastFrame.");
  }
  return fillTemplate(template, {
    date: formatTileDateUtc(options.date),
    time: formatTileTimeUtc(options.time),
    pgArea,
  });
}

/**
 * Fill the signed MLT wind-vectors tile URL template, preserving `{z}`, `{x}`,
 * `{y}` and the signed query string verbatim.
 */
export function buildWindVectorTileUrl(
  session: PartnerTileSession,
  options: BuildWindVectorTileUrlOptions,
): string {
  const template = assertTemplatePresent(session.tileTemplates.windVectors, "windVectors");
  return fillTemplate(template, {
    model: options.model,
    date: formatTileDateUtc(options.date),
    time: formatTileTimeUtc(options.time),
    style: options.style,
  });
}

/**
 * Fill a signed observation tile template (`satellite`, `radar`, `lightning`,
 * `satelliteMotion`, or `radarMotion`) with a UTC `YYYY/MM/DD/HHmm` date while
 * preserving `{z}`, `{x}`, `{y}` and the signed query string verbatim.
 */
export function buildObservationTileUrl(
  session: PartnerTileSession,
  options: BuildObservationTileUrlOptions,
): string {
  const template = assertTemplatePresent(session.tileTemplates[options.kind], options.kind);
  const date = formatObservationDateUtc(options.date);
  return fillTemplate(template, { date }, new Set(["date"]));
}

/**
 * Select the closest published `ForecastFrame` to `targetUtc` within
 * `maxDiffMinutes` (default 90 minutes).
 */
export function findClosestForecastFrame(
  availability: ForecastAvailability,
  targetUtc: Date | string | number,
  options?: FindClosestForecastFrameOptions,
): ForecastFrame | null {
  const targetMs =
    targetUtc instanceof Date
      ? targetUtc.getTime()
      : typeof targetUtc === "number"
        ? targetUtc
        : Date.parse(targetUtc);
  if (!Number.isFinite(targetMs)) {
    throw new RangeError("Invalid targetUtc provided to findClosestForecastFrame.");
  }

  const maxDiffMs = (options?.maxDiffMinutes ?? DEFAULT_MAX_FRAME_DIFF_MINUTES) * 60_000;
  const sourceFrames = options?.modelId
    ? (availability.models.find((entry) => entry.id === options.modelId)?.frames ?? [])
    : availability.frames;

  const candidates = options?.requirePgArea
    ? sourceFrames.filter((frame) => typeof frame.pgArea === "string" && frame.pgArea.length > 0)
    : sourceFrames;

  let best: ForecastFrame | null = null;
  let bestDiffMs = Number.POSITIVE_INFINITY;

  for (const frame of candidates) {
    const frameMs = Date.parse(frame.validTime);
    if (!Number.isFinite(frameMs)) continue;
    const diffMs = Math.abs(frameMs - targetMs);
    if (diffMs > maxDiffMs) continue;

    if (diffMs < bestDiffMs || (diffMs === bestDiffMs && Boolean(frame.pgArea) && !best?.pgArea)) {
      best = frame;
      bestDiffMs = diffMs;
    }
  }

  return best;
}

/** Convert a SkySight `[r, g, b, a]` 0-255 colour tuple to a CSS `rgba(...)` string. */
export function rgbaToCss(rgba: readonly [number, number, number, number]): string {
  const [r, g, b, a] = rgba;
  const alpha = Number((Math.max(0, Math.min(255, a)) / 255).toFixed(4));
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** Build a CSS `linear-gradient(90deg, ...)` string for a SkySight raster layer legend. */
export function buildLegendGradientCss(legend: LayerLegend, direction: string = "90deg"): string {
  const stops = legend.colorStops;
  if (stops.length === 0) return "";
  if (stops.length === 1) {
    const color = rgbaToCss(stops[0]!.rgba);
    return `linear-gradient(${direction}, ${color} 0%, ${color} 100%)`;
  }

  const minVal = stops[0]!.value;
  const maxVal = stops[stops.length - 1]!.value;
  const span = maxVal - minVal;

  const parts = stops.map((stop, index) => {
    const ratio = span > 0 ? (stop.value - minVal) / span : index / (stops.length - 1);
    const pct = Number((Math.max(0, Math.min(1, ratio)) * 100).toFixed(2));
    return `${rgbaToCss(stop.rgba)} ${pct}%`;
  });

  return `linear-gradient(${direction}, ${parts.join(", ")})`;
}

/** Pick up to `maxStops` evenly distributed stops (preserving endpoints) for compact legends. */
export function pickLegendStops(legend: LayerLegend, maxStops: number = 5): LayerColorStop[] {
  const stops = legend.colorStops;
  if (maxStops <= 0 || stops.length === 0) return [];
  if (stops.length <= maxStops) return [...stops];
  if (maxStops === 1) return [stops[0]!];

  const picked: LayerColorStop[] = [];
  const seen = new Set<number>();
  for (let i = 0; i < maxStops; i += 1) {
    const index = Math.round((i * (stops.length - 1)) / (maxStops - 1));
    if (!seen.has(index)) {
      seen.add(index);
      picked.push(stops[index]!);
    }
  }
  return picked;
}
