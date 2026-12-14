---
title: Campbell
description: "The Campbell Scientific adapter: logger web-API config, pinned field contracts, naive-local-time disambiguation across DST, and the split between current and history tables."
---

Campbell Scientific dataloggers expose a local web-service API
(`command=DataQuery`) with no vendor cloud. This adapter queries two logger
tables (a fast current table and an aggregate history table) and normalizes them
into a [wire document](/docs/station/wire-contract/).

## Configuration

`vendor: "campbell"` selects this adapter (`campbellStationConfigSchema` on
`@azohra/meteo.station/server`). Alongside the
[shared station fields](/docs/station/adapters/#shared-station-fields), it
takes:

| Field | Type | Meaning |
|---|---|---|
| `baseUrl` | http(s) URL, required | Logger web-service URL answering `?command=DataQuery`. |
| `source` | string, required | Data-source identifier (`LOGGER01:Wind Station`). The segment after the colon must match `station_name` in every table header. |
| `timeZone` | IANA zone, required | Zone used by the logger's naive local timestamps (required here; optional for other vendors). |
| `currentTable` | string, default `"I3Sec"` | Fast wind table supplying the current reading. |
| `historyTable` | string, default `"I5Min"` | Aggregate table supplying history, temperature, and wind chill. |
| `currentIntervalSeconds` | positive number, default `3` | Current-table interval, verified against the header and published as `samplingWindowSeconds`. |
| `historyPeriodMinutes` | positive number, default `5` | History-table interval, verified against the header and published as `history.periodMinutes`. |
| `currentCacheTtlSeconds` | number ≥ 3, default `15` | Cache TTL for the current table (the history table caches for 120 s). |
| `fields` | `CampbellFieldMap`, optional | Overrides column names, units, or field contracts (`current` and `history` tables) when a logger program differs from `CAMPBELL_FIELD_CONTRACTS`. |

Campbell has no vendor default for `pageUrl`; omitting it leaves `pageUrl:
null`.

Pass the entry in `stations` to `createStationFeedHandler` (see
[Getting started](/docs/station/getting-started/)):

```ts
import type { StationConfigInput } from "@azohra/meteo.station/server";

export const summit: StationConfigInput = {
  vendor: "campbell",
  id: "summit",
  name: "Summit Logger",
  baseUrl: "http://logger.example:30001/.",
  source: "LOGGER01:Wind Station",
  timeZone: "America/Vancouver",
  latitude: 49.5,
  longitude: -118.5,
};
```

## Capabilities

`{ gustLull: true, temperature: fields?.history?.temperature !== null, conditions: false, history: true }`
(`live`, `battery`, and `recentSummaries` are undeclared and read as `false`
per [evolution rules](/docs/station/wire-contract/#evolution-rules)).

The pinned table schemas provide wind, temperature (unless opted out with
`fields.history.temperature: null`), and wind chill without a barometer, so
`conditions` stays `false` ([the rulebook](/docs/station/adapters/#the-rulebook)).
`samplingWindowSeconds` equals `currentIntervalSeconds`, and
`recommendedPollSeconds` is `max(currentIntervalSeconds,
currentCacheTtlSeconds)`. See
[What your hardware shows](/docs/station/what-your-hardware-shows/) for how
these flags map to UI components.

## Endpoint

`GET <baseUrl>?command=DataQuery&uri=<source>.<table>&format=json&…` queries
the current table (`mode=most-recent`) and history table (`mode=backfill`) in
parallel. Requests send no credentials (network access control belongs to the
deployment) and identify themselves with the configured
[User-Agent](/docs/station/adapters/#environment-injection). Responses are
capped at 512 KiB and cached under
`campbell/<baseUrl>/<source>/<table>/<mode>/<period>/<order>` for
`currentCacheTtlSeconds` (default 15 s) on the current table and 120 s on the
history table.

## What the adapter guards

- **Configurable field contracts:** By default (`CAMPBELL_FIELD_CONTRACTS`),
  the current table expects `Wind_Speed` (Avg), `Wind_Lull` (Min), and
  `Wind_Gust` (Max) in `kilometers/hour`, plus `WindDir` (Smp) in `degrees`,
  and the history table expects `Temp`, `Wind_Chill` (`Deg C`), `WindDir`, and
  `WS_kph_Max`/`Avg`/`Min`. Pass `fields` (`CampbellFieldMap`) to adapt to a
  custom logger program while preserving strict contract validation. Any
  unexpected change in column name, process, type, or units throws so a
  reprogrammed logger degrades to `unavailable` rather than misreading columns.
- **Header checks and pagination:** Every response's `station_name` (after the
  colon in `source`), `table_name`, and record interval must match config, and
  `more` must be a boolean. When a history backfill returns `more: true`, the
  adapter follows up with `mode=since-record` (or `since-time` when record
  numbers are absent) to fetch subsequent pages.
- **CRBasic `NAN` scans:** A `"NAN"` or `null` cell in temperature, wind chill,
  gust, lull, or direction becomes `null` instead of discarding the table;
  history rows whose average wind speed is `"NAN"` are skipped cleanly.
- **DST disambiguation:** Naive local timestamps convert through `timeZone`.
  Across a fall-back hour, history points pick the instant strictly after the
  preceding point and the current reading picks the candidate nearest `now`;
  spring-forward gaps snap to the transition instant.
- **Clock-skew detection:** A current reading within 5 minutes of one hour off
  `now` logs a `clock_skew` warning. Loggers fixed to standard time year-round
  should use a fixed-offset zone such as `Etc/GMT+8` instead of a DST zone.
- **Partial failure handling:** Current and history tables fetch in parallel.
  A history failure logs an error and omits history, temperature, and wind
  chill while keeping the station `ok`; a current-table failure degrades the
  station.
- **Current-mode air values:** Because the current table holds wind only,
  `mode: "current"` reuses temperature and wind chill from the last full
  load's cache (120 s TTL) and reports `null` once expired.
- **Bounds:** Speeds validate within 0–500 km/h before converting to m/s;
  directions validate 0–360° and normalize (`null` when calm).
