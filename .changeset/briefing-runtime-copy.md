---
"@azohra/meteo.briefing": patch
---

Clean up rendered chart copy, tooltips, ARIA labels, error messages, and API JSDoc.

- Rewrite compare-board SVG cell tooltips in plain meteorological language instead of raw schema enum names and caller-side jargon; update `stormsCell` headlines (`capped at all samples`, `no CIN data`).
- Update Meteogram key labels (`Lapse rate`, `Smoke haze`, `Measured dimming`), foreign-strip divider text, passive smoke source label, and sparse omega suppression reason.
- Fix `renderKeySvg` ARIA joining so standalone stability ramps no longer emit a leading `"and "`; clean up sounding ARIA phrasing and pluralize level counts.
- Remove the retired `windgram (npm)` package reference from `compareAnalyses` error messages and tighten coherence error text.
- Replace metaphorical phrasing in `analyze/` JSDoc comments with plain technical descriptions.
