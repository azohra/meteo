---
title: The wire contract
description: The document shapes, semantics, evolution rules, HTTP protocol, and freshness model that a station feed handler and its clients share.
---

This page defines the contract between a station feed handler and its
clients. The authoritative zod schema lives in
[`station/src/contract.ts`](https://github.com/azohra/meteo/blob/main/station/src/contract.ts)
and is exported from `@azohra/meteo.station`; generated JSON Schema and
annotated examples ship in
[`schema/`](https://github.com/azohra/meteo/tree/main/station/schema).

## The documents

`StationFeed` is `{ schemaVersion, servedAt, primaryStationId, stations[] }`.
Each station entry is discriminated on `status` and includes its identity and
declared capabilities in both variants:

- **`status: "ok"`** includes a `reading` (windowed average, gust/lull,
  direction, temperature, and optional extended `conditions`) plus `history`
  when available. Two optional blocks appear when the source supplies them:
  `telemetry` (device health, currently `batteryVoltage` in volts) and
  `samples` (`{ intervalSeconds, points }` of instantaneous `LiveSample`
  records).
- **`status: "unavailable"`** includes a machine-readable `reason` code with
  `reading: null` and `history: null`. The codes are
  [core's four upstream-failure codes](/docs/core/failures-and-schema/#the-failure-vocabulary)
  plus two station-specific values (`UNAVAILABLE_REASONS` in `contract.ts`):
  `not_configured`, and `not_reporting` when the source responded with no
  recent records.

`StationCurrent` (`{ schemaVersion, servedAt, station }`) returns one station
with `history: null`, reusing the same station schema so clients share one
decoder.

`StationLiveFrame` is the JSON payload of each SSE `data` event on `/live`,
discriminated on `type`:

| Frame | Payload | Cadence |
|---|---|---|
| `init` | `{ schemaVersion, servedAt, station }`: station state with its sample ring when `ok` | On connect, and again when a `not_reporting` station resumes |
| `samples` | `{ stationId, samples }`: newest batch of instantaneous samples | As the source batches them |
| `reading` | `{ stationId, servedAt, reading, telemetry }`: refreshed reading | As the source digests |
| `summaries` | `{ stationId, servedAt, summaries }`: full set of source-maintained rolling step blocks | With each digest, when supported |
| `ping` | `{ servedAt }`: keepalive feeding the client's idle watchdog | ~20 s |
| `unavailable` | `{ stationId, reason }`: terminal failure; the stream closes after it | On failure |

This entry from
[`schema/example-feed.json`](https://github.com/azohra/meteo/blob/main/station/schema/example-feed.json)
shows the `unavailable` variant with identity and capabilities intact:

```json
{
  "id": "narrows",
  "name": "Gorge Narrows",
  "sourceLabel": "Campbell logger",
  "pageUrl": "https://example.com/stations/gorge-narrows",
  "latitude": 49.3,
  "longitude": -118.8,
  "timeZone": "America/Vancouver",
  "elevationM": 460,
  "capabilities": {
    "gustLull": true,
    "temperature": true,
    "conditions": false,
    "history": true
  },
  "samplingWindowSeconds": 3,
  "recommendedPollSeconds": 15,
  "status": "unavailable",
  "reason": "upstream_error",
  "reading": null,
  "history": null
}
```

The parse helpers `parseStationFeed(Json)`, `parseStationCurrent(Json)`, and
`parseStationLiveFrame(Json)` return the typed document or `null` without
throwing.

## Semantics

- **Declared capabilities:** Capabilities are declared from hardware config,
  not inferred from a response. A station without a thermometer declares
  `temperature: false`, while an offline thermometer reports `null`.
  Capabilities control which UI slots are rendered; an offline sensor keeps
  its slot and renders an absent value.
- **Absence is `null`, not zero:** Missing quantities are `null` (`windGustMps:
  null` means "not measured", not "0 m/s gust").
- **Calm has no direction:** Below the WMO calm threshold (0.5 m/s,
  `CALM_THRESHOLD_MPS`), `windDirectionDeg` is `null` because a stalled vane
  or thermal drift on a sonic sensor produces a spurious bearing; the measured
  speed is still reported. A `null` direction on a non-calm reading means the
  direction is unknown (for example, a missing or faulty vane) and must not be
  labelled as calm.
- **Dropouts are omitted records:** Gaps in `history.points` have no entries
  and are not zero-filled. `periodMinutes` is required on the wire because
  wind run, vane thinning, and gap detection depend on whether points are
  1-minute or 5-minute records.
- **Instantaneous samples vs period means:** `HistoryPoint.windAvgMps` is a
  period mean; `LiveSample.windMps` is a single anemometer sample. Separate
  types prevent mixing them; both follow the calm and dropout rules.
- **Device telemetry stays separate:** `batteryVoltage` lives in `telemetry`,
  gated by the `battery` capability, rather than inside `conditions`. When a
  declared battery sensor stops reporting, its value is `null`.
- **Declared favourable sectors are opt-in data:** `declaredFavorableDirections`
  on station metadata records what the upstream source publishes for the spot
  (`null` or absent means unknown; `[]` means explicitly none). Components do
  not read it automatically; pass it explicitly
  (`favorableDirections={declaredFavorableDirections(station) ?? ownArcs}`) so
  vendor metadata does not become an implicit site rating. The optional
  `broadcastDelaySeconds` records the source's own playback delay.
- **Pre-digested step blocks:** `recentSummaries` (gated by the
  `recentSummaries` capability) holds source-maintained rolling step windows
  as `HistoryPoint` arrays, oldest first, with empty steps omitted. Clients
  cannot derive these from the ~10-minute sample ring. The block is replaced
  as a unit so merges do not mix steps from different sources.
- **Optional per-period extremes and vector mean:** `windVectorAvgMps`,
  `temperatureMinC`/`temperatureMaxC`, and
  `seaLevelPressureMinHpa`/`seaLevelPressureMaxHpa` are additive and nullish
  (absent or `null` means not published). `windVectorAvgMps` is at most
  `windAvgMps` and is the proper input for further vector re-aggregation.
- **No UI prose on the wire:** Failures use machine reason codes and bearings
  use numeric degrees. Display labels, units, and colours belong to the
  client.
- **SI and conventional units:** Wind speeds are in m/s (converted for display
  with `convertSpeed`). Other quantities use °C, hPa, mm, km (lightning
  distance), W/m², and degrees.
- **Extended `conditions` block:** The `conditions` shape matches WeatherFlow
  (pressure-trend enum, one-hour lightning bucket, and station-local "today"
  totals) and the [Tempest adapter](/docs/station/adapters/tempest/) populates
  every field. Every field is nullable (`null` means not reported here); the
  station-level `conditions` capability gates whether the block is present.

## Evolution rules

These rules are normative and follow the same additive/breaking policy as
[Compatibility](/docs/compatibility/):

- Additive changes (such as new fields) do not bump `STATION_SCHEMA_VERSION`.
  New fields are nullable (with `null` matching prior absence), and schemas
  parse in strip mode so readers ignore unknown keys.
- New capability flags must be nullish (`null` or absent means undeclared /
  `false`) so existing documents remain valid.
- `STATION_SCHEMA_VERSION` bumps only when an existing field changes meaning,
  unit, or shape, or is removed; older readers reject the unrecognized version
  as intended.
- Because parsing strips unknown keys, parse-then-reserialize is lossy;
  proxies must forward response bodies verbatim.

## The HTTP protocol

A mounted handler serves five routes, suffix-matched by default or
exact-matched when `basePath` is set:

| Route | Document | Notes |
|---|---|---|
| `GET …/feed` | `StationFeed` | All stations plus history. `?hours=` narrows the window within `(0, maxHistoryHours]` (default 6); out-of-range values return 400, and valid values snap to quarter-hour steps. |
| `GET …/current?station=<id>` | `StationCurrent` | Single station, latest reading only (`history: null`). |
| `GET …/live?station=<id>` | `StationLiveFrame` stream | SSE (`text/event-stream`), one JSON frame per event. Ignores `?hours=`. |
| `GET …/history?station=<id>&from=<iso>&to=<iso>&period=<min>` | `StationHistory` | Requested archive window for pan/zoom. Returns 400 for an invalid window, unsupported period, or exceeded point budget; 404 if the vendor has no archive. Fully past windows cache for 6 hours because historical records can be deleted. |
| `GET …/climatology?station=<id>` | `StationClimatology` | [Multi-year cube](/docs/station/climatology/); returns 404 unless the host configured climatology speed thresholds. |

`/feed` and `/current` emit `Cache-Control` derived from upstream TTLs and a
weak `ETag` hashed over station content excluding `servedAt`, enabling 304
revalidation. A single failing station degrades to a reason code while the
rest of the feed still succeeds; the handler returns 500 only when it cannot
assemble a document at all.

`/live` disables caching (`Cache-Control: no-cache, no-store`, no ETag).
Pre-stream errors return JSON with an HTTP status: 400 when `?station=` is
missing, 404 for an unknown station or a vendor without live support, and 502
with `{ error, reason }` when the upstream connect fails. After the stream
opens, a failure emits a terminal `unavailable` frame and closes; clients
reconnect without SSE event IDs and resynchronize from the next `init` frame.
The handler does not multiplex upstream streams: each client holds one upstream
connection. Hosts serving many concurrent viewers should fan out in their own
infrastructure using `openWindnerdLive` or `openTempestLive` with
`encodeStationLiveSse`.

## Freshness: the servedAt anchor

Clients judge freshness against the server clock rather than the browser
clock. Each reading includes `observedAt`, each document includes `servedAt`,
and the client records `receivedAtMs` on arrival to compute:

```
age = (servedAt − observedAt) + (now − receivedAtMs)
```

A skewed client clock therefore cannot mark a live station stale or a stale
station live. `freshness()` in `@azohra/meteo.station` grades that age as
`"live" | "aging" | "stale"`, and `stationFreshnessThresholds()` scales the
cutoffs to each station's cadence (ten minutes of silence is normal for a
5-minute logger and broken for a 3-second feed).

![A reading is stamped by the station, served by the server, and received by a client whose clock is 4 minutes fast, and two same-clock differences of 15 s and 30 s add up to a 45 s age.](figures/freshness-clocks.svg)

Each station also advertises `recommendedPollSeconds`, matched to upstream
cache TTLs. See [polling etiquette](/docs/station/adapters/#polling-etiquette).
