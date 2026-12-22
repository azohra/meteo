---
title: Analyze a profile
description: Turn one validated profile into typed findings with embedded thresholds and evidence instants.
---

`@azohra/meteo.briefing/analyze` reduces one validated profile to a versioned
set of typed findings about magnitudes, timing, published absences, and
arithmetic relationships. Every threshold-driven finding embeds the thresholds
that produced it, and every time-cited finding records the underlying UTC
`validAt` instants and values in an `evidence` block.

![A Meteogram with the thermalWindow finding from analyzeForecast drawn as a highlighted band, and the day's other findings listed with their evidence values.](figures/analyze-findings.svg)

Use [`@azohra/meteo.briefing/derive`](/docs/briefing/derive/) for raw numeric
quantities, `analyze` for verifiable per-profile statements, and
[`@azohra/meteo.briefing/compare`](/docs/briefing/compare/) to compare findings
across models under shared thresholds. Full option and envelope types live in
[`briefing/src/analyze/vocabulary.ts`](https://github.com/azohra/meteo/blob/main/briefing/src/analyze/vocabulary.ts).

## Analyze a validated document

Validate profiles at the contract boundary before calling `analyzeForecast`:

```ts title="analyze-profile.ts"
import {
  analyzeForecast,
  type ForecastAnalysis,
} from "@azohra/meteo.briefing/analyze";
import { parseSiteForecastJson } from "@azohra/meteo.briefing/contract";

export function analyzeProfileJson(text: string): ForecastAnalysis {
  const profile = parseSiteForecastJson(text);
  if (!profile) throw new Error("invalid profile");

  return analyzeForecast(profile, {
    // One launch anchors every launch-relative statement — the sample's
    // Test Hill pick from site-context.json. The caller supplies it.
    launch: { elevationM: 1225.1 },
    thresholds: {
      thermalWindow: { wstarMinMps: 1.0, depthMinM: 350 },
    },
  });
}
```

### Launch, site context, and default thresholds

Profiles are launch-agnostic. Supply `options.launch` (matching
`MeteogramOptions.launch`) to anchor launch-relative numbers. If `options.launch`
is omitted or `null`, `analyzeForecast` falls back to `options.siteContext`
(`site-context.json` or a single `SiteContextEntry`) for `elevation.elevationM`.
When neither `launch` nor `siteContext` is supplied, `thermalWindow` depth
measures from `site.modelElevationM`, `peakLiftTopAboveLaunchM` is `null`,
`terrainMismatch` is omitted, and the envelope records `site.launchAltitudeM: null`.

Supply `options.launchWindows` (`DirectionArc[]`, meteorological FROM bearings)
to classify launch wind alignment (`launchWindow`) and ridge-soaring hours
(`ridgeWindow`). When `launchWindows` is omitted and `siteContext` is provided,
those findings derive a fallback orientation from `siteContext.terrain.aspectDeg`
plus/minus `thresholds.launchWindow.aspectHalfWidthDeg` (and set
`lowConfidenceAspect` on near-summit terrain).

`options.thresholds` merges per kind over `DEFAULT_ANALYZE_THRESHOLDS`
(resolved via `resolveAnalyzeThresholds(overrides)`):

| Kind | Default thresholds |
| --- | --- |
| `thermalWindow` | `wstarMinMps: 0.9` m/s, `depthMinM: 300` m above launch, `maxGapHours: 0` |
| `launchWindow` | `directionFloorMps: 1` m/s, `leeRotorMinSpeedMps: 5` m/s, `aspectHalfWidthDeg: 45`° |
| `ridgeWindow` | `minSpeedMps: 4` m/s, `maxSpeedMps: 9` m/s, `maxGustMps: 12` m/s, `maxGustSpreadMps: 4.5` m/s, `maxPrecipMmHr: 0.2` mm/h |
| `liftCeiling` | `cloudCapMarginM: 50` m |
| `capTiming` | `instabilityMinCapeJkg: 100`, `brokenCapMaxAbsCinJkg: 25`, `brokenCapMinCapeJkg: 200`, `precipMinMmHr: 0.2` |
| `convectiveDay` | `precipMinMmHr: 0.2` mm/h |
| `terrainMismatch` | `minAbsDeltaM: 250` m |
| `windSummary` | `bandMarginM: 200` m, `persistenceFractionOfMax: 0.8` |
| `windDirection` | `directionFloorMps: 1` m/s |
| `bandShear` | `minLayerThicknessM: 30` m, `endpointFloorMps: 2` m/s |

When `thermalWindow.maxGapHours` is nonzero, adjacent passing runs merge across
failing steps spanning at most that duration provided every bridged step
publishes both W* and usable-lift top. Missing data is never bridged, and
bridged hours remain in `evidence` so dips stay inspectable.

## Smoke, `smokeAdjusted`, and wind ceilings

- `smoke`: joins a same-site RAQDPS smoke document by `validAt` for smoke-blind
  profiles and surfaces magnitudes, coverage, and smoke `referenceTime` in
  `smokeImpact`. Ignored when `hours[].smoke` exists; absence of both emits the
  `"smoke"` token in `dataCaveats` (unpublished, not clear air).
- `smokeAdjusted`: when `true` and passive profile smoke carries `hours[].smoke.aot`,
  derates `thermalVelocityMps` by slant-path smoke transmittance and re-derives
  `usableLiftTopM` before running window findings. No-ops on radiatively coupled
  profiles (such as HRRR) or when no AOT is present.
- `windCeilings`: feeds `windExceedance` with no defaults — safe-wind limits are
  caller-owned, and omitted ceilings suppress that quantity. Separate
  `gust.hourMaxMps` and `gust.instantMps` because hour-max and instantaneous
  gusts differ by ~1.8-2.8× at matched means.

```ts title="analyze-with-inputs.ts"
import { analyzeForecast } from "@azohra/meteo.briefing/analyze";
import {
  parseSmokeDocumentJson,
  parseSiteForecastJson,
} from "@azohra/meteo.briefing/contract";

export function analyzeWithInputs(profileText: string, smokeText: string) {
  const profile = parseSiteForecastJson(profileText);
  if (!profile) throw new Error("invalid profile");

  return analyzeForecast(profile, {
    launch: { elevationM: 1225.1 },
    // Same-site RAQDPS document; ignored when the profile has its own smoke.
    smoke: parseSmokeDocumentJson(smokeText),
    // Caller conventions for one pilot at one site. Omit a ceiling and
    // that quantity emits nothing.
    windCeilings: {
      surfaceMps: 7,
      gust: { hourMaxMps: 11, instantMps: 8 },
      bandMps: 9,
    },
  });
}
```

## Narrow findings and retain evidence

Narrow findings on `finding.kind`, and keep thresholds and evidence attached to
any summary you store or display:

```ts title="window-rows.ts"
import type { ForecastAnalysis } from "@azohra/meteo.briefing/analyze";

export function windowRows(analysis: ForecastAnalysis) {
  return analysis.findings.flatMap((finding) => {
    if (finding.kind !== "thermalWindow") return [];

    return [{
      day: finding.day,
      // Hours from the run's referenceTime to the peak-lift hour. A day-10
      // window and a day-1 window read very differently; this field says
      // which one you hold.
      leadHours: finding.leadHours,
      localStart: finding.start.local,
      localEnd: finding.end.local,
      // The widest covered step among the cited hours — the quantization
      // bound on this window's timing and duration.
      stepHours: finding.stepHours,
      peakAboveLaunchM: finding.peakLiftTopAboveLaunchM,
      thresholds: finding.thresholds,
      evidence: {
        validAt: finding.evidence.hours,
        usableLiftTopM: finding.evidence.usableLiftTopM,
        thermalVelocityMps: finding.evidence.thermalVelocityMps,
        liftTopBandP10P90: finding.evidence.liftTopBandP10P90,
      },
    }];
  });
}
```

## Finding vocabulary

`ANALYZE_VOCABULARY_VERSION` versions the finding set separately from profile
`schemaVersion`; see
[`briefing/CHANGELOG.md`](https://github.com/azohra/meteo/blob/main/briefing/CHANGELOG.md)
for version history.

| Kind | What it states | Key limits and caveats |
| --- | --- | --- |
| `thermalWindow` | Consecutive hours meeting W* and launch-relative depth floors (`leadHours`, `stepHours`) | `clippedAtStart` / `clippedAtEnd` mark horizon edges; `maxGapHours` bridges published dips only, never gaps |
| `percentileCrossing` | Ensemble days where a percentile disagrees with p50's thermal-window verdict | Cites passing instants only (marginals are not member trajectories), with per-percentile `membersMin` and `leadHours` |
| `quietDay` | Days with no thermal window, missed floors, and descriptive `context` (precip, cloud, gust, flux) | No causal verdict; includes `leadHours` and `coverage.truncated` |
| `convectiveDay` | CAPE peak and precip timing on CAPE-only (no-CIN) models | `capIsJudgeable` is always `false`; CAPE is model-specific; omitted on dry zero-CAPE or sub-threshold quiet days; truncated days cover partial hours; `0.00` precip (`noPrecipAboveThreshold`) means dry |
| `liftCeiling` | Cloud-capped vs sink-limited peak lift per segment | Cites peak lift top, cloud base, and boundary-layer top from the same hour |
| `capTiming` | CAPE build, CIN erosion, and precip onset around a window (deterministic + CIN) | Hourly: `capBreaksAt`; multi-hour: `capBreaksBetween` or `capAlreadyOpenAt`; `openButWeak` when cap is open below break CAPE; omitted on zero-CAPE or quiet days below `instabilityMinCapeJkg` |
| `smokeImpact` | Peak-day and `duringWindow` smoke magnitudes (no W* derate) | Omitted on zero-concentration (`0 µg/m³`) days (matched clear days still clear the `"smoke"` caveat). Profile smoke includes AOT; joined RAQDPS includes column mass, `referenceTime`, and coverage without derived AOT ([column defect](/docs/briefing/smoke-document/#column-field-provider-defect)). `semantics: "radiativelyCoupled"` means fluxes already include smoke; null `duringWindow` means no window or overlap |
| `windSummary` | Whole-day and `duringWindow` max gust and climb-band wind with timing, altitude, and persistence | Peak daily gust often falls outside the window; use `duringWindow` for airborne hours |
| `windExceedance` | Maximal runs of window hours at or above `windCeilings` | Silent without `windCeilings` or on quiet days; echoes ceilings; `gustSemantics` set when `quantity === "gust"`; spans use actual `stepHours` |
| `windDirection` | Start, peak-lift, and end surface flow, net circular veer (`netVeerDeg`), and vector means | Deterministic only; samples under `directionFloorMps` report null bearing; `netVeerDeg` is net displacement (360° loop reads 0; inspect `evidence`) |
| `launchWindow` | Surface-wind alignment against `launchWindows` or `siteContext.terrain.aspectDeg` (`onLaunch`, `crosswind`, `overTheBack`, `calm` hours and `leeRotorFlag`) | Deterministic only; `leeRotorFlag` and `overTheBackRuns` evaluate daylight flying hours (sunrise − 30 min to sunset + 30 min) at `>= leeRotorMinSpeedMps`; marks `lowConfidenceAspect` on near-summit terrain (1 km relief >= 90th percentile); emits `duringWindow` breakdown when a thermal window exists |
| `ridgeWindow` | Contiguous daylight hours with soarable, on-launch, laminar ridge wind | Deterministic only; emits even on non-thermal quiet days (`onQuietThermalDay`) so ridge-soarable days surface beside thermal days |
| `bandShear` | Strongest vector shear rate between adjacent climb-band levels with layer bounds | Never compared across models (layer spacing varies); sparse columns smear or omit; `bothEndpointsUnderFloorMps` flags near-calm noise |
| `terrainMismatch` | Model-vs-launch delta and whether lift reaches launch | Emits only with `launch` when `minAbsDeltaM` is reached; `evidence` includes max p90 lift top |
| `ensembleMembership` | Member loss, p10–p90 spread, and per-day `dayBands` widths at peak p50 W* | Member dispersion, not a confidence interval; `dayBands` records `leadHours` and `truncated` |
| `dataCaveats` | Unpublished quantity families, null derived hours, mixed/coarse cadence (`stepCadence`), UTC fallback (`timesAreUtc`) | No thresholds; absent families mean unpublished data (never zero or clear air) |

Ensemble `percentileCrossing` emits only when a percentile disagrees with p50.
Keep `leadHours` and `membersMin` beside any upside summary:

```ts title="upside-days.ts"
import type { ForecastAnalysis } from "@azohra/meteo.briefing/analyze";

export function upsideDays(analysis: ForecastAnalysis) {
  return analysis.findings.flatMap((finding) => {
    if (finding.kind !== "percentileCrossing") return [];

    const p90 = finding.perPercentile.p90;
    return [{
      day: finding.day,
      // The p50-quiet/band-window state concentrates at long lead; never
      // present a crossing as near-term hidden upside without this number.
      leadHours: finding.leadHours,
      minimalPassingPercentile: finding.minimalPassingPercentile,
      p50PassingSteps: finding.perPercentile.p50.passingSteps,
      p90PassingSteps: p90.passingSteps,
      // A "p75" over 12 contributing members is a different object than
      // one over 21; check membersMin, not just the label.
      fewestContributingMembers: p90.membersMin,
    }];
  });
}
```

## Envelope metadata

A `ForecastAnalysis` envelope includes everything
[`compareAnalyses`](/docs/briefing/compare/#compare-cached-analyses) needs so
cached envelopes can be compared without reopening source profiles: resolved
`thresholds`, `deterministic`, `coveredDays` (computed from `hours[].validAt`
in the resolved `timeZone`), and optional `extensions` (omitted when unused).

![The envelope analyzeForecast computed for the committed teaching profile, with its self-describing fields highlighted and the six checks compareAnalyses runs against them.](figures/analyze-envelope.svg)

## Local time, cadence, and payloads

Timezone resolves in order: `options.timeZone`, `profile.site.timeZone`, then
UTC (`timeZoneSource: "utcFallback"` + `timesAreUtc` caveat). Every
`CitedInstant` pairs local time with UTC `validAt`; share one timezone between
scene windowing and analysis so `LocalDayKey` boundaries match.

Envelope `stepHours` is the leading step; durations and truncation use actual
hour-to-hour gaps (e.g., GEPS widening from 3 h to 6 h). Timing findings echo
their widest cited step in `stepHours`, and mixed-cadence documents emit
`stepCadence`. Filter `findings` by kind before serializing to tight payload
budgets — `evidence` holds most of the bytes.

## Tolerant versioning

`vocabularyVersion` is typed as `number` under a tolerant-reader convention:
readers ignore unrecognized finding kinds and fields, checking
`vocabularyVersion` at runtime (`compareAnalyses` throws on version mismatch)
so cached envelopes survive additive package upgrades. Include a `default` arm
in `switch (finding.kind)`:

```ts title="tolerant-reader.ts"
import { ANALYZE_VOCABULARY_VERSION, type ForecastAnalysis } from "@azohra/meteo.briefing/analyze";

export function dayVerdicts(envelope: ForecastAnalysis) {
  if (envelope.vocabularyVersion > ANALYZE_VOCABULARY_VERSION) {
    // A newer package produced this envelope. Additive kinds are the
    // normal growth mode: read the kinds you know, ignore the rest.
  }
  return envelope.findings.flatMap((finding) => {
    switch (finding.kind) {
      case "thermalWindow":
        return [{ day: finding.day, window: true }];
      case "quietDay":
        return [{ day: finding.day, window: false }];
      default:
        // The default arm is what makes a compiled switch conforming:
        // an unknown kind is ignorable, never an error.
        return [];
    }
  });
}
```

## Extend over the public frame

`AnalyzeOptions.extensions` runs caller extractors after built-in findings over
the public `AnalysisFrame` (versioned separately via `ANALYSIS_FRAME_VERSION`)
and passes the finished findings as read-only input. The frame provides resolved
timezone and launch state, `deterministic`, step gaps (`steps`), and bound
`cite`, `dayOf`, and `leadHours` helpers alongside raw `frame.profile`.
Throwing extensions fail the call; internal threshold contexts and built-in
extractors remain private.

```ts title="window-pace-extension.ts"
import { analyzeForecast, type AnalysisExtension } from "@azohra/meteo.briefing/analyze";
import type { SiteForecast } from "@azohra/meteo.briefing/contract";

/** Extension-defined statement type; evidence and threshold conventions
 * are up to the extension author to enforce. */
interface WindowPaceStatement {
  day: string;
  citedHours: number;
  leadHoursAtStart: number;
}

const windowPace: AnalysisExtension = {
  // Namespaced, echoed verbatim on the envelope entry. Duplicate names
  // in one call throw.
  name: "example/windowPace",
  extract(frame, findings) {
    const statements: WindowPaceStatement[] = [];
    for (const finding of findings) {
      if (finding.kind !== "thermalWindow") continue;
      statements.push({
        // dayOf and leadHours are BOUND to this analysis's zone and run,
        // so timezone and lead arithmetic are correct for free.
        day: frame.dayOf(finding.start.validAt),
        citedHours: finding.evidence.hours.length,
        leadHoursAtStart: frame.leadHours(finding.start.validAt),
      });
    }
    return statements;
  },
};

export function paceStatements(profile: SiteForecast): WindowPaceStatement[] {
  const analysis = analyzeForecast(profile, { extensions: [windowPace] });
  // Statements land on the envelope's `extensions` entry, not in
  // `findings`. They stay unknown[]; consumers narrow through the
  // extension's own types, so a third-party statement cannot masquerade
  // as a first-party finding.
  const entry = analysis.extensions?.find((e) => e.extension === "example/windowPace");
  return (entry?.statements ?? []) as WindowPaceStatement[];
}
```
