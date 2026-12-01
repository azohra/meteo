---
"@azohra/meteo.station": minor
---

Handle what WindNerd stations now send, and what they stop sending.

- Wind of unknown direction no longer takes a WindNerd station down. A null direction in the records, the live digest, the samples or the step blocks is carried as a null `windDirectionDeg`, and is never counted or labelled as calm. Roses, typical days, favorable shares and the climatology cube leave it out: in the cube it is in a cell's `sampleCount` only, so `sampleCount` may now exceed `calmCount` plus the sector counts. Rose frequencies and `DailyPatternSlot.sampleCount` now count only records they can use. A windy vane with no direction draws with `meteo-wind-vane-unknown`.
- `not_reporting` joins `UNAVAILABLE_REASONS`. A WindNerd station with nothing recorded in the history window (6 hours by default) is now unavailable with this reason, instead of `contract_break` in the feed and a 0 m/s reading in current mode. `foldCurrent` does not bring back a reading served before the feed found the station silent. The live stream opens with an unavailable `init` for such a station and sends a second `init` when it reports. Code that maps every reason, such as a full `reasons` string set, needs the new one, and clients on an older version reject documents that carry it, so upgrade the client and server together.
- Past WindNerd archive windows and closed climatology years cache for 6 hours instead of 30 days, and the `/history` route's past windows for 6 hours instead of a day, because a station's owner can now delete records.
