import {
  isDeterministicProfile,
  isEnsembleValue,
  type ForecastHour,
  type Scalar,
  type SiteForecast,
} from "../contract.js";
import { localDateKey } from "../derive/day-window.js";
import { p50 } from "../derive/ensemble.js";
import {
  cosSolarZenith,
  isSmokeAwareProfile,
  smokeAdjustedThermalVelocityMps,
  smokeTransmittance,
} from "../derive/smoke.js";
import { usableLiftTopM } from "../derive/usable-lift.js";
import type { AnalysisFrame } from "./frame.js";
import { findBandShear } from "./kinds/band-shear.js";
import { findCapTiming } from "./kinds/cap-timing.js";
import { findConvectiveDays } from "./kinds/convective-day.js";
import { findDataCaveats } from "./kinds/data-caveats.js";
import { findEnsembleMembership } from "./kinds/ensemble-membership.js";
import { findLaunchWindows } from "./kinds/launch-window.js";
import { findThermalWindows } from "./kinds/thermal-window.js";
import { findLiftCeilings } from "./kinds/lift-ceiling.js";
import { findPercentileCrossings } from "./kinds/percentile-crossing.js";
import { findQuietDays } from "./kinds/quiet-day.js";
import { findRidgeWindows } from "./kinds/ridge-window.js";
import {
  citedInstantFactory,
  hourStepsOf,
  leadHoursTo,
  resolveSiteContextEntry,
  stepHoursOf,
  type Context,
  type LocalDayKey,
} from "./kinds/shared.js";
import { findSmokeImpact } from "./kinds/smoke-impact.js";
import { findTerrainMismatch } from "./kinds/terrain-mismatch.js";
import { findWindDirection } from "./kinds/wind-direction.js";
import { findWindExceedance } from "./kinds/wind-exceedance.js";
import { findWindSummaries } from "./kinds/wind-summary.js";
import {
  ANALYZE_VOCABULARY_VERSION,
  DEFAULT_ANALYZE_THRESHOLDS,
  type AnalyzeOptions,
  type AnalyzeThresholdOverrides,
  type AnalyzeThresholds,
  type FindingKind,
  type ForecastAnalysis,
  type ForecastFinding,
} from "./vocabulary.js";

function scaleScalar(value: Scalar, factor: number): Scalar {
  if (!isEnsembleValue(value)) return value > 0 ? value * factor : 0;
  if (value.members === 0 || value.p50 === null) return value;
  return {
    ...value,
    p10: value.p10 > 0 ? value.p10 * factor : 0,
    p25: value.p25 > 0 ? value.p25 * factor : 0,
    p50: value.p50 > 0 ? value.p50 * factor : 0,
    p75: value.p75 > 0 ? value.p75 * factor : 0,
    p90: value.p90 > 0 ? value.p90 * factor : 0,
  };
}

function applySmokeAdjustment(profile: SiteForecast): {
  profile: SiteForecast;
  adjusted: boolean;
} {
  if (isSmokeAwareProfile(profile)) return { profile, adjusted: false };
  let adjusted = false;
  const hours: ForecastHour[] = profile.hours.map((hour) => {
    if (!hour.smoke) return hour;
    const aot = p50(hour.smoke.aot);
    if (aot === null || aot <= 0) return hour;
    const transmittance = smokeTransmittance(
      aot,
      cosSolarZenith(hour.validAt, profile.site.latitude, profile.site.longitude),
    );
    if (transmittance >= 1) return hour;
    const wStar = p50(hour.derived.thermalVelocityMps);
    if (wStar === null || wStar <= 0) return hour;

    adjusted = true;
    const factor = Math.cbrt(transmittance);
    const adjustedW = smokeAdjustedThermalVelocityMps(wStar, transmittance);
    const boundaryLayerTopM = p50(hour.derived.boundaryLayerTopM);
    const cloudBaseM = p50(hour.derived.cloudBaseM);
    const levels = hour.levels
      .map((level) => p50(level.heightM))
      .filter((heightM): heightM is number => heightM !== null)
      .map((heightM) => ({ heightM }));

    const adjustedLiftTop =
      cloudBaseM === null
        ? null
        : usableLiftTopM({
            modelElevationM: profile.site.modelElevationM,
            boundaryLayerTopM,
            thermalVelocityMps: adjustedW,
            cloudBaseM,
            levels,
          });

    return {
      ...hour,
      derived: {
        ...hour.derived,
        thermalVelocityMps: scaleScalar(hour.derived.thermalVelocityMps, factor),
        usableLiftTopM: adjustedLiftTop,
      },
    };
  });
  return adjusted
    ? { profile: { ...profile, hours }, adjusted: true }
    : { profile, adjusted: false };
}

/**
 * Extracts the versioned vocabulary's findings from one profile document;
 * ensemble positions are read at p50.
 */
export function analyzeForecast(
  profile: SiteForecast,
  options: AnalyzeOptions = {},
): ForecastAnalysis {
  const thresholds = mergeThresholds(options.thresholds);
  const timeZoneSource: ForecastAnalysis["timeZoneSource"] = options.timeZone
    ? "override"
    : profile.site.timeZone
      ? "document"
      : "utcFallback";
  const timeZone = options.timeZone ?? profile.site.timeZone ?? "UTC";
  const siteContextEntry = resolveSiteContextEntry(options.siteContext, profile.site.id);
  const launchElevationM =
    options.launch !== undefined
      ? (options.launch?.elevationM ?? null)
      : (siteContextEntry?.elevation.elevationM ?? null);

  const smokeResult = options.smokeAdjusted
    ? applySmokeAdjustment(profile)
    : { profile, adjusted: false };
  const effectiveProfile = smokeResult.profile;
  const deterministic = isDeterministicProfile(profile);

  const context: Context = {
    profile: effectiveProfile,
    timeZone,
    deterministic,
    stepHours: stepHoursOf(effectiveProfile),
    steps: hourStepsOf(effectiveProfile),
    hourByValidAt: new Map(effectiveProfile.hours.map((hour) => [hour.validAt, hour])),
    launchElevationM,
    launchReferenceM: launchElevationM ?? effectiveProfile.site.modelElevationM,
    ...(options.launchWindows !== undefined ? { launchWindows: options.launchWindows } : {}),
    ...(siteContextEntry ? { siteContextEntry } : {}),
    cite: citedInstantFactory(timeZone),
    thresholds,
    ...(options.windCeilings ? { windCeilings: options.windCeilings } : {}),
  };

  const windows = findThermalWindows(context);
  const smokeImpacts = findSmokeImpact(context, windows, options.smoke ?? null);
  const findings: ForecastFinding[] = [
    ...findTerrainMismatch(context),
    ...windows,
    ...findLaunchWindows(context, windows),
    ...findRidgeWindows(context, windows),
    ...findPercentileCrossings(context),
    ...findQuietDays(context, windows),
    ...findLiftCeilings(context, windows),
    ...findCapTiming(context, windows),
    ...findConvectiveDays(context, windows),
    ...smokeImpacts,
    ...findWindSummaries(context, windows),
    ...findWindExceedance(context, windows),
    ...findWindDirection(context, windows),
    ...findBandShear(context, windows),
    ...findEnsembleMembership(context),
    findDataCaveats(context, timeZoneSource, smokeImpacts.length > 0),
  ];

  let extensions: Array<{ extension: string; statements: unknown[] }> | undefined;
  if (options.extensions && options.extensions.length > 0) {
    const names = new Set<string>();
    for (const extension of options.extensions) {
      if (names.has(extension.name)) {
        throw new Error(
          `analyzeForecast: duplicate extension name (${extension.name}); each extension must have a unique name.`,
        );
      }
      names.add(extension.name);
    }
    const frame: AnalysisFrame = {
      profile: effectiveProfile,
      timeZone,
      timeZoneSource,
      deterministic: context.deterministic,
      stepHours: context.stepHours,
      steps: context.steps,
      referenceTime: effectiveProfile.run.referenceTime,
      launchElevationM,
      launchReferenceM: context.launchReferenceM,
      cite: context.cite,
      dayOf: (validAt) => localDateKey(validAt, timeZone),
      leadHours: (validAt) => leadHoursTo(effectiveProfile.run.referenceTime, validAt),
    };
    extensions = options.extensions.map((extension) => ({
      extension: extension.name,
      statements: extension.extract(frame, findings),
    }));
  }

  return {
    vocabularyVersion: ANALYZE_VOCABULARY_VERSION,
    model: effectiveProfile.model,
    deterministic: context.deterministic,
    site: {
      id: effectiveProfile.site.id,
      launchAltitudeM: launchElevationM,
      modelElevationM: effectiveProfile.site.modelElevationM,
    },
    run: { referenceTime: effectiveProfile.run.referenceTime },
    timeZone,
    timeZoneSource,
    stepHours: context.stepHours,
    hours: effectiveProfile.hours.length,
    coveredDays: [
      ...new Set(effectiveProfile.hours.map((hour) => localDateKey(hour.validAt, timeZone))),
    ].sort(),
    thresholds,
    ...(smokeResult.adjusted ? { smokeAdjusted: true as const } : {}),
    findings,
    ...(extensions ? { extensions } : {}),
  };
}

/** Returns all findings in `analysis` scoped to local calendar day `dateKey`. */
export function findingsForDay(
  analysis: Pick<ForecastAnalysis, "findings">,
  dateKey: LocalDayKey,
): ForecastFinding[] {
  return analysis.findings.filter((finding) => "day" in finding && finding.day === dateKey);
}

/** Returns all findings in `analysis` of a given `kind`, narrowed to that finding type. */
export function findingsByKind<K extends FindingKind>(
  analysis: Pick<ForecastAnalysis, "findings">,
  kind: K,
): Array<Extract<ForecastFinding, { kind: K }>> {
  return analysis.findings.filter(
    (finding): finding is Extract<ForecastFinding, { kind: K }> => finding.kind === kind,
  );
}

/** Returns all findings in `analysis` of a given `kind` scoped to local calendar day `dateKey`. */
export function findingsByKindForDay<K extends FindingKind>(
  analysis: Pick<ForecastAnalysis, "findings">,
  kind: K,
  dateKey: LocalDayKey,
): Array<Extract<ForecastFinding, { kind: K }>> {
  return analysis.findings.filter(
    (finding): finding is Extract<ForecastFinding, { kind: K }> =>
      finding.kind === kind && "day" in finding && finding.day === dateKey,
  );
}

/** The exact per-kind merge `analyzeForecast` applies to its `thresholds` option. */
export function resolveAnalyzeThresholds(overrides?: AnalyzeThresholdOverrides): AnalyzeThresholds {
  return mergeThresholds(overrides);
}

function mergeThresholds(overrides?: AnalyzeThresholdOverrides): AnalyzeThresholds {
  if (!overrides) return DEFAULT_ANALYZE_THRESHOLDS;
  // Keyed off the defaults so a new finding kind adds exactly one entry
  // there — this merge and the overrides type follow along.
  const merged = {} as Record<keyof AnalyzeThresholds, unknown>;
  for (const kind of Object.keys(DEFAULT_ANALYZE_THRESHOLDS) as Array<keyof AnalyzeThresholds>) {
    merged[kind] = { ...DEFAULT_ANALYZE_THRESHOLDS[kind], ...overrides[kind] };
  }
  return merged as AnalyzeThresholds;
}
