---
"@azohra/meteo.station": patch
---

Align rendered UI copy with Canadian English and fix ARIA and pluralization bugs.

- Use Canadian English (`Favourable`, `favourable`, `unfavourable`) in rendered labels and ARIA strings while keeping TypeScript property names unchanged.
- Fix singular/plural formatting for station and sample counts, add a missing period in wind-rose ARIA text, avoid trailing `"at "` when a station name is empty in compass-fan and recent-summaries labels, and use a sentence-case, window-agnostic sparkline ARIA label.
- Rename `air.rainMinutes` to `"Rain duration today"`, standardize `updated.hoursAgo` to `"h ago"`, and lowercase `toLabel` (`"to"`) to match `"avg"`.
