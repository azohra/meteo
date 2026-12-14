export {
  KMH_PER_MPS,
  KT_PER_MPS,
  MPH_PER_MPS,
  SPEED_UNITS,
  convertSpeed,
  isSpeedUnit,
  kmhToMps,
  msToKmh,
  plausibleWindMps,
  speedToMps,
  speedUnitLabel,
  type SpeedUnit,
} from "./units.js";
export {
  COMPASS_POINTS,
  DEGREES_TO_RADIANS,
  compassDirection,
  degreesToRadians,
  normalizeDegrees,
  radiansToDegrees,
  type CompassPoint,
} from "./angles.js";
export { directionArcSpanDeg, inDirectionArcs, type DirectionArc } from "./arcs.js";
export { solarEventsForDate, type SolarEvents } from "./solar.js";
export {
  componentsToWind,
  meanDirectionDeg,
  windToComponents,
  type WindComponents,
} from "./wind.js";
export {
  UPSTREAM_FAILURE_REASONS,
  UpstreamError,
  unavailableReasonForError,
  type UpstreamErrorReason,
  type UpstreamFailureReason,
} from "./failures.js";
