---
title: Provider transports
description: How the builders read providers. ECCC files are sampled whole, NOAA records are fetched by coalesced indexed byte ranges, GOES granules range-read only the chunks touching configured sites, and all three share one publication boundary.
---

Forecast builders use two GRIB2 transport strategies, and GOES observation
builders add a third for NetCDF-4 granules. All three share download
accounting, domain sampling guards, builder invariants, and the published
document contract while respecting each provider's storage format.

ECCC models are read from Datamart GRIB2 files rather than GeoMet
point-extraction APIs because GeoMet does not expose the full surface and
pressure-level field set required by the derivations.

![NOAA indexed byte ranges compared with ECCC whole-domain streaming. Four HRRR records sit at byte offsets read from the repository index fixture, while ECCC builders stream one whole-domain file at a time, sample configured sites in memory, and discard the file.](figures/two-transports.svg)

| Strategy | Modules | Data movement | Model-specific boundary |
| --- | --- | --- | --- |
| ECCC Datamart GRIB | `providers/datamart.ts`, ECCC builders, `@azohra/meteo.grib` | Fetch one whole-domain field file, sample all sites, and release the bytes. JPEG 2000 fields (DRT 5.40) use the worker pool's region decode, entropy-decoding only the codeblocks touched by site gridpoints | Paths, field tokens, accumulations, sentinels, and schedules |
| NOAA Open Data indexed GRIB | `providers/noaa.ts`, NOAA builders, `@azohra/meteo.grib` `.idx` helpers | Read `.idx`, coalesce contiguous/nearby byte ranges into batch `206` fetches, and stream-sample sites without decoding the full grid | Record names, level strings, grid rotation, and accumulation windows |
| NOAA object-store NetCDF (GOES) | `builders/granule.ts`, `builders/goes.ts` | Range-read the HDF5 header, chunk index, and only the compressed row chunks intersecting configured sites, falling back transparently to whole-file `h5wasm` on unsupported layouts or origins | Fixed-grid projection attributes per granule; cadence and validity per product |

GOES granules use a lightweight HTTP byte-range HDF5 chunk reader that
fetches only the superblock, object headers, chunk index nodes, and the
deflate+shuffle chunks covering the target site coordinates — transferring
a small fraction of a 9–41 MB full-disk granule — while sharing the exact
netCDF4 mask-and-scale arithmetic with the `h5wasm` fallback path. When an
origin does not honor `Range` requests or a granule uses an unsupported
HDF5 layout or filter, the sampler falls back transparently to whole-file
`h5wasm`. Every ranged GRIB2
fetch enforces `@azohra/meteo.grib`'s strict guard: a `200` response to a
`Range` request fails immediately rather than buffering the full file
([What it decodes](/docs/grib/coverage/#the-idx-byte-range-helpers)).

## Preserving provider semantics

Two fields with identical units can represent different windows: precipitation
may be an instantaneous rate or an accumulation mean, and wind gust may be a
valid-time diagnostic or an hourly maximum. Transport code extracts the raw
quantity, and each builder attaches its verified semantics declaration to the
published profile.

## Sampling and domains

Grid readers locate the nearest gridpoint for each configured site and check
its distance. `@azohra/meteo.grib`'s `nearestGridpoint` clamps out-of-domain
coordinates to the grid edge and returns the true great-circle distance
without throwing; each builder enforces its own maximum-distance guard and
fails the build when exceeded. Sampled model terrain is published as
`site.modelElevationM`, separate from the measured launch elevation in
`site-context.json`.

On projected grids with grid-relative wind metadata, builders rotate U/V
components to true north before computing wind speed and meteorological
FROM-direction. Regular earth-relative latitude/longitude grids require no
rotation.

## Retries and accounting

Manifests record request counts, transferred bytes, retries, and wall time;
transport-specific extension counters are unstable and should not be relied on
by consumers. Datamart, NOAA, GOES, and dataset requests — including the HEAD probe
for run completeness — attempt up to three tries on connection resets, HTTP
429, or 5xx responses with shared exponential backoff starting at 15 s. An
exhausted probe throws instead of treating the run as absent. Missing
required records fail the build; optional capability records may be absent
only where `models.json` and the builder agree.

Dated measurements and provider quirks are in
[Forecast model feeds](/docs/forecast/forecast-model-feeds/).
