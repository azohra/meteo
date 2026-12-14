---
title: Compare board
description: "Render one local day across every compared model on a shared clock: renderer-agnostic scene geometry plus a minimal SVG serializer."
---

`@azohra/meteo.briefing/compare-board` turns a
[comparison](/docs/briefing/compare/) into one aligned 07:00–21:00 chart so
readers compare window timing, wind exceedances, cap breaks, and rain onset
vertically by position. The scene graph exposes typed geometry for DOM, canvas,
or terminal renderers; `renderCompareBoardSvg` provides a self-contained SVG
reference renderer.

The board adds no thresholds or judgment parameters of its own — every floor
and ceiling comes from the input analyses.

## Build a board

```ts title="board.ts"
import { analyzeForecast, type ForecastAnalysis } from "@azohra/meteo.briefing/analyze";
import { compareAnalyses } from "@azohra/meteo.briefing/compare";
import type { SiteForecast } from "@azohra/meteo.briefing/contract";
import {
  buildCompareBoardScene,
  renderCompareBoardSvg,
  type CompareBoardScene,
} from "@azohra/meteo.briefing/compare-board";

export function boardFor(profiles: readonly SiteForecast[], dateKey: string): string {
  const analyses: ForecastAnalysis[] = profiles.map((profile) =>
    analyzeForecast(profile, {
      timeZone: "America/Vancouver",
      launch: { elevationM: 1225.1 },
      // Caller-supplied ceilings (AnalyzeOptions.windCeilings has no
      // defaults): without them the lane carries no exceedance spans.
      windCeilings: { surfaceMps: 5.4, bandMps: 6.7 },
    }),
  );
  const scene: CompareBoardScene = buildCompareBoardScene(analyses, compareAnalyses(analyses), {
    dateKey,
    timeZone: "America/Vancouver",
  });
  return renderCompareBoardSvg(scene, { idPrefix: "site-board" });
}
```

Passing a `ForecastComparison` orders rows and marks benched members; pass
`null` to render the analyses in input order. Coherence validation matches
[`compareAnalyses`](/docs/briefing/compare/#compare-cached-analyses) (one site,
one timezone matching the board, one analysis vocabulary, distinct members).

## Shared clock and span geometry

`compareBoardDayAxis` maps the local day span (default 07:00–21:00 with ticks
at 8, 12, 16, and 20) to UTC via `Intl` so DST days keep their true length.
`xForBoardTime(axis, atMs)` returns a clamped `0..1` fraction, and every scene
element retains both fractions and cited instants.

Use `x1` / `endMs` (extended by the finding's step) when drawing bar widths so
bars cover their last cited hour, and use `x1Cited` / `endCitedMs` (`end.local`)
when printing text labels so captions match `analyze` findings.

## Row fields

Each `CompareBoardRow` maps one member's findings for the day. Render `null`
cells as a dash instead of blank space so unpublished data never reads as calm.
Scene fields remain in SI (`m/s` and `m`). Pass `units?: DisplayUnits` to
`buildCompareBoardScene` or `renderCompareBoardSvg` to format speeds (`kmh`,
`kt`, `mph`, or `mps`) and altitudes (`m` or `ft`) in column headings, cells,
and `<title>` text (defaulting to `mps` and `m` when omitted).

| Row field | Source finding | Notes |
| --- | --- | --- |
| `windows` | `thermalWindow` | Includes horizon clip flags and `viaWindowFrom` for midnight-spanning windows |
| `exceedances`, `overCeiling` | `windExceedance` | Echoes caller ceilings and gust semantics; absence means no ceiling or no exceedance, not calm |
| `rainStart` | `capTiming` / `convectiveDay` / `quietDay` | First hour over the precipitation floor, naming the source finding |
| `launch` | `windDirection` | Open, peak-lift, and close samples; deterministic members only |
| `gust` | `windSummary` | Speed in m/s plus `semantics` (`hourMax` vs `instant`); label separately |
| `aloft` | `windSummary.maxWindInBand` | `scope` states window-scoped vs whole-day |
| `top` | `thermalWindow` + `liftCeiling` | Peak lift top; when `cloudCapped` is true, the value is cloud base |
| `storms` | `capTiming` / `convectiveDay` | Structured verdicts (`capUnjudgeable` when CIN is unpublished); CAPE is not cross-compared |
| `vote` | `windowAgreement` | Non-votes include reason: `abstained` (`truncatedDay` / `outOfHorizon`) or `benched` |

Ensemble rows set `kind: "ensemble"` and leave unsupported cells (`storms`,
`launch`, unpublished wind series) null.

## Hit-testing and layout geometry

The reference SVG layout constants live in `COMPARE_BOARD_LAYOUT` (width,
header height, row height, lane geometry, and column x/width bounds), and
`compareBoardDimensions(scene)` computes the total `{ width, height }` for a
scene's row count.

To wire pointer tooltips or row clicks on a rendered board:

- `compareBoardClientPointToScene(scene, rect, clientX, clientY)` maps client
  pixels into board coordinates (returning `null` on zero-area rects).
- `compareBoardHitTest(scene, x, y)` returns `{ rowIndex, row, column, laneFraction, timeMs }`
  for points inside the body rows, with `laneFraction` (`0..1`) and interpolated
  UTC `timeMs` populated when `column === "lane"`.

## Reference SVG and theming

`renderCompareBoardSvg(scene, options)` outputs accessible SVG pairing colour
with lane position, shape, clipped-edge chevrons, and `<title>` text per row
and cell. Pass a unique `idPrefix` per board on the page. Optional
`units`, `selectedModel`, `modelLabels`, `selectableModels`, and
`onSelectModel` configure display units, display names, active-row
highlighting, and interactive row selection (when rows are interactive, the
root `<svg>` switches from `role="img"` to `role="group"`).

Styling uses `--meteo-board-*` CSS custom properties (matching
[`--meteo-gram-*`](/docs/briefing/svg/) and
[station theming](/docs/station/theming/)), with `BOARD_TOKEN_DEFAULTS` and a
replaceable `DEFAULT_BOARD_STYLESHEET`:

```ts title="retheme.ts"
import {
  BOARD_TOKEN_DEFAULTS,
  DEFAULT_BOARD_STYLESHEET,
} from "@azohra/meteo.briefing/compare-board";

// One rule on any ancestor moves a colour everywhere it appears:
export const darkWindow = `.my-page { --meteo-board-window: #7fb5d6; }`;
// The defaults remain inspectable data:
export const windowDefault: string = BOARD_TOKEN_DEFAULTS.window;
export const sheet: string = DEFAULT_BOARD_STYLESHEET;
```

## Versioning

The board validates `vocabularyVersion` on every input envelope following the
[tolerant-reader convention](/docs/briefing/analyze/#tolerant-versioning).
Scene types follow npm [package versioning](/docs/briefing/versioning/).
