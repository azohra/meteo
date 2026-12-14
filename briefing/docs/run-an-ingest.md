---
title: Run an ingest
description: "Poll runs.json, ingest coherent publications, and serve through gaps in a store-and-serve loop."
---

This recipe wires a server-side ingest loop using
[`@azohra/meteo.briefing/transport`](/docs/briefing/transport/) and
[`@azohra/meteo.briefing/derive`](/docs/briefing/derive/): poll `runs.json`,
fetch coherent model publications, swap them atomically into your store, and
grade feed freshness while serving through provider delays. Storage, scheduling,
retention, and alerting remain under your control.

![The ingest loop as a numbered column: poll runs.json, compare the identity pair, load the site set, then swap atomically, side-stepping to syncing when a publish is mid-flight, with every branch returning to serving the newest coherent publication.](figures/ingest-loop.svg)

## Poll `runs.json` and check publication identity

Because datasets are static files, poll `runs.json` with `loadRuns` at a small
fraction of your fastest `runIntervalHours` (every few minutes suffices for
6-hourly models). Track the full
[publication identity](/docs/compatibility/#publication-identity) pair
`(referenceTime, generatedAt)` per model so corrected republications of the
same `referenceTime` also trigger re-ingest:

```ts title="detect-publications.ts"
import type { RunsIndexEntry } from "@azohra/meteo.briefing/contract";
import { loadRuns } from "@azohra/meteo.briefing/transport";

/** The last pair ingested per model slug — persisted however you persist things. */
export type SeenRuns = Record<string, RunsIndexEntry>;

export async function modelsToIngest(
  baseUrl: string,
  seen: SeenRuns,
): Promise<{ changed: string[]; index: SeenRuns }> {
  const index = await loadRuns({ fetch, baseUrl });
  if ("miss" in index) {
    // Either miss is loud here: "absent" means the data root itself is gone.
    console.error(`runs.json ${index.miss} at ${index.url}`);
    return { changed: [], index: seen };
  }
  const changed = Object.keys(index.runs).filter((slug) => {
    const previous = seen[slug];
    const current = index.runs[slug];
    return (
      !previous ||
      previous.referenceTime !== current.referenceTime ||
      previous.generatedAt !== current.generatedAt
    );
  });
  return { changed, index: index.runs };
}
```

Advance `seen[slug]` only after the site set ingests coherently so interrupted
or mid-flight publishes automatically retry on the next tick.

## Ingest a coherent site set

Use [`loadSiteSet`](/docs/briefing/transport/#load-a-site-set-as-one-publication)
to anchor all sites of a profile or smoke model (`parseSiteForecastJson` or
`parseSmokeDocumentJson`) to one manifest run:

```ts title="ingest-coherent-set.ts"
import { parseSiteForecastJson, type SiteForecast } from "@azohra/meteo.briefing/contract";
import { loadSiteSet } from "@azohra/meteo.briefing/transport";

export interface IngestedRun {
  referenceTime: string;
  documents: Record<string, SiteForecast>;
}

/** Returns the coherent publication to store, or null to wait for the next poll. */
export async function ingestProfileModel(
  baseUrl: string,
  modelSlug: string,
  siteSlugs: readonly string[],
): Promise<IngestedRun | null> {
  const set = await loadSiteSet({
    fetch,
    baseUrl,
    modelSlug,
    siteSlugs,
    guard: parseSiteForecastJson,
  });
  if ("miss" in set) {
    // The whole model missed — loud either way for a feed you serve.
    console.error(`${modelSlug} manifest ${set.miss} at ${set.url}`);
    return null;
  }
  if (set.syncing) {
    // A publish is mid-flight; set.runsSeen names the runs observed.
    // Ingest nothing — the next poll reads a coherent set.
    return null;
  }
  for (const [siteSlug, miss] of Object.entries(set.misses)) {
    // "absent" is routine: a site outside this model's domain.
    if (miss.miss === "invalid") console.error(`contract break at ${miss.url} (${siteSlug})`);
  }
  return { referenceTime: set.referenceTime, documents: set.documents };
}
```

- On `{ syncing: true }`, ingest nothing so your store never mixes two runs;
  keep serving the previous coherent publication until the next poll succeeds.
- Per-site misses follow the
  [miss table](/docs/briefing/transport/#miss-handling) (`"absent"` is routine,
  `"invalid"` is a contract error) and do not invalidate surviving sites.
- A coherent set may still be the prior run; let the identity-pair check decide
  whether to swap.

## Ingest observation series separately

Fetch observation documents per site with
[`loadObservation`](/docs/briefing/transport/#load-observations) on a schedule
sized to `cadenceMinutes` rather than `runIntervalHours`:

```ts title="ingest-observations.ts"
import type { ObservationDocument } from "@azohra/meteo.briefing/contract";
import { loadObservation } from "@azohra/meteo.briefing/transport";

export async function ingestObservations(
  baseUrl: string,
  modelSlug: string,
  siteSlugs: readonly string[],
): Promise<Record<string, ObservationDocument>> {
  const documents: Record<string, ObservationDocument> = {};
  await Promise.all(
    siteSlugs.map(async (siteSlug) => {
      const result = await loadObservation({ fetch, baseUrl, modelSlug, siteSlug });
      if ("miss" in result) {
        if (result.miss === "invalid") console.error(`contract break at ${result.url}`);
        return;
      }
      documents[siteSlug] = result;
    }),
  );
  return documents;
}
```

## Serve through delays and separate feed criticality

Keep serving the newest complete publication per model until a newer set
ingests completely, then swap atomically — never serve partial runs or delete
cached runs on a fetch miss. Because
[history archives](/docs/briefing/history-archives/) preserve past runs
upstream, your local store only needs what your service actively serves.

Distinguish **baseline feeds** (required for your service to function) from
**supplemental feeds** (secondary models, smoke overlays, satellite
observations). Alert and escalate when a baseline feed goes stale; surface a
visible staleness notice and keep serving when a supplemental feed lags.

## Judge freshness with `runFreshness`

Pass each `runs.json` entry and its `models.json` entry into
[`runFreshness`](/docs/briefing/derive/#judge-run-freshness) with your chosen
interval tolerances:

```ts title="grade-feeds.ts"
import type { ModelCatalogue, RunsIndex } from "@azohra/meteo.briefing/contract";
import { runFreshness, type RunFreshness } from "@azohra/meteo.briefing/derive";

/** This product's tolerance; yours will differ. */
const THRESHOLDS = {
  currentIntervals: 1, // the successor run may not exist yet
  staleAfterIntervals: 3, // a whole run skipped, and the one after is late too
};

export function gradeFeeds(
  index: RunsIndex,
  catalogue: ModelCatalogue,
  now: string,
): Record<string, RunFreshness> {
  const grades: Record<string, RunFreshness> = {};
  for (const model of [...catalogue.models, ...(catalogue.smokeModels ?? [])]) {
    const entry = index.runs[model.slug];
    if (entry) grades[model.slug] = runFreshness(entry, model, now, THRESHOLDS);
  }
  return grades;
}
```

Use `"delayed"` to flag a lagging run that is still valid to show, and
`"stale"` to warn or withhold data according to whether the feed is baseline or
supplemental.
