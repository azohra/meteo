import { describe, expect, it } from "vitest";
import {
  MemoryTokenStore,
  SKYSIGHT_ALL_SCOPES,
  SKYSIGHT_DEVICE_GRANT_TYPE,
  SKYSIGHT_OAUTH_ORIGIN,
  SkySightOAuthError,
  SkySightSessionManager,
  WebStorageTokenStore,
  buildAuthorizeUrl,
  consumePendingPkce,
  createOAuthState,
  createPkceChallenge,
  derivePkceChallenge,
  exchangeAuthorizationCode,
  parseAuthorizeCallback,
  pollDeviceToken,
  refreshAccessToken,
  revokeToken,
  savePendingPkce,
  startDeviceAuthorization,
} from "../src/oauth.js";
import type { SkySightTokenSet, StorageLike } from "../src/types.js";

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function createFakeStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem(key: string) {
      return data.has(key) ? data.get(key)! : null;
    },
    setItem(key: string, value: string) {
      data.set(key, value);
    },
    removeItem(key: string) {
      data.delete(key);
    },
  };
}

function createAsyncMutex() {
  let tail: Promise<void> = Promise.resolve();
  return async <T>(_name: string, fn: () => Promise<T>): Promise<T> => {
    const previous = tail;
    let release!: () => void;
    tail = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await fn();
    } finally {
      release();
    }
  };
}

describe("PKCE and OAuth URL helpers", () => {
  it("generates a 43-char base64url PKCE S256 verifier and matching SHA-256 challenge", async () => {
    const pkce = await createPkceChallenge();
    expect(pkce.method).toBe("S256");
    expect(pkce.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(pkce.challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await derivePkceChallenge(pkce.verifier)).toBe(pkce.challenge);
  });

  it("matches the RFC 7636 Appendix B SHA-256 test vector", async () => {
    const challenge = await derivePkceChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk");
    expect(challenge).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  });

  it("generates unique 43-char base64url state tokens", () => {
    const first = createOAuthState();
    const second = createOAuthState();
    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(second).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(first).not.toBe(second);
  });

  it("builds a complete PKCE S256 authorize URL", () => {
    const url = buildAuthorizeUrl({
      clientId: "farther-web",
      redirectUri: "https://farther.example/oauth/callback",
      scopes: [...SKYSIGHT_ALL_SCOPES, "forecast:tiles"],
      state: "state-123",
      codeChallenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    });

    const parsed = new URL(url);
    expect(parsed.origin).toBe(SKYSIGHT_OAUTH_ORIGIN);
    expect(parsed.pathname).toBe("/oauth/authorize");
    expect(parsed.searchParams.get("response_type")).toBe("code");
    expect(parsed.searchParams.get("client_id")).toBe("farther-web");
    expect(parsed.searchParams.get("redirect_uri")).toBe("https://farther.example/oauth/callback");
    expect(parsed.searchParams.get("scope")).toBe(SKYSIGHT_ALL_SCOPES.join(" "));
    expect(parsed.searchParams.get("state")).toBe("state-123");
    expect(parsed.searchParams.get("code_challenge")).toBe(
      "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    );
    expect(parsed.searchParams.get("code_challenge_method")).toBe("S256");
  });

  it("parses valid, declined, and state-mismatched OAuth callbacks", () => {
    expect(
      parseAuthorizeCallback(
        "https://farther.example/oauth/callback?code=auth-code-1&state=expected-state",
        "expected-state",
      ),
    ).toEqual({ ok: true, code: "auth-code-1", state: "expected-state" });

    expect(
      parseAuthorizeCallback("?error=access_denied&state=expected-state", "expected-state"),
    ).toEqual({
      ok: false,
      error: "access_denied",
      errorDescription: undefined,
      state: "expected-state",
    });

    expect(parseAuthorizeCallback("?code=auth-code-1&state=wrong-state", "expected-state")).toEqual(
      {
        ok: false,
        error: "state_mismatch",
        errorDescription: "OAuth callback state did not match the expected authorization attempt.",
        state: "wrong-state",
      },
    );

    expect(parseAuthorizeCallback("?state=expected-state", "expected-state")).toEqual({
      ok: false,
      error: "missing_code",
      errorDescription: "OAuth callback did not include an authorization code.",
      state: "expected-state",
    });
  });
});

describe("OAuth token exchange, device flow, and revocation", () => {
  it("exchanges an authorization code with form encoding", async () => {
    let capturedUrl = "";
    let capturedBody = "";
    const fakeFetch: typeof fetch = async (input, init) => {
      capturedUrl = String(input);
      capturedBody = String(init?.body ?? "");
      return jsonResponse({
        access_token: "acc-1",
        token_type: "Bearer",
        expires_in: 3600,
        scope: "forecast:tiles account:status",
        refresh_token: "ref-1",
      });
    };

    const nowMs = 1_700_000_000_000;
    const tokens = await exchangeAuthorizationCode({
      clientId: "farther-web",
      code: "code-abc",
      redirectUri: "https://farther.example/oauth/callback",
      codeVerifier: "verifier-xyz",
      fetch: fakeFetch,
      now: () => nowMs,
    });

    expect(capturedUrl).toBe("https://skysight.io/oauth/token");
    const params = new URLSearchParams(capturedBody);
    expect(params.get("grant_type")).toBe("authorization_code");
    expect(params.get("client_id")).toBe("farther-web");
    expect(params.get("code")).toBe("code-abc");
    expect(params.get("redirect_uri")).toBe("https://farther.example/oauth/callback");
    expect(params.get("code_verifier")).toBe("verifier-xyz");

    expect(tokens).toEqual({
      accessToken: "acc-1",
      tokenType: "Bearer",
      expiresAtMs: nowMs + 3_600_000,
      scope: "forecast:tiles account:status",
      scopes: ["forecast:tiles", "account:status"],
      refreshToken: "ref-1",
      obtainedAtMs: nowMs,
    });
  });

  it("starts device authorization and polls through pending, slow_down (+5s), and network backoff", async () => {
    const startResponse = await startDeviceAuthorization({
      clientId: "vario-1",
      scopes: ["account:status"],
      fetch: async () =>
        jsonResponse({
          device_code: "dev-secret",
          user_code: "WDJB-MJHT",
          verification_uri: "https://skysight.io/device",
          verification_uri_complete: "https://skysight.io/device?pairing=WDJBMJHT.abc",
          expires_in: 600,
          interval: 5,
        }),
    });
    expect(startResponse.user_code).toBe("WDJB-MJHT");

    let clockMs = 1_700_000_000_000;
    const sleptMs: number[] = [];
    const pendingEvents: number[] = [];
    const slowDownEvents: number[] = [];
    let callCount = 0;

    const fakeFetch: typeof fetch = async (_url, init) => {
      const form = new URLSearchParams(String(init?.body ?? ""));
      expect(form.get("grant_type")).toBe(SKYSIGHT_DEVICE_GRANT_TYPE);
      expect(form.get("device_code")).toBe("dev-secret");
      callCount += 1;
      if (callCount === 1) {
        return jsonResponse({ error: "authorization_pending" }, 400);
      }
      if (callCount === 2) {
        return jsonResponse({ error: "slow_down" }, 400);
      }
      if (callCount === 3) {
        throw new TypeError("Network timeout");
      }
      return jsonResponse({
        access_token: "device-acc",
        token_type: "Bearer",
        expires_in: 3600,
        scope: "account:status",
        refresh_token: "device-ref",
      });
    };

    const tokens = await pollDeviceToken({
      clientId: "vario-1",
      deviceCode: "dev-secret",
      intervalSeconds: 5,
      expiresInSeconds: 600,
      fetch: fakeFetch,
      now: () => clockMs,
      sleep: async (ms) => {
        sleptMs.push(ms);
        clockMs += ms;
      },
      onPending: ({ intervalSeconds }) => pendingEvents.push(intervalSeconds),
      onSlowDown: ({ intervalSeconds }) => slowDownEvents.push(intervalSeconds),
    });

    expect(tokens.accessToken).toBe("device-acc");
    // 5s -> pending -> 5s -> slow_down (+5s => 10s) -> 10s -> network error (x2 => 20s) -> 20s -> success
    expect(sleptMs).toEqual([5_000, 5_000, 10_000, 20_000]);
    expect(pendingEvents).toEqual([5]);
    expect(slowDownEvents).toEqual([10]);
  });

  it("stops device polling on access_denied, expired_token, and AbortSignal", async () => {
    await expect(
      pollDeviceToken({
        clientId: "vario-1",
        deviceCode: "dev-1",
        intervalSeconds: 5,
        expiresInSeconds: 60,
        sleep: async () => {},
        fetch: async () => jsonResponse({ error: "access_denied" }, 400),
      }),
    ).rejects.toMatchObject({ name: "SkySightOAuthError", error: "access_denied" });

    let clockMs = 0;
    await expect(
      pollDeviceToken({
        clientId: "vario-1",
        deviceCode: "dev-2",
        intervalSeconds: 10,
        expiresInSeconds: 15,
        now: () => clockMs,
        sleep: async (ms) => {
          clockMs += ms;
        },
        fetch: async () => jsonResponse({ error: "authorization_pending" }, 400),
      }),
    ).rejects.toMatchObject({ name: "SkySightOAuthError", error: "expired_token" });

    const controller = new AbortController();
    const pollPromise = pollDeviceToken({
      clientId: "vario-1",
      deviceCode: "dev-3",
      intervalSeconds: 30,
      expiresInSeconds: 120,
      signal: controller.signal,
      fetch: async () => jsonResponse({ error: "authorization_pending" }, 400),
    });
    controller.abort(new Error("user cancelled"));
    await expect(pollPromise).rejects.toThrow("user cancelled");
  });

  it("retries revokeToken on HTTP 503 respecting Retry-After", async () => {
    const sleptMs: number[] = [];
    let attempts = 0;

    await revokeToken({
      clientId: "farther-web",
      token: "ref-old",
      tokenTypeHint: "refresh_token",
      sleep: async (ms) => {
        sleptMs.push(ms);
      },
      fetch: async () => {
        attempts += 1;
        if (attempts < 3) {
          return jsonResponse({ error: "temporarily_unavailable" }, 503, {
            "Retry-After": attempts === 1 ? "2" : "4",
          });
        }
        return new Response(null, { status: 200 });
      },
    });

    expect(attempts).toBe(3);
    expect(sleptMs).toEqual([2_000, 4_000]);
  });

  it("throws SkySightOAuthError when revokeToken exhausts 503 retries", async () => {
    let attempts = 0;
    await expect(
      revokeToken({
        clientId: "farther-web",
        token: "ref-old",
        sleep: async () => {},
        fetch: async () => {
          attempts += 1;
          return jsonResponse({ error: "temporarily_unavailable" }, 503, { "Retry-After": "1" });
        },
      }),
    ).rejects.toBeInstanceOf(SkySightOAuthError);
    expect(attempts).toBe(4);
  });
});

describe("Pending PKCE handoff and WebStorageTokenStore", () => {
  it("saves, consumes once, and expires stale pending PKCE attempts after 15 minutes", () => {
    const storage = createFakeStorage();
    savePendingPkce(
      storage,
      "skysight:pkce",
      {
        state: "st-1",
        verifier: "ver-1",
        redirectUri: "https://farther.example/cb",
        returnTo: "/map",
      },
      1_000,
    );

    const consumed = consumePendingPkce(storage, "skysight:pkce", { nowMs: 1_000 + 60_000 });
    expect(consumed).toEqual({
      state: "st-1",
      verifier: "ver-1",
      redirectUri: "https://farther.example/cb",
      returnTo: "/map",
      createdAtMs: 1_000,
    });
    // Single-use: second read returns null.
    expect(consumePendingPkce(storage, "skysight:pkce", { nowMs: 1_000 + 60_000 })).toBeNull();

    savePendingPkce(
      storage,
      "skysight:pkce",
      { state: "st-stale", verifier: "ver-2", redirectUri: "https://farther.example/cb" },
      1_000,
    );
    expect(
      consumePendingPkce(storage, "skysight:pkce", { nowMs: 1_000 + 15 * 60_000 + 1 }),
    ).toBeNull();
  });

  it("namespaces WebStorageTokenStore by clientId and handles null storage cleanly", () => {
    const storage = createFakeStorage();
    const store = new WebStorageTokenStore({ clientId: "farther-web", storage });
    expect(store.key).toBe("skysight:oauth:farther-web");

    const tokens: SkySightTokenSet = {
      accessToken: "acc-1",
      tokenType: "Bearer",
      expiresAtMs: 500_000,
      scope: "forecast:tiles",
      scopes: ["forecast:tiles"],
      refreshToken: "ref-1",
      obtainedAtMs: 100_000,
    };
    store.write(tokens);
    expect(store.read()).toEqual(tokens);
    expect(storage.data.has("skysight:oauth:farther-web")).toBe(true);

    const noopStore = new WebStorageTokenStore({ clientId: "farther-web", storage: null });
    noopStore.write(tokens);
    expect(noopStore.read()).toBeNull();
  });
});

describe("SkySightSessionManager", () => {
  it("deduplicates concurrent in-process refreshes into one /oauth/token call", async () => {
    let clockMs = 1_700_000_000_000;
    const store = new MemoryTokenStore({
      accessToken: "expired-acc",
      tokenType: "Bearer",
      expiresAtMs: clockMs - 1_000,
      scope: "forecast:tiles",
      scopes: ["forecast:tiles"],
      refreshToken: "ref-1",
      obtainedAtMs: clockMs - 3_600_000,
    });

    let refreshCalls = 0;
    const manager = new SkySightSessionManager({
      clientId: "farther-web",
      store,
      now: () => clockMs,
      fetch: async () => {
        refreshCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 10));
        return jsonResponse({
          access_token: "fresh-acc",
          token_type: "Bearer",
          expires_in: 3600,
          scope: "forecast:tiles",
          refresh_token: "ref-2",
        });
      },
    });

    const [t1, t2, t3] = await Promise.all([
      manager.getValidAccessToken(),
      manager.getValidAccessToken(),
      manager.getValidAccessToken(),
    ]);

    expect(refreshCalls).toBe(1);
    expect(t1).toBe("fresh-acc");
    expect(t2).toBe("fresh-acc");
    expect(t3).toBe("fresh-acc");
    expect(store.read()?.refreshToken).toBe("ref-2");
  });

  it("re-reads storage inside the cross-tab lock so a second tab never reuses a consumed refresh token", async () => {
    const clockMs = 1_700_000_000_000;
    const sharedStorage = createFakeStorage();
    const sharedLock = createAsyncMutex();
    const storeTabA = new WebStorageTokenStore({ clientId: "farther-web", storage: sharedStorage });
    const storeTabB = new WebStorageTokenStore({ clientId: "farther-web", storage: sharedStorage });

    storeTabA.write({
      accessToken: "stale-acc",
      tokenType: "Bearer",
      expiresAtMs: clockMs - 5_000,
      scope: "forecast:tiles",
      scopes: ["forecast:tiles"],
      refreshToken: "ref-1",
      obtainedAtMs: clockMs - 3_600_000,
    });

    const usedRefreshTokens: string[] = [];
    const fakeFetch: typeof fetch = async (_url, init) => {
      const form = new URLSearchParams(String(init?.body ?? ""));
      const rt = form.get("refresh_token")!;
      usedRefreshTokens.push(rt);
      if (rt !== "ref-1") {
        return jsonResponse({ error: "invalid_grant" }, 400);
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
      return jsonResponse({
        access_token: "rotated-acc-2",
        token_type: "Bearer",
        expires_in: 3600,
        scope: "forecast:tiles",
        refresh_token: "ref-2",
      });
    };

    const tabA = new SkySightSessionManager({
      clientId: "farther-web",
      store: storeTabA,
      withLock: sharedLock,
      now: () => clockMs,
      fetch: fakeFetch,
    });
    const tabB = new SkySightSessionManager({
      clientId: "farther-web",
      store: storeTabB,
      withLock: sharedLock,
      now: () => clockMs,
      fetch: fakeFetch,
    });

    // Both tabs race on the same expired token simultaneously (even under forceRefresh from 401).
    const [tokenA, tokenB] = await Promise.all([
      tabA.getValidAccessToken({ forceRefresh: true }),
      tabB.getValidAccessToken({ forceRefresh: true }),
    ]);

    expect(usedRefreshTokens).toEqual(["ref-1"]);
    expect(tokenA).toBe("rotated-acc-2");
    expect(tokenB).toBe("rotated-acc-2");
    expect(storeTabB.read()?.refreshToken).toBe("ref-2");
  });

  it("clears stored tokens and notifies subscribers when refresh returns invalid_grant", async () => {
    const clockMs = 1_700_000_000_000;
    const store = new MemoryTokenStore({
      accessToken: "expired-acc",
      tokenType: "Bearer",
      expiresAtMs: clockMs - 1_000,
      scope: "forecast:tiles",
      scopes: ["forecast:tiles"],
      refreshToken: "revoked-ref",
      obtainedAtMs: clockMs - 3_600_000,
    });

    const manager = new SkySightSessionManager({
      clientId: "farther-web",
      store,
      now: () => clockMs,
      fetch: async () =>
        jsonResponse(
          { error: "invalid_grant", error_description: "The refresh token is invalid." },
          400,
        ),
    });

    const updates: Array<SkySightTokenSet | null> = [];
    manager.subscribe((tokens) => updates.push(tokens));

    await expect(manager.getValidAccessToken()).rejects.toMatchObject({
      name: "SkySightOAuthError",
      error: "invalid_grant",
    });
    expect(store.read()).toBeNull();
    expect(updates).toEqual([null]);
  });

  it("revokes refresh token on disconnect and keeps store intact on failure unless force: true", async () => {
    const tokens: SkySightTokenSet = {
      accessToken: "acc-1",
      tokenType: "Bearer",
      expiresAtMs: 9_999_999_999_999,
      scope: "forecast:tiles",
      scopes: ["forecast:tiles"],
      refreshToken: "ref-1",
      obtainedAtMs: 1_000,
    };
    const store = new MemoryTokenStore(tokens);

    let failRevoke = true;
    let revokedBody = "";
    const manager = new SkySightSessionManager({
      clientId: "farther-web",
      store,
      sleep: async () => {},
      fetch: async (_url, init) => {
        revokedBody = String(init?.body ?? "");
        if (failRevoke) {
          return jsonResponse({ error: "temporarily_unavailable" }, 503, { "Retry-After": "1" });
        }
        return new Response(null, { status: 200 });
      },
    });

    await expect(manager.disconnect()).rejects.toBeInstanceOf(SkySightOAuthError);
    expect(store.read()).toEqual(tokens);

    await manager.disconnect({ force: true });
    expect(store.read()).toBeNull();

    // Verify refresh_token hint and token sent on normal disconnect.
    store.write(tokens);
    failRevoke = false;
    await manager.disconnect();
    const form = new URLSearchParams(revokedBody);
    expect(form.get("token")).toBe("ref-1");
    expect(form.get("token_type_hint")).toBe("refresh_token");
    expect(store.read()).toBeNull();
  });

  it("supports refreshAccessToken with optional narrowed scope", async () => {
    let sentScope: string | null = null;
    await refreshAccessToken({
      clientId: "farther-web",
      refreshToken: "ref-1",
      scopes: ["account:status"],
      fetch: async (_url, init) => {
        sentScope = new URLSearchParams(String(init?.body ?? "")).get("scope");
        return jsonResponse({
          access_token: "narrow-acc",
          token_type: "Bearer",
          expires_in: 3600,
          scope: "account:status",
          refresh_token: "ref-2",
        });
      },
    });
    expect(sentScope).toBe("account:status");
  });
});
