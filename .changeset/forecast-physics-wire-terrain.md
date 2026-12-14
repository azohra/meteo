---
"@azohra/meteo.forecast": minor
---

Unify soaring derivations onto `@azohra/meteo.briefing/derive` (fixing surface-inversion `boundaryLayerTopM: null` and mountain air-density scaling), wire NOAA coalesced byte-range batching + streaming sampled DRT 5.3 + record memoization, stitch neighboring 1-degree GLO-30 and 3-degree WorldCover terrain tiles cleanly across edges, add byte-range HDF5 GOES chunk reading and HTTP 429 retry, parallelize S3 uploads with ETag-guarded `runs.json` CAS, add `--reference-time` CLI backfills, add `maxNearestKm` guards on `hrdps-west` and `reps`, update the default RRFS bucket to `noaa-rrfs-ops-pds.s3.amazonaws.com`, retire `nam` and `nam-conus-nest`, and move the repo-only scenario generator and `ajv` dependency out of the published package.

Migration: `nam` and `nam-conus-nest` are removed past their 2026-10-06 sunset (use `rrfs`); scenario-generator internals moved out of `@azohra/meteo.forecast` while `@azohra/meteo.forecast/contract` stays exported.
