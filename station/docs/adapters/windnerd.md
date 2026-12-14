---
title: WindNerd
description: "The WindNerd adapter: station key and location id, the temperature, pressure, and battery flags, the records and live endpoints, and the m/s series it validates."
---

WindNerd stations report to [windnerd.net](https://windnerd.net). The adapter
reads the public records API and live SSE stream behind each station page and
normalizes the m/s series into
[wire documents](/docs/station/wire-contract/).

## Configuration

`vendor: "windnerd"` selects this adapter (`windnerdStationConfigSchema` on
`@azohra/meteo.station/server`). Alongside the
[shared station fields](/docs/station/adapters/#shared-station-fields), it
takes:

| Field | Type | Meaning |
|---|---|---|
| `stationKey` | string, required | Station key (`bluff-launch`) or full page URL (`https://windnerd.net/<en\|fr\|de\|it\|es>/bluff-launch`), normalized to the key. Sets the default `pageUrl` (`https://windnerd.net/en/<stationKey>`). |
| `locationId` | positive integer, required | Numeric location id queried against the records API (distinct from `stationKey`). |
| `hasTemperature` | boolean, default `true` | Declares `temperature`. When `false`, the adapter tolerates absent temperature series and keeps `temperatureC` `null`. |
| `hasPressure` | boolean, default `false` | Declares `conditions` and requires `elevationM`. |
| `hasBattery` | boolean, default `false` | Declares `battery` (supported on OnSpot units). When `false`, `telemetry` stays `null`. |
| `elevationM` | number, optional | Sensor elevation in metres (not launch elevation). Required when `hasPressure: true` for sea-level pressure reduction. |

The records API stamps UTC instants, so `timeZone` is used for display only.

Pass the entry in `stations` to `createStationFeedHandler` (see
[Getting started](/docs/station/getting-started/)):

```ts
import type { StationConfigInput } from "@azohra/meteo.station/server";

export const bluff: StationConfigInput = {
  vendor: "windnerd",
  id: "bluff",
  name: "Bluff Launch",
  stationKey: "bluff-launch", // or "https://windnerd.net/en/bluff-launch"
  locationId: 8675,
  hasPressure: true,
  elevationM: 1180, // sensor elevation, required when hasPressure is true
  timeZone: "America/Vancouver",
};
```

## Capabilities

`{ gustLull: true, temperature: hasTemperature, conditions: hasPressure,
history: true, live: true, battery: hasBattery, recentSummaries: true }`.

`gustLull`, `history`, `live`, and `recentSummaries` are always declared
because the records API and live stream provide them for every WindNerd
station. `temperature`, `conditions`, and `battery` come from config rather
than payload values ([the rulebook](/docs/station/adapters/#the-rulebook)).
Full loads advertise `samplingWindowSeconds: 60` and `recommendedPollSeconds:
60` (one-minute records); `mode: "current"` loads served from the live stream
advertise `recommendedPollSeconds: 15`. See
[What your hardware shows](/docs/station/what-your-hardware-shows/) for how
each capability maps to UI surfaces.

## Endpoints

Both endpoints are unauthenticated; requests send the configured
[User-Agent](/docs/station/adapters/#environment-injection).

- **Records:** `GET https://windnerd.net/api/records?location_id=…&from=…&to=…&period=…`
  supplies the m/s series for full loads (6-hour history by default, with the
  last point as the current reading). Responses cache for 60 s at period 1 and
  900 s at aggregate periods under
  `windnerd/<locationId>/<historyHours>/<periodMinutes>`.
- **Live SSE:** `GET https://windnerd.net/api/live-url/<stationKey>` opens
  with an `INIT` frame (digest plus a ~10-minute ring of 3-second samples),
  then sends `WIND_SAMPLES` and `LAST_DIGEST` frames once per minute with
  keepalive pings between. Samples have 3-second spacing but arrive in
  one-minute batches.

The adapter uses the live endpoint in two modes:

- **`mode: "current"`** reads the `INIT` frame and closes the connection. The
  digest fills `reading` and `telemetry`, the sample ring fills `samples`, and
  the digest's ten 1-minute and twelve 5-minute step blocks fill
  `recentSummaries` (`history` is `null`). The `INIT` frame caches for 15 s
  under `windnerd/live/<locationId>`. If the live connect fails, current mode
  logs the failure and falls back to the records endpoint.
- **`openWindnerdLive(config, options)`** translates upstream events into
  [`StationLiveFrame`](/docs/station/wire-contract/#the-documents) messages
  for `/live` or a custom transport. Connect failures reject before the stream
  opens; mid-stream failures emit a terminal `unavailable` frame
  (`contract_break` on invalid data, `upstream_error` on disconnect, `timeout`
  after 75 s without a frame). Unknown upstream frame types are ignored. When
  a `not_reporting` station resumes, the first fresh digest triggers a new
  `init` frame. The server never reconnects; reconnect backoff lives in the
  [live store](/docs/station/client-data/#the-live-store).

### Direct-adapter options

Beyond `{ historyHours, mode, environment }`,
`loadWindnerdStation(config, options)` accepts:

| Option | Meaning |
|---|---|
| `recordPeriodMinutes` | Record period in minutes: `1` (default), `5`, `10`, `15`, `30`, `60`, `180`, or `360`. Other values return 404 upstream and throw before fetching. |
| `cacheTtlSeconds` | Overrides the 60 s (period 1) / 900 s (aggregate) cache TTL. |
| `recordsUrl` | Overrides the records endpoint (for tests and proxies). |
| `liveUrl` | Overrides the live endpoint base URL (for tests and proxies). |

`loadStationFeed` and `createStationFeedHandler` do not forward these options;
call `loadWindnerdStation` directly for coarse-period pulls and slice the
points with
[client data helpers](/docs/station/client-data/#slicing-history).

### Aggregate buckets follow local standard time

At aggregate periods, WindNerd aligns buckets to the station's local standard
time (`00:00`, `03:00`, `06:00`, …), so a station at UTC−08:00 arrives stamped
`08:00Z`, `11:00Z`, `14:00Z`, …. Each `date_utc` is the exact UTC instant of
its local boundary. The adapter ignores the response's `time_offset` column
(absent below period 180) and instead reads `standard_timeoffset` from the
live `INIT` location block (`standardUtcOffsetMinutes` via
`parseWindnerdLiveLocation`), which provides the fixed standard offset needed
for climatological bucketing.

### Location enrichment

The live `INIT` location block enriches station metadata on a best-effort
basis (errors never fail a load):

- `dir_ranges` maps to
  [`declaredFavorableDirections`](/docs/station/wire-contract/#the-documents)
  (opt-in data; components never read it automatically).
- `delay` maps to `broadcastDelaySeconds`.
- `altitude`, `timezone`, and `guessed_position` fill only fields omitted from
  config; config always takes precedence.

Current mode reads the block from the `INIT` frame it already fetched. Full
(records) mode reads it through a 6-hour cache under
`windnerd/location/<locationId>` (with a 15-minute negative cache on failure)
so routine feed polls avoid opening live connections.

## What the adapter guards

- **Units and bounds:** Speeds arrive in m/s (the vendor dashboard multiplies
  by 3.6 to display km/h) and are validated within 0–140 m/s for averages,
  gusts, lulls, and live samples; directions 0–360°; pressure 300–1100 hPa;
  battery voltage 0–100 V; and `standard_timeoffset` within −720…+840 minutes
  (out-of-range offsets become `null`).
- **Direction rules:** Calm readings and blowing readings whose vendor
  direction is `null` (sent by OnSpot firmware 0.2.0 for a missing or faulty
  vane) both emit `windDirectionDeg: null`.
- **Series consistency:** Mismatched column lengths or unparseable `date_utc`
  timestamps throw and degrade to `contract_break`.
- **Silent stations:** Zero records within the history window (6 hours by
  default) returns `not_reporting` in both records and live modes; an OnSpot
  on low battery uploads every 20 minutes, well inside that window. Empty
  archive queries return an empty point array normally.
- **Sensor lookback:** Current temperature and pressure take the newest
  non-null sample only if it lies within 15 minutes of the wind reading;
  older values report `null`.
- **Live digest selection:** Live readings prefer the latest complete minute's
  scalar average, gust, and lull over the digest's vector average to match the
  records API, and empty ring slots are skipped.
- **Pressure derivations:** Station pressure is reduced to sea level using
  `elevationM` and the co-timed temperature (`seaLevelPressureHpa`), and
  `pressureTendency` derives the trend from reduced history, using the same
  public helpers recommended for [custom adapters](/docs/station/adapters/#custom-adapters).
