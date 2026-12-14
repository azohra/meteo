---
title: OpenWindMap
description: "The OpenWindMap (Pioupiou) adapter: numeric station id, unauthenticated live and archive endpoints, optional barometer reduction, and pressure trend."
---

OpenWindMap (Pioupiou) stations publish public wind telemetry through
`api.pioupiou.fr`. This adapter reads the live-with-meta and archive endpoints
and normalizes them into [wire documents](/docs/station/wire-contract/).

## Configuration

`vendor: "openwindmap"` selects this adapter
(`openwindmapStationConfigSchema` on `@azohra/meteo.station/server`).
Alongside the
[shared station fields](/docs/station/adapters/#shared-station-fields), it
takes:

| Field | Type | Meaning |
|---|---|---|
| `stationId` | positive integer, required | Numeric Pioupiou / OpenWindMap station id. Sets the default `pageUrl` (`https://www.openwindmap.org/PP<stationId>`). |
| `hasPressure` | boolean, default `false` | Declares `conditions` for stations carrying a barometer. Pair with `elevationM` for sea-level pressure reduction. |

Payload `location.latitude` and `location.longitude` fill coordinates omitted
from config; configured coordinates take precedence. Observations carry ISO
timestamps, so `timeZone` is used for display only.

Pass the entry in `stations` to `createStationFeedHandler` (see
[Getting started](/docs/station/getting-started/)):

```ts
import type { StationConfigInput } from "@azohra/meteo.station/server";

export const col: StationConfigInput = {
  vendor: "openwindmap",
  id: "col",
  name: "Col de la Forclaz",
  stationId: 512,
  timeZone: "Europe/Paris",
};
```

## Capabilities

`{ gustLull: true, temperature: false, conditions: hasPressure, history: true }`
(`live`, `battery`, and `recentSummaries` are undeclared and read as `false`
per [evolution rules](/docs/station/wire-contract/#evolution-rules)).

Pioupiou stations report wind without air temperature, so `temperature` is
always `false`. `samplingWindowSeconds` is 240 (4-minute reporting window) and
`recommendedPollSeconds` is 120. See
[What your hardware shows](/docs/station/what-your-hardware-shows/) for how
each flag maps to UI surfaces.

## Endpoints

Both endpoints are unauthenticated and identify themselves with the configured
[User-Agent](/docs/station/adapters/#environment-injection):

- **Live:** `GET https://api.pioupiou.fr/v1/live-with-meta/<stationId>` caches
  for 60 s under `openwindmap/live/<stationId>`.
- **Archive:** `GET https://api.pioupiou.fr/v1/archive/<stationId>?start=…&stop=…`
  aligns requests to UTC day boundaries and caches under
  `openwindmap/archive/<stationId>/<fromDay>-<toDay>` for 6 hours on past days
  and 5 minutes on the current day. Full feed loads fetch live and archive in
  parallel; `/history` queries use `loadOpenWindMapHistory` and aggregate
  coarser periods through `aggregateArchivePoints`.

Pass `liveUrl` or `archiveUrl` to the direct adapter functions to override
endpoints for tests and proxies.

## What the adapter guards

- **Identity and offline state:** Rejects mismatched station ids. Stations with
  `status.state === "off"`, missing wind measurements, or readings older than
  `historyHours` return `not_reporting`.
- **Units and bounds:** Speeds arrive in km/h and validate within 0-140 m/s
  after conversion; headings validate 0-360° and normalize (`null` when calm).
- **Partial failure handling:** Archive fetch failures during full loads log an
  error and serve `history: null` while keeping the live reading `ok`.
- **Pressure and cadence:** When `hasPressure` is `true`, reduces station
  pressure via `seaLevelPressureHpa` using `elevationM` and derives
  `pressureTrend` from the archive series. Infers `periodMinutes` from observed
  sample spacing (default 12 min).
