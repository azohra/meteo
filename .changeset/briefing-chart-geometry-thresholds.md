---
"@azohra/meteo.briefing": patch
---

Tighten chart geometry, analysis defaults, and UI copy across Meteogram, Sounding, Hodograph, and CompareBoard:

- Eliminate horizontal scrolling on mobile Meteogram and CompareBoard (`360–520px`): fit full-day Meteograms 100% inside their measured container width with tighter margins, compact right-axis feet labels (`13.4k` + `ft`), automatic hour/barb striding, and stable total SVG height across day/model/strip switches; stack the lapse-rate key title above the ramp so group labels never truncate; and switch narrow CompareBoards (`< 760px`) to a stacked per-model card layout at crisp 1:1 legibility.
- Exclude pre-window and edge-clipped observed station samples from the Observed lane and show station provenance once rather than repeating it in the key.
- Improve Sounding and Hodograph SVG label placement so `Tc` clears Temperature/Dew point/Parcel curves, nearby level marks stay separated, and clustered light-wind altitude labels avoid ring/dot collisions.
- Replace persistent instructional filler copy in Sounding and Hodograph headers/readouts with concise instrument readouts.
- Raise the default `launchWindow.leeRotorMinSpeedMps` threshold from `2.5` to `5` m/s and scope lee-rotor flagging to daylight hours; suppress zero-CAPE `capTiming`/dry `convectiveDay` findings and zero-concentration `smokeImpact` findings.
- Humanize CompareBoard quiet-day failure reasons (`wstar`/`depth`), collapse degenerate identical start/end launch and run ranges, and tighten narrow-width board layout and intrinsic SVG sizing.
- Call `event.preventDefault()` on `Escape` in Meteogram, Sounding, and Hodograph only when an active pin or selection is actually cleared.
