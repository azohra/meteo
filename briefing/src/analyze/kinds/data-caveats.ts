import { p50 } from "../../derive/ensemble.js";
import type { Context } from "./shared.js";

/** Threshold-free caveat describing missing data, null derived hours, step cadence, or timezone fallback. */
export type DataCaveat =
  | {
      /** Fields never published in this document (absent means unpublished, not zero). `"smoke"` indicates neither profile smoke data nor a joined smoke document matched, so findings do not account for smoke. */
      caveat: "absentQuantities";
      quantities: string[];
    }
  | {
      /** Count of hours where a nullable derived series is null (indicating no lift or boundary layer, not missing data). */
      caveat: "derivedNullHours";
      quantity: "usableLiftTopM" | "boundaryLayerTopM";
      hoursNull: number;
      ofHours: number;
    }
  | {
      /** Present when the forecast cadence exceeds 1 hour; `stepHours` is the widest gap between adjacent forecast hours. */
      caveat: "stepCadence";
      stepHours: number;
    }
  | {
      /** Present when neither `site.timeZone` nor an option override was provided, so local fields are formatted in UTC. */
      caveat: "timesAreUtc";
    };

/**
 * Threshold-free summary of unpublished fields, null derived hours,
 * multi-hour cadence, and UTC timezone fallback for this document.
 */
export interface DataCaveatsFinding {
  kind: "dataCaveats";
  caveats: DataCaveat[];
}

export function findDataCaveats(
  context: Context,
  timeZoneSource: "document" | "override" | "utcFallback",
  /** True if at least one `smokeImpact` finding was emitted; an unmatched smoke document still records `"smoke"` as absent. */
  smokeStated: boolean,
): DataCaveatsFinding {
  const { profile } = context;
  const caveats: DataCaveat[] = [];

  const surfaceFamilies = [
    "windGustMps",
    "capeJkg",
    "cinJkg",
    "pblHeightM",
    "lowCloudPercent",
    "midCloudPercent",
    "highCloudPercent",
  ] as const;
  const absent: string[] = [];
  for (const family of surfaceFamilies) {
    if (profile.hours.every((hour) => hour.surface[family] === undefined)) absent.push(family);
  }
  if (profile.hours.every((hour) => hour.levels.length === 0)) {
    absent.push("levels");
  } else {
    if (
      profile.hours.every((hour) =>
        hour.levels.every((level) => level.verticalVelocityPaS === undefined),
      )
    ) {
      absent.push("levels[].verticalVelocityPaS");
    }
    if (
      profile.hours.every((hour) =>
        hour.levels.every((level) => level.cloudFractionPercent === undefined),
      )
    ) {
      absent.push("levels[].cloudFractionPercent");
    }
  }
  if (!smokeStated && profile.hours.every((hour) => hour.smoke === undefined)) {
    absent.push("smoke");
  }
  if (absent.length > 0) caveats.push({ caveat: "absentQuantities", quantities: absent });

  for (const quantity of ["usableLiftTopM", "boundaryLayerTopM"] as const) {
    const hoursNull = profile.hours.filter((hour) => p50(hour.derived[quantity]) === null).length;
    if (hoursNull > 0) {
      caveats.push({
        caveat: "derivedNullHours",
        quantity,
        hoursNull,
        ofHours: profile.hours.length,
      });
    }
  }

  if (context.steps.maxStepHours > 1) {
    caveats.push({ caveat: "stepCadence", stepHours: context.steps.maxStepHours });
  }
  if (timeZoneSource === "utcFallback") caveats.push({ caveat: "timesAreUtc" });

  return { kind: "dataCaveats", caveats };
}
