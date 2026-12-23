---
title: "Tiles, point forecasts, and routing"
description: "Build signed raster, MapLibre vector, and observation tile URLs, cache point forecasts on device within SkySight's 24-hour cap, and calculate soaring routes."
---

SkySight splits authenticated API metadata (`https://skysight.io/api/v2`) from
signed CDN tile delivery (`https://edge3.skysight.io`). `@azohra/meteo.skysight/client`
and `@azohra/meteo.skysight/tiles` handle both without touching the opaque
CloudFront signature parameters.

## Signed tile sessions and URL builders

Call `client.createTileSessionManager()` once and reuse its `getSession()` grant
across every tile layer. The manager computes a clock-skew-safe renewal time
from `refreshAfterSeconds` and `expiresAt - serverTime`, and deduplicates
concurrent renewals.

Every builder in `@azohra/meteo.skysight/tiles` replaces only the documented
placeholders (`{model}`, `{date}`, `{time}`, `{style}`, `{pgArea}`) while
keeping `{z}`, `{x}`, `{y}` and the signed `Policy`/`Signature`/`Key-Pair-Id`
query string byte-for-byte intact.

```ts
import {
  SkySightClient,
  buildLegendGradientCss,
  buildObservationTileUrl,
  buildPgLaunchesTileUrl,
  buildRasterTileUrl,
  buildWindVectorTileUrl,
  findClosestForecastFrame,
} from "@azohra/meteo.skysight";

const client = new SkySightClient({
  getAccessToken: async () => "example-access-token",
});
const tileManager = client.createTileSessionManager();

const [availability, layers, grant] = await Promise.all([
  client.getLatestForecast({ lat: -33.36, lon: 148.1 }),
  client.listLayers({ model: "global", type: "raster" }),
  tileManager.getSession(),
]);

const frame = findClosestForecastFrame(availability, new Date(), {
  requirePgArea: true,
});

if (frame) {
  const thermalUrl = buildRasterTileUrl(grant, {
    layerId: "thermal-height",
    date: frame.validTime,
    time: frame.validTime,
  });
  const pfdUrl = buildRasterTileUrl(grant, {
    layerId: "potential-flight-distance",
    date: availability.date,
  });
  const windUrl = buildWindVectorTileUrl(grant, {
    model: "global",
    date: frame.validTime,
    time: frame.validTime,
    style: "surface-wind",
  });
  const launchUrl = frame.pgArea
    ? buildPgLaunchesTileUrl(grant, {
        date: frame.validTime,
        time: frame.validTime,
        pgArea: frame.pgArea,
      })
    : null;
  console.log(thermalUrl, pfdUrl, windUrl, launchUrl);
}

const obsStatus = await client.getObservationStatus(grant);
const sat = Object.values(obsStatus).find((entry) => entry.available && entry.type === "satellite");
if (sat) {
  const satUrl = buildObservationTileUrl(grant, { kind: "satellite", date: sat.timestamp });
  console.log(satUrl);
}

const thermalLayer = layers.find((layer) => layer.id === "thermal-height");
if (thermalLayer) {
  console.log(buildLegendGradientCss(thermalLayer.legend));
}
```

## Point forecasts and the 24-hour device cache

`GET /api/v2/point` accepts exact UTC times on the hour or half-hour
(`YYYY-MM-DDTHH:00:00Z` or `YYYY-MM-DDTHH:30:00Z`) and is limited to 24
requests per UTC day per account across all apps.

`SkySightPointCache` caches point forecasts on the user's device, hard-clamps
every TTL to `SKYSIGHT_MAX_CACHE_TTL_MS` (24 hours, the ceiling under SkySight's
API terms), and tracks local UTC-day usage via `getDailyUsage()` so apps can
surface remaining quota transparently.

```ts
import { SkySightClient, SkySightPointCache } from "@azohra/meteo.skysight/client";

const pointCache = new SkySightPointCache({ storage: globalThis.localStorage });
const client = new SkySightClient({
  getAccessToken: async () => "example-access-token",
  pointCache,
});

const point = await client.getPointForecast({
  lat: -33.36,
  lon: 148.1,
  time: "2026-12-24T03:00:00Z",
});
console.log(point.thermalHeight, pointCache.getDailyUsage());
```

## Soaring routes

`POST /api/v2/route` optimizes a soaring route through 2 to 10 GeoJSON points
and returns a `RouteFeatureCollection` directly (without a `{ data }` envelope).
SkySight limits accounts to 1 route request per minute and 600 per UTC day.
`client.calculateRoute()` validates point count and `performanceFactor` (60-130)
before sending and exposes `client.getRouteCooldownRemainingMs()` for UI pacing,
including HTTP 429 `Retry-After` intervals.

```ts
import { SkySightClient } from "@azohra/meteo.skysight/client";

const client = new SkySightClient({
  getAccessToken: async () => "example-access-token",
});

const route = await client.calculateRoute({
  points: [
    { type: "Point", coordinates: [148.1, -33.36] },
    { type: "Point", coordinates: [148.5, -33.15] },
  ],
  aircraftType: "paraglider",
  performanceFactor: 100,
  overview: true,
});

const feature = route.features[0];
console.log(feature.properties.distanceMeters, client.getRouteCooldownRemainingMs());
```
