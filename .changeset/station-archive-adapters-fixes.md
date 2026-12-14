---
"@azohra/meteo.station": minor
---

Remove the WindNerd-only lock-in across `/history`, `/live`, and `/climatology` with a pluggable `StationArchive` (`memoryStationArchive`, JSONL helpers, archive climatology), unlock Tempest device history/battery/WebSocket live streaming, Ecowitt history and GW1100/GW2000 push parsing, and configurable Campbell column mappings, and add Holfuy, OpenWindMap (Pioupiou), and METAR (NOAA AWC) adapters. Add `<meteo-wind-sample-strip>`, `<meteo-station-feed live>`, and a DOM-free scene SVG serializer. Fix the SVG-namespace bug on custom-element chart cursors, preserve mounted chart elements across card polls, stop infinite HTTP 404 live-store retries, age out stale pre-outage samples, fix DST history windows, and parallelize WindNerd climatology fetches with local-year alignment.
