---
title: Compare model profiles
description: Compare validated profiles for one site on window agreement, lift-height spread, and wind divergence while keeping comparability facts visible.
---

`@azohra/meteo.briefing/compare` analyzes validated profiles for one site under
a shared timezone, launch, and threshold set, then compares their findings
without averaging incompatible models together.

![Two controlled profiles showing the same daytime development at different hours, with the windowAgreement finding compareForecasts computed from them.](figures/compare-agreement.svg)

## Build a comparison

```ts title="compare-profiles.ts"
import type { SiteForecast } from "@azohra/meteo.briefing/contract";
import { compareForecasts, type ForecastComparison } from "@azohra/meteo.briefing/compare";

export function compareSite(
  profiles: readonly SiteForecast[],
  timeZone: string,
): ForecastComparison {
  return compareForecasts(profiles, {
    timeZone,
    // ONE launch for the whole comparison — here the sample's Test Hill
    // pick from site-context.json. Every member's analysis reads against it.
    launch: { elevationM: 1225.1 },
    thresholds: {
      thermalWindow: { wstarMinMps: 1.0, depthMinM: 350 },
    },
    unavailable: [{ model: "nam", miss: "absent" }],
  });
}
```

All profiles must share `site.id`; empty input or mixed sites throw. One
optional `launch` applies to every member so launch-relative votes share a
reference (`site.launchAltitudeM` echoes it). Omitting `launch` leaves
`elevationDeltaM` null, benches no member, and suppresses `heightSpread`. Record
transport misses in `options.unavailable` to preserve the expected roster.

## Compare cached analyses

`compareForecasts` wraps `compareAnalyses`, which compares serialized
[`ForecastAnalysis` envelopes](/docs/briefing/analyze/#envelope-metadata)
without reopening profiles. Options omit `timeZone`, `launch`, and
`thresholds` because `compareAnalyses` validates those directly from the
envelopes.

```ts title="compare-cached.ts"
import { ANALYZE_VOCABULARY_VERSION, type ForecastAnalysis } from "@azohra/meteo.briefing/analyze";
import { compareAnalyses, type ForecastComparison } from "@azohra/meteo.briefing/compare";

export function compareCached(
  envelopes: readonly ForecastAnalysis[],
): ForecastComparison {
  // Version skew is the one routine failure of a long-lived cache, and
  // re-analysis is its remedy. Left unchecked, compareAnalyses throws the
  // same fact as a named error:
  //   compareAnalyses: vocabulary version skew — member
  //   gdps@2026-08-09T00:00:00Z carries vocabularyVersion 4, this package
  //   compares vocabulary 5; re-analyze the forecast with this package, or
  //   compare with the package that produced it
  const skewed = envelopes.filter(
    (envelope) => envelope.vocabularyVersion !== ANALYZE_VOCABULARY_VERSION,
  );
  if (skewed.length > 0) {
    throw new Error(`re-analyze ${skewed.length} cached member(s) with this package`);
  }
  return compareAnalyses(envelopes, {
    unavailable: [{ model: "nam", miss: "absent" }],
  });
}
```

`compareAnalyses` throws named errors on an empty input, mixed `site.id`,
duplicate `(model, referenceTime)` members, `vocabularyVersion` mismatch
against `ANALYZE_VOCABULARY_VERSION`, missing envelope metadata
(`thresholds`, `deterministic`, or `coveredDays`), or mismatched `timeZone`,
`launchAltitudeM`, or `thresholds`. `windCeilings` and `smoke` are ignored
because comparison findings do not read them.

## Member identity and ledger

Each member is uniquely identified by `(model, referenceTime)` under the key
`"{model}@{referenceTime}"` (`comparisonMemberKey`), letting multiple runs of
one model coexist while rejecting duplicate runs. Every vote, abstention, and
ledger row includes both `member` (the `analyses` key) and `model` (the plain
slug). To compare one model's runs over time, use
[`compareRuns`](/docs/briefing/history/#compare-a-models-runs-through-time).

```ts title="join-provenance.ts"
import { comparisonMemberKey, type ForecastComparison } from "@azohra/meteo.briefing/compare";

export function analysisFor(
  comparison: ForecastComparison,
  model: string,
  referenceTime: string,
) {
  // v1 read comparison.analyses[model]; v2 keys every entry by member.
  return comparison.analyses[comparisonMemberKey(model, referenceTime)];
}
```

The `members` ledger (`ComparisonMemberLedger`) lists comparability metadata
without scoring or weighting: `member`/`model`, `kind` (`deterministic` or
`ensemble`), `referenceTime`/`runAgeHours` (relative to newest member), leading
`stepHours`/`hours`, `modelElevationM`/`elevationDeltaM`, and `benched`
(terrain mismatch where published lift never reaches `launch`).

## Comparison findings

Narrow `comparison.findings` on `finding.kind` and read caveat fields alongside
every spread:

```ts title="comparison-findings.ts"
import type { ForecastComparison } from "@azohra/meteo.briefing/compare";

export function comparisonRows(comparison: ForecastComparison) {
  return comparison.findings.map((finding) => {
    switch (finding.kind) {
      case "windowAgreement":
        return {
          day: finding.day,
          windows: finding.windows.map((vote) => vote.member),
          quiet: finding.quiet.map((vote) => vote.member),
          abstained: finding.abstained,
          unanimous: finding.unanimous,
          wstarFlipAtMps: finding.sensitivity.wstarFlipAtMps,
          startSpreadHours: finding.timing.startSpreadHours,
          // Spread up to startStepHoursMax - 1 hours can be cadence,
          // not forecast difference — see the timing envelope note.
          startStepHoursMax: finding.timing.startStepHoursMax,
        };
      case "heightSpread":
        return { day: finding.day, spreadM: finding.spreadM, peaks: finding.peaks };
      case "windDivergence":
        return {
          day: finding.day,
          bandWindSpreadMps: finding.bandWind.spreadMps,
          // Gust spreads exist only within one declared semantics class.
          hourMaxGustSpreadMps: finding.gust.hourMax.spreadMps,
          instantGustSpreadMps: finding.gust.instant.spreadMps,
          undeclaredGusts: finding.gust.undeclared.entries.length,
        };
      case "windDirectionSpread":
        return {
          day: finding.day,
          maxAngularSeparationDeg: finding.maxAngularSeparationDeg,
          // Check elevationDeltaM before reading the angle — see
          // windDirectionSpread.
          acrossElevationDeltaM: finding.maxSeparation.elevationDeltaM,
        };
    }
  });
}
```

### `windowAgreement`

Tallies qualifying thermal windows and complete quiet days per local day.
Non-voters always record a reason:

- **Truncated quiet days** abstain (`truncatedDay`); **zero-hour days** abstain
  (`outOfHorizon`), preventing partial rosters from reading as consensus.
- **Benched members** appear in no daily roster; the ledger's `benched` entry
  explains their omission.
- **Midnight-spanning windows** vote on every local day their cited hours
  touch, tagging follow-on days with `viaWindowFrom`.

Days with neither voters nor abstentions are dropped; `unanimous` is `null`
with fewer than two voters. Window votes include `minimalPassingPercentile`
from `percentileCrossing` (`null` for deterministic models or ensembles where
all percentiles agree with p50). `sensitivity` reports the threshold flip value
nearest each floor (exact for window voters; necessary but not sufficient for
quiet voters because separate-hour peaks may not coincide).

Timing envelopes include only unclipped edges (horizon-clipped edges are
excluded). Check `startStepHoursMax` and `endStepHoursMax` beside timing
spreads: a 3-hourly edge spans a 3-hour bin, so spreads up to `stepHours - 1`
can stem from cadence quantization rather than forecast disagreement.

### `heightSpread`

Lists each window voter's peak lift above launch and the high–low spread — no
mean or consensus height, since cross-model spreads can span thousands of
metres. Ensemble entries include `bandP10P90AboveLaunchM` as context, not an
outlier test: in live comparisons, 57 of 61 deterministic peaks outside an
ensemble band sat *above* it because of physics and vertical-resolution
differences.

### `windDivergence`

Compares each window voter's in-window maximum climb-band wind and gust:

- **Terrain regime**: every entry includes `modelElevationM`. Matched mountain
  sites show cross-model mean-wind ratios from 0.18 to 1.22 when model terrain
  differs by hundreds of metres — read wind spreads beside elevation deltas.
- **Gust semantics**: `hourMax` and `instant` gusts are grouped separately and
  never pooled; undeclared gusts appear under `undeclared` with no spread.
- **No shear comparison**: subsampling a dense model to a 5-level ensemble grid
  produced a median 0.41× shear ratio over the same hours, so `bandShear` stays
  in [`analyze`](/docs/briefing/analyze/).

### `windDirectionSpread`

Computes vector-mean in-window surface flow across **deterministic** window
voters (ensembles are excluded because degree percentiles are not circular
statistics; sub-floor vector means are omitted) and reports
`maxAngularSeparationDeg` alongside `maxSeparation.elevationDeltaM`. Check the
elevation delta before reading large angles: in live measurements, most daytime
maximum separations spanned model-terrain differences over 300 m, reflecting
different flow regimes rather than disagreement on the same wind.

## Multi-site overview (`compareSites`)

`compareSites(inputs, dateKey)` compares multiple sites on one local day,
returning a `SiteOverview` with per-site summaries (`thermalWindow`,
`ridgeWindow`, `launchAlignment`, `ceiling`, `wind`, `storms`, `smoke`, and
trapped lee-wave `wave` indicators when profiles are passed) and a ranked
`flyableSiteIds` list. `<meteo-site-overview>` and `<SiteOverviewBoard />`
render this overview directly.

## Forecast verification scorecards

`scoreForecastAgainstObservations(forecasts, observations, options?)` pairs one
or more `SiteForecast` runs against surface station observations
(`ObservedStationSeries` or `ObservedWindPoint[]`) and/or GOES-18 irradiance
`ObservationDocument` files. It reports signed bias, MAE, RMSE, and calm-gated
circular wind-direction MAE overall and across forecast lead-time buckets
(`DEFAULT_LEAD_TIME_BUCKETS`: `0-12h`, `12-24h`, `24-48h`, `48h+`).
`rankModelScorecards(scorecards, { metric, minSamples })` orders models from
lowest error to highest (default `"composite"`, or `"windSpeedRmse"`,
`"windSpeedMae"`, `"windDirectionMae"`, `"temperatureMae"`, `"irradianceMae"`)
while disqualifying under-sampled models explicitly instead of guessing.

## Versioning

`COMPARE_VOCABULARY_VERSION` versions these kinds separately from profile
`schemaVersion`; see
[`briefing/CHANGELOG.md`](https://github.com/azohra/meteo/blob/main/briefing/CHANGELOG.md).
Readers follow the
[tolerant-reader convention](/docs/briefing/analyze/#tolerant-versioning),
checking the version at runtime and ignoring unrecognized kinds or fields.
Weighting, display wording, and operational thresholds remain caller choices.
