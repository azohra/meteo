# forecast/test

Test files match the source module they cover: `derive.test.ts` tests
`src/derive.ts`, `builders/gfs.test.ts` tests `src/builders/gfs.ts`,
`scenario-rng.test.ts` tests `src/scenario/rng.ts`, and so on.

Cross-cutting gate suites are named after the invariant they enforce instead
of a single module: `pipeline-parity.test.ts` checks derivation parity against
committed fixtures, and `terrain-regenerate.test.ts` is the `TERRAIN_LIVE=1`
regeneration oracle. Other workspace packages use the same convention (for
example `golden.test.ts` in `grib` and `j2k`, and the data-sample contract
suite here).

`helpers/` contains shared test utilities that Vitest does not collect as test
files. `fixtures/` stores frozen test data, with a provenance `README.md` in
each subdirectory.
