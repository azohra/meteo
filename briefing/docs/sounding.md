---
title: "The sounding"
description: "Render one forecast hour as a vertical profile of the flyable band: temperature, dew point, a lifted parcel, and wind from the model's published levels."
---

`@azohra/meteo.briefing/sounding` renders one forecast hour of a validated
profile as a vertical slice — temperature, dew point, a lifted parcel, derived
height marks, and a right-margin wind-barb ladder — using the same two-step
scene graph and deterministic SVG pipeline as the Meteogram. If you have not
rendered a profile yet, start at
[Render a first Meteogram](/docs/briefing/render-first-meteogram/).

## Linear flyable-band profile

The chart plots linear height (metres MSL from `site.modelElevationM` by
default, or feet when configured) against linear temperature (°C by default, or
°F) instead of a skew-T. Because profile documents publish only flyable-band
levels (up to 600 hPa on deterministic models, and fewer on ensembles), the
plot stops at the top published level and states that ceiling below the axis
instead of implying upper-air data. Unpublished derived heights omit their
marks, and hours missing required medians return `null`.

## Build a scene for one hour

`buildSoundingScene(profile, options)` selects an hour exclusively by
`options.validAt`, returning `null` if that instant is absent and echoing
`validAt` back for Meteogram pairing:

```ts title="build-sounding.ts"
import type { SiteForecast } from "@azohra/meteo.briefing/contract";
import { buildSoundingScene, renderSoundingSvg } from "@azohra/meteo.briefing/sounding";

export function soundingAt(profile: SiteForecast, validAt: string): string | null {
  const scene = buildSoundingScene(profile, {
    validAt,
    // Supply the launch elevation if you want the mark; the document
    // has none.
    launch: { elevationM: 1225.1 },
  });
  if (scene === null) return null; // the profile does not publish this instant
  return renderSoundingSvg(scene, { idPrefix: "club-sounding" });
}
```

Take `validAt` and axis bounds from an existing Meteogram scene so the two
charts share one altitude scale:

```ts title="drive-from-meteogram.ts"
import type { SiteForecast } from "@azohra/meteo.briefing/contract";
import { buildMeteogramScene } from "@azohra/meteo.briefing/meteogram";
import { buildSoundingScene } from "@azohra/meteo.briefing/sounding";

export function soundingForSelectedHour(profile: SiteForecast, timeZone: string) {
  const meteogram = buildMeteogramScene(profile, { timeZone });
  const validAt = meteogram.hourValidAts[meteogram.selectedHourIndex];
  return buildSoundingScene(profile, {
    validAt,
    // Pin the altitude axis to the Meteogram's own domain so the two
    // charts read against the same scale.
    floorM: meteogram.scales.floorM,
    topM: meteogram.scales.topM,
  });
}
```

By default, the altitude domain spans `site.modelElevationM` to a padded ceiling
above all levels, derived heights, and `launch` across the full profile so the
axis stays fixed while scrubbing hours. Override geometry with `floorM`, `topM`,
`widthPx`, `heightPx`, and `units` (`DisplayUnits`: speed, altitude,
temperature, pressure), and toggle layers via `overlays`
(`DEFAULT_SOUNDING_OVERLAYS`: `temperature`, `dewPoint`, `parcel`, `wind`,
`boundaryLayerTop`, `cloudBase`, `usableLiftTop`, `launch`, plus opt-in
thermodynamic layers `dryAdiabats`, `moistAdiabats`, `buoyancy`, and
`triggerTemperature`).

For the same `validAt` hour,
[`@azohra/meteo.briefing/hodograph`](/docs/briefing/hodograph/)
(`buildHodographScene`, `renderHodographSvg`) plots the wind profile as a polar
spiral with the climb-band shear vector and interactive level hit-testing.

## Vertical resolution and parcel trace

- **Published levels**: every published level and the surface sample appear as
  dots joined by straight solid segments, with the count and top printed below
  the plot (e.g. `5 published levels · top of column 2538 m`). No curved
  interpolation implies hidden structure between levels.
- **Ensembles**: p25-p75 spread envelopes render behind the traces and marks at
  published levels using straight segments.
- **Wind ladder**: unthinned — one barb at the surface and one per published
  level using 5, 10, and 50 unit feathers (km/h by default; configurable via
  `DisplayUnits`).
- **Lifted parcel and LCL**: a dashed trace lifts the surface parcel (p50 on
  ensembles, with no envelope) dry-adiabatically to its LCL and moist
  pseudo-adiabatically above, marking the LCL when inside the altitude domain.
  Horizontal separation between parcel and environment traces shows buoyancy.

## Hit-testing

`readingAtAltitude(scene, y)` linearly interpolates temperature, dew point,
dew-point depression, wind speed and direction, parcel temperature, and
virtual-temperature buoyancy at scene coordinate `y` (matching the chart's
straight segments, returning `null` above the column or on missing fields).
`yForAltitude`, `altitudeForY`, and `xForTemperature` expose the plot scales
for custom overlays.

## Reference SVG, self-labelling, and theming

`renderSoundingSvg(scene, { idPrefix })` outputs deterministic SVG with
two-decimal geometry; give each sounding on a page a unique `idPrefix`.

Traces and marks label themselves directly on the plot:

- Traces print their name beside a colour chip at the surface end.
- Altitude marks and the LCL print their name and height on the clearer side of
  the plot, stacking without overlap and adding leader ticks when displaced.
- `buildSoundingKeySpec(scene)` therefore keys only unlabelled encodings (level
  dot, ensemble envelope, calm circle — three entries at most). Pass
  `selfLabeled` (`SOUNDING_SELF_LABELED` for the full set) to include
  self-labelling items in the key, render with `renderSoundingKeySvg`, and
  rebuild the key after overlay toggles.

Styling uses `--meteo-sounding-*` custom properties (`SOUNDING_TOKEN_DEFAULTS`,
`SOUNDING_TRACE_TOKENS`, `SOUNDING_MARK_TOKENS`) — matching shared Meteogram
colours while remaining independent of `--meteo-gram-*`. Override tokens on an
ancestor (as on the [SVG renderer page](/docs/briefing/svg/)) or pass
`stylesheet: null` to supply external CSS. All encodings pair colour with dash
pattern, dots, or inline text.
