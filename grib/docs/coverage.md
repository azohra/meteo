---
title: "What it decodes"
description: "The GRIB2 surface @azohra/meteo.grib covers: grid templates 3.0, 3.1, and 3.30, data representation templates 5.0, 5.2, 5.3, and 5.40, multi-field messages, bitmaps, wind rotation, and the NOMADS .idx byte-range helpers."
---

The package covers the parts of GRIB2 that the forecast engine's feeds
use, which is a subset of the full specification. It parses sections over
raw GRIB2 bytes, including repeated sections 2–7 (multi-field messages)
and section 6 bitmaps, and decodes the grid and packing templates below.
Anything else is rejected with a named error instead of being
approximated. An unsupported packing template, for example, fails with the
exact template number and the supported list.

## Grid templates (section 3)

Each grid defines an analytic inverse mapping, so nearest-gridpoint
lookup is O(1) per point.

| Template | Grid | Where it appears in the feeds |
|---|---|---|
| 3.0 | Regular latitude-longitude | GFS 0.25°, GDPS 0.15°, GEPS 0.5° |
| 3.1 | Rotated latitude-longitude | Every ECCC HRDPS, RDPS, REPS, and RAQDPS field |
| 3.30 | Lambert conformal | HRRR CONUS 3 km, NAM 12 km and CONUS nest |

`nearestGridpoint` reports the great-circle distance alongside the
index, because callers use the distance as the out-of-domain guard. It
clamps and reports instead of throwing. The inverses are implemented in
[`src/grid.ts`](https://github.com/azohra/meteo/blob/main/grib/src/grid.ts),
and the lookup is in
[`src/nearest.ts`](https://github.com/azohra/meteo/blob/main/grib/src/nearest.ts).

![A schematic globe with the rotated south pole and the HRDPS domain along the rotated equator, and a close-up of a launch where rotated gridlines cross the true graticule, showing toRotated mapping the launch to fractional grid coordinates and a storage index, and the great-circle residual that nearestGridpoint reports.](figures/rotated-grid.svg)

## Data representation templates (section 5)

| Template | Packing | Implementation |
|---|---|---|
| 5.0 | Simple packing | Pure TypeScript |
| 5.2 | Complex packing | Pure TypeScript |
| 5.3 | Complex packing with spatial differencing | Pure TypeScript (streaming sampled path skips full-grid allocation in `sampleFieldValues`) |
| 5.40 | JPEG 2000 | Injected decoder seam, with browser-safe pure-TS `createPureJ2kDecoder` / `createPureJ2kSampledDecoder` (supporting bitmapped fields directly via region decode) or the Node worker pool |

The [fixture
findings](https://github.com/azohra/meteo/blob/main/grib/test/fixtures/README.md)
record the measured shape of the feeds. Every harvested NOAA record (GFS,
HRRR, NAM) uses DRT 5.3, and every ECCC Datamart product uses DRT 5.40.
The JPEG 2000 seam and its Node wiring have
[their own page](/docs/grib/jpeg2000/).

## Wind rotation

Rotated and Lambert grids store wind grid-relative
(`uvRelativeToGrid=1` on every ECCC rotated grid).
[`src/wind.ts`](https://github.com/azohra/meteo/blob/main/grib/src/wind.ts)
rotates grid-relative components to earth-relative, including the
Lambert cone constant.

## The `.idx` byte-range helpers

NOMADS publishes an `.idx` sidecar per GRIB file: one line per record,
with byte offsets. [`src/idx.ts`](https://github.com/azohra/meteo/blob/main/grib/src/idx.ts)
parses the sidecar and fetches single records by HTTP Range request.
The caller passes in the fetch function instead of the module using a
global one.

- `parseIdx` / `findRecord`: parse the sidecar text and locate a record
  by its fields.
- `byteRange`: the inclusive HTTP Range header value for a record,
  open-ended for the last record.
- `pairSpan`: the combined span of a paired U/V record set.
- `coalesceRecords`: merges nearby `.idx` records into fewer HTTP Range spans
  within a configurable gap and size budget.
- `fetchIndex`: fetch and parse a sidecar (a plain, unranged GET).
- `fetchRecord`: fetch one record's bytes with a Range request.
- `fetchRecordBatch`: coalesces and fetches multiple records in batched Range
  requests, slicing each record's exact byte range from the returned spans.

Only `206 Partial Content` counts as success. A 200 response to a Range
request is a failure, because it means the server ignored `Range` and sent
the whole multi-hundred-megabyte file. `fetchRecord` enforces this and
throws with the offending status.

## What the core never does

The browser-safe barrel (`@azohra/meteo.grib`) contains no `node:` imports, no
ambient I/O, and no WASM. Pure-TypeScript JPEG 2000 decoding
(`createPureJ2kDecoder`, `createPureJ2kSampledDecoder`) runs in browsers and
workers as well as Node; everything that requires Node APIs (the
`worker_threads` pool and the optional WASM OpenJPEG binding) is isolated in
the Node-only `@azohra/meteo.grib/j2k-node` subpath.
