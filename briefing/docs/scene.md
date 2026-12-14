---
title: Build a scene graph
description: Turn one validated profile into serializable chart geometry and pointer queries.
---

`buildMeteogramScene(profile, options)` converts a validated profile into plain
serializable geometry: scales, axes, metric strips, iso-band fields, series
paths, wind barbs, labels, markers, and hit-testing data. Because the scene
contains no DOM references or functions, it crosses worker boundaries and
serializes to JSON without loss. For interactive containers that resize or
re-layout frequently, split the work with `prepareMeteogramData(profile, dataOptions)`
(derivations, smoke/observation joins, and field grids) and
`layoutMeteogramScene(dataModel, layoutOptions)` (width, height, barb density,
and labels). Full option and output types live in
[`briefing/src/scene/types.ts`](https://github.com/azohra/meteo/blob/main/briefing/src/scene/types.ts).

![A rendered Meteogram with outlined regions naming the MeteogramScene collections that draw each part, from the time-height plot and axes to the strips, launch line, and selected-hour column.](figures/scene-anatomy.svg)

```ts title="build-scene.ts"
import type { SiteForecast } from "@azohra/meteo.briefing/contract";
import { buildMeteogramScene, cursorReading } from "@azohra/meteo.briefing/meteogram";

export function sceneAndFirstReading(profile: SiteForecast, olderProfileTimeZone?: string) {
  const timeZone = profile.site.timeZone ?? olderProfileTimeZone;
  if (!timeZone) throw new Error("older profile needs an explicit IANA timezone");
  const scene = buildMeteogramScene(profile, {
    timeZone,
    // The caller picks the launch: here the sample's Test Hill pick
    // from site-context.json. Omit it and no launch marker renders.
    launch: { name: "Test Hill", elevationM: 1225.1 },
    hours: profile.hours.slice(0, 8),
    overlays: { thermalIndex: true, windShear: true },
    widthPx: 900,
    plotHeightPx: 380,
    hourLabel: "12h",
    barbStride: "auto",
    markerStride: {
      cloudBase: { every: 2 },
      usableLiftTop: { every: 2 },
    },
    stripLabels: { thermalStrength: "LIFT" },
  });

  const reading = cursorReading(
    scene,
    scene.scales.plotLeft + 5,
    scene.scales.plotTop + 5,
  );
  return { scene, reading };
}
```

## Launch, hour window, and overlays

- **Launch marker (`options.launch`)**: profiles record model terrain
  (`site.modelElevationM`) rather than launch height. Pass `{ elevationM,
  name? }` (typically the `elevation` pick from
  [`site-context.json`](/docs/briefing/site-context-document/)) to render a
  launch line; omit it and `scene.launch` is `null`. Turning off the `launch`
  overlay hides the line even when a launch is supplied.
- **Hour window and timezone**: select hours with `hourIndices` (takes
  precedence), `hours` (matched by `validAt`), or `hours: { timeZone, dateKey,
  includeNightHours? }` for one local day; omitting all three renders every
  hour. By default, `dateKey` windows the day to daylight hours (07:00-21:00
  local); set `includeNightHours: true` to include overnight hours. `timeZone`
  is always required — pass `profile.site.timeZone` or a caller fallback for
  older profiles.
- **Units (`options.units`)**: accepts `DisplayUnits` (`speed`: `"kmh" | "kt" | "mph" | "mps"`,
  `altitude`: `"m" | "ft"`, `temperature`: `"C" | "F"`, `pressure`: `"kPa" | "hPa"`).
  Defaults preserve metric output (`kmh`, `m`, `C`, `kPa`). Scene numeric
  quantities remain SI while axis ticks, strips, gusts, isotherms, and wind
  barbs format in the chosen units.
- **Overlays and options**: every data layer except axes and frame has a toggle
  in `overlays` (`DEFAULT_OVERLAYS`), including `surfaceTemperature` (on by
  default, plotting surface temperatures along the plot floor) and
  `stationObservations` (on by default when station data is supplied). Missing
  document fields render nothing instead of zero. `capeClasses` defaults to
  `DEFAULT_CAPE_CLASSES`, `smooth` applies 1-2-1 smoothing to cloud base and
  usable lift, and `sinkRateMps` recomputes usable-lift top on deterministic
  profiles (no-op on ensembles). Colours are applied at render time via
  `--meteo-gram-*` CSS tokens.

## Smoke, observations, and strip provenance

Every strip declares `provenance: "model" | "crossModel" | "measurement"`.
Strips belonging to the viewed model render above the provenance divider;
cross-model smoke and satellite measurement strips render below `scene.stripDivider`
(*"other sources · outside this model's physics"*) with inline `sourceLabel` text.

| Strip / option | Provenance and zone | Rendering, quality, and key rules |
| --- | --- | --- |
| Profile `hours[].smoke` | `model` (above divider) | Radiatively coupled smoke (HRRR) needs no extra label. Passive smoke shows inline *"this model's forecast · outside its radiation scheme"*. Takes precedence over `options.smoke`; `scene.smokeSource` records model and run. |
| `options.smoke` (RAQDPS) | `crossModel` (below divider) | Joined per hour by `validAt` when the profile lacks smoke; sources are never blended. `cursorReading` exposes `smokeSurfaceUgm3` and `smokeAot`. |
| `options.smokeAdjusted` | Alternate scene view | Derates w* by slant-path smoke transmittance and re-derives usable lift, setting `scene.smokeAdjustment` (`KeySpec.smokeAdjusted`). No-ops when no smoke exists or `semantics.smoke === "radiativelyCoupled"`. |
| `options.observations` (**Sun**) | `measurement` (below divider) | Plots GOES-18 DSR at native cadence (`scene.observationSource`). Shading deepens as `1 - observedTransmittance` (`KeySpec.measuredDimming`). DSR `quality: 1` entries render as dimmed `degradedDots` off the line and never shade dimming cells. Pointer readings expose `observedIrradianceWm2`, `observedIrradianceQuality`, and `observedTransmittance`. |
| `options.aotObservations` (**AOT**) | `measurement` (below divider) | Plots GOES-18 550 nm AOD at native cadence (`scene.aotObservationSource`), sharing the smoke haze encoding (`KeySpec.smokeHaze`, full tint at AOT 3). Medium-quality `quality: 1` entries join the line per operational smoke validation; `observedAotQuality` stays in pointer readings for high-only filters. Non-AOT documents contribute nothing. |
| `options.stationObservations` (**Observed**) | Surface station lane | Overlays live or historical `ObservedStationSeries` wind barbs, gust labels, and temperature on a dedicated **Observed** lane above the hour axis when points overlap the rendered window (`dataModel.hasStationObservationsInWindow`). Toggle with `overlays.stationObservations`. Pointer readings expose `observedWindSpeedMps`, `observedWindDirectionDeg`, `observedWindGustMps`, and `observedTemperatureC`. |

Shared rules for measurement strips (**Sun** and **AOT**):

- Lines stop where measurements stop instead of extending to plot edges.
- Gaps wider than `measurementGapMinutes` (default `45`) break the line rather
  than interpolating across outages.
- Isolated samples render as `MetricStrip.dots`.
- Unmeasured future hours after `MetricStrip.measuredToX` render with a pending
  tint, visually separate from retrieval gaps.
- Dimming/haze cells and pointer readings join to the nearest measurement per
  hour while the line plots every accepted sample.

## Field bands and suppression

Continuous fields (`stability`, `clouds`, `thermalIndex`, `windShear`,
`relativeHumidity`, `verticalVelocity`) render as interpolated iso-bands from
`sampledFieldPaths`. Each path combines outer and inner outlines and must be
filled with `fill-rule="evenodd"` (handled by `renderMeteogramSvg`). Lower-level
helpers (`windBarbParts`, `curvedPath`, `interpolateVertical`) are also
exported. In the optional `buoyancyShear` strip, hours with buoyancy and zero
shear receive class `meteo-gram-bs-unopposed`, reserving blank cells for
undefined ratios.

Passing the catalogue entry's `options.capabilities` enables the minimum-level
guard for vertical velocity: if fewer than three declared
`verticalVelocityLevels` fall inside the altitude window (common on high sites
under RDPS), the `verticalVelocity` layer is omitted and recorded in
`scene.suppressed` with a plain-text `reason`. `buildKeySpec` inspects rendered
`fields` only, so suppressed layers stay out of the key. Without
`capabilities`, no suppression guard runs.

## Geometry, barbs, markers, and wind windows

| Option | Purpose | Behaviour |
| --- | --- | --- |
| `widthPx` | Fit a known container width | Solves `scene.scales.columnWidth` after windowing; overrides `columnWidthPx` |
| `columnWidthPx` | Fixed horizontal scroll pitch | Pixels per hour when `widthPx` is absent (default `44`) |
| `minColumnWidthPx` / `maxColumnWidthPx` | Clamp pitch density | Bounds resolved column pitch; minimum wins conflicts |
| `fitMinColumns` | Prevent short-window stretching | Floor on divisor used by `widthPx` fit (default `1`) |
| `plotHeightPx` | Set plot panel height | Panel height in px (default `340`); strips keep fixed heights |
| `svgHeightPx` | Fit total chart height | Solves panel height from strip-stack and label geometry (min `1` px); overrides `plotHeightPx` |
| `hourLabel` | Axis label format | `"24h"`, `"12h"`, or `(validAt, timeZone) => string`; updates aria label |
| `stripLabels` | Rename strip headings | Visible text only; keys and CSS classes stay stable |

Pass pitch bounds and `fitMinColumns` alongside `widthPx` in a single build
rather than building twice to inspect gutters.

`barbStride` defaults to `"auto"`, widening only when column pitch is narrower
than the barb footprint; `barbMinGapPx` and `barbScale` also scale from column
pitch unless overridden. Gust labels share the resolved hour stride. Surface
barbs render at `scales.surfaceWindY` rather than `y(floorM)`. `markerStride`
repeats wing and cloud markers every *n* hours from `selectedHourIndex` (using
a stacked glyph where usable lift meets cloud base); without it, one marker
appears at the selected hour.

`launchWindows` accepts acceptable meteorological FROM arcs in degrees
(wrapping north when `fromDeg > toDeg`, e.g., `{ fromDeg: 315, toDeg: 45 }`).
Because launch direction is a caller judgment, omitting it renders no
wind-window row. When supplied, each hour's surface p50 direction is tested and
emitted in `scene.windWindow` — rendered between the plot floor and hour labels
as filled triangles (in window) and open circles (out of window), themed with
`--meteo-gram-wind-window-*`.

## Hit-testing and selection

Use the exported pointer queries so overlays and tooltips share the scene's
scales:

- `clientPointToScene(scene, rect, clientX, clientY)`: maps client pixels into
  scene coordinates (returns `null` on zero-area rects such as hidden tabs).
- `hourIndexForX(scene, x, { clamp? })`: column under `x`, or nearest edge
  column when `clamp: true`.
- `cursorReading(scene, x, y)`: interpolates temperature, dew point, wind,
  lapse, stability class, and whole-column smoke/observation values at `(x, y)`.
- `drawnBarbsForHour(scene, hourIndex)` / `nearestDrawnBarb(scene, hourIndex,
  y)`: inspects rendered barbs after stride and gap thinning; use
  `BarbPlacement.surface` to distinguish the surface barb (rendered at
  `scales.surfaceWindY`) from an altitude level near the floor.
- `xForTime(scene, validAt, { clamp? })`: sub-hour x-coordinate for time
  cursors and solar markers.
- `hourIndexForValidAt(scene, validAt)`: looks up an hour index by timestamp so
  pinned selections survive window rebuilds.

Each `scene.sampling` entry also exposes `cloudCapped` and `capeCapped`
(returning `null` when lift top or CAPE/CIN is absent) so inspector copy
matches rendered strip cells.

Pass `options.selection: { hourIndex, altitudeM? }` to highlight a chosen
column and snap a ring to the nearest rendered barb (`scene.selection`, themed
by `--meteo-gram-selection`, independent of the peak-W* `selectedHourIndex`).
Call `resolveSelection(scene, selection)` directly to compute identical
geometry for hover previews without rebuilding the scene. See
[Wire an inspector](/docs/briefing/wire-an-inspector/) for pointer and pin
state handling.
