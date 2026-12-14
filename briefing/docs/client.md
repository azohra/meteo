---
title: Live client store and selection
description: Framework-free reactive store for polling published forecast datasets and pure Meteogram selection state transitions.
---

`@azohra/meteo.briefing/client` provides two browser-safe, zero-DOM primitives:
a reactive polling store (`createBriefingStore`) built on
[`@azohra/meteo.briefing/transport`](/docs/briefing/transport/), and a pure
interaction reducer for Meteogram hover, pin, and keyboard selection. Both
[React](/docs/briefing/react/) and [custom elements](/docs/briefing/elements/)
build on this subpath.

## Reactive briefing store

`createBriefingStore(options)` polls `runs.json`, loads root catalogues
(`models.json`, `sites.json`, `site-context.json`), and fetches coherent
manifest-paired forecasts, smoke documents, and GOES observation series for the
selected site (plus any additional `siteSlugs`).

```ts title="live-store.ts"
import { createBriefingStore } from "@azohra/meteo.briefing/client";

const store = createBriefingStore({
  baseUrl: "https://forecasts.example.org/data",
  initialSite: "dundee",
  initialModel: "hrdps-west",
  siteSlugs: ["dundee", "mount-7"],
  pollIntervalMs: 300_000, // default: 5 minutes; 0 disables automatic polling
});

const unsubscribe = store.subscribe(() => {
  const snap = store.getSnapshot();
  console.log(snap.status, snap.activeForecast?.run.referenceTime);
});

store.start();
```

### Options

| Option | Purpose | Default |
| --- | --- | --- |
| `baseUrl` | Published dataset root URL (trailing slash tolerated) | Required |
| `fetch` | Custom WHATWG-compatible `TransportFetch` | `globalThis.fetch` |
| `pollIntervalMs` | Interval between `runs.json` polls in ms (`0` disables timers) | `300_000` (`DEFAULT_BRIEFING_POLL_INTERVAL_MS`) |
| `siteSlugs` | Additional site slugs kept loaded alongside `selectedSite` (for multi-site overviews) | `[]` |
| `initialSite`, `initialModel` | Initial selected slugs (fall back to first catalogued entries) | `null` |
| `retry` | `RetryOptions` forwarded to `loadForecast` / `loadSmoke` | Transport defaults |
| `initial` | Preloaded or SSR data (`runs`, `models`, `sites`, `siteContext`, `forecasts`, `smoke`, `observations`, `aotObservations`) | None |

### Lifecycle and caching rules

- **Run-stamp deduplication**: each loaded document records its `(referenceTime, generatedAt)`
  stamp from `runs.json`. Subsequent polls skip unchanged documents until a
  model's stamp changes or a torn-read (`stale: true`) response requires a retry.
- **Partial-failure isolation**: per-document fetches settle independently via
  `Promise.allSettled`. Healthy models commit atomically alongside their run
  stamps while failed models keep their previous data (if any), surface the
  failure in `snapshot.error`, and retry on the next poll.
- **Stale-while-revalidate**: once data is loaded, subsequent refreshes set
  `snapshot.refreshing = true` while keeping `snapshot.status === "ready"` so
  mounted charts stay visible.
- **Pause and cleanup**: `store.stop()` cancels timers, aborts in-flight
  requests, clears `refreshing` / `"loading"` state, and removes the
  `visibilitychange` listener without preventing a later `store.start()`. While
  stopped, `selectSite` and `selectModel` update snapshot selection without
  issuing network fetches. Call `store.destroy()` when permanently discarding
  the store.
- **Hidden tabs**: when `document.hidden` is `true`, polling skips network
  fetches and re-checks when the tab becomes visible again.

### Snapshot shape

`store.getSnapshot()` returns an immutable `BriefingSnapshot` compatible with
React's `useSyncExternalStore`:

- Lifecycle: `status` (`"idle" | "loading" | "ready" | "error"`), `refreshing`,
  `lastUpdatedMs`, `error` (`{ stage, message, status?, url? } | null`), and
  non-fatal `misses` keyed by `${model}/${site}` or root filename.
- Catalogues: `runs`, `models`, `sites`, `siteContext`.
- Selection: `selectedSite`, `selectedModel`.
- Loaded documents: `forecasts` (all loaded, keyed `${model}/${site}`),
  `forecastsByModel` (for `selectedSite`, ordered by catalogue),
  `activeForecast`, `smoke` / `activeSmoke`, `observations` /
  `activeObservation`, and `aotObservations` / `activeAotObservation`.

## Selection state reducer

The selection reducer tracks `{ hover, pin, validAt }` (`MeteogramSelectionState`)
using structural `SelectionSceneGeometry` (satisfied by `MeteogramScene`
without importing any view or DOM code):

```ts title="selection-reducer.ts"
import {
  activeSelection,
  clearPin,
  createMeteogramSelectionState,
  pointerLeave,
  pointerMove,
  pointerPin,
  reconcileSelection,
  stepHour,
  stepLevel,
} from "@azohra/meteo.briefing/client";
```

| Function | Transition |
| --- | --- |
| `createMeteogramSelectionState(initial?)` | Initializes unpinned or pre-pinned state |
| `pointerMove(state, scene, x, y)` | Sets ephemeral `hover` (nearest drawn barb inside the plot) and updates `validAt` |
| `pointerLeave(state, scene?)` | Clears `hover`, keeping `pin` and restoring `validAt` to the pinned hour or `null` |
| `pointerPin(state, scene, x, y)` | Pins `(hourIndex, altitudeM)` or toggles off when selecting the same pinned target; outside the plot clears `pin` |
| `clearPin(state)` | Clears `pin` (typically on `Escape`) while retaining any active `hover` |
| `selectHour`, `selectValidAt` | Pins directly by hour index or UTC `validAt` timestamp |
| `stepHour(state, scene, -1 \| 1)` | Keyboard Left/Right clamped across rendered hours |
| `stepLevel(state, scene, -1 \| 1)` | Keyboard Up/Down across the active hour's drawn wind barbs |
| `reconcileSelection(state, scene)` | Carries a pin across model, day, or resize rebuilds by matching `validAt` |
| `activeSelection`, `activeHourIndex`, `activeValidAt` | Resolves hover-over-pin precedence for readouts and companion charts |
| `defaultValidAtFor(profile, selectedDay?, timeZone?)` | Picks the peak-`w*` hour scoped to `selectedDay` for initial sounding and hodograph views |
