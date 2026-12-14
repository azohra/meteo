# @azohra/meteo.j2k

## 0.2.3

### Patch Changes

- Visual polish, chart geometry, runtime/adapter reliability, and physics fixes across the platform:

  - **core**: add canonical `SpeedUnit` (`"kmh" | "kt" | "mph" | "mps"`), exact speed conversions (`convertSpeed`, `speedToMps`, `speedUnitLabel`, `isSpeedUnit`), and 16-point `compassDirection` helpers.
  - **briefing**: move Meteogram station observations into a dedicated Observed comparison lane; add full `light-dark()` WCAG AA chart tokens; enforce 1:1 intrinsic SVG sizing with tighter defaults; unify all five SVG renderers onto a single `SvgNode` tree; fix Hodograph caption/altitude collisions, Sounding trigger-label placement, CompareBoard clipping/ARIA, StrictMode `BriefingProvider` cleanup, controlled site/model syncing, selection-context isolation on hover, `BriefingStore` atomic run-stamp commits, `<meteo-forecast-deck src>` live support, and `<meteo-meteogram-key>`; fix Deardorff `w*` Exner elevation bias, exact analytical `usableLiftTopM`, signed cross-ridge `mountainWaveProfile`, `assessEveningGlassOff`, and subterranean level filtering; drop Zod from standalone display entrypoints; unify touch-safe UI copy in `strings.ts`.
  - **station**: adopt `@azohra/meteo.core` canonical `SpeedUnit` (`"kt"`) and `compassDirection`; fix Tempest full-day cache-key alignment and live stream cleanup/conditions, Ecowitt `ecowittCycleFor` resolution selection, Eastern-hemisphere `lastNightLowC`, WindNerd optional temperature, Campbell `NAN` wind scans and pagination, archive calm-weighted vector averaging, Holfuy/METAR timestamp parsing, and live-store tab-hide/404 handling; fix WindHistoryChart right-edge vane clipping, TrendChart right-edge tick anchor, WindDial direction ring paint order, WindRose/CompassFan label clearance, duplicate card freshness badges, sub-10-minute sample strip ticks, React 19 hook refs, keyboard chart inspection, and WCAG AA contrast.
  - **forecast**: add custom `geotiff` HTTP client with status-aware coastal ocean-tile 404 masking and timeouts, antimeridian `lon=180` wrapping, CI history `.index.json` seeding for O(1) appends, ECCC optional gust/CIN 404 isolation, monotonic `runs.json` CAS with HTTP 409 handling and jittered backoff, GOES `writtenSites` manifest hygiene and response-body cancellation, and bounded redirect following in `keepAliveFetch`.
  - **grib**: route sampled JPEG 2000 decodes directly through `decodeJ2kRegion`, guard `j2k-pool-core` synchronous `postMessage` failures and pre-ready exits, fix signed <=8-bit J2K decoding, decode signed WMO Template 4.0 surface values (`i32sm`), and validate `.idx` offsets.
  - **j2k**: prevent 32-bit shift overflow in DWT scratch growth, support `QCD` before `COD` and tile-part `QCD`, classify `Mb > 30` as `UnsupportedJ2kError`, reject illegal post-`0xFF` header bits, and validate codeblock slice bounds.

## 0.2.2

### Patch Changes

- Speed up pure-TypeScript JPEG 2000 decoding by ~2.1x across full and region decodes (and >3x on JasPer bitmapped fields) via fused 32-bit MQ Tier-1 passes, reusable scratch buffers, single-descent tag trees, region-filtered packet walks, and boundary-peeled tiled 5/3 DWT. Add missing COD/QCC segment-length guards.

## 0.2.1

### Patch Changes

- Publish from CI with npm trusted publishing, so each release carries a provenance statement that links it to the commit and workflow that built it.

## 0.2.0

### Minor Changes

- 938b27f: New export `probeSiz`: a cheap SIZ header probe returning `bitsPerSample`, `isSigned`, and `componentCount` without decoding — the seam GRIB's codec router needs so no other package carries the SIZ byte layout. Internally, the DC level shift and range clamp now live in one `sampleRange` helper shared by `finishTile` and the region decoder, the pair whose agreement keeps region decodes bit-identical to full decodes.

## 0.1.1

Initial release: JPEG 2000 scoped to the codestream subset the weather
feeds ship, as the production codec behind `@azohra/meteo.grib`'s Node
path. `decodeJ2kRegion` decodes only the codeblocks the requested
gridpoints touch, bit-identical to the full decode at those points and
exact against the OpenJPEG and JasPer oracles.
