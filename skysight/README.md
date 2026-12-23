# `@azohra/meteo.skysight`

A zero-dependency TypeScript client for the SkySight API v2. It implements
OAuth 2.0 PKCE and RFC 8628 device-code pairing with single-flight, cross-tab
refresh serialization, signed tile URL builders for rasters, MapLibre vector
tiles, and observations, an on-device 24-hour point-forecast cache, and
soaring route optimization.

The package ships pure ESM with zero `node:*` imports and zero runtime
dependencies, so it runs unchanged in browsers, Cloudflare Workers, and
Node 22+.

```sh
pnpm add @azohra/meteo.skysight
```

## Subpaths

| Subpath | What it exports |
| --- | --- |
| `@azohra/meteo.skysight` | Barrel re-exporting all modules and types |
| `@azohra/meteo.skysight/oauth` | PKCE S256, authorize URL & callback parser, code exchange, device flow, revocation, token stores, `SkySightSessionManager` |
| `@azohra/meteo.skysight/client` | `SkySightClient`, `SkySightApiError`, `SkySightPointCache`, `SkySightTileSessionManager` |
| `@azohra/meteo.skysight/tiles` | Signed raster, MLT launch/wind, and observation tile URL builders, frame matcher, CSS legend helpers |
| `@azohra/meteo.skysight/types` | Exact TypeScript interfaces and literal unions for SkySight API v2 |

## Quick start

```ts
import {
  MemoryTokenStore,
  SkySightClient,
  SkySightSessionManager,
  buildRasterTileUrl,
  findClosestForecastFrame,
} from "@azohra/meteo.skysight";

const store = new MemoryTokenStore({
  accessToken: "example-access-token",
  tokenType: "Bearer",
  expiresAtMs: Date.now() + 3_600_000,
  scope: "forecast:tiles account:status",
  scopes: ["forecast:tiles", "account:status"],
  refreshToken: "example-refresh-token",
  obtainedAtMs: Date.now(),
});

const session = new SkySightSessionManager({
  clientId: "example-client",
  store,
});

const client = new SkySightClient({ session });
const tileManager = client.createTileSessionManager();

const availability = await client.getLatestForecast({ lat: -33.36, lon: 148.1 });
const frame = findClosestForecastFrame(availability, new Date());
const grant = await tileManager.getSession();

if (frame) {
  const tileUrl = buildRasterTileUrl(grant, {
    layerId: "thermal-height",
    date: frame.validTime,
    time: frame.validTime,
  });
  console.log(tileUrl);
}
```

## Documentation

Read the [full documentation](https://meteo.azohra.com/docs/skysight/) on the
project site, covering [OAuth, PKCE, and device pairing](https://meteo.azohra.com/docs/skysight/oauth/)
and [tiles, point forecasts, and routing](https://meteo.azohra.com/docs/skysight/tiles-and-routing/).
The source pages live in [`docs/`](docs/).

MIT (c) Justin Watts
