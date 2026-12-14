---
title: Holfuy
description: "The Holfuy adapter: station id and API password, credential-free caching, multi-point measurement envelopes, and StationArchive history."
---

Holfuy weather stations report telemetry through `api.holfuy.com`. This adapter
reads Holfuy's JSON live endpoint, validates speeds and sensor fields, and
normalizes them into a [wire document](/docs/station/wire-contract/).

## Configuration

`vendor: "holfuy"` selects this adapter (`holfuyStationConfigSchema` on
`@azohra/meteo.station/server`). Alongside the
[shared station fields](/docs/station/adapters/#shared-station-fields), it
takes:

| Field | Type | Meaning |
|---|---|---|
| `stationId` | positive integer, required | Numeric Holfuy station id. Sets the default `pageUrl` (`https://holfuy.com/en/weather/<stationId>`). |
| `password` | string, required | Holfuy API password, sent as the `pw` query parameter. |
| `hasTemperature` | boolean, default `true` | Declares `temperature`. When `false`, `temperatureC` stays `null`. |
| `hasConditions` | boolean, default `false` | Declares `conditions` for stations equipped with humidity or pressure sensors. |
| `hasBattery` | boolean, default `true` | Declares `battery` telemetry (`telemetry.batteryVoltage` in volts). |

Holfuy live responses include no station coordinates, so supply `latitude`,
`longitude`, `elevationM`, and `timeZone` in config when downstream views need
them.

Pass the entry in `stations` to `createStationFeedHandler` (see
[Getting started](/docs/station/getting-started/)):

```ts
import type { StationConfigInput } from "@azohra/meteo.station/server";

export const niesen: StationConfigInput = {
  vendor: "holfuy",
  id: "niesen",
  name: "Niesen Launch",
  stationId: 123,
  password: process.env.HOLFUY_PASSWORD!,
  elevationM: 2362,
};
```

## Capabilities

`{ gustLull: true, temperature: hasTemperature, conditions: hasConditions,
history: archive != null, battery: hasBattery }` (`live` and `recentSummaries`
are undeclared and read as `false` per
[evolution rules](/docs/station/wire-contract/#evolution-rules)).

Attach a `StationArchive` to accumulate rolling feed history and enable
`/history` and `/climatology`. `samplingWindowSeconds` and
`recommendedPollSeconds` are both 60. See
[What your hardware shows](/docs/station/what-your-hardware-shows/) for how
each flag maps to UI surfaces.

## Endpoint and the credential-free cache key

`GET https://api.holfuy.com/live/?s=<stationId>&pw=<password>&m=JSON&tu=C&su=km/h&utc=`
requests metric JSON in UTC. Pass `liveUrl` to `loadHolfuyStation` to override
the base URL for tests and proxies.

Responses cache for 60 s under `holfuy/<stationId>`, keeping the password out
of shared caches. Multi-tenant hosts should review
[the cache trust model](/docs/station/adapters/#the-cache-trust-model).

## What the adapter guards

- **API error envelopes:** Non-empty `error` strings throw `UpstreamError`.
  Quota and limit messages map to `rate_limited`; other refusals map to
  `upstream_error`.
- **Single and batched envelopes:** Handles both single-station responses and
  `measurements[]` arrays, filtering to `stationId`, sorting measurements
  chronologically before picking the newest reading, and inferring
  `periodMinutes` when multiple points arrive.
- **Units and timestamps:** Reads `wind.unit` (`km/h`, `m/s`, `kt`/`knots`,
  `mph`) and converts to m/s, validating within 0-140 m/s. Parses `dateTime`
  with existing offsets or UTC fallback and falls back to `secondsBack` when
  needed.
- **Stale and silent stations:** Responses missing `wind.speed` or older than
  `historyHours` return `not_reporting`.
- **Direction and sensors:** Validates direction 0-360° (`null` when calm),
  humidity 0-100%, positive pressure, and positive battery voltage.
