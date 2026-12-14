import type { DirectionArc } from "@azohra/meteo.core";
import type { ModelCapabilities, ObservationDocument, SmokeDocument } from "../contract.js";
import type { ObservedStationSeries } from "../observations.js";
import type { DisplayUnits, ResolvedDisplayUnits } from "../units.js";
import type { FieldNode } from "./field.js";

/** Overlay toggles; each overlay contributes scene elements, and the default set reproduces the reference Meteogram. */
export type OverlayName =
  | "temperature"
  | "wind"
  | "clouds"
  | "thermalStrength"
  | "stability"
  | "thermalIndex"
  | "windShear"
  | "buoyancyShear"
  | "dewPoint"
  | "relativeHumidity"
  | "verticalVelocity"
  | "cape"
  | "gusts"
  | "pblHeight"
  | "cloudLayers"
  | "smoke"
  | "observedIrradiance"
  | "observedAot"
  | "stationObservations"
  | "pressure"
  | "precipitation"
  | "boundaryLayerTop"
  | "cloudBase"
  | "usableLiftTop"
  | "launch"
  | "selectedHour"
  | "surfaceTemperature";

export const DEFAULT_OVERLAYS: Readonly<Record<OverlayName, boolean>> = {
  temperature: true,
  wind: true,
  clouds: true,
  thermalStrength: true,
  stability: true,
  thermalIndex: false,
  windShear: false,
  buoyancyShear: false,
  dewPoint: false,
  relativeHumidity: false,
  verticalVelocity: false,
  cape: true,
  gusts: true,
  pblHeight: true,
  cloudLayers: true,
  smoke: true,
  observedIrradiance: true,
  observedAot: true,
  stationObservations: true,
  pressure: true,
  precipitation: true,
  boundaryLayerTop: true,
  cloudBase: true,
  usableLiftTop: true,
  launch: true,
  selectedHour: true,
  surfaceTemperature: true,
};

/** Class boundaries for the CAPE overdevelopment-risk strip. */
export interface CapeClassThresholds {
  /** Lower bound of the watch class, J/kg. */
  watchJkg: number;
  /** Lower bound of the risk class, J/kg. */
  riskJkg: number;
  /** Lower bound of the severe class, J/kg — also the strip's minimum axis maximum. */
  severeJkg: number;
  /** CIN (J/kg, <= 0) at or below which the hour's cell dims as capped. */
  cappedCinJkg: number;
}

/** Default renderer classes for the CAPE strip; presentation classes, not operational thresholds, replaceable via `options.capeClasses`. */
export const DEFAULT_CAPE_CLASSES: Readonly<CapeClassThresholds> = {
  watchJkg: 300,
  riskJkg: 800,
  severeJkg: 1500,
  cappedCinJkg: -50,
};

/**
 * Data-layer Meteogram options: everything that drives atmospheric calculations,
 * observation/smoke joins, altitude domain, field grids, and series derivations.
 * Independent of viewport width, height, barb density, and pointer selection.
 */
export interface MeteogramDataOptions {
  /** IANA timezone for hour-tick labels and day windowing. */
  timeZone: string;
  /** Hours to render, by index into `profile.hours`; defaults to every hour and wins over `hours` when both are given. */
  hourIndices?: readonly number[];
  /** Hours to render: hour objects matched back to the profile by `validAt` (unmatched hours are ignored), or `{ timeZone, dateKey, includeNightHours? }` for one local calendar day (daylight window by default unless `includeNightHours` is true). */
  hours?:
    | ReadonlyArray<{ validAt: string }>
    | { timeZone: string; dateKey: string; includeNightHours?: boolean };
  overlays?: Partial<Record<OverlayName, boolean>>;
  /** The launch to draw over this render — a render input, not a document field; absent, no marker draws. */
  launch?: { name?: string; elevationM: number } | null;
  /** A smoke document for the same site, joined per hour by validAt; the profile's own smoke block wins where both exist. */
  smoke?: SmokeDocument | null;
  /** Render the smoke-adjusted alternate view (w* derated by slant-path smoke transmittance, lift envelope re-derived); no-ops with no smoke data, a smoke-aware profile, or an unchanged picture. */
  smokeAdjusted?: boolean;
  /** A site's observation document: the measured "Sun" strip draws every sample at the product's native cadence, and the hourly nearest-instant join feeds the dimming cells and pointer packets. */
  observations?: ObservationDocument | null;
  /** A site's measured-AOT observation document: the measured "AOT" strip draws every sample at the product's native cadence, and the hourly nearest-instant join feeds the haze cells and pointer packets. */
  aotObservations?: ObservationDocument | null;
  /** Live or historical surface weather-station observations overlaid directly against the forecast timeline (structurally satisfied by `@azohra/meteo.station`'s `Station` / `StationHistory` or plain `{ points }`). */
  stationObservations?: ObservedStationSeries | null;
  /** Largest gap between consecutive measurements the measured lines bridge, minutes; a wider gap (a retrieval outage, night) breaks the line rather than interpolating across it. TRIAL default `DEFAULT_MEASUREMENT_GAP_MINUTES` (45). */
  measurementGapMinutes?: number;
  /** 1-2-1 smoothing on the cloud-base and usable-lift series; default true. */
  smooth?: boolean;
  /** Class boundaries for the CAPE strip; defaults to `DEFAULT_CAPE_CLASSES`. */
  capeClasses?: CapeClassThresholds;
  /** Pilot sink rate (m/s): recomputes the usable-lift-top series per hour instead of reading the published value; a deliberate no-op on ensemble documents. */
  sinkRateMps?: number;
  /** The model's declared capabilities (the `models.json` catalogue entry's `capabilities`); today this feeds only the omega honesty gate — the verticalVelocity field is suppressed when fewer than 3 declared omega levels sit inside the altitude window. Absent, no gate applies: the scene cannot know what was declared. */
  capabilities?: ModelCapabilities;
  /** Acceptable launch-wind arcs as meteorological FROM bearings, degrees; an arc may wrap 360 (`{ fromDeg: 315, toDeg: 45 }`). A judgment parameter with no default: omit (or pass no arcs) and no wind-window marks draw. */
  launchWindows?: ReadonlyArray<LaunchWindowArc>;
  /** Configurable display units for axes, strips, gusts, isotherms, and barbs; defaults preserve existing metric output (`kmh`, `m`, `C`, `kPa`). */
  units?: DisplayUnits;
}

/**
 * Layout and selection options: cheap geometry and presentation choices that
 * project an already-prepared `MeteogramDataModel` into a `MeteogramScene`
 * without re-running atmospheric derivations or marching squares.
 */
export interface MeteogramLayoutOptions {
  /** Column width in px per hour. Default 44. */
  columnWidthPx?: number;
  /** Target total scene width in px; the column width is derived from it after windowing, and it wins over `columnWidthPx`. */
  widthPx?: number;
  /** Lower bound on the resolved column pitch, px; wins over a `widthPx` fit and over `maxColumnWidthPx`. */
  minColumnWidthPx?: number;
  /** Upper bound on the resolved column pitch, px. */
  maxColumnWidthPx?: number;
  /** Fit as if the window had at least this many columns; only the `widthPx` fit reads it. Default 1. */
  fitMinColumns?: number;
  /** Height of the time-height profile panel in px. Default 290. */
  plotHeightPx?: number;
  /** Target total scene height in px; the plot-panel height is solved from the scene's own strip-stack and label geometry so `scene.height` equals the target exactly, and it wins over `plotHeightPx` — the total is the statement of intent, exactly as `widthPx` wins over `columnWidthPx`. The panel never solves below 1 px, so a target smaller than the fixed chrome overflows rather than inverting. */
  svgHeightPx?: number;
  /** Hour-tick label convention: `"24h"` (default), `"12h"`, or a function of (`validAt`, display `timeZone`). */
  hourLabel?: "24h" | "12h" | ((validAt: string, timeZone: string) => string);
  /** Wind-barb hour stride; `"auto"` (default) widens only when the column pitch cannot cover the glyph footprint. */
  barbStride?: number | "auto";
  /** Minimum vertical clearance in px between barbs in one hour's column; surface and topmost barbs always draw. Default 24 × the resolved barb scale. */
  barbMinGapPx?: number;
  /** Barb glyph scale; default follows the column pitch (0.85 at 44px columns, growing to 1.0 at 66px). */
  barbScale?: number;
  /** Marker trains along the derived-height lines: a glyph every n hours, anchored on the selected hour; absent, one glyph at the selected hour. */
  markerStride?: {
    cloudBase?: number | MarkerTrainStride;
    usableLiftTop?: number | MarkerTrainStride;
  };
  /** Display-label overrides per strip key; voice only — the strip's `key` remains the identity. */
  stripLabels?: Partial<Record<MetricStrip["key"], string>>;
  /** The consumer's selection to resolve and draw: `hourIndex` clamps into the window, `altitudeM` snaps to the hour's nearest drawn barb. */
  selection?: { hourIndex: number; altitudeM?: number | null } | null;
}

export interface MeteogramOptions extends MeteogramDataOptions, MeteogramLayoutOptions {}

/** One acceptable launch-wind arc, meteorological FROM bearings in degrees; `fromDeg > toDeg` wraps through north ({ fromDeg: 315, toDeg: 45 } spans NW through NE). The shape is core's `DirectionArc`. */
export type LaunchWindowArc = DirectionArc;

/** One hour's surface-wind verdict against the consumer's launch windows, drawn in the marker row above the hour labels. */
export interface WindWindowMark {
  /** Rendered hour index (into `hourValidAts`). */
  hourIndex: number;
  /** Column-centre x, matching the hour tick. */
  x: number;
  /** Whether the hour's surface p50 wind direction falls inside any supplied arc. */
  inWindow: boolean;
}

/** A field layer the scene declined to draw, and why — absence over a plausible-but-wrong picture. */
export interface SuppressedLayer {
  key: FieldLayer["key"];
  /** Plain words a consumer can surface verbatim. */
  reason: string;
}

export interface SceneScales {
  plotLeft: number;
  plotTop: number;
  plotWidth: number;
  plotHeight: number;
  columnWidth: number;
  /** The y where the metric-strip stack begins. */
  stripTop: number;
  /** Altitude domain: floor (model elevation) to padded column top, metres. */
  floorM: number;
  topM: number;
  hourCount: number;
  /** The y the surface wind barbs are placed at — half a glyph height above the plot floor, not y(floorM). */
  surfaceWindY: number;
  /** Baseline y of the hour-tick labels; sits lower when the wind-window marker row is drawn between the plot floor and the labels. */
  hourLabelY: number;
}

export interface AltitudeTick {
  altitudeM: number;
  y: number;
  labelMetres: string;
  labelFeet: string;
}

/** Median published height per pressure level (null = model elevation row). */
export interface PressureAltitudeTick {
  altitudeM: number;
  y: number;
  pressureHpa: number | null;
}

export interface HourTick {
  index: number;
  x: number;
  label: string;
  gridline: boolean;
}

/** One classed hour cell inside a strip. */
export interface StripCell {
  x: number;
  width: number;
  className: string;
  /** Data-driven opacity (cloud-layer fraction); classed cells omit it. */
  opacity?: number;
}

/** A stacked sub-row of a strip (the cloud-layer strip's high/mid/low). */
export interface StripRow {
  /** One-letter row tag rendered at the strip's right edge ("H"/"M"/"L"). */
  label: string;
  top: number;
  height: number;
  cells: ReadonlyArray<StripCell | null>;
}

export interface MetricStrip {
  key:
    | "pressure"
    | "precipitation"
    | "cloudCover"
    | "cloudLayers"
    | "cape"
    | "thermalStrength"
    | "buoyancyShear"
    | "smoke"
    | "observedIrradiance"
    | "observedAot";
  className: string;
  label: string;
  unit: string;
  top: number;
  height: number;
  minimum: number;
  maximum: number;
  values: ReadonlyArray<number | null>;
  linePath: string;
  areaPath: string;
  /** p25-p75 envelope where the source position is an ensemble value. */
  bandPath: string | null;
  /** Lone measured samples a stroked path cannot show; renderers draw each as a small filled circle classed `${className}-dot`. */
  dots?: ReadonlyArray<{ x: number; y: number }>;
  /** Published-but-qualified measurements the strip's policy keeps off the line (a nonzero provider DQF); renderers draw each as a dimmed circle classed `${className}-degraded-dot` — indicative, never joined. */
  degradedDots?: ReadonlyArray<{ x: number; y: number }>;
  /** Measurement strips: the x of the newest measured instant. The region from here to the plot's right edge is not-yet-measured and renders as a pending tint, distinct from a data gap. Absent when measurement covers the window. */
  measuredToX?: number;
  /** Full-height classed cells drawn behind the line (CAPE risk classes). */
  cells?: ReadonlyArray<StripCell | null>;
  /** Stacked sub-rows (cloud layers); such strips draw no line. */
  rows?: ReadonlyArray<StripRow>;
  /** Whose data this strip draws; "crossModel" and "measurement" strips render below the provenance divider. */
  provenance: "model" | "crossModel" | "measurement";
  /** The inline provenance statement drawn inside the strip; absent on ordinary model strips. */
  sourceLabel?: string;
}

/** One classified field's iso-band paths, in banding order; each path must be filled with fill-rule "evenodd" to shade the area between its two threshold outlines. */
export interface FieldLayer {
  key:
    | "stability"
    | "clouds"
    | "thermalIndex"
    | "windShear"
    | "relativeHumidity"
    | "verticalVelocity";
  /** Class name -> path data, in stable class order. */
  paths: ReadonlyArray<{ className: string; path: string }>;
}

export interface SeriesElement {
  key:
    | "boundaryLayerTop"
    | "modelPblTop"
    | "cloudBase"
    | "usableLiftTop"
    | "isotherm"
    | "dewPointIsoline";
  className: string;
  path: string;
  /** p25-p75 envelope where the source position is an ensemble value. */
  bandPath: string | null;
  strokeWidth: number;
  dash: string | null;
}

export interface BarbPlacement {
  x: number;
  y: number;
  directionDeg: number;
  speedKmh: number;
  calm: boolean;
  shaftPath: string;
  pennantPaths: ReadonlyArray<string>;
  scale: number;
  /** Rendered hour index (into `hourValidAts`) the barb belongs to. */
  hourIndex: number;
  /** The wind reading's data altitude, metres MSL; the surface barb draws at `scales.surfaceWindY`, so its `y` and `yForAltitude(altitudeM)` deliberately differ. */
  altitudeM: number;
  /** True for the surface (10 m) barb — a level can sit at floor height. */
  surface: boolean;
}

/** The consumer-supplied selection resolved to scene geometry: tinted column, centre hairline, and the drawn barb the selection names. */
export interface SceneSelection {
  hourIndex: number;
  /** Column-left x; the column is `width` wide. */
  x: number;
  width: number;
  centerX: number;
  /** The strip-stack origin, matching the selected-hour highlight's span. */
  top: number;
  /** The plot floor. */
  bottom: number;
  /** The nearest drawn barb to the requested altitude; null when no altitude was named or the hour drew no barbs. */
  barb: { x: number; y: number; altitudeM: number; surface: boolean; scale: number } | null;
}

export interface SceneLabel {
  x: number;
  y: number;
  text: string;
  className: string;
  anchor: "start" | "middle" | "end";
}

export interface SceneMarker {
  kind: "wing" | "cloud";
  x: number;
  y: number;
  path: string;
  /** True on a wing whose hour also carries a cloud glyph at the same height — usable lift reached cloud base; `y` is tucked slightly below the cloud's. */
  atCloudBase?: boolean;
}

/** Per-hour gust readout drawn above the surface wind barb: "G<km/h>". */
export interface GustMark {
  x: number;
  y: number;
  speedKmh: number;
  label: string;
}

/** A marker train's step (see MeteogramOptions.markerStride). */
export interface MarkerTrainStride {
  /** Draw a glyph every this many hours along the line. */
  every: number;
}

/** Per-hour surface-temperature readout in the row under the hour labels: "<n>°". */
export interface SurfaceTemperatureMark {
  x: number;
  y: number;
  temperatureC: number;
  label: string;
}

/** One observed surface-station mark placed in the dedicated observed comparison lane. */
export interface StationObservationMark {
  observedAt: string;
  x: number;
  y: number;
  altitudeM: number;
  windSpeedMps: number | null;
  windSpeedKmh: number | null;
  windGustMps: number | null;
  windGustKmh: number | null;
  windDirectionDeg: number | null;
  temperatureC: number | null;
  /** Formatted observed mean/gust speed readout (e.g. "16/22" or "16"), or null when wind speed is absent. */
  windLabel?: string | null;
  /** Formatted observed temperature readout (e.g. "21°"), or null when temperature is absent. */
  tempLabel?: string | null;
  /** Observed wind barb geometry when wind speed is present (calm circle or rotated shaft/pennants). */
  barb: {
    calm: boolean;
    directionDeg: number;
    shaftPath: string;
    pennantPaths: ReadonlyArray<string>;
    scale: number;
  } | null;
}

/** Dedicated observed-comparison lane placed below the Meteogram plot, with explicit provenance. */
export interface StationOverlay {
  stationName: string;
  stationId: string | null;
  elevationM: number | null;
  lastObservedAt: string;
  provenanceLabel: string;
  /** Dedicated comparison-lane frame geometry below the forecast hour/temperature rows. */
  lane: {
    top: number;
    height: number;
    dividerY: number;
    unitLabel: string;
    windLabelY: number;
    tempLabelY: number;
  };
  marks: ReadonlyArray<StationObservationMark>;
}

/** Vertical node stacks per hour that hit-testing interpolates against. */
export interface HourSampling {
  validAt: string;
  temperatureC: ReadonlyArray<FieldNode>;
  dewPointC: ReadonlyArray<FieldNode>;
  lapseCPer1000Ft: ReadonlyArray<FieldNode>;
  thermalIndexC: ReadonlyArray<FieldNode>;
  relativeHumidityPercent: ReadonlyArray<FieldNode>;
  windU: ReadonlyArray<FieldNode>;
  windV: ReadonlyArray<FieldNode>;
  verticalVelocityPaS: ReadonlyArray<FieldNode>;
  /** The hour's smoke as the strip drew it (whole-column, not altitude-interpolated); null where none was drawn. */
  smoke: { surfaceUgm3: number; aot: number | null } | null;
  /** The hour's measured irradiance as the "Sun" strip drew it; transmittance is null near the horizon or when the retrieval is degraded, and `quality` is the provider's nonzero DQF (absent means best grade). */
  observation: { wm2: number; transmittance: number | null; quality?: number } | null;
  /** The hour's measured aerosol optical thickness as the "AOT" strip drew it; null where none was drawn; `quality` is the provider's nonzero DQF (absent means best grade). */
  aotObservation: { aot: number; quality?: number } | null;
  /** Nearest surface-station observation within 30 minutes of this hour; null when none was supplied or matched. */
  stationObservation: {
    observedAt: string;
    windSpeedMps: number | null;
    windGustMps: number | null;
    windDirectionDeg: number | null;
    temperatureC: number | null;
  } | null;
  /** Whether the hour's climb ends in cloud — the published usable-lift top reaches the published cloud base, the same relation the derive caps with; null when the hour has no usable-lift top (too weak to beat the sink rate, or no boundary layer), never false-by-default. */
  cloudCapped: boolean | null;
  /** The CAPE strip's CIN-cap fact — CIN at or below `capeClasses.cappedCinJkg`, exactly the dimmed-cell computation; null when the model publishes no CAPE or no CIN for the hour (absence is not "no cap"). */
  capeCapped: boolean | null;
}

export interface MeteogramScene {
  width: number;
  height: number;
  ariaLabel: string;
  scales: SceneScales;
  axes: {
    altitude: ReadonlyArray<AltitudeTick>;
    pressureAltitude: ReadonlyArray<PressureAltitudeTick>;
    hours: ReadonlyArray<HourTick>;
  };
  strips: ReadonlyArray<MetricStrip>;
  fields: ReadonlyArray<FieldLayer>;
  series: ReadonlyArray<SeriesElement>;
  barbs: ReadonlyArray<BarbPlacement>;
  gusts: ReadonlyArray<GustMark>;
  surfaceTemperatures: ReadonlyArray<SurfaceTemperatureMark>;
  labels: ReadonlyArray<SceneLabel>;
  markers: ReadonlyArray<SceneMarker>;
  /** The launch marker's resolved geometry; null when no launch was supplied, the overlay is off, or the elevation falls outside the altitude domain. */
  launch: { y: number; altitudeM: number; label: string } | null;
  /** Hour column highlighted as "the day's best" (max W*). */
  selectedHourIndex: number;
  /** The consumer-supplied selection resolved to geometry; null when the build supplied none. */
  selection: SceneSelection | null;
  /** The model and run the drawn smoke strip came from — possibly a cross-model join renderers must label; null when no smoke strip was drawn. */
  smokeSource: { model: string; referenceTime: string } | null;
  /** Present exactly when this scene is the smoke-adjusted alternate view; renderers must surface this label. Null on the base view, including a no-opped request. */
  smokeAdjustment: { smokeModel: string; smokeRun: string } | null;
  /** The observation dataset the measured "Sun" strip drew and its newest instant, which renderers must label; null when none was drawn. */
  observationSource: { model: string; lastObservedAt: string } | null;
  /** The AOD observation dataset the measured "AOT" strip drew and its newest instant, which renderers must label; null when none was drawn. */
  aotObservationSource: { model: string; lastObservedAt: string } | null;
  /** Overlaid live/historical weather-station marks and provenance; null when no station series matched the rendered window. */
  stationOverlay: StationOverlay | null;
  /** The provenance divider between the model's own strips and the beside-this-model zone; null when every drawn strip is the model's own. */
  stripDivider: { y: number; label: string } | null;
  /** Whether the serializer draws the selected-hour column highlight; `selectedHourIndex` stays computed either way. */
  highlightSelectedHour: boolean;
  /** The wind-window marker row: one mark per hour at the row's y, drawn above the hour labels; null when the build supplied no `launchWindows` arcs. */
  windWindow: { y: number; marks: ReadonlyArray<WindWindowMark> } | null;
  /** Field layers the scene declined to draw, and why (the omega honesty gate); the key never advertises a suppressed layer because `buildKeySpec` reads only `fields`. Empty when nothing was suppressed. */
  suppressed: ReadonlyArray<SuppressedLayer>;
  /** Resolved display units used when formatting labels, strips, and wind barbs. */
  units: ResolvedDisplayUnits;
  hourValidAts: ReadonlyArray<string>;
  sampling: ReadonlyArray<HourSampling>;
}

/** What value-at-cursor hit-testing reports for a plot position. */
export interface CursorReading {
  hourIndex: number;
  validAt: string;
  altitudeM: number;
  temperatureC: number | null;
  dewPointC: number | null;
  dewPointDepressionC: number | null;
  relativeHumidityPercent: number | null;
  lapseCPer1000Ft: number | null;
  stabilityClassName: string | null;
  thermalIndexC: number | null;
  windSpeedMps: number | null;
  windDirectionDeg: number | null;
  verticalVelocityPaS: number | null;
  /** Near-surface smoke, µg/m³ — the hour's whole-column value as the smoke strip drew it; null where none was drawn. */
  smokeSurfaceUgm3: number | null;
  /** Column aerosol optical thickness for the hour; null without smoke. */
  smokeAot: number | null;
  /** Measured downward shortwave for the hour, W/m² (nearest instant, whole-column); null where none was drawn. */
  observedIrradianceWm2: number | null;
  /** The provider's DQF behind that irradiance (0 is the best grade); null where none was drawn. A nonzero grade is indicative, not quantitative — inspectors should say so. */
  observedIrradianceQuality: number | null;
  /** Measured/clear-sky transmittance for that observation; null near the horizon, for a degraded retrieval, or without one. */
  observedTransmittance: number | null;
  /** Measured aerosol optical thickness for the hour (nearest instant, whole-column); null where none was drawn. */
  observedAot: number | null;
  /** The provider's DQF behind that AOT (0 high, 1 medium); null where none was drawn. */
  observedAotQuality: number | null;
  /** Nearest overlaid surface-station wind speed for this hour, m/s; null when none was drawn. */
  observedWindSpeedMps: number | null;
  /** Nearest overlaid surface-station gust for this hour, m/s; null when none was drawn. */
  observedWindGustMps: number | null;
  /** Nearest overlaid surface-station wind direction for this hour, degrees FROM; null when calm or none was drawn. */
  observedWindDirectionDeg: number | null;
  /** Nearest overlaid surface-station temperature for this hour, degC; null when none was drawn. */
  observedTemperatureC: number | null;
}
