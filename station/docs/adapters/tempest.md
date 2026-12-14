---
title: Tempest
description: "The WeatherFlow Tempest adapter: station id and access token, the REST observation endpoint, the token-free cache key, and the conditions block it validates."
---

The WeatherFlow Tempest reports through WeatherFlow's cloud. This adapter
reads the station observation REST endpoint for current conditions, and when
`deviceId` is configured it also fetches per-device history and opens
WeatherFlow's 3-second Rapid Wind WebSocket stream, normalizing all of them
into [wire documents](/docs/station/wire-contract/).

## Configuration

`vendor: "tempest"` selects this adapter (`tempestStationConfigSchema` on
`@azohra/meteo.station/server`). Alongside the
[shared station fields](/docs/station/adapters/#shared-station-fields), it
takes:

| Field | Type | Meaning |
|---|---|---|
| `stationId` | positive integer, required | Numeric station id from `tempestwx.com/station/<id>`. Sets the default `pageUrl` (`https://tempestwx.com/station/<stationId>`). |
| `token` | string, required | WeatherFlow personal access token (created in the Tempest app or at tempestwx.com), sent as the `token` query parameter. |
| `deviceId` | positive integer, optional | Numeric Tempest device id. Enables device history (`loadTempestHistory` / `/observations/device/<deviceId>`) and 3 s Rapid Wind WebSocket live streaming (`openTempestLive`). |
| `hasBattery` | boolean, optional | Declares `battery` telemetry when enabled. |

Configured `latitude`, `longitude`, and `elevationM` act as fallbacks when
omitted from the payload; payload coordinates take precedence. Observations
are epoch-stamped, so `timeZone` is used for display only.

Pass the entry in `stations` to `createStationFeedHandler` (see
[Getting started](/docs/station/getting-started/)):

```ts
import type { StationConfigInput } from "@azohra/meteo.station/server";

export const meadow: StationConfigInput = {
  vendor: "tempest",
  id: "meadow",
  name: "Ridge Meadow",
  stationId: 12345,
  token: process.env.TEMPEST_TOKEN!, // WeatherFlow personal access token
};
```

## Capabilities

`{ gustLull: true, temperature: true, conditions: true, history: Boolean(deviceId || archive), live?: deviceId != null, battery?: hasBattery }`.

Tempest populates every field of the WeatherFlow-shaped `conditions` block
([wire semantics](/docs/station/wire-contract/#semantics)). Supplying `deviceId`
enables both cloud device history (`loadTempestHistory`) and 3 s Rapid Wind
WebSocket streaming (`openTempestLive`, `TEMPEST_RAPID_WIND_INTERVAL_SECONDS = 3`);
attaching a `StationArchive` also enables rolling history without `deviceId`.
`samplingWindowSeconds` and `recommendedPollSeconds` are both 60. See
[What your hardware shows](/docs/station/what-your-hardware-shows/) for how
each capability affects rendered components.

## Endpoint and the token-free cache key

- **Station observations:** `GET https://swd.weatherflow.com/swd/rest/observations/station/<stationId>?token=…`
  (override with `observationsUrl`). Responses cache for 60 s under
  `tempest/<stationId>`.
- **Device history (requires `deviceId`):** `GET https://swd.weatherflow.com/swd/rest/observations/device/<deviceId>?time_start=…&time_end=…&token=…`
  (override with `deviceObservationsUrl`). Requests align to UTC day boundaries
  and cache under `tempest/device/<deviceId>/<fromDay>-<toDay>` for 6 hours on
  past days and 5 minutes on the current day.
- **Live WebSocket (requires `deviceId`):** `wss://ws.weatherflow.com/swd/data?token=…`
  (override with `wsUrl`). `openTempestLive` emits an `init` frame, subscribes
  to `listen_rapid_start` and `listen_start`, merges live `obs_st` air
  conditions over prior state, sends periodic keepalive `ping` frames, and
  enforces connect and idle timeouts.

Every cache key omits `token` so credentials never enter shared caches.
Multi-tenant hosts should review
[the cache trust model](/docs/station/adapters/#the-cache-trust-model).

## What the adapter guards

- **Identity and presence:** `station_id` must match the configured
  `stationId`, and `obs[0]` must be present.
- **Wind:** Speeds arrive in m/s and are validated within 0–140 m/s
  (`wind_lull` is nullable); direction is validated 0–360° and normalized
  (null when calm).
- **Precipitation and lightning:** `precip` (mm/min) converts by ×60 to
  `precipitationRateMmPerHour`. The last-strike epoch converts to ISO 8601;
  strike distance (km) and one-hour strike count must be non-negative (count
  as an integer).
- **Air and position:** `relative_humidity` must be 0–100,
  `sea_level_pressure` positive, solar radiation and UV non-negative, and
  `pressure_trend` one of `falling`, `rising`, `steady`, or `unknown`.
  Payload coordinates are range-checked, normalizing longitude `180` to
  `−180`. Nullable vendor fields stay `null` on the wire.
