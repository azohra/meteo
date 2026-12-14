---
"@azohra/meteo.grib": minor
---

Add streaming O(1)-memory sampled decoding (`sampleFieldValues` and `sampleFieldValuesAsync`) for DRT 5.0/5.2/5.3 with a 32-bit `BitReader` accumulator, unlock bitmapped DRT 5.40 region decode via popcount rank, add contiguous `.idx` byte-range coalescing (`coalesceRecords`, `fetchRecordBatch`), expose browser-safe pure-TypeScript J2K helpers (`decodeSampledRegion`, `createPureJ2kDecoder`, `createPureJ2kSampledDecoder`), move `@cornerstonejs/codec-openjpeg` to `optionalDependencies`, add opt-in zero-copy pool transfers, and fix the worker-pool `failWorker` double-removal bug.
