---
title: Wire an inspector
description: "Connect pointer, keyboard, and pinned selections to pure scene queries with a small consumer-owned state machine."
---

An inspector tracks pointer previews, click/tap pins, and keyboard navigation
over a Meteogram. `@azohra/meteo.briefing/meteogram` exports the pure geometry
queries ([Hit-testing and selection](/docs/briefing/scene/)), and
[`@azohra/meteo.briefing/client`](/docs/briefing/client/) ships a ready-made
framework-free selection reducer (`createMeteogramSelectionState`,
`pointerMove`, `pointerLeave`, `pointerPin`, `clearPin`, `stepHour`,
`stepLevel`, `reconcileSelection`, `activeSelection`, `activeValidAt`) used by
both the [React](/docs/briefing/react/) and
[custom-element](/docs/briefing/elements/) bindings. Use that reducer directly
or wire the lower-level queries below when you need custom interaction rules.

![A rendered Meteogram built with a consumer selection: a tinted column with a centre hairline, a ring on the snapped wind barb, and the scene's best-hour highlight on another column.](figures/inspector-selection.svg)

## Map pointer coordinates to a selection

Convert client coordinates into scene space, resolve the clamped hour column,
and snap inside the plot to the nearest rendered barb:

```ts title="selection-at-point.ts"
import type { MountRect, MeteogramScene } from "@azohra/meteo.briefing/meteogram";
import { clientPointToScene, hourIndexForX, nearestDrawnBarb } from "@azohra/meteo.briefing/meteogram";

/** Keyed by validAt, not index — see "Carry or reset" below. */
export interface InspectorSelection {
  validAt: string;
  altitudeM: number | null;
}

export function selectionAtPoint(
  scene: MeteogramScene,
  rect: MountRect,
  clientX: number,
  clientY: number,
): InspectorSelection | null {
  const point = clientPointToScene(scene, rect, clientX, clientY);
  if (point === null) return null; // zero-area rect: a hidden tab
  const hourIndex = hourIndexForX(scene, point.x, { clamp: true });
  if (hourIndex === null) return null; // empty scene
  const { plotTop, plotHeight } = scene.scales;
  const inPlot = point.y >= plotTop && point.y <= plotTop + plotHeight;
  const barb = inPlot ? nearestDrawnBarb(scene, hourIndex, point.y) : null;
  return {
    validAt: scene.hourValidAts[hourIndex],
    altitudeM: barb === null ? null : barb.altitudeM,
  };
}
```

Passing `{ clamp: true }` keeps pointers over metric strips aligned with their
hour column, and restricting `nearestDrawnBarb` to the plot bounds avoids
inventing an altitude when hovering strips. Call
`cursorReading(scene, point.x, point.y)` alongside the snap when your readout
also displays continuous interpolated values.

## Pointer, touch, and keyboard states

![A state diagram of the resting, previewing and pinned selection states, the pointer, tap and Escape transitions between them, and the model or day swap that resets or preserves the pinned selection.](figures/pointer-states.svg)

The built-in reducer in
[`@azohra/meteo.briefing/client`](/docs/briefing/client/#selection-state-reducer)
implements this three-state machine directly (`{ hover, pin, validAt }`). If
you wire your own reducer, follow the same transitions:

- **Hover preview**: activate only for hover-capable pointers; for
  `pointerType === "touch"`, tap pins directly without a hover step. Leaving
  the chart clears preview while keeping any pin, and restores companion views
  to the pinned hour (or default when unpinned).
- **Pin and unpin**: selecting a new target moves the pin; selecting the same
  pinned target (or pressing Escape) unpins.
- **Initial state and keyboard**: map left/right arrows to hour columns and
  up/down arrows to `drawnBarbsForHour` (`stepHour` / `stepLevel`). Enable
  `aria-live="polite"` on the readout when pinned and `aria-live="off"` during
  active hover so pointer motion does not flood screen readers.

## Render the pin and hover preview

Pass pinned selections through `buildMeteogramScene`'s `selection` option so
the SVG serializer renders the column highlight, centre hairline, and barb ring
under `--meteo-gram-selection`:

```ts title="render-pinned.ts"
import type { SiteForecast } from "@azohra/meteo.briefing/contract";
import { buildMeteogramScene, renderMeteogramSvg } from "@azohra/meteo.briefing/meteogram";

export function renderPinned(
  profile: SiteForecast,
  timeZone: string,
  selection: { hourIndex: number; altitudeM?: number | null },
): string {
  const scene = buildMeteogramScene(profile, { timeZone, selection });
  return renderMeteogramSvg(scene, { idPrefix: "club-main" });
}
```

Rebuilding on click/key pins is inexpensive. For high-frequency hover previews,
draw a lightweight overlay positioned with `resolveSelection(scene, selection)`
so preview geometry matches pinned renders without rebuilding the scene.

## Carry or reset across model swaps

Because hour indices shift across models and day windows, key persisted
selections by `validAt` and re-resolve them after each rebuild:

```ts title="carry-selection.ts"
import type { MeteogramScene } from "@azohra/meteo.briefing/meteogram";
import { hourIndexForValidAt } from "@azohra/meteo.briefing/meteogram";

export function carrySelection(
  scene: MeteogramScene,
  stored: { validAt: string; altitudeM: number | null },
): { hourIndex: number; altitudeM: number | null } | null {
  const hourIndex = hourIndexForValidAt(scene, stored.validAt);
  if (hourIndex === null) return null; // the hour left the window
  return { hourIndex, altitudeM: stored.altitudeM };
}
```

Whether to keep a pin or reset it on model/day switches (while preserving
overlay toggles) is an application choice. If you carry pins and
`hourIndexForValidAt` returns `null`, fall back to your default hour or nearest
rendered instant.

## Time cursors

Use `xForTime(scene, instant)` for sub-hour positions such as a current-time
line or sunrise/sunset markers from
[`solarEventsForDate`](/docs/briefing/derive/#sunrise-and-sunset). Pass
`{ clamp: true }` to pin out-of-window instants to the plot edges (useful for
night shading bands), and use `xForHour` for whole-column marks.
