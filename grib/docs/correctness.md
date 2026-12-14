---
title: "The ecCodes gate"
description: "How @azohra/meteo.grib is accepted: bit-for-bit equality against ecCodes over a frozen twenty-message golden corpus, with exact-equality assertions and no tolerances."
---

The decoder is accepted only when its output agrees bit for bit with
ecCodes (ECMWF's reference implementation), with zero tolerance.

## Why exact equality is possible

Decoded GRIB values are integers scaled by powers of two and ten, so
every value assertion is exact equality, and an inexact double is a
decoder bug. The gate forced two refinements.

- Scale factors use ecCodes' iterated `codes_power` instead of
  `Math.pow`. The two differ by an ulp at decimal scale 6.
- The recorded mean is recomputed with numpy's pairwise summation,
  because a naive left-to-right sum differs in the last ulp over
  millions of doubles.

## The twenty-message corpus

The golden corpus in
[`test/fixtures/`](https://github.com/azohra/meteo/tree/main/grib/test/fixtures)
holds twenty real messages harvested in August 2026 from the provider feeds
operating then: GFS, HRRR, NAM, HRDPS (continental and West 1 km), RDPS,
GDPS, REPS, GEPS, and RAQDPS. Each message is paired with an expectation sidecar
derived from ecCodes (2.48.0). Each sidecar records:

- a sha256 of the decoded Float64Array (serialized as little-endian
  float64),
- exact statistics (count, missing count, min, max, mean),
- 200 evenly spread sampled values, plus known-missing indexes on
  bitmapped fields, and
- ecCodes' own nearest-gridpoint answer for every catalogued site.

A decoder that reproduces a sidecar is bit-for-bit compatible with
ecCodes on that message. The corpus was curated to cover the awkward
shapes. It includes a two-submessage NCEP paired-wind message, a sparse
bitmap (76 of 1,905,141 points masked), grid-relative ensemble wind for
rotation validation, and the GEPS orography field whose values are
decametres although its metadata says metres.

## Why the corpus is frozen

The committed messages and expectation sidecars are immutable ground truth
rather than a regenerable output: ECCC Datamart URLs expire quickly, the
original harvester was retired, and the frozen site coordinates in the
sidecars are decoupled from live operator catalogues. Full provenance and
harvest details are documented in
[`grib/test/fixtures/README.md`](https://github.com/azohra/meteo/blob/main/grib/test/fixtures/README.md).

One additional fixture, `rdps-cape-sfc-jasper`, is stored beside the corpus
rather than inside `manifest.json`. It was verified against an independent
OpenJPEG reference rather than ecCodes, so the twenty-message ecCodes
enumeration excludes it and dedicated suites name it directly. See
[JasPer codestreams](/docs/j2k/subset/#jasper-codestreams) for its
codestream structure.

## Where the gate runs

The golden suite runs in `grib/test/` alongside the unit tests, and every
JPEG 2000 codec and strategy combination is verified against the same
golden expectations in both full and sampled decodes
([`test/j2k-configs.test.ts`](https://github.com/azohra/meteo/blob/main/grib/test/j2k-configs.test.ts)).
