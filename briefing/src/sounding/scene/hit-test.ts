import { componentsToWind } from "../../derive/index.js";
import {
  altitudeForY as altitudeForYOnScale,
  yForAltitude as yForAltitudeOnScale,
} from "../../scene/altitude-axis.js";
import { interpolateVertical } from "../../scene/field.js";
import type { MountRect } from "../../scene/hit-test.js";
import type { SoundingBarb, SoundingReading, SoundingScene, SoundingSelection } from "./types.js";

/** Client-pixel position -> sounding scene coordinates against the mount rect; zero-area rect returns null. */
export function clientPointToScene(
  scene: SoundingScene,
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

export function yForAltitude(scene: SoundingScene, altitudeM: number): number {
  return yForAltitudeOnScale(scene.scales, altitudeM);
}

export function altitudeForY(scene: SoundingScene, y: number): number {
  return altitudeForYOnScale(scene.scales, y);
}

/** Plot x for a temperature on the scene's own scale. */
export function xForTemperature(scene: SoundingScene, temperatureC: number): number {
  const { plotLeft, plotWidth, temperatureMinC, temperatureMaxC } = scene.scales;
  return (
    plotLeft + plotWidth * ((temperatureC - temperatureMinC) / (temperatureMaxC - temperatureMinC))
  );
}

/** The drawn wind barb nearest a scene y on the sounding's ladder; null when no barbs drew. */
export function nearestDrawnBarb(scene: SoundingScene, y: number): SoundingBarb | null {
  let nearest: SoundingBarb | null = null;
  for (const barb of scene.barbs) {
    if (nearest === null || Math.abs(barb.y - y) < Math.abs(nearest.y - y)) {
      nearest = barb;
    }
  }
  return nearest;
}

/**
 * Resolves an altitude selection to scene geometry: horizontal hairline across
 * the plot and the nearest drawn wind barb. Clamps altitude to `[floorM, topM]`.
 */
export function resolveSoundingSelection(
  scene: SoundingScene,
  selection: { altitudeM: number },
): SoundingSelection | null {
  const { plotLeft, plotWidth, floorM, topM } = scene.scales;
  if (!Number.isFinite(selection.altitudeM)) return null;
  const altitudeM = Math.min(topM, Math.max(floorM, selection.altitudeM));
  const y = yForAltitude(scene, altitudeM);
  return {
    altitudeM,
    y,
    x1: plotLeft,
    x2: plotLeft + plotWidth,
    barb: nearestDrawnBarb(scene, y),
  };
}

/**
 * Interpolated column values at a plot y (scene px). Null when the y is
 * outside the plot; individual quantities are null where the column has no
 * data at that altitude — above the topmost published level, or a model
 * without levels at all. Interpolation is linear between published levels,
 * exactly the straight segments the chart draws.
 */
export function readingAtAltitude(scene: SoundingScene, y: number): SoundingReading | null {
  const { plotTop, plotHeight } = scene.scales;
  if (y < plotTop || y > plotTop + plotHeight) return null;
  const altitudeM = altitudeForY(scene, y);

  const temperatureC = interpolateVertical(scene.sampling.temperatureC, altitudeM);
  const dewPointC = interpolateVertical(scene.sampling.dewPointC, altitudeM);
  const uMps = interpolateVertical(scene.sampling.windU, altitudeM);
  const vMps = interpolateVertical(scene.sampling.windV, altitudeM);
  const wind = uMps === null || vMps === null ? null : componentsToWind(uMps, vMps);

  return {
    validAt: scene.validAt,
    altitudeM,
    temperatureC,
    dewPointC,
    dewPointDepressionC:
      temperatureC === null || dewPointC === null ? null : temperatureC - dewPointC,
    windSpeedMps: wind === null ? null : wind.speedMps,
    windDirectionDeg: wind === null ? null : wind.directionDeg,
    parcelTempC: interpolateVertical(scene.sampling.parcelTempC, altitudeM),
    buoyancyC: interpolateVertical(scene.sampling.buoyancyC, altitudeM),
  };
}
