import type { ForecastHour, Scalar, SiteForecast } from "../../contract.js";
import { localDateKey, localIsoMinute, parseInstantMs } from "../../derive/day-window.js";
import { msToKmh, p50, windToComponents } from "../../derive/index.js";
import { isEnsembleValue } from "../../ensemble-guard.js";
import {
  DRY_ADIABATIC_LAPSE_C_PER_M,
  isaPressureHpa,
  moistLapseCPerM,
  parcelAscent,
  triggerTemperature,
} from "../../derive/parcel.js";
import {
  convertSpeed,
  convertTemperature,
  formatAltitude,
  resolveDisplayUnits,
  temperatureUnitLabel,
} from "../../units.js";
import { BARB_GLYPH_HEIGHT, windBarbParts, windBarbPaths } from "../../scene/barbs.js";
import { interpolateVertical, type FieldNode } from "../../scene/field.js";
import { short } from "../../scene/path.js";
import { bandOf, resolveHour, type Band, type ResolvedHour } from "../../scene/resolve.js";
import {
  altitudeAxisTicks,
  altitudeDomainTopM,
  median,
  pressureAltitudeTicks,
  yForAltitude,
} from "../../scene/altitude-axis.js";
import { resolveSoundingSelection } from "./hit-test.js";
import { solveTriggerLabel, solveVerticalLabels, type LabelBox, type Segment } from "./labels.js";
import {
  DEFAULT_SOUNDING_OVERLAYS,
  type SoundingAdiabatCurve,
  type SoundingAltitudeTick,
  type SoundingBarb,
  type SoundingBuoyancy,
  type SoundingMark,
  type SoundingMarkLabel,
  type SoundingOverlays,
  type SoundingScene,
  type SoundingSceneOptions,
  type SoundingTemperatureTick,
  type SoundingTrace,
  type SoundingTraceSample,
  type SoundingTriggerMark,
} from "./types.js";

const DEFAULT_WIDTH = 420;
const DEFAULT_HEIGHT = 560;
const MARGIN_LEFT = 48;
const PRESSURE_GUTTER = 34;
const BARB_GUTTER = 46;
const MARGIN_TOP_BASE = 20;
const AXIS_ROW = 34;
const NOTE_ROW = 16;
const TEMPERATURE_PAD_C = 2;

/* Inline trace legend: a colored line-chip and word in ink, laid out cleanly
   in a dedicated header row above the plot so labels never cut across curves
   or the launch line. */
const TRACE_CHIP_W = 12;
const TRACE_CHIP_GAP = 4;
const TRACE_LABEL_CHAR_PX = 6.1;
const TRACE_LABEL_ROW_H = 14;
const TRACE_LABEL_BASE_OFFSET = 8;
const TRACE_LEGEND_GAP_PX = 14;

/* Mark labels: stacked apart when marks coincide, leader tick when nudged. */
const MARK_LABEL_MIN_GAP = 16;
const MARK_LABEL_EDGE_PAD = 6;
const MARK_LEADER_EDGE_PAD = 2.5;
const MARK_LABEL_CHAR_PX = 6.5;
const TRIGGER_LABEL_CHAR_PX = 6.6;
const DEFAULT_SOUNDING_BARB_MIN_GAP_PX = 20;

interface TraceBands {
  temperature: Band;
  dewPoint: Band;
}

function shortInstant(instant: string): string {
  return `${instant.slice(0, 10)} ${instant.slice(11, 16)} UTC`;
}

/** Straight polyline through the samples — interpolation drawn as interpolation; never a curve. */
function straightPath(points: ReadonlyArray<{ x: number; y: number }>): string {
  if (points.length < 2) return "";
  return points
    .map((point, index) => `${index === 0 ? "M" : "L"}${short(point.x)} ${short(point.y)}`)
    .join("");
}

/**
 * p25-p75 envelope polygon over the banded samples: straight edges up the
 * p75 side and back down the p25 side; runs split where a sample has no
 * band, and a run of one sample paints nothing.
 */
function envelopePath(
  samples: ReadonlyArray<{ y: number; band: Band; xOf: (valueC: number) => number }>,
): string | null {
  const parts: string[] = [];
  let run: Array<{ y: number; xLow: number; xHigh: number }> = [];
  const flush = () => {
    if (run.length >= 2) {
      const up = run.map((entry) => `${short(entry.xHigh)} ${short(entry.y)}`);
      const down = [...run].reverse().map((entry) => `${short(entry.xLow)} ${short(entry.y)}`);
      parts.push(`M${up.join("L")}L${down.join("L")}Z`);
    }
    run = [];
  };
  for (const sample of samples) {
    if (sample.band === null) flush();
    else {
      run.push({
        y: sample.y,
        xLow: sample.xOf(sample.band.p25),
        xHigh: sample.xOf(sample.band.p75),
      });
    }
  }
  flush();
  return parts.length > 0 ? parts.join("") : null;
}

/** The raw hour's per-level ensemble bands, keyed by the level's median height. */
function levelBandsByHeight(hour: ForecastHour): Map<number, TraceBands> {
  const byHeight = new Map<number, TraceBands>();
  for (const level of hour.levels) {
    const heightM = p50(level.heightM);
    if (heightM === null) continue;
    byHeight.set(heightM, {
      temperature: bandOf(level.temperatureC),
      dewPoint: bandOf(level.dewPointC),
    });
  }
  return byHeight;
}

function formatLocalClock(instant: string, timeZone: string | undefined): string {
  if (!timeZone) return `${instant.slice(11, 16)}Z`;
  try {
    return localIsoMinute(instant, timeZone).slice(11, 16);
  } catch {
    return `${instant.slice(11, 16)}Z`;
  }
}

interface SoundingProfileIndex {
  hoursRef: ReadonlyArray<ForecastHour>;
  hoursLength: number;
  indexByValidAt: Map<string, number>;
  indexByMs: Map<number, number>;
  resolvedHours: Array<ResolvedHour | null | undefined>;
  maxLevelHeightM: number | null;
  maxCloudBaseM: number | null;
  maxUsableLiftTopM: number | null;
  maxBoundaryLayerTopM: number | null;
  medianPressureLevels: ReadonlyArray<{ pressureHpa: number; heightM: number }>;
  surfaceTemps: ReadonlyArray<{ validAt: string; temperatureC: number }>;
  dayHoursByZone: Map<string, Map<string, Array<{ validAt: string; temperatureC: number }>>>;
}

const soundingProfileIndexCache = new WeakMap<SiteForecast, SoundingProfileIndex>();

function p75Of(value: Scalar | null | undefined): number | null {
  if (value == null || !isEnsembleValue(value)) return null;
  if (value.p25 === null || value.p75 === null) return null;
  return value.p75;
}

function maxNullable(current: number | null, candidate: number | null): number | null {
  if (candidate === null) return current;
  return current === null || candidate > current ? candidate : current;
}

function getSoundingProfileIndex(profile: SiteForecast): SoundingProfileIndex {
  const cached = soundingProfileIndexCache.get(profile);
  if (
    cached !== undefined &&
    cached.hoursRef === profile.hours &&
    cached.hoursLength === profile.hours.length
  ) {
    return cached;
  }

  const hours = profile.hours;
  const indexByValidAt = new Map<string, number>();
  const indexByMs = new Map<number, number>();
  const resolvedHours: Array<ResolvedHour | null | undefined> = Array.from({
    length: hours.length,
  });
  const byPressure = new Map<number, number[]>();
  const surfaceTemps: Array<{ validAt: string; temperatureC: number }> = [];

  let maxLevelHeightM: number | null = null;
  let maxCloudBaseM: number | null = null;
  let maxUsableLiftTopM: number | null = null;
  let maxBoundaryLayerTopM: number | null = null;

  for (let i = 0; i < hours.length; i += 1) {
    const raw = hours[i];
    const ms = parseInstantMs(raw.validAt);
    if (!Number.isNaN(ms)) {
      if (!indexByValidAt.has(raw.validAt)) indexByValidAt.set(raw.validAt, i);
      if (!indexByMs.has(ms)) indexByMs.set(ms, i);
    }

    const seaLevelPressureHpa = p50(raw.surface.seaLevelPressureHpa);
    const temperatureC = p50(raw.surface.temperatureC);
    const dewPointC = p50(raw.surface.dewPointC);
    const windSpeedMps = p50(raw.surface.windSpeedMps);
    const windDirectionDeg = p50(raw.surface.windDirectionDeg);
    const cloudCoverPercent = p50(raw.surface.cloudCoverPercent);
    const precipitationMmHr = p50(raw.surface.precipitationMmHr);
    const thermalVelocityMps = p50(raw.derived.thermalVelocityMps);
    const cloudBaseM = p50(raw.derived.cloudBaseM);
    if (
      seaLevelPressureHpa === null ||
      temperatureC === null ||
      dewPointC === null ||
      windSpeedMps === null ||
      windDirectionDeg === null ||
      cloudCoverPercent === null ||
      precipitationMmHr === null ||
      thermalVelocityMps === null ||
      cloudBaseM === null
    ) {
      resolvedHours[i] = null;
      continue;
    }

    surfaceTemps.push({ validAt: raw.validAt, temperatureC });
    maxCloudBaseM = maxNullable(maxCloudBaseM, cloudBaseM);
    maxCloudBaseM = maxNullable(maxCloudBaseM, p75Of(raw.derived.cloudBaseM));
    maxUsableLiftTopM = maxNullable(maxUsableLiftTopM, p50(raw.derived.usableLiftTopM));
    maxUsableLiftTopM = maxNullable(maxUsableLiftTopM, p75Of(raw.derived.usableLiftTopM));
    maxBoundaryLayerTopM = maxNullable(maxBoundaryLayerTopM, p50(raw.derived.boundaryLayerTopM));
    maxBoundaryLayerTopM = maxNullable(maxBoundaryLayerTopM, p75Of(raw.derived.boundaryLayerTopM));

    let validLevels: Array<{ pressureHpa: number; heightM: number }> | null = null;
    let prevHeightM = Number.NEGATIVE_INFINITY;
    let isSorted = true;
    const rawLevels = raw.levels;
    for (let j = 0; j < rawLevels.length; j += 1) {
      const level = rawLevels[j];
      const pressureHpa = p50(level.pressureHpa);
      const heightM = p50(level.heightM);
      if (
        pressureHpa === null ||
        heightM === null ||
        p50(level.temperatureC) === null ||
        p50(level.dewPointC) === null ||
        p50(level.windSpeedMps) === null ||
        p50(level.windDirectionDeg) === null
      ) {
        continue;
      }
      maxLevelHeightM = maxNullable(maxLevelHeightM, heightM);
      if (heightM < prevHeightM) isSorted = false;
      prevHeightM = heightM;
      if (validLevels === null) validLevels = [];
      validLevels.push({ pressureHpa, heightM });
    }
    if (validLevels !== null) {
      if (!isSorted) validLevels.sort((left, right) => left.heightM - right.heightM);
      for (let j = 0; j < validLevels.length; j += 1) {
        const entry = validLevels[j];
        let heights = byPressure.get(entry.pressureHpa);
        if (heights === undefined) {
          heights = [];
          byPressure.set(entry.pressureHpa, heights);
        }
        heights.push(entry.heightM);
      }
    }
  }

  const medianPressureLevels: Array<{ pressureHpa: number; heightM: number }> = [];
  for (const [pressureHpa, heights] of byPressure) {
    medianPressureLevels.push({ pressureHpa, heightM: Math.round(median(heights)) });
  }

  const index: SoundingProfileIndex = {
    hoursRef: hours,
    hoursLength: hours.length,
    indexByValidAt,
    indexByMs,
    resolvedHours,
    maxLevelHeightM,
    maxCloudBaseM,
    maxUsableLiftTopM,
    maxBoundaryLayerTopM,
    medianPressureLevels,
    surfaceTemps,
    dayHoursByZone: new Map(),
  };
  soundingProfileIndexCache.set(profile, index);
  return index;
}

/** Builds background dry (`θ`) and moist (`θ_e`) adiabat curves across the plot frame. */
function buildAdiabats(args: {
  dry: boolean;
  moist: boolean;
  floorM: number;
  topM: number;
  temperatureMinC: number;
  temperatureMaxC: number;
  seaLevelPressureHpa: number;
  x: (tempC: number) => number;
  y: (altM: number) => number;
}): { dry: SoundingAdiabatCurve[]; moist: SoundingAdiabatCurve[] } {
  const dryCurves: SoundingAdiabatCurve[] = [];
  const moistCurves: SoundingAdiabatCurve[] = [];
  const { floorM, topM, temperatureMinC, temperatureMaxC, seaLevelPressureHpa, x, y } = args;
  const spanM = Math.max(1, topM - floorM);
  const stepC = temperatureMaxC - temperatureMinC <= 25 ? 5 : 10;
  const startBaseC = Math.floor(temperatureMinC / stepC) * stepC;
  const endBaseC =
    Math.ceil((temperatureMaxC + spanM * DRY_ADIABATIC_LAPSE_C_PER_M) / stepC) * stepC;

  if (args.dry) {
    for (let baseTempC = startBaseC; baseTempC <= endBaseC; baseTempC += stepC) {
      const topTempC = baseTempC - DRY_ADIABATIC_LAPSE_C_PER_M * spanM;
      if (topTempC > temperatureMaxC && baseTempC > temperatureMaxC) continue;
      if (topTempC < temperatureMinC && baseTempC < temperatureMinC) continue;
      dryCurves.push({
        kind: "dry",
        baseTempC,
        path: `M${short(x(baseTempC))} ${short(y(floorM))}L${short(x(topTempC))} ${short(y(topM))}`,
      });
    }
  }

  if (args.moist) {
    const steps = 24;
    const dz = spanM / steps;
    const pressureAt = (z: number) =>
      Math.max(1, seaLevelPressureHpa * (isaPressureHpa(z) / 1013.25));
    for (let baseTempC = startBaseC; baseTempC <= endBaseC; baseTempC += stepC) {
      const points: Array<{ x: number; y: number }> = [];
      let t = baseTempC;
      let z = floorM;
      let touchesPlot = false;
      for (let i = 0; i <= steps; i += 1) {
        if (t >= temperatureMinC && t <= temperatureMaxC) touchesPlot = true;
        points.push({ x: x(t), y: y(z) });
        if (i < steps) {
          const k1 = -moistLapseCPerM(t, pressureAt(z));
          const k2 = -moistLapseCPerM(t + (k1 * dz) / 2, pressureAt(z + dz / 2));
          t += k2 * dz;
          z += dz;
        }
      }
      if (!touchesPlot) continue;
      moistCurves.push({ kind: "moist", baseTempC, path: straightPath(points) });
    }
  }

  return { dry: dryCurves, moist: moistCurves };
}

/**
 * Splits the area between the lifted parcel curve and the environment
 * temperature curve into closed positive (parcel > env) and negative
 * (parcel < env) buoyancy polygons, inserting exact linear crossing points.
 */
function buildBuoyancyPolygons(
  envNodes: ReadonlyArray<FieldNode>,
  parcelNodes: ReadonlyArray<FieldNode>,
  x: (tempC: number) => number,
  y: (altM: number) => number,
): SoundingBuoyancy | null {
  if (envNodes.length < 2 || parcelNodes.length < 2) return null;
  const count = Math.min(envNodes.length, parcelNodes.length);
  const posParts: string[] = [];
  const negParts: string[] = [];

  type BandPoint = { z: number; envT: number; parcelT: number };
  let activeSign: 1 | -1 | 0 = 0;
  let run: BandPoint[] = [];

  const flush = () => {
    if (activeSign !== 0 && run.length >= 2) {
      const up = run.map((pt) => `${short(x(pt.envT))} ${short(y(pt.z))}`);
      const down = [...run].reverse().map((pt) => `${short(x(pt.parcelT))} ${short(y(pt.z))}`);
      const poly = `M${up.join("L")}L${down.join("L")}Z`;
      if (activeSign > 0) posParts.push(poly);
      else negParts.push(poly);
    }
    run = [];
    activeSign = 0;
  };

  for (let i = 0; i + 1 < count; i += 1) {
    const a: BandPoint = {
      z: envNodes[i].altitudeM,
      envT: envNodes[i].value,
      parcelT: parcelNodes[i].value,
    };
    const b: BandPoint = {
      z: envNodes[i + 1].altitudeM,
      envT: envNodes[i + 1].value,
      parcelT: parcelNodes[i + 1].value,
    };
    const diffA = a.parcelT - a.envT;
    const diffB = b.parcelT - b.envT;
    const signA: 1 | -1 | 0 = diffA > 1e-6 ? 1 : diffA < -1e-6 ? -1 : 0;
    const signB: 1 | -1 | 0 = diffB > 1e-6 ? 1 : diffB < -1e-6 ? -1 : 0;

    if (signA !== 0 && signB !== 0 && signA !== signB) {
      const frac = diffA / (diffA - diffB);
      const cross: BandPoint = {
        z: a.z + frac * (b.z - a.z),
        envT: a.envT + frac * (b.envT - a.envT),
        parcelT: a.parcelT + frac * (b.parcelT - a.parcelT),
      };
      if (activeSign !== signA) {
        flush();
        activeSign = signA;
        run.push(a);
      }
      run.push(cross);
      flush();
      activeSign = signB;
      run.push(cross, b);
    } else {
      const segSign = signA !== 0 ? signA : signB;
      if (segSign === 0) {
        flush();
        continue;
      }
      if (activeSign !== segSign) {
        flush();
        activeSign = segSign;
        run.push(a, b);
      } else {
        run.push(b);
      }
    }
  }
  flush();

  if (posParts.length === 0 && negParts.length === 0) return null;
  return {
    positivePath: posParts.length > 0 ? posParts.join("") : null,
    negativePath: negParts.length > 0 ? negParts.join("") : null,
  };
}

/**
 * Builds the single-hour flyable-band sounding scene: pure serializable
 * data, no DOM. `options.validAt` selects the hour; an instant the profile
 * does not publish — or an hour whose required medians are absent —
 * returns null rather than throwing, and the scene echoes `validAt` so a
 * Meteogram selection can drive it.
 */
export function buildSoundingScene(
  profile: SiteForecast,
  options: SoundingSceneOptions,
): SoundingScene | null {
  const profileIndex = getSoundingProfileIndex(profile);
  let hourIndex = profileIndex.indexByValidAt.get(options.validAt);
  if (hourIndex === undefined) {
    const requestedMs = parseInstantMs(options.validAt);
    if (Number.isNaN(requestedMs)) return null;
    hourIndex = profileIndex.indexByMs.get(requestedMs);
    if (hourIndex === undefined) return null;
  }
  let hour = profileIndex.resolvedHours[hourIndex];
  if (hour === undefined) {
    hour = resolveHour(profile.hours[hourIndex]);
    profileIndex.resolvedHours[hourIndex] = hour;
  }
  if (hour === null) return null;

  const overlays: SoundingOverlays = { ...DEFAULT_SOUNDING_OVERLAYS, ...options.overlays };
  const units = resolveDisplayUnits(options.units, {
    speed: "kmh",
    altitude: "m",
    temperature: "C",
    pressure: "hPa",
  });
  const timeZone = options.timeZone ?? profile.site.timeZone;
  const floorM = options.floorM ?? profile.site.modelElevationM;
  const launchElevationM = options.launch?.elevationM ?? null;

  // Altitude domain: the shared rule over the whole profile plus the
  // launch, so the axis matches a Meteogram of the same document and stays
  // put while a consumer scrubs hours. No pblHeight candidates here: the
  // sounding draws no pblHeight overlay.
  const topM =
    options.topM ??
    altitudeDomainTopM(floorM, overlays.launch ? launchElevationM : null, [
      profileIndex.maxLevelHeightM,
      overlays.cloudBase ? profileIndex.maxCloudBaseM : null,
      overlays.usableLiftTop ? profileIndex.maxUsableLiftTopM : null,
      overlays.boundaryLayerTop ? profileIndex.maxBoundaryLayerTopM : null,
    ]);

  const levels = hour.levels.filter((level) => level.heightM > floorM && level.heightM <= topM);
  const levelCount = levels.length;
  const bands = levelBandsByHeight(profile.hours[hourIndex]);
  const surfaceBands: TraceBands = {
    temperature: bandOf(profile.hours[hourIndex].surface.temperatureC),
    dewPoint: bandOf(profile.hours[hourIndex].surface.dewPointC),
  };

  const ascent =
    levels.length > 0
      ? parcelAscent(
          {
            temperatureC: hour.surface.temperatureC,
            dewPointC: hour.surface.dewPointC,
            elevationM: floorM,
            seaLevelPressureHpa: hour.surface.seaLevelPressureHpa,
          },
          levels,
        )
      : null;

  let triggerData = null;
  if (overlays.triggerTemperature && levels.length > 0) {
    let dayHoursForTrigger = options.dayHours;
    if (dayHoursForTrigger === undefined) {
      if (timeZone) {
        let byDay = profileIndex.dayHoursByZone.get(timeZone);
        if (byDay === undefined) {
          byDay = new Map();
          for (const entry of profileIndex.surfaceTemps) {
            const key = localDateKey(entry.validAt, timeZone);
            let bucket = byDay.get(key);
            if (bucket === undefined) {
              bucket = [];
              byDay.set(key, bucket);
            }
            bucket.push(entry);
          }
          profileIndex.dayHoursByZone.set(timeZone, byDay);
        }
        dayHoursForTrigger = byDay.get(localDateKey(hour.validAt, timeZone)) ?? [];
      } else {
        dayHoursForTrigger = profileIndex.surfaceTemps;
      }
    }
    triggerData = triggerTemperature({
      surface: {
        temperatureC: hour.surface.temperatureC,
        dewPointC: hour.surface.dewPointC,
        elevationM: floorM,
        seaLevelPressureHpa: hour.surface.seaLevelPressureHpa,
      },
      levels,
      launchElevationM,
      dayHours: dayHoursForTrigger,
    });
  }

  // Temperature domain across everything drawn, envelopes included.
  const domainValues: number[] = [];
  const pushBand = (band: Band) => {
    if (band !== null) domainValues.push(band.p25, band.p75);
  };
  if (overlays.temperature) {
    domainValues.push(hour.surface.temperatureC, ...levels.map((level) => level.temperatureC));
    pushBand(surfaceBands.temperature);
    for (const level of levels) pushBand(bands.get(level.heightM)?.temperature ?? null);
  }
  if (overlays.dewPoint) {
    domainValues.push(hour.surface.dewPointC, ...levels.map((level) => level.dewPointC));
    pushBand(surfaceBands.dewPoint);
    for (const level of levels) pushBand(bands.get(level.heightM)?.dewPoint ?? null);
  }
  if (overlays.parcel && ascent !== null) {
    domainValues.push(hour.surface.temperatureC, ...ascent.levels.map((s) => s.parcelTempC));
  }
  if (triggerData !== null) {
    domainValues.push(triggerData.temperatureC);
  }
  if (domainValues.length === 0) domainValues.push(hour.surface.temperatureC);
  const temperatureMinC = Math.floor((Math.min(...domainValues) - TEMPERATURE_PAD_C) / 5) * 5;
  const temperatureMaxC = Math.ceil((Math.max(...domainValues) + TEMPERATURE_PAD_C) / 5) * 5;

  const width = options.widthPx ?? DEFAULT_WIDTH;
  const height = options.heightPx ?? DEFAULT_HEIGHT;
  const plotLeft = MARGIN_LEFT;
  const plotWidth = Math.max(40, width - MARGIN_LEFT - PRESSURE_GUTTER - BARB_GUTTER);
  const barbX = plotLeft + plotWidth + PRESSURE_GUTTER + BARB_GUTTER / 2;

  // Lay out the inline trace legend cleanly above the plot frame (wrapping to 2 rows
  // on narrow widths) so trace names never cut across the curves or launch line.
  const activeTraceEntries: Array<{ key: SoundingTrace["key"]; text: string; widthPx: number }> =
    [];
  if (overlays.temperature) {
    activeTraceEntries.push({
      key: "temperature",
      text: "Temperature",
      widthPx:
        TRACE_CHIP_W + TRACE_CHIP_GAP + Math.ceil("Temperature".length * TRACE_LABEL_CHAR_PX),
    });
  }
  if (overlays.dewPoint) {
    activeTraceEntries.push({
      key: "dewPoint",
      text: "Dew point",
      widthPx: TRACE_CHIP_W + TRACE_CHIP_GAP + Math.ceil("Dew point".length * TRACE_LABEL_CHAR_PX),
    });
  }
  if (overlays.parcel && ascent !== null) {
    activeTraceEntries.push({
      key: "parcel",
      text: "Parcel",
      widthPx: TRACE_CHIP_W + TRACE_CHIP_GAP + Math.ceil("Parcel".length * TRACE_LABEL_CHAR_PX),
    });
  }
  const legendRows: Array<Array<{ key: SoundingTrace["key"]; x: number; widthPx: number }>> = [];
  {
    let currentRow: Array<{ key: SoundingTrace["key"]; x: number; widthPx: number }> = [];
    let cursor = plotLeft;
    const legendMaxX = plotLeft + plotWidth;
    for (const entry of activeTraceEntries) {
      if (currentRow.length > 0 && cursor + entry.widthPx > legendMaxX) {
        legendRows.push(currentRow);
        currentRow = [];
        cursor = plotLeft;
      }
      currentRow.push({ key: entry.key, x: cursor, widthPx: entry.widthPx });
      cursor += entry.widthPx + TRACE_LEGEND_GAP_PX;
    }
    if (currentRow.length > 0) legendRows.push(currentRow);
  }
  const plotTop =
    legendRows.length > 0
      ? MARGIN_TOP_BASE + 4 + legendRows.length * TRACE_LABEL_ROW_H
      : MARGIN_TOP_BASE;
  const plotHeight = Math.max(40, height - plotTop - AXIS_ROW - NOTE_ROW);
  const surfaceWindY = plotTop + plotHeight - BARB_GLYPH_HEIGHT / 2;

  const altitudeScale = { plotTop, plotHeight, floorM, topM };
  const y = (altitudeM: number) => yForAltitude(altitudeScale, altitudeM);
  const x = (temperatureC: number) =>
    plotLeft + plotWidth * ((temperatureC - temperatureMinC) / (temperatureMaxC - temperatureMinC));

  const traces: SoundingTrace[] = [];
  const traceOf = (
    key: SoundingTrace["key"],
    className: string,
    labelText: string,
    dash: string | null,
    strokeWidth: number,
    nodes: ReadonlyArray<{ altitudeM: number; valueC: number; surface: boolean; band: Band }>,
  ): SoundingTrace | null => {
    if (nodes.length === 0) return null;
    const samples: SoundingTraceSample[] = nodes.map((node) => ({
      altitudeM: node.altitudeM,
      valueC: node.valueC,
      x: x(node.valueC),
      y: y(node.altitudeM),
      surface: node.surface,
    }));
    return {
      key,
      className,
      samples,
      segmentPath: straightPath(samples),
      bandPath: envelopePath(
        nodes.map((node) => ({ y: y(node.altitudeM), band: node.band, xOf: x })),
      ),
      dash,
      strokeWidth,
      // Placeholder; every trace label is placed at once by the row solver
      // below, after the full trace set is known.
      label: {
        x: 0,
        y: 0,
        text: labelText,
        anchor: "start",
        chip: { x1: 0, x2: 0, y: 0 },
      },
    };
  };

  if (overlays.temperature) {
    const trace = traceOf("temperature", "meteo-sounding-temp", "Temperature", null, 2, [
      {
        altitudeM: floorM,
        valueC: hour.surface.temperatureC,
        surface: true,
        band: surfaceBands.temperature,
      },
      ...levels.map((level) => ({
        altitudeM: level.heightM,
        valueC: level.temperatureC,
        surface: false,
        band: bands.get(level.heightM)?.temperature ?? null,
      })),
    ]);
    if (trace) traces.push(trace);
  }
  if (overlays.dewPoint) {
    const trace = traceOf("dewPoint", "meteo-sounding-dewpoint", "Dew point", null, 2, [
      {
        altitudeM: floorM,
        valueC: hour.surface.dewPointC,
        surface: true,
        band: surfaceBands.dewPoint,
      },
      ...levels.map((level) => ({
        altitudeM: level.heightM,
        valueC: level.dewPointC,
        surface: false,
        band: bands.get(level.heightM)?.dewPoint ?? null,
      })),
    ]);
    if (trace) traces.push(trace);
  }
  const parcelNodes: FieldNode[] =
    ascent === null
      ? []
      : [
          { altitudeM: floorM, value: hour.surface.temperatureC },
          ...ascent.levels.map((sample) => ({
            altitudeM: sample.heightM,
            value: sample.parcelTempC,
          })),
        ];
  if (overlays.parcel && ascent !== null) {
    const trace = traceOf(
      "parcel",
      "meteo-sounding-parcel",
      "Parcel",
      "6 4",
      2,
      parcelNodes.map((node, index) => ({
        altitudeM: node.altitudeM,
        valueC: node.value,
        surface: index === 0,
        band: null,
      })),
    );
    if (trace) traces.push(trace);
  }

  // Place the inline trace legend in the reserved top header above plotTop so
  // trace labels never cross the environment curves, parcel curve, or launch line.
  {
    legendRows.forEach((row, rowIndex) => {
      const labelY = 14 + rowIndex * TRACE_LABEL_ROW_H;
      for (const item of row) {
        const trace = traces.find((entry) => entry.key === item.key);
        if (trace === undefined) continue;
        trace.label = {
          x: item.x + TRACE_CHIP_W + TRACE_CHIP_GAP,
          y: labelY,
          text: trace.label.text,
          anchor: "start",
          chip: { x1: item.x, x2: item.x + TRACE_CHIP_W, y: labelY - 3.5 },
        };
      }
    });
  }

  const lcl =
    overlays.parcel && ascent?.lclM != null && ascent.lclM >= floorM && ascent.lclM <= topM
      ? {
          x: x(interpolateVertical(parcelNodes, ascent.lclM) ?? hour.surface.temperatureC),
          y: y(ascent.lclM),
          altitudeM: ascent.lclM,
          label: `LCL ${formatAltitude(ascent.lclM, units.altitude)}`,
        }
      : null;

  const marks: SoundingMark[] = [];
  const markOf = (
    key: SoundingMark["key"],
    className: string,
    label: string,
    dash: string | null,
    altitudeM: number | null,
    band: Band,
  ) => {
    if (altitudeM == null || altitudeM < floorM || altitudeM > topM) return;
    marks.push({
      key,
      className,
      y: y(altitudeM),
      altitudeM,
      label: `${label} ${formatAltitude(altitudeM, units.altitude)}`,
      dash,
      band: band === null ? null : { yLow: y(band.p25), yHigh: y(band.p75) },
    });
  };
  if (overlays.boundaryLayerTop) {
    markOf(
      "boundaryLayerTop",
      "meteo-sounding-mark-boundary",
      "BL top",
      "10 5",
      hour.derived.boundaryLayerTopM,
      hour.bands.boundaryLayerTopM,
    );
  }
  if (overlays.cloudBase) {
    markOf(
      "cloudBase",
      "meteo-sounding-mark-cloud-base",
      "cloud base",
      "1 5",
      hour.derived.cloudBaseM,
      hour.bands.cloudBaseM,
    );
  }
  if (overlays.usableLiftTop) {
    markOf(
      "usableLiftTop",
      "meteo-sounding-mark-usable",
      "usable lift",
      null,
      hour.derived.usableLiftTopM,
      hour.bands.usableLiftTopM,
    );
  }
  if (overlays.launch) {
    markOf("launch", "meteo-sounding-mark-launch", "Launch", "2 4", launchElevationM, null);
  }

  const temperatureNodes: FieldNode[] = [
    { altitudeM: floorM, value: hour.surface.temperatureC },
    ...levels.map((level) => ({ altitudeM: level.heightM, value: level.temperatureC })),
  ];
  const dewPointNodes: FieldNode[] = [
    { altitudeM: floorM, value: hour.surface.dewPointC },
    ...levels.map((level) => ({ altitudeM: level.heightM, value: level.dewPointC })),
  ];

  // Mark and LCL labels: each anchors on the half of the plot farthest
  // from the traces at its altitude; within each side the vertical solver
  // stacks coincident labels apart, and cross-side horizontal overlaps on
  // narrow viewports resolve into a unified collision-free stack.
  const markLabels: SoundingMarkLabel[] = [];
  {
    const plotBottom = plotTop + plotHeight;
    const plotRight = plotLeft + plotWidth;
    const labelBottomY = triggerData !== null ? plotBottom - 20 : plotBottom - 6;
    const entries: Array<{
      key: SoundingMarkLabel["key"];
      className: string;
      text: string;
      lineY: number;
      altitudeM: number;
      widthPx: number;
    }> = [
      ...marks.map((mark) => ({
        key: mark.key as SoundingMarkLabel["key"],
        className: mark.className,
        text: mark.label,
        lineY: mark.y,
        altitudeM: mark.altitudeM,
        widthPx: Math.ceil(mark.label.length * MARK_LABEL_CHAR_PX),
      })),
      ...(lcl !== null
        ? [
            {
              key: "lcl" as const,
              // The line class, not the marker's: the leader tick strokes
              // in the LCL hue where the marker class paints halo strokes.
              className: "meteo-sounding-lcl-line",
              text: lcl.label,
              lineY: lcl.y,
              altitudeM: lcl.altitudeM,
              widthPx: Math.ceil(lcl.label.length * MARK_LABEL_CHAR_PX),
            },
          ]
        : []),
    ];
    const sideOf = (altitudeM: number): "left" | "right" => {
      const xs = [temperatureNodes, dewPointNodes, parcelNodes]
        .map((nodes) => interpolateVertical(nodes, altitudeM))
        .filter((value): value is number => value !== null)
        .map((value) => x(value));
      if (xs.length === 0) return "left";
      const leftFree = Math.min(...xs) - plotLeft;
      const rightFree = plotRight - Math.max(...xs);
      return rightFree > leftFree ? "right" : "left";
    };

    const assignedSide = new Map<SoundingMarkLabel["key"], "left" | "right">();
    for (const entry of entries) {
      assignedSide.set(entry.key, sideOf(entry.altitudeM));
    }

    const solveSides = (): SoundingMarkLabel[] => {
      const built: SoundingMarkLabel[] = [];
      for (const side of ["left", "right"] as const) {
        const group = entries.filter((entry) => assignedSide.get(entry.key) === side);
        if (group.length === 0) continue;
        const placements = solveVerticalLabels(
          group.map((entry) => ({ id: entry.key, trueY: entry.lineY - 4 })),
          { minGapPx: MARK_LABEL_MIN_GAP, topY: plotTop + 12, bottomY: labelBottomY },
        );
        for (const placement of placements) {
          const entry = group.find((candidate) => candidate.key === placement.id);
          if (entry === undefined) continue;
          built.push({
            key: entry.key,
            className: entry.className,
            text: entry.text,
            x: side === "left" ? plotLeft + MARK_LABEL_EDGE_PAD : plotRight - MARK_LABEL_EDGE_PAD,
            y: placement.y,
            anchor: side === "left" ? "start" : "end",
            trueY: entry.lineY,
            leader: placement.leader
              ? {
                  x:
                    side === "left"
                      ? plotLeft + MARK_LEADER_EDGE_PAD
                      : plotRight - MARK_LEADER_EDGE_PAD,
                  y1: entry.lineY,
                  y2: placement.y - 3.5,
                }
              : null,
          });
        }
      }
      return built;
    };

    let solved = solveSides();
    // Detect cross-side horizontal+vertical collisions (common on narrow plots or when
    // LCL, cloud base, BL top, and usable lift sit within ~150 m on opposite sides) and
    // collapse colliding peers onto one side iteratively until every pair clears cleanly.
    const markBox = (ml: SoundingMarkLabel): LabelBox => {
      const w = Math.ceil(ml.text.length * MARK_LABEL_CHAR_PX);
      return {
        x1: ml.anchor === "start" ? ml.x : ml.x - w,
        x2: ml.anchor === "start" ? ml.x + w : ml.x,
        y1: ml.y - 10,
        y2: ml.y + 3,
      };
    };
    for (let pass = 0; pass < entries.length; pass += 1) {
      let movedAny = false;
      const lefts = solved.filter((m) => m.anchor === "start");
      const rights = solved.filter((m) => m.anchor === "end");
      for (const l of lefts) {
        const lb = markBox(l);
        for (const r of rights) {
          const rb = markBox(r);
          if (lb.x1 < rb.x2 + 10 && lb.x2 + 10 > rb.x1 && lb.y1 < rb.y2 + 4 && lb.y2 + 4 > rb.y1) {
            assignedSide.set(r.key, "left");
            movedAny = true;
          }
        }
      }
      if (!movedAny) break;
      solved = solveSides();
    }
    markLabels.push(...solved);
  }

  const barbs: SoundingBarb[] = [];
  if (overlays.wind) {
    const barbMinGap = options.barbMinGapPx ?? DEFAULT_SOUNDING_BARB_MIN_GAP_PX;
    const topBarbMinY = Math.min(surfaceWindY, plotTop + BARB_GLYPH_HEIGHT);
    const place = (
      barbY: number,
      altitudeM: number,
      speedMps: number,
      directionDeg: number,
      surface: boolean,
    ) => {
      const speedKmh = msToKmh(speedMps);
      const barbSpeed = convertSpeed(speedMps, units.speed);
      const paths = windBarbPaths(barbSpeed);
      barbs.push({
        y: barbY,
        altitudeM,
        directionDeg,
        speedKmh,
        calm: windBarbParts(barbSpeed).calm,
        shaftPath: paths.shaft,
        pennantPaths: paths.pennants,
        surface,
      });
    };
    place(surfaceWindY, floorM, hour.surface.windSpeedMps, hour.surface.windDirectionDeg, true);
    const topIndex = levels.length - 1;
    const rawTopY = topIndex >= 0 ? Math.max(topBarbMinY, y(levels[topIndex].heightM)) : null;
    const keepTop = rawTopY !== null && surfaceWindY - rawTopY >= barbMinGap;
    let lastY = surfaceWindY;
    levels.forEach((level, levelIndex) => {
      const isTop = levelIndex === topIndex;
      const levelY = isTop && rawTopY !== null ? rawTopY : y(level.heightM);
      if (levelY < topBarbMinY) return;
      if (lastY - levelY < barbMinGap) return;
      if (!isTop && keepTop && rawTopY !== null && levelY - rawTopY < barbMinGap) return;
      place(levelY, level.heightM, level.windSpeedMps, level.windDirectionDeg, false);
      lastY = levelY;
    });
  }

  const altitudeTicks: SoundingAltitudeTick[] = altitudeAxisTicks(floorM, topM, y);

  // Shared pressure ticks, clamped: options.topM may cut the domain below
  // published level heights, so out-of-domain ticks must not draw.
  const pressureAltitude = pressureAltitudeTicks(
    [{ levels: profileIndex.medianPressureLevels }],
    floorM,
    y,
    topM,
  );

  // Temperature furniture stays recessive: gridlines every 10°C (or 20°F).
  const temperatureTicks: SoundingTemperatureTick[] = [];
  if (units.temperature === "F") {
    const minF = convertTemperature(temperatureMinC, "F");
    const maxF = convertTemperature(temperatureMaxC, "F");
    const stepF = maxF - minF <= 45 ? 10 : 20;
    for (let tF = Math.ceil(minF / stepF) * stepF; tF <= maxF; tF += stepF) {
      const tC = ((tF - 32) * 5) / 9;
      temperatureTicks.push({ temperatureC: tC, x: x(tC), label: `${tF}°` });
    }
  } else {
    for (let t = Math.ceil(temperatureMinC / 10) * 10; t <= temperatureMaxC; t += 10) {
      temperatureTicks.push({ temperatureC: t, x: x(t), label: `${t}°` });
    }
  }

  const adiabats = buildAdiabats({
    dry: overlays.dryAdiabats,
    moist: overlays.moistAdiabats,
    floorM,
    topM,
    temperatureMinC,
    temperatureMaxC,
    seaLevelPressureHpa: hour.surface.seaLevelPressureHpa,
    x,
    y,
  });

  const buoyancy: SoundingBuoyancy | null =
    overlays.buoyancy && parcelNodes.length >= 2
      ? buildBuoyancyPolygons(temperatureNodes, parcelNodes, x, y)
      : null;

  let triggerMark: SoundingTriggerMark | null = null;
  if (triggerData !== null) {
    const targetM = Math.min(topM, Math.max(floorM, triggerData.targetAltitudeM));
    const topTempC = triggerData.temperatureC - DRY_ADIABATIC_LAPSE_C_PER_M * (targetM - floorM);
    const displayT = Math.round(convertTemperature(triggerData.temperatureC, units.temperature));
    const timeSuffix = triggerData.triggerAt
      ? ` · ${formatLocalClock(triggerData.triggerAt, timeZone)}`
      : "";
    const trigX = x(triggerData.temperatureC);
    const trigY = y(floorM);
    const trigTopX = x(topTempC);
    const trigTopY = y(targetM);
    const labelText = `Tc ${displayT}${temperatureUnitLabel(units.temperature)}${timeSuffix}`;
    const avoidSegments: Segment[] = [];
    for (const trace of traces) {
      for (let i = 0; i + 1 < trace.samples.length; i += 1) {
        avoidSegments.push({
          x1: trace.samples[i].x,
          y1: trace.samples[i].y,
          x2: trace.samples[i + 1].x,
          y2: trace.samples[i + 1].y,
        });
      }
    }
    const obstacles: LabelBox[] = [
      ...traces.map((trace) => ({
        x1: trace.label.chip.x1,
        x2: trace.label.x + Math.ceil(trace.label.text.length * TRACE_LABEL_CHAR_PX),
        y1: trace.label.y - 10,
        y2: trace.label.y + 3,
      })),
      ...markLabels.map((ml) => {
        const w = Math.ceil(ml.text.length * MARK_LABEL_CHAR_PX);
        return {
          x1: ml.anchor === "start" ? ml.x : ml.x - w,
          x2: ml.anchor === "start" ? ml.x + w : ml.x,
          y1: ml.y - 10,
          y2: ml.y + 3,
        };
      }),
      { x1: trigX - 5, x2: trigX + 5, y1: trigY - 6, y2: trigY + 3 },
    ];
    const labelPlacement = solveTriggerLabel(
      {
        markerX: trigX,
        markerY: trigY,
        widthPx: Math.ceil(labelText.length * TRIGGER_LABEL_CHAR_PX),
      },
      obstacles,
      {
        plotLeft,
        plotRight: plotLeft + plotWidth,
        plotTop,
        plotBottom: plotTop + plotHeight,
        rowHeightPx: TRACE_LABEL_ROW_H,
        baseOffsetPx: TRACE_LABEL_BASE_OFFSET,
        avoidSegments,
        softSegments: [{ x1: trigX, y1: trigY, x2: trigTopX, y2: trigTopY }],
      },
    );
    triggerMark = {
      ...triggerData,
      x: trigX,
      y: trigY,
      path: `M${short(trigX)} ${short(trigY)}L${short(trigTopX)} ${short(trigTopY)}`,
      label: labelText,
      labelPlacement,
    };
  }

  const columnTopM = levels.length > 0 ? levels[levels.length - 1].heightM : floorM;
  const capNote =
    levels.length > 0
      ? `${levelCount} published ${levelCount === 1 ? "level" : "levels"} · top of column ${formatAltitude(columnTopM, units.altitude)}`
      : "no published levels this hour — surface only";

  const surfaceWind = windToComponents(hour.surface.windSpeedMps, hour.surface.windDirectionDeg);
  const levelWinds = levels.map((level) =>
    windToComponents(level.windSpeedMps, level.windDirectionDeg),
  );

  const scene: SoundingScene = {
    width,
    height,
    ariaLabel:
      `Sounding for ${profile.site.name}, model ${profile.model}, ${shortInstant(hour.validAt)}: ` +
      "temperature, dew point, and a lifted parcel over the flyable band, with a wind-barb ladder " +
      "and derived-height marks. Dots mark the model's published levels, ending at the model's " +
      "highest published level rather than a full skew-T.",
    validAt: hour.validAt,
    scales: {
      plotLeft,
      plotTop,
      plotWidth,
      plotHeight,
      floorM,
      topM,
      temperatureMinC,
      temperatureMaxC,
      barbX,
      surfaceWindY,
    },
    axes: { altitude: altitudeTicks, pressureAltitude, temperature: temperatureTicks },
    adiabats,
    buoyancy,
    triggerTemperature: triggerMark,
    traces,
    marks,
    markLabels,
    barbs,
    lcl,
    selection: null,
    units,
    levelCount,
    capNote,
    sampling: {
      temperatureC: temperatureNodes,
      dewPointC: dewPointNodes,
      windU: [
        { altitudeM: floorM, value: surfaceWind.uMps },
        ...levels.map((level, index) => ({
          altitudeM: level.heightM,
          value: levelWinds[index].uMps,
        })),
      ],
      windV: [
        { altitudeM: floorM, value: surfaceWind.vMps },
        ...levels.map((level, index) => ({
          altitudeM: level.heightM,
          value: levelWinds[index].vMps,
        })),
      ],
      parcelTempC: parcelNodes,
      buoyancyC:
        ascent === null
          ? []
          : ascent.levels.map((sample) => ({
              altitudeM: sample.heightM,
              value: sample.buoyancyC,
            })),
    },
  };
  if (options.selection != null) {
    scene.selection = resolveSoundingSelection(scene, options.selection);
  }
  return scene;
}
