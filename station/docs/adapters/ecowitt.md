---
title: Ecowitt
description: "The Ecowitt adapter: application and API keys, the gateway MAC, the cloud real_time endpoint with pinned SI units, piezo rain, and the credential-free cache key."
---

Ecowitt arrays (WS90 "Wittboy" and siblings) transmit to a GW2000/GW3000-class
gateway or console, which uploads to Ecowitt's cloud roughly once per minute
and can also push directly to a custom HTTP server. The gateway houses the
barometer; the outdoor array measures wind, temperature, humidity, rain, solar
radiation, and UV. This adapter reads the cloud `real_time` and `history`
endpoints (and parses custom-server push webhooks via `parseEcowittPush`),
normalizing them into [wire documents](/docs/station/wire-contract/).

## Configuration

`vendor: "ecowitt"` selects this adapter (`ecowittStationConfigSchema` on
`@azohra/meteo.station/server`). Alongside the
[shared station fields](/docs/station/adapters/#shared-station-fields), it
takes:

| Field | Type | Meaning |
|---|---|---|
| `applicationKey` | string, required | Application key from the ecowitt.net Private Center, sent as a query parameter. |
| `apiKey` | string, required | API key generated alongside it, sent as a query parameter. |
| `mac` | MAC address, required | Gateway MAC (`FF:FF:FF:FF:FF:FF`, from the ecowitt.net device list), normalized to uppercase. |
| `elevationM` | number, required | Gateway elevation in metres for sea-level pressure reduction (the barometer sits in the gateway, not the outdoor array). |
| `hasBattery` | boolean, default `true` | Declares `battery` for outdoor arrays that report supply volts (such as the WS90). |

The `real_time` payload includes neither coordinates nor a public device URL
(`pageUrl` has no vendor default), and fields are epoch-stamped so `timeZone`
is used for display only.

Pass the entry in `stations` to `createStationFeedHandler` (see
[Getting started](/docs/station/getting-started/)):

```ts
import type { StationConfigInput } from "@azohra/meteo.station/server";

export const yard: StationConfigInput = {
  vendor: "ecowitt",
  id: "yard",
  name: "Home Yard",
  applicationKey: process.env.ECOWITT_APPLICATION_KEY!, // ecowitt.net Private Center
  apiKey: process.env.ECOWITT_API_KEY!,
  mac: "FF:FF:FF:FF:FF:FF", // gateway MAC from the device list
  elevationM: 1000, // gateway elevation, required for pressure reduction
};
```

## Capabilities

`{ gustLull: true, temperature: true, conditions: true, history: true, battery: hasBattery }`
(`live` and `recentSummaries` are undeclared and read as `false` per
[evolution rules](/docs/station/wire-contract/#evolution-rules)).

Ecowitt reports gusts without lulls, so `windLullMps` is always `null` while
`gustLull` stays `true`. `conditions` includes humidity, dew point, pressure,
rain, solar radiation, and UV. Full feed loads fetch native 5-minute cloud
history in parallel with `real_time`, and `/history` queries pull from
`/api/v3/device/history` (`loadEcowittHistory` / `parseEcowittHistory`),
selecting the coarsest native cycle (`5min`, `30min`, `4hour`, or `1day`) at or
below the requested period and aggregating intermediate periods cleanly. You
can also attach a `StationArchive` (fed by polling or `parseEcowittPush`
webhooks) for local history and `/climatology`. `samplingWindowSeconds` is
`null` (the cloud does not document its wind averaging window), and
`recommendedPollSeconds` is 60 to match the gateway upload interval. See
[What your hardware shows](/docs/station/what-your-hardware-shows/) for how
each flag affects rendered components.

## Endpoint and the credential-free cache key

`GET https://api.ecowitt.net/api/v3/device/real_time` passes
`application_key`, `api_key`, `mac`, a `call_back` listing only the needed
field groups, and SI unit ids (°C, hPa, m/s, mm, W/m²) so no unit conversion
is required. Pass `realTimeUrl` to the direct adapter to override the base URL
for tests and proxies.

Responses cache for 60 s under `ecowitt/<MAC>`, keeping credentials out of
shared caches. Multi-tenant hosts should review
[the cache trust model](/docs/station/adapters/#the-cache-trust-model).

## What the adapter guards

- **API error envelopes:** Ecowitt returns HTTP 200 even on errors. Non-zero
  `code` values throw with Ecowitt's code and message: busy/over-limit codes
  (−1, 45001) map to `rate_limited`, and other errors map to `upstream_error`.
- **Stale devices:** `real_time` serves reports only from the last two hours;
  a success envelope missing the wind group indicates an offline device and
  degrades as `not_reporting`.
- **Parsing and timestamps:** String-encoded numeric fields must parse to
  finite numbers, and `observedAt` uses the wind field's epoch rather than the
  envelope timestamp.
- **Wind:** Speeds validate within 0–140 m/s; direction validates 0–360° and
  normalizes (`null` when calm).
- **Rain sensors:** Prefers the piezo group (`rainfall_piezo`, used by WS90)
  and falls back to tipping-bucket (`rainfall`).
- **Pressure and air fields:** Reduces the gateway's absolute pressure via
  `seaLevelPressureHpa` using `elevationM` and current temperature rather than
  trusting the user-calibrated `relative` offset. Validates humidity 0–100,
  non-negative rain/solar/UV, and positive battery voltage. Leaves
  `windChillC: null` because `outdoor.feels_like` is a blended comfort index
  rather than wind chill.
