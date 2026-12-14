# `@azohra/meteo.briefing`

Read the forecasts the meteo engine publishes. This package validates
each published document, derives and analyzes its values, compares models,
sites, and successive runs, scores forecasts against live station observations,
draws Meteograms, soundings, polar hodographs, and compare boards, and ships
ready-to-mount React and custom-element display bindings. It runs in Node 22+,
workers, and browsers; only `/history` needs Node (`node:zlib`).

```sh
pnpm add @azohra/meteo.briefing
```

## Entry points

| Entry point | What it is |
|---|---|
| `@azohra/meteo.briefing` | Curated, tree-shakeable, browser-safe root barrel: contracts (`parse*` and `safeParse*`), configurable `DisplayUnits` helpers, pure derivations, `analyzeForecast`, `compareForecasts`, `compareSites`, `compareRuns`, verification scorecards (`scoreForecastAgainstObservations`, `rankModelScorecards`), `ObservedStationSeries`, and HTTP transport loaders. |
| `@azohra/meteo.briefing/contract` | Document contracts (`SiteForecast`, smoke, observation, manifests, catalogues, site context, runs index), Zod schemas, and both `parse*` (nullable) and `safeParse*` (structured `ParseIssue[]`) guards. |
| `@azohra/meteo.briefing/derive` | Pure meteorological and soaring derivations: lapse rates, virtual-temperature parcel ascent and thermal index, shear, usable-lift top at a chosen sink rate, mountain-wave Scorer profile, moisture, smoke transmittance, projection, alignment, and local-day helpers. |
| `@azohra/meteo.briefing/analyze` | `analyzeForecast`: typed per-profile findings (thermal window, launch-arc alignment and lee-rotor checks, ridge-soaring windows, lift ceiling, cap timing, wind exceedance, smoke impact, shear, and caveats), plus the public `AnalysisFrame` for extensions. |
| `@azohra/meteo.briefing/compare` | `compareForecasts` and `compareAnalyses` (cross-model), `compareSites` (multi-site day overview), `compareRuns` (run convergence), `scoreForecastAgainstObservations` and `rankModelScorecards` (forecast-vs-observation verification), and `ObservedStationSeries`. |
| `@azohra/meteo.briefing/transport` | Consistent loading of published documents (`loadForecast`, `loadSmoke`, `loadObservation`, `loadSiteSet`, `loadRuns`, `loadModels`, `loadSites`, `loadSiteContext`): run-stamp guards, retries, and discriminated misses. |
| `@azohra/meteo.briefing/history` | Append-only monthly gzip archive reader and `compareRuns` convergence. This is the one Node-only subpath (`node:zlib`). |
| `@azohra/meteo.briefing/meteogram` | The Meteogram: renderer-independent scene graph (configurable `DisplayUnits`, live `stationObservations` overlay, Fritsch-Carlson monotone splines, hit-testing, key spec) and deterministic SVG serializer. |
| `@azohra/meteo.briefing/sounding` | The sounding: single-hour vertical profile with dry/moist adiabats, parcel buoyancy shading, trigger temperature, LCL, wind-barb ladder, configurable units, hit-testing, and SVG serializer. |
| `@azohra/meteo.briefing/hodograph` | The polar hodograph: level wind spiral, altitude colour scale, climb-band shear vector, hit-testing, configurable units, and SVG serializer. |
| `@azohra/meteo.briefing/compare-board` | The compare board: one local day across models on a shared clock, interactive row hit-testing, configurable units, and SVG serializer. |
| `@azohra/meteo.briefing/client` | Framework-free live polling store (`createBriefingStore`) and pure Meteogram selection state reducer. |
| `@azohra/meteo.briefing/react` | React components and hooks (`BriefingProvider`, `useBriefing`, `useBriefingDataContext`, `useBriefingSelectionContext`, `ForecastDeck`, `Meteogram`, `MeteogramKey`, `Sounding`, `Hodograph`, `CompareBoard`, `SiteOverviewBoard`). |
| `@azohra/meteo.briefing/elements` | Matching light-DOM custom elements (`<meteo-briefing>`, `<meteo-forecast-deck>`, `<meteo-meteogram>`, `<meteo-meteogram-key>`, `<meteo-sounding>`, `<meteo-hodograph>`, `<meteo-compare-board>`, `<meteo-site-overview>`). Import `/elements/register` to define all elements. |
| `@azohra/meteo.briefing/styles.css` | Shared default stylesheet (`@layer meteo-briefing`) aligned with `--meteo-*` tokens from `@azohra/meteo.station/styles.css`. |

The documents come from the forecast engine,
[`@azohra/meteo.forecast`](../forecast/).

## Documentation

The guides and reference are in [`docs/`](docs/) and published at
<https://meteo.azohra.com/docs/briefing/>. Start with
[Render a first Meteogram](https://meteo.azohra.com/docs/briefing/render-first-meteogram/).
JSON Schema artifacts are in [`schema/`](schema/).

## Stability

The package is pre-1.0. Published site-forecast documents use
`schemaVersion: 2` (the `Mps` suffix grammar and `seaLevelPressureHpa`). The
TypeScript API follows the platform versioning policy in
[`docs/versioning.mdx`](docs/versioning.mdx).

MIT © Justin Watts
