# @azohra/meteo.briefing

## 0.9.3

### Patch Changes

- Tighten chart geometry, analysis defaults, and UI copy across Meteogram, Sounding, Hodograph, and CompareBoard:

  - Eliminate horizontal scrolling on mobile Meteogram and CompareBoard (`360–520px`): fit full-day Meteograms 100% inside their measured container width with tighter margins, compact right-axis feet labels (`13.4k` + `ft`), automatic hour/barb striding, and stable total SVG height across day/model/strip switches; stack the lapse-rate key title above the ramp so group labels never truncate; and switch narrow CompareBoards (`< 760px`) to a stacked per-model card layout at crisp 1:1 legibility.
  - Exclude pre-window and edge-clipped observed station samples from the Observed lane and show station provenance once rather than repeating it in the key.
  - Improve Sounding and Hodograph SVG label placement so `Tc` clears Temperature/Dew point/Parcel curves, nearby level marks stay separated, and clustered light-wind altitude labels avoid ring/dot collisions.
  - Replace persistent instructional filler copy in Sounding and Hodograph headers/readouts with concise instrument readouts.
  - Raise the default `launchWindow.leeRotorMinSpeedMps` threshold from `2.5` to `5` m/s and scope lee-rotor flagging to daylight hours; suppress zero-CAPE `capTiming`/dry `convectiveDay` findings and zero-concentration `smokeImpact` findings.
  - Humanize CompareBoard quiet-day failure reasons (`wstar`/`depth`), collapse degenerate identical start/end launch and run ranges, and tighten narrow-width board layout and intrinsic SVG sizing.
  - Call `event.preventDefault()` on `Escape` in Meteogram, Sounding, and Hodograph only when an active pin or selection is actually cleared.

## 0.9.2

### Patch Changes

- Speed up briefing and station chart rendering, interactive scrubbing, parcel derivation, contract parsing, and station archive/ingest paths:

  - `@azohra/meteo.briefing`: march meteogram field contours on the exact piecewise-linear time-kink grid with typed arrays, integer vertex keys, row culling, and bounded-error polyline simplification; preserve `#dataModel` and toolbar buttons across `<meteo-meteogram>` resizes and selection changes; add an analytic dry ascent leg in `parcelAscent` and lazy TI/RH sampling; bracket-cache UTC offsets in `day-window`, memoize `<meteo-briefing>` context, and resolve only the active hour on sounding/hodograph scrubs; add fast paths for `roundContract` and `parseSiteForecast`.
  - `@azohra/meteo.station`: collapse `gradedMeanTrace` into per-band `<path>` elements, binary-search pre-parsed timestamps in `nearestIndex`, and memoize static chart layers across hover updates in React and custom elements; replace O(N²) `memoryStationArchive.append` splicing with linear-time merge, parse archive timestamps once per record, bracket-cache DST offsets in Campbell `naiveLocalToIso`, and fold climatology without redundant date parsing.

## 0.9.1

### Patch Changes

- Fix responsive chart filling and scaling across interactive briefing and station views:

  - **briefing**: remove the 68 px column-width cap on interactive `Meteogram` and `<meteo-meteogram>` so short- and full-day charts fill their cards edge-to-edge and align with `MeteogramKey`, scale default Meteogram plot height and companion `Sounding` / `Hodograph` proportions cleanly with container width, make `CompareBoard` / `<meteo-compare-board>` expand and shrink responsively via `compareBoardLayout(widthPx)` instead of locking to 1012 px or CSS-squishing below it, move mobile horizontal scrolling and Hodograph centering into `briefing/styles.css`, raise sub-9 px strip and key text defaults for 1:1 readability, floor measured container widths to prevent subpixel overflow scrollbars, and recover `BriefingWidthObserver` synchronously when hidden tabs become visible.
  - **station**: recover `ChartWidthObserver` synchronously when a custom element mounted inside a hidden tab becomes visible before `ResizeObserver` fires.

## 0.9.0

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

## 0.8.1

### Patch Changes

- Fix interactive React and custom-element defects and add club-ergonomic display options:

  - Fix React 19 `setState`-during-render warnings in `<Meteogram />` by dispatching `BriefingProvider.selectValidAt` and `onSelect` outside state updater callbacks.
  - Fix first-click no-op on `<Meteogram />` overlay toggles when an overlay starts enabled via `props.overlays`, and hide the "Live station" pill automatically on days whose rendered hour window has no overlapping station observations (while keeping it toggleable when observations exist).
  - Scope `Sounding` and `Hodograph` default peak-`w*` fallback to the active `selectedDay`, and reset uncontrolled `selectedValidAt` in `BriefingProvider` and `<meteo-briefing>` whenever `selectedDay` or `selectedSite` changes externally.
  - Apply `meteogramDisplayHours` daylight filtering by default for `dateKey` day windows in `resolveHourIndices`, `<Meteogram />`, and `<meteo-meteogram>`, with an opt-in `includeNightHours` / `include-night-hours` override for full 24-hour views.
  - Solve `Tc` trigger-temperature label placement against trace and altitude-mark label boxes in `buildSoundingScene` so `Tc` never overlaps `Dew point` or `Temperature` labels on winter or narrow soundings.
  - Add `<MeteogramKey />` (`showKey` / `show-key`), `markerStride`, `stripLabels`, `svgHeightPx`, and `onUnitsChange` on Meteogram components; add `modelLabels` and `selectableModels` on `CompareBoard` / `<meteo-compare-board>`; default `SiteOverviewBoard` and `<meteo-site-overview>` to neutral factual titles and lift-mode labels (`"Site overview"`, `"N of M with thermal/ridge window"`) with configurable `title`/`heading` and `mode`.
  - Fall back to `siteContext` launch elevation in `analyzeForecast` when `options.launch` is `null` as well as `undefined`.

## 0.8.0

### Minor Changes

- Add interactive display bindings (`./client`, `./react`, `./elements`, `./elements/register`, `./styles.css`), a polar Hodograph (`./hodograph`), Sounding adiabats/buoyancy shading/trigger temperature, decoupled Meteogram compute/layout, configurable display units, shared `--meteo-*` theme tokens, launch-arc and `SiteContext` analysis (`launchWindow`, `ridgeWindow`, `smokeAdjusted`), multi-site comparison (`compareSites`), live station overlays on Meteograms, and forecast-vs-observation verification scorecards (`scoreForecastAgainstObservations`, `rankModelScorecards`). Promote a curated browser-safe root barrel, export canonical soaring derivations from `./derive`, add `safeParse*` diagnostics and `loadModels`/`loadSites`/`loadSiteContext`, move `compareRuns` to browser-safe `./compare`, switch Meteogram splines to Fritsch-Carlson monotone cubics, add O(1) incremental history sidecar indexing and CRC32 checks, and fix the repeated RK2 parcel loop, `projectForecast` smoke retention, `loadSiteSet` retry coherence, and altitude headroom/tick-thinning bugs.

  Migration: `ANALYZE_VOCABULARY_VERSION` is bumped to `6`, `WindSummaryFinding.duringWindow.windowHours` is removed in favor of `duringWindow.evidence.hours`, and `smokeAotFromColumn` / `SMOKE_MASS_EXTINCTION_M2_PER_G` are removed from `./derive`.

### Patch Changes

- Updated dependencies:
  - @azohra/meteo.core@0.4.0

## 0.7.2

### Patch Changes

- Clean up rendered chart copy, tooltips, ARIA labels, error messages, and API JSDoc.

  - Rewrite compare-board SVG cell tooltips in plain meteorological language instead of raw schema enum names and caller-side jargon; update `stormsCell` headlines (`capped at all samples`, `no CIN data`).
  - Update Meteogram key labels (`Lapse rate`, `Smoke haze`, `Measured dimming`), foreign-strip divider text, passive smoke source label, and sparse omega suppression reason.
  - Fix `renderKeySvg` ARIA joining so standalone stability ramps no longer emit a leading `"and "`; clean up sounding ARIA phrasing and pluralize level counts.
  - Remove the retired `windgram (npm)` package reference from `compareAnalyses` error messages and tighten coherence error text.
  - Replace metaphorical phrasing in `analyze/` JSDoc comments with plain technical descriptions.

## 0.7.1

### Patch Changes

- Publish from CI with npm trusted publishing, so each release carries a provenance statement that links it to the commit and workflow that built it.

- Updated dependencies:
  - @azohra/meteo.core@0.3.2

## 0.7.0

### Minor Changes

- UTC instants now require seconds. Since zod 4.5, `z.iso.datetime()` rejects a minute-only instant such as `2026-08-09T00:00Z`, so the contract guards and the shipped JSON Schemas reject it too; `2026-08-09T00:00:00Z` and fractional seconds still parse. RFC 3339, which the schemas declare as `format: date-time`, already required seconds, and every writer in this repository emits them. The zod floor rises to `^4.6.7`, which fixes GHSA-mrhx-c7xc-m3w5.

### Patch Changes

- Updated dependencies:
  - @azohra/meteo.core@0.3.1

## 0.6.2

### Patch Changes

- 4ffcfdc: History sidecar indexes now parse per-member instead of all-or-nothing: `parseHistoryIndexJson` accepts the writer's full stamped shape (multi-line and observation members included), skips only entries it cannot place, honors `schemaVersion` (refusing a version it does not know), and the Range fast path skips only members the index proves older than `since` — an archive holding a multi-line or observation member no longer loses the fast path. Internal deduplication behind it (one gzip member walk, shared altitude axis, palette, XML kernel, wall-clock resolver) leaves rendered SVG output byte-identical; the writer-side `Member` type is renamed to the shared `HistoryArchiveMember` (`offset`/`length` → `byteOffset`/`byteLength`).
- c80493a: `msToKmh` moves to `@azohra/meteo.core` beside its inverse `kmhToMps`; `@azohra/meteo.briefing/derive` re-exports it unchanged, so briefing's public surface stays put.
- Updated dependencies [c80493a]
  - @azohra/meteo.core@0.3.0

## 0.6.1

### Patch Changes

- b634597: `DirectionArc`, `inDirectionArcs`, and `directionArcSpanDeg` (FROM bearings; `fromDeg > toDeg` wraps through north; boundaries inclusive) and the Meeus `solarEventsForDate` move to `@azohra/meteo.core`. Briefing's `LaunchWindowArc` becomes an alias, its private containment math now calls the core function, and `solarEventsForDate` is re-exported unchanged. No behaviour change.
- Updated dependencies [b634597]
  - @azohra/meteo.core@0.2.0

## 0.6.0

### Minor Changes

- e3e5f9a: site-context.json v3: every entry now carries the `point` it was measured at, required on the wire. The point is the catalogue value echoed verbatim at generation time; it records the measurement's provenance and serves as the staleness test (a catalogue that has moved off it means regenerate). This is the first two-link guard chain: v2 documents parse forever and normalize up with `point` absent (stale, not invalid). The normalized `SiteContext`/`SiteContextEntry` types carry the optional point and the document's own `schemaVersion`.
- 69c7134: An invalid `DocumentMiss` from the family-aware loaders also carries `supportedSchemaVersion` (the newest version the installed guard parses), so one log line can read "got 3, support 1" without consulting a constant. Callers of the generic `loadDocument`/`loadSiteSet` can thread their own via the new `supportedSchemaVersion` option.
- 59efe10: Parse guards normalize up. Every family's guard is now a version chain: the wire schema of each version ever published, oldest first, each carrying the upgrade that lifts it one version forward. A guard parses everything its family ever published and returns the newest shape, refusing only versions newer than the package. A chain never drops a version, because month archives are append-only and immutable, so their documents must stay readable. Every family has one version today, so nothing changes behaviorally; the exported mechanism (`versionedGuard`) is what the first real schemaVersion bump will use. The Compatibility page's rollout section shrinks to one rule: never move a writer to a version no released reader parses; consumers upgrade at their own pace, in any order.

## 0.5.0

### Minor Changes

- f2f9fb8: One schemaVersion constant per document family. The shared `SCHEMA_VERSION` export is gone: manifests pin `MANIFEST_SCHEMA_VERSION`, the model catalogue `MODEL_CATALOGUE_SCHEMA_VERSION`, the run index `RUNS_INDEX_SCHEMA_VERSION`, smoke documents `SMOKE_SCHEMA_VERSION`, and observation documents `OBSERVATION_SCHEMA_VERSION`. Every value is still 1, so no published document changes — only the import name moves. A breaking change to one family now bumps its own constant without invalidating readers of the others.
- f2f9fb8: An invalid `DocumentMiss` now carries `declaredSchemaVersion` when the refused bytes are well-formed JSON with a numeric `schemaVersion`, so a reader can tell "published by a newer writer — upgrade the package" apart from corruption. The Compatibility page gains the rollout order for a schemaVersion bump: move the writer first, readers promptly after.
- a217302: `pathYAtX` on the scene subpaths: y of a drawn series line at an arbitrary x, inverting the exact cubic the serializer strokes (the control-point formula is now defined in one place) with `pointPath`'s null-splitting. Consumers drawing continuation stubs or cursor anchors against a series no longer need to mirror the curve math.

### Patch Changes

- adfc251: `TransportInit` gains an optional `body` for writing clients (a publisher's PUT); readers never set it.

## 0.4.1

### Patch Changes

- 6ef2985: Rework the sounding's line hierarchy and labeling. The environment traces (temperature, dew point) now draw solid at 2px and only the parcel, the one derived trace, dashes, so line style separates measurement from derivation. Labels are collision-solved deterministically: trace identities print as plain words behind a colored line-chip at the surface end and stack when traces meet; mark labels (boundary layer top, cloud base, usable lift, launch, LCL) anchor on the plot half farthest from the traces, stack a minimum gap apart when marks coincide, and carry a leader tick back to the true height when nudged. `buildSoundingKeySpec` now defaults every in-place-labeled family to self-labeled, leaving a key of at most three entries (published-level dots, the ensemble envelope when drawn, and calm when a calm level drew); `selfLabeled` and the exported `SOUNDING_SELF_LABELED` set restore the full listing. The caption under the plot uses plain words ("5 published levels · top of column 2538 m"); spec vocabulary survives only in the accessible name and the docs. The dew-point token moves to #2e8b50, validated against the light surface beside the temperature and parcel hues; gridlines recede (10° steps only, lighter, muted hPa ticks); margins tighten around a 420px default width; and the scene exposes the solved `markLabels` alongside a chip-bearing trace label shape.

## 0.4.0

### Minor Changes

- bc6dfff: New `./compare-board` subpath: one local day across a comparison's members as marks on one shared clock. `buildCompareBoardScene` places each member's thermal windows (clip flags carried), wind-ceiling exceedance spans, cap-timing span and break instant, and rain onset on an Intl-resolved local day axis as fractions plus the cited instants (bars widen by each finding's own step; the cited hours remain the authoritative values) beside launch, gust (reporting class carried), aloft, top, and storms cells, with each non-vote carrying its reason (quiet, abstained, or benched). All winds stay SI m/s. `renderCompareBoardSvg` is the minimal reference serializer, themed by the new `--meteo-board-*` token family.
- 651d8a6: The transport exports `documentPaths`, the published tree's path
  layout in one place: `manifest(model)`, `siteDocument(model, site)`,
  `history(model, site, month)`, `historyIndex(model, site, month)`, and
  the dataset-root `models()`, `sites()`, `siteContext()`, and `runs()`,
  each returning the document's root-relative path. The transport and
  history loaders now build every URL as `${baseUrl}/${documentPaths...}`
  (byte-identical to the literals they replace), and consumers
  addressing the tree where there is no URL at all (object-store keying,
  e.g. a Cloudflare R2 bucket binding) key from the same functions. The
  observation document and the catalogue's observation entries gain an
  optional `quantity` (`"downwardShortwave" | "aot"`) naming the measured
  quantity; absence means the document predates the tag, never that a
  default applies. Schema artifacts regenerated to match.
- b78200b: Add four meteogram scene options.
  
  `svgHeightPx` fits the whole chart to a known panel height: the scene
  solves the plot-panel height from its own strip-stack and label geometry
  so `scene.height` equals the target exactly, across every strip
  permutation. It takes precedence over `plotHeightPx`, as `widthPx` does
  over `columnWidthPx`, and the panel never solves below 1 px, so an
  impossible target overflows instead of inverting.
  
  `HourSampling` gains two per-hour facts consumers kept re-deriving:
  `cloudCapped` (the published usable-lift top reaches the published cloud
  base; null while the hour has no lift top, never false-by-default) and
  `capeCapped` (the CAPE strip's CIN-cap dimming; null when the model
  publishes no CAPE or no CIN — the HRDPS family carries CAPE with no CIN,
  and that absence must not read as "no cap"). Each is one computation the
  strip cells and the sampling row both consume.
  
  `verticalVelocity` gains a suppression gate. Pass the model's
  declared capabilities (`options.capabilities`, the `models.json`
  catalogue entry's object) and the field is suppressed when fewer than 3
  declared omega levels sit inside the altitude window; RDPS declares
  omega at 850 and 700 hPa only, and a high site's floor prunes the lower
  one. The scene records the suppression in `scene.suppressed`
  (`{ key, reason }`), and `buildKeySpec` never advertises a suppressed
  field because it reads only what was drawn.
  
  `launchWindows` marks each hour's surface wind against the consumer's
  launch-wind arcs (meteorological FROM bearings; arcs may wrap 360, e.g.
  `{ fromDeg: 315, toDeg: 45 }`). A judgment parameter with no default:
  omit it and nothing draws. Given arcs, `scene.windWindow` carries one
  `WindWindowMark { hourIndex, x, inWindow }` per hour, the reference
  renderer draws a thin marker row above the hour labels (filled triangle
  in, open circle out, so the states differ by shape as well as colour;
  `meteo-gram-wind-window-in`/`-out`, themed by the new
  `--meteo-gram-wind-window-*` tokens), and the key gains a `windWindow`
  entry.
- a08b8fb: New `derive` export `parcelAscent`: one virtual-temperature surface-parcel ascent — dry adiabatic to the LCL, moist pseudo-adiabatic above it — sampling buoyancy at exactly the published levels, with a TRIAL `entrainmentPerM` craft parameter (default 0, an undiluted parcel). `thermalIndexC` and `thermalIndexProfile` now ride this parcel: the sign convention is unchanged, but thermal-index values shift slightly in moist boundary layers because vapour now counts toward buoyancy, and levels above the LCL follow the moist branch instead of the dry adiabat. Dew points are additive-optional on the thermal-index entry points; omitted, the previous dry-adiabatic comparison is reproduced. New moisture helpers: `saturationVaporPressureHpa`, `mixingRatioKgKg`, `saturationMixingRatioKgKg`, `virtualTemperatureC`.
- 73968f4: Add the sounding, a second chart family behind the `./sounding` subpath: one forecast hour drawn as a flyable-band vertical profile. `buildSoundingScene(profile, { validAt })` builds a renderer-independent scene — temperature and dew-point traces with one dot per published model level and straight, visibly-interpolated segments between them; a lifted-parcel trace with its LCL; p25–p75 ensemble envelopes; horizontal marks for boundary layer top, cloud base, usable lift top, and the launch; a wind-barb ladder; and pressure secondary ticks — returning null for an instant the profile does not publish and echoing `validAt` so a Meteogram selection can drive it. `renderSoundingSvg` serializes it deterministically under the `--meteo-sounding-*` token family, `buildSoundingKeySpec`/`renderSoundingKeySvg` derive the key from what the scene drew, and `readingAtAltitude` interpolates T/Td/wind/parcel at a pointer position.

## 0.3.0

### Minor Changes

- 7db8b23: Observation entries accept an optional `quality` — the provider's
  nonzero DQF, absent meaning the best grade — and the scene renders it
  per product's own semantics. DSR's binary DQF-1 "degraded/invalid"
  retrievals (the sunrise and sunset shoulders) never join the measured
  Sun line: they draw as dimmed dots (`MetricStrip.degradedDots`,
  classed `${className}-degraded-dot`), and they never shade the dimming
  cells, because a transmittance built on a provider-refused measurement
  would be wrong while looking plausible. AOD's medium-quality entries
  stay in the AOT line — DQF ≤ 1 is the smoke literature's validated set
  — with the grade available for stricter consumers. Pointer packets gain
  `observedIrradianceQuality` and `observedAotQuality`, and the sampling
  row's observation entries carry `quality` when nonzero. Schema
  artifacts regenerated to match.

## 0.2.0

### Minor Changes

- 0a089ca: Sunrise and sunset join the derive surface: `solarEventsForDate(dateKey,
  latitude, longitude): SolarEvents | null` — a NOAA/Meeus solar-event
  model with two-pass hour-angle refinement and the official zenith of
  90.833°, returning null through polar day and night.
  
  The date key names the solar day at that longitude (the shape
  `localDateKey` produces): correct wherever the civil date matches the
  longitudinal solar date, and a day off only where the date line
  separates the two. Event *times* are the package's; sunrise/sunset marks on a
  chart remain consumer-drawn, as the inspector recipe already prescribes.
  
  `cosSolarZenith` keeps its Spencer parameterization: the cheap bulk
  per-hour form for transmittance, where Meeus's horizon-crossing
  precision buys nothing visible.
- 4d34d0b: The measured Sun and AOT strips draw every observation at the product's
  own cadence instead of one nearest-instant sample per rendered hour.
  Three defects fall out of the old hourly join: sub-hour structure (a
  cloud shadow crossing between hour posts) was invisible, a lone
  surviving retrieval rendered as a bare SVG moveto — real data drawn as
  nothing — and the unmeasured remainder of the window was
  indistinguishable from a data gap.
  
  A measured line now stops at its data (no plot-edge extension), breaks
  across gaps wider than the new `measurementGapMinutes` option (TRIAL
  default `DEFAULT_MEASUREMENT_GAP_MINUTES`, 45 — bridges consecutive
  ten-minute granules, breaks on outages and night), and surfaces lone
  samples as dots (`MetricStrip.dots`, classed `${className}-dot`). The
  region past the newest measured instant renders as a pending tint
  (`MetricStrip.measuredToX`, class `meteo-gram-strip-pending`), so an
  in-progress day reads as filling in rather than broken. Dimming/haze
  cells, pointer packets, and the sampling row keep their hourly
  nearest-instant joins.
- 0f02bcb: Remove the v1 migration machinery. schemaVersion 1 never existed
  publicly (it was one pre-release deployment, migrated once), so the
  `meteo forecast migrate` command, `forecast/src/migrate.ts`, and the
  briefing contract's migration exports (`migrateDocument`, `migrateHour`,
  `migrateSurface`, `migrateLevel`, `WIRE_V1_HOUR_RENAMES`,
  `WIRE_V1_DERIVED_RENAMES`, `WireDocument`, `MigrateDocumentOptions`)
  served no reader and are removed. Published documents start, and have
  always started, at `schemaVersion: 2`.

### Patch Changes

- b39a15d: The AOD observation's describe strings now name the profile's `smoke`
  block as the forecast counterpart of measured `aot`. They previously said
  the smoke document forecasts `aot`; the smoke document carries no
  optical-depth field — the forecast `aot` lives in the profile's
  per-hour `smoke` block. Schema artifacts regenerated to match.

## 0.1.1

Initial release. The read side: the published-document contract, pure derivations,
typed findings, cross-model comparison, history reading, and the
Meteogram tier at `./meteogram` (scene graph and SVG serializer).
