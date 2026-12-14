import type { DirectionArc } from "@azohra/meteo.core";
import type { SiteContext, SiteContextEntry, SmokeDocument } from "../contract.js";
import type { AnalysisExtension } from "./frame.js";
import type { LocalDayKey } from "./kinds/shared.js";
import type { BandShearFinding } from "./kinds/band-shear.js";
import type { CapTimingFinding } from "./kinds/cap-timing.js";
import type { ConvectiveDayFinding } from "./kinds/convective-day.js";
import type { DataCaveatsFinding } from "./kinds/data-caveats.js";
import type { EnsembleMembershipFinding } from "./kinds/ensemble-membership.js";
import type { LaunchWindowFinding } from "./kinds/launch-window.js";
import type { ThermalWindowFinding } from "./kinds/thermal-window.js";
import type { LiftCeilingFinding } from "./kinds/lift-ceiling.js";
import type { PercentileCrossingFinding } from "./kinds/percentile-crossing.js";
import type { QuietDayFinding } from "./kinds/quiet-day.js";
import type { RidgeWindowFinding } from "./kinds/ridge-window.js";
import type { SmokeImpactFinding } from "./kinds/smoke-impact.js";
import type { TerrainMismatchFinding } from "./kinds/terrain-mismatch.js";
import type { WindDirectionFinding } from "./kinds/wind-direction.js";
import type { WindExceedanceFinding } from "./kinds/wind-exceedance.js";
import type { WindSummaryFinding } from "./kinds/wind-summary.js";

/** Version of the finding schema emitted by this module. Incremented on breaking changes to finding kinds or fields. */
export const ANALYZE_VOCABULARY_VERSION = 6;

export type { CitedInstant, LocalDayKey } from "./kinds/shared.js";

export type { BandShearFinding } from "./kinds/band-shear.js";
export type { CapTimingFinding } from "./kinds/cap-timing.js";
export type { ConvectiveDayFinding } from "./kinds/convective-day.js";
export type { DataCaveat, DataCaveatsFinding } from "./kinds/data-caveats.js";
export type { EnsembleMembershipFinding } from "./kinds/ensemble-membership.js";
export type { LaunchWindAlignment, LaunchWindowFinding } from "./kinds/launch-window.js";
export type { ThermalWindowFinding } from "./kinds/thermal-window.js";
export type { LiftCeilingFinding } from "./kinds/lift-ceiling.js";
export type { PercentileCrossingFinding, PercentileToken } from "./kinds/percentile-crossing.js";
export type { QuietDayFinding } from "./kinds/quiet-day.js";
export type { RidgeWindowFinding } from "./kinds/ridge-window.js";
export type {
  SmokeImpactFinding,
  SmokeImpactJoinedFinding,
  SmokeImpactProfileFinding,
} from "./kinds/smoke-impact.js";
export type { TerrainMismatchFinding } from "./kinds/terrain-mismatch.js";
export type { WindDirectionFinding } from "./kinds/wind-direction.js";
export type { WindExceedanceFinding } from "./kinds/wind-exceedance.js";
export type { WindSummaryFinding } from "./kinds/wind-summary.js";

export type ForecastFinding =
  | TerrainMismatchFinding
  | DataCaveatsFinding
  | EnsembleMembershipFinding
  | CapTimingFinding
  | ConvectiveDayFinding
  | ThermalWindowFinding
  | LaunchWindowFinding
  | RidgeWindowFinding
  | PercentileCrossingFinding
  | QuietDayFinding
  | LiftCeilingFinding
  | SmokeImpactFinding
  | WindSummaryFinding
  | WindExceedanceFinding
  | WindDirectionFinding
  | BandShearFinding;

export type FindingKind = ForecastFinding["kind"];

/**
 * Resolved analysis thresholds returned by `resolveAnalyzeThresholds` and
 * recorded on each finding. Pass `AnalyzeThresholdOverrides` to customize
 * specific fields instead of constructing this object directly.
 */
export interface AnalyzeThresholds {
  thermalWindow: { wstarMinMps: number; depthMinM: number; maxGapHours: number };
  liftCeiling: { cloudCapMarginM: number };
  capTiming: {
    instabilityMinCapeJkg: number;
    brokenCapMaxAbsCinJkg: number;
    brokenCapMinCapeJkg: number;
    precipMinMmHr: number;
  };
  convectiveDay: { precipMinMmHr: number };
  terrainMismatch: { minAbsDeltaM: number };
  windSummary: { bandMarginM: number; persistenceFractionOfMax: number };
  windDirection: { directionFloorMps: number };
  bandShear: { minLayerThicknessM: number; endpointFloorMps: number };
  launchWindow: {
    directionFloorMps: number;
    leeRotorMinSpeedMps: number;
    aspectHalfWidthDeg: number;
  };
  ridgeWindow: {
    minSpeedMps: number;
    maxSpeedMps: number;
    maxGustMps: number;
    maxGustSpreadMps: number;
    maxPrecipMmHr: number;
  };
}

/** Default analysis thresholds recorded on each finding. These are configurable conventions that can be overridden per call. */
export const DEFAULT_ANALYZE_THRESHOLDS: AnalyzeThresholds = {
  thermalWindow: { wstarMinMps: 0.9, depthMinM: 300, maxGapHours: 0 },
  liftCeiling: { cloudCapMarginM: 50 },
  capTiming: {
    instabilityMinCapeJkg: 100,
    brokenCapMaxAbsCinJkg: 25,
    brokenCapMinCapeJkg: 200,
    precipMinMmHr: 0.2,
  },
  convectiveDay: { precipMinMmHr: 0.2 },
  terrainMismatch: { minAbsDeltaM: 250 },
  windSummary: { bandMarginM: 200, persistenceFractionOfMax: 0.8 },
  windDirection: { directionFloorMps: 1 },
  bandShear: { minLayerThicknessM: 30, endpointFloorMps: 2 },
  launchWindow: { directionFloorMps: 1, leeRotorMinSpeedMps: 2.5, aspectHalfWidthDeg: 45 },
  ridgeWindow: {
    minSpeedMps: 4,
    maxSpeedMps: 9,
    maxGustMps: 12,
    maxGustSpreadMps: 4.5,
    maxPrecipMmHr: 0.2,
  },
};

/** Per-kind threshold overrides merged over `DEFAULT_ANALYZE_THRESHOLDS`. */
export type AnalyzeThresholdOverrides = {
  [K in keyof AnalyzeThresholds]?: Partial<AnalyzeThresholds[K]>;
};

export interface AnalyzeOptions {
  /** IANA timezone for local timestamps and day keys. Defaults to `site.timeZone`, or UTC (with a `timesAreUtc` caveat) if absent. */
  timeZone?: string;
  /** Launch elevation for launch-relative calculations. When omitted or null, falls back to `siteContext` elevation when supplied, else `site.modelElevationM` (and `terrainMismatch` is not emitted). */
  launch?: { elevationM: number } | null;
  /** Acceptable launch-wind arcs as meteorological FROM bearings (core's `DirectionArc`). Enables `launchWindow` and `ridgeWindow` findings. */
  launchWindows?: ReadonlyArray<DirectionArc> | null;
  /** Site ground-truth document (`site-context.json`) or single `SiteContextEntry`. Supplies launch elevation when `launch` is omitted and slope-aspect orientation when `launchWindows` is omitted. */
  siteContext?: SiteContext | SiteContextEntry | null;
  /** Per-kind threshold overrides merged over defaults. */
  thresholds?: AnalyzeThresholdOverrides;
  /** Same-site smoke document joined by `validAt` when the profile omits `hours[].smoke`. Ignored if the profile already includes smoke data. */
  smoke?: SmokeDocument | null;
  /** When true and passive profile smoke with AOT is present, derates `w*` and re-derives `usableLiftTopM` before thermal-window classification. No-op for radiatively coupled profiles or without AOT. */
  smokeAdjusted?: boolean;
  /** User-supplied wind limits for `windExceedance`. No defaults are built in; if omitted, no `windExceedance` findings are emitted. */
  windCeilings?: WindCeilings;
  /** Custom extractors run after the built-in extractors. Their outputs are recorded under `extensions` rather than `findings`. Duplicate names throw. */
  extensions?: ReadonlyArray<AnalysisExtension>;
}

/** Wind speed limits for `windExceedance` (no built-in defaults). */
export interface WindCeilings {
  surfaceMps?: number;
  /** Limits keyed by gust type; only the limit matching the document's declared `semantics.gust` is applied. */
  gust?: { hourMaxMps?: number; instantMps?: number };
  bandMps?: number;
}

export interface ForecastAnalysis {
  /** Vocabulary version that produced this envelope. Typed as `number` so readers can check it at runtime and ignore unknown kinds or fields. */
  vocabularyVersion: number;
  model: string;
  /** True for deterministic forecasts; false for ensembles (evaluated at p50). */
  deterministic: boolean;
  /** Site identity and elevations; `launchAltitudeM` is null when no launch was supplied. */
  site: { id: string; launchAltitudeM: number | null; modelElevationM: number };
  run: { referenceTime: string };
  /** IANA timezone used for all local timestamps and day keys in this analysis. */
  timeZone: string;
  timeZoneSource: "document" | "override" | "utcFallback";
  /** Leading cadence in hours (gap between the first two forecast hours) for display. Forecast documents can change cadence mid-horizon. */
  stepHours: number;
  hours: number;
  /** Sorted local calendar dates covered by `hours[].validAt` in `timeZone`. */
  coveredDays: LocalDayKey[];
  /** Resolved thresholds applied to this analysis, echoed for comparison validation. */
  thresholds: AnalyzeThresholds;
  /** Present and true when `options.smokeAdjusted` derated at least one passive-smoke hour before window classification. */
  smokeAdjusted?: true;
  findings: ForecastFinding[];
  /** Outputs from `AnalyzeOptions.extensions`; omitted when no extensions were passed. */
  extensions?: ReadonlyArray<{ extension: string; statements: unknown[] }>;
}
