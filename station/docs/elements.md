---
title: Custom elements
description: "The station components as light-DOM custom elements, with registration, the provider element, attributes and properties, each tag's surface, card composition, and server HTML."
---

`@azohra/meteo.station/elements` provides the station UI as light-DOM custom
elements, an independent peer to the [React binding](/docs/station/react/)
built on the same formatting, geometry, and
[client stores](/docs/station/client-data/). Both bindings share one
[stylesheet](/docs/station/theming/) and emit byte-identical DOM verified by a
parity suite.

## Registration

```html
<script type="module">
  import "@azohra/meteo.station/elements/register"; // defines every meteo-* tag
</script>
```

Because the package ships as npm ESM, browsers resolve the bare specifier via
a bundler, import map, or module CDN (or serve the bundled module and
`styles.css` directly as static assets).

To control registration timing or pass a scoped `CustomElementRegistry`,
import `defineMeteoElements` from `@azohra/meteo.station/elements` instead. It
is idempotent and defines provider tags before consumer tags. Tag names are
fixed.

Elements render in light DOM with no shadow roots and set `display: contents`
on the host, so stylesheets, tokens, and CSS layout behave identically to
React.

## The provider element

`<meteo-station-feed>` manages polling and supplies display defaults to
descendant tags:

```html
<meteo-station-feed src="/api/wind" station="launch"
    unit="kmh" locale="en-CA" thresholds='{"unit":"kmh","values":[12,20,28]}'>
  <meteo-station-card></meteo-station-card>
  <meteo-station-table></meteo-station-table>
</meteo-station-feed>
```

- `src` is the handler's mount base; polling, optional `/current` folding
  (when `station` is set), and clock rules follow
  [Client data](/docs/station/client-data/). `poll-seconds` and
  `current-poll-seconds` override cadence, `live` subscribes to `${src}/live`
  for live-capable stations when `station` is set, `paused` halts polling while
  keeping the held document, and `refresh()` fetches immediately.
- Without `src`, set the `feed` and `receivedAtMs` properties directly. When
  both `src` and seeded `.feed`/`.receivedAtMs` are provided, the seeded data
  stays visible until the first fetch settles.
- `unit`, `locale`, and `thresholds` work as attributes; `strings`,
  `formatTime`, `thresholds`, and `fetchInit` work as JS properties.
- Dispatches `meteo-feed` (`{ feed, receivedAtMs }`) on updates and
  `meteo-error` (`{ error }`) on poll errors (also exposed as `.error`), with
  `bubbles: true` and `composed: true`.

## Attributes vs properties

Scalars are HTML attributes (`station-id`, `unit`, `served-at`,
`received-at-ms`, `width`, `series`, …). Objects, arrays, and functions are JS
properties (`station`, `stations`, `feed`, `strings`, `formatTime`,
`thresholds`, `stationMeta`, `points`, `favorableDirections`, `labels`), and
properties assigned before upgrade are preserved.

Every per-station tag accepts `station-id` (or the `station` property),
`served-at`, `received-at-ms`, `strings`, and `formatTime`, all optional inside
`<meteo-station-feed>`. The table below lists only tag-specific additions.

For `thresholds`
([three-way resolution](/docs/station/client-data/#display-resolution--shared-across-bindings)),
omitting the attribute inherits ambient thresholds, a JSON object sets a
value, and `thresholds="none"` (or setting the property to `null`) opts out.
Invalid JSON logs a warning and counts as omitted.

## The tags

Tags follow the same capability gating, calm rules, and absence behaviour as
their React twins ([Components](/docs/station/react/#components),
[Primitives](/docs/station/react/#primitives), and
[What your hardware shows](/docs/station/what-your-hardware-shows/)). Only
`Readout` (internal to charts) has no standalone tag.

| Tag | React twin | Tag-specific attributes and properties |
|---|---|---|
| `<meteo-station-card>` | `StationCard` | `compose`, `thresholds`, `unit`; authored children enable [composition](#composing-the-station-card) |
| `<meteo-station-card-header>` `-instrument` `-chart` `-summary` | `StationCard.Header` et al. | Instrument and chart take `thresholds`/`unit` (chart also `plot-height`, `window-hours`, `compare-offset-days`, `night-shading`); all four take `strings`/`formatTime`. Throws outside `<meteo-station-card>` |
| `<meteo-current-conditions>` | `CurrentConditions` | `thresholds`, `unit` |
| `<meteo-wind-history-chart>` | `WindHistoryChart` | `plot-height`, `window-hours`, `compare-offset-days` (`1\|2\|3`), `night-shading`, `thresholds`, `unit` |
| `<meteo-wind-sample-strip>` | `WindSampleStrip` | `plot-height`, `station-name`, `favorable-directions`, `unit`; `samples` property (or ambient `station.samples` under `<meteo-station-feed live>`) |
| `<meteo-trend-chart>` | `TrendChart` | `series="temperature\|pressure"` (required) |
| `<meteo-wind-rose>` | `WindRose` | `sector-count` (default 16), `thresholds`, `favorable-directions` ([below](#favourable-directions)); `points` property |
| `<meteo-daily-pattern>` | `DailyPattern` | `slot-minutes` (default 180), `utc-offset-minutes` (default 0), `plot-height`, `thresholds`, `unit`, `favorable-directions`; `points` property |
| `<meteo-favorable-share>` | `FavorableShare` | `favorable-directions`; `points` property |
| `<meteo-climatology-rose>` | `ClimatologyRose` | `months` / `slots` (JSON integer arrays), `favorable-directions`, `station-name`; `document` property |
| `<meteo-climatology-daily-pattern>` | `ClimatologyDailyPattern` | `months`, `plot-height`, `thresholds`, `unit`, `favorable-directions`, `station-name`; `document` property |
| `<meteo-station-table>` | `StationTable` | `unit`; `stations` property, `stationMeta` property: `(station) => string \| Node \| null` |
| `<meteo-station-strip>` | `StationStrip` | `unit` |
| `<meteo-air-matrix>` | `AirMatrix` | `stations` property; tracks its own open/closed disclosure state |
| `<meteo-freshness-badge>` | `FreshnessBadge` | `status="live\|aging\|stale"` (any other value renders nothing) |
| `<meteo-compass-fan>` | `CompassFan` | `favorable-directions`; `samples` property |
| `<meteo-recent-summaries>` | `RecentSummaries` | `favorable-directions`, `unit`; `summaries` property |
| `<meteo-air-extremes>` | `AirExtremes` | `now-ms` (pins the clock, mainly for tests) |
| `<meteo-dial>` | `Dial` | `size`, `no-calm-word`, `thresholds`, `unit` |
| `<meteo-sparkline>` | `Sparkline` | `width`, `height`, `no-band`, `thresholds` |
| `<meteo-wind-arrow>` | `WindArrow` | `deg` (degrees FROM, default 0), `size` (default 12); `aria-hidden` |

Station resolution follows
[display-resolution rules](/docs/station/client-data/#display-resolution--shared-across-bindings)
and throws an error naming `<meteo-station-feed>` when no station resolves.

### Text atoms

Inline tags mirror the React [primitives](/docs/station/react/#primitives)
with identical formatting, calm, and absence rules: `<meteo-speed>`,
`<meteo-gust>`, and `<meteo-lull>` (`unit` attribute), `<meteo-temperature>`,
`<meteo-pressure>`, `<meteo-direction>`, `<meteo-updated-at>`, and
`<meteo-band-chip>` (`labels` property).

```html
<meteo-station-feed src="/api/wind" unit="kt">
  <p>
    <meteo-speed></meteo-speed> <meteo-direction></meteo-direction>,
    gusting <meteo-gust></meteo-gust>, <meteo-updated-at></meteo-updated-at>
  </p>
</meteo-station-feed>
```

### Favourable directions

Resolution, rendering, and calm rules match
[Favourable directions](/docs/station/react/#favourable-directions) on the
React page. Pass JSON via the `favorable-directions` attribute (`"none"` opts
out) or assign the `favorableDirections` property directly:

<!-- meteo-doc-fence: ignore — a page fragment; the package declares no tag-name map for querySelector -->
```js
document.querySelector("meteo-station-feed").favorableDirections =
  [{ fromDeg: 260, toDeg: 340 }]; // degrees FROM; sectors may wrap through north
```

## Composing the station card

Empty `<meteo-station-card>` renders the full default card. Any authored child
(element or non-whitespace text) enables composition mode on first render; set
the `compose` attribute to keep an empty card in composition mode when
appending children dynamically.

```html
<meteo-station-card station-id="launch">
  <meteo-station-card-header></meteo-station-card-header>
  <meteo-station-card-chart thresholds='{"unit":"kt","values":[6,11,15]}'></meteo-station-card-chart>
  <meteo-station-card-summary></meteo-station-card-summary>
</meteo-station-card>
```

## Client rendering and server HTML

Elements render client-side light DOM with no declarative shadow DOM or
hydration. Server HTML can include the tags with static fallback children,
which each element replaces on upgrade (except `<meteo-station-card>`, where
authored children trigger composition mode). For server-rendered hydrated
HTML, use the [React binding](/docs/station/react/#ssr-and-app-router).

## Stability

The package is pre-1.0. Tag names, attributes, properties, and the emitted
class vocabulary are stable. Pin a minor version if you rely on anything
beyond them.
