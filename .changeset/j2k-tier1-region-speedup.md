---
"@azohra/meteo.j2k": patch
---

Speed up pure-TypeScript JPEG 2000 decoding by ~2.1x across full and region decodes (and >3x on JasPer bitmapped fields) via fused 32-bit MQ Tier-1 passes, reusable scratch buffers, single-descent tag trees, region-filtered packet walks, and boundary-peeled tiled 5/3 DWT. Add missing COD/QCC segment-length guards.
