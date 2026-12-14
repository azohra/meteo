---
title: Adapters
description: "How station hardware becomes wire documents: the shipped vendor adapters, custom adapters, defineStationAdapter, environment injection, caching, and polling etiquette."
---

An adapter converts one vendor's hardware feed into
[wire documents](/docs/station/wire-contract/). Each adapter has two parts:
`meta` declares identity and capabilities from configuration alone, and `load`
fetches the upstream payload, validates values in vendor units, and normalizes
them into SI wire fields.

![Built-in and custom vendor adapters normalize their upstreams into the Station wire contract that the feed handler and clients read, and a failing adapter becomes an unavailable station with a reason code.](figures/adapter-flow.svg)

## The shipped adapters

Seven vendor adapters are built in:

| Vendor | Hardware / feed | Key config fields |
|---|---|---|
| [WindNerd](/docs/station/adapters/windnerd/) | windnerd.net wind stations (with history, live stream, and climatology) | `stationKey`, `locationId` |
| [Tempest](/docs/station/adapters/tempest/) | WeatherFlow Tempest (REST current, device history, and 3 s Rapid Wind live WebSocket) | `stationId`, `token`, optional `deviceId` |
| [Campbell](/docs/station/adapters/campbell/) | Campbell Scientific loggers (configurable table and field contracts) | `baseUrl`, `source`, `timeZone`, optional `fields` |
| [Ecowitt](/docs/station/adapters/ecowitt/) | Ecowitt arrays behind a gateway (cloud real-time, cloud history, and gateway push parsing) | `applicationKey`, `apiKey`, `mac`, `elevationM` |
| [Holfuy](/docs/station/adapters/holfuy/) | Holfuy telemetry stations (`loadHolfuyStation`, `parseHolfuyLive`) | `stationId`, `password` |
| [OpenWindMap](/docs/station/adapters/openwindmap/) | OpenWindMap / Pioupiou stations (`loadOpenWindMapStation`, `loadOpenWindMapHistory`) | `stationId`, optional `hasPressure` |
| [METAR](/docs/station/adapters/metar/) | Aviation Weather Center METAR observations (`loadMetarStation`, `loadMetarHistory`) | `icao` (4-character airport code) |

[What your hardware shows](/docs/station/what-your-hardware-shows/) maps each
vendor's capability flags to the UI components they enable.

### Shared station fields

Every station config entry (built-in or custom) accepts these base fields and
mounts the same way inside `createStationFeedHandler({ stations: [...] })`
(see [Getting started](/docs/station/getting-started/) for mounting and
rendering):

| Field | Type | Meaning |
|---|---|---|
| `id` | string, required | Feed-local identifier used by `?station=` and `primaryStationId`. |
| `name` | string, required | Display name placed on the wire. |
| `latitude`, `longitude` | numbers, optional | Station coordinates placed on the wire. |
| `elevationM` | number, optional | Sensor elevation in metres (required by vendors that reduce station pressure to sea level). |
| `timeZone` | IANA zone, optional | Display time zone (required by Campbell for naive local timestamps). |
| `pageUrl` | http(s) URL, optional | Station page link (overrides a vendor default when one exists). |
| `archive` | `StationArchive`, optional | Pluggable persistence (`append`, `readRange`, optional `readAll`) giving polling or push-only stations rolling history, `/history`, and `/climatology`. `@azohra/meteo.station/server` exports `memoryStationArchive`, `serializeArchiveJsonl`, `parseArchiveJsonl`, `readingToArchiveSample`, and `buildArchiveClimatology`. |

## Custom adapters

Hardware without a built-in adapter plugs in via `vendor: "custom"`.

The physics helpers used by the built-in adapters are exported from
`@azohra/meteo.station` so custom adapters match them: `pressureTendency`
computes the pressure trend from recent history, and `seaLevelPressureHpa`
reduces station pressure to sea level.

<!-- meteo-doc-fence: ignore — toStation is the reader's own mapping; the fence shows the loader's shape -->
```ts
const stations = [{
  vendor: "custom", id: "ridge", name: "Ridge Sensor",
  latitude: 49.5, longitude: -117.5, timeZone: "America/Vancouver",
  async load({ environment, historyHours, mode, station }) {
    // `station` contains the normalized base fields from this config entry
    // (id, name, position, timeZone, pageUrl), so meta need not repeat them.
    const body = await environment.fetch("https://acme.example/latest");
    return toStation(station, await body.json()); // must return a valid Station
  },
}];
```

Returned documents are validated against the wire schema. An invalid return
degrades that station to `unavailable` (`contract_break`) without affecting
the rest of the feed. Thrown errors map through the built-in taxonomy:
`UpstreamError("…", "timeout")` surfaces as `timeout`, a network `TypeError`
surfaces as `upstream_error`, and unclassified throws surface as
`contract_break`.

## The plugin-factory pattern

A third-party vendor package can export a factory function that closes over
vendor options and returns a `StationConfigInput`:

<!-- meteo-doc-fence: ignore — a vendor-package sketch; toStation is the vendor's own mapping -->
```ts
// @acme/meteo-acmewind
import { emptyConditions, unavailableStation } from "@azohra/meteo.station";
import { fetchUpstreamText, type StationConfigInput } from "@azohra/meteo.station/server";

export function acmeStation(options: {
  id: string; name: string; deviceUrl: string; apiKey: string;
}): StationConfigInput {
  return {
    vendor: "custom", id: options.id, name: options.name,
    async load({ environment, historyHours, mode, station }) {
      const text = await fetchUpstreamText(environment, {
        url: `${options.deviceUrl}/latest`,
        headers: { Authorization: `Bearer ${options.apiKey}` },
        cacheKey: `acmewind/${options.deviceUrl}`, // upstream identity, never credentials
        cacheTtlSeconds: 30,
        subject: `AcmeWind ${options.deviceUrl}`,
      });
      return toStation(station, JSON.parse(text)); // vendor-specific mapping
    },
  };
}

// host app:
// stations: [acmeStation({ id: "ridge", name: "Ridge Sensor", deviceUrl: "…", apiKey: "…" })]
```

## defineStationAdapter

To reuse the same wrapper as the built-in adapters, build a loader with
`defineStationAdapter({ meta, load })` from `@azohra/meteo.station/server`.
It handles environment resolution, metadata assembly, error degradation,
logging, reason mapping, and `mode: "current"` history stripping, so `load`
can parse, validate, and throw freely.

## The rulebook

Every adapter, built-in or custom, follows these rules:

- **Degrade failures to `unavailable`:** Upstream or parse errors produce an
  `unavailable` station with a reason code rather than a stale or placeholder
  reading; anything thrown inside `load` degrades automatically.
- **Declare capabilities from config:** Set `capabilities` from known
  hardware configuration rather than inferring them from whichever fields
  appear in a payload.
- **Keep calm directionless and absence `null`:** Omit `windDirectionDeg`
  (`null`) below the WMO 0.5 m/s calm threshold while keeping the measured
  speed, and leave missing measurements `null` rather than zero (see
  [wire semantics](/docs/station/wire-contract/#semantics)).
- **Validate bounds in vendor units:** Check plausibility before converting
  (0–500 km/h for km/h upstreams, 0–140 m/s for m/s upstreams) so a faulty
  instrument degrades only its own station; the wire schema checks shape only.
- **Key caches by upstream identity:** Build cache keys from vendor plus
  endpoint or station id, excluding credentials and host-chosen labels.
- **Strip history in `current` mode:** Return `history: null` with metadata
  intact so clients reuse one decoder for both `/feed` and `/current`.

For stations with partial extended air sensors, start from
`emptyConditions()` in `@azohra/meteo.station` and spread measured fields over
it so unreported fields stay `null`.

## Environment injection

Adapters access external I/O only through `{ fetch, cache, logger, userAgent,
now }`. Text upstreams use `fetchUpstreamText` (4 s timeout, 512 KiB body
cap, HTTP 429 mapped to `rate_limited`). Streaming upstreams use
`fetchUpstreamStream`, which applies a 10 s deadline to response headers and
then relies on the caller's `signal` and an idle watchdog with no
whole-response timeout. Streams are never cached, so each caller opens its
own upstream connection.

- `cache`: a `FeedCache` instance. Supply KV- or Redis-backed storage across
  multiple isolates so they share one upstream poll. On Cloudflare Workers,
  `cache: workersCache()` uses `caches.default` and falls back to the default
  in-memory cache elsewhere.
- `logger`: defaults to `console.warn` / `console.error` for degradations;
  inject a custom logger or a no-op to redirect or silence it. Match alerting
  on the stable `LogEvent.code` (`"upstream_failure"`, `"config_invalid"`,
  `"clock_skew"`, …) rather than prose `message`.
- `userAgent`: overrides the default
  `azohra-meteo/0.1 (+https://meteo.azohra.com)`.
- `now`: injectable clock for tests and replay.

## The cache trust model

Without an injected `cache`, every handler and direct adapter call in the
process shares one bounded in-memory cache, and concurrent misses on the same
key coalesce into a single upstream request. Cache keys name only the upstream
resource and exclude credentials and host labels (for example,
[Tempest keys exclude the token](/docs/station/adapters/tempest/#endpoint-and-the-token-free-cache-key)), so
a request with an invalid token can still receive a cached payload fetched by
a valid token in the same process. Because payloads are identical per station,
that sharing is safe within a single trust domain; multi-tenant hosts that
isolate tenants or verify credentials on every request should inject a
separate cache per tenant.

## Polling etiquette

Responses advertise `recommendedPollSeconds` per station based on upstream
cache TTLs; polling faster only hits cache. For unofficial upstream APIs
such as [WindNerd's endpoints](/docs/station/adapters/windnerd/#endpoints),
validate every field strictly, degrade to `unavailable` on contract changes,
and send a descriptive `User-Agent`.
