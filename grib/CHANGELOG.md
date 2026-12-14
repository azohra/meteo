# @azohra/meteo.grib

## 0.2.1

### Patch Changes

- Visual polish, chart geometry, runtime/adapter reliability, and physics fixes across the platform:

  - **core**: add canonical `SpeedUnit` (`"kmh" | "kt" | "mph" | "mps"`), exact speed conversions (`convertSpeed`, `speedToMps`, `speedUnitLabel`, `isSpeedUnit`), and 16-point `compassDirection` helpers.
  - **briefing**: move Meteogram station observations into a dedicated Observed comparison lane; add full `light-dark()` WCAG AA chart tokens; enforce 1:1 intrinsic SVG sizing with tighter defaults; unify all five SVG renderers onto a single `SvgNode` tree; fix Hodograph caption/altitude collisions, Sounding trigger-label placement, CompareBoard clipping/ARIA, StrictMode `BriefingProvider` cleanup, controlled site/model syncing, selection-context isolation on hover, `BriefingStore` atomic run-stamp commits, `<meteo-forecast-deck src>` live support, and `<meteo-meteogram-key>`; fix Deardorff `w*` Exner elevation bias, exact analytical `usableLiftTopM`, signed cross-ridge `mountainWaveProfile`, `assessEveningGlassOff`, and subterranean level filtering; drop Zod from standalone display entrypoints; unify touch-safe UI copy in `strings.ts`.
  - **station**: adopt `@azohra/meteo.core` canonical `SpeedUnit` (`"kt"`) and `compassDirection`; fix Tempest full-day cache-key alignment and live stream cleanup/conditions, Ecowitt `ecowittCycleFor` resolution selection, Eastern-hemisphere `lastNightLowC`, WindNerd optional temperature, Campbell `NAN` wind scans and pagination, archive calm-weighted vector averaging, Holfuy/METAR timestamp parsing, and live-store tab-hide/404 handling; fix WindHistoryChart right-edge vane clipping, TrendChart right-edge tick anchor, WindDial direction ring paint order, WindRose/CompassFan label clearance, duplicate card freshness badges, sub-10-minute sample strip ticks, React 19 hook refs, keyboard chart inspection, and WCAG AA contrast.
  - **forecast**: add custom `geotiff` HTTP client with status-aware coastal ocean-tile 404 masking and timeouts, antimeridian `lon=180` wrapping, CI history `.index.json` seeding for O(1) appends, ECCC optional gust/CIN 404 isolation, monotonic `runs.json` CAS with HTTP 409 handling and jittered backoff, GOES `writtenSites` manifest hygiene and response-body cancellation, and bounded redirect following in `keepAliveFetch`.
  - **grib**: route sampled JPEG 2000 decodes directly through `decodeJ2kRegion`, guard `j2k-pool-core` synchronous `postMessage` failures and pre-ready exits, fix signed <=8-bit J2K decoding, decode signed WMO Template 4.0 surface values (`i32sm`), and validate `.idx` offsets.
  - **j2k**: prevent 32-bit shift overflow in DWT scratch growth, support `QCD` before `COD` and tile-part `QCD`, classify `Mb > 30` as `UnsupportedJ2kError`, reject illegal post-`0xFF` header bits, and validate codeblock slice bounds.

- Updated dependencies:
  - @azohra/meteo.j2k@0.2.3

## 0.2.0

### Minor Changes

- Add streaming O(1)-memory sampled decoding (`sampleFieldValues` and `sampleFieldValuesAsync`) for DRT 5.0/5.2/5.3 with a 32-bit `BitReader` accumulator, unlock bitmapped DRT 5.40 region decode via popcount rank, add contiguous `.idx` byte-range coalescing (`coalesceRecords`, `fetchRecordBatch`), expose browser-safe pure-TypeScript J2K helpers (`decodeSampledRegion`, `createPureJ2kDecoder`, `createPureJ2kSampledDecoder`), move `@cornerstonejs/codec-openjpeg` to `optionalDependencies`, add opt-in zero-copy pool transfers, and fix the worker-pool `failWorker` double-removal bug.

### Patch Changes

- Updated dependencies:
  - @azohra/meteo.j2k@0.2.2

## 0.1.5

### Patch Changes

- Publish from CI with npm trusted publishing, so each release carries a provenance statement that links it to the commit and workflow that built it.

- Updated dependencies:
  - @azohra/meteo.j2k@0.2.1

## 0.1.4

### Patch Changes

- 938b27f: One decode core: the sync and async field decoders share `unpackField`, which unpacks every non-J2K template and hands DRT 5.40 back as a decode job, so the DRT dispatch, the constant-field check, and the bitmap coverage guard exist once. The GRIB scaling coefficients derive in one `scalingOf` instead of four call sites, the Lambert cone constant is imported from `lambertConeConstant` instead of recomputed in the nearest-gridpoint inverse, and the worker's hand-parsed SIZ knowledge (with its unreachable 31-bit ceiling) is delegated to `@azohra/meteo.j2k`'s new header probe. Decoded bytes are identical.
- Updated dependencies [938b27f]
  - @azohra/meteo.j2k@0.2.0

## 0.1.3

### Patch Changes

- 6e9651d: `createNodeJ2kDecoderPool` workers no longer inherit `--input-type` from
  the host process. Node rejects that flag for file-entry workers
  (ERR_INPUT_TYPE_NOT_ALLOWED), so a host started via
  `node --input-type=module -e` could never spawn the pool; the workers'
  execArgv now drops the flag — either spelling — and keeps the rest.

## 0.1.2

### Patch Changes

- fbb7e9a: Parse the idx tokens past the forecast field into `IdxRecord.qualifier`,
  and let `findRecord` select by an optional qualifier. RRFS-SD publishes
  smoke and dust under identical variable/level/forecast triples, so species
  selection needs the qualifier to be deterministic.

## 0.1.1

Initial release: GRIB2 in pure TypeScript. Rotated and Lambert grids,
complex packing, multi-field messages, NOMADS `.idx` helpers; decoded
values exact against ecCodes golden fixtures. Sampled decodes run through
`@azohra/meteo.j2k`'s region decode, which reads only the codeblocks the
requested gridpoints touch and is bit-identical to the full decode at
those points.
