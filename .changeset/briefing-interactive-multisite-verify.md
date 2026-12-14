---
"@azohra/meteo.briefing": minor
---

Add interactive display bindings (`./client`, `./react`, `./elements`, `./elements/register`, `./styles.css`), a polar Hodograph (`./hodograph`), Sounding adiabats/buoyancy shading/trigger temperature, decoupled Meteogram compute/layout, configurable display units, shared `--meteo-*` theme tokens, launch-arc and `SiteContext` analysis (`launchWindow`, `ridgeWindow`, `smokeAdjusted`), multi-site comparison (`compareSites`), live station overlays on Meteograms, and forecast-vs-observation verification scorecards (`scoreForecastAgainstObservations`, `rankModelScorecards`). Promote a curated browser-safe root barrel, export canonical soaring derivations from `./derive`, add `safeParse*` diagnostics and `loadModels`/`loadSites`/`loadSiteContext`, move `compareRuns` to browser-safe `./compare`, switch Meteogram splines to Fritsch-Carlson monotone cubics, add O(1) incremental history sidecar indexing and CRC32 checks, and fix the repeated RK2 parcel loop, `projectForecast` smoke retention, `loadSiteSet` retry coherence, and altitude headroom/tick-thinning bugs.

Migration: `ANALYZE_VOCABULARY_VERSION` is bumped to `6`, `WindSummaryFinding.duringWindow.windowHours` is removed in favor of `duringWindow.evidence.hours`, and `smokeAotFromColumn` / `SMOKE_MASS_EXTINCTION_M2_PER_G` are removed from `./derive`.
