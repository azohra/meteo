import type { SiteForecast } from "../contract.js";
import type { CitedInstant, HourSteps, LocalDayKey } from "./kinds/shared.js";
import type { ForecastFinding } from "./vocabulary.js";

export { round1, round2 } from "./kinds/shared.js";
export type { HourSteps } from "./kinds/shared.js";

/** Version of the AnalysisFrame contract, versioned independently of ANALYZE_VOCABULARY_VERSION. */
export const ANALYSIS_FRAME_VERSION = 1;

/**
 * Resolved per-analysis context and citation, day, and lead-time helpers
 * passed to each `AnalysisExtension`. Raw hourly data remains available on
 * `profile`.
 */
export interface AnalysisFrame {
  readonly profile: SiteForecast;
  readonly timeZone: string;
  readonly timeZoneSource: "document" | "override" | "utcFallback";
  readonly deterministic: boolean;
  /** Leading cadence in hours (for display only). Because forecast documents can change cadence mid-horizon, use `steps` for spacing calculations. */
  readonly stepHours: number;
  /** Per-hour spacing intervals using the covered-span convention (see `HourSteps`). */
  readonly steps: HourSteps;
  readonly referenceTime: string;
  /** Supplied launch elevation in metres MSL (`AnalyzeOptions.launch`), or null if omitted. */
  readonly launchElevationM: number | null;
  /** Launch elevation in metres MSL, falling back to `profile.site.modelElevationM`. */
  readonly launchReferenceM: number;
  /** Citation, day bucketing, and lead-time helpers bound to this analysis's timezone and run. */
  cite(validAt: string): CitedInstant;
  dayOf(validAt: string): LocalDayKey;
  leadHours(validAt: string): number;
}

/**
 * Custom extractor run after the built-in extractors. Its output is stored
 * under `extensions` rather than `findings`; any thrown error aborts the
 * analysis.
 */
export interface AnalysisExtension {
  /** Namespaced identifier echoed on the output entry (e.g., "acrophobia/ridgeDay"). Must be unique within one call. */
  name: string;
  extract(frame: AnalysisFrame, findings: ReadonlyArray<ForecastFinding>): unknown[];
}
