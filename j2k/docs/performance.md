---
title: "Performance"
description: "Measured timings for @azohra/meteo.j2k. Region decode (the production shape) against full decode per core, full decode against the WASM OpenJPEG oracle on one thread, the Tier-1 profile, and the codeblock-parallel pool."
---

The production shape is a *sampled* decode, which reads a handful of site
gridpoints out of a multi-megapoint field. For that shape,
`decodeJ2kRegion` entropy-decodes only the codeblocks the requested points
touch and runs window-bounded inverse lifts. No whole-image codec can do
this. The values it returns are bit-identical to the full decode, and
[Two-ring correctness](/docs/j2k/correctness/) states the contract.

These timings were measured single-threaded (minimum of 5, Node 24, Apple
M5 Max; 4 uniformly scattered points per field; recorded 2026-12-13).

| fixture | samples | bits | full decode | region, 4 points | ratio | codeblocks touched |
|---|---:|---:|---:|---:|---:|---:|
| gdps-tmp-2m | 2,882,400 | 12 | 134.4 ms | 11.03 ms | 12.2× | 49/791 |
| hrdps-continental-tmp-2m | 3,276,600 | 16 | 366.5 ms | 23.69 ms | 15.5× | 49/911 |
| raqdps-pm25-sfc | 436,671 | 20 | 55.1 ms | 10.75 ms | 5.1× | 28/136 |
| rdps-cape-sfc-jasper | 813,275 | 24 | 171.8 ms | 1.49 ms | 115.1× | 25/12,711 |

The 115× speedup on `rdps-cape-sfc-jasper` is an outlier because of its
one-row bitmapped geometry
([JasPer codestreams](/docs/j2k/subset/#jasper-codestreams)). An 813275×1
image splits into 12,711 tiny codeblocks, so four points touch a far
smaller fraction of them than on any gridded field.

The cost scales sublinearly in points, because nearby points share windows
and every point's coarse-level ancestry converges. On HRDPS-continental
(same machine, single thread), 1 point touches 16 codeblocks (7.4 ms), 4
points 49 (22.4 ms), 16 points 145 (63.4 ms), 64 points 366 (154.0 ms), and
256 points 674 (279.4 ms). The full packet-structure parse is unavoidable,
because packet lengths are only discoverable sequentially. It takes under
0.1 ms on every regular gridded fixture (1.15 ms on the 12,711-codeblock
JasPer fixture).

![Four requested points on the HRDPS continental field, with the 49 of its 911 codeblocks that the 4-point decode entropy-decoded marked across five decomposition levels, and bars showing the touched count growing sublinearly as the same scatter scales from 1 to 256 points.](figures/region-decode.svg)

Through `@azohra/meteo.grib`'s worker pool, this is the sampled path
end-to-end. On the same machine, a 4-point sampled decode of
HRDPS-continental through `sampleFieldValuesAsync` and a 2-worker pool
sustains 10.3 ms per field, against 189.6 ms per field for full decodes.
That is 18.5× per core. A 3,500-field HRDPS lane therefore projects to
~36 s of sampled decode at pool 2, where full decodes would need ~11
minutes.
[`grib/test/production-codec-throughput.test.ts`](https://github.com/azohra/meteo/blob/main/grib/test/production-codec-throughput.test.ts)
gates the mechanism at ≥6× per core and at bit-exactness against the full
decode.

## Full decode, single thread

For single-threaded whole-image decodes, `@azohra/meteo.j2k` runs within
~1.35× of the optional WASM OpenJPEG build across the 12-fixture corpus and
handles >16-bit fields directly without clamping. The cross-codec benchmark
([`grib/tools/bench-j2k-single.ts`](https://github.com/azohra/meteo/blob/main/grib/tools/bench-j2k-single.ts))
in `grib` — the package that depends on both codecs — measured these
timings (minimum of 5, Node 24, Apple M5 Max; recorded 2026-12-13):

| fixture | samples | bits | @azohra/meteo.j2k | oracle | ratio |
|---|---:|---:|---:|---:|---:|
| gdps-tmp-2m | 2,882,400 | 12 | 137.0 ms | 96.7 ms | 1.42× |
| hrdps-continental-tmp-2m | 3,276,600 | 16 | 366.0 ms | 280.0 ms | 1.31× |
| raqdps-pm25-sfc | 436,671 | 20 | 53.1 ms | 53.1 ms | 1.00× |
| twelve-fixture total | | | 1063.7 ms | 788.8 ms | 1.35× |

Because the WASM build clamps samples wider than 16 bits, `j2k-node` routes
the 20-bit `raqdps-pm25-sfc` oracle entry through `@azohra/meteo.j2k` as
well. None of the WASM full-decode timings apply to sampled production
workloads: the WASM codec decodes whole images only, paying the full-decode
cost even when reading four points.

## Where the time goes

Profiling puts ~95% of a full decode in Tier-1 (the MQ/EBCOT bit loops;
the DWT is ~4%). Tier-1 runs per codeblock, so skipping codeblocks skips
the cost, and that is why region decode wins. Tier-1 is also the work
[`src/parallel.ts`](https://github.com/azohra/meteo/blob/main/j2k/src/parallel.ts)
decomposes. The largest field is 911 independent codeblock tasks, each a
pure function over its own byte slice. One *full* decode can therefore
also fan across a worker pool *within* the field. Neither WASM nor native
OpenJPEG can use that dimension at all.

## The worker pool

Because this package uses no Node APIs, the worker pool is exported from
`@azohra/meteo.grib/j2k-node`. Under its `strategy: "codeblock"`, a full
decode of the largest field drops from 366 to 68.4 ms through an 8-worker
pool. See [JPEG 2000 and the pool](/docs/grib/jpeg2000/) for the pool's
API, sizing, and heap behaviour.

Two benches ship with the packages. One times single-thread full decodes
over the corpus
([`tools/bench.ts`](https://github.com/azohra/meteo/blob/main/j2k/tools/bench.ts)).
The other is the region bench behind `J2K_REGION_BENCH=1` in
[`test/region.test.ts`](https://github.com/azohra/meteo/blob/main/j2k/test/region.test.ts).
