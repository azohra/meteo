---
title: Theming and dark mode
description: Style interactive briefing cards, controls, and charts with @azohra/meteo.briefing/styles.css, shared --meteo-* tokens, and per-chart token families.
---

`@azohra/meteo.briefing/styles.css` ships the default light and dark skin for
all React and custom-element briefing views. Every rule lives inside
`@layer meteo-briefing` so unlayered consumer CSS overrides it without
specificity conflicts.

<!-- meteo-doc-fence: ignore — CSS side-effect import; no type declarations to check -->
```ts title="import-styles.ts"
import "@azohra/meteo.briefing/styles.css";
```

## Automatic and explicit dark mode

The stylesheet sets `color-scheme: light dark` and defines light/dark colour
pairs with CSS `light-dark(...)` calibrated for WCAG AA contrast on both light
and dark surfaces. By default, components follow the user's system colour
scheme.

To pin a theme regardless of OS preference, set `data-theme="light"` or
`data-theme="dark"` on `.meteo-root`, `.meteo-briefing-deck`, or any
`.meteo-briefing-card`:

```html title="explicit-dark.html"
<div class="meteo-root" data-theme="dark">
  <meteo-forecast-deck src="https://forecasts.example.org/data"></meteo-forecast-deck>
</div>
```

## Shared `--meteo-*` platform tokens

The shared `--meteo-*` tokens match `@azohra/meteo.station/styles.css`.
Overriding them on `.meteo-root` (or any ancestor) restyles both station and
briefing chrome — cards, toolbars, pills, tables, readouts, and chart surfaces
— in one place:

| Group | Token names |
| --- | --- |
| Surfaces and text | `--meteo-surface`, `--meteo-surface-raised`, `--meteo-ink`, `--meteo-muted`, `--meteo-border`, `--meteo-grid` |
| Brand and cursor | `--meteo-accent`, `--meteo-accent-ink`, `--meteo-cursor`, `--meteo-cursor-ink` |
| Status tones | `--meteo-freshness-live`, `--meteo-freshness-aging`, `--meteo-freshness-stale` |
| Typography and chrome | `--meteo-font`, `--meteo-font-mono`, `--meteo-radius`, `--meteo-shadow` |

Exact light and dark defaults live in
[`briefing/styles.css`](https://github.com/azohra/meteo/blob/main/briefing/styles.css)
and [`briefing/src/palette.ts`](https://github.com/azohra/meteo/blob/main/briefing/src/palette.ts).

```css title="club-theme.css"
.meteo-root {
  --meteo-accent: light-dark(#0a5c6b, #56d4ea);
  --meteo-radius: 8px;
  --meteo-font: "Instrument Sans", ui-sans-serif, system-ui, sans-serif;
}
```

## Chart token families and fallback order

Each SVG chart family exposes its own CSS custom-property namespace for
fine-grained overrides while falling back through shared `--meteo-*` chrome
tokens:

| Chart | Token prefix | Exported defaults | Source |
| --- | --- | --- | --- |
| Meteogram & key | `--meteo-gram-*`, `--meteo-gram-stab-*` | `TOKEN_DEFAULTS`, `STABILITY_TOKEN_DEFAULTS`, `SERIES_TOKENS`, `FIELD_STYLE_DEFAULTS` | `briefing/src/svg/theme.ts` |
| Sounding | `--meteo-sounding-*` | `SOUNDING_TOKEN_DEFAULTS`, `SOUNDING_BASE_TOKENS` | `briefing/src/sounding/svg/theme.ts` |
| Polar hodograph | `--meteo-hodo-*` | `HODOGRAPH_TOKEN_DEFAULTS`, `HODOGRAPH_BASE_TOKENS` | `briefing/src/hodograph/svg/theme.ts` |
| Compare board | `--meteo-board-*` | `BOARD_TOKEN_DEFAULTS`, `BOARD_BASE_TOKENS` | `briefing/src/compare-board/theme.ts` |

Lookup order for chart chrome tokens (surface, panel, rule, ink, muted text,
halo, font, selection) is:

1. Chart-specific token (for example `--meteo-gram-surface`).
2. Shared platform token (for example `--meteo-surface`).
3. Built-in adaptive `light-dark(...)` fallback from `briefing/src/palette.ts`.

Scientific series tokens (stability ramp, CAPE classes, wind-shear ramp,
temperature, dew point, cloud base, usable lift, parcel, trigger) keep their
own semantic colours across light and dark modes instead of inheriting
`--meteo-accent`.

## Card layout and external stylesheets

- Interactive components emit `.meteo-briefing-card`, `.meteo-briefing-header`,
  `.meteo-briefing-toolbar`, `.meteo-briefing-readout`, `.meteo-briefing-stage`,
  `.meteo-briefing-companions`, `.meteo-briefing-table`, `.meteo-briefing-pill`,
  `.meteo-briefing-badge` (with `data-tone="good" | "warn" | "alert" | "accent"`),
  and `.meteo-briefing-empty`.
- Animations and transitions respect `@media (prefers-reduced-motion: reduce)`.
- To omit inline `<style>` tags inside generated SVGs and serve one external
  stylesheet instead, pass `includeStylesheet={false}` in React,
  `include-stylesheet="false"` on custom elements, or `stylesheet: null` to
  the `render*Svg` serializers.
