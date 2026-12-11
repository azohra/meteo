---
title: Render a first Meteogram
description: "Fetch a published forecast, validate it, and write a Meteogram and its key to SVG with one Node script."
---

This guide fetches a published [profile](/docs/glossary/#profile) and site
context from the live sample dataset, validates both, and writes a Meteogram
and its scene-derived key to SVG files. It requires Node 22 or later; the same
code runs in browsers and workers without a DOM.

![A ten-hour Meteogram of the Synthetic Ridge teaching scenario, with its key beneath.](figures/first-meteogram.svg)

## 1. Install the package

```sh
pnpm add @azohra/meteo.briefing
```

## 2. Write the script

Save the following as `render-meteogram.mjs`:

```js title="render-meteogram.mjs"
import { writeFileSync } from "node:fs";
import { parseSiteContextJson, parseSiteForecastJson } from "@azohra/meteo.briefing/contract";
import {
  buildKeySpec,
  buildMeteogramScene,
  renderKeySvg,
  renderMeteogramSvg,
} from "@azohra/meteo.briefing/meteogram";

// The live sample dataset: one real HRDPS run over three synthetic sites.
const base = "https://meteo.azohra.com/data-sample";

const profile = parseSiteForecastJson(
  await (await fetch(`${base}/hrdps-continental/sites/test-hill.json`)).text(),
);
if (!profile) throw new Error("profile failed contract validation");

// The launch marker is a render input — documents are launch-agnostic
// (a "launch" is the place you fly; the document's "site" is its record).
// site-context.json at the dataset root carries the measured elevation pick.
const context = parseSiteContextJson(
  await (await fetch(`${base}/site-context.json`)).text(),
);
const launchElevationM = context?.sites[profile.site.id]?.elevation.elevationM;

const timeZone = profile.site.timeZone;
if (!timeZone) throw new Error("older profile needs an explicit IANA timezone");

const scene = buildMeteogramScene(profile, {
  timeZone,
  launch: launchElevationM === undefined ? undefined : { elevationM: launchElevationM },
  widthPx: 960,
  hourLabel: "12h",
});
writeFileSync("./meteogram.svg", renderMeteogramSvg(scene, { idPrefix: "club-main" }));
writeFileSync("./meteogram-key.svg", renderKeySvg(buildKeySpec(scene), { idPrefix: "club-main-key" }));
console.log(`rendered ${profile.site.name} at ${launchElevationM} m: meteogram.svg + meteogram-key.svg`);
```

Three conventions in the script carry over to production code:

- Contract parsers return `null` rather than throwing on invalid input.
- Profiles cover a model grid cell rather than a single launch; pass launch
  elevation from `site-context.json` at render time.
- Profiles store UTC timestamps; pass
  [`site.timeZone`](/docs/briefing/profile-document/#run-site-and-semantics) or
  an explicit IANA fallback for older documents.

## 3. Run it

```sh
node render-meteogram.mjs
```

Expected output:

```text
rendered Test Hill at 1225.1 m: meteogram.svg + meteogram-key.svg
```

Open `meteogram.svg` and `meteogram-key.svg` in a browser, or inline the
self-contained `<svg>` markup directly into HTML. Whenever chart options
change, rebuild the key from the new scene.

## Next steps

- Learn how to interpret every strip and overlay in
  [Reading a Meteogram](/docs/briefing/reading-a-meteogram/).
- Add pointer, touch, and keyboard readouts in
  [Wire an inspector](/docs/briefing/wire-an-inspector/).
- Replace raw `fetch` with `loadForecast` from
  [`@azohra/meteo.briefing/transport`](/docs/briefing/transport/) in production
  so separately cached manifests and profiles are checked for run consistency.
