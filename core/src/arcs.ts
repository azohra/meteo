import { normalizeDegrees } from "./angles.js";

/** One arc of meteorological FROM bearings, degrees clockwise from north;
 * `fromDeg > toDeg` wraps through north ({ fromDeg: 315, toDeg: 45 } spans NW
 * through NE), and `toDeg - fromDeg >= 360` spans the full circle. Both
 * boundaries are inclusive. */
export type DirectionArc = {
  fromDeg: number;
  toDeg: number;
};

function isFullCircle(arc: DirectionArc): boolean {
  return (
    Number.isFinite(arc.fromDeg) && Number.isFinite(arc.toDeg) && arc.toDeg - arc.fromDeg >= 360
  );
}

/** Whether a meteorological FROM bearing falls inside any arc. */
export function inDirectionArcs(directionDeg: number, arcs: ReadonlyArray<DirectionArc>): boolean {
  const direction = normalizeDegrees(directionDeg);
  if (!Number.isFinite(direction)) return false;
  return arcs.some((arc) => {
    if (isFullCircle(arc)) return true;
    const from = normalizeDegrees(arc.fromDeg);
    const to = normalizeDegrees(arc.toDeg);
    return from <= to ? direction >= from && direction <= to : direction >= from || direction <= to;
  });
}

/** The arc's clockwise span in degrees, in [0, 360]; `fromDeg === toDeg` reads
 * as a single bearing (0°), while `toDeg - fromDeg >= 360` reads as a full
 * circle (360°). */
export function directionArcSpanDeg(arc: DirectionArc): number {
  if (isFullCircle(arc)) return 360;
  return normalizeDegrees(arc.toDeg - arc.fromDeg);
}
