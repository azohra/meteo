---
title: Theming
description: "Theme the station components with CSS tokens, covering .meteo-root scoping, the class and token vocabulary, dark mode and the toggle, and speed bands."
---

Every colour the components paint comes from a CSS custom property with a
built-in light fallback. Import the default stylesheet once:

<!-- meteo-doc-fence: ignore — a CSS side-effect import; there are no type declarations to check -->
```ts
import "@azohra/meteo.station/styles.css";
```

Wrap your markup in `.meteo-root` to apply the token set, and override any
token on `.meteo-root` or an ancestor.

## Scoping and layering

`.meteo-root` defines the CSS custom properties and `color-scheme`. Components
outside `.meteo-root` still render with light fallbacks; inside it, every
token can be overridden.

The entire stylesheet lives inside `@layer meteo`, so your unlayered CSS takes
precedence without specificity escalation or `!important`.

## Light, dark, and the toggle

Each token is declared once with `light-dark()`, and `.meteo-root` sets
`color-scheme: light dark`, so the system preference chooses the theme without
duplicated token blocks. To force a mode, set `data-theme="dark"` or
`data-theme="light"` on `.meteo-root`:

```html
<div class="meteo-root" data-theme="dark">…</div>
```

Removing `data-theme` (or setting any other value) returns to the system
preference. Because both light and dark values are always defined, theme
switches apply across every token immediately.

## The vocabulary

Every class and token starts with `meteo-`, grouped into three tiers:

- **Shared skin (`meteo-*`):** surfaces, ink, `meteo-grid-line`, `meteo-tick`,
  `meteo-cursor`, `meteo-hit`, `meteo-microlabel`, the freshness badge, and
  value/unit spans.
- **Speed grading (`meteo-band-*`):** platform-wide wind-speed bands
  (`meteo-band-0..n`), shared with any future wind-grading capability.
- **Component families (`meteo-<family>-*`):** `meteo-wind-*` marks wind
  drawings (dial, rose, wind history chart, vanes, lull–gust band);
  station-level layout parts use `meteo-station-card-*`,
  `meteo-station-table-*`, `meteo-current-*`, and `meteo-summary-*`; other
  families are `meteo-air-*`, `meteo-sample-*`, `meteo-trend-*`,
  `meteo-strip-*`, and `meteo-sparkline-*`. The Meteogram renderer uses the
  same pattern (`meteo-gram-*` on the
  [SVG renderer page](/docs/briefing/svg/)).

## Hook-only classes

The default stylesheet defines no rules for the classes below. They are stable
selectors for custom styling, and tests verify this list against both source
and CSS.

<!-- Kept in sync by hand with station/test/hook-only-classes.ts (the
     committed allowlist station/test/class-contract.test.ts enforces);
     the test cannot read this prose, so edit both together. -->

| Class | Seam |
|---|---|
| `meteo-speed` / `meteo-temperature` / `meteo-pressure` | The reading's kind, on each text atom's `<data>` element |
| `meteo-grid-label` | Axis labels in the SVG charts |
| `meteo-tick` | Axis tick marks in the SVG charts |
| `meteo-wind-gap` | The dropout gap group in the wind charts |
| `meteo-wind-vane-calm` | A calm hour's vane glyph |
| `meteo-wind-vane-unknown` | The vane glyph of a windy hour whose direction is unknown |
| `meteo-wind-dial` | The dial's SVG root |
| `meteo-wind-dial-bezel` | The dial's bezel ring |
| `meteo-wind-needle` | The dial's direction needle |
| `meteo-current-observed` / `meteo-current-chill` | The current-conditions reading rows |
| `meteo-current-flank-gust` / `meteo-current-flank-lull` | The gust and lull flanks around the dial |
| `meteo-station-card-identity` / `-elevation` / `-source` | The station card's header regions |
| `meteo-station-table-time` / `meteo-strip-time` | Time cells in the table and the strip |
| `meteo-air-corner` | The air matrix's corner cell |
| `meteo-compass-fan` | The compass fan's wrapper, beside its styled state classes |

SVG text classes (`meteo-grid-label`, `meteo-tick`) inherit font, size, and
ink from the chart's base `.meteo-*-svg text` rule rather than declaring
per-class rules. Override the base rule to restyle them.

## Token reference

![Labelled colour swatches show the light and dark values of every station theme token, grouped into chrome and identity, freshness states, chart and wind encoding, and the five-step band ramp, with the font, radius, and shadow tokens listed as text.](figures/token-map.svg)

### `--meteo-*` shared skin

| Token | Role |
|---|---|
| `--meteo-surface` | Card and panel background |
| `--meteo-surface-raised` | Raised elements (dial face, matrix header) |
| `--meteo-ink` | Primary text and strokes |
| `--meteo-muted` | Secondary text, axis labels |
| `--meteo-border` | Card and table borders |
| `--meteo-grid` | Chart gridlines |
| `--meteo-accent` | Accent colour (ungraded traces, links, emphasis) |
| `--meteo-gap` | Dropout hatching in charts |
| `--meteo-cursor` | Chart inspector cursor |
| `--meteo-freshness-live` / `-aging` / `-stale` | Freshness badge states |
| `--meteo-font` | Font stack for all component text (including SVG) |
| `--meteo-radius` | Corner radius |
| `--meteo-shadow` | Card shadow |

### `--meteo-band-*` speed grading

| Token | Role |
|---|---|
| `--meteo-band-0` … `--meteo-band-4` | Speed grading, calm → strong |

### `--meteo-wind-*` wind encoding

| Token | Role |
|---|---|
| `--meteo-wind-band-fill` | Lull–gust envelope fill |
| `--meteo-wind-mean` | Mean trace when ungraded |
| `--meteo-wind-vane` | Vane glyphs in the direction row |
| `--meteo-wind-compare` | Day-over-day comparison overlay trace |
| `--meteo-wind-favorable` / `--meteo-wind-unfavorable` | Favourable and unfavourable direction verdicts (rose and dial rings, vane tints, direction fragment, favourable-share stat) |

## Speed bands and your palette

`thresholds` ([React](/docs/station/react/#thresholds)) maps traces, dial
arcs, and rose petals onto `meteo-band-0..n` classes. Three thresholds produce
four bands. Override `--meteo-band-*` to set your palette, and define rules
for higher indices if you declare more than four thresholds.

## Dark-mode notes

- The theme toggle on the [component gallery](/docs/station/component-gallery/)
  uses `data-theme` on `.meteo-root`.
- `.meteo-root` sets its own `color-scheme`, so components stay consistent
  even if the surrounding page sets a different global `color-scheme`.
