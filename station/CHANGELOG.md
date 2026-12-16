# @azohra/meteo.station

## 0.10.2

### Patch Changes

- Speed up briefing and station chart rendering, interactive scrubbing, parcel derivation, contract parsing, and station archive/ingest paths:

  - `@azohra/meteo.briefing`: march meteogram field contours on the exact piecewise-linear time-kink grid with typed arrays, integer vertex keys, row culling, and bounded-error polyline simplification; preserve `#dataModel` and toolbar buttons across `<meteo-meteogram>` resizes and selection changes; add an analytic dry ascent leg in `parcelAscent` and lazy TI/RH sampling; bracket-cache UTC offsets in `day-window`, memoize `<meteo-briefing>` context, and resolve only the active hour on sounding/hodograph scrubs; add fast paths for `roundContract` and `parseSiteForecast`.
  - `@azohra/meteo.station`: collapse `gradedMeanTrace` into per-band `<path>` elements, binary-search pre-parsed timestamps in `nearestIndex`, and memoize static chart layers across hover updates in React and custom elements; replace O(N²) `memoryStationArchive.append` splicing with linear-time merge, parse archive timestamps once per record, bracket-cache DST offsets in Campbell `naiveLocalToIso`, and fold climatology without redundant date parsing.

## 0.10.1

### Patch Changes

- Fix responsive chart filling and scaling across interactive briefing and station views:

  - **briefing**: remove the 68 px column-width cap on interactive `Meteogram` and `<meteo-meteogram>` so short- and full-day charts fill their cards edge-to-edge and align with `MeteogramKey`, scale default Meteogram plot height and companion `Sounding` / `Hodograph` proportions cleanly with container width, make `CompareBoard` / `<meteo-compare-board>` expand and shrink responsively via `compareBoardLayout(widthPx)` instead of locking to 1012 px or CSS-squishing below it, move mobile horizontal scrolling and Hodograph centering into `briefing/styles.css`, raise sub-9 px strip and key text defaults for 1:1 readability, floor measured container widths to prevent subpixel overflow scrollbars, and recover `BriefingWidthObserver` synchronously when hidden tabs become visible.
  - **station**: recover `ChartWidthObserver` synchronously when a custom element mounted inside a hidden tab becomes visible before `ResizeObserver` fires.

## 0.10.0

### Minor Changes

- Visual polish, chart geometry, runtime/adapter reliability, and physics fixes across the platform:

  - **core**: add canonical `SpeedUnit` (`"kmh" | "kt" | "mph" | "mps"`), exact speed conversions (`convertSpeed`, `speedToMps`, `speedUnitLabel`, `isSpeedUnit`), and 16-point `compassDirection` helpers.
  - **briefing**: move Meteogram station observations into a dedicated Observed comparison lane; add full `light-dark()` WCAG AA chart tokens; enforce 1:1 intrinsic SVG sizing with tighter defaults; unify all five SVG renderers onto a single `SvgNode` tree; fix Hodograph caption/altitude collisions, Sounding trigger-label placement, CompareBoard clipping/ARIA, StrictMode `BriefingProvider` cleanup, controlled site/model syncing, selection-context isolation on hover, `BriefingStore` atomic run-stamp commits, `<meteo-forecast-deck src>` live support, and `<meteo-meteogram-key>`; fix Deardorff `w*` Exner elevation bias, exact analytical `usableLiftTopM`, signed cross-ridge `mountainWaveProfile`, `assessEveningGlassOff`, and subterranean level filtering; drop Zod from standalone display entrypoints; unify touch-safe UI copy in `strings.ts`.
  - **station**: adopt `@azohra/meteo.core` canonical `SpeedUnit` (`"kt"`) and `compassDirection`; fix Tempest full-day cache-key alignment and live stream cleanup/conditions, Ecowitt `ecowittCycleFor` resolution selection, Eastern-hemisphere `lastNightLowC`, WindNerd optional temperature, Campbell `NAN` wind scans and pagination, archive calm-weighted vector averaging, Holfuy/METAR timestamp parsing, and live-store tab-hide/404 handling; fix WindHistoryChart right-edge vane clipping, TrendChart right-edge tick anchor, WindDial direction ring paint order, WindRose/CompassFan label clearance, duplicate card freshness badges, sub-10-minute sample strip ticks, React 19 hook refs, keyboard chart inspection, and WCAG AA contrast.
  - **forecast**: add custom `geotiff` HTTP client with status-aware coastal ocean-tile 404 masking and timeouts, antimeridian `lon=180` wrapping, CI history `.index.json` seeding for O(1) appends, ECCC optional gust/CIN 404 isolation, monotonic `runs.json` CAS with HTTP 409 handling and jittered backoff, GOES `writtenSites` manifest hygiene and response-body cancellation, and bounded redirect following in `keepAliveFetch`.
  - **grib**: route sampled JPEG 2000 decodes directly through `decodeJ2kRegion`, guard `j2k-pool-core` synchronous `postMessage` failures and pre-ready exits, fix signed <=8-bit J2K decoding, decode signed WMO Template 4.0 surface values (`i32sm`), and validate `.idx` offsets.
  - **j2k**: prevent 32-bit shift overflow in DWT scratch growth, support `QCD` before `COD` and tile-part `QCD`, classify `Mb > 30` as `UnsupportedJ2kError`, reject illegal post-`0xFF` header bits, and validate codeblock slice bounds.

### Patch Changes

- Updated dependencies:
  - @azohra/meteo.core@0.5.0

## 0.9.0

### Minor Changes

- Remove the WindNerd-only lock-in across `/history`, `/live`, and `/climatology` with a pluggable `StationArchive` (`memoryStationArchive`, JSONL helpers, archive climatology), unlock Tempest device history/battery/WebSocket live streaming, Ecowitt history and GW1100/GW2000 push parsing, and configurable Campbell column mappings, and add Holfuy, OpenWindMap (Pioupiou), and METAR (NOAA AWC) adapters. Add `<meteo-wind-sample-strip>`, `<meteo-station-feed live>`, and a DOM-free scene SVG serializer. Fix the SVG-namespace bug on custom-element chart cursors, preserve mounted chart elements across card polls, stop infinite HTTP 404 live-store retries, age out stale pre-outage samples, fix DST history windows, and parallelize WindNerd climatology fetches with local-year alignment.

### Patch Changes

- Updated dependencies:
  - @azohra/meteo.core@0.4.0

## 0.8.1

### Patch Changes

- Align rendered UI copy with Canadian English and fix ARIA and pluralization bugs.

  - Use Canadian English (`Favourable`, `favourable`, `unfavourable`) in rendered labels and ARIA strings while keeping TypeScript property names unchanged.
  - Fix singular/plural formatting for station and sample counts, add a missing period in wind-rose ARIA text, avoid trailing `"at "` when a station name is empty in compass-fan and recent-summaries labels, and use a sentence-case, window-agnostic sparkline ARIA label.
  - Rename `air.rainMinutes` to `"Rain duration today"`, standardize `updated.hoursAgo` to `"h ago"`, and lowercase `toLabel` (`"to"`) to match `"avg"`.

## 0.8.0

### Minor Changes

- Handle what WindNerd stations now send, and what they stop sending.

  - Wind of unknown direction no longer takes a WindNerd station down. A null direction in the records, the live digest, the samples or the step blocks is carried as a null `windDirectionDeg`, and is never counted or labelled as calm. Roses, typical days, favorable shares and the climatology cube leave it out: in the cube it is in a cell's `sampleCount` only, so `sampleCount` may now exceed `calmCount` plus the sector counts. Rose frequencies and `DailyPatternSlot.sampleCount` now count only records they can use. A windy vane with no direction draws with `meteo-wind-vane-unknown`.
  - `not_reporting` joins `UNAVAILABLE_REASONS`. A WindNerd station with nothing recorded in the history window (6 hours by default) is now unavailable with this reason, instead of `contract_break` in the feed and a 0 m/s reading in current mode. `foldCurrent` does not bring back a reading served before the feed found the station silent. The live stream opens with an unavailable `init` for such a station and sends a second `init` when it reports. Code that maps every reason, such as a full `reasons` string set, needs the new one, and clients on an older version reject documents that carry it, so upgrade the client and server together.
  - Past WindNerd archive windows and closed climatology years cache for 6 hours instead of 30 days, and the `/history` route's past windows for 6 hours instead of a day, because a station's owner can now delete records.

## 0.7.2

### Patch Changes

- Trim the endpoint base's trailing slashes in linear time, so a base with a long run of slashes no longer stalls the page.

## 0.7.1

### Patch Changes

- Publish from CI with npm trusted publishing, so each release carries a provenance statement that links it to the commit and workflow that built it.

- Updated dependencies:
  - @azohra/meteo.core@0.3.2

## 0.7.0

### Minor Changes

- The shipped station JSON Schemas are regenerated with zod 4.6. Nullable fields are written as a type array (`"type": ["string", "null"]`) instead of an `anyOf` of single-type branches, and `stationclimatology`, `stationhistory` and `stationlive` move their root definition under `$defs` behind a root `$ref`. Both forms accept and reject the same documents, but tooling that reads the schema structure, such as a code generator, sees a different shape. The zod floor rises to `^4.6.7`, which fixes GHSA-mrhx-c7xc-m3w5.

### Patch Changes

- Updated dependencies:
  - @azohra/meteo.core@0.3.1

## 0.6.0

### Minor Changes

- 9e2e3ca: Two behavior fixes at the client seams, rendered markup unchanged. In live
  mode, `useStation`'s `refresh` now restarts the SSE stream for a fresh init
  frame (the hook wraps `createStationStore` instead of re-deriving it); it
  previously only re-kicked the pollers, so a live view could not force a
  reconnect. The live store now carries the sample cadence from the wire:
  `StationLiveSnapshot` gains `sampleIntervalSeconds` (the last samples-bearing
  frame's `intervalSeconds`, `null` until one has been seen), and
  `liveSnapshotToCurrent` stamps that value onto the rolling window instead of
  inventing WindNerd's 3 seconds — with no interval ever seen the samples block
  stays absent. Minor rather than patch for the new snapshot field.

### Patch Changes

- bee199b: The committed hero figures regain their vane stroke and band fill: the asset generator read `t.vane`/`t["band-fill"]` where the token short names are `wind-vane`/`wind-band-fill`, so both styles rendered as `undefined`. Fixture speeds now convert through core's `kmhToMps` (same spelling, same bits).
- 3974db8: fixtures: export LAUNCH_RIDGE_META and EXHIBIT_THRESHOLDS, giving the synthetic demo station's identity and wind grading one home. Ends the elevation disagreement between the committed hero figure (1180 m) and the live site exhibit (1245 m); 1245 m stands.
- Updated dependencies [c80493a]
  - @azohra/meteo.core@0.3.0

## 0.5.0

### Minor Changes

- dd2d65a: Fix narrow-width rendering and coverage units.
  
  - Chart label rows (compass letters, averages, time captions) now thin to fit the measured width instead of colliding; arrows always draw. `VaneCell.label`/`value` are now nullable, `vaneTicks` takes a label count, and the `dailyPatternCoverage` string takes a precomputed percent.
  - Climatology coverage was denominated in the producer's fed period and could read over 100%. The year ledger gains additive `coveredSlotCount`/`expectedSlotCount`; the percent is computed only from that pair and is withheld on documents without it.
  - `<meteo-station-strip>` wraps instead of clipping in narrow columns.

## 0.4.2

### Minor Changes

- b634597: Add favorable directions, climatology, history browsing, and live-detail components. All additive; schemaVersion stays 2.
  
  - `favorableDirections` joins the display resolution beside `thresholds` (same omitted/value/null trichotomy, no default). The rose and dial draw a verdict ring, vane rows and the `Direction` fragment tint by verdict, and the new `FavorableShare` / `<meteo-favorable-share>` reports the share of non-calm history inside the arcs. The wire gains `StationMeta.declaredFavorableDirections` (the vendor's own declaration, read via `declaredFavorableDirections(station)`; components never apply it as a default) and `broadcastDelaySeconds`.
  - New `StationClimatology` family: the station's whole record as (month, slot, sector) sums, bucketed in station standard time and binned with the consumer's thresholds, with a per-year coverage ledger. Served at `/climatology`, held by a fetch-once store, and re-summed client-side under month/season/slot filters without refetching (verified lossless against `windRose`/`dailyPattern`). `ClimatologyRose` stacks each wedge by speed band with coverage captions; `ClimatologyDailyPattern` draws the cube through the daily-pattern chart.
  - New `StationHistory` document on `/history` with the `StationHistoryFetcher` injection contract, a window-keyed LRU store, and paging math for hosts (`archivePeriodFor` over the vendor's resolution ladder, local calendar-day arithmetic, a trailing-day window). The library ships no archive UI component; hosts compose their own pager.
  - `recentSummaries` on the wire (the source's own 1-min/5-min step digests, a new capability key and `summaries` live frame) feeds the new `RecentSummaries` panels. `CompassFan` draws every sample of the rolling window by age around the needle. `AirExtremes` shows the last completed night's low (`lastNightLowC`, computed from solar events; without coordinates the tile is absent) and the 3 h pressure delta (`pressureDeltaHpa`, also available under `pressureTendency`). The wind chart gains a `nightShading` option using the station's coordinates.
  - WindNerd adapter: the live INIT location block enriches meta (config wins), records parsing reads `wind_avg_2D` and the temperature/pressure spreads onto `HistoryPoint` (`windVectorAvgMps`, min/max fields), the period catalogue widens to the verified `[1, 5, 10, 15, 30, 60, 180, 360]`, the retired `time_offset` column parsing is deleted (`WindnerdRecords` loses `utcOffsetMinutes`), and pre-station empty years parse. All verified against the live vendor.
  - `StationStrings` gains labels and aria sentences for the new surfaces. A hand-built full `StationStrings` object needs the new entries, which is what the minor bump covers. The component gallery grows from twelve sections to fourteen.

### Patch Changes

- Updated dependencies [b634597]
  - @azohra/meteo.core@0.2.0

## 0.3.1

### Patch Changes

- 6a3979f: Add the standalone connectivity contract and the Hologram loader. `stationConnectivitySchema` / `StationConnectivity` (root) model cellular backhaul health — online state, last connect, carrier, radio technology, SIM lifecycle, and billing-period data usage — for the operator's own routes, never the public station feed. `loadHologramConnectivity` (`/server`) reads one device from Hologram's REST API over the shared upstream transport (credential-free cache key, trial 300 s TTL, `UpstreamError` taxonomy) and normalizes Hologram's quirks: naive-UTC stamps, the all-zeros open-session sentinel, flat-rate plans declaring `data: 0`, and the vendor lifecycle words reduced to a neutral `sim.service` enum. There is no signal-strength field: cellular clouds do not expose RSSI, so consumers judge connection quality from radio technology plus session recency.

## 0.3.0

### Minor Changes

- d64846c: Add four exports first proven in a downstream consumer.
  
  - `historyMeanDirectionDeg` joins the root exports: the circular mean
    over a history window's blowing points — calm points and dead-vane
    nulls contribute nothing, an all-calm window stays null. It always
    existed in the geometry; only the root name was missing (core's
    `meanDirectionDeg` holds the unqualified name).
  - `COMPASS_POINTS` — the ordered 16-point compass list — ships from the
    root beside its `CompassPoint` type; no more deep import for the value.
  - `useMeasuredChartWidth` measures before first paint: a synchronous
    read in a layout effect (`useEffect` on the server) replaces the
    after-paint read that landed a frame late and visibly rescaled the
    chart, and zero-width measurements are ignored — a hidden container
    used to clamp to the guessed fallback width and rescale when shown;
    the hook now stays held (null) until the container is visible. The
    rule is unchanged: null until measured, the fallback width only where
    `ResizeObserver` is missing.
  - `workersCache()` on `@azohra/meteo.station/server`: a `FeedCache` over
    the ambient Cloudflare Workers `caches.default`, undefined off-platform
    so callers fall back to `memoryCache()`. Keys ride a synthetic host
    because the Workers cache refuses URLs with non-standard ports.

### Patch Changes

- b0e1d15: A fourth built-in vendor: Ecowitt. `vendor: "ecowitt"` reads the Ecowitt
  cloud's `real_time` endpoint for arrays behind a GW2000/GW3000-class
  gateway — the WS90 Wittboy and its siblings — and normalizes the latest
  report onto the wire.
  
  - The request pins SI unit ids (°C, hPa, m/s, mm, W/m²), so the adapter
    never converts vendor units; every payload value is validated as a
    finite number in those units.
  - Rain reads the piezo group a WS90 fills and falls back to a tipping
    bucket's; sea-level pressure is the adapter's own reduction of the
    gateway's absolute pressure through the configured elevation, never the
    user-calibrated `relative` value.
  - WS90 supply volts travel as battery telemetry, gated by the `hasBattery`
    config flag; lull and wind chill are not measured and stay null.
  - Cloud refusals arrive as HTTP 200 envelopes: non-zero codes degrade the
    station with Ecowitt's own code and message, the busy and over-limit
    codes as `rate_limited`.
  
  Exports: `ecowittStationConfigSchema`, `loadEcowittStation`,
  `parseEcowittRealTime`, and the `EcowittStationConfig`,
  `EcowittAdapterOptions`, `EcowittObservation` types on
  `@azohra/meteo.station/server`.

## 0.2.0

### Minor Changes

- 8a22dc1: Add the live sample strip and publish the chart-width measuring rule.
  
  - New `WindSampleStrip` on `/react`: the same frame, grid, compass-letter and avg vane rows, edge-anchored ticks, and pin-by-timestamp inspector as the history chart, over the rolling sample window. Samples only: instants stay ungraded, a dropout breaks the trace into runs, and a one-sample run draws as a dot (`meteo-sample-*` classes, riding the existing tokens).
  - New `useMeasuredChartWidth(ref)` on `/react`, and `measuredChartWidth`, `tickAnchor`, `TickAnchor`, and `CHART_FALLBACK_WIDTH` on the root: the measure-before-framing rule the built-in charts follow, for hosts composing their own strips. Build the frame at a measured pixel width; a fixed viewBox stretched by CSS magnifies every label and stroke.
  - New `Readout` atom on `/react` (with the `ReadoutPart` type): the charts' inspection `<output>` idiom, with a bold lead, a text or wind-arrow tail, and aria-live polite at rest, off while previewing.
  - `StationStrings` gains `noSamples` and `aria.sampleStrip`. Overrides are unaffected; a hand-built full `StationStrings` object needs the two new entries, hence the minor bump.

## 0.1.3

### Patch Changes

- 0c456ff: Composition primitives for the live sample window: `sampleRuns` (gap-split
  at the history chart's 2.5-interval tolerance), `sampleScales`,
  `samplePoints`, `sampleMeanDirectionDeg`, `thinSampleVanes`, and
  `samplesSummary`. They mirror the history machinery and return the shared
  `ChartScales` and `Vane` shapes, so `chartFrame`, `vanePath`, and
  `vaneTicks` draw a 3-second sample strip exactly as they draw the six-hour
  chart — hosts compose their own strip rather than mounting a component.
  `nearestIndex` widens to the instant alone (`{ observedAt }`), so the same
  cursor math inspects history points and live samples alike.

## 0.1.2

### Patch Changes

- Add the WindNerd live arm: `windnerd.net/api/live-url/<stationKey>` (SSE),
  alongside the existing records endpoint.
  
  Units fix: every WindNerd speed — records series, digest blocks, live
  samples — is m/s, not km/h; the vendor's own dashboard multiplies by 3.6
  for display (verified 2026-08-14 against location 240's hourly table). The
  adapter previously divided by 3.6, serving every wind reading and history
  point 3.6× low. Plausibility bounds move to 0–140 m/s and the parsed-record
  fields rename to `averageSpeedMps`/`gustSpeedMps`/`lullSpeedMps`.
  Current mode now reads the stream's INIT frame and hangs up — fresher
  reading, the 3-second sample ring, and battery telemetry, cached 15 s with
  records as the fallback — while full mode and history stay on records.
  
  Additive wire contract (schemaVersion stays 2): `LiveSample`/`LiveSamples`
  (instantaneous samples, distinct from `HistoryPoint` period means),
  `telemetry.batteryVoltage` (device health beside the reading, never inside
  `conditions`), nullish `live` and `battery` capability keys, ok-arm
  `samples`/`telemetry` blocks, and the `StationLiveFrame` union
  (`init`/`samples`/`reading`/`ping`/`unavailable`) with
  `parseStationLiveFrame(Json)` and a `stationlive.schema.json` artifact.
  WindNerd config grows `hasBattery` (default false — OnSpot hardware).
  
  New surfaces: `openWindnerdLive` / `openStationLive` (one call, one upstream
  connection; connect rejects, open streams degrade to a terminal
  `unavailable` frame), `encodeStationLiveSse` + `STATION_LIVE_SSE_HEADERS`
  as the host fan-out seam, a `GET …/live?station=<id>` handler route
  (uncached SSE), `fetchUpstreamStream` (connect-only deadline) in the
  environment, `liveEndpoint`, `createStationLiveStore` (backoff, idle
  watchdog, visibility gating, rolling deduped sample window) with
  `liveSnapshotToCurrent`, a `live` option on `createStationStore`, and
  `useStationLive` plus a `live` option on `useStation`.

## 0.1.1

Initial release. Live weather stations: one wire contract, vendor adapters (WindNerd,
Tempest, Campbell), a mountable feed handler, a framework-free client
layer, and peer React and custom-element bindings.
