import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { frame } from "./page-figures.mjs";

/* Authored figures are standalone SVG bodies in authored/. This module turns
   them into the same committed artifact the composed figures produce. Chrome
   colors, including the accent tint and strong accent ink, become
   var(--meteo-gram-*) tokens with light fallbacks. The house frame supplies
   title, lesson, caption, and units, and the generator outlines text. The
   accent mark stays a resolved literal. A source may use only the colors named below; anything
   else fails the build rather than shipping an untokenized pigment. */

const authoredDir = join(dirname(fileURLToPath(import.meta.url)), "authored");

const CHROME = {
  "#fffdf8": "surface",
  "#f2f4f1": "strip-bg",
  "#152529": "ink",
  "#2f454a": "ink-soft",
  "#40565a": "ink-mute",
  "#776956": "rule",
  "#f2dcc1": "accent-tint",
  "#743008": "accent-strong",
};

const CHROME_BY_TRIPLET = new Map(
  Object.keys(CHROME).map((hex) => [
    [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)).join(","),
    hex,
  ]),
);

const ACCENT_LITERALS = new Set(["#913b0c"]);
const ACCENT_TRIPLET = "145,59,12";

const chromeVar = (hex) => `var(--meteo-gram-${CHROME[hex]}, ${hex})`;

export function normalizeAuthoredBody(sourcePath, idPrefix) {
  const raw = readFileSync(sourcePath, "utf8").trim();

  const openTag = /^<svg\b[^>]*>/.exec(raw);
  if (!openTag || !raw.endsWith("</svg>")) {
    throw new Error(`${sourcePath}: authored figure must be a single-root <svg> document`);
  }
  const viewBox = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(openTag[0]);
  if (!viewBox) throw new Error(`${sourcePath}: authored figure needs a 0 0 W H viewBox`);
  const body = raw.slice(openTag[0].length, -"</svg>".length);

  for (const [pattern, why] of [
    [/<(title|desc)\b/, "title and desc belong to the figure registry, not the source"],
    [/<script\b/, "no script"],
    [/\b(width|height)="[\d.]+%"/, "percentage sizes escape the frame; use viewBox units"],
    [/href="(?!#)/, "no external references"],
    [/(?<![-\w])style="/, "use presentation attributes, not style attributes"],
    [/<tspan\b/, "the outliner takes one <text> per line, not tspans"],
  ]) {
    if (pattern.test(body)) throw new Error(`${sourcePath}: ${why}`);
  }

  for (const [, id] of body.matchAll(/\bid="([^"]+)"/g)) {
    if (!id.startsWith(idPrefix)) {
      throw new Error(`${sourcePath}: id "${id}" must carry the "${idPrefix}" prefix`);
    }
  }
  for (const [, family] of body.matchAll(/font-family="([^"]+)"/g)) {
    if (!/IBM Plex Sans|IBM Plex Mono|Big Shoulders/.test(family)) {
      throw new Error(`${sourcePath}: unsupported font family "${family}"`);
    }
  }
  for (const [literal] of body.matchAll(/(?<!&)#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)/g)) {
    if (literal.startsWith("#")) {
      const hex = literal.toLowerCase();
      if (!(hex in CHROME) && !ACCENT_LITERALS.has(hex)) {
        throw new Error(`${sourcePath}: color ${literal} is outside the figure palette`);
      }
      continue;
    }
    const triplet = /rgba?\((\d+),\s*(\d+),\s*(\d+)/
      .exec(literal)
      .slice(1, 4)
      .map(Number)
      .join(",");
    if (!CHROME_BY_TRIPLET.has(triplet) && triplet !== ACCENT_TRIPLET) {
      throw new Error(`${sourcePath}: color ${literal} is outside the figure palette`);
    }
  }

  /* rgba() chrome tints become token + *-opacity so the alpha follows the
     themed color; accent rgba() stays literal like the other accent inks. */
  let tokenized = body.replace(
    /\b(fill|stroke)="rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)"/g,
    (whole, attribute, r, g, b, alpha) => {
      const hex = CHROME_BY_TRIPLET.get(`${r},${g},${b}`);
      if (!hex) return whole;
      return `${attribute}="${chromeVar(hex)}" ${attribute}-opacity="${alpha}"`;
    },
  );
  for (const hex of Object.keys(CHROME)) {
    tokenized = tokenized.replaceAll(`"${hex}"`, `"${chromeVar(hex)}"`);
  }
  return { body: tokenized, bodyWidth: Number(viewBox[1]), bodyHeight: Number(viewBox[2]) };
}

function authoredTarget({ id, file, source, idPrefix, ...frameText }) {
  return {
    id,
    file,
    compose: () => {
      const { body, bodyWidth, bodyHeight } = normalizeAuthoredBody(
        join(authoredDir, source),
        idPrefix,
      );
      return frame({ id: source.replace(/\.svg$/, ""), ...frameText, bodyWidth, bodyHeight, body });
    },
  };
}

export const AUTHORED_FIGURE_TARGETS = [
  authoredTarget({
    id: "docs-publication-flow",
    file: "forecast/docs/figures/publication-flow.svg",
    source: "publication-flow.svg",
    idPrefix: "pubflow-",
    title: "Model cycle to browser publication flow",
    lesson:
      "Each run is checked for completeness and derived before publishing once as static files.",
    description:
      "A five-stage sequence across three actors: an upstream provider publishes a forecast cycle; the forecast engine probes completeness, builds each model, and publishes once across the static-dataset boundary; the browser reads manifest and profile and exposes a torn pair as stale.",
    caption:
      "Model builders run independently and publish completed updates once. Readers compare cached manifest and profile timestamps and handle stale pairs locally.",
    units: "ordered stages; no numeric scale",
  }),
  authoredTarget({
    id: "docs-publication-protocol",
    file: "forecast/docs/figures/publication-protocol.svg",
    source: "publication-protocol.svg",
    idPrefix: "pf-",
    title: "Publication upload order and read checks",
    lesson:
      "A strict upload order and a reader-side pair check replace atomic transactions on static file hosts.",
    description:
      "A sequence diagram across four actors — the upstream provider, the forecast job, the static dataset, and the reader's browser. The build phase resolves and fetches one run; the publish phase uploads history, site documents, the manifest as the commit point, and runs.json in that order, with a read-back check; the read phase shows the browser fetching manifest and profile in a retry loop that treats a disagreeing pair as stale.",
    caption:
      "History and site files upload before manifest.json, and runs.json updates last so crashes never expose partial runs. Readers verify manifest and profile match, retrying once before flagging a stale pair.",
    units: "time flows downward; no numeric scale",
  }),
  authoredTarget({
    id: "docs-platform-boundary",
    file: "site/src/content/docs/docs/figures/platform-boundary.svg",
    source: "platform-boundary.svg",
    idPrefix: "platb-",
    title: "Responsibility by layer",
    lesson:
      "The forecast engine publishes versioned JSON for the briefing package, while station hardware reaches the station package on a separate path.",
    description:
      "A layer diagram: provider files pass through the decoders and the forecast engine into the versioned JSON documents, which the briefing package reads; weather-station hardware feeds the station package directly; both packages build on core and end at the operator.",
    caption:
      "Operators self-host every layer. Versioned JSON separates forecast generation from reading, and each operator controls presentation, access, and site policy.",
    units: "layer diagram; no numeric scale",
  }),
  authoredTarget({
    id: "docs-torn-read",
    file: "briefing/docs/figures/torn-read.svg",
    source: "torn-read.svg",
    idPrefix: "torn-",
    title: "Torn reads across cached files",
    lesson:
      "Independently cached manifest and profile files can reference different runs; loadForecast detects a mismatch and retries once.",
    description:
      "A sequence diagram of reference-time skew with three lifelines: the loadForecast consumer and the two independently cached static files, the model manifest and the site profile. A publish refreshes the manifest cache entry before the profile cache entry, so the parallel fetch returns a manifest from the 06Z run and a profile from the 00Z run. loadForecast compares the pair's reference times with runsConsistent, waits 1.5 seconds inside a single retry frame, refetches the pair once, and three stacked boxes beneath list every resolution: a consistent pair to render, the freshest complete pair marked stale, or a discriminated DocumentMiss.",
    caption:
      "The default 1500 ms retry delay is configurable. The transport holds no cache and reports staleness so callers control fallback behaviour.",
    units: "one publish cycle; no numeric scale",
  }),
  authoredTarget({
    id: "docs-pointer-states",
    file: "briefing/docs/figures/pointer-states.svg",
    source: "pointer-states.svg",
    idPrefix: "ptr-",
    title: "Pointer preview, pin, and touch states",
    lesson:
      "Applications manage the small interaction state machine using pure hit-testing queries from the package.",
    description:
      "A three-state machine on two tiers. Resting and Previewing appear side by side on top: pointer movement with a non-touch pointer moves right into Previewing, and leaving the chart returns to Resting. Both drop to the accented Pinned state below on a click or tap; the edge from Resting notes that a touch pointer pins without previewing. From Pinned, clicking the pinned target again or pressing Escape returns to Resting, a small self-loop marks re-pinning, and a dashed edge exits to a model or day swap, where the consumer chooses reset or re-resolution by validAt.",
    caption:
      "Touch devices skip Previewing and pin on tap. When switching models or days, callers either reset selection or re-resolve the stored validAt timestamp with hourIndexForValidAt.",
  }),
  authoredTarget({
    id: "docs-observation-quality-gate",
    file: "briefing/docs/figures/observation-quality-gate.svg",
    source: "observation-quality-gate.svg",
    idPrefix: "oqg-",
    title: "GOES-18 DSR and AOD quality gate",
    lesson:
      "DSR and AOD differ in fill-value masking and DQF grades, so the builder requires both an unmasked value and an accepted quality flag.",
    description:
      "Two stacked panels comparing GOES-18 DSR and AOD product semantics, each with three rows: uint16 codes, DQF states, and night-pixel behaviour. Panel A, DSR (ABI-L2-DSRF, W/m², scale 0.02289028): valid_range spans 0 to 65535, so fill value 65535 falls inside valid_range and range checks alone cannot separate fill from data; physical span is 0 to 1500 W/m². DQF shows published states 0 (good) and 1 (degraded/invalid, labelled quality: 1) plus 255 (space). Night pixels arrive as fill with DQF 0, so DQF 0 does not guarantee a retrieval. Panel B, AOD (ABI-L2-AODF, 550 nm, scale 7.706e-5, offset -0.05): valid_range [0, 65530] excludes fill value 65535; physical span is -0.05 to +5.0. DQF grades 0 (high) and 1 (medium, labelled quality: 1) publish, while 2 (low) and 3 (no retrieval) are rejected. Night pixels arrive as fill with DQF 3. Both panels feed one shared gate requiring unmasked data and accepted quality; accepted nonzero DQF values publish as quality labels, and rejected pixels remain absent.",
    caption:
      "Encodings, valid ranges, and DQF states verified from live GOES-18 granules on 2026-08-10. Accepted nonzero DQF values are preserved as quality labels; rejected pixels stay absent.",
    units: "uint16 codes, schematic scale · DSR W/m² · AOD dimensionless at 550 nm",
  }),
  authoredTarget({
    id: "docs-freshness-clocks",
    file: "station/docs/figures/freshness-clocks.svg",
    source: "freshness-clocks.svg",
    idPrefix: "fresh-",
    title: "Freshness across three clocks",
    lesson:
      "Age combines server-side delay (servedAt − observedAt) and client elapsed time (now − receivedAtMs), eliminating client clock skew.",
    description:
      "Three swimlane bands (station, server, client) under a shared true-time UTC axis ticked every ten seconds, holding the four instants used by the freshness calculation. The station stamps observedAt 12:00:45Z; the server stamps servedAt 12:01:00Z; the client records receivedAtMs and later reads now with a wall clock running four minutes fast (12:05:07 and 12:05:37). Two measure brackets mark the age terms: servedAt minus observedAt is 15 seconds on the server clock, and now minus receivedAtMs is 30 seconds on the client clock. Summing them yields 45 seconds, whereas naive now minus observedAt on the skewed client clock would read 4 minutes 52 seconds and mark a live station stale. Two footer panels note that freshness() grades age as live, aging, or stale every 30 seconds between polls, and stationFreshnessThresholds() scales cutoffs to each station's reporting cadence.",
    caption:
      "Schematic timestamps illustrating how two-clock arithmetic cancels a four-minute client clock offset. freshness() and stationFreshnessThresholds() are exported from @azohra/meteo.station, re-evaluated every FRESHNESS_REEVALUATE_MS.",
    units: "wall-clock instants UTC · age seconds · client offset schematic",
  }),
  authoredTarget({
    id: "docs-convergence-ladder",
    file: "briefing/docs/figures/convergence-ladder.svg",
    source: "convergence-ladder.svg",
    idPrefix: "conv-",
    title: "Run convergence: settled vs. unsettled",
    lesson:
      "compareRuns compares recent model runs for one target day; settled reports run-to-run spread rather than forecast probability or skill.",
    description:
      "Two stacked five-rung convergence ladders for the same schematic target local day, newest run first, each rung labelled with its run reference time, leadHours to local noon (19 to 67 hours), and finding summary, with each magnitude plotted on a shared scale. Panel A (settled): the newest three rungs report thermal windows of 1480, 1370, and 1520 m above launch (spreadM = 150 m, narrower than the 300 m magnitudeBandM threshold), so settled is true. Panel B (unsettled): window rungs at 1980 and 1420 m and a quiet rung at 990 m give spreadM = 990 m, wider than the 300 m threshold, so settled is false. A tinted band encloses the newest minRuns = 3 rungs; an older rung appears below the band, and the oldest rung abstains with outOfHorizon.",
    caption:
      "Schematic 12-hour model runs showing spreadM across the newest minRuns rungs against a 300 m threshold. DEFAULT_SETTLED_THRESHOLDS sets minRuns = 3 and magnitudeBandM = 300 as initial defaults.",
    units:
      "leads hours · magnitudes m above launch (quiet rungs: m of depth) · schematic; no measured data",
  }),
  authoredTarget({
    id: "docs-ingest-loop",
    file: "briefing/docs/figures/ingest-loop.svg",
    source: "ingest-loop.svg",
    idPrefix: "ingest-",
    title: "Ingest loop and serving state",
    lesson:
      "Polling runs.json, checking identity pairs, loading coherent sets, and swapping atomically keep serving the latest valid run throughout.",
    description:
      "A flowchart of the ingest loop. Step 1 polls runs.json with loadRuns; step 2 compares each model's (referenceTime, generatedAt) identity pair against seen[slug]. Unchanged pairs return immediately to serving; changed pairs continue to step 3, loadSiteSet, with manifest.json as the commit point. A set still mixed after one retry branches to step 4 (syncing: true), skipping ingest and continuing to serve the existing copy. A coherent set continues to step 5, storing the new run and advancing seen[slug]. Every branch returns to the standing serving strip at the bottom, keeping the previous coherent run live through syncing sets, late runs, and failed polls.",
    caption:
      "A newer generatedAt for the same referenceTime marks a corrected republication and triggers ingest. loadSiteSet retries mixed publishes once before reporting syncing: true; retention stays consumer-owned.",
    units: "one poll tick; no numeric scale",
  }),
  authoredTarget({
    id: "docs-builder-stage",
    file: "forecast/docs/figures/builder-stage.svg",
    source: "builder-stage.svg",
    idPrefix: "bstage-",
    title: "Builder stage data flow",
    lesson:
      "Provider bytes pass through transport, grid sampling, hour assembly, deriveSiteForecast, and contract validation before writing profiles, manifests, and monthly archives.",
    description:
      "A vertical pipeline inside the builder stage. Configuration (models.json and sites.json) feeds provider transport, gridpoint sampling via the provider clients and GRIB decoder, and source-hour assembly. Hours flow into deriveSiteForecast, then into contract rounding and schema validation, fanning out to per-site profiles under sites/, manifest.json, and append-only monthly gzip history archives.",
    caption:
      "models.json and sites.json are passed explicitly into each build. Shared transport, sampling, derivation, and publication modules handle downloads, rounding, schema validation, and archive appends consistently across builders.",
    units: "module-owned pipeline steps; no numeric scale",
  }),
  authoredTarget({
    id: "docs-sidecar-index",
    file: "briefing/docs/figures/sidecar-index.svg",
    source: "sidecar-index.svg",
    idPrefix: "sidx-",
    title: "Sidecar index byte offsets",
    lesson:
      "Monthly archives concatenate independent gzip members; the sidecar index maps each run's byte offset and length for targeted Range requests.",
    description:
      "A monthly history archive drawn as four concatenated gzip members starting with magic bytes 1f 8b at offsets 0, 20991, 41449, and 63220 (total archiveLength 83325). Below it, the sidecar index 2026-08.index.json lists byteOffset, byteLength, lines, referenceTime, and generatedAt for each member. To fetch the 2026-08-12T06:00:00Z run, a reader uses entry 3 (offset 41449, length 21771) to send Range: bytes=41449-63219 and decompress only that member, leaving the other 61554 bytes unread. Footer notes explain that the index is rebuilt after every append and is advisory, falling back to a full-month fetch if missing or stale.",
    caption:
      "Schematic byte offsets illustrating how a Range request fetches one member without downloading the full month. The index is advisory; the live since path uses an open-ended range (bytes=offset-).",
    units: "byte offsets and lengths in bytes · timestamps UTC · values schematic",
  }),
  authoredTarget({
    id: "docs-adapter-flow",
    file: "station/docs/figures/adapter-flow.svg",
    source: "adapter-flow.svg",
    idPrefix: "adapt-",
    title: "Vendor adapters and the wire contract",
    lesson:
      "Each vendor adapter validates upstream hardware output in native units and normalizes it into the shared Station wire contract.",
    description:
      "Eight rows pairing vendor upstreams with their adapters: WindNerd (m/s, 0 to 140 m/s validation), WeatherFlow Tempest (m/s, full conditions block), Campbell Scientific DataQuery (km/h, column units checked and converted to m/s), Ecowitt cloud API (SI units requested, 0 to 140 m/s validation), Holfuy telemetry (reads wind.unit and converts to m/s, optional StationArchive), OpenWindMap / Pioupiou (km/h converted to m/s, live and archive), Aviation Weather Center METAR (knots converted to m/s, VRB/calm directionless, no lull), and custom adapters via defineStationAdapter. All eight normalize into one Station document (status ok with reading and history, or status unavailable with a reason code; speeds in m/s; capabilities declared explicitly). The station feed handler serves StationFeed over HTTP so downstream clients and components use one decoder, and failing stations degrade to status unavailable without dropping the feed.",
    caption:
      "Shipped and custom adapters validate speeds before converting to m/s and assembling StationFeed. Upstream errors or invalid payloads degrade individual stations to status unavailable without dropping the feed.",
    units:
      "schematic; no numeric scale — printed units are each vendor's upstream units and the wire's m/s",
  }),
  authoredTarget({
    id: "docs-climatology-cube",
    file: "station/docs/figures/climatology-cube.svg",
    source: "climatology-cube.svg",
    idPrefix: "clim-",
    title: "Climatology summary structure",
    lesson:
      "StationClimatology stores per-sector sums by month and standard-time slot so every filtered rose, pattern, and coverage view recomputes client-side.",
    description:
      "A StationClimatology document shown as a 12-by-8 grid of months (January to December) by eight 3-hour standard-time slots, with blank cells omitted rather than zero-filled. One expanded cell shows sampleCount, calmCount, and 16 sector entries holding count, uSum, vSum, speedSumMps, bandCounts, and maxGustMps. Companion declarations record thresholdsMps and standard-time utcOffsetMinutes without DST; a yearly coverage ledger records sampleCount against expectedCount while preserving interior outage years. Four pure functions below — climatologyRose, climatologyPattern, climatologyFavorableShare, and climatologyCoverage — re-aggregate the document on filter changes without refetching.",
    caption:
      "Storing sums rather than averages lets month, season, and time-of-day filters re-aggregate losslessly without refetching. Twelve months are fixed; 8 three-hour slots and 16 sectors match the WindNerd defaults.",
    units:
      "schematic; grid axes: month 1-12 across, slot-of-day in station standard time down; ledger: sampleCount within expectedCount",
  }),
  authoredTarget({
    id: "docs-schema-rollout",
    file: "site/src/content/docs/docs/figures/schema-rollout.svg",
    source: "schema-rollout.svg",
    idPrefix: "roll-",
    title: "Rolling a schemaVersion bump",
    lesson:
      "Readers normalize older schema versions up while writers emit the newest, letting consumers upgrade independently once the new reader ships.",
    description:
      'A three-column swimlane (writer, published dataset, readers) tracing a schematic v1-to-v2 schemaVersion bump. Before the bump, writers emit v1 and readers parse v1. In phase 1, the release ships a reader supporting v1 and v2 alongside the updated writer emitting v2, while historical v1 archives remain immutable. In phase 2, consumers upgrade on their own schedule: early upgraders keep parsing v1, while late upgraders receive { miss: "invalid" } with declaredSchemaVersion 2 on new documents and continue serving their last ingested copy. A callout states the release rule: never move a writer to a version no released reader parses.',
    caption:
      'Schematic v1-to-v2 bump. Readers upgrading later see { miss: "invalid" } with declaredSchemaVersion on newer documents as an upgrade signal, while ingesting readers keep serving their last stored copy.',
    units:
      "one schema bump; three phases, time top to bottom; versions schematic — no numeric scale",
  }),
];
