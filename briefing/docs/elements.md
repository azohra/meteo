---
title: Custom elements
description: Light-DOM web components for HTML, Astro, and framework-free pages with strict SVG namespaces, ambient context, and bubbling DOM events.
---

`@azohra/meteo.briefing/elements` provides eight light-DOM custom elements with
full feature parity alongside the [React components](/docs/briefing/react/).
All SVG markup mounts strictly through `document.createElementNS`, and styling
is controlled by `@azohra/meteo.briefing/styles.css` in `@layer meteo-briefing`.

## Register and mount

Import `/elements/register` for side-effect registration, or call
`defineMeteoBriefingElements(registry?)` explicitly (idempotent; skips tags
already defined by another constructor):

```html title="briefing.html"
<script type="module">
  import "@azohra/meteo.briefing/styles.css";
  import "@azohra/meteo.briefing/elements/register";
</script>

<meteo-forecast-deck
  src="https://forecasts.example.org/data"
  site="dundee"
  model="hrdps-west"
></meteo-forecast-deck>
```

You can also compose individual elements inside `<meteo-briefing>`:

```html title="composed.html"
<meteo-briefing src="https://forecasts.example.org/data" site="dundee">
  <meteo-meteogram show-key></meteo-meteogram>
  <div class="meteo-briefing-companions">
    <meteo-sounding></meteo-sounding>
    <meteo-hodograph></meteo-hodograph>
  </div>
  <meteo-compare-board></meteo-compare-board>
  <meteo-site-overview></meteo-site-overview>
</meteo-briefing>
```

## Element catalogue

| Tag | Class | Role |
| --- | --- | --- |
| `<meteo-briefing>` | `BriefingElement` | Light-DOM context and live-store provider (`src`, `site`, `model`, `day`, `valid-at`, `time-zone`, `units`, `*-unit`, `poll-interval-ms`, `paused`) |
| `<meteo-forecast-deck>` | `ForecastDeckElement` | All-in-one deck: site picker, model/day pill groups, cross-model agreement bar, Meteogram, toggleable sounding + hodograph, compare board, and site overview |
| `<meteo-meteogram>` | `MeteogramElement` | Interactive Meteogram with default toolbar (`hide-controls` or `show-controls="false"` to opt out), live readout (`Alt`, `Wind`, `T`, `Td`, `Air`, `Obs`), keyboard arrows, and optional `show-key` |
| `<meteo-meteogram-key>` | `MeteogramKeyElement` | Responsive legend SVG from `.scene` (+ `.keyOptions`) or `.spec`, with `max-width-px` and `include-stylesheet` |
| `<meteo-sounding>` | `SoundingElement` | Linked vertical profile with `floor-m`, `top-m`, `width-px`, `height-px`, `show-readout`, `include-stylesheet`, °C/°F `ΔTv`, and `ArrowUp` / `ArrowDown` / `Escape` navigation |
| `<meteo-hodograph>` | `HodographElement` | Linked polar wind profile with `size-px`, `floor-m`, `top-m`, `show-readout`, `include-stylesheet`, `pressure-unit`, `Isobar` readout, and `ArrowUp` / `ArrowDown` / `Escape` navigation |
| `<meteo-compare-board>` | `CompareBoardElement` | Multi-model daily board with cached scene analysis across hover ticks, `.modelLabels`, `.selectableModels`, and `include-stylesheet` |
| `<meteo-site-overview>` | `SiteOverviewElement` | Sortable multi-site table with cached `compareSites` analysis, `aria-sort` headers, `heading`, `mode="factual" \| "ranked"`, separate `"lee wave"` accent badges, and `"no alerts"` |

## Properties, attributes, and unit precedence

Every element upgrades JS properties assigned before custom-element definition
(`profile`, `forecasts`, `smoke`, `observations`, `aotObservations`,
`stationObservations`, `siteContext`, `models`, `sites`, `launch`,
`launchWindows`, `units`, `fetch`, `store`, `overlays`, `markerStride`,
`stripLabels`, `keyOptions`, `scene`, `spec`, `analyses`, `modelLabels`,
`selectableModels`, `overview`, `inputs`).

- **Display units**: pass JSON via `units='{"speed":"kt"}'` or individual
  attributes (`speed-unit`, `altitude-unit`, `temperature-unit`,
  `pressure-unit`), or set `.units` in JS. Clicking a unit toggle in
  `<meteo-meteogram>` dispatches a bubbling `meteo-units-change` event that
  `<meteo-briefing>` handles to synchronize `<meteo-sounding>`,
  `<meteo-hodograph>`, `<meteo-compare-board>`, and `<meteo-site-overview>`.
  Setting `.units` or a `*-unit` attribute programmatically resets any prior
  local toggle override.
- **Batched updates**: `BriefingElement.batch(fn)` coalesces multiple property
  and attribute mutations into one subscriber notification (used internally by
  `<meteo-forecast-deck>`).
- **Custom fetch**: assigning `.fetch` on an already-connected
  `<meteo-briefing>` or `<meteo-forecast-deck>` with `src` recreates the store
  against the new `fetch` implementation.
- **Fixed sizing**: passing `width-px` on `<meteo-meteogram>` or
  `<meteo-sounding>`, `size-px` on `<meteo-hodograph>`, or `max-width-px` on
  `<meteo-meteogram-key>` disconnects `ResizeObserver` and renders at the exact
  requested dimension.

## Bubbling custom events

All interaction events bubble with `composed: true` so outer page scripts and
`<meteo-briefing>` can listen on any ancestor:

| Event | Dispatched by | `event.detail` |
| --- | --- | --- |
| `meteo-select` | `<meteo-meteogram>` | `{ validAt, hourIndex, altitudeM, pinned }` |
| `meteo-model-select` | `<meteo-compare-board>`, `<meteo-forecast-deck>` | `{ model, member? }` |
| `meteo-site-select` | `<meteo-site-overview>`, `<meteo-forecast-deck>` | `{ siteId, summary? }` |
| `meteo-units-change` | `<meteo-meteogram>` | Resolved `ResolvedDisplayUnits` (`{ speed, altitude, temperature, pressure }`) |
