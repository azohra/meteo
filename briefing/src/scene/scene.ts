import { inDirectionArcs } from "@azohra/meteo.core";
import type { ObservationDocument, SiteForecast } from "../contract.js";
import {
  extractObservedStationSeries,
  nearestNormalizedPoint,
  type NormalizedStationSeries,
} from "../observations.js";
import {
  convertSpeed,
  convertTemperature,
  formatAltitude,
  resolveDisplayUnits,
  speedUnitLabel,
  temperatureUnitLabel,
  type ResolvedDisplayUnits,
} from "../units.js";
import {
  cosSolarZenith,
  dewPointDepressionC,
  isSmokeAwareProfile,
  lapseRateCPer1000Ft,
  msToKmh,
  nearestObservation,
  observedTransmittance,
  p50,
  relativeHumidityPercent,
  smokeAdjustedThermalVelocityMps,
  smokeHoursByValidAt,
  smokeTransmittance,
  surfaceLapseCPer1000Ft,
  thermalIndexProfile,
  usableLiftTopM,
  vectorShearMps,
  windToComponents,
  STABILITY_CLASSES,
} from "../derive/index.js";
import { localDateKey, localHourOfDay } from "../derive/day-window.js";
import {
  altitudeAxisTicks,
  altitudeDomainTopM,
  pressureAltitudeTicks,
  yForAltitude,
} from "./altitude-axis.js";
import { smooth121 } from "./smoothing.js";
import { BARB_GLYPH_HEIGHT, BARB_GLYPH_RADIUS, windBarbParts, windBarbPaths } from "./barbs.js";
import { resolveSelection } from "./hit-test.js";
import {
  buildSampledFieldContour,
  FIELD_ROW_HEIGHT,
  projectFieldContour,
  type FieldBanding,
  type FieldNode,
  type SampledFieldContour,
} from "./field.js";
import { bandPath, pointPath } from "./path.js";
import {
  capeCappedHour,
  cloudCappedHour,
  resolveHour,
  resolveHourIndices,
  type Band,
  type ResolvedHour,
} from "./resolve.js";
import {
  METRIC_TOP,
  STRIP_DIVIDER_LABEL,
  buildStripSpecs,
  layoutStrips,
  stripStackGeometry,
  type StripGeometry,
  type StripSpec,
} from "./strips.js";
import {
  DEFAULT_CAPE_CLASSES,
  DEFAULT_OVERLAYS,
  type BarbPlacement,
  type FieldLayer,
  type GustMark,
  type HourSampling,
  type HourTick,
  type LaunchWindowArc,
  type MeteogramDataOptions,
  type MeteogramLayoutOptions,
  type MeteogramOptions,
  type MeteogramScene,
  type OverlayName,
  type SceneLabel,
  type SceneMarker,
  type SeriesElement,
  type StationObservationMark,
  type StationOverlay,
  type SurfaceTemperatureMark,
  type SuppressedLayer,
  type WindWindowMark,
} from "./types.js";

const PROFILE_GAP = 8;
const MARGIN_LEFT = 60;
const MARGIN_RIGHT = 60;
const COMPACT_WIDTH_THRESHOLD = 520;
const COMPACT_MARGIN_LEFT = 52;
const COMPACT_MARGIN_RIGHT = 44;
const STATION_EDGE_INSET_PX = 12;
const DEFAULT_COLUMN_WIDTH = 44;
const DEFAULT_PLOT_HEIGHT = 290;
const HOUR_LABEL_DY = 18;
const BOTTOM_PADDING = 12;
const SURFACE_TEMP_ROW_PX = 14;
const WIND_WINDOW_ROW_PX = 10;
const STATION_LANE_DIVIDER_GAP = 18;
const STATION_LANE_BOX_OFFSET = 4;
const STATION_LANE_HEIGHT = 52;
const STATION_LANE_BARB_DY = 15;
const STATION_LANE_WIND_DY = 36;
const STATION_LANE_TEMP_DY = 47;
const STATION_LANE_TOTAL_HEIGHT =
  STATION_LANE_DIVIDER_GAP + STATION_LANE_BOX_OFFSET + STATION_LANE_HEIGHT;
/** Minimum declared omega levels inside the altitude window required to contour vertical velocity. */
const OMEGA_MIN_DECLARED_LEVELS = 3;
const BARB_SCALE_MIN = 0.85;
const BARB_SCALE_MIN_COLUMN = DEFAULT_COLUMN_WIDTH;
const BARB_SCALE_MAX_COLUMN = 66;
const BARB_MIN_GAP_PX = 24;
const MAX_CACHED_PROFILES_PER_FORECAST = 6;
const MAX_CACHED_LAYOUT_FRAMES = 8;

function shortInstant(instant: string): string {
  const date = instant.slice(0, 10);
  const hh = instant.slice(11, 13);
  const mm = instant.slice(14, 16);
  return mm === "00" ? `${date} ${hh}Z` : `${date} ${hh}:${mm}Z`;
}

/** TRIAL default for `measurementGapMinutes`: two 10-minute scan cadences plus slack, so consecutive granules connect and a failed-retrieval stretch breaks the line. */
export const DEFAULT_MEASUREMENT_GAP_MINUTES = 45;

/**
 * Fractional column offset of an instant against the rendered hour grid —
 * piecewise-linear between the columns' instants, so a mid-column sample
 * lands where its time says even when the step widens (3-hourly tails).
 * Null outside the plot (beyond half a step past either edge column).
 */
function columnOffsetAt(hourTimesMs: readonly number[], tMs: number): number | null {
  if (hourTimesMs.length === 0) return null;
  const first = hourTimesMs[0];
  const last = hourTimesMs[hourTimesMs.length - 1];
  const firstStep = hourTimesMs.length > 1 ? hourTimesMs[1] - first : 3_600_000;
  const lastStep = hourTimesMs.length > 1 ? last - hourTimesMs[hourTimesMs.length - 2] : 3_600_000;
  if (tMs < first - firstStep / 2 || tMs > last + lastStep / 2) return null;
  if (tMs <= first) return (tMs - first) / firstStep;
  if (tMs >= last) return hourTimesMs.length - 1 + (tMs - last) / lastStep;
  let index = 0;
  while (hourTimesMs[index + 1] < tMs) index += 1;
  return index + (tMs - hourTimesMs[index]) / (hourTimesMs[index + 1] - hourTimesMs[index]);
}

function measurementSamples(
  document: ObservationDocument | null | undefined,
  valueKey: string,
  hourTimesMs: readonly number[],
  gapMinutes: number,
  lineMaxQuality: number,
):
  | {
      line: Array<{ columnOffset: number; value: number } | null>;
      degraded: Array<{ columnOffset: number; value: number }>;
    }
  | undefined {
  if (!document) return undefined;
  const line: Array<{ columnOffset: number; value: number } | null> = [];
  const degraded: Array<{ columnOffset: number; value: number }> = [];
  let previousMs: number | null = null;
  for (const observation of document.observations) {
    const value = (observation as Record<string, unknown>)[valueKey];
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    const tMs = Date.parse(observation.observedAt);
    const columnOffset = columnOffsetAt(hourTimesMs, tMs);
    if (columnOffset === null) continue;
    if (observationQuality(observation) > lineMaxQuality) {
      degraded.push({ columnOffset, value });
      continue;
    }
    if (previousMs !== null && tMs - previousMs > gapMinutes * 60_000) line.push(null);
    line.push({ columnOffset, value });
    previousMs = tMs;
  }
  return line.some((entry) => entry !== null) || degraded.length > 0
    ? { line, degraded }
    : undefined;
}

function observationQuality(observation: { quality?: number }): number {
  return observation.quality ?? 0;
}

function pitchBarbScale(columnWidth: number): number {
  const span = BARB_SCALE_MAX_COLUMN - BARB_SCALE_MIN_COLUMN;
  const fraction = Math.min(1, Math.max(0, (columnWidth - BARB_SCALE_MIN_COLUMN) / span));
  return BARB_SCALE_MIN + (1 - BARB_SCALE_MIN) * fraction;
}

const WING_MARKER_PATH =
  "M-9-1.6Q0-9.6 9-1.6Q8.1-.7 7.2-1.1Q0-6.2-7.2-1.1Q-8.1-.7-9-1.6Z" +
  "M-6-2.2L-.4 3.6.2 3.1-5.3-2.6Z" +
  "M6-2.2L.4 3.6-.2 3.1 5.3-2.6Z" +
  "M0 2.8a1.5 1.5 0 1 0 .01 0Z";
const CLOUD_MARKER_PATH =
  "M-7 2.5h14a3.2 3.2 0 0 0-.6-6.3A5 5 0 0 0-3-5a4 4 0 0 0-4 4 3 3 0 0 0 0 3.5Z";
const MARKER_COINCIDENCE_PX = 1;
const WING_TUCK_PX = 5;

function lapseNodes(hour: ResolvedHour, floorM: number): FieldNode[] {
  const first = hour.levels[0];
  if (!first || first.heightM <= floorM) return [];
  const surfaceLapse = surfaceLapseCPer1000Ft(hour.surface.temperatureC, floorM, first);
  if (surfaceLapse === null) return [];
  let lastLapse = surfaceLapse;
  const nodes: FieldNode[] = [{ altitudeM: floorM, value: surfaceLapse }];
  for (let index = 0; index < hour.levels.length; index += 1) {
    const level = hour.levels[index];
    const next = hour.levels[index + 1];
    const layerLapse = next ? lapseRateCPer1000Ft(level, next) : null;
    if (layerLapse !== null) lastLapse = layerLapse;
    nodes.push({ altitudeM: level.heightM, value: lastLapse });
  }
  return nodes;
}

function depressionNodes(hour: ResolvedHour, floorM: number): FieldNode[] {
  if (hour.levels.length === 0) return [];
  return [
    {
      altitudeM: floorM,
      value: dewPointDepressionC(hour.surface.temperatureC, hour.surface.dewPointC),
    },
    ...hour.levels.map((level) => ({
      altitudeM: level.heightM,
      value: dewPointDepressionC(level.temperatureC, level.dewPointC),
    })),
  ];
}

function thermalIndexNodes(hour: ResolvedHour, floorM: number): FieldNode[] {
  if (hour.levels.length === 0) return [];
  const profile = thermalIndexProfile(
    hour.surface.temperatureC,
    floorM,
    hour.levels,
    hour.surface.dewPointC,
    hour.surface.seaLevelPressureHpa,
  );
  return [
    { altitudeM: floorM, value: 0 },
    ...profile.map((entry) => ({
      altitudeM: entry.heightM,
      value: entry.thermalIndexC,
    })),
  ];
}

function relativeHumidityNodes(hour: ResolvedHour, floorM: number): FieldNode[] {
  if (hour.levels.length === 0) return [];
  return [
    {
      altitudeM: floorM,
      value: relativeHumidityPercent(hour.surface.temperatureC, hour.surface.dewPointC),
    },
    ...hour.levels.map((level) => ({
      altitudeM: level.heightM,
      value: relativeHumidityPercent(level.temperatureC, level.dewPointC),
    })),
  ];
}

function shearRateNodes(hour: ResolvedHour, floorM: number): FieldNode[] {
  const column = [
    {
      heightM: floorM,
      windSpeedMps: hour.surface.windSpeedMps,
      windDirectionDeg: hour.surface.windDirectionDeg,
    },
    ...hour.levels,
  ];
  const nodes: FieldNode[] = [];
  for (let index = 0; index < column.length - 1; index += 1) {
    const lower = column[index];
    const upper = column[index + 1];
    const thicknessM = upper.heightM - lower.heightM;
    if (thicknessM <= 0) continue;
    nodes.push({
      altitudeM: lower.heightM + thicknessM / 2,
      value: (vectorShearMps(lower, upper) / thicknessM) * 1000,
    });
  }
  return nodes;
}

function omegaNodes(hour: ResolvedHour): FieldNode[] {
  return hour.levels
    .filter((level) => level.verticalVelocityPaS !== null)
    .map((level) => ({ altitudeM: level.heightM, value: level.verticalVelocityPaS as number }));
}

function verticalCrossings(
  points: ReadonlyArray<{ heightM: number; value: number }>,
  target: number,
): number[] {
  const sorted = [...points].sort((left, right) => left.heightM - right.heightM);
  const crossings: number[] = [];
  for (let index = 0; index < sorted.length - 1; index += 1) {
    const lower = sorted[index];
    const upper = sorted[index + 1];
    const span = upper.value - lower.value;
    if (span === 0) {
      if (lower.value === target && crossings[crossings.length - 1] !== lower.heightM) {
        crossings.push(lower.heightM);
      }
      continue;
    }
    if ((target - lower.value) * (target - upper.value) > 0) continue;
    const altitudeM =
      lower.heightM + ((target - lower.value) / span) * (upper.heightM - lower.heightM);
    if (crossings.length > 0 && Math.abs(crossings[crossings.length - 1] - altitudeM) < 1e-6) {
      continue;
    }
    crossings.push(altitudeM);
  }
  return crossings;
}

function traceCrossingBranches(
  crossingsByHour: ReadonlyArray<readonly number[]>,
): Array<Array<number | null>> {
  const hourCount = crossingsByHour.length;
  const branches: Array<Array<number | null>> = [];
  let active: Array<{ branchIndex: number; altitudeM: number }> = [];

  for (let hourIndex = 0; hourIndex < hourCount; hourIndex += 1) {
    const current = crossingsByHour[hourIndex];
    const nextActive: Array<{ branchIndex: number; altitudeM: number }> = [];
    const usedBranches = new Set<number>();
    const usedCrossings = new Set<number>();

    const pairs: Array<{ branchIdx: number; crossingIdx: number; dist: number }> = [];
    for (const entry of active) {
      for (let c = 0; c < current.length; c += 1) {
        pairs.push({
          branchIdx: entry.branchIndex,
          crossingIdx: c,
          dist: Math.abs(entry.altitudeM - current[c]),
        });
      }
    }
    pairs.sort((a, b) => a.dist - b.dist);
    for (const pair of pairs) {
      if (usedBranches.has(pair.branchIdx) || usedCrossings.has(pair.crossingIdx)) continue;
      usedBranches.add(pair.branchIdx);
      usedCrossings.add(pair.crossingIdx);
      branches[pair.branchIdx][hourIndex] = current[pair.crossingIdx];
      nextActive.push({ branchIndex: pair.branchIdx, altitudeM: current[pair.crossingIdx] });
    }

    for (let c = 0; c < current.length; c += 1) {
      if (usedCrossings.has(c)) continue;
      const branch = Array.from<number | null>({ length: hourCount }).fill(null);
      branch[hourIndex] = current[c];
      const branchIndex = branches.length;
      branches.push(branch);
      nextActive.push({ branchIndex, altitudeM: current[c] });
    }
    active = nextActive;
  }

  return branches;
}

function isolineTargets(
  hours: ReadonlyArray<ResolvedHour>,
  extract: (hour: ResolvedHour) => number[],
  temperatureUnit: ResolvedDisplayUnits["temperature"],
  includeFreezing: boolean,
): Array<{ targetC: number; displayValue: number; freezing: boolean }> {
  let minC = Number.POSITIVE_INFINITY;
  let maxC = Number.NEGATIVE_INFINITY;
  for (const hour of hours) {
    for (const value of extract(hour)) {
      if (Number.isFinite(value)) {
        if (value < minC) minC = value;
        if (value > maxC) maxC = value;
      }
    }
  }
  if (!Number.isFinite(minC) || !Number.isFinite(maxC)) return [];
  if (temperatureUnit === "C") {
    const stepC = 10;
    const start = Math.ceil(minC / stepC) * stepC;
    const end = Math.floor(maxC / stepC) * stepC;
    const targets: Array<{ targetC: number; displayValue: number; freezing: boolean }> = [];
    for (let t = start; t <= end; t += stepC) {
      const val = t === 0 ? 0 : t;
      targets.push({ targetC: val, displayValue: val, freezing: includeFreezing && val === 0 });
    }
    return targets;
  }
  const minF = convertTemperature(minC, "F");
  const maxF = convertTemperature(maxC, "F");
  const stepF = 20;
  const startF = Math.ceil(minF / stepF) * stepF;
  const endF = Math.floor(maxF / stepF) * stepF;
  const displaySet = new Set<number>();
  for (let t = startF; t <= endF; t += stepF) displaySet.add(t);
  if (includeFreezing && minF <= 32 && maxF >= 32) displaySet.add(32);
  return [...displaySet]
    .sort((a, b) => a - b)
    .map((tF) => ({
      targetC: ((tF - 32) * 5) / 9,
      displayValue: tF,
      freezing: includeFreezing && tF === 32,
    }));
}

interface PreparedIsolineSeries {
  key: SeriesElement["key"];
  className: string;
  labelClassName: string;
  labelText: string;
  strokeWidth: number;
  dash: string | null;
  branches: ReadonlyArray<ReadonlyArray<number | null>>;
  crossingsByHour: ReadonlyArray<ReadonlyArray<number>>;
  labelIndex: number;
  labelAltitude: number | null;
}

interface PreparedFieldSpec {
  key: FieldLayer["key"];
  nodesByHour: FieldNode[][];
  banding: FieldBanding;
}

/**
 * Pure, reusable, layout-independent Meteogram data model produced by
 * `prepareMeteogramData(profile, dataOptions)` and consumed by
 * `layoutMeteogramScene(data, layoutOptions)`.
 *
 * Holds every resolved hour, atmospheric derivation, strip spec, smoothed
 * series, isoline crossing branch, observation/station join, and an internal
 * contour cache so resizes, hover, pin, and selection changes skip heavy
 * atmospheric and marching-squares recomputation.
 */
export interface MeteogramDataModel {
  readonly profile: SiteForecast;
  readonly timeZone: string;
  readonly hours: ReadonlyArray<ResolvedHour>;
  readonly hourTimesMs: ReadonlyArray<number>;
  readonly hourValidAts: ReadonlyArray<string>;
  readonly overlays: Readonly<Record<OverlayName, boolean>>;
  readonly units: ResolvedDisplayUnits;
  readonly floorM: number;
  readonly topM: number;
  readonly launchElevationM: number | null;
  readonly launchName: string | null;
  readonly launchWindows: ReadonlyArray<LaunchWindowArc>;
  readonly stripSpecs: ReadonlyArray<StripSpec>;
  readonly stackGeometry: { tops: number[]; dividerY: number | null; height: number };
  readonly smokeSource: { model: string; referenceTime: string } | null;
  readonly smokeAdjustment: { smokeModel: string; smokeRun: string } | null;
  readonly observationSource: { model: string; lastObservedAt: string } | null;
  readonly aotObservationSource: { model: string; lastObservedAt: string } | null;
  readonly stationSeries: NormalizedStationSeries | null;
  readonly stationInWindow: ReadonlyArray<{
    point: NormalizedStationSeries["points"][number];
    offset: number;
  }>;
  /** True when supplied `stationObservations` overlap the rendered hour window (independent of the `stationObservations` overlay toggle). */
  readonly hasStationObservationsInWindow: boolean;
  readonly cloudBaseValues: ReadonlyArray<number | null>;
  readonly cloudBaseBands: ReadonlyArray<Band>;
  readonly usableValues: ReadonlyArray<number | null>;
  readonly usableBands: ReadonlyArray<Band>;
  readonly selectedHourIndex: number;
  readonly suppressed: ReadonlyArray<SuppressedLayer>;
  readonly sampling: ReadonlyArray<HourSampling>;
  readonly isolines: ReadonlyArray<PreparedIsolineSeries>;
  /** @internal Layout-independent field specs & viewport caches. */
  readonly _fieldSpecs: ReadonlyArray<PreparedFieldSpec>;
  /** @internal Normalized marching-squares contours cached by vertical row count. */
  readonly _contoursByRows: Map<
    number,
    ReadonlyArray<{ key: FieldLayer["key"]; banding: FieldBanding; contour: SampledFieldContour }>
  >;
  /** @internal Projected FieldLayer[] cached by plot frame geometry. */
  readonly _fieldsByFrame: Map<string, ReadonlyArray<FieldLayer>>;
}

function buildPreparedIsolines(
  hours: ReadonlyArray<ResolvedHour>,
  key: SeriesElement["key"],
  classNameOf: (target: { displayValue: number; freezing: boolean }) => string,
  labelClassOf: (target: { displayValue: number; freezing: boolean }) => string,
  labelTextOf: (target: { displayValue: number; freezing: boolean }) => string,
  pointsOf: (hour: ResolvedHour) => Array<{ heightM: number; value: number }>,
  targets: ReadonlyArray<{ targetC: number; displayValue: number; freezing: boolean }>,
  strokeOf: (target: { displayValue: number; freezing: boolean }) => {
    width: number;
    dash: string | null;
  },
): PreparedIsolineSeries[] {
  const out: PreparedIsolineSeries[] = [];
  for (const target of targets) {
    const crossingsByHour = hours.map((hour) => verticalCrossings(pointsOf(hour), target.targetC));
    const branches = traceCrossingBranches(crossingsByHour);
    if (branches.every((branch) => branch.every((altitude) => altitude == null))) continue;
    let labelIndex = -1;
    let labelAltitude: number | null = null;
    for (let index = crossingsByHour.length - 1; index >= 0; index -= 1) {
      const list = crossingsByHour[index];
      if (list.length > 0) {
        labelIndex = index;
        labelAltitude = list[list.length - 1];
        break;
      }
    }
    const stroke = strokeOf(target);
    out.push({
      key,
      className: classNameOf(target),
      labelClassName: labelClassOf(target),
      labelText: labelTextOf(target),
      strokeWidth: stroke.width,
      dash: stroke.dash,
      branches,
      crossingsByHour,
      labelIndex,
      labelAltitude,
    });
  }
  return out;
}

/**
 * Computes all viewport-independent Meteogram data: resolved hours, smoke and
 * observation joins, parcel/thermal-index/shear/RH/stability grids, isoline
 * branches, strip specs, and hit-test sampling stacks.
 *
 * Reuse the returned `MeteogramDataModel` across `layoutMeteogramScene()` calls
 * whenever only viewport width/height, barb stride, labels, or pointer selection
 * changes.
 */
export function prepareMeteogramData(
  profile: SiteForecast,
  options: MeteogramDataOptions,
): MeteogramDataModel {
  const allHours = profile.hours.map(resolveHour);
  const hourIndices = resolveHourIndices(profile, options);
  let hours = (hourIndices ? hourIndices.map((index) => allHours[index]) : allHours).filter(
    (hour): hour is ResolvedHour => hour != null,
  );
  const overlays: Record<OverlayName, boolean> = { ...DEFAULT_OVERLAYS, ...options.overlays };
  const units = resolveDisplayUnits(options.units);

  const profileHasSmoke = hours.some((hour) => hour.smoke !== null);
  const joinedSmoke = !profileHasSmoke && options.smoke ? smokeHoursByValidAt(options.smoke) : null;
  const smokeSeries = hours.map((hour) => {
    if (profileHasSmoke) {
      return hour.smoke ? { surfaceUgm3: hour.smoke.surfaceUgm3, aot: hour.smoke.aot } : null;
    }
    const documentHour = joinedSmoke?.get(hour.validAt);
    if (!documentHour) return null;
    const surfaceUgm3 = p50(documentHour.smokePlumeSurfaceUgm3);
    if (surfaceUgm3 === null) return null;
    return { surfaceUgm3, aot: null };
  });
  const smokeSource = profileHasSmoke
    ? { model: profile.model, referenceTime: profile.run.referenceTime }
    : options.smoke && smokeSeries.some((entry) => entry !== null)
      ? { model: options.smoke.model, referenceTime: options.smoke.run.referenceTime }
      : null;

  let smokeAdjustment: MeteogramScene["smokeAdjustment"] = null;
  if (options.smokeAdjusted && smokeSource && !isSmokeAwareProfile(profile)) {
    let adjustedAnHour = false;
    hours = hours.map((hour, index) => {
      const entry = smokeSeries[index];
      if (!entry || entry.aot === null || entry.aot <= 0) return hour;
      const transmittance = smokeTransmittance(
        entry.aot,
        cosSolarZenith(hour.validAt, profile.site.latitude, profile.site.longitude),
      );
      if (transmittance >= 1) return hour;
      const wBand = hour.bands.thermalVelocityMps;
      if (
        hour.derived.thermalVelocityMps <= 0 &&
        wBand === null &&
        hour.bands.usableLiftTopM === null
      ) {
        return hour;
      }
      adjustedAnHour = true;
      const adjustedW = smokeAdjustedThermalVelocityMps(
        hour.derived.thermalVelocityMps,
        transmittance,
      );
      const scale = Math.cbrt(transmittance);
      return {
        ...hour,
        derived: {
          ...hour.derived,
          thermalVelocityMps: adjustedW,
          usableLiftTopM: usableLiftTopM({
            modelElevationM: profile.site.modelElevationM,
            boundaryLayerTopM: hour.derived.boundaryLayerTopM,
            thermalVelocityMps: adjustedW,
            cloudBaseM: hour.derived.cloudBaseM,
            levels: hour.levels,
          }),
        },
        bands: {
          ...hour.bands,
          thermalVelocityMps: wBand ? { p25: wBand.p25 * scale, p75: wBand.p75 * scale } : null,
          usableLiftTopM: null,
        },
      };
    });
    if (adjustedAnHour) {
      smokeAdjustment = { smokeModel: smokeSource.model, smokeRun: smokeSource.referenceTime };
    }
  }

  const smooth = options.smooth !== false;
  const capeClasses = options.capeClasses ?? DEFAULT_CAPE_CLASSES;
  const floorM = profile.site.modelElevationM;
  const launchElevationM = options.launch?.elevationM ?? null;
  const launchName = options.launch?.name ?? null;

  const ensembleDerived = hours.some(
    (hour) =>
      hour.bands.usableLiftTopM !== null ||
      hour.bands.boundaryLayerTopM !== null ||
      hour.bands.thermalVelocityMps !== null ||
      hour.bands.cloudBaseM !== null,
  );
  const sinkRateMps = options.sinkRateMps;
  const usableLiftRaw =
    sinkRateMps === undefined || ensembleDerived
      ? hours.map((hour) => hour.derived.usableLiftTopM)
      : hours.map((hour) =>
          usableLiftTopM(
            {
              modelElevationM: floorM,
              boundaryLayerTopM: hour.derived.boundaryLayerTopM,
              thermalVelocityMps: hour.derived.thermalVelocityMps,
              cloudBaseM: hour.derived.cloudBaseM,
              levels: hour.levels,
            },
            sinkRateMps,
          ),
        );

  const topM = altitudeDomainTopM(
    floorM,
    overlays.launch ? launchElevationM : null,
    hours.flatMap((hour, hourIndex) => [
      overlays.cloudBase ? hour.derived.cloudBaseM : null,
      overlays.usableLiftTop ? usableLiftRaw[hourIndex] : null,
      overlays.boundaryLayerTop ? hour.derived.boundaryLayerTopM : null,
      overlays.pblHeight && hour.surface.pblHeightM != null
        ? floorM + hour.surface.pblHeightM
        : null,
      overlays.cloudBase ? hour.bands.cloudBaseM?.p75 : null,
      overlays.usableLiftTop ? hour.bands.usableLiftTopM?.p75 : null,
      overlays.boundaryLayerTop ? hour.bands.boundaryLayerTopM?.p75 : null,
      overlays.pblHeight && hour.bands.pblHeightM != null
        ? floorM + hour.bands.pblHeightM.p75
        : null,
      ...hour.levels.map((level) => level.heightM),
    ]),
  );

  const hourTimesMs = hours.map((hour) => Date.parse(hour.validAt));
  const hourValidAts = hours.map((hour) => hour.validAt);
  const measurementGapMinutes = options.measurementGapMinutes ?? DEFAULT_MEASUREMENT_GAP_MINUTES;
  const observationSamples = measurementSamples(
    options.observations,
    "downwardShortwaveWm2",
    hourTimesMs,
    measurementGapMinutes,
    0,
  );
  const aotObservationSamples = measurementSamples(
    options.aotObservations,
    "aot",
    hourTimesMs,
    measurementGapMinutes,
    Number.POSITIVE_INFINITY,
  );
  const observationSeries = hours.map((hour) => {
    if (!options.observations) return null;
    const nearest = nearestObservation(options.observations, hour.validAt, 30);
    if (!nearest || !("downwardShortwaveWm2" in nearest.observation)) return null;
    const wm2 = nearest.observation.downwardShortwaveWm2;
    const quality = observationQuality(nearest.observation);
    return {
      wm2,
      transmittance:
        quality > 0
          ? null
          : observedTransmittance(
              wm2,
              cosSolarZenith(hour.validAt, profile.site.latitude, profile.site.longitude),
            ),
      ...(quality > 0 ? { quality } : {}),
    };
  });
  const observationSource =
    options.observations &&
    (observationSamples !== undefined || observationSeries.some((entry) => entry !== null))
      ? {
          model: options.observations.model,
          lastObservedAt: options.observations.observed.lastObservedAt,
        }
      : null;
  const observationMeasuredTo = observationSource
    ? columnOffsetAt(hourTimesMs, Date.parse(observationSource.lastObservedAt))
    : null;

  const aotObservationSeries = hours.map((hour) => {
    if (!options.aotObservations) return null;
    const nearest = nearestObservation(options.aotObservations, hour.validAt, 30);
    if (!nearest || !("aot" in nearest.observation)) return null;
    const quality = observationQuality(nearest.observation);
    return { aot: nearest.observation.aot, ...(quality > 0 ? { quality } : {}) };
  });
  const aotObservationSource =
    options.aotObservations &&
    (aotObservationSamples !== undefined || aotObservationSeries.some((entry) => entry !== null))
      ? {
          model: options.aotObservations.model,
          lastObservedAt: options.aotObservations.observed.lastObservedAt,
        }
      : null;
  const aotObservationMeasuredTo = aotObservationSource
    ? columnOffsetAt(hourTimesMs, Date.parse(aotObservationSource.lastObservedAt))
    : null;

  const smokeStripSource = profileHasSmoke
    ? profile.semantics?.smoke === "radiativelyCoupled"
      ? { provenance: "model" as const }
      : {
          provenance: "model" as const,
          sourceLabel: "this model's forecast · outside its radiation scheme",
        }
    : smokeSource
      ? {
          provenance: "crossModel" as const,
          sourceLabel: `${smokeSource.model} · ${shortInstant(smokeSource.referenceTime)} run`,
        }
      : undefined;
  const observationSourceLabel = observationSource
    ? `${observationSource.model} · measured to ${shortInstant(observationSource.lastObservedAt)}`
    : undefined;
  const aotObservationSourceLabel = aotObservationSource
    ? `${aotObservationSource.model} · measured to ${shortInstant(aotObservationSource.lastObservedAt)}`
    : undefined;

  const stripSpecs = buildStripSpecs({
    hours,
    overlays,
    capeClasses,
    floorM,
    smokeSeries,
    observationSeries,
    observationSamples: observationSamples?.line,
    observationDegradedSamples: observationSamples?.degraded,
    observationMeasuredTo,
    aotObservationSeries,
    aotObservationSamples: aotObservationSamples?.line,
    aotObservationMeasuredTo,
    smokeStripSource,
    observationSourceLabel,
    aotObservationSourceLabel,
    units,
  });
  const stackGeometry = stripStackGeometry(stripSpecs);

  const fieldSpecs: PreparedFieldSpec[] = [];
  const lapseNodesByHour = hours.map((hour) => lapseNodes(hour, floorM));
  if (overlays.stability) {
    fieldSpecs.push({
      key: "stability",
      nodesByHour: lapseNodesByHour,
      banding: {
        breakpoints: STABILITY_CLASSES.slice(0, -1).map((entry) => entry.maxLapse),
        classNames: STABILITY_CLASSES.map((entry) => `meteo-gram-stab-${entry.className}`),
      },
    });
  }
  if (overlays.clouds) {
    const modelCloudNodesByHour = hours.map((hour) =>
      hour.levels
        .filter((level) => level.cloudFractionPercent !== null)
        .map((level) => ({
          altitudeM: level.heightM,
          value: level.cloudFractionPercent as number,
        })),
    );
    const hasModelCloud = modelCloudNodesByHour.map((nodes) => nodes.length >= 2);
    fieldSpecs.push({
      key: "clouds",
      nodesByHour: hours.map((hour, index) =>
        hasModelCloud[index] ? [] : depressionNodes(hour, floorM),
      ),
      banding: {
        breakpoints: [0.5, 1.5, 3],
        classNames: [
          "meteo-gram-cloud-dense",
          "meteo-gram-cloud-medium",
          "meteo-gram-cloud-light",
          null,
        ],
      },
    });
    fieldSpecs.push({
      key: "clouds",
      nodesByHour: modelCloudNodesByHour.map((nodes, index) => (hasModelCloud[index] ? nodes : [])),
      banding: {
        breakpoints: [30, 60, 85],
        classNames: [
          null,
          "meteo-gram-cloud-light",
          "meteo-gram-cloud-medium",
          "meteo-gram-cloud-dense",
        ],
      },
    });
  }
  const thermalIndexNodesByHour = overlays.thermalIndex
    ? hours.map((hour) => thermalIndexNodes(hour, floorM))
    : null;
  if (thermalIndexNodesByHour) {
    fieldSpecs.push({
      key: "thermalIndex",
      nodesByHour: thermalIndexNodesByHour,
      banding: {
        breakpoints: [-8, -4, -1, 0],
        classNames: [
          "meteo-gram-ti-strong",
          "meteo-gram-ti-good",
          "meteo-gram-ti-fair",
          "meteo-gram-ti-weak",
          null,
        ],
      },
    });
  }
  const relativeHumidityNodesByHour = overlays.relativeHumidity
    ? hours.map((hour) => relativeHumidityNodes(hour, floorM))
    : null;
  if (relativeHumidityNodesByHour) {
    fieldSpecs.push({
      key: "relativeHumidity",
      nodesByHour: relativeHumidityNodesByHour,
      banding: {
        breakpoints: [60, 80, 95],
        classNames: [null, "meteo-gram-rh-60", "meteo-gram-rh-80", "meteo-gram-rh-95"],
      },
    });
  }
  if (overlays.windShear) {
    fieldSpecs.push({
      key: "windShear",
      nodesByHour: hours.map((hour) => shearRateNodes(hour, floorM)),
      banding: {
        breakpoints: [2, 4, 8],
        classNames: [
          null,
          "meteo-gram-shear-light",
          "meteo-gram-shear-moderate",
          "meteo-gram-shear-strong",
        ],
      },
    });
  }
  const suppressed: SuppressedLayer[] = [];
  if (overlays.verticalVelocity) {
    const declared = options.capabilities?.verticalVelocityLevels;
    let omegaSuppressed = false;
    if (declared) {
      const declaredSet = new Set(declared);
      const inWindow = new Set<number>();
      for (const hour of hours) {
        for (const level of hour.levels) {
          if (
            declaredSet.has(level.pressureHpa) &&
            level.heightM >= floorM &&
            level.heightM <= topM
          ) {
            inWindow.add(level.pressureHpa);
          }
        }
      }
      if (inWindow.size < OMEGA_MIN_DECLARED_LEVELS) {
        omegaSuppressed = true;
        suppressed.push({
          key: "verticalVelocity",
          reason: `${inWindow.size} of ${declared.length} declared omega levels inside the altitude window; fewer than ${OMEGA_MIN_DECLARED_LEVELS} are too sparse to contour`,
        });
      }
    }
    if (!omegaSuppressed) {
      fieldSpecs.push({
        key: "verticalVelocity",
        nodesByHour: hours.map(omegaNodes),
        banding: {
          breakpoints: [-0.5, -0.1, 0.1, 0.5],
          classNames: [
            "meteo-gram-omega-lift-strong",
            "meteo-gram-omega-lift",
            null,
            "meteo-gram-omega-sink",
            "meteo-gram-omega-sink-strong",
          ],
        },
      });
    }
  }

  const smoothSeries = (values: Array<number | null>) =>
    smooth
      ? smooth121(values.map((value, index) => ({ validAt: hours[index].validAt, value })))
      : values;
  const smoothBand = (bands: Array<Band>): Array<Band> => {
    if (!smooth) return bands;
    const p25 = smoothSeries(bands.map((band) => band?.p25 ?? null));
    const p75 = smoothSeries(bands.map((band) => band?.p75 ?? null));
    return bands.map((band, index) =>
      band === null ? null : { p25: p25[index] as number, p75: p75[index] as number },
    );
  };

  const cloudBaseValues = smoothSeries(hours.map((hour) => hour.derived.cloudBaseM));
  const cloudBaseBands = smoothBand(hours.map((hour) => hour.bands.cloudBaseM));
  const usableValues = smoothSeries(usableLiftRaw);
  const usableBands = smoothBand(hours.map((hour) => hour.bands.usableLiftTopM));

  const isolines: PreparedIsolineSeries[] = [];
  if (overlays.temperature) {
    const tempTargets = isolineTargets(
      hours,
      (hour) => [hour.surface.temperatureC, ...hour.levels.map((level) => level.temperatureC)],
      units.temperature,
      true,
    );
    const suffix = units.temperature === "F" ? "°F" : "°";
    isolines.push(
      ...buildPreparedIsolines(
        hours,
        "isotherm",
        (t) =>
          t.freezing ? "meteo-gram-isotherm meteo-gram-isotherm-freezing" : "meteo-gram-isotherm",
        (t) =>
          t.freezing
            ? "meteo-gram-isotherm-label meteo-gram-isotherm-label-freezing"
            : "meteo-gram-isotherm-label",
        (t) => `${t.displayValue}${suffix}`,
        (hour) => [
          { heightM: floorM, value: hour.surface.temperatureC },
          ...hour.levels.map((level) => ({ heightM: level.heightM, value: level.temperatureC })),
        ],
        tempTargets,
        (t) => (t.freezing ? { width: 1.7, dash: "7 3 1 3" } : { width: 1, dash: null }),
      ),
    );
  }
  if (overlays.dewPoint) {
    const dewTargets = isolineTargets(
      hours,
      (hour) => [hour.surface.dewPointC, ...hour.levels.map((level) => level.dewPointC)],
      units.temperature,
      false,
    );
    const suffix = units.temperature === "F" ? "°F" : "°";
    isolines.push(
      ...buildPreparedIsolines(
        hours,
        "dewPointIsoline",
        () => "meteo-gram-dewpoint-isoline",
        () => "meteo-gram-dewpoint-label",
        (t) => `Td ${t.displayValue}${suffix}`,
        (hour) => [
          { heightM: floorM, value: hour.surface.dewPointC },
          ...hour.levels.map((level) => ({ heightM: level.heightM, value: level.dewPointC })),
        ],
        dewTargets,
        () => ({ width: 1.2, dash: "4 3" }),
      ),
    );
  }

  const selectedHourIndex = hours.reduce(
    (best, hour, index) =>
      hour.derived.thermalVelocityMps > (hours[best]?.derived.thermalVelocityMps ?? 0)
        ? index
        : best,
    0,
  );

  const normalizedStationSeries = options.stationObservations
    ? extractObservedStationSeries(options.stationObservations)
    : null;
  const maxStationOffset = Math.max(0, hourTimesMs.length - 1);
  const allStationInWindow =
    normalizedStationSeries && normalizedStationSeries.points.length > 0 && hourTimesMs.length > 0
      ? normalizedStationSeries.points
          .map((point) => ({ point, offset: columnOffsetAt(hourTimesMs, point.timestampMs) }))
          .filter(
            (
              entry,
            ): entry is { point: NormalizedStationSeries["points"][number]; offset: number } => {
              if (entry.offset === null) return false;
              return hourTimesMs.length === 1
                ? Math.abs(entry.offset) <= 0.25
                : entry.offset >= 0 && entry.offset <= maxStationOffset;
            },
          )
      : [];
  const hasStationObservationsInWindow = allStationInWindow.length > 0;
  const stationSeries = overlays.stationObservations ? normalizedStationSeries : null;
  const stationInWindow = overlays.stationObservations ? allStationInWindow : [];

  const stationByHour = hours.map((_, index) => {
    if (!stationSeries || stationSeries.points.length === 0) return null;
    const matched = nearestNormalizedPoint(stationSeries.points, hourTimesMs[index], 30 * 60_000);
    if (!matched) return null;
    return {
      observedAt: matched.observedAt,
      windSpeedMps: matched.windSpeedMps,
      windGustMps: matched.windGustMps,
      windDirectionDeg: matched.windDirectionDeg,
      temperatureC: matched.temperatureC,
    };
  });

  const sampling: HourSampling[] = hours.map((hour, index) => {
    const surfaceWind = windToComponents(hour.surface.windSpeedMps, hour.surface.windDirectionDeg);
    const levelWinds = hour.levels.map((level) =>
      windToComponents(level.windSpeedMps, level.windDirectionDeg),
    );
    let cachedThermalIndex: ReadonlyArray<FieldNode> | null = thermalIndexNodesByHour
      ? thermalIndexNodesByHour[index]
      : null;
    let cachedRelativeHumidity: ReadonlyArray<FieldNode> | null = relativeHumidityNodesByHour
      ? relativeHumidityNodesByHour[index]
      : null;
    return {
      validAt: hour.validAt,
      temperatureC: [
        { altitudeM: floorM, value: hour.surface.temperatureC },
        ...hour.levels.map((level) => ({ altitudeM: level.heightM, value: level.temperatureC })),
      ],
      dewPointC: [
        { altitudeM: floorM, value: hour.surface.dewPointC },
        ...hour.levels.map((level) => ({ altitudeM: level.heightM, value: level.dewPointC })),
      ],
      lapseCPer1000Ft: lapseNodesByHour[index],
      get thermalIndexC(): ReadonlyArray<FieldNode> {
        return (cachedThermalIndex ??= thermalIndexNodes(hour, floorM));
      },
      get relativeHumidityPercent(): ReadonlyArray<FieldNode> {
        return (cachedRelativeHumidity ??= relativeHumidityNodes(hour, floorM));
      },
      windU: [
        { altitudeM: floorM, value: surfaceWind.uMps },
        ...hour.levels.map((level, levelIndex) => ({
          altitudeM: level.heightM,
          value: levelWinds[levelIndex].uMps,
        })),
      ],
      windV: [
        { altitudeM: floorM, value: surfaceWind.vMps },
        ...hour.levels.map((level, levelIndex) => ({
          altitudeM: level.heightM,
          value: levelWinds[levelIndex].vMps,
        })),
      ],
      verticalVelocityPaS: omegaNodes(hour),
      smoke: overlays.smoke ? smokeSeries[index] : null,
      observation: overlays.observedIrradiance ? observationSeries[index] : null,
      aotObservation: overlays.observedAot ? aotObservationSeries[index] : null,
      stationObservation: overlays.stationObservations ? stationByHour[index] : null,
      cloudCapped: cloudCappedHour({
        usableLiftTopM: usableLiftRaw[index],
        cloudBaseM: hour.derived.cloudBaseM,
      }),
      capeCapped: capeCappedHour(hour.surface, capeClasses.cappedCinJkg),
    };
  });

  return {
    profile,
    timeZone: options.timeZone,
    hours,
    hourTimesMs,
    hourValidAts,
    overlays,
    units,
    floorM,
    topM,
    launchElevationM,
    launchName,
    launchWindows: options.launchWindows ?? [],
    stripSpecs,
    stackGeometry,
    smokeSource: overlays.smoke ? smokeSource : null,
    smokeAdjustment,
    observationSource: overlays.observedIrradiance ? observationSource : null,
    aotObservationSource: overlays.observedAot ? aotObservationSource : null,
    stationSeries,
    stationInWindow,
    hasStationObservationsInWindow,
    cloudBaseValues,
    cloudBaseBands,
    usableValues,
    usableBands,
    selectedHourIndex,
    suppressed,
    sampling,
    isolines,
    _fieldSpecs: fieldSpecs,
    _contoursByRows: new Map(),
    _fieldsByFrame: new Map(),
  };
}

function resolveFieldsForFrame(
  data: MeteogramDataModel,
  frame: { plotLeft: number; plotTop: number; plotBottom: number; plotWidth: number },
): ReadonlyArray<FieldLayer> {
  const frameKey = `${frame.plotLeft}:${frame.plotTop}:${frame.plotBottom}:${frame.plotWidth}`;
  const cachedFrame = data._fieldsByFrame.get(frameKey);
  if (cachedFrame !== undefined) return cachedFrame;

  const rows = Math.max(1, Math.ceil((frame.plotBottom - frame.plotTop) / FIELD_ROW_HEIGHT));
  let contours = data._contoursByRows.get(rows);
  if (contours === undefined) {
    contours = data._fieldSpecs.map((spec) => ({
      key: spec.key,
      banding: spec.banding,
      contour: buildSampledFieldContour({
        banding: spec.banding,
        nodesByHour: spec.nodesByHour,
        floorM: data.floorM,
        topM: data.topM,
        rows,
      }),
    }));
    if (data._contoursByRows.size >= MAX_CACHED_LAYOUT_FRAMES) {
      const oldest = data._contoursByRows.keys().next().value;
      if (oldest !== undefined) data._contoursByRows.delete(oldest);
    }
    data._contoursByRows.set(rows, contours);
  }

  const fields: FieldLayer[] = [];
  for (const entry of contours) {
    const paths = projectFieldContour(entry.contour, frame);
    const ordered: Array<{ className: string; path: string }> = [];
    for (const className of entry.banding.classNames) {
      if (className !== null && paths[className]) {
        ordered.push({ className, path: paths[className] });
      }
    }
    if (ordered.length > 0) fields.push({ key: entry.key, paths: ordered });
  }

  if (data._fieldsByFrame.size >= MAX_CACHED_LAYOUT_FRAMES) {
    const oldest = data._fieldsByFrame.keys().next().value;
    if (oldest !== undefined) data._fieldsByFrame.delete(oldest);
  }
  data._fieldsByFrame.set(frameKey, fields);
  return fields;
}

/**
 * Projects a prepared `MeteogramDataModel` into a `MeteogramScene` for a given
 * viewport width/height, barb density, label configuration, and selection.
 * Fast path for resize, hover, pin, and selection updates: reuses cached
 * normalized contours and skips all atmospheric derivation.
 */
export function layoutMeteogramScene(
  data: MeteogramDataModel,
  options: MeteogramLayoutOptions = {},
): MeteogramScene {
  const { hours, overlays, units, floorM, topM, launchElevationM, launchWindows } = data;
  const compactMargins =
    options.widthPx !== undefined && options.widthPx <= COMPACT_WIDTH_THRESHOLD;
  const marginLeft = compactMargins ? COMPACT_MARGIN_LEFT : MARGIN_LEFT;
  const marginRight = compactMargins ? COMPACT_MARGIN_RIGHT : MARGIN_RIGHT;
  const fitColumns = Math.max(hours.length, Math.max(1, Math.floor(options.fitMinColumns ?? 1)));
  let columnWidth =
    options.widthPx !== undefined
      ? Math.max(1, (options.widthPx - marginLeft - marginRight) / fitColumns)
      : (options.columnWidthPx ?? DEFAULT_COLUMN_WIDTH);
  if (options.maxColumnWidthPx !== undefined) {
    columnWidth = Math.min(columnWidth, options.maxColumnWidthPx);
  }
  if (options.minColumnWidthPx !== undefined) {
    columnWidth = Math.max(columnWidth, options.minColumnWidthPx);
  }

  const plotWidth = columnWidth * Math.max(hours.length, 1);
  const stripGeometry: StripGeometry = { marginLeft, columnWidth, plotWidth };
  const plotTop = data.stackGeometry.height + PROFILE_GAP;
  const width = marginLeft + plotWidth + marginRight;
  const barbScale = options.barbScale ?? pitchBarbScale(columnWidth);
  const barbFootprint = 2 * BARB_GLYPH_RADIUS * barbScale;

  // Keep observed station marks cleanly inset from the left/right clip boundaries so
  // barbs, wind speeds, and temperatures are never sliced in half at the lane edges.
  const stationMinX = marginLeft + STATION_EDGE_INSET_PX;
  const stationMaxX = marginLeft + plotWidth - STATION_EDGE_INSET_PX;
  const insetStationEntries =
    data.stationSeries && data.stationInWindow.length > 0
      ? data.stationInWindow.filter(({ offset }) => {
          const px = marginLeft + offset * columnWidth + columnWidth / 2;
          return px >= stationMinX && px <= stationMaxX;
        })
      : [];
  const selectedStationEntries: Array<(typeof insetStationEntries)[number]> = [];
  if (insetStationEntries.length > 0) {
    const minSpacingPx = Math.max(30, Math.min(columnWidth - 2, barbFootprint * 0.8));
    for (let i = 0; i < insetStationEntries.length; i += 1) {
      const entry = insetStationEntries[i];
      const px = marginLeft + entry.offset * columnWidth + columnWidth / 2;
      const isLast = i === insetStationEntries.length - 1;
      if (selectedStationEntries.length === 0) {
        selectedStationEntries.push(entry);
        continue;
      }
      const prevPx =
        marginLeft +
        selectedStationEntries[selectedStationEntries.length - 1].offset * columnWidth +
        columnWidth / 2;
      if (px - prevPx >= minSpacingPx) {
        selectedStationEntries.push(entry);
      } else if (isLast) {
        selectedStationEntries[selectedStationEntries.length - 1] = entry;
      }
    }
  }

  const surfaceTemperatureRow = overlays.surfaceTemperature && hours.length > 0;
  const windWindowRow = launchWindows.length > 0;
  const hasStationLane = Boolean(data.stationSeries && selectedStationEntries.length > 0);
  const chromeBelowPlot =
    (windWindowRow ? WIND_WINDOW_ROW_PX : 0) +
    HOUR_LABEL_DY +
    (surfaceTemperatureRow ? SURFACE_TEMP_ROW_PX : 0) +
    (hasStationLane ? STATION_LANE_TOTAL_HEIGHT : 0) +
    BOTTOM_PADDING;
  const plotHeight =
    options.svgHeightPx !== undefined
      ? Math.max(1, options.svgHeightPx - plotTop - chromeBelowPlot)
      : (options.plotHeightPx ?? DEFAULT_PLOT_HEIGHT);
  const plotBottom = plotTop + plotHeight;
  const height = plotBottom + chromeBelowPlot;
  const hourLabelY = plotBottom + (windWindowRow ? WIND_WINDOW_ROW_PX : 0) + HOUR_LABEL_DY;

  const altitudeScale = { plotTop, plotHeight, floorM, topM };
  const y = (altitudeM: number) => yForAltitude(altitudeScale, altitudeM);
  const x = (index: number) => marginLeft + index * columnWidth;
  const xCenter = (index: number) => x(index) + columnWidth / 2;

  const strips = layoutStrips([...data.stripSpecs], {
    geometry: stripGeometry,
    stripLabels: options.stripLabels,
  });

  const fields = resolveFieldsForFrame(data, {
    plotLeft: marginLeft,
    plotTop,
    plotBottom,
    plotWidth,
  });

  const series: SeriesElement[] = [];
  const labels: SceneLabel[] = [];

  const altitudeSeries = (
    key: SeriesElement["key"],
    className: string,
    values: ReadonlyArray<number | null>,
    bands: ReadonlyArray<Band>,
    strokeWidth: number,
    dash: string | null,
  ) => {
    const path = pointPath(
      values.map((value, index) => (value == null ? null : { x: xCenter(index), y: y(value) })),
    );
    const band = bandPath(
      bands.map((entry, index) =>
        entry === null ? null : { x: xCenter(index), yLow: y(entry.p25), yHigh: y(entry.p75) },
      ),
    );
    series.push({ key, className, path, bandPath: band === "" ? null : band, strokeWidth, dash });
  };

  if (overlays.boundaryLayerTop) {
    altitudeSeries(
      "boundaryLayerTop",
      "meteo-gram-series-boundary",
      hours.map((hour) => hour.derived.boundaryLayerTopM),
      hours.map((hour) => hour.bands.boundaryLayerTopM),
      2,
      "10 5",
    );
  }
  if (overlays.pblHeight && hours.some((hour) => hour.surface.pblHeightM != null)) {
    altitudeSeries(
      "modelPblTop",
      "meteo-gram-series-pbl",
      hours.map((hour) =>
        hour.surface.pblHeightM == null ? null : floorM + hour.surface.pblHeightM,
      ),
      hours.map((hour) =>
        hour.bands.pblHeightM == null
          ? null
          : { p25: floorM + hour.bands.pblHeightM.p25, p75: floorM + hour.bands.pblHeightM.p75 },
      ),
      1.6,
      "3 3",
    );
  }
  if (overlays.cloudBase) {
    altitudeSeries(
      "cloudBase",
      "meteo-gram-series-cloud-base",
      data.cloudBaseValues,
      data.cloudBaseBands,
      1.8,
      "1 5",
    );
  }
  if (overlays.usableLiftTop) {
    altitudeSeries(
      "usableLiftTop",
      "meteo-gram-series-usable",
      data.usableValues,
      data.usableBands,
      2.3,
      null,
    );
  }

  const pendingIsolineLabels: PreparedIsolineSeries[] = [];
  for (const iso of data.isolines) {
    const branchPaths = iso.branches
      .map((branch) =>
        pointPath(
          branch.map((altitude, index) =>
            altitude == null ? null : { x: xCenter(index), y: y(altitude) },
          ),
        ),
      )
      .filter((branchPath) => branchPath !== "");
    if (branchPaths.length === 0) continue;
    series.push({
      key: iso.key,
      className: iso.className,
      path: branchPaths.join(" "),
      bandPath: null,
      strokeWidth: iso.strokeWidth,
      dash: iso.dash,
    });
    if (iso.labelIndex >= 0 && iso.labelAltitude !== null) {
      pendingIsolineLabels.push(iso);
    }
  }

  const barbStride =
    options.barbStride === undefined || options.barbStride === "auto"
      ? Math.max(1, Math.ceil(barbFootprint / columnWidth))
      : Math.max(1, Math.floor(options.barbStride));
  const barbMinGap = options.barbMinGapPx ?? BARB_MIN_GAP_PX * barbScale;
  const surfaceWindY = y(floorM) - (BARB_GLYPH_HEIGHT / 2) * barbScale;
  const topBarbMinY = Math.min(surfaceWindY, plotTop + BARB_GLYPH_RADIUS * barbScale);
  const gustY = surfaceWindY - BARB_GLYPH_RADIUS * barbScale - 5;

  const gusts: GustMark[] = [];
  const gustHours = new Set<number>();
  if (overlays.gusts) {
    hours.forEach((hour, index) => {
      if (index % barbStride !== 0) return;
      const gustMps = hour.surface.windGustMps;
      if (gustMps == null) return;
      gustHours.add(index);
      const speedKmh = msToKmh(gustMps);
      const displaySpeed = convertSpeed(gustMps, units.speed);
      gusts.push({
        x: xCenter(index),
        y: gustY,
        speedKmh,
        label: `G${Math.round(displaySpeed)}`,
      });
    });
  }

  const barbs: BarbPlacement[] = [];
  if (overlays.wind) {
    hours.forEach((hour, index) => {
      if (index % barbStride !== 0) return;
      const cx = xCenter(index);
      const hasGust = gustHours.has(index);
      const place = (
        cy: number,
        speedMps: number,
        directionDeg: number,
        altitudeM: number,
        surface: boolean,
      ) => {
        const speedKmh = msToKmh(speedMps);
        const barbSpeed = convertSpeed(speedMps, units.speed);
        const parts = windBarbParts(barbSpeed);
        const paths = windBarbPaths(barbSpeed);
        barbs.push({
          x: cx,
          y: cy,
          directionDeg,
          speedKmh,
          calm: parts.calm,
          shaftPath: paths.shaft,
          pennantPaths: paths.pennants,
          scale: barbScale,
          hourIndex: index,
          altitudeM,
          surface,
        });
      };
      place(surfaceWindY, hour.surface.windSpeedMps, hour.surface.windDirectionDeg, floorM, true);
      const topIndex = hour.levels.length - 1;
      const topY = topIndex >= 0 ? Math.max(topBarbMinY, y(hour.levels[topIndex].heightM)) : null;
      let lastY = surfaceWindY;
      hour.levels.forEach((level, levelIndex) => {
        const isTop = levelIndex === topIndex;
        const levelY = isTop ? (topY as number) : y(level.heightM);
        if (!isTop) {
          if (levelY < topBarbMinY) return;
          if (lastY - levelY < barbMinGap) return;
          if (topY !== null && levelY - topY < barbMinGap) return;
          if (hasGust) {
            const downReach =
              Math.max(5, -Math.cos((level.windDirectionDeg * Math.PI) / 180) * BARB_GLYPH_RADIUS) *
              barbScale;
            if (levelY + downReach > gustY - 11) return;
          }
        }
        place(levelY, level.windSpeedMps, level.windDirectionDeg, level.heightM, false);
        lastY = levelY;
      });
    });
  }

  const altitudeTicks = altitudeAxisTicks(floorM, topM, y);
  const pressureAltitude = pressureAltitudeTicks(hours, floorM, y);

  const hourConvention = options.hourLabel ?? "24h";
  const hourText =
    typeof hourConvention === "function"
      ? (validAt: string) => hourConvention(validAt, data.timeZone)
      : hourConvention === "12h"
        ? (validAt: string) => twelveHourLabel(hourLabel(validAt, data.timeZone))
        : (validAt: string) => hourLabel(validAt, data.timeZone);
  const ariaHour =
    hourConvention === "24h" ? (validAt: string) => `${hourText(validAt)}:00` : hourText;

  const hourTicks: HourTick[] = hours.map((hour, index) => ({
    index,
    x: xCenter(index),
    label: hourText(hour.validAt),
    gridline: index % 2 === 0,
  }));

  const surfaceTemperatures: SurfaceTemperatureMark[] = surfaceTemperatureRow
    ? hours.map((hour, index) => ({
        x: xCenter(index),
        y: hourLabelY + SURFACE_TEMP_ROW_PX,
        temperatureC: hour.surface.temperatureC,
        label: `${Math.round(convertTemperature(hour.surface.temperatureC, units.temperature))}°`,
      }))
    : [];

  const windWindow = windWindowRow
    ? {
        y: plotBottom + WIND_WINDOW_ROW_PX / 2 + 1,
        marks: hours.map((hour, index): WindWindowMark => ({
          hourIndex: index,
          x: xCenter(index),
          inWindow: inDirectionArcs(hour.surface.windDirectionDeg, launchWindows),
        })),
      }
    : null;

  const selectedHourIndex = data.selectedHourIndex;
  const markers: SceneMarker[] = [];
  const markerIndices = (stride: number | { every: number } | undefined): number[] => {
    if (hours.length === 0) return [];
    if (stride === undefined) return [selectedHourIndex];
    const step = Math.max(1, Math.floor(typeof stride === "number" ? stride : stride.every));
    return hours
      .map((_, index) => index)
      .filter((index) => (((index - selectedHourIndex) % step) + step) % step === 0);
  };
  const cloudYByHour = new Map<number, number>();
  if (overlays.cloudBase) {
    for (const index of markerIndices(options.markerStride?.cloudBase)) {
      const cloudBase = data.cloudBaseValues[index];
      if (cloudBase == null) continue;
      cloudYByHour.set(index, y(cloudBase));
      markers.push({ kind: "cloud", x: xCenter(index), y: y(cloudBase), path: CLOUD_MARKER_PATH });
    }
  }
  if (overlays.usableLiftTop) {
    for (const index of markerIndices(options.markerStride?.usableLiftTop)) {
      const usable = data.usableValues[index];
      if (usable == null) continue;
      const cloudY = cloudYByHour.get(index);
      const atCloudBase =
        cloudY !== undefined && Math.abs(y(usable) - cloudY) <= MARKER_COINCIDENCE_PX;
      markers.push({
        kind: "wing",
        x: xCenter(index),
        y: atCloudBase ? cloudY + WING_TUCK_PX : y(usable),
        path: WING_MARKER_PATH,
        ...(atCloudBase ? { atCloudBase: true } : {}),
      });
    }
  }

  const launch =
    overlays.launch &&
    launchElevationM != null &&
    launchElevationM >= floorM &&
    launchElevationM <= topM
      ? {
          y: y(launchElevationM),
          altitudeM: launchElevationM,
          label: `${data.launchName ?? "Launch"} ${formatAltitude(launchElevationM, units.altitude)}`,
        }
      : null;

  // Place isotherm & dewpoint labels cleanly without colliding with gusts, launch label, or each other.
  {
    type Box = { x1: number; x2: number; y1: number; y2: number };
    const overlapsBox = (a: Box, b: Box, pad = 2) =>
      a.x1 < b.x2 + pad && a.x2 + pad > b.x1 && a.y1 < b.y2 + pad && a.y2 + pad > b.y1;
    const occupied: Box[] = [];
    for (const gust of gusts) {
      const halfW = (gust.label.length * 6.2) / 2;
      occupied.push({
        x1: gust.x - halfW,
        x2: gust.x + halfW,
        y1: gust.y - 10,
        y2: gust.y + 3,
      });
    }
    if (launch) {
      occupied.push({
        x1: marginLeft + 5,
        x2: marginLeft + 9 + launch.label.length * 6.2,
        y1: launch.y - 16,
        y2: launch.y + 2,
      });
    }
    const plotMinX = marginLeft + 4;
    const plotMaxX = marginLeft + plotWidth - 4;
    const plotMinY = plotTop + 12;
    const plotMaxY = plotBottom - 4;

    for (const iso of pendingIsolineLabels) {
      const w = Math.ceil(iso.labelText.length * 6.4);
      let placed: SceneLabel | null = null;
      let placedBox: Box | null = null;

      outer: for (let idx = iso.crossingsByHour.length - 1; idx >= 0; idx -= 1) {
        const list = iso.crossingsByHour[idx];
        if (list.length === 0) continue;
        const alt = list[list.length - 1];
        const baseY = y(alt);
        const cx = xCenter(idx);
        const candidates: Array<{ x: number; y: number; anchor: "start" | "end" }> = [
          { x: cx - 4, y: baseY - 5, anchor: "end" },
          { x: cx - 4, y: baseY + 12, anchor: "end" },
          { x: cx + 4, y: baseY - 5, anchor: "start" },
        ];
        for (const cand of candidates) {
          if (cand.y < plotMinY || cand.y > plotMaxY) continue;
          const x1 = cand.anchor === "end" ? cand.x - w : cand.x;
          const x2 = cand.anchor === "end" ? cand.x : cand.x + w;
          if (x1 < plotMinX || x2 > plotMaxX) continue;
          const box: Box = { x1, x2, y1: cand.y - 10, y2: cand.y + 3 };
          if (!occupied.some((other) => overlapsBox(box, other))) {
            placed = {
              x: cand.x,
              y: cand.y,
              text: iso.labelText,
              className: iso.labelClassName,
              anchor: cand.anchor,
            };
            placedBox = box;
            break outer;
          }
        }
      }

      if (placed === null && iso.labelIndex >= 0 && iso.labelAltitude !== null) {
        const fallbackY = Math.min(plotMaxY, Math.max(plotMinY, y(iso.labelAltitude) - 5));
        const fallbackX = Math.max(plotMinX + w, Math.min(plotMaxX, xCenter(iso.labelIndex) - 4));
        placed = {
          x: fallbackX,
          y: fallbackY,
          text: iso.labelText,
          className: iso.labelClassName,
          anchor: "end",
        };
        placedBox = { x1: fallbackX - w, x2: fallbackX, y1: fallbackY - 10, y2: fallbackY + 3 };
      }
      if (placed && placedBox) {
        labels.push(placed);
        occupied.push(placedBox);
      }
    }
  }

  let stationOverlay: StationOverlay | null = null;
  if (data.stationSeries && selectedStationEntries.length > 0) {
    const stationSeries = data.stationSeries;
    const stationElevationM =
      stationSeries.elevationM !== null &&
      stationSeries.elevationM >= floorM &&
      stationSeries.elevationM <= topM
        ? stationSeries.elevationM
        : launch !== null
          ? launch.altitudeM
          : floorM;

    const belowPlotBaseY = hourLabelY + (surfaceTemperatureRow ? SURFACE_TEMP_ROW_PX : 0);
    const dividerY = belowPlotBaseY + STATION_LANE_DIVIDER_GAP;
    const laneTop = dividerY + STATION_LANE_BOX_OFFSET;
    const stationY = laneTop + STATION_LANE_BARB_DY;
    const windLabelY = laneTop + STATION_LANE_WIND_DY;
    const tempLabelY = laneTop + STATION_LANE_TEMP_DY;
    const stationBarbScale = Math.min(barbScale, 0.58);

    const marks: StationObservationMark[] = selectedStationEntries.map(({ point, offset }) => {
      const markX = marginLeft + offset * columnWidth + columnWidth / 2;
      const speedKmh = point.windSpeedMps === null ? null : msToKmh(point.windSpeedMps);
      const gustKmh = point.windGustMps === null ? null : msToKmh(point.windGustMps);
      let barb: StationObservationMark["barb"] = null;
      let windLabel: string | null = null;
      if (point.windSpeedMps !== null) {
        const barbSpeed = convertSpeed(point.windSpeedMps, units.speed);
        const parts = windBarbParts(barbSpeed);
        const paths = windBarbPaths(barbSpeed);
        if (parts.calm || point.windDirectionDeg !== null) {
          barb = {
            calm: parts.calm,
            directionDeg: point.windDirectionDeg ?? 0,
            shaftPath: paths.shaft,
            pennantPaths: paths.pennants,
            scale: stationBarbScale,
          };
        }
        const spd = Math.round(barbSpeed);
        if (point.windGustMps !== null && columnWidth >= 36) {
          const gst = Math.round(convertSpeed(point.windGustMps, units.speed));
          windLabel = gst > spd ? `${spd}/${gst}` : String(spd);
        } else {
          windLabel = String(spd);
        }
      }
      const tempLabel =
        point.temperatureC !== null
          ? `${Math.round(convertTemperature(point.temperatureC, units.temperature))}°`
          : null;
      return {
        observedAt: point.observedAt,
        x: markX,
        y: stationY,
        altitudeM: stationElevationM,
        windSpeedMps: point.windSpeedMps,
        windSpeedKmh: speedKmh,
        windGustMps: point.windGustMps,
        windGustKmh: gustKmh,
        windDirectionDeg: point.windDirectionDeg,
        temperatureC: point.temperatureC,
        windLabel,
        tempLabel,
        barb,
      };
    });

    const lastObservedAt = insetStationEntries[insetStationEntries.length - 1].point.observedAt;
    stationOverlay = {
      stationName: stationSeries.stationName,
      stationId: stationSeries.stationId,
      elevationM: stationSeries.elevationM,
      lastObservedAt,
      provenanceLabel: `Observed · ${stationSeries.stationName} to ${shortInstant(lastObservedAt)}`,
      lane: {
        top: laneTop,
        height: STATION_LANE_HEIGHT,
        dividerY,
        unitLabel: `${speedUnitLabel(units.speed)} · ${temperatureUnitLabel(units.temperature)}`,
        windLabelY,
        tempLabelY,
      },
      marks,
    };
  }

  const scene: MeteogramScene = {
    width,
    height,
    ariaLabel: sceneAriaLabel(data.profile, data.hourValidAts, data.timeZone, ariaHour),
    scales: {
      plotLeft: marginLeft,
      plotTop,
      plotWidth,
      plotHeight,
      columnWidth,
      stripTop: METRIC_TOP,
      floorM,
      topM,
      hourCount: hours.length,
      surfaceWindY,
      hourLabelY,
    },
    axes: { altitude: altitudeTicks, pressureAltitude, hours: hourTicks },
    strips,
    fields,
    series,
    barbs,
    gusts,
    surfaceTemperatures,
    labels,
    markers,
    launch,
    selectedHourIndex,
    selection: null,
    smokeSource: data.smokeSource,
    smokeAdjustment: data.smokeAdjustment,
    observationSource: data.observationSource,
    aotObservationSource: data.aotObservationSource,
    stationOverlay,
    stripDivider:
      data.stackGeometry.dividerY === null
        ? null
        : { y: data.stackGeometry.dividerY, label: STRIP_DIVIDER_LABEL },
    highlightSelectedHour: overlays.selectedHour,
    windWindow,
    suppressed: data.suppressed,
    units,
    hourValidAts: data.hourValidAts,
    sampling: data.sampling,
  };
  if (options.selection != null) {
    scene.selection = resolveSelection(scene, options.selection);
  }
  return scene;
}

interface CachedDataEntry {
  options: MeteogramDataOptions;
  hourCount: number;
  data: MeteogramDataModel;
}

const preparedDataCache = new WeakMap<SiteForecast, CachedDataEntry[]>();

function shallowEqualRecord(
  a: Record<string, unknown> | undefined | null,
  b: Record<string, unknown> | undefined | null,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  for (const key of aKeys) {
    if (!Object.is(a[key], b[key])) return false;
  }
  return true;
}

function sameHoursOption(
  a: MeteogramDataOptions["hours"],
  b: MeteogramDataOptions["hours"],
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, index) => item.validAt === b[index].validAt);
  }
  const objA = a as { timeZone: string; dateKey: string; includeNightHours?: boolean };
  const objB = b as { timeZone: string; dateKey: string; includeNightHours?: boolean };
  return (
    objA.timeZone === objB.timeZone &&
    objA.dateKey === objB.dateKey &&
    Boolean(objA.includeNightHours) === Boolean(objB.includeNightHours)
  );
}

function sameNumberArray(
  a: readonly number[] | undefined,
  b: readonly number[] | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function sameLaunchWindows(
  a: ReadonlyArray<LaunchWindowArc> | undefined,
  b: ReadonlyArray<LaunchWindowArc> | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i].fromDeg !== b[i].fromDeg || a[i].toDeg !== b[i].toDeg) return false;
  }
  return true;
}

function sameDataOptions(a: MeteogramDataOptions, b: MeteogramDataOptions): boolean {
  return (
    a.timeZone === b.timeZone &&
    sameNumberArray(a.hourIndices, b.hourIndices) &&
    sameHoursOption(a.hours, b.hours) &&
    shallowEqualRecord(a.overlays, b.overlays) &&
    shallowEqualRecord(
      a.launch as Record<string, unknown> | null | undefined,
      b.launch as Record<string, unknown> | null | undefined,
    ) &&
    a.smoke === b.smoke &&
    Boolean(a.smokeAdjusted) === Boolean(b.smokeAdjusted) &&
    a.observations === b.observations &&
    a.aotObservations === b.aotObservations &&
    a.stationObservations === b.stationObservations &&
    a.measurementGapMinutes === b.measurementGapMinutes &&
    (a.smooth !== false) === (b.smooth !== false) &&
    shallowEqualRecord(
      a.capeClasses as Record<string, unknown> | undefined,
      b.capeClasses as Record<string, unknown> | undefined,
    ) &&
    a.sinkRateMps === b.sinkRateMps &&
    a.capabilities === b.capabilities &&
    sameLaunchWindows(a.launchWindows, b.launchWindows) &&
    shallowEqualRecord(
      a.units as Record<string, unknown> | undefined,
      b.units as Record<string, unknown> | undefined,
    )
  );
}

function snapshotDataOptions(options: MeteogramDataOptions): MeteogramDataOptions {
  return {
    timeZone: options.timeZone,
    hourIndices: options.hourIndices ? [...options.hourIndices] : undefined,
    hours: Array.isArray(options.hours)
      ? options.hours.map((entry) => ({ validAt: entry.validAt }))
      : options.hours
        ? { ...options.hours }
        : undefined,
    overlays: options.overlays ? { ...options.overlays } : undefined,
    launch: options.launch ? { ...options.launch } : options.launch,
    smoke: options.smoke,
    smokeAdjusted: options.smokeAdjusted,
    observations: options.observations,
    aotObservations: options.aotObservations,
    stationObservations: options.stationObservations,
    measurementGapMinutes: options.measurementGapMinutes,
    smooth: options.smooth,
    capeClasses: options.capeClasses ? { ...options.capeClasses } : undefined,
    sinkRateMps: options.sinkRateMps,
    capabilities: options.capabilities,
    launchWindows: options.launchWindows
      ? options.launchWindows.map((arc) => ({ fromDeg: arc.fromDeg, toDeg: arc.toDeg }))
      : undefined,
    units: options.units ? { ...options.units } : undefined,
  };
}

/**
 * Builds a complete Meteogram scene from `profile` and `options`. Internally
 * delegates to `prepareMeteogramData` (cached by `(profile, dataOptions)` in a
 * `WeakMap`) followed by `layoutMeteogramScene`, so repeated calls that only
 * change layout dimensions or pointer selection skip heavy atmospheric and
 * marching-squares recomputation automatically.
 */
export function buildMeteogramScene(
  profile: SiteForecast,
  options: MeteogramOptions,
): MeteogramScene {
  let entries = preparedDataCache.get(profile);
  let data: MeteogramDataModel | undefined;
  if (entries !== undefined) {
    const matchIndex = entries.findIndex(
      (entry) =>
        entry.hourCount === profile.hours.length && sameDataOptions(entry.options, options),
    );
    if (matchIndex !== -1) {
      data = entries[matchIndex].data;
    }
  }
  if (data === undefined) {
    data = prepareMeteogramData(profile, options);
    if (entries === undefined) {
      entries = [];
      preparedDataCache.set(profile, entries);
    }
    entries.push({
      options: snapshotDataOptions(options),
      hourCount: profile.hours.length,
      data,
    });
    if (entries.length > MAX_CACHED_PROFILES_PER_FORECAST) {
      entries.shift();
    }
  }
  return layoutMeteogramScene(data, options);
}

function sceneAriaLabel(
  profile: SiteForecast,
  hourValidAts: ReadonlyArray<string>,
  timeZone: string,
  ariaHour: (validAt: string) => string,
): string {
  const chartDescription =
    "surface metric strips above a time-height field; derived series, isotherms, shading overlays and winds aloft are drawn over the profile";
  const identity = `Meteogram for ${profile.site.name}, model ${profile.model}`;
  if (hourValidAts.length === 0) return `${identity}, no forecast hours: ${chartDescription}.`;
  const first = hourValidAts[0];
  const last = hourValidAts[hourValidAts.length - 1];
  const firstDay = localDateKey(first, timeZone);
  const lastDay = localDateKey(last, timeZone);
  const span =
    firstDay === lastDay
      ? `${firstDay} ${ariaHour(first)} to ${ariaHour(last)}`
      : `${firstDay} ${ariaHour(first)} to ${lastDay} ${ariaHour(last)}`;
  return `${identity}, ${span} (${timeZone}): ${chartDescription}.`;
}

function twelveHourLabel(h23Label: string): string {
  const hour = Number(h23Label);
  if (hour === 0) return "12a";
  if (hour === 12) return "12p";
  return hour < 12 ? `${hour}a` : `${hour - 12}p`;
}

function hourLabel(validAt: string, timeZone: string): string {
  return String(localHourOfDay(validAt, timeZone));
}
