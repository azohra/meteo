---
title: React
description: "Hooks that poll a mounted feed and components that render it, with the provider, thresholds, card composition, primitives, and SSR seeding."
---

`@azohra/meteo.station/react` provides hooks that poll a mounted feed
([Getting started](/docs/station/getting-started/)) and React components
styled with [Theming](/docs/station/theming/) tokens.

<!-- meteo-doc-fence: ignore — a CSS side-effect import; there are no type declarations to check -->
```ts
import "@azohra/meteo.station/styles.css"; // loads the default stylesheet
```

## Hooks

The data hooks wrap `@azohra/meteo.station/client`
([Client data](/docs/station/client-data/) documents polling cadence, merge
clock rules, backoff, and structured errors). Each hook accepts the handler's
**mount base** (e.g. `"/api/wind"`) rather than a full endpoint URL.

- **`useStation(base, stationId, options)`** → `{ feed, station, receivedAtMs, error, refresh }`.
  Polls `/feed` and `/current` (or `/live` when `live: true`) and merges them
  via `foldCurrent`.
- **`useStationFeed(base, options)`** → `{ feed, error, receivedAtMs, refresh }`.
  Polls `${base}/feed`.
- **`useStationCurrent(base, stationId, options)`** → polls
  `${base}/current?station=<id>`. Combine with `mergeCurrent`, or use
  `useStation`.
- **`useStationLive(base, stationId, { enabled, fetchInit, windowSeconds })`** →
  `{ station, samples, status, servedAt, receivedAtMs, error }`. Subscribes to
  `${base}/live` via
  [the live store](/docs/station/client-data/#the-live-store). Use for
  stations declaring `live` (WindNerd and Tempest with `deviceId`); unsupported
  stations return 404 and transition cleanly to `"unsupported"` without
  retrying.
- **`useStationClimatology(base, stationId)`** → fetches and caches the
  [climatology cube](/docs/station/climatology/).

Polling hooks accept `pollSeconds`, `currentPollSeconds` (`useStation`),
`enabled`, `fetchInit`, and `initialData`.

- **`useFreshness(observedAt, servedAt, receivedAtMs, thresholds?)`** grades
  an observation using the
  [freshness model](/docs/station/wire-contract/#freshness-the-servedat-anchor)
  and re-evaluates every 30 s.
- **`useMeasuredChartWidth(ref)`** measures a chart container before first
  paint and on resize, staying `null` while hidden (`CHART_FALLBACK_WIDTH`
  applies only without `ResizeObserver`). Size custom SVGs to this pixel width
  so CSS does not stretch a fixed `viewBox` and distort labels and strokes.

## The provider

`StationFeedProvider` supplies `{ feed, receivedAtMs }` (`servedAt` comes from
`feed`) plus display defaults (`strings`, `unit`, `formatTime`, `thresholds`,
and optional `locale` for SSR/client time agreement). Any component prop
overrides the provider, and every component also works standalone without a
provider.

Per-station components resolve their station using the shared
[`resolveStation` rule](/docs/station/client-data/#display-resolution--shared-across-bindings)
and throw a wiring error if none resolves.

## Thresholds

Pass speed cutoffs in your own display unit (`{ unit: "kmh", values: [12, 20, 28] }`);
the library converts them to m/s internally via `thresholdsToMps` while
printing your exact declared numbers on chart guides. Grading follows the
shared
[three-way resolution rule](/docs/station/client-data/#display-resolution--shared-across-bindings)
(`thresholds={null}` opts a component out) and emits `meteo-band-0..n` classes
themed in [Speed bands and your palette](/docs/station/theming/#speed-bands-and-your-palette).

## Components

Wind components convert speeds to `unit` (`"kmh" | "kt" | "mph" | "mps"`,
default `"kmh"`). All components accept `strings` for label overrides and
i18n; timestamped components also accept `formatTime`. Per-station components
take `station` or `stationId`; fleet components take `stations`. Every
component respects the station's declared capabilities
([What your hardware shows](/docs/station/what-your-hardware-shows/)).
`receivedAtMs` is `number | null` everywhere (`null` hides the freshness
badge while loading).

| Component | Summary | Key props |
|---|---|---|
| `StationCard` | Compound station card (header, instrument, chart, summary) | `station`/`stationId`, `servedAt`, `receivedAtMs`, `thresholds`, `unit` |
| `CurrentConditions` | Instrument dial with flanks and current readouts; calm hides needle, outages grey the dial | `station`/`stationId`, `servedAt`, `receivedAtMs`, `thresholds`, `unit` |
| `WindHistoryChart` | Lull–gust band, graded mean trace, direction vane rows, interactive inspector | `thresholds`, `plotHeight`, `windowHours`, `compareOffsetDays`, `nightShading` |
| `WindSampleStrip` | Live rolling sample chart matching the history chart's frame and vane rows | `samples` or `station`/`stationId`, `stationName`, `plotHeight` |
| `TrendChart` | Temperature (°C) or sea-level pressure (hPa) line chart; fixed series unit | `series: "temperature" \| "pressure"` |
| `WindRose` | Direction percentage rose (no `unit`) | `station`/`stationId` or `points`, `sectorCount`, `thresholds`, `favorableDirections` |
| `DailyPattern` | Vector-averaged typical day with compass row, Avg row, and coverage caption | `station`/`stationId` or `points`, `slotMinutes` (default 180), `utcOffsetMinutes`, `thresholds`, `favorableDirections` |
| `FavorableShare` | Percentage of non-calm history from a favourable direction | `station`/`stationId` or `points`, `favorableDirections` |
| `ClimatologyRose` | Stacked rose from a [climatology cube](/docs/station/climatology/) with coverage caption | `document`, `months`, `slots`, `favorableDirections`, `stationName` |
| `ClimatologyDailyPattern` | Typical day from a climatology cube, filtered by month client-side | `document`, `months`, `thresholds`, `favorableDirections`, `unit`, `plotHeight`, `stationName` |
| `StationTable` | One row per station; unavailable rows preserve geometry | `stations`, `servedAt`, `receivedAtMs`, `stationMeta` |
| `StationStrip` | Single-line summary (name, wind, lull/gust, FROM, temp, updated/freshness) | `station`/`stationId`, `servedAt`, `receivedAtMs` |
| `AirMatrix` | Disclosure panel of extended air conditions for `conditions`-capable stations | `stations` |
| `FreshnessBadge` | Status dot and freshness label from `useFreshness` | `status` |
| `CompassFan` | Live compass showing newest sample needle plus aged fan of window samples | `samples` or `station`/`stationId`, `favorableDirections` |
| `RecentSummaries` | Source-maintained rolling step panels with per-step direction arrows | `summaries` or `station`/`stationId`, `favorableDirections`, `unit` |
| `AirExtremes` | Overnight low (requires coordinates) and trailing 3 h pressure change tiles | `station`/`stationId` |

### Chart and live component notes

- **`WindHistoryChart`:** `windowHours` slices the trailing hours of the
  loaded points without refetching. `compareOffsetDays` (`1 | 2 | 3`) overlays
  a prior day shifted onto today's x-axis when history reaches far enough.
  `nightShading` shades sunset-to-sunrise spans from the station's coordinates.
  Pointer hover previews values, click pins by timestamp, touch pins without
  hover preview, and keyboard focus supports `ArrowLeft`, `ArrowRight`, `Home`,
  `End`, and `Escape` to step or clear the pin. Shows the empty-history message
  when fewer than two points exist.
- **`WindSampleStrip`:** Accepts an explicit `samples` block (such as from
  `useStationLive`) or reads `station.samples` from `StationFeedProvider`.
  Instantaneous samples stay ungraded, dropouts break the trace, isolated
  samples render as dots, sub-10-minute windows show seconds on x-axis ticks,
  and keyboard navigation matches `WindHistoryChart`.
- **`TrendChart`:** Null gaps break the trace without interpolation, keyboard
  inspection matches `WindHistoryChart`, and fewer than two measured points
  show "Not measured".
- **`WindRose` & `ClimatologyRose`:** Show the empty-history or no-climatology
  message when data is missing. `ClimatologyRose` stacks wedges by the
  document's own thresholds and adds favourable share when arcs are set.
- **`FavorableShare`:** Renders nothing without `favorableDirections`, and
  shows a calm note instead of `0%` for calm-only history.
- **`StationTable` & `StationStrip`:** `stationMeta` customizes the sub-label
  under each table row's station name (defaults to source attribution).
  `StationStrip` shows an em dash for missing values, omits unsupported
  capability columns, and prints the readable reason label when unavailable.
- **`CompassFan`, `RecentSummaries`, `AirExtremes`:** `CompassFan` hides
  without `live` and shows an empty-samples message on an empty ring.
  `RecentSummaries` hides without `recentSummaries` and shows a note if the
  block has no entries. `AirExtremes` renders nothing when neither tile can be
  derived.

### Composing the station card

`StationCard` provides card context to its sub-components. Omitting `children`
renders the default four-part layout (header, instrument, chart, summary);
passing any `children` (even a conditional expression evaluating to `false` or
`null`) enables composition mode so your chosen parts render in your order.
Parts are available both as properties (`StationCard.Chart`) and flat named
exports (`StationCardChart`, etc.) for RSC boundaries. `StationCard.Chart`
forwards `plotHeight`, `windowHours`, `compareOffsetDays`, and `nightShading`
to `WindHistoryChart`, and the card shows freshness once in `StationCard.Header`
rather than repeating it inside `StationCard.Instrument`. Each part accepts
override props and throws if rendered outside `<StationCard>`.

```tsx
<StationCard stationId="launch" unit="kt">
  <StationCard.Header />
  <StationCard.Chart thresholds={{ unit: "kt", values: [6, 11, 15] }} />
  <StationCard.Summary />
</StationCard> {/* omits instrument when a table already shows current readings */}
```

### Favourable directions

`favorableDirections={[{ fromDeg: 260, toDeg: 340 }]}` uses degrees FROM
(`fromDeg > toDeg` wraps through north) and resolves like `thresholds`
([Client data](/docs/station/client-data/#display-resolution--shared-across-bindings)):
set it on `StationFeedProvider`, override per component, or pass `null` to opt
out.

Roses and dials draw an independent verdict ring (`--meteo-wind-favorable` vs
`--meteo-wind-unfavorable`); history charts, daily patterns, and sample strips
tint each vane; `Direction` tints its label and states the verdict; and
`FavorableShare` reports the percentage. Calm samples receive neither class
because calm has no direction.

## Primitives

Primitives render inline reading fragments for custom layouts. Missing values,
missing capabilities, and unavailable stations all render an em dash without
layout reflow. Calm renders the calm label (an em dash on direction is
reserved for a missing vane on a non-calm reading). Speeds render in the
display unit while keeping the unrounded m/s value in `<data value="…">`.

| Primitive | Renders |
|---|---|
| `Speed` / `Gust` / `Lull` | Rounded integer and unit label inside `<data>` (`Gust` and `Lull` show an em dash without `gustLull`) |
| `Temperature` | One decimal place with °C |
| `Pressure` | One decimal place in hPa (requires `conditions`) |
| `Direction` | Arrow glyph, compass point, and rounded degrees (calm shows the calm label; unknown direction shows an em dash; aria uses `compassSpoken` and `aria.direction`) |
| `UpdatedAt` | Relative age ("just now", "3 min ago"; `updated` strings), falling back to the absolute formatted timestamp past ~6 hours; anchored to `servedAt`/`receivedAtMs` |
| `BandChip` | Speed graded against `thresholds` with `data-band` and optional `labels` (`values.length + 1` band labels; defaults to converted speed; calm shows the calm label ungraded) |
| `Dial` | Standalone gauge from `CurrentConditions`; `size` scales the rendered box |
| `WindArrow` | Downwind arrow for `deg` (degrees FROM), `size` default 12; `aria-hidden`, so pair with text |
| `Sparkline` | Inline lull–gust band and graded mean trace with full gap handling and fixed box dimensions |
| `Readout` | Chart inspection `<output>` with bold `strong` lead and `parts` tail; set `ariaLive` to `"polite"` at rest and `"off"` while previewing |

```tsx
<StationFeedProvider feed={feed} receivedAtMs={receivedAtMs} unit="kt">
  <p>
    <Speed /> <Direction />, gusting <Gust />, <UpdatedAt />
  </p>
</StationFeedProvider>
```

Primitives resolve from [the provider](#the-provider) or accept explicit props
standalone.

## SSR and App Router

Every React module includes `"use client"`, so components import directly into
App Router trees. Components render under `renderToString`, measuring chart
widths on mount. Freshness evaluates against `receivedAtMs` on first pass so
SSR and client markup agree; pass `locale` on `StationFeedProvider` (or a
custom `formatTime`) if server and browser locales can differ. To avoid a
blank first paint, fetch the feed on the server and pass it as `initialData`:

```tsx
const body = await fetch(FEED_URL).then((r) => r.text());
const feed = parseStationFeedJson(body); // from @azohra/meteo.station
// pass { feed, receivedAtMs: Date.now() } to useStation or useStationFeed initialData
```

## Board cells

Use `StationStrip` for compact single-line rows on an overview board:

```tsx
import { StationFeedProvider, StationStrip, useStationFeed } from "@azohra/meteo.station/react";

function BoardRow({ url }: { url: string }) {
  const { feed, receivedAtMs } = useStationFeed(url);
  return (
    <div className="meteo-root">
      <StationFeedProvider feed={feed} receivedAtMs={receivedAtMs} unit="kt">
        {feed?.stations.map((station) => (
          <StationStrip key={station.id} stationId={station.id} />
        ))}
      </StationFeedProvider>
    </div>
  );
}
```

For fully custom cells, combine root formatters (`convertSpeed`,
`speedUnitLabel`, `stationFreshnessThresholds`) with `useStationFeed`,
`useFreshness`, and `FreshnessBadge`. See
[Strings and formatting](/docs/station/client-data/#strings-and-formatting) for
every exported helper.

## Stability

The package is pre-1.0. The hook signatures, provider context, component
props, and emitted class vocabulary are stable. Pin a minor version if you
rely on anything beyond them.
