---
title: The client data layer
description: "The framework-free polling loop and station stores that every binding uses: poller behaviour, cadence rules, the merge clock rule, and display resolution."
---

`@azohra/meteo.station/client` provides the framework-free polling loop and
stores shared by both the [React](/docs/station/react/) and
[custom-elements](/docs/station/elements/) bindings, as well as any custom
binding you write. You can import it in SSR or Node tests; network loops run
only against a live `fetch`.

If you use the React or custom-elements bindings directly, you do not need to
call this subpath yourself.

## The mount base

Every entry point takes the **mount base** where `createStationFeedHandler` is
mounted (for example `"/api/wind"`) and derives routes with `feedEndpoint(base)`,
`currentEndpoint(base, stationId)`, and `liveEndpoint(base, stationId)` (from
`@azohra/meteo.station`).

## The poller

`createJsonPoller(url, { parse, intervalMsFor, fetchInit?, initial? })`
returns a store exposing `getSnapshot()`, `subscribe(listener)`, `start()`,
`stop()`, and `refresh()`. `getSnapshot()` preserves referential identity
until state changes.

- **Visibility-gated:** Hidden tabs pause ticks and refetch immediately on
  becoming visible (environments without `document` count as visible).
- **No overlapping requests:** Slow responses never stack a second fetch, and
  each request aborts after 15 s so a stalled upstream cannot stall the loop.
- **Cadence from the feed:** The first interval starts after the first
  response settles, using the document's advised cadence instead of a
  pre-data default.
- **Stale-on-error with structured errors:** Failed or invalid responses keep
  the last validated document and record either `{ kind: "network", status? }`
  or `{ kind: "contract", cause? }` (with the zod or JSON syntax error).
- **Seeded initial state:** Passing `initial` (such as SSR-fetched data)
  populates state before the first fetch without skipping that first poll.
- **`fetchInit` and URL changes:** Pass an object or function for headers,
  credentials, or cache mode; the poller's abort signal always takes
  precedence. Changing `url` creates a fresh unseeded poller so stale data is
  never served under a new address.

## The stores

- **`createStationFeedStore(base, { pollSeconds?, fetchInit?, initial? })`**
  polls `/feed`, using `pollSeconds`, else the fastest
  `recommendedPollSeconds` in the last feed, else 60 s.
- **`createStationCurrentStore(base, stationId, { pollSeconds?, fetchInit?,
  initial? })`** polls `/current`, using `pollSeconds`, else the station's
  `recommendedPollSeconds`, else 15 s.
- **`createStationStore(base, stationId, options)`** runs both and folds them
  via `mergeCurrent` (or replaces the `/current` leg with the live store when
  `live: true`). Under the **clock rule**, `receivedAtMs` advances to the
  current response's timestamp only when the merge applies; if the station is
  unavailable or absent from the feed, the feed's timestamp stays so an
  unavailable station does not inherit a fresher timestamp. Feed errors take
  precedence over `/current` errors, and `refresh()` refreshes both legs.

For custom store composition, `@azohra/meteo.station` exports
`foldCurrent(feed, feedReceivedAtMs, current, currentReceivedAtMs)`. If the
feed marks a station `not_reporting`, an older `/current` response cannot
reinstate its previous reading.

## The live store

`createStationLiveStore(base, stationId, { fetchInit?, windowSeconds? })`
subscribes to `/live` and folds
[SSE frames](/docs/station/wire-contract/#the-documents) into
`{ status, station, samples, servedAt, receivedAtMs, error }`:

- `status` is `"connecting" | "open" | "backoff" | "stopped"`.
- `station` seeds from `init`, updates in place from `reading`, and replaces
  `recentSummaries` whole on `summaries`.
- `samples` keeps a rolling window (default 600 s), oldest first and
  deduplicated by `observedAt` across reconnects. `sampleIntervalSeconds`
  stays `null` until a samples-bearing frame arrives.

Transport handling is built in:

- **Exponential backoff:** Terminal `unavailable` frames, closes, contract
  errors, and network failures reconnect with full-jitter backoff from 1 s to
  30 s (reset on `init`), keeping the last station snapshot so its freshness
  badge continues to age.
- **Watchdog and visibility:** An idle watchdog aborts and reconnects after
  60 s without a frame (including connect); hidden tabs disconnect and
  reconnect on visibility, letting the new `init` frame refill the ring.

`liveSnapshotToCurrent(snapshot)` converts a live snapshot into a
`StationCurrent` for `foldCurrent` (used internally when `live: true`).

For rendering live samples, use
[`WindSampleStrip`](/docs/station/react/#components) or build custom charts
with the sample-geometry helpers exported from `@azohra/meteo.station`:
`sampleRuns` (splitting at gaps of 2.5 intervals), `sampleScales`,
`samplePoints`, `sampleMeanDirectionDeg`, `thinSampleVanes`, `samplesSummary`,
and `measuredChartWidth`.

## Slicing history

Six pure functions on `@azohra/meteo.station` filter or reshape already
fetched `HistoryPoint` arrays without another request:

```ts
import {
  METEOROLOGICAL_SEASON_MONTHS, // { winter, spring, summer, fall }: number[] (1-12)
  filterByMonth,                // (points, months, utcOffsetMinutes?) => HistoryPoint[]
  filterByTimeOfDay,            // (points, fromMinute, toMinute, utcOffsetMinutes?) => HistoryPoint[]
  dailyPattern,                 // (points, { slotMinutes?, utcOffsetMinutes? }) => DailyPatternSlot[]
} from "@azohra/meteo.station";
```

In `filterByTimeOfDay`, `fromMinute > toMinute` wraps across midnight. Both
filters and `dailyPattern` take a fixed UTC offset in minutes (default `0`,
UTC) to match standard-time bucketing with no DST shift.

Three additional helpers back `WindHistoryChart`'s `windowHours` and
`compareOffsetDays` props:

```ts
import {
  windowPoints,       // (points, hours: number | undefined) => ReadonlyArray<HistoryPoint>
  compareWindow,      // (points, offsetDays, windowHours?) => HistoryPoint[] | null
  compareTracePoints, // (comparePoints, scales, offsetDays) => string (shifted onto the current chart's x-axis)
} from "@azohra/meteo.station";
```

`compareWindow` returns `null` unless the matched span's edges fall within one
gap-scaled sample period of the requested window, preventing partial two-point
overlay traces.

## Browsing the archive with an injected fetcher

To browse months of history, inject any fetcher matching
`StationHistoryFetcher`
(`({ fromMs, toMs, periodMinutes }) => Promise<StationHistory | null>`):

```ts
import {
  createStationHistoryStore, // (fetcher, { maxWindows? }) => window-keyed LRU
  stationHistoryFetcher,     // (base, stationId, fetchInit?) => StationHistoryFetcher
} from "@azohra/meteo.station/client";
import type { StationHistoryFetcher } from "@azohra/meteo.station/client";
```

`stationHistoryFetcher` targets the handler's
[`/history` route](/docs/station/wire-contract/#the-http-protocol); hosts with
custom backends or auth proxies pass their own function directly.
`createStationHistoryStore` caches successful windows in an LRU, coalesces
in-flight requests for the same window, and leaves failures uncached so later
requests retry.

Because the library ships no archive pager UI, date-window helpers are
exported alongside the store: `archivePeriodFor` (vendor resolution ladder),
`archiveDayWindow` / `archiveDayValue` / `archiveDayStep` (local calendar-day
stepping), and `archiveTrailingWindow` ("today"). Pass returned points to
[`WindHistoryChart`](/docs/station/react/#components).

## Display resolution — shared across bindings

`resolveDisplay(defaults, props)` on `@azohra/meteo.station` resolves ambient
defaults consistently across bindings:

- `strings`, `unit` (default `"kmh"`), and `formatTime`: explicit prop →
  ambient default → package default.
- `thresholds` (no package default; ungraded when absent) follows a three-way
  rule: `undefined` inherits ambient thresholds, a value overrides them, and
  `null` opts the component out of grading.

`resolveStation(feed, stationId)` resolves per-station inputs in order:
explicit `station` → `stationId` in the ambient feed → `feed.primaryStationId`
→ `stations[0]`. An unmatched `stationId` never falls back; `requireResolved`
throws a wiring error naming the binding's provider.

## Freshness between polls

Freshness follows the wire contract's
[servedAt anchor](/docs/station/wire-contract/#freshness-the-servedat-anchor)
via `freshness()`. Bindings re-evaluate every `FRESHNESS_REEVALUATE_MS`
(30 s), so a station that stops reporting moves from `live` to `aging` to
`stale` between polls. To keep SSR and hydration aligned, initial renders
evaluate against `receivedAtMs` rather than `Date.now()`, switching to the
live clock after mount.

## Strings and formatting

Every displayed string and geometric path comes from the isomorphic root
`@azohra/meteo.station` so React and custom elements render byte-identical
output:

- **Strings:** `defaultStrings`, `resolveStrings`, `mergeStringOverrides`,
  `localeFormatTime`.
- **Formatters:** `roundSpeed`, `optionalSpeed`, one-decimal temperature,
  `updatedAtText`, `summaryEntries`, `directionCell`.
- **Air-conditions formatters:** `airSummary`, `lastStrikeWords`, `airRows`.
- **Instrument geometry:** `DIAL_*`, `ROSE_*`, and sparkline helpers
  (`historyRuns`, `bandStrips`, scales), returning coordinates and path
  strings only.

## Stability

The package is pre-1.0. The poller and store behaviour is stable. Pin a minor
version if you rely on anything beyond them.
