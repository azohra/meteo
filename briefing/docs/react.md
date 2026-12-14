---
title: React components
description: Interactive React 18/19 briefing views with split data/selection contexts, responsive sizing, SSR support, and standalone tree-shaking.
---

`@azohra/meteo.briefing/react` wraps the briefing scene builders and live
polling store in React 18 and 19 components. Every component works both inside
`<BriefingProvider>` and standalone with explicit props, and renders via
`renderToStaticMarkup` for SSR without DOM errors.

Import the default stylesheet once at your app root:

<!-- meteo-doc-fence: ignore — JSX example with CSS side-effect import -->
```tsx title="app.tsx"
import "@azohra/meteo.briefing/styles.css";
import { ForecastDeck } from "@azohra/meteo.briefing/react";

export function ClubBriefing() {
  return (
    <ForecastDeck
      baseUrl="https://forecasts.example.org/data"
      defaultSite="dundee"
      defaultModel="hrdps-west"
    />
  );
}
```

## Provider and split contexts

`<BriefingProvider>` accepts either a live `baseUrl` (or pre-created `store`)
or preloaded `profile` / `forecasts` / `smoke` / `observations` / `siteContext`
/ `stationObservations` props. Site, model, day, active hour (`validAt`), and
display units all support both uncontrolled (`default*`) and controlled
(`selected*` + `onSelect*`, `units` + `onUnitsChange`) modes.

- **StrictMode lifecycle**: `<BriefingProvider>` calls `store.start()` on mount
  and `store.stop()` (not `destroy()`) on effect cleanup, so React 18/19
  StrictMode mount-cleanup-remount cycles resume without losing subscriptions.
- **Launch fallback**: passing `launch={null}` or omitting `launch` falls back
  to `siteContext.sites[selectedSite].elevation.elevationM`, matching
  [`analyzeForecast`](/docs/briefing/analyze/).
- **Value-stabilized units**: inline `units={{ speed: "kt" }}` objects are
  memoized by field value so downstream scenes do not recompute on parent
  re-renders.

The provider splits context into two store-free contexts exported from
`BriefingContext`:

| Hook | Subscribes to | Use when |
| --- | --- | --- |
| `useBriefingDataContext()` | Data, catalogues, site/model/day, units, `status`, `error` | Components that must not re-render on hour hover (`CompareBoard`, `SiteOverviewBoard`, toolbars) |
| `useBriefingSelectionContext()` | `selectedValidAt` and `selectValidAt` | Hour-linked companions (`Meteogram`, `Sounding`, `Hodograph`) |
| `useBriefingContext()` | Combined nullable context (`BriefingContextValue \| null`) | Standalone-capable custom consumers |
| `useBriefing()` | Combined context (throws outside `<BriefingProvider>`) | Consumers guaranteed to sit inside a provider |

Because standalone chart components import only the store-free context module,
bundling `<Meteogram />`, `<Sounding />`, `<Hodograph />`, `<CompareBoard />`,
`<SiteOverviewBoard />`, or `<MeteogramKey />` without `<BriefingProvider>`
does not pull `createBriefingStore`, `transport`, or `zod` into your bundle.

## Components

### `<ForecastDeck>`

All-in-one club view combining site picker, model and day pill groups
(`role="group"` with `aria-pressed`), cross-model thermal-window agreement bar,
`<Meteogram />`, a toggleable `<Sounding />` + `<Hodograph />` pair,
`<CompareBoard />` (when two or more models exist), and `<SiteOverviewBoard />`
(when two or more sites exist). Reuses an ancestor `<BriefingProvider>` when no
own data props are passed.

Props extend `BriefingProviderProps` (minus `children`) with:
`defaultShowCompanions` (default `true`), `showCompareBoard` (default `true`),
`showSiteOverview` (default `true`), `includeStylesheet` (default `true`), and
`className`.

### `<Meteogram>` and `<MeteogramKey>`

`<Meteogram>` renders the overlay/unit toolbar (`showControls`, default
`true`), live cursor readout (`showReadout`, default `true`), responsive SVG
stage (`useMeasuredWidth` with `ResizeObserver`), and optional inline legend
(`showKey`, default `false`, forwarding `keyOptions`).

- Pointer hover previews hours and altitudes; selecting pins; leaving the plot
  or pressing `Escape` restores `selectedValidAt` to the pinned hour (or `null`
  when unpinned) so linked soundings and hodographs do not stay stranded on the
  exit hour.
- Keyboard arrows step hours (`ArrowLeft` / `ArrowRight`) and wind-barb levels
  (`ArrowUp` / `ArrowDown`).
- Unit controls update provider units when inside `<BriefingProvider>`, invoke
  `onUnitsChange`, and remain interactive even when an initial `units` prop is
  supplied without `onUnitsChange`.
- When `dateKey` is set without explicit `hours`, the daylight display window
  (07:00-21:00) applies by default; pass `includeNightHours` to show all 24
  hours.

`<MeteogramKey>` renders a responsive legend SVG from either a `MeteogramScene`
(`scene`, plus optional `keyOptions`) or a prebuilt `KeySpec` (`spec`).

### `<Sounding>` and `<Hodograph>`

Both follow `BriefingProvider`'s `selectedValidAt`, falling back to the
day-scoped peak-`w*` hour (`defaultValidAtFor`) when no hour is hovered or
pinned.

- Interactive `<Sounding>` enables `dryAdiabats`, `moistAdiabats`, `buoyancy`,
  and `triggerTemperature` by default, formats buoyancy `ΔTv` using
  `convertTemperatureDelta` for °C and °F, sizes compactly (`300-400` px tall
  unless `heightPx` is passed), and supports `ArrowUp` / `ArrowDown` / `Escape`
  level stepping.
- Interactive `<Hodograph>` sizes compactly (`240-340` px unless `sizePx` is
  passed), sets `showCaption={false}` on the SVG whenever `showReadout` is
  visible to avoid repeating the climb-band/shear summary, formats pressure
  levels via `formatPressure` (`hPa` or `kPa`), and supports `ArrowUp` /
  `ArrowDown` / `Escape` stepping across wind points.

### `<CompareBoard>` and `<SiteOverviewBoard>`

- `<CompareBoard>` subscribes only to `BriefingDataContext` so hovering
  `<Meteogram>` never re-runs `analyzeForecast` or `compareAnalyses`. Supports
  `modelLabels` (merged over `models.json` labels) and `selectableModels` to
  restrict clickable rows.
- `<SiteOverviewBoard>` subscribes only to `BriefingDataContext`, defaults to
  neutral `"factual"` mode (pass `mode="ranked"` to order and badge by
  `flyableSiteIds`), exposes `aria-sort` on sortable column headers, separates
  non-hazard `"lee wave"` notes (`data-tone="accent"`) from hazard alerts
  (`data-tone="alert"`), and prints `"no alerts"` when a row has no flags.

## Low-level SVG views and hooks

The subpath also exports the stateless SVG components (`MeteogramSvg`,
`MeteogramKeySvg`, `SoundingSvg`, `HodographSvg`, `CompareBoardSvg`) and
`useMeasuredWidth` for custom React layouts.
