const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 86_400_000;
const MAX_ZONE_DAY_CACHE = 2048;
const MAX_DATE_KEY_CACHE = 4096;
/** Civil day bounds covering years 0001..9999, well inside Date's safe range. */
const MIN_CACHED_DAY = -719_162;
const MAX_CACHED_DAY = 2_932_896;

interface ZoneCache {
  formatter: Intl.DateTimeFormat;
  /** UTC day index -> timezone offset (ms) at UTC 00:00:00 of that day. */
  boundaryOffset: Map<number, number>;
  /**
   * UTC day index -> constant timezone offset (ms) across the full UTC day
   * `[day*86400s, (day+1)*86400s)`, or null when an offset change falls on that day.
   */
  dayOffset: Map<number, number | null>;
}

const zoneCaches = new Map<string, ZoneCache>();
const dateKeyByLocalDay = new Map<number, string>();

/** The pilots' day: first local hour kept/drawn, inclusive. */
export const DEFAULT_DAY_START_HOUR = 7;
/** The pilots' day: last local hour kept/drawn, inclusive. */
export const DEFAULT_DAY_END_HOUR = 21;

function daysInMonth(year: number, month: number): number {
  if (month === 2) {
    return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
  }
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

/** Howard Hinnant's civil-to-days (proleptic Gregorian Y-M-D -> days since 1970-01-01). */
function daysFromCivil(year: number, month: number, day: number): number {
  const yr = month <= 2 ? year - 1 : year;
  const era = Math.floor(yr / 400);
  const yoe = yr - era * 400;
  const doy = Math.floor((153 * (month > 2 ? month - 3 : month + 9) + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

function twoDigits(value: string, index: number): number {
  const hi = value.charCodeAt(index) - 48;
  const lo = value.charCodeAt(index + 1) - 48;
  if (hi < 0 || hi > 9 || lo < 0 || lo > 9) return -1;
  return hi * 10 + lo;
}

/** Fast UTC instant parser for `YYYY-MM-DDTHH:MM:SSZ` with exact `Date.parse` fallback. */
export function parseInstantMs(validAt: string): number {
  if (
    validAt.length === 20 &&
    validAt.charCodeAt(4) === 45 &&
    validAt.charCodeAt(7) === 45 &&
    validAt.charCodeAt(10) === 84 &&
    validAt.charCodeAt(13) === 58 &&
    validAt.charCodeAt(16) === 58 &&
    validAt.charCodeAt(19) === 90
  ) {
    const yHi = twoDigits(validAt, 0);
    const yLo = twoDigits(validAt, 2);
    const month = twoDigits(validAt, 5);
    const day = twoDigits(validAt, 8);
    const hour = twoDigits(validAt, 11);
    const minute = twoDigits(validAt, 14);
    const second = twoDigits(validAt, 17);
    if (yHi >= 0 && yLo >= 0 && month >= 1 && month <= 12 && hour >= 0 && hour <= 23) {
      const year = yHi * 100 + yLo;
      if (
        day >= 1 &&
        day <= daysInMonth(year, month) &&
        minute >= 0 &&
        minute <= 59 &&
        second >= 0 &&
        second <= 59
      ) {
        return (
          daysFromCivil(year, month, day) * MS_PER_DAY + (hour * 3600 + minute * 60 + second) * 1000
        );
      }
    }
  }
  return Date.parse(validAt);
}

function getZoneCache(timeZone: string): ZoneCache {
  let zone = zoneCaches.get(timeZone);
  if (!zone) {
    zone = {
      formatter: new Intl.DateTimeFormat("en-CA", {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23",
        timeZone,
      }),
      boundaryOffset: new Map(),
      dayOffset: new Map(),
    };
    zoneCaches.set(timeZone, zone);
  }
  return zone;
}

/** Validates and warms the timezone cache so invalid zone identifiers fail eagerly. */
export function ensureTimeZone(timeZone: string): void {
  if (timeZone !== "UTC") getZoneCache(timeZone);
}

function wallClockAsUtcMsFromIntl(atMs: number, formatter: Intl.DateTimeFormat): number {
  const parts = formatter.formatToParts(new Date(atMs));
  let year = 0;
  let month = 0;
  let day = 0;
  let hour = 0;
  let minute = 0;
  let second = 0;
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    switch (part.type) {
      case "year":
        year = Number(part.value);
        break;
      case "month":
        month = Number(part.value);
        break;
      case "day":
        day = Number(part.value);
        break;
      case "hour":
        hour = Number(part.value);
        break;
      case "minute":
        minute = Number(part.value);
        break;
      case "second":
        second = Number(part.value);
        break;
    }
  }
  if (hour === 24) hour = 0;
  return daysFromCivil(year, month, day) * MS_PER_DAY + (hour * 3600 + minute * 60 + second) * 1000;
}

function boundaryOffsetMs(zone: ZoneCache, utcDay: number): number {
  let offset = zone.boundaryOffset.get(utcDay);
  if (offset === undefined) {
    if (zone.boundaryOffset.size >= MAX_ZONE_DAY_CACHE) {
      zone.boundaryOffset.clear();
      zone.dayOffset.clear();
    }
    const boundaryMs = utcDay * MS_PER_DAY;
    offset = wallClockAsUtcMsFromIntl(boundaryMs, zone.formatter) - boundaryMs;
    zone.boundaryOffset.set(utcDay, offset);
  }
  return offset;
}

/**
 * Constant UTC offset for the full UTC day `[utcDay, utcDay + 1)`, or null
 * when an offset transition occurs during that UTC day (at most ~2 days/year).
 * Because IANA zones never change offset and revert within 24 hours, equal
 * endpoints prove a constant offset throughout the day.
 */
function constantDayOffsetMs(zone: ZoneCache, utcDay: number): number | null {
  let offset = zone.dayOffset.get(utcDay);
  if (offset === undefined) {
    const startOffset = boundaryOffsetMs(zone, utcDay);
    const endOffset = boundaryOffsetMs(zone, utcDay + 1);
    offset = startOffset === endOffset ? startOffset : null;
    zone.dayOffset.set(utcDay, offset);
  }
  return offset;
}

/** The instant's wall clock in `timeZone`, re-read as a UTC millisecond value — the fixed point `localInstantMs` iterates toward. */
function wallClockAsUtcMs(atMs: number, timeZone: string): number {
  if (timeZone === "UTC") {
    if (!Number.isFinite(atMs) || atMs < -8.64e15 || atMs > 8.64e15) {
      return wallClockAsUtcMsFromIntl(atMs, getZoneCache("UTC").formatter);
    }
    return Math.floor(atMs / 1000) * 1000;
  }
  const zone = getZoneCache(timeZone);
  if (!Number.isFinite(atMs)) {
    return wallClockAsUtcMsFromIntl(atMs, zone.formatter);
  }
  const secMs = Math.floor(atMs / 1000) * 1000;
  const utcDay = Math.floor(secMs / MS_PER_DAY);
  if (utcDay >= MIN_CACHED_DAY && utcDay <= MAX_CACHED_DAY) {
    const offset = constantDayOffsetMs(zone, utcDay);
    if (offset !== null) return secMs + offset;
  }
  return wallClockAsUtcMsFromIntl(secMs, zone.formatter);
}

/** Howard Hinnant's civil-from-days cached per local calendar day -> `YYYY-MM-DD`. */
function formatDateKey(localDay: number): string {
  let cached = dateKeyByLocalDay.get(localDay);
  if (cached !== undefined) return cached;
  if (dateKeyByLocalDay.size >= MAX_DATE_KEY_CACHE) {
    dateKeyByLocalDay.clear();
  }
  const z = localDay + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor(
    (doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365,
  );
  let y = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp < 10 ? mp + 3 : mp - 9;
  if (m <= 2) y += 1;
  const ys = y < 1000 ? String(y).padStart(4, "0") : String(y);
  const ms = m < 10 ? `0${m}` : String(m);
  const ds = d < 10 ? `0${d}` : String(d);
  cached = `${ys}-${ms}-${ds}`;
  dateKeyByLocalDay.set(localDay, cached);
  return cached;
}

/**
 * The UTC instant (ms) whose wall clock in `timeZone` reads `dateKey`'s
 * local `hour` (fractional hours welcome) — resolved by iterating Intl's
 * own formatter (never offset arithmetic), so any zone's rules apply as
 * the runtime knows them. A local time a DST spring-forward skips
 * resolves to the instant the clock actually shows next; the iterations
 * converge for every real transition.
 */
export function localInstantMs(dateKey: string, hour: number, timeZone: string): number {
  const target = parseInstantMs(`${dateKey}T00:00:00Z`) + hour * MS_PER_HOUR;
  let guess = target;
  for (let i = 0; i < 3; i += 1) {
    const drift = target - wallClockAsUtcMs(guess, timeZone);
    if (drift === 0) return guess;
    guess += drift;
  }
  return guess;
}

/** Local hour of day (0-23) of a UTC instant in the given timezone. */
export function localHourOfDay(validAt: string, timeZone: string): number {
  const localMs = wallClockAsUtcMs(parseInstantMs(validAt), timeZone);
  const msOfDay = localMs - Math.floor(localMs / MS_PER_DAY) * MS_PER_DAY;
  return Math.floor(msOfDay / MS_PER_HOUR);
}

/** Zero-padded local date key (YYYY-MM-DD) — string order is date order. */
export function localDateKey(validAt: string, timeZone: string): string {
  const localMs = wallClockAsUtcMs(parseInstantMs(validAt), timeZone);
  return formatDateKey(Math.floor(localMs / MS_PER_DAY));
}

/** Local timestamp formatted as `YYYY-MM-DDTHH:MM` (24-hour clock, minute precision). */
export function localIsoMinute(validAt: string, timeZone: string): string {
  const localMs = wallClockAsUtcMs(parseInstantMs(validAt), timeZone);
  const localDay = Math.floor(localMs / MS_PER_DAY);
  const secOfDay = Math.floor((localMs - localDay * MS_PER_DAY) / 1000);
  const hour = Math.floor(secOfDay / 3600);
  const minute = Math.floor((secOfDay - hour * 3600) / 60);
  const hh = hour < 10 ? `0${hour}` : String(hour);
  const mm = minute < 10 ? `0${minute}` : String(minute);
  return `${formatDateKey(localDay)}T${hh}:${mm}`;
}

/**
 * Groups hours by local calendar day in the given timezone; groups appear
 * in first-encounter order and each group's hours keep their input order.
 */
export function groupByLocalDay<T extends { validAt: string }>(
  hours: readonly T[],
  timeZone: string,
): Array<{ dateKey: string; hours: T[] }> {
  const groups: Array<{ dateKey: string; hours: T[] }> = [];
  const byKey = new Map<string, T[]>();
  for (const hour of hours) {
    const dateKey = localDateKey(hour.validAt, timeZone);
    let bucket = byKey.get(dateKey);
    if (!bucket) {
      bucket = [];
      byKey.set(dateKey, bucket);
      groups.push({ dateKey, hours: bucket });
    }
    bucket.push(hour);
  }
  return groups;
}
