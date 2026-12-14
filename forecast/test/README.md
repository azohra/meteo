# forecast/test

Test files match the source module or model they cover: `derive.test.ts` tests
`src/derive.ts`, `builders/gfs.test.ts` tests the GFS model definition in
`src/builders/noaa.ts`, `ensemble.test.ts` tests `src/ensemble.ts`, and so on.

Cross-cutting gate suites are named after the invariant they enforce instead
of a single module: `pipeline-parity.test.ts` checks derivation parity against
committed fixtures, and `terrain-regenerate.test.ts` is the `TERRAIN_LIVE=1`
regeneration oracle. Other workspace packages use the same convention (for
example `golden.test.ts` and `j2k-golden.test.ts` in `grib/test/`, and
`data-sample-contract.test.ts` in `briefing/test/`).

`helpers/` contains shared test utilities that Vitest does not collect as test
files. `fixtures/` stores frozen test data, with a provenance `README.md` in
each subdirectory.
