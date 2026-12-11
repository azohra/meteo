---
title: "Two-ring correctness"
description: "How @azohra/meteo.j2k is verified: sample-for-sample equality against an independent codec oracle, end-to-end GRIB checks against ecCodes, and exact region decoding."
---

The acceptance gate has two rings, both implemented in `@azohra/meteo.grib`
([`grib/test/j2k-golden.test.ts`](https://github.com/azohra/meteo/blob/main/grib/test/j2k-golden.test.ts))
so `@azohra/meteo.j2k`'s own test suite needs no GRIB dependency.

## Ring one: independent codec oracle

Every ≤16-bit fixture must decode sample-for-sample identically to
`@azohra/meteo.grib/j2k-node` with `codec: "wasm"`, which is itself
verified against ecCodes. The assertion checks integer equality across all
436k–3.3M samples per fixture with zero tolerance.

Because the WASM OpenJPEG build clamps samples wider than 16 bits, the
20-bit RAQDPS fixture has no in-process codec oracle and is verified solely
by ring two.

## Ring two: end-to-end through GRIB

Injecting this decoder into `decodeFieldValues` reproduces the ecCodes
sha256 recorded in every fixture's `.expect.json` at every bit depth, as
well as the recorded reference hash for the
[JasPer fixture](/docs/j2k/subset/#jasper-codestreams).
[The ecCodes gate](/docs/grib/correctness/) documents the corpus and its
provenance.

## Exact region decoding

`decodeJ2kRegion` returns the exact integer value
`decodeJ2k(codestream).values[index]` produces at every requested index,
backed by both a derivation and an automated sweep.

A windowed inverse 5/3 wavelet lift matches the full-image lift at every
sample whose dependency cone fits inside the window. The region decoder
pads every interior window edge by the full synthesis margin; along true
image boundaries, its index clamping matches the full decoder's symmetric
extension. The derivation is documented at the top of
[`src/region.ts`](https://github.com/azohra/meteo/blob/main/j2k/src/region.ts).

[`test/region.test.ts`](https://github.com/azohra/meteo/blob/main/j2k/test/region.test.ts)
asserts integer equality between region and full decodes across every
codestream flavour in the corpus (12- through 24-bit fields), covering
corners, full border sweeps, adjacent clusters, and dense scatters up to
5,000 points.

Because full decodes match both the codec oracle and ecCodes, and region
decodes match full decodes at every sample, region-decoded samples agree
with ecCodes end-to-end. `@azohra/meteo.grib` re-verifies this seam
directly: its sampled worker path must reproduce full-decode GRIB-scaled
doubles at every requested point
([`grib/test/production-codec-throughput.test.ts`](https://github.com/azohra/meteo/blob/main/grib/test/production-codec-throughput.test.ts),
[`grib/test/j2k-configs.test.ts`](https://github.com/azohra/meteo/blob/main/grib/test/j2k-configs.test.ts)).

## The package's own suite

The package's own tests
([`test/`](https://github.com/azohra/meteo/tree/main/j2k/test)) cover
everything that does not require GRIB: marker parsing and subset guards
against every corpus header, sample-for-sample equality of the parallel
codeblock plan against serial decoding, the region-decode sweep, and raw
samples for the JasPer fixture.

## Truncated codestreams

Tier-1 magnitudes follow OpenJPEG's midpoint convention, storing a doubled
half-bit that is shifted off at the end. Lossless GRIB feeds do not ship
truncated codestreams, but a truncated stream would still reconstruct
identically to OpenJPEG.
