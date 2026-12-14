---
title: Load published documents
description: Fetch published documents as consistent publications (pairs and site sets) with discriminated misses and staleness reporting.
---

`@azohra/meteo.briefing/transport` fetches published static documents and
verifies run consistency. Because manifests and site documents are cached
separately, concurrent fetches around a publish can span two runs (a torn
read). `loadForecast` checks a single manifest/profile pair, and `loadSiteSet`
anchors a whole group of sites to one publication.

![A sequence diagram where loadForecast fetches the manifest and profile together, gets runs 06Z and 00Z from two separately cached entries, detects the torn pair, waits about 1.5 s and refetches once, followed by the three results the call can return.](figures/torn-read.svg)

## Load a manifest/profile pair

```ts title="load-profile.ts"
import { loadForecast, type LoadedForecast } from "@azohra/meteo.briefing/transport";

export async function loadTestHill(): Promise<LoadedForecast | null> {
  const result = await loadForecast({
    fetch,
    baseUrl: "https://meteo.azohra.com/data-sample",
    modelSlug: "hrdps-continental",
    siteSlug: "test-hill",
  });

  if ("miss" in result) {
    // "absent" is routine: the model or site is not published here.
    if (result.miss === "invalid") console.error(`contract break at ${result.url}`);
    return null;
  }
  return result; // result.stale reports a pair still torn after the retry
}
```

`loadForecast` fetches both files, validates them with their contract guards,
and compares runs via `runsConsistent` (also exported standalone for cached
documents). On disagreement, it waits (`1500` ms by default, configurable via
`retry`) and refetches once, resolving to:

- `{ manifest, profile, stale: false }`: a consistent pair ready to render.
- `{ manifest, profile, stale: true }`: a pair still torn after retry because a
  publish is mid-flight; display a syncing indicator or serve a cached pair
  rather than treating the two files as one forecast.
- `DocumentMiss`: nothing renderable (see [Miss handling](#miss-handling)).

`loadForecast` and `loadSmoke` wrap `loadDocument`, which runs the same check
against the forecast-manifest guard for any `RunStampedDocument` (`model` +
`run.referenceTime`) with a caller-supplied `guard`.

## Load a site set as one publication

Pair checks do not prevent two sites from landing on different runs during a
publish. `loadSiteSet({ fetch, baseUrl, modelSlug, siteSlugs, guard })` fetches
the model manifest once as the commit point, requires every site document to
match that run, and retries mismatched sites once:

- `{ syncing: false, referenceTime, manifest, documents, misses }`: one
  coherent publication (possibly the previous run if a new publish has not
  completed). Per-site misses appear in `misses` without invalidating the set.
- `{ syncing: true, runsSeen }`: sites still mixed runs after retry; skip
  ingest and wait for the next poll.

If the manifest itself misses, `loadSiteSet` returns that `DocumentMiss`
directly. See [Run an ingest](/docs/briefing/run-an-ingest/) for the full
polling loop.

## Load observations

`loadObservation({ fetch, baseUrl, modelSlug, siteSlug })` performs one guarded
fetch with no manifest check and no retry. Observation documents are
self-contained rolling windows without a forecast run, and their manifest's
`referenceTime` is the newest instant across all sites — see
[Observation document](/docs/briefing/observation-document/). Misses report
`"absent"` or `"invalid"` identically to forecast loaders.

## Miss handling

Test misses with `"miss" in result`:

| `miss` | Meaning | Handling |
| --- | --- | --- |
| `"absent"` | HTTP 404 (model or site not published at this root) | Routine (for example a site outside a model's domain) |
| `"invalid"` | Document exists but failed its contract guard | Contract break or schema skew; log `url` loudly |

When `miss === "invalid"` and the response was well-formed JSON carrying a
numeric `schemaVersion`, `DocumentMiss` also populates `declaredSchemaVersion`
(the number in the payload) and `supportedSchemaVersion` (the version this
package's guard accepts). If `declaredSchemaVersion > supportedSchemaVersion`,
a newer publisher wrote the document — upgrade `@azohra/meteo.briefing` instead
of debugging the bytes. When both fields are absent, the payload was not
versioned JSON at all.

Any HTTP error other than 404 throws `TransportHttpError` (with `status` and
`url`). When both manifest and document miss, the manifest's miss is returned.

## Load root catalogues and the run index

Four single-file loaders read the dataset root with the same `DocumentMiss` and
`TransportHttpError` semantics (`LoadCatalogueOptions`: `{ fetch, baseUrl, signal? }`):

- `loadRuns` fetches `runs.json` — the cross-model `(referenceTime, generatedAt)`
  index. Grade entries against catalogue metadata with
  [`runFreshness`](/docs/briefing/derive/#judge-run-freshness).
- `loadModels` fetches `models.json` — model discovery and capabilities.
- `loadSites` fetches `sites.json` — the catalogued launches.
- `loadSiteContext` fetches `site-context.json` — measured per-site elevation,
  terrain slope/aspect, relief percentiles, and land cover.

## Published path layout

`documentPaths` exports the relative path builders used by every loader
(`${baseUrl}/${documentPaths...}`): `manifest(model)`,
`siteDocument(model, site)`, `history(model, site, month)`,
`historyIndex(model, site, month)`, `models()`, `sites()`, `siteContext()`, and
`runs()`. Object-store consumers can use the same keys directly; see
[Downstream access](/docs/forecast/static-output/#downstream-access).

## Fetch injection and caching

Pass any WHATWG-compatible `fetch` (browser, Node, workers, or test stubs).
Transport performs no caching or storage; caching policy and stale-pair
handling belong to the caller. Type definitions for options and results are
exported alongside the loaders. [`/client`](/docs/briefing/client/) builds a
reactive polling store on top of `/transport`, and [`/react`](/docs/briefing/react/)
and [`/elements`](/docs/briefing/elements/) wrap `/client` when given a live
dataset URL. Outside `/transport`, `/client`, `/react`, `/elements`, and
server-side [`/history`](/docs/briefing/history/), every briefing subpath is
pure. See [Publish static output](/docs/forecast/static-output/) for the
publishing side.
