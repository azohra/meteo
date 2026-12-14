---
title: METAR
description: "The Aviation Weather Center METAR adapter: 4-character ICAO code, unauthenticated JSON observations and history, knot-to-m/s conversion, and variable-wind handling."
---

The Aviation Weather Center publishes hourly and special surface observations
(METARs) for reporting aerodromes worldwide. This adapter queries
`aviationweather.gov` for JSON METAR observations and normalizes them into
[wire documents](/docs/station/wire-contract/).

## Configuration

`vendor: "metar"` selects this adapter (`metarStationConfigSchema` on
`@azohra/meteo.station/server`). Alongside the
[shared station fields](/docs/station/adapters/#shared-station-fields), it
takes:

| Field | Type | Meaning |
|---|---|---|
| `icao` | 4-character ICAO code, required | Aerodrome identifier (such as `"CYVR"` or `"KSEA"`), normalized to uppercase. Sets the default `pageUrl` (`https://aviationweather.gov/data/metar/?ids=<ICAO>`). |

Payload `lat`, `lon`, and `elev` fill coordinates and elevation omitted from
config; configured values take precedence. Observations carry Unix epoch
timestamps, so `timeZone` is used for display only.

Pass the entry in `stations` to `createStationFeedHandler` (see
[Getting started](/docs/station/getting-started/)):

```ts
import type { StationConfigInput } from "@azohra/meteo.station/server";

export const airport: StationConfigInput = {
  vendor: "metar",
  id: "cyvr",
  name: "Vancouver International",
  icao: "CYVR",
  timeZone: "America/Vancouver",
};
```

## Capabilities

`{ gustLull: true, temperature: true, conditions: true, history: true }`
(`live`, `battery`, and `recentSummaries` are undeclared and read as `false`
per [evolution rules](/docs/station/wire-contract/#evolution-rules)).

METARs report sustained wind and gusts without lulls, so `windLullMps` is
always `null` while `gustLull` stays `true`. `conditions` populates dew point,
sea-level pressure (`slp`, falling back to `altim`), and `pressureTrend`
derived from recent observations. `samplingWindowSeconds` is 120 (standard
2-minute aviation wind average) and `recommendedPollSeconds` is 300. See
[What your hardware shows](/docs/station/what-your-hardware-shows/) for how
each flag maps to UI surfaces.

## Endpoint

`GET https://aviationweather.gov/api/data/metar?ids=<ICAO>&format=json&hours=<n>`
is unauthenticated and sends the configured
[User-Agent](/docs/station/adapters/#environment-injection). Pass `apiUrl` to
`loadMetarStation` or `loadMetarHistory` to override the base URL for tests
and proxies.

Feed loads cache for 300 s under `metar/<ICAO>/<hours>` (`mode: "current"`
fetches 2 hours and strips `history`). `/history` queries align requests to UTC
day boundaries, cache under `metar/history/<ICAO>/<fromDay>-<toDay>` for
6 hours on past days and 5 minutes on the current day, and aggregate coarser
periods through `aggregateArchivePoints`.

## What the adapter guards

- **Units and bounds:** Wind speed (`wspd`) and gust (`wgst`) arrive in knots
  and convert via `speedToMps(value, "kt")` using the exact 1852 m nautical
  mile factor, validated within 0-140 m/s.
- **Variable and calm wind:** `"VRB"` (variable direction) and readings below
  the 0.5 m/s calm threshold emit `windDirectionDeg: null`. Numeric bearings
  validate 0-360° and normalize.
- **Ordering and cadence:** Filters entries to `icao`, deduplicates by
  observation timestamp, sorts ascending, and infers `periodMinutes` from
  observed spacing (default 60 min).
- **Empty responses:** Returns `not_reporting` when the aerodrome reports no
  recent observations.
- **Timestamps and air fields:** Prefers Unix `obsTime` and falls back to
  `reportTime` (preserving any existing UTC offset). Validates finite
  temperature and dew point and positive `slp`/`altim`.
