import { buoyancyShearRatio, surfaceToBoundaryLayerShearMps } from "../derive/index.js";
import {
  convertPressure,
  convertSpeed,
  pressureUnitLabel,
  resolveDisplayUnits,
  type DisplayUnits,
} from "../units.js";
import { bandPath, pointPath, sampledPath, short, type PlotPoint } from "./path.js";
import { capeCappedHour, type Band, type ResolvedHour } from "./resolve.js";
import type { CapeClassThresholds, MetricStrip, OverlayName, StripCell } from "./types.js";

/**
 * The haze tint's one scale: AOT 3 (heavy smoke) tints a cell fully
 * opaque; the forecast smoke strip and the measured AOT strip share it,
 * which is what lets the key explain both with one chip.
 */
function hazeTintOpacity(aot: number): number {
  return Number(Math.min(1, aot / 3).toFixed(2));
}

export const METRIC_TOP = 20;
export const METRIC_BAND_HEIGHT = 25;
export const METRIC_BAND_GAP = 5;

/** The horizontal frame both strip passes share. */
export interface StripGeometry {
  marginLeft: number;
  columnWidth: number;
  plotWidth: number;
}

/** Layout-independent strip cell metadata; x and width are assigned during layoutStrips. */
export interface StripCellData {
  className: string;
  opacity?: number;
}

export interface StripSpec {
  key: MetricStrip["key"];
  label: string;
  unit: string;
  values: Array<number | null>;
  bands: Array<Band>;
  minimum: number;
  maximum: number;
  cells?: Array<StripCellData | null>;
  /** Native-cadence measurements as fractional column offsets, gaps as nulls; present, the line draws from these instead of the hourly `values`, and lone samples surface as dots. */
  samples?: ReadonlyArray<{ columnOffset: number; value: number } | null>;
  /** Published-but-qualified measurements (nonzero provider DQF where the strip's policy keeps them off the line); each renders as a dimmed dot, never joined. */
  degradedSamples?: ReadonlyArray<{ columnOffset: number; value: number }>;
  /** Fractional column offset of the newest measured instant; the region beyond it is not-yet-measured and renders as pending. Null when measurement covers the window. */
  measuredTo?: number | null;
  /** Row cells without geometry; tops and x/width are assigned during layout. */
  rows?: Array<{ label: string; cells: Array<StripCellData | null> }>;
  /** MetricStrip.provenance; absent means "model". */
  provenance?: MetricStrip["provenance"];
  /** MetricStrip.sourceLabel — the inline provenance statement. */
  sourceLabel?: string;
}

export const STRIP_DIVIDER_HEIGHT = 16;
export const STRIP_DIVIDER_LABEL = "other sources · outside this model's physics";

const PROVENANCE_RANK: Record<MetricStrip["provenance"], number> = {
  model: 0,
  crossModel: 1,
  measurement: 2,
};

/** Model strips first (original order), then the foreign zone. */
export function orderStripSpecs(specs: StripSpec[]): StripSpec[] {
  return [...specs].sort(
    (a, b) => PROVENANCE_RANK[a.provenance ?? "model"] - PROVENANCE_RANK[b.provenance ?? "model"],
  );
}

/** True when the spec renders below the provenance divider. */
export function isForeignStrip(spec: { provenance?: MetricStrip["provenance"] }): boolean {
  return (spec.provenance ?? "model") !== "model";
}

const finite = (values: Array<number | null>) =>
  values.filter((value): value is number => value != null && Number.isFinite(value));

const sampleValues = (
  samples: ReadonlyArray<{ columnOffset: number; value: number } | null> | undefined,
) => (samples ?? []).flatMap((sample) => (sample === null ? [] : [sample.value]));

export function buildStripSpecs(args: {
  hours: ResolvedHour[];
  overlays: Record<OverlayName, boolean>;
  capeClasses: CapeClassThresholds;
  /** Model elevation (MSL) — the B/S shear column's surface height. */
  floorM: number;
  /** Per-rendered-hour smoke (profile block or joined document), scene.ts's
      join; index-aligned with `hours`. Absent/all-null draws no strip. */
  smokeSeries?: ReadonlyArray<{ surfaceUgm3: number; aot: number | null } | null>;
  /** The smoke strip's provenance statement. */
  smokeStripSource?: { provenance: MetricStrip["provenance"]; sourceLabel?: string };
  /** The Sun strip's inline provenance statement. */
  observationSourceLabel?: string;
  /** Per-rendered-hour measured irradiance, index-aligned with `hours`; feeds the dimming cells. Without `observationSamples`, absent/all-null draws no strip. */
  observationSeries?: ReadonlyArray<{ wm2: number; transmittance: number | null } | null>;
  /** Native-cadence measured irradiance (StripSpec.samples shape); present, the Sun line draws from these. */
  observationSamples?: ReadonlyArray<{ columnOffset: number; value: number } | null>;
  /** Degraded measured irradiance (StripSpec.degradedSamples shape): DSR's binary DQF-1 retrievals, drawn as dimmed dots off the line. */
  observationDegradedSamples?: ReadonlyArray<{ columnOffset: number; value: number }>;
  /** The Sun strip's newest measured instant as a column offset (StripSpec.measuredTo). */
  observationMeasuredTo?: number | null;
  /** The AOT strip's inline provenance statement. */
  aotObservationSourceLabel?: string;
  /** Per-rendered-hour measured optical thickness, index-aligned with `hours`; feeds the haze cells. Without `aotObservationSamples`, absent/all-null draws no strip. */
  aotObservationSeries?: ReadonlyArray<{ aot: number } | null>;
  /** Native-cadence measured optical thickness (StripSpec.samples shape); present, the AOT line draws from these. */
  aotObservationSamples?: ReadonlyArray<{ columnOffset: number; value: number } | null>;
  /** The AOT strip's newest measured instant as a column offset (StripSpec.measuredTo). */
  aotObservationMeasuredTo?: number | null;
  /** Display units for pressure (kPa/hPa) and vertical velocity (m/s or kt). */
  units?: DisplayUnits;
}): StripSpec[] {
  const {
    hours,
    overlays,
    capeClasses,
    floorM,
    smokeSeries,
    observationSeries,
    observationSamples,
    observationDegradedSamples,
    observationMeasuredTo,
    aotObservationSeries,
    aotObservationSamples,
    aotObservationMeasuredTo,
    smokeStripSource,
    observationSourceLabel,
    aotObservationSourceLabel,
  } = args;
  const units = resolveDisplayUnits(args.units);
  const stripSpecs: StripSpec[] = [];

  if (overlays.pressure) {
    const pUnit = units.pressure;
    const values = hours.map((hour) => convertPressure(hour.surface.seaLevelPressureHpa, pUnit));
    const scaleStep = pUnit === "kPa" ? 10 : 1;
    stripSpecs.push({
      key: "pressure",
      label: "Pressure",
      unit: pressureUnitLabel(pUnit),
      values,
      bands: hours.map((hour) =>
        hour.bands.seaLevelPressureHpa
          ? {
              p25: convertPressure(hour.bands.seaLevelPressureHpa.p25, pUnit),
              p75: convertPressure(hour.bands.seaLevelPressureHpa.p75, pUnit),
            }
          : null,
      ),
      minimum: Math.floor(Math.min(...finite(values)) * scaleStep) / scaleStep,
      maximum: Math.ceil(Math.max(...finite(values)) * scaleStep) / scaleStep,
    });
  }
  if (overlays.precipitation) {
    const precip = hours.map((hour) => hour.surface.precipitationMmHr);
    stripSpecs.push({
      key: "precipitation",
      label: "Precip",
      unit: "mm/h",
      values: precip,
      bands: hours.map((hour) => hour.bands.precipitationMmHr),
      minimum: 0,
      maximum: Math.max(0.5, ...finite(precip)),
    });
  }
  if (overlays.clouds) {
    stripSpecs.push({
      key: "cloudCover",
      label: "Cloud",
      unit: "%",
      values: hours.map((hour) => hour.surface.cloudCoverPercent),
      bands: hours.map((hour) => hour.bands.cloudCoverPercent),
      minimum: 0,
      maximum: 100,
    });
  }
  if (overlays.cloudLayers) {
    const layerRows = [
      { label: "H", values: hours.map((hour) => hour.surface.highCloudPercent) },
      { label: "M", values: hours.map((hour) => hour.surface.midCloudPercent) },
      { label: "L", values: hours.map((hour) => hour.surface.lowCloudPercent) },
    ].filter((row) => row.values.some((value) => value != null));
    if (layerRows.length > 0) {
      stripSpecs.push({
        key: "cloudLayers",
        label: "Layers",
        unit: "%",
        values: hours.map(() => null),
        bands: hours.map(() => null),
        minimum: 0,
        maximum: 100,
        rows: layerRows.map((row) => ({
          label: row.label,
          cells: row.values.map((value) =>
            value == null
              ? null
              : {
                  className: "meteo-gram-cloud-cell",
                  opacity: Number((Math.min(100, Math.max(0, value)) / 100).toFixed(2)),
                },
          ),
        })),
      });
    }
  }
  if (overlays.smoke && smokeSeries && smokeSeries.some((entry) => entry !== null)) {
    const surface = smokeSeries.map((entry) => (entry === null ? null : entry.surfaceUgm3));
    stripSpecs.push({
      ...(smokeStripSource ?? {}),
      key: "smoke",
      label: "Smoke",
      unit: "µg/m³",
      values: surface,
      bands: smokeSeries.map(() => null),
      minimum: 0,
      maximum: Math.max(50, ...finite(surface)),
      cells: smokeSeries.map((entry) =>
        entry === null || entry.aot === null || entry.aot <= 0
          ? null
          : {
              className: "meteo-gram-smoke-cell",
              opacity: hazeTintOpacity(entry.aot),
            },
      ),
    });
  }
  if (
    overlays.observedIrradiance &&
    observationSeries &&
    (observationSamples !== undefined || observationSeries.some((entry) => entry !== null))
  ) {
    const measured = observationSeries.map((entry) => (entry === null ? null : entry.wm2));
    stripSpecs.push({
      provenance: "measurement",
      ...(observationSourceLabel ? { sourceLabel: observationSourceLabel } : {}),
      key: "observedIrradiance",
      label: "Sun",
      unit: "W/m²",
      values: measured,
      ...(observationSamples ? { samples: observationSamples } : {}),
      ...(observationDegradedSamples && observationDegradedSamples.length > 0
        ? { degradedSamples: observationDegradedSamples }
        : {}),
      measuredTo: observationMeasuredTo ?? null,
      bands: observationSeries.map(() => null),
      minimum: 0,
      maximum: Math.max(
        800,
        ...finite(measured),
        ...sampleValues(observationSamples),
        ...(observationDegradedSamples ?? []).map((sample) => sample.value),
      ),
      cells: observationSeries.map((entry) =>
        entry === null || entry.transmittance === null || entry.transmittance >= 1
          ? null
          : {
              className: "meteo-gram-dim-cell",
              opacity: Number(Math.min(1, 1 - entry.transmittance).toFixed(2)),
            },
      ),
    });
  }
  if (
    overlays.observedAot &&
    aotObservationSeries &&
    (aotObservationSamples !== undefined || aotObservationSeries.some((entry) => entry !== null))
  ) {
    const measuredAot = aotObservationSeries.map((entry) => (entry === null ? null : entry.aot));
    stripSpecs.push({
      provenance: "measurement",
      ...(aotObservationSourceLabel ? { sourceLabel: aotObservationSourceLabel } : {}),
      key: "observedAot",
      label: "AOT",
      unit: "550 nm",
      values: measuredAot,
      ...(aotObservationSamples ? { samples: aotObservationSamples } : {}),
      measuredTo: aotObservationMeasuredTo ?? null,
      bands: aotObservationSeries.map(() => null),
      minimum: 0,
      maximum: Math.max(3, ...finite(measuredAot), ...sampleValues(aotObservationSamples)),
      cells: aotObservationSeries.map((entry) =>
        entry === null || entry.aot <= 0
          ? null
          : {
              className: "meteo-gram-smoke-cell",
              opacity: hazeTintOpacity(entry.aot),
            },
      ),
    });
  }
  if (overlays.thermalStrength) {
    const useKt = units.speed === "kt";
    const wStar = hours.map((hour) =>
      useKt ? convertSpeed(hour.derived.thermalVelocityMps, "kt") : hour.derived.thermalVelocityMps,
    );
    stripSpecs.push({
      key: "thermalStrength",
      label: "w*",
      unit: useKt ? "kt" : "m/s",
      values: wStar,
      bands: hours.map((hour) =>
        hour.bands.thermalVelocityMps
          ? useKt
            ? {
                p25: convertSpeed(hour.bands.thermalVelocityMps.p25, "kt"),
                p75: convertSpeed(hour.bands.thermalVelocityMps.p75, "kt"),
              }
            : hour.bands.thermalVelocityMps
          : null,
      ),
      minimum: 0,
      maximum: Math.max(useKt ? 6 : 3, ...finite(wStar)),
    });
  }
  if (overlays.cape) {
    const capeValues = hours.map((hour) => hour.surface.capeJkg);
    if (capeValues.some((value) => value != null)) {
      stripSpecs.push({
        key: "cape",
        label: "CAPE",
        unit: "J/kg",
        values: capeValues,
        bands: hours.map((hour) => hour.bands.capeJkg),
        minimum: 0,
        maximum: Math.max(capeClasses.severeJkg, ...finite(capeValues)),
        cells: hours.map((hour) => {
          const cape = hour.surface.capeJkg;
          if (cape == null) return null;
          const riskClass =
            cape < capeClasses.watchJkg
              ? "meteo-gram-cape-calm"
              : cape < capeClasses.riskJkg
                ? "meteo-gram-cape-watch"
                : cape < capeClasses.severeJkg
                  ? "meteo-gram-cape-risk"
                  : "meteo-gram-cape-severe";
          const capped = capeCappedHour(hour.surface, capeClasses.cappedCinJkg) === true;
          return {
            className: capped ? `${riskClass} meteo-gram-cape-capped` : riskClass,
          };
        }),
      });
    }
  }
  if (overlays.buoyancyShear) {
    const perHour = hours.map((hour) => {
      const shear = surfaceToBoundaryLayerShearMps({
        surfaceWind: hour.surface,
        modelElevationM: floorM,
        boundaryLayerTopM: hour.derived.boundaryLayerTopM,
        levels: hour.levels,
      });
      if (shear === null) return { ratio: null, unopposed: false };
      const ratio = buoyancyShearRatio(hour.derived.thermalVelocityMps, shear);
      if (ratio === Number.POSITIVE_INFINITY) return { ratio: null, unopposed: true };
      return { ratio: ratio !== null && Number.isFinite(ratio) ? ratio : null, unopposed: false };
    });
    const ratios = perHour.map((entry) => entry.ratio);
    const spec: StripSpec = {
      key: "buoyancyShear",
      label: "B/S",
      unit: "ratio",
      values: ratios,
      bands: hours.map(() => null),
      minimum: 0,
      maximum: Math.max(5, ...finite(ratios)),
    };
    if (perHour.some((entry) => entry.unopposed)) {
      spec.cells = perHour.map((entry) =>
        entry.unopposed
          ? {
              className: "meteo-gram-bs-unopposed",
            }
          : null,
      );
    }
    stripSpecs.push(spec);
  }

  return orderStripSpecs(stripSpecs);
}

/** One authority for strip tops, the provenance divider, and stack height. */
export function stripStackGeometry(
  specs: ReadonlyArray<{ provenance?: MetricStrip["provenance"] }>,
): { tops: number[]; dividerY: number | null; height: number } {
  const tops: number[] = [];
  let cursor = METRIC_TOP;
  let dividerY: number | null = null;
  for (const spec of specs) {
    if (dividerY === null && isForeignStrip(spec)) {
      dividerY = cursor + STRIP_DIVIDER_HEIGHT / 2;
      cursor += STRIP_DIVIDER_HEIGHT;
    }
    tops.push(cursor);
    cursor += METRIC_BAND_HEIGHT + METRIC_BAND_GAP;
  }
  return { tops, dividerY, height: cursor };
}

export function layoutStrips(
  stripSpecs: StripSpec[],
  args: {
    geometry: StripGeometry;
    /** Display-label overrides (MeteogramOptions.stripLabels); keys stay identity. */
    stripLabels?: Partial<Record<MetricStrip["key"], string>>;
  },
): MetricStrip[] {
  const { marginLeft, columnWidth, plotWidth } = args.geometry;
  const xCenter = (index: number) => marginLeft + index * columnWidth + columnWidth / 2;

  const geometry = stripStackGeometry(stripSpecs);
  return stripSpecs.map((spec, stripIndex) => {
    const top = geometry.tops[stripIndex];
    const bottom = top + METRIC_BAND_HEIGHT;
    const range = Math.max(0.001, spec.maximum - spec.minimum);
    const yOf = (value: number) => {
      const fraction = Math.min(1, Math.max(0, (value - spec.minimum) / range));
      return bottom - fraction * METRIC_BAND_HEIGHT;
    };
    const centred: Array<PlotPoint | null> = spec.values.map((value, index) =>
      value == null || !Number.isFinite(value) ? null : { x: xCenter(index), y: yOf(value) },
    );
    // A measured line draws every sample where its instant falls and stops
    // at the data: no extension to the plot edges (that would fabricate
    // measurements) and lone samples become dots instead of vanishing as
    // bare movetos.
    const sampled = spec.samples
      ? sampledPath(
          spec.samples.map((sample) =>
            sample === null ? null : { x: xCenter(sample.columnOffset), y: yOf(sample.value) },
          ),
        )
      : null;
    const first = centred[0];
    const last = centred[centred.length - 1];
    const points: Array<PlotPoint | null> = [
      ...(first ? [{ x: marginLeft, y: first.y }] : []),
      ...centred,
      ...(last ? [{ x: marginLeft + plotWidth, y: last.y }] : []),
    ];
    const linePath = sampled ? sampled.path : pointPath(points);
    const complete = spec.samples === undefined && centred.every((point) => point !== null);
    const areaPath =
      complete && centred.length > 0
        ? `${linePath} L${(marginLeft + plotWidth).toFixed(2)},${bottom} L${marginLeft.toFixed(2)},${bottom} Z`
        : "";
    const plotRight = marginLeft + plotWidth;
    const measuredToX =
      spec.measuredTo == null
        ? null
        : Math.min(plotRight, Math.max(marginLeft, xCenter(spec.measuredTo)));
    const bandPoints = spec.bands.map((entry, index) =>
      entry === null ? null : { x: xCenter(index), yLow: yOf(entry.p25), yHigh: yOf(entry.p75) },
    );
    const firstBand = bandPoints[0];
    const lastBand = bandPoints[bandPoints.length - 1];
    const band = bandPath([
      ...(firstBand ? [{ ...firstBand, x: marginLeft }] : []),
      ...bandPoints,
      ...(lastBand ? [{ ...lastBand, x: marginLeft + plotWidth }] : []),
    ]);
    const strip: MetricStrip = {
      provenance: spec.provenance ?? "model",
      ...(spec.sourceLabel ? { sourceLabel: spec.sourceLabel } : {}),
      key: spec.key,
      className: `meteo-gram-strip-${spec.key}`,
      label: args.stripLabels?.[spec.key] ?? spec.label,
      unit: spec.unit,
      top,
      height: METRIC_BAND_HEIGHT,
      minimum: spec.minimum,
      maximum: spec.maximum,
      values: spec.values,
      linePath,
      areaPath,
      bandPath: band === "" ? null : band,
    };
    if (sampled && sampled.dots.length > 0) {
      strip.dots = sampled.dots.map((dot) => ({ x: short(dot.x), y: short(dot.y) }));
    }
    if (spec.degradedSamples && spec.degradedSamples.length > 0) {
      strip.degradedDots = spec.degradedSamples.map((sample) => ({
        x: short(xCenter(sample.columnOffset)),
        y: short(yOf(sample.value)),
      }));
    }
    if (measuredToX !== null && plotRight - measuredToX > 0.5) {
      strip.measuredToX = short(measuredToX);
    }
    const placeCells = (cells: ReadonlyArray<StripCellData | null>): Array<StripCell | null> =>
      cells.map((cell, index) =>
        cell === null
          ? null
          : {
              x: marginLeft + index * columnWidth,
              width: columnWidth,
              className: cell.className,
              ...(cell.opacity !== undefined ? { opacity: cell.opacity } : {}),
            },
      );
    if (spec.cells) strip.cells = placeCells(spec.cells);
    if (spec.rows) {
      const rowHeight = METRIC_BAND_HEIGHT / spec.rows.length;
      strip.rows = spec.rows.map((row, rowIndex) => ({
        label: row.label,
        top: top + rowIndex * rowHeight,
        height: rowHeight,
        cells: placeCells(row.cells),
      }));
    }
    return strip;
  });
}
