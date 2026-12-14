import { historyEndpoint } from "../endpoints.js";
import { parseStationHistoryJson } from "../contract.js";
import type { StationHistory } from "../contract.js";
import { REQUEST_TIMEOUT_MS } from "./poll.js";

/* LRU capacity for held windows. Craft parameter (TRIAL), caller-movable. */
export const HISTORY_STORE_DEFAULT_MAX_WINDOWS = 32;

export type StationHistoryQuery = {
  fromMs: number;
  toMs: number;
  periodMinutes: number;
};

/** One requested window in, one parsed document (or null on failure) out.
 * A host that mounts the feed handler uses `stationHistoryFetcher`; a host
 * serving history its own way supplies any function of this shape. */
export type StationHistoryFetcher = (query: StationHistoryQuery) => Promise<StationHistory | null>;

type FetchInitOption = RequestInit | (() => RequestInit | undefined);

/** The default fetcher, against the mounted handler's /history route. */
export function stationHistoryFetcher(
  base: string,
  stationId: string,
  fetchInit?: FetchInitOption,
): StationHistoryFetcher {
  return async (query) => {
    try {
      const init = typeof fetchInit === "function" ? fetchInit() : fetchInit;
      const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
      const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
      const response = await fetch(historyEndpoint(base, stationId, query), {
        ...init,
        signal,
      });
      if (!response.ok) return null;
      return parseStationHistoryJson(await response.text());
    } catch {
      return null;
    }
  };
}

export type StationHistoryStore = {
  /** The window's document — cache-served when held, deduplicated while in
   * flight. A failed fetch resolves null and is not cached, so the next
   * ask retries. */
  window(query: StationHistoryQuery): Promise<StationHistory | null>;
  /** Windows currently held. */
  size(): number;
};

/** A window-keyed LRU over a fetcher, so pan/zoom revisits cost nothing. */
export function createStationHistoryStore(
  fetcher: StationHistoryFetcher,
  options: { maxWindows?: number } = {},
): StationHistoryStore {
  const maxWindows = options.maxWindows ?? HISTORY_STORE_DEFAULT_MAX_WINDOWS;
  const held = new Map<string, StationHistory>();
  const inFlight = new Map<string, Promise<StationHistory | null>>();
  const keyOf = (query: StationHistoryQuery) =>
    `${query.fromMs}/${query.toMs}/${query.periodMinutes}`;

  return {
    window: (query) => {
      const key = keyOf(query);
      const cached = held.get(key);
      if (cached != null) {
        /* Re-insert for LRU recency. */
        held.delete(key);
        held.set(key, cached);
        return Promise.resolve(cached);
      }
      const pending = inFlight.get(key);
      if (pending != null) return pending;
      const request = fetcher(query)
        .then((document) => {
          if (document != null) {
            held.set(key, document);
            while (held.size > maxWindows) {
              const oldest = held.keys().next().value;
              if (oldest == null) break;
              held.delete(oldest);
            }
          }
          return document;
        })
        .finally(() => inFlight.delete(key));
      inFlight.set(key, request);
      return request;
    },
    size: () => held.size,
  };
}

/* Paging math for a host-composed pager: the resolution ladder and
 * calendar-day arithmetic. The library ships no archive control surface. */

/* Default archive resolution ladder in minutes; caller-overridable per
 * station or vendor. The point target bounds one fetch. */
export const ARCHIVE_DEFAULT_PERIODS_MINUTES = [1, 5, 10, 15, 30, 60, 180, 360] as const;
export const ARCHIVE_TARGET_POINTS = 500;

const DAY_MS = 86_400_000;

export type ArchiveWindow = { fromMs: number; toMs: number };

const dayFormatters = new Map<string, Intl.DateTimeFormat>();

function dayZoneFormatter(timeZone: string): Intl.DateTimeFormat {
  const cached = dayFormatters.get(timeZone);
  if (cached) return cached;
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  dayFormatters.set(timeZone, formatter);
  return formatter;
}

function dayZoneParts(instantMs: number, timeZone: string): Record<string, string> {
  const parts: Record<string, string> = {};
  for (const { type, value } of dayZoneFormatter(timeZone).formatToParts(new Date(instantMs))) {
    parts[type] = value;
  }
  return parts;
}

function dayZoneOffsetMs(instantMs: number, timeZone: string): number {
  const parts = dayZoneParts(instantMs, timeZone);
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  return asUtc - instantMs;
}

function zoneMidnightMs(year: number, month: number, day: number, timeZone: string): number {
  const guess = Date.UTC(year, month - 1, day, 0, 0, 0);
  const offsets = [
    ...new Set([
      dayZoneOffsetMs(guess - DAY_MS, timeZone),
      dayZoneOffsetMs(guess, timeZone),
      dayZoneOffsetMs(guess + DAY_MS, timeZone),
    ]),
  ];
  const valid = offsets
    .map((offset) => guess - offset)
    .filter((candidate) => dayZoneOffsetMs(candidate, timeZone) === guess - candidate)
    .sort((a, b) => a - b);
  if (valid.length > 0) return valid[0] as number;

  /* Spring-forward midnight skipped: binary-search the transition second. */
  const before = Math.min(...offsets);
  const after = Math.max(...offsets);
  let low = guess - after;
  let high = guess - before;
  const lowOffset = dayZoneOffsetMs(low, timeZone);
  while (high - low > 1_000) {
    const middle = low + Math.floor((high - low) / 2_000) * 1_000;
    if (dayZoneOffsetMs(middle, timeZone) === lowOffset) low = middle;
    else high = middle;
  }
  return high;
}

function parseCalendarDate(dateValue: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateValue);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

/** The finest ladder period that keeps the span at or under the point
 * target; a span too wide for every rung takes the coarsest. */
export function archivePeriodFor(
  spanMs: number,
  periods: ReadonlyArray<number> = ARCHIVE_DEFAULT_PERIODS_MINUTES,
  targetPoints: number = ARCHIVE_TARGET_POINTS,
): number {
  if (periods.length === 0) {
    throw new RangeError("archivePeriodFor requires at least one period");
  }
  const ascending = [...periods].sort((left, right) => left - right);
  for (const period of ascending) {
    if (spanMs / (period * 60_000) <= targetPoints) return period;
  }
  return ascending[ascending.length - 1] as number;
}

/** One whole day from a YYYY-MM-DD date-input value in the given IANA
 * time zone (or the host local zone when omitted); null when invalid. */
export function archiveDayWindow(dateValue: string, timeZone?: string): ArchiveWindow | null {
  const parsed = parseCalendarDate(dateValue);
  if (parsed == null) return null;
  const { year, month, day } = parsed;
  if (timeZone == null) {
    const at = new Date(year, month - 1, day);
    const next = new Date(year, month - 1, day + 1);
    return { fromMs: at.getTime(), toMs: next.getTime() };
  }
  try {
    const nextDate = new Date(Date.UTC(year, month - 1, day + 1));
    return {
      fromMs: zoneMidnightMs(year, month, day, timeZone),
      toMs: zoneMidnightMs(
        nextDate.getUTCFullYear(),
        nextDate.getUTCMonth() + 1,
        nextDate.getUTCDate(),
        timeZone,
      ),
    };
  } catch {
    return null;
  }
}

/** The YYYY-MM-DD value naming an instant's calendar day in the given IANA
 * time zone (or the host local zone when omitted). */
export function archiveDayValue(atMs: number, timeZone?: string): string {
  if (timeZone != null) {
    const parts = dayZoneParts(atMs, timeZone);
    return `${parts.year}-${parts.month}-${parts.day}`;
  }
  const at = new Date(atMs);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

/** The day value deltaDays away; null for an invalid date or time zone. */
export function archiveDayStep(
  dateValue: string,
  deltaDays: number,
  timeZone?: string,
): string | null {
  const parsed = parseCalendarDate(dateValue);
  if (parsed == null) return null;
  if (timeZone != null && archiveDayWindow(dateValue, timeZone) == null) return null;
  const stepped = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day + deltaDays));
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${stepped.getUTCFullYear()}-${pad(stepped.getUTCMonth() + 1)}-${pad(stepped.getUTCDate())}`;
}

/** The trailing 24 h ending at nowMs. */
export function archiveTrailingWindow(nowMs: number, spanMs = DAY_MS): ArchiveWindow {
  return { fromMs: nowMs - spanMs, toMs: nowMs };
}
