---
title: "Climatology: the multi-year cube"
description: "The StationClimatology document is a (month, slot-of-day, sector) cube of a station's whole archive, binned with the consumer's thresholds, that the client re-aggregates under any filter without refetching."
---

The climatology document condenses a station's multi-year archive into one
cube that clients filter by month, season, or time of day without refetching.

![A StationClimatology document holds a month by slot-of-day grid of cells with per-sector sums, plus declared thresholds, the UTC offset, and a year-coverage ledger, and four pure view functions re-aggregate it.](figures/climatology-cube.svg)

## The document

`StationClimatology` is versioned separately under
`STATION_CLIMATOLOGY_SCHEMA_VERSION` because historical archives change on a
different cadence than live feeds. `cells` has one entry per **(month,
slot-of-day)** bucket with recorded data (empty buckets are omitted). Each
cell records `calmCount` (since calm has no direction) and per-sector sums:
`count`, `uSum`/`vSum` (using core's wind sign), `speedSumMps`, `bandCounts`,
and `maxGustMps`. Storing sums rather than averages lets any filter
re-aggregate losslessly. Windy records with an unknown direction count in
`sampleCount` only, leaving them out of the rose, typical day, and favourable
share.

Alongside `cells`, the document includes three metadata fields:

- `thresholdsMps`: speed-band cutoffs used to bin every `bandCounts` stack
  (no package default).
- `utcOffsetMinutes`: standard UTC offset (no DST) used for bucketing so a
  time slot maps to the same solar hours in January and July.
- `years`: coverage ledger giving `sampleCount` against `expectedCount` for
  each calendar year. Leading years before the station started are trimmed;
  silent years in the middle stay to record outages.

## Building it

Three sources can back `loadStationClimatology` and `/climatology`:

- **WindNerd:** fetches one 180-minute records request per calendar year. Each
  year caches as raw records for 6 hours (bounding how long deleted historical
  records persist), so one cache serves consumers with different speed
  thresholds; folding into the cube runs per request. If any year fails
  upstream, the entire load fails so a missing year is not mistaken for an
  outage.
- **Any station with `archive` (`StationArchive`):** folds archived samples
  through `buildArchiveClimatology` using the station's standard UTC offset
  (`standardOffsetForTimeZone(config.timeZone)`). This gives Campbell,
  Tempest, Ecowitt, Holfuy, OpenWindMap, METAR, and custom stations multi-year
  climatology once they accumulate records in an archive.
- **Custom adapters:** supply `loadClimatology` on `vendor: "custom"` to fold
  directly from your own database or warehouse.

```ts
import { loadStationClimatology } from "@azohra/meteo.station/server";
import type { StationConfigInput } from "@azohra/meteo.station/server";

// Fictional station — substitute your own identifiers.
const stations: StationConfigInput[] = [
  { vendor: "windnerd", id: "launch", name: "Bluff Launch",
    stationKey: "bluff-launch", locationId: 8675 },
];

const cube = await loadStationClimatology({
  stations,
  stationId: "launch",
  thresholds: { unit: "kmh", values: [12, 20, 28] }, // required speed bands
});
```

Passing `climatology: { thresholds }` to `createStationFeedHandler` enables
`GET …/climatology?station=<id>` with a 6-hour cache TTL and `ETag`/304
revalidation. Without that option, the route returns 404.

## Reading it

All views are pure functions over the fetched document, so filter changes
require no network requests:

- `climatologyRose(document, { months?, slots? })` returns a
  `WindRoseSummary` with per-sector `bandCounts`.
- `climatologyPattern(document, { months? })` returns a `DailyPatternSlot`
  list, vector-averaged per slot.
- `climatologyCoverage(document)` returns recorded samples against the
  ledger's expected count.
- `climatologyFavorableShare(document, arcs, filters?)` returns the fraction
  of filtered non-calm records inside the given arcs (evaluated at sector
  centres), or `null` when no non-calm records exist.

`createStationClimatologyStore(url)` on `@azohra/meteo.station/client`
fetches and holds the document, `climatologyEndpoint(base, stationId)` builds
the URL, and `useStationClimatology(base, stationId)` wraps both for React.
Combine month filters with `METEOROLOGICAL_SEASON_MONTHS` for season presets.

Two component pairs render the cube directly:
[`ClimatologyRose` / `<meteo-climatology-rose>`](/docs/station/react/#components)
stacks wedges by the document's thresholds and captions favourable share and
coverage, and `ClimatologyDailyPattern` / `<meteo-climatology-daily-pattern>`
renders the filtered typical day.
