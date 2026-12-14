---
"@azohra/meteo.briefing": patch
---

Fix interactive React and custom-element defects and add club-ergonomic display options:

- Fix React 19 `setState`-during-render warnings in `<Meteogram />` by dispatching `BriefingProvider.selectValidAt` and `onSelect` outside state updater callbacks.
- Fix first-click no-op on `<Meteogram />` overlay toggles when an overlay starts enabled via `props.overlays`, and hide the "Live station" pill automatically on days whose rendered hour window has no overlapping station observations (while keeping it toggleable when observations exist).
- Scope `Sounding` and `Hodograph` default peak-`w*` fallback to the active `selectedDay`, and reset uncontrolled `selectedValidAt` in `BriefingProvider` and `<meteo-briefing>` whenever `selectedDay` or `selectedSite` changes externally.
- Apply `meteogramDisplayHours` daylight filtering by default for `dateKey` day windows in `resolveHourIndices`, `<Meteogram />`, and `<meteo-meteogram>`, with an opt-in `includeNightHours` / `include-night-hours` override for full 24-hour views.
- Solve `Tc` trigger-temperature label placement against trace and altitude-mark label boxes in `buildSoundingScene` so `Tc` never overlaps `Dew point` or `Temperature` labels on winter or narrow soundings.
- Add `<MeteogramKey />` (`showKey` / `show-key`), `markerStride`, `stripLabels`, `svgHeightPx`, and `onUnitsChange` on Meteogram components; add `modelLabels` and `selectableModels` on `CompareBoard` / `<meteo-compare-board>`; default `SiteOverviewBoard` and `<meteo-site-overview>` to neutral factual titles and lift-mode labels (`"Site overview"`, `"N of M with thermal/ridge window"`) with configurable `title`/`heading` and `mode`.
- Fall back to `siteContext` launch elevation in `analyzeForecast` when `options.launch` is `null` as well as `undefined`.
