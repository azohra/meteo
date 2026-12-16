---
"@azohra/meteo.briefing": patch
"@azohra/meteo.station": patch
---

Speed up briefing and station chart rendering, interactive scrubbing, parcel derivation, contract parsing, and station archive/ingest paths:

- `@azohra/meteo.briefing`: march meteogram field contours on the exact piecewise-linear time-kink grid with typed arrays, integer vertex keys, row culling, and bounded-error polyline simplification; preserve `#dataModel` and toolbar buttons across `<meteo-meteogram>` resizes and selection changes; add an analytic dry ascent leg in `parcelAscent` and lazy TI/RH sampling; bracket-cache UTC offsets in `day-window`, memoize `<meteo-briefing>` context, and resolve only the active hour on sounding/hodograph scrubs; add fast paths for `roundContract` and `parseSiteForecast`.
- `@azohra/meteo.station`: collapse `gradedMeanTrace` into per-band `<path>` elements, binary-search pre-parsed timestamps in `nearestIndex`, and memoize static chart layers across hover updates in React and custom elements; replace O(N²) `memoryStationArchive.append` splicing with linear-time merge, parse archive timestamps once per record, bracket-cache DST offsets in Campbell `naiveLocalToIso`, and fold climatology without redundant date parsing.
