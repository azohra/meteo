---
title: History and run convergence
description: Load append-only month archives with a member-splitting reader and compare successive runs of one model through time.
---

`@azohra/meteo.briefing/history` loads published
[month archives](/docs/briefing/history-archives/) into deduplicated runs in
chronological order, then feeds them to `compareRuns` — reusing
[`@azohra/meteo.briefing/compare`](/docs/briefing/compare/) across runs of one
model to produce a convergence ladder for each local day.

This is the package's only server-side subpath. Archive reading depends on
`node:zlib`, so `@azohra/meteo.briefing/history` runs in Node, Bun, and Deno
and **not in browsers**. The pure run-comparison functions (`compareRuns`,
`compareRunAnalyses`, and `RUN_COMPARISON_VOCABULARY_VERSION`) are browser-safe
and are also exported from [`@azohra/meteo.briefing/compare`](/docs/briefing/compare/)
and the root `@azohra/meteo.briefing` barrel.

## Why the reader splits gzip members itself

Month archives concatenate independent gzip members (one run per member for
forecasts; one granule batch per member for observations). WHATWG
`DecompressionStream("gzip")` treats trailing bytes after the first member as
an error under Node and Deno while silently expanding them under Bun, so it
cannot read these archives portably.

`splitHistoryArchive` uses `node:zlib`'s raw-deflate decoder, which reports
exact consumed input bytes per member. Following contract-guard conventions, it
returns `null` on corrupt or truncated bytes (reported by loaders as
`miss: "invalid"`) rather than throwing. Any byte slice starting on a member
boundary splits identically to a full archive, which enables Range fetches.

## Load a site's months

`loadForecastHistory` and `loadSmokeHistory` wrap `loadHistory` with the
contract guards (`parseSiteForecastJson`, `parseSmokeDocumentJson`). There is
no observation wrapper because observation archive lines are bare observation
objects without run metadata; split those archives with `splitHistoryArchive`
and parse lines directly.

Loaders follow [`@azohra/meteo.briefing/transport`](/docs/briefing/transport/)
conventions: injected `fetch`, discriminated `DocumentMiss`,
`TransportHttpError` as the only throw, and no storage side effects.

```ts title="load-history.ts"
import { loadForecastHistory } from "@azohra/meteo.briefing/history";

export async function loadRecentRuns(baseUrl: string) {
  const result = await loadForecastHistory({
    fetch, // the global WHATWG fetch satisfies HistoryFetch directly
    baseUrl,
    modelSlug: "hrdps-continental",
    siteSlug: "test-hill",
    months: ["2026-07", "2026-08"],
    // Inclusive referenceTime lower bound — also the index fast path's key.
    since: "2026-07-25T00:00:00Z",
  });

  // "absent" here means EVERY requested month is absent — the site
  // has no history at this root. Months absent beside present ones stay
  // routine per-month entries in result.misses instead.
  if ("miss" in result) return null;

  for (const line of result.invalidLines) {
    // A guard-rejected line is a contract break or prototype data — never
    // routine; the surviving lines still load.
    console.error(`contract break in ${line.url} @ member ${line.memberByteOffset}`);
  }
  return result;
}
```

`LoadedHistory` returns four fields:

| Field | Contents |
| --- | --- |
| `runs` | Deduplicated runs ascending by `referenceTime`, keeping the latest `generatedAt` per `(model, referenceTime)` |
| `revisions` | Superseded `generatedAt` stamps discarded during deduplication, so corrected republications are never mistaken for weather changes |
| `invalidLines` | Guard-rejected lines with URL, member byte offset, and line number (log loudly; valid lines still load) |
| `misses` | Months with no output: `"absent"` (routine for unarchived months) or `"invalid"` (corrupt gzip bytes) |

## The sidecar index and the since-suffix strategy

When `since` is supplied and a month's advisory
[sidecar index](/docs/briefing/history-archives/#the-sidecar-index)
(`{YYYY-MM}.index.json`) exists, the loader Range-fetches from the first
matching member's `byteOffset` **to EOF** rather than downloading the whole
month.

Fetching to EOF stays safe against stale indexes or concurrent appends because
archives are append-only. If nothing indexed matches `since`, the loader probes
past the last indexed byte; HTTP `416` confirms no newer members exist. Any
missing or unparseable index, index fetch failure, or ignored `Range` (`200`
full body) falls back silently to a full-file fetch with identical filtering.

## Compare a model's runs through time

`compareRuns` runs [`compareAnalyses`](/docs/briefing/compare/) over
successive runs of a single model at one site and arranges each local day's
verdicts newest run first. Mixing models throws. Pass `loadForecastHistory`'s
`runs` and `revisions` straight in:

```ts title="compare-runs.ts"
import type { SiteForecast } from "@azohra/meteo.briefing/contract";
import { compareRuns, type RunComparison } from "@azohra/meteo.briefing/history";
import type { HistoryRevision } from "@azohra/meteo.briefing/history";

export function convergenceLadder(
  runs: readonly SiteForecast[], // loadForecastHistory(...).runs, as-is
  revisions: readonly HistoryRevision[], // ...and its revisions statement
): RunComparison {
  return compareRuns(runs, {
    timeZone: "America/Vancouver",
    launch: { elevationM: 1225.1 },
    // Pass the loader's republication statements through, so a corrected
    // re-publication is stated on identityDrift instead of silenced.
    revisions,
  });
}
```

`compareRunAnalyses` accepts cached `ForecastAnalysis` envelopes directly,
delegating all coherence checks to `compareAnalyses`. The `RunComparison`
envelope is versioned independently via `RUN_COMPARISON_VOCABULARY_VERSION`
under the same
[tolerant-reader convention](/docs/briefing/analyze/#tolerant-versioning), and
reuses compare's member ledger newest first (`runAgeHours`, `stepHours`, and
`benched` reasons).

Every `leadHours` value measures from the run's `referenceTime` to
`leadAnchorLocalHour` (default `12`, local noon) of the target day; runs
restating a past day produce negative lead hours.

## Run-comparison findings

`existenceTrajectory` lists every unbenched run's vote (`"window"`, `"quiet"`,
or `"abstained"` with reason such as `outOfHorizon`) per target day, newest
first, alongside each rung's sensitivity flip values against the shared floors:

```ts title="existence-ladder.ts"
import type { RunComparison } from "@azohra/meteo.briefing/history";

export function existenceLadder(comparison: RunComparison) {
  return comparison.findings.flatMap((finding) => {
    if (finding.kind !== "existenceTrajectory") return [];
    return [{
      day: finding.day,
      rungs: finding.rungs.map((rung) => ({
        referenceTime: rung.referenceTime,
        leadHours: rung.leadHours,
        vote: rung.vote, // "window" | "quiet" | "abstained"
        abstained: rung.abstained ?? null, // the stated non-vote reason
        // A quiet rung one flip value under the floor is a knife-edge
        // case; see the sensitivity note above.
        wstarFlipAtMps: rung.sensitivity.wstarFlipAtMps,
      })),
    }];
  });
}
```

The remaining four finding kinds narrow the same way. None emits trend
adjectives, run weighting, or graded agreement enums — trajectories present
numbers and rosters directly:

- **`timingTrajectory`**: unclipped window `starts` and `ends` across runs,
  with `startSpreadHours` / `endSpreadHours` (`null` with fewer than two
  edges) and `startStepHoursMax` / `endStepHoursMax`. Horizon-clipped edges do
  not vote; differences up to `stepHours - 1` can be cadence quantization.
- **`magnitudeTrajectory`**: peak W* (`peakThermalVelocityMps`), peak lift
  above launch, and covered duration per voting run. Runs touching a day only
  via a midnight-spanning window keyed to another day report `null` rather than
  duplicating magnitudes. Ensemble runs include p10–p90 `bandWidth` as evidence
  only, with no narrowing verdict (empirical runs show band widths moving in
  both directions as lead shrinks).
- **`identityDrift`**: non-weather changes across runs — loader `revisions`
  passed through verbatim, plus adjacent-run changes in `modelElevationM`,
  `stepHours`, or `hours`. Emitted without a day key only when drift exists.
- **`settled`**: per-day arithmetic stability testing whether the newest
  `minRuns` (default `3`) runs all lie within `magnitudeBandM` (default
  `300` m) of each other on lift height above launch. Override via
  `CompareRunsOptions.settled`; thresholds are echoed on every finding.
  Stability measures run-to-run agreement, not forecast accuracy. When fewer
  than `minRuns` runs qualify or any sampled run lacks a magnitude, `settled`
  is `false`, `spreadM` is `null`, and `sample` shows why.

![Two stacked ladders of five runs each for the same target day: on the settled day the newest three rungs span 150 m, inside the 300 m band, and on the unsettled day they span 990 m, outside it.](figures/convergence-ladder.svg)
