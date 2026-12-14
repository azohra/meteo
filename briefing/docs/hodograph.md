---
title: Polar hodograph
description: Plot one forecast hour's vertical wind profile as a polar (u, v) spiral with climb-band shear vectors, level hit-testing, and deterministic SVG.
---

`@azohra/meteo.briefing/hodograph` builds a renderer-independent polar `(u, v)`
wind profile for one forecast hour and serializes it to deterministic SVG. Wind
vectors plot in standard meteorological hodograph space: a westerly wind (FROM
270°) moves eastward (`+u`, right) and a southerly wind (FROM 180°) moves
northward (`+v`, up).

## Build a scene for one hour

`buildHodographScene(profile, options)` selects an hour by `options.validAt`
and returns `null` when that instant is absent or lacks required surface
medians.

```ts title="build-hodograph.ts"
import type { SiteForecast } from "@azohra/meteo.briefing/contract";
import { buildHodographScene, renderHodographSvg } from "@azohra/meteo.briefing/hodograph";

export function hodographAt(profile: SiteForecast, validAt: string): string | null {
  const scene = buildHodographScene(profile, {
    validAt,
    launch: { elevationM: 1225.1 },
    sizePx: 320,
    units: { speed: "kmh", altitude: "m" },
  });
  if (scene === null) return null;
  return renderHodographSvg(scene, { idPrefix: "club-hodo" });
}
```

### Options

| Option | Purpose | Default |
| --- | --- | --- |
| `validAt` | UTC forecast instant to plot | Required |
| `launch` | Launch elevation (`{ elevationM }`) defining the bottom of the climb band | `null` (`floorM`) |
| `sizePx` | Square viewport dimension in px (overridden by `widthPx` / `heightPx`) | `320` |
| `floorM`, `topM` | Altitude domain bounds in metres MSL | Model elevation to shared Meteogram/sounding top |
| `units` | `DisplayUnits` (`speed`, `altitude`) for speed rings, shear vector, and level tags | `{ speed: "kmh", altitude: "m" }` |
| `selection` | Pre-selected point by `{ altitudeM }` (snaps to nearest level) or `{ pointIndex }` | `null` |
| `showCaption` | Draw the bottom climb-band/shear caption inside the SVG | `true` (set `false` when an outer readout card already displays it) |

## Climb band, shear, and labels

The scene traces every published level from the surface to `topM`:

- **Concentric speed rings** scale to the hour's peak wind in the active speed
  unit (`km/h`, `kt`, `mph`, or `m/s`) with 3-5 rings.
- **Climb band** (`scene.climbBand`) highlights the curve between launch (or
  model ground) and `usableLiftTopM` (falling back to `boundaryLayerTopM`) and
  interpolates endpoints when the band bounds sit between pressure levels.
- **Shear vector** (`climbBand.shearVector`) draws the dashed bulk vector from
  climb-band base to top whenever magnitude is at least 0.25 m/s, along with
  layer-by-layer `shearSegments` classed as `"light"`, `"moderate"` (>= 4 m/s
  per km), or `"strong"` (>= 8 m/s per km).
- **Altitude labels** (`point.showLabel`, `labelX`, `labelY`) pass through a 2D
  bounding-box solver that avoids speed rings, cardinal markers, the unit
  badge, and other points.

## Hit-testing and selection

Use the exported queries to wire hover previews and click/tap pins without
rebuilding the scene:

- `hodographClientPointToScene(scene, rect, clientX, clientY)` maps client
  pixels to scene coordinates (returning `null` on zero-area rects).
- `hodographHitTest(scene, x, y, maxRadiusPx?)` returns the nearest
  `HodographPoint` within radius (`{ pointIndex, point, distancePx }`), or
  `null`.
- `resolveHodographSelection(scene, { pointIndex?, altitudeM? })` resolves a
  selection ring target for interactive overlays.

## Reference SVG and theming

`renderHodographSvg(scene, options)` serializes the canonical `SvgNode` tree
(`buildHodographSvgNode`, `buildHodographSelectionNodes`,
`hodographSvgRootAttrs`). Pass a unique `idPrefix` per chart on the page so
dial clip-path IDs never collide, and pass `showCaption: false` or
`stylesheet: null` when embedding inside a card with external CSS.

Tokens use the `--meteo-hodo-*` family (`HODOGRAPH_TOKEN_DEFAULTS`,
`HODOGRAPH_BASE_TOKENS`, `DEFAULT_HODOGRAPH_STYLESHEET`), falling back through
the shared `--meteo-*` base tokens. See [Theming and dark mode](/docs/briefing/theming/).
