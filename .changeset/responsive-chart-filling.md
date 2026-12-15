---
"@azohra/meteo.briefing": patch
"@azohra/meteo.station": patch
---

Fix responsive chart filling and scaling across interactive briefing and station views:

- **briefing**: remove the 68 px column-width cap on interactive `Meteogram` and `<meteo-meteogram>` so short- and full-day charts fill their cards edge-to-edge and align with `MeteogramKey`, scale default Meteogram plot height and companion `Sounding` / `Hodograph` proportions cleanly with container width, make `CompareBoard` / `<meteo-compare-board>` expand and shrink responsively via `compareBoardLayout(widthPx)` instead of locking to 1012 px or CSS-squishing below it, move mobile horizontal scrolling and Hodograph centering into `briefing/styles.css`, raise sub-9 px strip and key text defaults for 1:1 readability, floor measured container widths to prevent subpixel overflow scrollbars, and recover `BriefingWidthObserver` synchronously when hidden tabs become visible.
- **station**: recover `ChartWidthObserver` synchronously when a custom element mounted inside a hidden tab becomes visible before `ResizeObserver` fires.
