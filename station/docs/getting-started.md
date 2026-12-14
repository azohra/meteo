---
title: Getting started
description: Install @azohra/meteo.station, serve your stations as one feed, and render a live station card on your page.
---

Mount a feed handler on your server, verify its responses, and render live
station components against it. [Adapters](/docs/station/adapters/),
[theming](/docs/station/theming/), [React](/docs/station/react/), and the
[wire contract](/docs/station/wire-contract/) build on these four steps.

## 1. Install the package

```sh
pnpm add @azohra/meteo.station
```

## 2. Mount the feed handler

List your stations and create a handler. Each entry selects a vendor
[adapter](/docs/station/adapters/) that normalizes that hardware into the wire
contract.

```ts
import { createStationFeedHandler } from "@azohra/meteo.station/server";

// Fictional stations — substitute your own identifiers.
const handler = createStationFeedHandler({
  stations: [
    { vendor: "windnerd", id: "bluff", name: "Bluff Launch",
      stationKey: "bluff-launch", locationId: 8675 },
    { vendor: "tempest", id: "meadow", name: "Ridge Meadow",
      stationId: 12345, token: process.env.TEMPEST_TOKEN! },
    { vendor: "campbell", id: "summit", name: "Summit Logger",
      baseUrl: "http://logger.example:30001/.", source: "LOGGER01:Wind Station",
      timeZone: "America/Vancouver", latitude: 49.5, longitude: -118.5 },
    { vendor: "ecowitt", id: "yard", name: "Home Yard",
      applicationKey: process.env.ECOWITT_APPLICATION_KEY!,
      apiKey: process.env.ECOWITT_API_KEY!,
      mac: "FF:FF:FF:FF:FF:FF", elevationM: 1000 },
  ],
  primaryStationId: "summit",
  cors: true,
});

// Mount on any runtime with web-standard Request/Response (Node 22+,
// Cloudflare Workers, Deno, or a framework route). Routing matches by
// pathname suffix; the examples below mount the handler at /api/wind.
export default { fetch: handler }; // e.g. a Cloudflare Worker
```

See each vendor reference for config options and adapter quirks:
[WindNerd](/docs/station/adapters/windnerd/),
[Tempest](/docs/station/adapters/tempest/),
[Campbell](/docs/station/adapters/campbell/),
[Ecowitt](/docs/station/adapters/ecowitt/),
[Holfuy](/docs/station/adapters/holfuy/),
[OpenWindMap](/docs/station/adapters/openwindmap/), and
[METAR](/docs/station/adapters/metar/).

## 3. Check that the feed answers

```sh
curl 'https://your.host/api/wind/feed'                   # every station + history
curl 'https://your.host/api/wind/feed?hours=2'           # narrower window (≤ maxHistoryHours)
curl 'https://your.host/api/wind/current?station=summit' # one station, reading only
```

`/feed` returns a `StationFeed` containing every configured station, whether
its upstream responded or not (`…` marks omitted fields):

```json
{
  "schemaVersion": 2,
  "servedAt": "2026-08-05T22:13:00.000Z",
  "primaryStationId": "summit",
  "stations": [
    { "id": "bluff", "name": "Bluff Launch", "status": "ok",
      "capabilities": { "gustLull": true, "history": true, "live": true, … },
      "reading": { "observedAt": "2026-08-05T22:12:45.000Z",
        "windAvgMps": 2.5, "windGustMps": 3.9, "windLullMps": 1.7,
        "windDirectionDeg": 290, … },
      "history": { "periodMinutes": 1, "points": [ … ] }, … },
    { "id": "meadow", "status": "unavailable", "reason": "upstream_error",
      "reading": null, "history": null, … },
    { "id": "summit", "status": "ok", … }
  ]
}
```

When an upstream fails (`meadow` above), that entry stays in the feed with
`"status": "unavailable"` and a machine-readable `reason`, leaving the other
stations unaffected.

`?hours=2` narrows `history` to the last two hours. `/current` returns a
`StationCurrent` with one station's latest reading and `history: null`:

```json
{
  "schemaVersion": 2,
  "servedAt": "2026-08-05T22:13:00.000Z",
  "station": { "id": "summit", "name": "Summit Logger", "status": "ok",
    "reading": { "observedAt": "2026-08-05T22:12:57.000Z",
      "windAvgMps": 2.5, … },
    "history": null, … }
}
```

Stations that declare the `live` capability also expose `/live` for streaming
raw samples ([What your hardware shows](/docs/station/what-your-hardware-shows/)).
The [wire contract](/docs/station/wire-contract/) documents every field, and
`station/schema/` contains annotated examples.

## 4. Render a station card

Import the default stylesheet and React components, poll the handler's mount
base, and render inside `StationFeedProvider`:

```tsx
import "@azohra/meteo.station/styles.css"; // loads the default stylesheet
import {
  StationFeedProvider, useStation, StationCard, StationTable,
} from "@azohra/meteo.station/react";

function LiveWind() {
  // Pass the handler's mount base. useStation polls `${base}/feed` and
  // `${base}/current?station=summit`, merges the faster reading into the
  // feed, and applies the freshness clock rule.
  const { feed, receivedAtMs } = useStation("/api/wind", "summit", {
    fetchInit: { cache: "no-store" },
  });
  if (!feed) return null;
  return (
    <div className="meteo-root">
      <StationFeedProvider
        feed={feed}
        receivedAtMs={receivedAtMs}
        thresholds={{ unit: "kmh", values: [12, 20, 28] }} // speed-band cutoffs
        unit="kt"                                          // display unit
      >
        <StationCard />  {/* primary station from the provider */}
        <StationTable /> {/* all stations from the provider */}
      </StationFeedProvider>
    </div>
  );
}
```

This renders a card for the primary station and a table of every station in
the feed:

![The station card for a synthetic station, Launch Ridge, with a wind dial beside a six-hour wind history chart.](figures/hero-light.svg)

Stations that declare `history` (WindNerd, Campbell, Ecowitt, OpenWindMap,
METAR, Tempest with `deviceId`, or any station with an attached
`StationArchive`) render the history chart; stations without `history` render
the dial and readouts without a chart.
[What your hardware shows](/docs/station/what-your-hardware-shows/) maps every
capability to the surfaces it enables.

`useStation` combines the full `/feed` poll with a faster `/current` poll for
one station; `useStationFeed(url)` polls `/feed` alone. See
[React](/docs/station/react/) for hooks, composition, and SSR seeding, and
[Theming](/docs/station/theming/) for design tokens.

### Without React

The [custom-elements binding](/docs/station/elements/) renders identical DOM
with plain HTML and one module import:

```html
<script type="module">import "@azohra/meteo.station/elements/register";</script>
<meteo-station-feed src="/api/wind" thresholds='{"unit":"kmh","values":[12,20,28]}'>
  <meteo-station-card></meteo-station-card>
  <meteo-station-table></meteo-station-table>
</meteo-station-feed>
```

## Handler options

- **`maxHistoryHours`** (default `6`) sets both the default history window and
  the maximum accepted `?hours=` value
  ([HTTP protocol](/docs/station/wire-contract/#the-http-protocol)).
- **`basePath`** switches routing from pathname-suffix matching to exact
  matching (e.g. `basePath: "/api/wind"` matches `/api/wind/feed` and
  `/api/wind/current` only), useful when mounting multiple handlers side by
  side.
- **`cacheControl`** overrides the default `Cache-Control` header derived from
  upstream TTLs (responses also emit a weak `ETag` for 304 revalidation; see
  [the HTTP protocol](/docs/station/wire-contract/#the-http-protocol)):

<!-- meteo-doc-fence: ignore — a handler-option fragment, not a standalone module -->
```ts
cacheControl: (route, maxAge) =>
  `public, max-age=${maxAge}, s-maxage=${maxAge}, stale-while-revalidate=30`,
```

### Load stations at request time

`stations` can be a function (such as a database or KV lookup). The handler
calls it once per assembled document, passing the `Request` when present:

<!-- meteo-doc-fence: ignore — one-line sketch; readStationsFromDb is the reader's own -->
```ts
createStationFeedHandler({ stations: async (request) => readStationsFromDb(request) });
```

A station entry that fails validation or duplicates an `id` degrades to
`unavailable` (`not_configured`) and logs its zod issues rather than returning
500. Static arrays run the same check once at handler creation, logging a
warning without throwing.

### Call the data layer directly

Cron jobs, static builds, and framework loaders can call the server loaders
without HTTP:

<!-- meteo-doc-fence: ignore — `stations` is the config array from the mount example above -->
```ts
import { loadStationFeed, loadStationCurrent } from "@azohra/meteo.station/server";

const feed = await loadStationFeed({ stations, historyHours: 3 });             // StationFeed
const current = await loadStationCurrent({ stations, stationId: "summit" });   // StationCurrent
```

Both set `servedAt` and `schemaVersion` and contain adapter failures the same
way the handler does.

## Where next

| Task | Page |
|---|---|
| Configure a vendor station entry | [Adapters](/docs/station/adapters/) |
| Check which components your hardware supports | [What your hardware shows](/docs/station/what-your-hardware-shows/) |
| Build custom layouts beyond the card and table | [React](/docs/station/react/) or [Custom elements](/docs/station/elements/) |
| Match your site's palette | [Theming](/docs/station/theming/) |
| Pull a season of WindNerd records at coarse resolution | [Direct-adapter options](/docs/station/adapters/windnerd/#direct-adapter-options) |
| Slice history client-side | [Client data](/docs/station/client-data/#slicing-history) |
| Inspect the exact JSON shapes and HTTP rules | [Wire contract](/docs/station/wire-contract/) |
