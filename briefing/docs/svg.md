---
title: Render SVG and a scene-derived key
description: Serialize a scene and its key to deterministic SVG, styled with CSS custom property tokens.
---

`renderMeteogramSvg(scene, options)` emits deterministic, self-contained SVG
with stable element order and two-decimal geometry. Styling is controlled via
`--meteo-gram-*` CSS custom properties.

![One scene rendered twice with identical SVG markup, once with the package's default tokens and once with the --meteo-gram-* custom properties overridden to a dark club palette.](figures/token-contrast.svg)

```ts title="render-svg.ts"
import type { MeteogramScene } from "@azohra/meteo.briefing/meteogram";
import { renderMeteogramSvg } from "@azohra/meteo.briefing/meteogram";

export function renderClubSvg(scene: MeteogramScene): string {
  return renderMeteogramSvg(scene, { idPrefix: "club-main" });
}
```

Pass a unique `idPrefix` for every Meteogram and key rendered on the same HTML
page so internal SVG definitions (such as cloud hatch patterns) do not collide.

## Derive the key from the final scene

`buildKeySpec(scene)` includes only encodings present in the built scene:
rendered series (with actual classes, dashes, and widths), shaded field ramps
in weak-to-strong order, the condensation hatch when dense cloud is visible,
the stability ramp, the p25–p75 ensemble note, and wind-window markers when
drawn.

Self-labelling isolines (such as 10° / 20° isotherms and dew-point isolines)
are omitted from the key by default; add them via
`selfLabeled: ["dewPointIsoline"]` if your layout keys them. Rebuild the key
from the final scene after any overlay toggle:

```ts title="render-key.ts"
import type { MeteogramScene } from "@azohra/meteo.briefing/meteogram";
import { buildKeySpec, renderKeySvg } from "@azohra/meteo.briefing/meteogram";

export function renderClubKey(scene: MeteogramScene): string {
  return renderKeySvg(buildKeySpec(scene), { idPrefix: "club-main-key" });
}
```

## Tokens and stylesheets

The default output embeds `DEFAULT_STYLESHEET`, backed by four exported token
maps (keys omit the `--meteo-gram-` prefix; stability entries use
`--meteo-gram-stab-<name>`):

- `TOKEN_DEFAULTS`: general colours, type sizes, and per-element halos
  (`--meteo-gram-halo-series`, `-barb`, `-marker`, `-text`, falling back to
  `--meteo-gram-halo`; set any to `transparent` to disable).
- `STABILITY_TOKEN_DEFAULTS`: eight-class stability ramp (`very-unstable`
  through `strong-inversion`). See the
  [stability-ramp logbook entry](/logbook/stability-ramp/) for contrast
  constraints.
- `SERIES_TOKENS`: maps key-entry IDs to token names (e.g.
  `"meteo-gram-series-usable"` → `usable`) for custom legends.
- `FIELD_STYLE_DEFAULTS`: fill tokens and opacities for field-overlay swatches.

![The package's exported defaults as swatches and values: the stability ramp, every renderer token, the CAPE class thresholds, and which overlays are on by default.](figures/token-reference.svg)

```ts title="stability-swatches.ts"
import { STABILITY_TOKEN_DEFAULTS } from "@azohra/meteo.briefing/meteogram";

export const stabilitySwatches = Object.entries(STABILITY_TOKEN_DEFAULTS).map(
  ([name, color]) => ({ name, color }),
);
```

Override tokens on an ancestor element rather than copying hex values into
application code, or pass `stylesheet: null` to supply external CSS:

```css title="club-overrides.css"
.club-meteogram {
  --meteo-gram-surface: #14181c;
  --meteo-gram-ink: #e8e4da;
  --meteo-gram-cape-watch: #b98a2d;
  --meteo-gram-temp: #d97706;
  --meteo-gram-text-hour-tick: 12px;
  --meteo-gram-halo-series: #14181c;
}
```

Custom renderers consuming `MeteogramScene.fields` directly must fill iso-band
paths with `fill-rule="evenodd"` so nested contour holes remain open.

## Overlay defaults and deterministic output

Configure layers in `buildMeteogramScene` (reading `DEFAULT_OVERLAYS` when
building layer toggles) and appearance via `--meteo-gram-*` tokens:

```ts title="build-reference-scene.ts"
import type { SiteForecast } from "@azohra/meteo.briefing/contract";
import { buildMeteogramScene, DEFAULT_OVERLAYS } from "@azohra/meteo.briefing/meteogram";

export function buildClubScene(profile: SiteForecast) {
  const timeZone = profile.site.timeZone;
  // Absence never implies UTC: an older document needs a caller-owned zone.
  if (!timeZone) throw new Error("older profile needs an explicit IANA timezone");
  return buildMeteogramScene(profile, {
    timeZone,
    smooth: false,
    overlays: {
      ...DEFAULT_OVERLAYS,
      thermalIndex: true,
    },
  });
}
```

Identical scene inputs and options always emit identical SVG bytes, so static
builds, caches, and reproducible figures stay deterministic.
