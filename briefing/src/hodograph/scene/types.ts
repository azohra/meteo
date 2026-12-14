import type { AltitudeUnit, DisplayUnits, SpeedUnit } from "../../units.js";

export interface HodographSceneOptions {
  /** Selects the hour by instant; an unmatched instant returns null rather than throwing. */
  validAt: string;
  /** Optional launch elevation (metres MSL) defining the bottom of the highlighted climb band. */
  launch?: { elevationM: number } | null;
  /** Square viewport dimension in px (default 320); overridden by `widthPx`/`heightPx` when supplied. */
  sizePx?: number;
  widthPx?: number;
  heightPx?: number;
  /** Altitude-domain floor, metres MSL; default `profile.site.modelElevationM`. */
  floorM?: number;
  /** Altitude-domain top, metres MSL; defaults to the shared Meteogram/Sounding domain rule. */
  topM?: number;
  /** Display units for speed rings, shear vectors, and altitude labels. */
  units?: DisplayUnits;
  /** Optional selected point by altitude (snaps to nearest level) or index. */
  selection?: { altitudeM?: number | null; pointIndex?: number | null } | null;
  /** Whether to draw the bottom caption inside the SVG. Defaults to `true` for standalone SVGs; set `false` when an outer card readout already prints it. */
  showCaption?: boolean;
}

export interface HodographScales {
  cx: number;
  cy: number;
  radius: number;
  /** Maximum ring speed in the active display speed unit. */
  maxSpeedDisplay: number;
  /** Maximum ring speed in m/s. */
  maxSpeedMps: number;
  /** Step between concentric rings in the active display speed unit. */
  speedStepDisplay: number;
  /** Pixels per m/s on the polar grid. */
  pxPerMps: number;
  floorM: number;
  topM: number;
}

export interface HodographRing {
  speedDisplay: number;
  speedMps: number;
  r: number;
  label: string;
}

export interface HodographCardinal {
  label: "N" | "E" | "S" | "W";
  x: number;
  y: number;
  anchor: "start" | "middle" | "end";
}

export interface HodographPoint {
  index: number;
  altitudeM: number;
  pressureHpa: number | null;
  speedMps: number;
  speedDisplay: number;
  directionDeg: number;
  /** Zonal wind component, m/s (positive eastward). */
  uMps: number;
  /** Meridional wind component, m/s (positive northward). */
  vMps: number;
  x: number;
  y: number;
  surface: boolean;
  inClimbBand: boolean;
  /** Formatted altitude label (e.g. "SFC", "1.5 km", "5000 ft"). */
  label: string;
  /** Whether the serializer should print the altitude tag next to this point (2D collision-solved). */
  showLabel: boolean;
  /** Collision-solved label anchor x, px. */
  labelX: number;
  /** Collision-solved label baseline y, px. */
  labelY: number;
  /** Collision-solved label text-anchor. */
  labelAnchor: "start" | "middle" | "end";
}

export interface HodographShearSegment {
  fromIndex: number;
  toIndex: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  shearMps: number;
  shearPerKmMps: number;
  severity: "light" | "moderate" | "strong";
  inClimbBand: boolean;
}

export interface HodographShearVector {
  fromAltitudeM: number;
  toAltitudeM: number;
  from: { x: number; y: number };
  to: { x: number; y: number };
  magnitudeMps: number;
  magnitudeDisplay: number;
  shearPerKmMps: number;
  /** Meteorological FROM direction of the shear vector, degrees. */
  directionDeg: number;
  shaftPath: string;
  arrowHeadPath: string;
  label: string;
}

export interface HodographClimbBand {
  bottomM: number;
  topM: number;
  path: string;
  shearVector: HodographShearVector | null;
  label: string;
}

export interface HodographSelection {
  pointIndex: number;
  point: HodographPoint;
}

export interface HodographScene {
  width: number;
  height: number;
  ariaLabel: string;
  validAt: string;
  units: { speed: SpeedUnit; altitude: AltitudeUnit };
  speedUnitLabel: string;
  scales: HodographScales;
  rings: ReadonlyArray<HodographRing>;
  cardinals: ReadonlyArray<HodographCardinal>;
  points: ReadonlyArray<HodographPoint>;
  curvePath: string;
  shearSegments: ReadonlyArray<HodographShearSegment>;
  climbBand: HodographClimbBand | null;
  selection: HodographSelection | null;
  capNote: string;
  /** Whether renderers emit the bottom caption text inside the SVG. */
  showCaption: boolean;
}

export interface HodographHitResult {
  pointIndex: number;
  point: HodographPoint;
  distancePx: number;
}
