import type { MountRect } from "../../scene/hit-test.js";
import type { HodographHitResult, HodographScene, HodographSelection } from "./types.js";

/** Maps client pointer coordinates against the SVG mount rect into hodograph scene space. */
export function hodographClientPointToScene(
  scene: HodographScene,
  rect: MountRect,
  clientX: number,
  clientY: number,
): { x: number; y: number } | null {
  if (rect.width === 0 || rect.height === 0) return null;
  return {
    x: ((clientX - rect.left) / rect.width) * scene.width,
    y: ((clientY - rect.top) / rect.height) * scene.height,
  };
}

/**
 * Finds the nearest wind-level point on the hodograph to `(x, y)` within
 * `maxDistancePx` (default 24 px). Returns null when no point lies within range.
 */
export function hodographHitTest(
  scene: HodographScene,
  x: number,
  y: number,
  maxDistancePx = 24,
): HodographHitResult | null {
  let best: HodographHitResult | null = null;
  for (const point of scene.points) {
    const distancePx = Math.hypot(point.x - x, point.y - y);
    if (distancePx <= maxDistancePx && (best === null || distancePx < best.distancePx)) {
      best = { pointIndex: point.index, point, distancePx };
    }
  }
  return best;
}

/** Resolves a point-index or altitude selection onto the hodograph's plotted points. */
export function resolveHodographSelection(
  scene: HodographScene,
  selection: { altitudeM?: number | null; pointIndex?: number | null },
): HodographSelection | null {
  if (scene.points.length === 0) return null;
  if (selection.pointIndex != null && Number.isFinite(selection.pointIndex)) {
    const idx = Math.min(scene.points.length - 1, Math.max(0, Math.floor(selection.pointIndex)));
    return { pointIndex: idx, point: scene.points[idx] };
  }
  if (selection.altitudeM != null && Number.isFinite(selection.altitudeM)) {
    let best = scene.points[0];
    let bestDelta = Math.abs(best.altitudeM - selection.altitudeM);
    for (const point of scene.points) {
      const delta = Math.abs(point.altitudeM - selection.altitudeM);
      if (delta < bestDelta) {
        best = point;
        bestDelta = delta;
      }
    }
    return { pointIndex: best.index, point: best };
  }
  return null;
}
