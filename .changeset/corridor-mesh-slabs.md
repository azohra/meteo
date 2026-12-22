---
"@azohra/meteo.forecast": minor
---

Add optional corridor-mesh 4D weather slab sampling (`--corridors PATH` and `METEO_CORRIDORS`) across ECCC, NOAA, RAQDPS, and ensemble builders, writing `<model>/corridor-slab.json` alongside `manifest.json` with zero extra GRIB2 downloads and uploading it automatically in `meteo forecast publish`.
