---
title: "SkySight API v2 client"
description: "Zero-dependency TypeScript client for SkySight API v2: OAuth 2.0 PKCE and device pairing, cross-tab refresh serialization, signed tile URL builders, point forecasts, and soaring routes."
---

**`@azohra/meteo.skysight`** is a pure-TypeScript, zero-dependency client for
the SkySight API v2. It uses only standard Web APIs (`crypto`, `fetch`, `URL`,
`URLSearchParams`, `TextEncoder`, `AbortSignal`) with zero `node:*` imports, so
the same bundle runs in browsers, Cloudflare Workers, and Node 22+.

SkySight's API is strictly per-user: each pilot connects their own SkySight
account via OAuth, forecasts may be cached only on that user's device for up to
24 hours, and refresh tokens are single-use credentials whose reuse invalidates
the connection's rotation family. The package encodes those constraints directly
in its primitives.

```sh
pnpm add @azohra/meteo.skysight
```

## Entry points

Import from the root barrel or pull in only the subpath you need:

- `@azohra/meteo.skysight/oauth` — PKCE S256 generation, authorization URL and
  callback validation, code exchange, RFC 8628 device-code pairing and polling,
  503-aware revocation, `MemoryTokenStore`, `WebStorageTokenStore`, pending PKCE
  handoff helpers, and `SkySightSessionManager`.
- `@azohra/meteo.skysight/client` — `SkySightClient` with automatic Bearer auth
  and single-retry 401 refresh, `SkySightPointCache` (24-hour legal cap and
  UTC-day counter), `SkySightTileSessionManager`, and `SkySightApiError`.
- `@azohra/meteo.skysight/tiles` — signed URL builders for global/model instant
  and daily rasters, MLT paragliding launches and wind vectors, and satellite,
  radar, lightning, and motion observations, plus frame matching and CSS legend
  helpers.
- `@azohra/meteo.skysight/types` — complete TypeScript interfaces and literal
  unions matching SkySight API v2.

## Quick start

```ts
import {
  SkySightClient,
  SkySightPointCache,
  SkySightSessionManager,
  WebStorageTokenStore,
} from "@azohra/meteo.skysight";

const store = new WebStorageTokenStore({ clientId: "your-client-id" });
const session = new SkySightSessionManager({
  clientId: "your-client-id",
  store,
});
const pointCache = new SkySightPointCache();
const client = new SkySightClient({ session, pointCache });

const account = await client.getAccountStatus();
if (account.hasAccess) {
  const units = await client.getAccountUnits();
  console.log(account.status, units.windSpeed);
}
```

## Documentation

| Page | Covers |
| --- | --- |
| [OAuth, PKCE, and device pairing](/docs/skysight/oauth/) | PKCE S256 browser handoff, cross-tab Web Locks refresh serialization, RFC 8628 device pairing, and 503-retried revocation |
| [Tiles, point forecasts, and routing](/docs/skysight/tiles-and-routing/) | Signed tile grants, verbatim CloudFront query preservation, raster/MLT/observation builders, 24-hour point caching, and route cooldowns |
