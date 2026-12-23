import { parseRetryAfterSeconds, SkySightSessionManager } from "./oauth.js";
import type {
  AccountStatus,
  AccountUnits,
  ForecastAvailability,
  ObservationStatusMap,
  PartnerTileSession,
  PointForecast,
  RasterLayer,
  RouteFeatureCollection,
  RouteRequest,
  SkySightProblem,
  SkySightProblemValidationError,
  SkySightTileModelId,
  StorageLike,
  VectorLayer,
} from "./types.js";

export const SKYSIGHT_API_ORIGIN = "https://skysight.io/api/v2";
/** Legal on-device forecast cache ceiling per SkySight API terms (24 hours). */
export const SKYSIGHT_MAX_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
/** Minimum interval between soaring route requests per SkySight account (60 seconds). */
export const SKYSIGHT_ROUTE_MIN_INTERVAL_MS = 60_000;
/** Daily point-forecast request quota per SkySight account across all apps (resets 00:00 UTC). */
export const SKYSIGHT_POINT_DAILY_LIMIT = 24;
/** Daily soaring-route request quota per SkySight account across all apps (resets 00:00 UTC). */
export const SKYSIGHT_ROUTE_DAILY_LIMIT = 600;

const POINT_TIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:(00|30):00Z$/;
const FORECAST_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DEFAULT_TILE_SESSION_LEEWAY_MS = 30_000;

export interface SkySightApiErrorInit {
  status: number;
  code: string;
  title: string;
  detail: string;
  type: string;
  requestId?: string;
  retryAfterSeconds?: number;
  errors?: SkySightProblemValidationError[];
}

export class SkySightApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly title: string;
  readonly detail: string;
  readonly type: string;
  readonly requestId?: string;
  readonly retryAfterSeconds?: number;
  readonly errors?: SkySightProblemValidationError[];

  constructor(init: SkySightApiErrorInit) {
    super(
      init.detail
        ? `SkySight API error ${init.status} (${init.code}): ${init.detail}`
        : `SkySight API error ${init.status} (${init.code})`,
    );
    this.name = "SkySightApiError";
    this.status = init.status;
    this.code = init.code;
    this.title = init.title;
    this.detail = init.detail;
    this.type = init.type;
    this.requestId = init.requestId;
    this.retryAfterSeconds = init.retryAfterSeconds;
    this.errors = init.errors;
  }
}

interface CachedPointEntry {
  forecast: PointForecast;
  cachedAtMs: number;
  expiresAtMs: number;
}

interface StoredPointUsage {
  dateUtc: string;
  count: number;
}

export interface PointDailyUsage {
  dateUtc: string;
  count: number;
  limit: number;
  remaining: number;
}

export interface SkySightPointCacheOptions {
  /** Optional browser Storage (e.g. localStorage); defaults to an in-memory Map. */
  storage?: StorageLike | null;
  /** Storage key prefix when backed by StorageLike (default "skysight:point"). */
  keyPrefix?: string;
  /** Default cache TTL in ms; always clamped to <= SKYSIGHT_MAX_CACHE_TTL_MS (24 h). */
  defaultTtlMs?: number;
  now?: () => number;
}

function clampCacheTtlMs(ttlMs: number): number {
  if (!Number.isFinite(ttlMs) || ttlMs <= 0) return 0;
  return Math.min(ttlMs, SKYSIGHT_MAX_CACHE_TTL_MS);
}

function utcDateKey(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

/** Build a normalized cache key for a point forecast lookup. */
export function buildPointCacheKey(lat: number, lon: number, time: string): string {
  return `${lat.toFixed(4)},${lon.toFixed(4)}@${time}`;
}

/**
 * Per-user on-device cache for `/point` forecasts with a hard 24-hour TTL ceiling
 * and local UTC-day request counter (24/day SkySight quota).
 */
export class SkySightPointCache {
  private readonly storage: StorageLike | null;
  private readonly keyPrefix: string;
  private readonly defaultTtlMs: number;
  private readonly now: () => number;
  private readonly memoryEntries = new Map<string, CachedPointEntry>();
  private memoryUsage: StoredPointUsage | null = null;

  constructor(options?: SkySightPointCacheOptions) {
    this.storage = options?.storage ?? null;
    this.keyPrefix = options?.keyPrefix ?? "skysight:point";
    this.defaultTtlMs = clampCacheTtlMs(options?.defaultTtlMs ?? SKYSIGHT_MAX_CACHE_TTL_MS);
    this.now = options?.now ?? (() => Date.now());
  }

  get(key: string, nowMs: number = this.now()): PointForecast | null {
    const entry = this.readEntry(key);
    if (!entry) return null;
    const maxAllowedExpiry = entry.cachedAtMs + SKYSIGHT_MAX_CACHE_TTL_MS;
    const effectiveExpiry = Math.min(entry.expiresAtMs, maxAllowedExpiry);
    if (nowMs >= effectiveExpiry) {
      this.deleteEntry(key);
      return null;
    }
    return entry.forecast;
  }

  set(
    key: string,
    forecast: PointForecast,
    ttlMs: number = this.defaultTtlMs,
    nowMs: number = this.now(),
  ): void {
    const clampedTtl = clampCacheTtlMs(ttlMs);
    if (clampedTtl <= 0) return;
    const entry: CachedPointEntry = {
      forecast,
      cachedAtMs: nowMs,
      expiresAtMs: nowMs + clampedTtl,
    };
    this.writeEntry(key, entry);
  }

  delete(key: string): void {
    this.deleteEntry(key);
  }

  clear(): void {
    this.memoryEntries.clear();
  }

  recordRequest(nowMs: number = this.now()): PointDailyUsage {
    const dateUtc = utcDateKey(nowMs);
    const current = this.readUsage();
    const count = current && current.dateUtc === dateUtc ? current.count + 1 : 1;
    const updated: StoredPointUsage = { dateUtc, count };
    this.writeUsage(updated);
    return {
      dateUtc,
      count,
      limit: SKYSIGHT_POINT_DAILY_LIMIT,
      remaining: Math.max(0, SKYSIGHT_POINT_DAILY_LIMIT - count),
    };
  }

  getDailyUsage(nowMs: number = this.now()): PointDailyUsage {
    const dateUtc = utcDateKey(nowMs);
    const current = this.readUsage();
    const count = current && current.dateUtc === dateUtc ? current.count : 0;
    return {
      dateUtc,
      count,
      limit: SKYSIGHT_POINT_DAILY_LIMIT,
      remaining: Math.max(0, SKYSIGHT_POINT_DAILY_LIMIT - count),
    };
  }

  private entryStorageKey(key: string): string {
    return `${this.keyPrefix}:entry:${key}`;
  }

  private usageStorageKey(): string {
    return `${this.keyPrefix}:usage`;
  }

  private readEntry(key: string): CachedPointEntry | null {
    if (!this.storage) {
      return this.memoryEntries.get(key) ?? null;
    }
    try {
      const raw = this.storage.getItem(this.entryStorageKey(key));
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<CachedPointEntry>;
      if (
        !parsed ||
        typeof parsed !== "object" ||
        !parsed.forecast ||
        typeof parsed.cachedAtMs !== "number" ||
        typeof parsed.expiresAtMs !== "number"
      ) {
        return null;
      }
      return parsed as CachedPointEntry;
    } catch {
      return null;
    }
  }

  private writeEntry(key: string, entry: CachedPointEntry): void {
    if (!this.storage) {
      this.memoryEntries.set(key, entry);
      return;
    }
    try {
      this.storage.setItem(this.entryStorageKey(key), JSON.stringify(entry));
    } catch {
      this.memoryEntries.set(key, entry);
    }
  }

  private deleteEntry(key: string): void {
    this.memoryEntries.delete(key);
    if (this.storage) {
      try {
        this.storage.removeItem(this.entryStorageKey(key));
      } catch {
        // Ignore storage errors.
      }
    }
  }

  private readUsage(): StoredPointUsage | null {
    if (!this.storage) {
      return this.memoryUsage;
    }
    try {
      const raw = this.storage.getItem(this.usageStorageKey());
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<StoredPointUsage>;
      if (
        !parsed ||
        typeof parsed.dateUtc !== "string" ||
        typeof parsed.count !== "number" ||
        !Number.isFinite(parsed.count)
      ) {
        return null;
      }
      return parsed as StoredPointUsage;
    } catch {
      return null;
    }
  }

  private writeUsage(usage: StoredPointUsage): void {
    this.memoryUsage = usage;
    if (this.storage) {
      try {
        this.storage.setItem(this.usageStorageKey(), JSON.stringify(usage));
      } catch {
        // Ignore storage errors.
      }
    }
  }
}

export interface SkySightTileSessionManagerOptions {
  createTileSession: () => Promise<PartnerTileSession>;
  /** Extra safety buffer before expiry when computing renewal time (default 30_000 ms). */
  leewayMs?: number;
  now?: () => number;
}

interface CachedTileSession {
  session: PartnerTileSession;
  obtainedAtMs: number;
  renewAtMs: number;
  expiresAtMs: number;
}

/**
 * Caches a signed `PartnerTileSession`, computes a clock-skew-safe renewal
 * instant from `refreshAfterSeconds` and `expiresAt - serverTime`, and
 * deduplicates concurrent renewals into a single request.
 */
export class SkySightTileSessionManager {
  private readonly createTileSessionFn: () => Promise<PartnerTileSession>;
  private readonly leewayMs: number;
  private readonly now: () => number;
  private cached: CachedTileSession | null = null;
  private inFlight: Promise<PartnerTileSession> | null = null;

  constructor(options: SkySightTileSessionManagerOptions) {
    this.createTileSessionFn = options.createTileSession;
    this.leewayMs = Math.max(0, options.leewayMs ?? DEFAULT_TILE_SESSION_LEEWAY_MS);
    this.now = options.now ?? (() => Date.now());
  }

  async getSession(options?: { forceRefresh?: boolean }): Promise<PartnerTileSession> {
    if (!options?.forceRefresh && this.cached && this.now() < this.cached.renewAtMs) {
      return this.cached.session;
    }
    if (this.inFlight) {
      return this.inFlight;
    }

    const run = this.createTileSessionFn().then((session) => {
      const obtainedAtMs = this.now();
      const lifetimeSeconds = Math.max(0, session.expiresAt - session.serverTime);
      const refreshSeconds = Math.max(0, Math.min(session.refreshAfterSeconds, lifetimeSeconds));
      const expiresAtMs = obtainedAtMs + lifetimeSeconds * 1000;
      const renewAtMs = Math.min(
        obtainedAtMs + refreshSeconds * 1000,
        Math.max(obtainedAtMs, expiresAtMs - this.leewayMs),
      );
      this.cached = { session, obtainedAtMs, renewAtMs, expiresAtMs };
      return session;
    });

    this.inFlight = run;
    try {
      return await run;
    } finally {
      if (this.inFlight === run) {
        this.inFlight = null;
      }
    }
  }

  peekSession(): PartnerTileSession | null {
    if (!this.cached || this.now() >= this.cached.expiresAtMs) {
      return null;
    }
    return this.cached.session;
  }

  getRenewAtMs(): number | null {
    return this.cached?.renewAtMs ?? null;
  }

  invalidate(): void {
    this.cached = null;
  }
}

export interface SkySightClientBaseOptions {
  apiOrigin?: string;
  fetch?: typeof globalThis.fetch;
  pointCache?: SkySightPointCache;
  now?: () => number;
}

export type SkySightClientOptions = SkySightClientBaseOptions &
  (
    | { session: SkySightSessionManager; getAccessToken?: never }
    | {
        getAccessToken: (options?: { forceRefresh?: boolean }) => Promise<string>;
        session?: never;
      }
  );

export interface GetLatestForecastOptions {
  lat: number;
  lon: number;
  date?: string;
}

export interface GetPointForecastOptions {
  lat: number;
  lon: number;
  /** Exact UTC time on the hour or half-hour: YYYY-MM-DDTHH:(00|30):00Z. */
  time: string;
  /** Read from and write to `pointCache` when configured (default true). */
  useCache?: boolean;
  /** Optional cache TTL in ms (always clamped to <= 24 hours). */
  cacheTtlMs?: number;
}

function validateCoordinates(lat: number, lon: number): void {
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
    throw new RangeError(`Latitude must be between -90 and 90 (received ${lat}).`);
  }
  if (!Number.isFinite(lon) || lon < -180 || lon > 180) {
    throw new RangeError(`Longitude must be between -180 and 180 (received ${lon}).`);
  }
}

function validatePointTime(time: string): void {
  if (!POINT_TIME_PATTERN.test(time)) {
    throw new RangeError(
      `Point forecast time must be UTC on the hour or half-hour (YYYY-MM-DDTHH:00:00Z or YYYY-MM-DDTHH:30:00Z), received "${time}".`,
    );
  }
  const parsed = new Date(time);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 19) + "Z" !== time) {
    throw new RangeError(`Point forecast time is not a valid calendar instant: "${time}".`);
  }
}

function validateRouteRequest(request: RouteRequest): void {
  if (!Array.isArray(request.points) || request.points.length < 2 || request.points.length > 10) {
    throw new RangeError(
      `Route requests require between 2 and 10 GeoJSON points (received ${Array.isArray(request.points) ? request.points.length : 0}).`,
    );
  }
  for (let i = 0; i < request.points.length; i += 1) {
    const point = request.points[i]!;
    if (
      point.type !== "Point" ||
      !Array.isArray(point.coordinates) ||
      point.coordinates.length !== 2
    ) {
      throw new RangeError(`Route point at index ${i} must be a GeoJSON Point with [lon, lat].`);
    }
    const [lon, lat] = point.coordinates;
    validateCoordinates(lat, lon);
  }
  if (request.performanceFactor !== undefined) {
    if (
      !Number.isInteger(request.performanceFactor) ||
      request.performanceFactor < 60 ||
      request.performanceFactor > 130
    ) {
      throw new RangeError(
        `performanceFactor must be an integer between 60 and 130 (received ${request.performanceFactor}).`,
      );
    }
  }
}

async function parseApiError(response: Response, nowMs: number): Promise<SkySightApiError> {
  const retryAfterSeconds = parseRetryAfterSeconds(response.headers.get("retry-after"), nowMs);
  const headerRequestId = response.headers.get("x-request-id") ?? undefined;
  let problem: Partial<SkySightProblem> | null = null;
  try {
    const parsed: unknown = await response.json();
    if (parsed && typeof parsed === "object") {
      problem = parsed as Partial<SkySightProblem>;
    }
  } catch {
    problem = null;
  }

  return new SkySightApiError({
    status: typeof problem?.status === "number" ? problem.status : response.status,
    code:
      typeof problem?.code === "string" && problem.code.length > 0
        ? problem.code
        : `http_${response.status}`,
    title:
      typeof problem?.title === "string" && problem.title.length > 0
        ? problem.title
        : response.statusText || "Request failed",
    detail:
      typeof problem?.detail === "string" && problem.detail.length > 0
        ? problem.detail
        : response.statusText || `Request failed with HTTP ${response.status}`,
    type:
      typeof problem?.type === "string" && problem.type.length > 0 ? problem.type : "about:blank",
    requestId:
      typeof problem?.requestId === "string" && problem.requestId.length > 0
        ? problem.requestId
        : headerRequestId,
    retryAfterSeconds,
    errors: Array.isArray(problem?.errors) ? problem.errors : undefined,
  });
}

function normalizeApiOrigin(origin?: string): string {
  const value = origin ?? SKYSIGHT_API_ORIGIN;
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  return value.slice(0, end);
}

/** Typed SkySight API v2 HTTP client with automatic Bearer auth and 401 single-retry refresh. */
export class SkySightClient {
  readonly apiOrigin: string;
  readonly pointCache?: SkySightPointCache;
  private readonly session?: SkySightSessionManager;
  private readonly getAccessTokenFn?: (options?: { forceRefresh?: boolean }) => Promise<string>;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly now: () => number;
  private lastRouteRequestMs: number | null = null;
  private routeRetryAfterUntilMs: number | null = null;

  constructor(options: SkySightClientOptions) {
    this.apiOrigin = normalizeApiOrigin(options.apiOrigin);
    this.fetchImpl = options.fetch ?? globalThis.fetch;
    this.pointCache = options.pointCache;
    this.now = options.now ?? (() => Date.now());
    if ("session" in options && options.session) {
      this.session = options.session;
    } else if ("getAccessToken" in options && options.getAccessToken) {
      this.getAccessTokenFn = options.getAccessToken;
    } else {
      throw new TypeError("SkySightClient requires either `session` or `getAccessToken`.");
    }
  }

  async getAccountStatus(): Promise<AccountStatus> {
    const body = await this.requestJson<{ data: AccountStatus }>("/account/status");
    return body.data;
  }

  async getAccountUnits(): Promise<AccountUnits> {
    const body = await this.requestJson<{ data: AccountUnits }>("/account/units");
    return body.data;
  }

  listLayers(options: { model: SkySightTileModelId; type?: "raster" }): Promise<RasterLayer[]>;
  listLayers(options: { model: SkySightTileModelId; type: "vector" }): Promise<VectorLayer[]>;
  async listLayers(options: {
    model: SkySightTileModelId;
    type?: "raster" | "vector";
  }): Promise<RasterLayer[] | VectorLayer[]> {
    const params = new URLSearchParams({ model: options.model });
    if (options.type) {
      params.set("type", options.type);
    }
    const body = await this.requestJson<{ data: RasterLayer[] | VectorLayer[] }>(
      `/layers?${params.toString()}`,
    );
    return body.data;
  }

  async getLatestForecast(options: GetLatestForecastOptions): Promise<ForecastAvailability> {
    validateCoordinates(options.lat, options.lon);
    const params = new URLSearchParams({
      lat: String(options.lat),
      lon: String(options.lon),
    });
    if (options.date !== undefined) {
      if (!FORECAST_DATE_PATTERN.test(options.date)) {
        throw new RangeError(`Forecast date must be YYYY-MM-DD (received "${options.date}").`);
      }
      params.set("date", options.date);
    }
    const body = await this.requestJson<{ data: ForecastAvailability }>(
      `/forecasts/latest?${params.toString()}`,
    );
    return body.data;
  }

  async createTileSession(): Promise<PartnerTileSession> {
    const body = await this.requestJson<{ data: PartnerTileSession }>("/tiles/session", {
      method: "POST",
    });
    return body.data;
  }

  createTileSessionManager(
    options?: Omit<SkySightTileSessionManagerOptions, "createTileSession">,
  ): SkySightTileSessionManager {
    return new SkySightTileSessionManager({
      createTileSession: () => this.createTileSession(),
      leewayMs: options?.leewayMs,
      now: options?.now ?? this.now,
    });
  }

  async getObservationStatus(tileSession?: PartnerTileSession): Promise<ObservationStatusMap> {
    const grant = tileSession ?? (await this.createTileSession());
    if (!grant.satelliteStatusUrl) {
      throw new Error("SkySight tile session does not include a satelliteStatusUrl.");
    }
    const response = await this.fetchImpl(grant.satelliteStatusUrl, {
      method: "GET",
      headers: { Accept: "application/json" },
    });
    if (!response.ok) {
      throw await parseApiError(response, this.now());
    }
    return (await response.json()) as ObservationStatusMap;
  }

  async getPointForecast(options: GetPointForecastOptions): Promise<PointForecast> {
    validateCoordinates(options.lat, options.lon);
    validatePointTime(options.time);

    const useCache = options.useCache ?? true;
    const cacheKey = buildPointCacheKey(options.lat, options.lon, options.time);
    if (useCache && this.pointCache) {
      const cached = this.pointCache.get(cacheKey, this.now());
      if (cached) return cached;
    }

    const params = new URLSearchParams({
      lat: String(options.lat),
      lon: String(options.lon),
      time: options.time,
    });

    try {
      const body = await this.requestJson<{ data: PointForecast }>(`/point?${params.toString()}`);
      const nowMs = this.now();
      this.pointCache?.recordRequest(nowMs);
      if (useCache) {
        this.pointCache?.set(cacheKey, body.data, options.cacheTtlMs, nowMs);
      }
      return body.data;
    } catch (error) {
      if (
        error instanceof SkySightApiError &&
        error.status !== 400 &&
        error.status !== 401 &&
        error.status !== 403 &&
        error.status !== 429
      ) {
        // Per SkySight spec, authorized valid queries count against the 24/day
        // quota even when returning 404 (no data) or 503 (upstream error).
        this.pointCache?.recordRequest(this.now());
      }
      throw error;
    }
  }

  async calculateRoute(request: RouteRequest): Promise<RouteFeatureCollection> {
    validateRouteRequest(request);

    try {
      const collection = await this.requestJson<RouteFeatureCollection>("/route", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/geo+json, application/json",
        },
        body: JSON.stringify(request),
      });
      this.lastRouteRequestMs = this.now();
      return collection;
    } catch (error) {
      if (error instanceof SkySightApiError) {
        const nowMs = this.now();
        if (error.status === 429 && error.retryAfterSeconds !== undefined) {
          const untilMs = nowMs + error.retryAfterSeconds * 1000;
          this.routeRetryAfterUntilMs =
            this.routeRetryAfterUntilMs === null
              ? untilMs
              : Math.max(this.routeRetryAfterUntilMs, untilMs);
        } else if (
          error.status !== 400 &&
          error.status !== 401 &&
          error.status !== 402 &&
          error.status !== 403 &&
          error.status !== 413 &&
          error.status !== 415 &&
          !(error.status === 422 && error.code === "validation_error")
        ) {
          // Per SkySight spec, requests that reach the routing service count
          // against the 1/min cooldown even if no route is found or upstream fails.
          this.lastRouteRequestMs = nowMs;
        }
      }
      throw error;
    }
  }

  /** Milliseconds remaining before the next `/route` request should be issued (0 when ready). */
  getRouteCooldownRemainingMs(): number {
    const nowMs = this.now();
    const intervalRemaining =
      this.lastRouteRequestMs === null
        ? 0
        : Math.max(0, this.lastRouteRequestMs + SKYSIGHT_ROUTE_MIN_INTERVAL_MS - nowMs);
    const retryAfterRemaining =
      this.routeRetryAfterUntilMs === null ? 0 : Math.max(0, this.routeRetryAfterUntilMs - nowMs);
    return Math.max(intervalRemaining, retryAfterRemaining);
  }

  private async resolveToken(forceRefresh: boolean): Promise<string> {
    if (this.session) {
      return this.session.getValidAccessToken({ forceRefresh });
    }
    return this.getAccessTokenFn!({ forceRefresh });
  }

  private async requestJson<T>(
    path: string,
    init?: { method?: string; headers?: Record<string, string>; body?: string },
  ): Promise<T> {
    const url = `${this.apiOrigin}${path}`;
    const send = async (token: string): Promise<Response> => {
      const headers: Record<string, string> = {
        Accept: "application/json",
        ...init?.headers,
        Authorization: `Bearer ${token}`,
      };
      return this.fetchImpl(url, {
        method: init?.method ?? "GET",
        headers,
        ...(init?.body !== undefined ? { body: init.body } : {}),
      });
    };

    const initialToken = await this.resolveToken(false);
    let response = await send(initialToken);

    if (response.status === 401) {
      const refreshedToken = await this.resolveToken(true);
      response = await send(refreshedToken);
    }

    if (!response.ok) {
      throw await parseApiError(response, this.now());
    }
    return (await response.json()) as T;
  }
}
