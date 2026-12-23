import type {
  DeviceAuthorizationResponse,
  OAuthErrorResponse,
  OAuthTokenResponse,
  SkySightScope,
  SkySightTokenSet,
  StorageLike,
} from "./types.js";

export const SKYSIGHT_OAUTH_ORIGIN = "https://skysight.io";
export const SKYSIGHT_DEVICE_GRANT_TYPE = "urn:ietf:params:oauth:grant-type:device_code";
export const SKYSIGHT_ALL_SCOPES = [
  "forecast:tiles",
  "forecast:route",
  "forecast:point:read",
  "account:status",
  "account:units:read",
] as const;

const KNOWN_SCOPES = new Set<string>(SKYSIGHT_ALL_SCOPES);
const BASE64URL_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const DEFAULT_PENDING_PKCE_TTL_MS = 15 * 60 * 1000;
const DEFAULT_REFRESH_LEEWAY_MS = 60_000;
const DEFAULT_REVOKE_MAX_RETRIES = 3;
const DEFAULT_RETRY_AFTER_SECONDS = 5;

export interface SkySightOAuthErrorInit {
  error: string;
  errorDescription?: string;
  status: number;
  retryAfterSeconds?: number;
  message?: string;
}

export class SkySightOAuthError extends Error {
  readonly error: string;
  readonly errorDescription?: string;
  readonly status: number;
  readonly retryAfterSeconds?: number;

  constructor(init: SkySightOAuthErrorInit) {
    super(
      init.message ??
        (init.errorDescription
          ? `SkySight OAuth error (${init.error}): ${init.errorDescription}`
          : `SkySight OAuth error: ${init.error}`),
    );
    this.name = "SkySightOAuthError";
    this.error = init.error;
    this.errorDescription = init.errorDescription;
    this.status = init.status;
    this.retryAfterSeconds = init.retryAfterSeconds;
  }
}

export interface PkceChallenge {
  verifier: string;
  challenge: string;
  method: "S256";
}

export interface BuildAuthorizeUrlOptions {
  clientId: string;
  redirectUri: string;
  scopes: readonly SkySightScope[] | string;
  state: string;
  codeChallenge: string;
  origin?: string;
}

export type AuthorizeCallbackResult =
  | { ok: true; code: string; state: string }
  | { ok: false; error: string; errorDescription?: string; state?: string };

export interface ExchangeAuthorizationCodeOptions {
  clientId: string;
  code: string;
  redirectUri: string;
  codeVerifier: string;
  clientSecret?: string;
  origin?: string;
  fetch?: typeof globalThis.fetch;
  now?: () => number;
}

export interface StartDeviceAuthorizationOptions {
  clientId: string;
  scopes: readonly SkySightScope[] | string;
  clientSecret?: string;
  origin?: string;
  fetch?: typeof globalThis.fetch;
}

export interface PollDeviceTokenOptions {
  clientId: string;
  deviceCode: string;
  intervalSeconds: number;
  expiresInSeconds: number;
  clientSecret?: string;
  signal?: AbortSignal;
  onPending?: (info: { attempt: number; intervalSeconds: number }) => void;
  onSlowDown?: (info: { attempt: number; intervalSeconds: number }) => void;
  origin?: string;
  fetch?: typeof globalThis.fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export interface RefreshAccessTokenOptions {
  clientId: string;
  refreshToken: string;
  scopes?: readonly SkySightScope[] | string;
  clientSecret?: string;
  origin?: string;
  fetch?: typeof globalThis.fetch;
  now?: () => number;
}

export interface RevokeTokenOptions {
  clientId: string;
  token: string;
  tokenTypeHint?: "refresh_token" | "access_token";
  clientSecret?: string;
  origin?: string;
  fetch?: typeof globalThis.fetch;
  sleep?: (ms: number) => Promise<void>;
  maxRetries?: number;
}

export type TokenStoreListener = (tokens: SkySightTokenSet | null) => void;

export interface SkySightTokenStore {
  read(): SkySightTokenSet | null;
  write(tokens: SkySightTokenSet | null): void;
  subscribe?(listener: TokenStoreListener): () => void;
}

export interface WebStorageTokenStoreOptions {
  clientId: string;
  storage?: StorageLike | null;
  key?: string;
}

export interface PendingPkceAuth {
  state: string;
  verifier: string;
  redirectUri: string;
  returnTo?: string;
  createdAtMs: number;
}

export interface ConsumePendingPkceOptions {
  maxAgeMs?: number;
  nowMs?: number;
}

export type SessionLockRunner = <T>(name: string, fn: () => Promise<T>) => Promise<T>;

export interface SkySightSessionManagerOptions {
  clientId: string;
  store: SkySightTokenStore;
  clientSecret?: string;
  origin?: string;
  refreshLeewayMs?: number;
  withLock?: SessionLockRunner;
  fetch?: typeof globalThis.fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

interface GlobalBrowserSurface {
  localStorage?: StorageLike;
  addEventListener?: (type: string, listener: (event: StorageEventLike) => void) => void;
  removeEventListener?: (type: string, listener: (event: StorageEventLike) => void) => void;
  navigator?: {
    locks?: {
      request<T>(name: string, callback: () => Promise<T> | T): Promise<T>;
    };
  };
}

interface StorageEventLike {
  key?: string | null;
  storageArea?: unknown;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let out = "";
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const b0 = bytes[i]!;
    const b1 = bytes[i + 1]!;
    const b2 = bytes[i + 2]!;
    out +=
      BASE64URL_ALPHABET[b0 >> 2]! +
      BASE64URL_ALPHABET[((b0 & 0x03) << 4) | (b1 >> 4)]! +
      BASE64URL_ALPHABET[((b1 & 0x0f) << 2) | (b2 >> 6)]! +
      BASE64URL_ALPHABET[b2 & 0x3f]!;
  }
  const remaining = bytes.length - i;
  if (remaining === 1) {
    const b0 = bytes[i]!;
    out += BASE64URL_ALPHABET[b0 >> 2]! + BASE64URL_ALPHABET[(b0 & 0x03) << 4]!;
  } else if (remaining === 2) {
    const b0 = bytes[i]!;
    const b1 = bytes[i + 1]!;
    out +=
      BASE64URL_ALPHABET[b0 >> 2]! +
      BASE64URL_ALPHABET[((b0 & 0x03) << 4) | (b1 >> 4)]! +
      BASE64URL_ALPHABET[(b1 & 0x0f) << 2]!;
  }
  return out;
}

function randomBase64Url(byteLength: number): string {
  const bytes = new Uint8Array(byteLength);
  globalThis.crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

function normalizeOrigin(origin?: string): string {
  const value = origin ?? SKYSIGHT_OAUTH_ORIGIN;
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  return value.slice(0, end);
}

function formatScopes(scopes: readonly SkySightScope[] | string): string {
  const parts = (typeof scopes === "string" ? scopes.split(/\s+/) : scopes)
    .map((value) => value.trim())
    .filter(Boolean);
  const unique = [...new Set(parts)];
  if (unique.length === 0) {
    throw new RangeError("At least one OAuth scope must be provided.");
  }
  return unique.join(" ");
}

function parseScopes(scopeString: string): SkySightScope[] {
  return scopeString
    .split(/\s+/)
    .map((value) => value.trim())
    .filter((value): value is SkySightScope => KNOWN_SCOPES.has(value));
}

export function parseRetryAfterSeconds(
  headerValue: string | null | undefined,
  nowMs: number = Date.now(),
): number | undefined {
  if (!headerValue) return undefined;
  const trimmed = headerValue.trim();
  if (/^\d+$/.test(trimmed)) {
    return Number(trimmed);
  }
  const timestampMs = Date.parse(trimmed);
  if (Number.isFinite(timestampMs)) {
    return Math.max(0, Math.ceil((timestampMs - nowMs) / 1000));
  }
  return undefined;
}

function createAbortError(signal?: AbortSignal): Error {
  const reason: unknown = signal?.reason;
  if (reason instanceof Error) return reason;
  const error = new Error(typeof reason === "string" && reason ? reason : "Operation aborted.");
  error.name = "AbortError";
  return error;
}

async function sleepWithAbort(
  ms: number,
  signal: AbortSignal | undefined,
  customSleep?: (ms: number) => Promise<void>,
): Promise<void> {
  if (signal?.aborted) {
    throw createAbortError(signal);
  }
  if (customSleep) {
    if (!signal) {
      await customSleep(ms);
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => reject(createAbortError(signal));
      signal.addEventListener("abort", onAbort, { once: true });
      customSleep(ms).then(
        () => {
          signal.removeEventListener("abort", onAbort);
          resolve();
        },
        (err: unknown) => {
          signal.removeEventListener("abort", onAbort);
          reject(err);
        },
      );
    });
    return;
  }

  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError(signal));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function parseOAuthError(response: Response, nowMs: number): Promise<SkySightOAuthError> {
  const retryAfterSeconds = parseRetryAfterSeconds(response.headers.get("retry-after"), nowMs);
  let body: Partial<OAuthErrorResponse> | null = null;
  try {
    const parsed: unknown = await response.json();
    if (parsed && typeof parsed === "object") {
      body = parsed as Partial<OAuthErrorResponse>;
    }
  } catch {
    body = null;
  }
  const error =
    typeof body?.error === "string" && body.error.length > 0
      ? body.error
      : `http_${response.status}`;
  const errorDescription =
    typeof body?.error_description === "string" && body.error_description.length > 0
      ? body.error_description
      : response.statusText || undefined;
  return new SkySightOAuthError({
    error,
    errorDescription,
    status: response.status,
    retryAfterSeconds,
  });
}

function tokenResponseToSet(raw: unknown, nowMs: number): SkySightTokenSet {
  if (!raw || typeof raw !== "object") {
    throw new SkySightOAuthError({
      error: "invalid_response",
      errorDescription: "OAuth token endpoint returned a non-object JSON payload.",
      status: 200,
    });
  }
  const body = raw as Partial<OAuthTokenResponse>;
  if (
    typeof body.access_token !== "string" ||
    body.access_token.length === 0 ||
    typeof body.expires_in !== "number" ||
    !Number.isFinite(body.expires_in) ||
    typeof body.scope !== "string"
  ) {
    throw new SkySightOAuthError({
      error: "invalid_response",
      errorDescription:
        "OAuth token response is missing required access_token, expires_in, or scope fields.",
      status: 200,
    });
  }
  return {
    accessToken: body.access_token,
    tokenType: "Bearer",
    expiresAtMs: nowMs + body.expires_in * 1000,
    scope: body.scope,
    scopes: parseScopes(body.scope),
    refreshToken:
      typeof body.refresh_token === "string" && body.refresh_token.length > 0
        ? body.refresh_token
        : undefined,
    obtainedAtMs: nowMs,
  };
}

/** Derive the S256 PKCE code challenge for a given verifier. */
export async function derivePkceChallenge(verifier: string): Promise<string> {
  const encoded = new TextEncoder().encode(verifier);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", encoded);
  return bytesToBase64Url(new Uint8Array(digest));
}

/** Generate a fresh RFC 7636 PKCE S256 verifier (43 chars) and SHA-256 challenge (43 chars). */
export async function createPkceChallenge(): Promise<PkceChallenge> {
  const verifier = randomBase64Url(32);
  const challenge = await derivePkceChallenge(verifier);
  return { verifier, challenge, method: "S256" };
}

/** Generate a 256-bit cryptographically random base64url OAuth state token (43 chars). */
export function createOAuthState(): string {
  return randomBase64Url(32);
}

/** Build the SkySight OAuth 2.0 authorization URL with PKCE S256. */
export function buildAuthorizeUrl(options: BuildAuthorizeUrlOptions): string {
  if (!options.clientId.trim()) throw new RangeError("clientId must be non-empty.");
  if (!options.redirectUri.trim()) throw new RangeError("redirectUri must be non-empty.");
  if (!options.state.trim()) throw new RangeError("state must be non-empty.");
  if (!options.codeChallenge.trim()) throw new RangeError("codeChallenge must be non-empty.");

  const url = new URL(`${normalizeOrigin(options.origin)}/oauth/authorize`);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: options.clientId,
    redirect_uri: options.redirectUri,
    scope: formatScopes(options.scopes),
    state: options.state,
    code_challenge: options.codeChallenge,
    code_challenge_method: "S256",
  }).toString();
  return url.toString();
}

/** Parse and validate an OAuth authorization callback URL or query string against expectedState. */
export function parseAuthorizeCallback(
  searchOrUrl: string | URL,
  expectedState: string,
): AuthorizeCallbackResult {
  let params: URLSearchParams;
  if (searchOrUrl instanceof URL) {
    params = searchOrUrl.searchParams;
  } else if (/^https?:\/\//i.test(searchOrUrl)) {
    params = new URL(searchOrUrl).searchParams;
  } else {
    const query = searchOrUrl.startsWith("?") ? searchOrUrl.slice(1) : searchOrUrl;
    params = new URLSearchParams(query);
  }

  const state = params.get("state");
  const error = params.get("error");
  const errorDescription = params.get("error_description") ?? undefined;
  const code = params.get("code");

  if (!expectedState || state !== expectedState) {
    return {
      ok: false,
      error: "state_mismatch",
      errorDescription: "OAuth callback state did not match the expected authorization attempt.",
      state: state ?? undefined,
    };
  }

  if (error) {
    return {
      ok: false,
      error,
      errorDescription,
      state,
    };
  }

  if (!code) {
    return {
      ok: false,
      error: "missing_code",
      errorDescription: "OAuth callback did not include an authorization code.",
      state,
    };
  }

  return { ok: true, code, state };
}

/** Exchange an authorization code + PKCE verifier for SkySight OAuth tokens. */
export async function exchangeAuthorizationCode(
  options: ExchangeAuthorizationCodeOptions,
): Promise<SkySightTokenSet> {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const now = options.now ?? (() => Date.now());
  const params = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: options.clientId,
    code: options.code,
    redirect_uri: options.redirectUri,
    code_verifier: options.codeVerifier,
  });
  if (options.clientSecret) {
    params.set("client_secret", options.clientSecret);
  }

  const response = await fetchImpl(`${normalizeOrigin(options.origin)}/oauth/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: params.toString(),
  });

  if (!response.ok) {
    throw await parseOAuthError(response, now());
  }
  return tokenResponseToSet(await response.json(), now());
}

/** Start an RFC 8628 device authorization flow at POST /oauth/device. */
export async function startDeviceAuthorization(
  options: StartDeviceAuthorizationOptions,
): Promise<DeviceAuthorizationResponse> {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const params = new URLSearchParams({
    client_id: options.clientId,
    scope: formatScopes(options.scopes),
  });
  if (options.clientSecret) {
    params.set("client_secret", options.clientSecret);
  }

  const response = await fetchImpl(`${normalizeOrigin(options.origin)}/oauth/device`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: params.toString(),
  });

  if (!response.ok) {
    throw await parseOAuthError(response, Date.now());
  }
  return (await response.json()) as DeviceAuthorizationResponse;
}

/**
 * Poll POST /oauth/token for RFC 8628 device authorization completion.
 *
 * Waits `intervalSeconds` before each poll, continues on `authorization_pending`,
 * adds 5 seconds permanently on `slow_down`, doubles the interval after network
 * errors/timeouts, honors `AbortSignal`, and stops immediately on `access_denied`,
 * `expired_token`, or expiry deadline.
 */
export async function pollDeviceToken(options: PollDeviceTokenOptions): Promise<SkySightTokenSet> {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const now = options.now ?? (() => Date.now());
  const deadlineMs = now() + options.expiresInSeconds * 1000;
  let intervalSeconds = Math.max(1, options.intervalSeconds);
  let attempt = 0;

  const params = new URLSearchParams({
    grant_type: SKYSIGHT_DEVICE_GRANT_TYPE,
    client_id: options.clientId,
    device_code: options.deviceCode,
  });
  if (options.clientSecret) {
    params.set("client_secret", options.clientSecret);
  }
  const tokenUrl = `${normalizeOrigin(options.origin)}/oauth/token`;
  const body = params.toString();

  while (now() + intervalSeconds * 1000 < deadlineMs) {
    await sleepWithAbort(intervalSeconds * 1000, options.signal, options.sleep);
    if (options.signal?.aborted) {
      throw createAbortError(options.signal);
    }
    if (now() >= deadlineMs) {
      break;
    }

    attempt += 1;
    let response: Response;
    try {
      response = await fetchImpl(tokenUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body,
        signal: options.signal,
      });
    } catch {
      if (options.signal?.aborted) {
        throw createAbortError(options.signal);
      }
      intervalSeconds *= 2;
      continue;
    }

    if (response.ok) {
      return tokenResponseToSet(await response.json(), now());
    }

    const oauthError = await parseOAuthError(response, now());
    if (oauthError.error === "authorization_pending") {
      options.onPending?.({ attempt, intervalSeconds });
      continue;
    }
    if (oauthError.error === "slow_down") {
      intervalSeconds += 5;
      options.onSlowDown?.({ attempt, intervalSeconds });
      continue;
    }
    throw oauthError;
  }

  throw new SkySightOAuthError({
    error: "expired_token",
    errorDescription: "Device authorization code expired before approval completed.",
    status: 400,
  });
}

/** Refresh an access token using a single-use SkySight refresh token. */
export async function refreshAccessToken(
  options: RefreshAccessTokenOptions,
): Promise<SkySightTokenSet> {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const now = options.now ?? (() => Date.now());
  const params = new URLSearchParams({
    grant_type: "refresh_token",
    client_id: options.clientId,
    refresh_token: options.refreshToken,
  });
  if (options.clientSecret) {
    params.set("client_secret", options.clientSecret);
  }
  if (options.scopes !== undefined) {
    params.set("scope", formatScopes(options.scopes));
  }

  const response = await fetchImpl(`${normalizeOrigin(options.origin)}/oauth/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: params.toString(),
  });

  if (!response.ok) {
    throw await parseOAuthError(response, now());
  }
  return tokenResponseToSet(await response.json(), now());
}

/**
 * Revoke a refresh or access token at POST /oauth/revoke.
 *
 * Retries up to `maxRetries` times (default 3) on HTTP 503 respecting Retry-After.
 * HTTP 200 (empty body) resolves normally even if the token was already invalid.
 */
export async function revokeToken(options: RevokeTokenOptions): Promise<void> {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const maxRetries = Math.max(0, options.maxRetries ?? DEFAULT_REVOKE_MAX_RETRIES);
  const params = new URLSearchParams({
    client_id: options.clientId,
    token: options.token,
  });
  if (options.clientSecret) {
    params.set("client_secret", options.clientSecret);
  }
  if (options.tokenTypeHint) {
    params.set("token_type_hint", options.tokenTypeHint);
  }

  const revokeUrl = `${normalizeOrigin(options.origin)}/oauth/revoke`;
  const body = params.toString();

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const response = await fetchImpl(revokeUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body,
    });

    if (response.ok) {
      return;
    }

    const oauthError = await parseOAuthError(response, Date.now());
    if (response.status === 503 && attempt < maxRetries) {
      const waitSeconds = oauthError.retryAfterSeconds ?? DEFAULT_RETRY_AFTER_SECONDS;
      await sleepWithAbort(waitSeconds * 1000, undefined, options.sleep);
      continue;
    }
    throw oauthError;
  }
}

function isValidStoredTokenSet(value: unknown): value is SkySightTokenSet {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.accessToken === "string" &&
    record.accessToken.length > 0 &&
    record.tokenType === "Bearer" &&
    typeof record.expiresAtMs === "number" &&
    Number.isFinite(record.expiresAtMs) &&
    typeof record.scope === "string" &&
    Array.isArray(record.scopes) &&
    typeof record.obtainedAtMs === "number" &&
    Number.isFinite(record.obtainedAtMs) &&
    (record.refreshToken === undefined || typeof record.refreshToken === "string")
  );
}

/** In-memory token store suitable for tests, servers, and short-lived runtimes. */
export class MemoryTokenStore implements SkySightTokenStore {
  private tokens: SkySightTokenSet | null;
  private readonly listeners = new Set<TokenStoreListener>();

  constructor(initialTokens: SkySightTokenSet | null = null) {
    this.tokens = initialTokens;
  }

  read(): SkySightTokenSet | null {
    return this.tokens ? { ...this.tokens, scopes: [...this.tokens.scopes] } : null;
  }

  write(tokens: SkySightTokenSet | null): void {
    this.tokens = tokens ? { ...tokens, scopes: [...tokens.scopes] } : null;
    const snapshot = this.read();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  subscribe(listener: TokenStoreListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}

/**
 * Browser Web Storage token store with namespaced keys (`skysight:oauth:<clientId>`)
 * and cross-tab `storage` event synchronization. Gracefully no-ops when storage is
 * unavailable.
 */
export class WebStorageTokenStore implements SkySightTokenStore {
  readonly key: string;
  private readonly storage: StorageLike | null;
  private readonly listeners = new Set<TokenStoreListener>();

  constructor(clientIdOrOptions: string | WebStorageTokenStoreOptions) {
    const opts =
      typeof clientIdOrOptions === "string" ? { clientId: clientIdOrOptions } : clientIdOrOptions;
    this.key = opts.key ?? `skysight:oauth:${opts.clientId}`;
    if (opts.storage !== undefined) {
      this.storage = opts.storage;
    } else {
      try {
        this.storage = (globalThis as unknown as GlobalBrowserSurface).localStorage ?? null;
      } catch {
        this.storage = null;
      }
    }
  }

  read(): SkySightTokenSet | null {
    if (!this.storage) return null;
    try {
      const raw = this.storage.getItem(this.key);
      if (!raw) return null;
      const parsed: unknown = JSON.parse(raw);
      return isValidStoredTokenSet(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  write(tokens: SkySightTokenSet | null): void {
    if (this.storage) {
      try {
        if (tokens === null) {
          this.storage.removeItem(this.key);
        } else {
          this.storage.setItem(this.key, JSON.stringify(tokens));
        }
      } catch {
        // Ignore storage quota or private-mode security errors.
      }
    }
    const snapshot = tokens ? { ...tokens, scopes: [...tokens.scopes] } : null;
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  subscribe(listener: TokenStoreListener): () => void {
    this.listeners.add(listener);
    const surface = globalThis as unknown as GlobalBrowserSurface;
    let onStorage: ((event: StorageEventLike) => void) | null = null;
    if (typeof surface.addEventListener === "function") {
      onStorage = (event: StorageEventLike) => {
        if (event.key !== null && event.key !== this.key) return;
        if (event.storageArea && this.storage && event.storageArea !== this.storage) return;
        listener(this.read());
      };
      surface.addEventListener("storage", onStorage);
    }
    return () => {
      this.listeners.delete(listener);
      if (onStorage && typeof surface.removeEventListener === "function") {
        surface.removeEventListener("storage", onStorage);
      }
    };
  }
}

/** Save pending PKCE authorization state before redirecting the browser to SkySight. */
export function savePendingPkce(
  storage: StorageLike | null | undefined,
  key: string,
  pending: Omit<PendingPkceAuth, "createdAtMs"> & { createdAtMs?: number },
  nowMs: number = Date.now(),
): PendingPkceAuth {
  const record: PendingPkceAuth = {
    state: pending.state,
    verifier: pending.verifier,
    redirectUri: pending.redirectUri,
    ...(pending.returnTo !== undefined ? { returnTo: pending.returnTo } : {}),
    createdAtMs: pending.createdAtMs ?? nowMs,
  };
  if (storage) {
    try {
      storage.setItem(key, JSON.stringify(record));
    } catch {
      // Ignore storage errors so callers can still fall back cleanly.
    }
  }
  return record;
}

/**
 * Consume and delete a pending PKCE attempt from storage.
 *
 * Returns `null` if missing, malformed, or older than `maxAgeMs` (default 15 minutes).
 */
export function consumePendingPkce(
  storage: StorageLike | null | undefined,
  key: string,
  options?: ConsumePendingPkceOptions,
): PendingPkceAuth | null {
  if (!storage) return null;
  let raw: string | null = null;
  try {
    raw = storage.getItem(key);
    storage.removeItem(key);
  } catch {
    return null;
  }
  if (!raw) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const record = parsed as Record<string, unknown>;
  if (
    typeof record.state !== "string" ||
    typeof record.verifier !== "string" ||
    typeof record.redirectUri !== "string" ||
    typeof record.createdAtMs !== "number" ||
    !Number.isFinite(record.createdAtMs) ||
    (record.returnTo !== undefined && typeof record.returnTo !== "string")
  ) {
    return null;
  }

  const nowMs = options?.nowMs ?? Date.now();
  const maxAgeMs = options?.maxAgeMs ?? DEFAULT_PENDING_PKCE_TTL_MS;
  if (nowMs - record.createdAtMs > maxAgeMs) {
    return null;
  }

  return {
    state: record.state,
    verifier: record.verifier,
    redirectUri: record.redirectUri,
    ...(record.returnTo !== undefined ? { returnTo: record.returnTo } : {}),
    createdAtMs: record.createdAtMs,
  };
}

function defaultWithLock<T>(name: string, fn: () => Promise<T>): Promise<T> {
  const locks = (globalThis as unknown as GlobalBrowserSurface).navigator?.locks;
  if (locks && typeof locks.request === "function") {
    return locks.request(name, fn);
  }
  return fn();
}

/**
 * Coordinates SkySight OAuth tokens with single-flight in-process refresh and
 * cross-tab Web Locks serialization.
 *
 * SkySight rotates single-use refresh tokens on every refresh and revokes the
 * entire rotation family if a consumed token is reused. Re-reading the token
 * store inside the lock prevents two browser tabs from racing on the same token.
 */
export class SkySightSessionManager {
  readonly clientId: string;
  private readonly store: SkySightTokenStore;
  private readonly clientSecret?: string;
  private readonly origin?: string;
  private readonly refreshLeewayMs: number;
  private readonly withLock: SessionLockRunner;
  private readonly fetchImpl?: typeof globalThis.fetch;
  private readonly sleepImpl?: (ms: number) => Promise<void>;
  private readonly now: () => number;

  private inFlightRefresh: Promise<SkySightTokenSet> | null = null;
  private readonly listeners = new Set<TokenStoreListener>();
  private suppressStoreEvents = false;
  private unsubscribeStore: (() => void) | null = null;

  constructor(options: SkySightSessionManagerOptions) {
    this.clientId = options.clientId;
    this.store = options.store;
    this.clientSecret = options.clientSecret;
    this.origin = options.origin;
    this.refreshLeewayMs = options.refreshLeewayMs ?? DEFAULT_REFRESH_LEEWAY_MS;
    this.withLock = options.withLock ?? defaultWithLock;
    this.fetchImpl = options.fetch;
    this.sleepImpl = options.sleep;
    this.now = options.now ?? (() => Date.now());
  }

  getTokens(): SkySightTokenSet | null {
    return this.store.read();
  }

  setTokens(tokens: SkySightTokenSet | null): void {
    this.writeTokens(tokens);
  }

  isConnected(): boolean {
    const tokens = this.store.read();
    if (!tokens) return false;
    return Boolean(tokens.refreshToken) || tokens.expiresAtMs > this.now();
  }

  subscribe(listener: TokenStoreListener): () => void {
    this.listeners.add(listener);
    if (!this.unsubscribeStore && typeof this.store.subscribe === "function") {
      this.unsubscribeStore = this.store.subscribe((tokens) => {
        if (this.suppressStoreEvents) return;
        this.emit(tokens);
      });
    }
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0 && this.unsubscribeStore) {
        this.unsubscribeStore();
        this.unsubscribeStore = null;
      }
    };
  }

  async getValidAccessToken(options?: {
    forceRefresh?: boolean;
    scopes?: readonly SkySightScope[];
  }): Promise<string> {
    const current = this.store.read();
    if (!current) {
      throw new SkySightOAuthError({
        error: "not_authenticated",
        errorDescription: "No SkySight OAuth session is stored.",
        status: 401,
      });
    }
    if (
      !options?.forceRefresh &&
      !options?.scopes &&
      current.expiresAtMs - this.now() > this.refreshLeewayMs
    ) {
      return current.accessToken;
    }

    const refreshed = await this.refresh({
      force: options?.forceRefresh,
      scopes: options?.scopes,
      previousAccessToken: current.accessToken,
    });
    return refreshed.accessToken;
  }

  async refresh(options?: {
    force?: boolean;
    scopes?: readonly SkySightScope[];
    previousAccessToken?: string;
  }): Promise<SkySightTokenSet> {
    if (this.inFlightRefresh && !options?.scopes) {
      return this.inFlightRefresh;
    }

    const run = this.withLock(`skysight-refresh:${this.clientId}`, async () => {
      const latest = this.store.read();
      if (!latest) {
        throw new SkySightOAuthError({
          error: "not_authenticated",
          errorDescription: "No SkySight OAuth session is stored.",
          status: 401,
        });
      }

      const stillFresh = latest.expiresAtMs - this.now() > this.refreshLeewayMs;
      if (!options?.scopes) {
        if (
          options?.previousAccessToken &&
          latest.accessToken !== options.previousAccessToken &&
          stillFresh
        ) {
          return latest;
        }
        if (!options?.force && stillFresh) {
          return latest;
        }
      }

      if (!latest.refreshToken) {
        if (!options?.force && latest.expiresAtMs > this.now()) {
          return latest;
        }
        this.writeTokens(null);
        throw new SkySightOAuthError({
          error: "invalid_grant",
          errorDescription: "Access token cannot be refreshed without a refresh token.",
          status: 401,
        });
      }

      try {
        const replacement = await refreshAccessToken({
          clientId: this.clientId,
          refreshToken: latest.refreshToken,
          scopes: options?.scopes,
          clientSecret: this.clientSecret,
          origin: this.origin,
          fetch: this.fetchImpl,
          now: this.now,
        });
        this.writeTokens(replacement);
        return replacement;
      } catch (error) {
        if (error instanceof SkySightOAuthError && error.error === "invalid_grant") {
          this.writeTokens(null);
        }
        throw error;
      }
    });

    if (!options?.scopes) {
      this.inFlightRefresh = run;
      try {
        return await run;
      } finally {
        if (this.inFlightRefresh === run) {
          this.inFlightRefresh = null;
        }
      }
    }
    return run;
  }

  /**
   * Revoke the stored token and clear the session store.
   *
   * By default, stored tokens are cleared only once revocation succeeds so
   * callers can retry on HTTP 503. Pass `{ force: true }` to clear local
   * storage even if revocation fails.
   */
  async disconnect(options?: { force?: boolean }): Promise<void> {
    const current = this.store.read();
    if (!current) return;

    const token = current.refreshToken ?? current.accessToken;
    const tokenTypeHint = current.refreshToken ? "refresh_token" : "access_token";

    try {
      await revokeToken({
        clientId: this.clientId,
        token,
        tokenTypeHint,
        clientSecret: this.clientSecret,
        origin: this.origin,
        fetch: this.fetchImpl,
        sleep: this.sleepImpl,
      });
    } catch (error) {
      if (options?.force) {
        this.writeTokens(null);
        return;
      }
      throw error;
    }

    this.writeTokens(null);
  }

  private writeTokens(tokens: SkySightTokenSet | null): void {
    this.suppressStoreEvents = true;
    try {
      this.store.write(tokens);
    } finally {
      this.suppressStoreEvents = false;
    }
    this.emit(tokens);
  }

  private emit(tokens: SkySightTokenSet | null): void {
    const snapshot = tokens ? { ...tokens, scopes: [...tokens.scopes] } : null;
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }
}
