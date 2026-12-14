# @azohra/meteo.core

## 0.5.0

### Minor Changes

- Visual polish, chart geometry, runtime/adapter reliability, and physics fixes across the platform:

  - **core**: add canonical `SpeedUnit` (`"kmh" | "kt" | "mph" | "mps"`), exact speed conversions (`convertSpeed`, `speedToMps`, `speedUnitLabel`, `isSpeedUnit`), and 16-point `compassDirection` helpers.
  - **briefing**: move Meteogram station observations into a dedicated Observed comparison lane; add full `light-dark()` WCAG AA chart tokens; enforce 1:1 intrinsic SVG sizing with tighter defaults; unify all five SVG renderers onto a single `SvgNode` tree; fix Hodograph caption/altitude collisions, Sounding trigger-label placement, CompareBoard clipping/ARIA, StrictMode `BriefingProvider` cleanup, controlled site/model syncing, selection-context isolation on hover, `BriefingStore` atomic run-stamp commits, `<meteo-forecast-deck src>` live support, and `<meteo-meteogram-key>`; fix Deardorff `w*` Exner elevation bias, exact analytical `usableLiftTopM`, signed cross-ridge `mountainWaveProfile`, `assessEveningGlassOff`, and subterranean level filtering; drop Zod from standalone display entrypoints; unify touch-safe UI copy in `strings.ts`.
  - **station**: adopt `@azohra/meteo.core` canonical `SpeedUnit` (`"kt"`) and `compassDirection`; fix Tempest full-day cache-key alignment and live stream cleanup/conditions, Ecowitt `ecowittCycleFor` resolution selection, Eastern-hemisphere `lastNightLowC`, WindNerd optional temperature, Campbell `NAN` wind scans and pagination, archive calm-weighted vector averaging, Holfuy/METAR timestamp parsing, and live-store tab-hide/404 handling; fix WindHistoryChart right-edge vane clipping, TrendChart right-edge tick anchor, WindDial direction ring paint order, WindRose/CompassFan label clearance, duplicate card freshness badges, sub-10-minute sample strip ticks, React 19 hook refs, keyboard chart inspection, and WCAG AA contrast.
  - **forecast**: add custom `geotiff` HTTP client with status-aware coastal ocean-tile 404 masking and timeouts, antimeridian `lon=180` wrapping, CI history `.index.json` seeding for O(1) appends, ECCC optional gust/CIN 404 isolation, monotonic `runs.json` CAS with HTTP 409 handling and jittered backoff, GOES `writtenSites` manifest hygiene and response-body cancellation, and bounded redirect following in `keepAliveFetch`.
  - **grib**: route sampled JPEG 2000 decodes directly through `decodeJ2kRegion`, guard `j2k-pool-core` synchronous `postMessage` failures and pre-ready exits, fix signed <=8-bit J2K decoding, decode signed WMO Template 4.0 surface values (`i32sm`), and validate `.idx` offsets.
  - **j2k**: prevent 32-bit shift overflow in DWT scratch growth, support `QCD` before `COD` and tile-part `QCD`, classify `Mb > 30` as `UnsupportedJ2kError`, reject illegal post-`0xFF` header bits, and validate codeblock slice bounds.

## 0.4.0

### Minor Changes

- Split Zod schema primitives and JSON Schema artifact helpers into `@azohra/meteo.core/schema` so the root `@azohra/meteo.core` entry stays zero-dependency math for browser bundles. Fix `plausibleWindMps` on non-finite inputs, `meanDirectionDeg` on cancelling vectors (returns `null`), full-circle `DirectionArc` handling (`0..360`), `unavailableReasonForError` over-catching parser `TypeError`s, and `+180` longitude validation.

  Migration: import `httpUrl`, `ianaTimeZone`, `positionFields`, `renderJsonArtifact`, `renderSchemaArtifact`, `schemaArtifactJson`, `ExampleArtifact`, and `SchemaArtifact` from `@azohra/meteo.core/schema`.

## 0.3.2

### Patch Changes

- Publish from CI with npm trusted publishing, so each release carries a provenance statement that links it to the commit and workflow that built it.

## 0.3.1

### Patch Changes

- Raise the zod floor to `^4.6.7`, which fixes GHSA-mrhx-c7xc-m3w5: validating an oversized array could exhaust memory.

## 0.3.0

### Minor Changes

- c80493a: `msToKmh` moves to `@azohra/meteo.core` beside its inverse `kmhToMps`; `@azohra/meteo.briefing/derive` re-exports it unchanged, so briefing's public surface stays put.

## 0.2.0

### Minor Changes

- b634597: `DirectionArc`, `inDirectionArcs`, and `directionArcSpanDeg` (FROM bearings; `fromDeg > toDeg` wraps through north; boundaries inclusive) and the Meeus `solarEventsForDate` move to `@azohra/meteo.core`. Briefing's `LaunchWindowArc` becomes an alias, its private containment math now calls the core function, and `solarEventsForDate` is re-exported unchanged. No behaviour change.

## 0.1.1

Initial release: the shared vocabulary. Units, angle and wind-vector math
with one sign convention platform-wide, zod primitives, the transport
failure vocabulary, and schema-artifact tooling.
