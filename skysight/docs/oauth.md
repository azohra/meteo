---
title: "OAuth, PKCE, and device pairing"
description: "Connect a pilot's SkySight account using PKCE S256 or RFC 8628 device pairing, serialize refresh-token rotation across browser tabs, and revoke tokens cleanly."
---

Every SkySight API v2 request acts on behalf of an individual connected user.
`@azohra/meteo.skysight/oauth` handles both interactive browser PKCE flows and
instrument device-code pairing without runtime dependencies.

## Browser PKCE flow

Generate a fresh `state` and S256 PKCE verifier before redirecting, persist the
attempt with `savePendingPkce`, and consume it once on the callback route. Stale
attempts older than 15 minutes are discarded automatically by
`consumePendingPkce`.

```ts
import {
  SKYSIGHT_ALL_SCOPES,
  WebStorageTokenStore,
  buildAuthorizeUrl,
  consumePendingPkce,
  createOAuthState,
  createPkceChallenge,
  exchangeAuthorizationCode,
  parseAuthorizeCallback,
  savePendingPkce,
} from "@azohra/meteo.skysight/oauth";

const CLIENT_ID = "your-client-id";
const REDIRECT_URI = "https://app.example/oauth/callback";
const PKCE_KEY = "skysight:pending-pkce";

// 1. Start authorization
const pkce = await createPkceChallenge();
const state = createOAuthState();
savePendingPkce(globalThis.sessionStorage, PKCE_KEY, {
  state,
  verifier: pkce.verifier,
  redirectUri: REDIRECT_URI,
});
const authorizeUrl = buildAuthorizeUrl({
  clientId: CLIENT_ID,
  redirectUri: REDIRECT_URI,
  scopes: SKYSIGHT_ALL_SCOPES,
  state,
  codeChallenge: pkce.challenge,
});
console.log(authorizeUrl);

// 2. Finish authorization on the callback route
const pending = consumePendingPkce(globalThis.sessionStorage, PKCE_KEY);
if (pending) {
  const parsed = parseAuthorizeCallback(
    "https://app.example/oauth/callback?code=example-code&state=" + pending.state,
    pending.state,
  );
  if (parsed.ok) {
    const tokens = await exchangeAuthorizationCode({
      clientId: CLIENT_ID,
      code: parsed.code,
      redirectUri: pending.redirectUri,
      codeVerifier: pending.verifier,
    });
    new WebStorageTokenStore({ clientId: CLIENT_ID }).write(tokens);
  }
}
```

## Cross-tab refresh serialization

SkySight rotates single-use refresh tokens on every refresh (each replacement
has a 90-day expiry). Reusing an already-consumed refresh token invalidates the
connection's entire rotation family and all associated access tokens.

`SkySightSessionManager` prevents refresh races in two layers:

1. Concurrent calls inside the same tab share one in-flight refresh promise.
2. Across tabs, refreshes serialize on `navigator.locks.request("skysight-refresh:" + clientId, ...)`
   when Web Locks are available, and re-read `store.read()` inside the lock
   before contacting `/oauth/token`. If another tab already rotated the token,
   the waiting tab adopts the replacement without replaying the old refresh
   token.

Replacement tokens are written to the store before resolving. If `/oauth/token`
returns `invalid_grant`, `SkySightSessionManager` clears the store and notifies
subscribers so the UI can prompt the pilot to reconnect.

## Device pairing (RFC 8628)

Instruments and CLI tools can pair via `/oauth/device` and poll `/oauth/token`:

```ts
import {
  pollDeviceToken,
  startDeviceAuthorization,
} from "@azohra/meteo.skysight/oauth";

const pairing = await startDeviceAuthorization({
  clientId: "your-device-client-id",
  scopes: ["account:status", "forecast:point:read"],
});

console.log(pairing.verification_uri, pairing.user_code, pairing.verification_uri_complete);

const controller = new AbortController();
const tokens = await pollDeviceToken({
  clientId: "your-device-client-id",
  deviceCode: pairing.device_code,
  intervalSeconds: pairing.interval,
  expiresInSeconds: pairing.expires_in,
  signal: controller.signal,
});
console.log(tokens.scopes);
```

`pollDeviceToken` waits `intervalSeconds` before each poll, continues on
`authorization_pending`, adds 5 seconds permanently on `slow_down`, doubles the
interval on network errors, respects `AbortSignal`, and stops immediately on
`access_denied`, `expired_token`, or deadline expiry.

## Disconnecting and revocation

`session.disconnect()` revokes the stored refresh token (or access token if no
refresh token is present) via `POST /oauth/revoke`, retrying up to three times
on HTTP 503 according to `Retry-After`. Stored tokens are cleared only once
revocation succeeds unless `{ force: true }` is passed.
