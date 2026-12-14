import type { StationCurrent, StationFeed, StationHistory, StationLiveFrame } from "../contract.js";
import type { StationClimatology } from "../contract-climatology.js";
import type { SpeedThresholds } from "../derive.js";
import { InvalidHistoryPeriodError } from "./adapter.js";
import {
  DEFAULT_HISTORY_HOURS,
  StationClimatologyUnsupportedError,
  StationHistoryUnsupportedError,
  StationLiveUnsupportedError,
  UnknownStationError,
  assembleStations,
  assertAssembledStationLiveSupported,
  loadAssembledStationClimatology,
  loadAssembledStationCurrent,
  loadAssembledStationFeed,
  loadAssembledStationHistory,
  openAssembledStationLive,
  resolveAssembledStations,
  type AssembledStation,
  type StationsInput,
} from "./feed.js";
import {
  resolveEnvironment,
  unavailableReasonForError,
  type ServerEnvironment,
} from "./environment.js";
import { encodeStationLiveSse, STATION_LIVE_SSE_HEADERS } from "./live.js";

export type StationFeedHandlerRoute = "feed" | "current" | "live" | "climatology" | "history";

/* The yearly fetches cache 6 hours, and the served document follows them. */
const CLIMATOLOGY_CACHE_SECONDS = 21_600;
/* A fully-past archive window changes only when its records are deleted; one
 * touching now still grows. */
const HISTORY_PAST_CACHE_SECONDS = 21_600;
const HISTORY_LIVE_CACHE_SECONDS = 60;
/* The point budget bounds one response's size — a craft parameter (TRIAL);
 * a wider span belongs at a coarser period. */
const HISTORY_MAX_POINTS = 4_000;

const ALLOWED_METHODS_WITH_CORS = "GET, HEAD, OPTIONS";
const ALLOWED_METHODS_NO_CORS = "GET, HEAD";

export type StationFeedHandlerOptions = {
  stations: StationsInput;
  primaryStationId?: string;
  maxHistoryHours?: number;
  basePath?: string;
  cors?: boolean | string;
  cacheControl?: string | ((route: StationFeedHandlerRoute, maxAgeSeconds: number) => string);
  /** Mounting the /climatology route is the host's judgment call: the
   * thresholds that bin every stack come from here, no default. Absent,
   * the route answers 404. */
  climatology?: {
    thresholds: SpeedThresholds;
    years?: number;
    sectorCount?: number;
    slotMinutes?: number;
  };
  environment?: ServerEnvironment;
};

export type StationFeedHandler = (request: Request) => Promise<Response>;

export function createStationFeedHandler(options: StationFeedHandlerOptions): StationFeedHandler {
  const environment = resolveEnvironment(options.environment);
  /* Static station arrays assemble once at construction so invalid or duplicate
   * configs are validated and logged once, never on every incoming request. */
  const staticAssembled: AssembledStation[] | null = Array.isArray(options.stations)
    ? assembleStations(options.stations, environment)
    : null;
  const maxHistoryHours = options.maxHistoryHours ?? DEFAULT_HISTORY_HOURS;
  const basePath = options.basePath?.endsWith("/")
    ? options.basePath.slice(0, -1)
    : options.basePath;
  const corsOrigin =
    options.cors === true ? "*" : typeof options.cors === "string" ? options.cors : null;
  const allowedMethods = corsOrigin ? ALLOWED_METHODS_WITH_CORS : ALLOWED_METHODS_NO_CORS;

  const stationsFor = (request: Request): Promise<AssembledStation[]> =>
    staticAssembled !== null
      ? Promise.resolve(staticAssembled)
      : resolveAssembledStations(options.stations, environment, request);

  const baseHeaders = (): Record<string, string> => {
    const headers: Record<string, string> = {};
    if (corsOrigin) {
      headers["Access-Control-Allow-Origin"] = corsOrigin;
      if (corsOrigin !== "*") headers["Vary"] = "Origin";
    }
    return headers;
  };

  const cacheControlFor = (route: StationFeedHandlerRoute, maxAgeSeconds: number): string =>
    typeof options.cacheControl === "function"
      ? options.cacheControl(route, maxAgeSeconds)
      : (options.cacheControl ?? `public, max-age=${Math.round(maxAgeSeconds)}`);

  const json = (body: unknown, status: number, extraHeaders: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), {
      status,
      headers: {
        ...baseHeaders(),
        "Content-Type": "application/json; charset=utf-8",
        ...extraHeaders,
      },
    });

  return async (request: Request): Promise<Response> => {
    if (request.method === "OPTIONS" && corsOrigin) {
      return new Response(null, {
        status: 204,
        headers: {
          ...baseHeaders(),
          "Access-Control-Allow-Methods": allowedMethods,
          "Access-Control-Allow-Headers": "Accept, Content-Type",
          "Access-Control-Max-Age": "86400",
        },
      });
    }
    const isHead = request.method === "HEAD";
    if (request.method !== "GET" && !isHead) {
      return json({ error: "method not allowed" }, 405, { Allow: allowedMethods });
    }
    const respond = (
      body: unknown,
      status: number,
      extraHeaders: Record<string, string> = {},
    ): Response => {
      const response = json(body, status, extraHeaders);
      return isHead
        ? new Response(null, { status: response.status, headers: response.headers })
        : response;
    };
    const notModified = (extraHeaders: Record<string, string>): Response =>
      new Response(null, { status: 304, headers: { ...baseHeaders(), ...extraHeaders } });

    const url = new URL(request.url);
    const pathname = url.pathname.endsWith("/") ? url.pathname.slice(0, -1) : url.pathname;
    const route: StationFeedHandlerRoute | null =
      basePath != null
        ? pathname === `${basePath}/feed`
          ? "feed"
          : pathname === `${basePath}/current`
            ? "current"
            : pathname === `${basePath}/live`
              ? "live"
              : pathname === `${basePath}/climatology`
                ? "climatology"
                : pathname === `${basePath}/history`
                  ? "history"
                  : null
        : pathname.endsWith("/feed")
          ? "feed"
          : pathname.endsWith("/current")
            ? "current"
            : pathname.endsWith("/live")
              ? "live"
              : pathname.endsWith("/climatology")
                ? "climatology"
                : pathname.endsWith("/history")
                  ? "history"
                  : null;
    if (!route) return respond({ error: "not found" }, 404);

    if (route === "history") {
      const stationId = url.searchParams.get("station");
      if (!stationId) return respond({ error: "missing station parameter" }, 400);
      const fromMs = Date.parse(url.searchParams.get("from") ?? "");
      const toMs = Date.parse(url.searchParams.get("to") ?? "");
      const periodMinutes = Number(url.searchParams.get("period"));
      if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || fromMs >= toMs) {
        return respond({ error: "invalid window: from and to must be ISO times, from < to" }, 400);
      }
      if (!Number.isFinite(periodMinutes) || periodMinutes <= 0) {
        return respond({ error: "invalid period: expected positive minutes" }, 400);
      }
      if ((toMs - fromMs) / (periodMinutes * 60_000) > HISTORY_MAX_POINTS) {
        return respond(
          { error: `window too fine: over ${HISTORY_MAX_POINTS} points — widen the period` },
          400,
        );
      }
      let document: StationHistory;
      try {
        const assembled = await stationsFor(request);
        document = await loadAssembledStationHistory(
          assembled,
          { stationId, fromMs, toMs, periodMinutes },
          environment,
        );
      } catch (error) {
        if (error instanceof UnknownStationError) {
          return respond({ error: "unknown station" }, 404);
        }
        if (error instanceof StationHistoryUnsupportedError) {
          return respond({ error: "station has no browsable archive" }, 404);
        }
        if (error instanceof InvalidHistoryPeriodError) {
          return respond({ error: error.message }, 400);
        }
        return respond(
          { error: "history unavailable", reason: unavailableReasonForError(error) },
          502,
        );
      }
      const past = toMs <= environment.now().getTime();
      const headers = {
        "Cache-Control": cacheControlFor(
          "history",
          past ? HISTORY_PAST_CACHE_SECONDS : HISTORY_LIVE_CACHE_SECONDS,
        ),
        ETag: weakEtag({
          schemaVersion: document.schemaVersion,
          stationId: document.stationId,
          history: document.history,
        }),
      };
      if (etagMatches(request.headers.get("If-None-Match"), headers.ETag)) {
        return notModified(headers);
      }
      return respond(document, 200, headers);
    }

    if (route === "climatology") {
      /* Absence is the host's configuration, permanent for this mount. */
      if (options.climatology == null) {
        return respond({ error: "climatology not configured" }, 404);
      }
      const stationId = url.searchParams.get("station");
      if (!stationId) return respond({ error: "missing station parameter" }, 400);
      let document: StationClimatology;
      try {
        const assembled = await stationsFor(request);
        document = await loadAssembledStationClimatology(
          assembled,
          {
            stationId,
            thresholds: options.climatology.thresholds,
            years: options.climatology.years,
            sectorCount: options.climatology.sectorCount,
            slotMinutes: options.climatology.slotMinutes,
          },
          environment,
        );
      } catch (error) {
        if (error instanceof UnknownStationError) {
          return respond({ error: "unknown station" }, 404);
        }
        if (error instanceof StationClimatologyUnsupportedError) {
          return respond({ error: "station has no climatology archive" }, 404);
        }
        return respond(
          { error: "climatology unavailable", reason: unavailableReasonForError(error) },
          502,
        );
      }
      const headers = {
        "Cache-Control": cacheControlFor("climatology", CLIMATOLOGY_CACHE_SECONDS),
        ETag: weakEtag({
          schemaVersion: document.schemaVersion,
          stationId: document.stationId,
          thresholdsMps: document.thresholdsMps,
          years: document.years,
          cells: document.cells,
        }),
      };
      if (etagMatches(request.headers.get("If-None-Match"), headers.ETag)) {
        return notModified(headers);
      }
      return respond(document, 200, headers);
    }

    /* Live carries no history, so ?hours= does not apply and is ignored. */
    if (route === "live") {
      const stationId = url.searchParams.get("station");
      if (!stationId) return respond({ error: "missing station parameter" }, 400);
      const liveHeaders = { ...baseHeaders(), ...STATION_LIVE_SSE_HEADERS };
      const assembled = await stationsFor(request);
      /* HEAD validates station existence and live capability without opening an upstream. */
      if (isHead) {
        try {
          assertAssembledStationLiveSupported(assembled, stationId);
          return new Response(null, { status: 200, headers: liveHeaders });
        } catch (error) {
          if (error instanceof UnknownStationError) {
            return respond({ error: "unknown station" }, 404);
          }
          if (error instanceof StationLiveUnsupportedError) {
            return respond({ error: "station has no live stream" }, 404);
          }
          throw error;
        }
      }
      let frames: ReadableStream<StationLiveFrame>;
      try {
        frames = await openAssembledStationLive(assembled, stationId, environment, request.signal);
      } catch (error) {
        if (error instanceof UnknownStationError) {
          return respond({ error: "unknown station" }, 404);
        }
        if (error instanceof StationLiveUnsupportedError) {
          /* Absence is config, not weather — permanent, so 404 over 503. */
          return respond({ error: "station has no live stream" }, 404);
        }
        return respond(
          { error: "live stream unavailable", reason: unavailableReasonForError(error) },
          502,
        );
      }
      return new Response(encodeStationLiveSse(frames), { status: 200, headers: liveHeaders });
    }

    const hours = parseHoursParam(url, maxHistoryHours);
    if (hours == null) {
      return respond({ error: `invalid hours: expected a number in (0, ${maxHistoryHours}]` }, 400);
    }
    const assembled = await stationsFor(request);

    if (route === "feed") {
      const feed: StationFeed = await loadAssembledStationFeed(
        assembled,
        {
          primaryStationId: options.primaryStationId,
          historyHours: hours,
          maxHistoryHours,
        },
        environment,
      );
      const maxAge =
        feed.stations.length === 0
          ? 60
          : feed.stations.reduce(
              (least, station) => Math.min(least, station.recommendedPollSeconds),
              Infinity,
            );
      const headers = {
        "Cache-Control": cacheControlFor("feed", maxAge),
        ETag: weakEtag({
          schemaVersion: feed.schemaVersion,
          primaryStationId: feed.primaryStationId,
          stations: feed.stations,
        }),
      };
      if (etagMatches(request.headers.get("If-None-Match"), headers.ETag)) {
        return notModified(headers);
      }
      return respond(feed, 200, headers);
    }

    const stationId = url.searchParams.get("station");
    if (!stationId) return respond({ error: "missing station parameter" }, 400);
    let current: StationCurrent;
    try {
      current = await loadAssembledStationCurrent(
        assembled,
        {
          stationId,
          historyHours: hours,
          maxHistoryHours,
        },
        environment,
      );
    } catch (error) {
      if (error instanceof UnknownStationError) {
        return respond({ error: "unknown station" }, 404);
      }
      throw error;
    }
    const headers = {
      "Cache-Control": cacheControlFor("current", current.station.recommendedPollSeconds),
      ETag: weakEtag({ schemaVersion: current.schemaVersion, station: current.station }),
    };
    if (etagMatches(request.headers.get("If-None-Match"), headers.ETag)) {
      return notModified(headers);
    }
    return respond(current, 200, headers);
  };
}

const HOURS_STEP = 0.25;

function parseHoursParam(url: URL, ceiling: number): number | null {
  const raw = url.searchParams.get("hours");
  if (raw == null) return ceiling;
  const value = Number(raw.trim() === "" ? Number.NaN : raw);
  if (!Number.isFinite(value) || value <= 0 || value > ceiling) return null;
  const quantized = Math.round(value / HOURS_STEP) * HOURS_STEP;
  return Math.min(ceiling, Math.max(HOURS_STEP, quantized));
}

function weakEtag(value: unknown): string {
  const text = JSON.stringify(value);
  let h1 = 0x811c9dc5;
  let h2 = 0x01234567;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ code, 0x01000193) >>> 0;
  }
  const hex = (value32: number) => value32.toString(16).padStart(8, "0");
  return `W/"${hex(h1)}${hex(h2)}"`;
}

function etagMatches(ifNoneMatch: string | null, etag: string): boolean {
  if (!ifNoneMatch) return false;
  if (ifNoneMatch.trim() === "*") return true;
  const bare = (tag: string) => (tag.startsWith("W/") ? tag.slice(2) : tag);
  return ifNoneMatch.split(",").some((candidate) => bare(candidate.trim()) === bare(etag));
}
