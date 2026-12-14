import type { SiteForecast } from "../../contract.js";
import { componentsToWind, windToComponents } from "../../derive/index.js";
import {
  convertAltitude,
  convertSpeed,
  formatAltitude,
  resolveDisplayUnits,
  speedUnitLabel,
  type AltitudeUnit,
  type SpeedUnit,
} from "../../units.js";
import { altitudeDomainTopM } from "../../scene/altitude-axis.js";
import { interpolateVertical, type FieldNode } from "../../scene/field.js";
import { short } from "../../scene/path.js";
import { resolveHour, type ResolvedHour } from "../../scene/resolve.js";
import { resolveHodographSelection } from "./hit-test.js";
import type {
  HodographCardinal,
  HodographClimbBand,
  HodographPoint,
  HodographRing,
  HodographScene,
  HodographSceneOptions,
  HodographShearSegment,
  HodographShearVector,
} from "./types.js";

const DEFAULT_SIZE = 320;
const PAD_TOP = 26;
const PAD_BOTTOM = 30;
const PAD_SIDE = 28;
const LABEL_MIN_DIST_PX = 22;

function shortInstant(instant: string): string {
  return `${instant.slice(0, 10)} ${instant.slice(11, 16)} UTC`;
}

function chooseRingScale(
  peakDisplay: number,
  unit: SpeedUnit,
): { stepDisplay: number; maxDisplay: number } {
  const minFloor: Record<SpeedUnit, number> = {
    kmh: 30,
    kt: 15,
    mph: 20,
    mps: 10,
  };
  const stepChoices: Record<SpeedUnit, readonly number[]> = {
    kmh: [10, 20, 25, 50],
    kt: [5, 10, 20, 25],
    mph: [5, 10, 20, 25],
    mps: [2, 5, 10, 15],
  };
  const target = Math.max(minFloor[unit], peakDisplay * 1.12);
  const steps = stepChoices[unit];
  for (const step of steps) {
    const count = Math.ceil(target / step);
    if (count >= 3 && count <= 5) {
      return { stepDisplay: step, maxDisplay: count * step };
    }
  }
  const fallbackStep = steps[steps.length - 1];
  const count = Math.max(3, Math.ceil(target / fallbackStep));
  return { stepDisplay: fallbackStep, maxDisplay: count * fallbackStep };
}

function displayToMps(valueDisplay: number, unit: SpeedUnit): number {
  const factor = convertSpeed(1, unit);
  return valueDisplay / factor;
}

function formatCompactAltitude(altitudeM: number, unit: AltitudeUnit, surface: boolean): string {
  if (surface) return "SFC";
  const converted = convertAltitude(altitudeM, unit);
  if (unit === "m") {
    return converted >= 1000 ? `${(converted / 1000).toFixed(1)} km` : `${Math.round(converted)} m`;
  }
  return `${Math.round(converted / 100) * 100} ft`;
}

function straightPolyline(points: ReadonlyArray<{ x: number; y: number }>): string {
  if (points.length < 2) return "";
  return points
    .map((pt, index) => `${index === 0 ? "M" : "L"}${short(pt.x)} ${short(pt.y)}`)
    .join("");
}

function arrowHead(from: { x: number; y: number }, to: { x: number; y: number }): string {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  if (len < 4) return "";
  const ux = dx / len;
  const uy = dy / len;
  const headLen = Math.min(9, Math.max(5, len * 0.35));
  const headHalfW = headLen * 0.45;
  const baseX = to.x - ux * headLen;
  const baseY = to.y - uy * headLen;
  const leftX = baseX - uy * headHalfW;
  const leftY = baseY + ux * headHalfW;
  const rightX = baseX + uy * headHalfW;
  const rightY = baseY - ux * headHalfW;
  return `M${short(to.x)} ${short(to.y)}L${short(leftX)} ${short(leftY)}L${short(rightX)} ${short(rightY)}Z`;
}

/**
 * Builds a renderer-independent polar `(u, v)` hodograph scene for a single
 * forecast hour. Wind vectors plot in standard meteorological hodograph space:
 * a westerly wind (FROM 270°) moves eastward (`+u`, right) and a southerly wind
 * (FROM 180°) moves northward (`+v`, up).
 */
export function buildHodographScene(
  profile: SiteForecast,
  options: HodographSceneOptions,
): HodographScene | null {
  const requestedMs = Date.parse(options.validAt);
  if (Number.isNaN(requestedMs)) return null;
  const hourIndex = profile.hours.findIndex((hour) => Date.parse(hour.validAt) === requestedMs);
  if (hourIndex === -1) return null;
  const hour = resolveHour(profile.hours[hourIndex]);
  if (hour === null) return null;

  const units = resolveDisplayUnits(options.units, { speed: "kmh", altitude: "m" });
  const floorM = options.floorM ?? profile.site.modelElevationM;
  const launchElevationM = options.launch?.elevationM ?? null;
  const allHours = profile.hours
    .map(resolveHour)
    .filter((entry): entry is ResolvedHour => entry !== null);

  const topM =
    options.topM ??
    altitudeDomainTopM(
      floorM,
      launchElevationM,
      allHours.flatMap((entry) => [
        entry.derived.cloudBaseM,
        entry.derived.usableLiftTopM,
        entry.derived.boundaryLayerTopM,
        ...entry.levels.map((level) => level.heightM),
      ]),
    );

  const levels = hour.levels.filter((level) => level.heightM > floorM && level.heightM <= topM);

  const rawPoints = [
    {
      altitudeM: floorM,
      pressureHpa: null as number | null,
      speedMps: hour.surface.windSpeedMps,
      directionDeg: hour.surface.windDirectionDeg,
      surface: true,
    },
    ...levels.map((level) => ({
      altitudeM: level.heightM,
      pressureHpa: level.pressureHpa as number | null,
      speedMps: level.windSpeedMps,
      directionDeg: level.windDirectionDeg,
      surface: false,
    })),
  ];

  const width = options.widthPx ?? options.sizePx ?? DEFAULT_SIZE;
  const height = options.heightPx ?? options.sizePx ?? DEFAULT_SIZE;
  const radius = Math.max(
    40,
    Math.min((width - 2 * PAD_SIDE) / 2, (height - PAD_TOP - PAD_BOTTOM) / 2),
  );
  const cx = width / 2;
  const cy = PAD_TOP + (height - PAD_TOP - PAD_BOTTOM) / 2;

  const peakSpeedMps = rawPoints.reduce((max, pt) => Math.max(max, pt.speedMps), 0);
  const peakDisplay = convertSpeed(peakSpeedMps, units.speed);
  const { stepDisplay, maxDisplay } = chooseRingScale(peakDisplay, units.speed);
  const maxSpeedMps = displayToMps(maxDisplay, units.speed);
  const pxPerMps = radius / Math.max(0.001, maxSpeedMps);

  const toXY = (uMps: number, vMps: number) => ({
    x: cx + uMps * pxPerMps,
    y: cy - vMps * pxPerMps,
  });

  const climbBottomM =
    launchElevationM !== null && launchElevationM >= floorM && launchElevationM <= topM
      ? launchElevationM
      : floorM;
  const climbTopRaw = hour.derived.usableLiftTopM ?? hour.derived.boundaryLayerTopM;
  const climbTopM =
    climbTopRaw !== null && climbTopRaw > climbBottomM ? Math.min(topM, climbTopRaw) : null;

  const rings: HodographRing[] = [];
  for (let s = stepDisplay; s <= maxDisplay + 1e-6; s += stepDisplay) {
    const speedDisplay = Math.round(s * 10) / 10;
    const speedMps = displayToMps(speedDisplay, units.speed);
    rings.push({
      speedDisplay,
      speedMps,
      r: speedMps * pxPerMps,
      label: String(speedDisplay),
    });
  }

  const cardinalR = radius + 12;
  const cardinals: HodographCardinal[] = [
    { label: "N", x: cx, y: cy - cardinalR + 3, anchor: "middle" },
    { label: "E", x: cx + cardinalR - 2, y: cy + 3, anchor: "start" },
    { label: "S", x: cx, y: cy + cardinalR + 4, anchor: "middle" },
    { label: "W", x: cx - cardinalR + 2, y: cy + 3, anchor: "end" },
  ];

  const points: HodographPoint[] = [];
  let lastLabeledX = Number.NEGATIVE_INFINITY;
  let lastLabeledY = Number.NEGATIVE_INFINITY;
  rawPoints.forEach((raw, index) => {
    const { uMps, vMps } = windToComponents(raw.speedMps, raw.directionDeg);
    const { x, y } = toXY(uMps, vMps);
    const inClimbBand =
      climbTopM !== null && raw.altitudeM >= climbBottomM - 50 && raw.altitudeM <= climbTopM + 50;
    const isLast = index === rawPoints.length - 1;
    const farEnough = Math.hypot(x - lastLabeledX, y - lastLabeledY) >= LABEL_MIN_DIST_PX;
    const showLabel = raw.surface || isLast || farEnough;
    if (showLabel) {
      lastLabeledX = x;
      lastLabeledY = y;
    }
    points.push({
      index,
      altitudeM: raw.altitudeM,
      pressureHpa: raw.pressureHpa,
      speedMps: raw.speedMps,
      speedDisplay: Math.round(convertSpeed(raw.speedMps, units.speed) * 10) / 10,
      directionDeg: raw.directionDeg,
      uMps,
      vMps,
      x,
      y,
      surface: raw.surface,
      inClimbBand,
      label: formatCompactAltitude(raw.altitudeM, units.altitude, raw.surface),
      showLabel,
    });
  });

  const shearSegments: HodographShearSegment[] = [];
  for (let i = 0; i + 1 < points.length; i += 1) {
    const a = points[i];
    const b = points[i + 1];
    const thicknessM = Math.max(1, b.altitudeM - a.altitudeM);
    const shearMps = Math.hypot(b.uMps - a.uMps, b.vMps - a.vMps);
    const shearPerKmMps = (shearMps / thicknessM) * 1000;
    const severity: HodographShearSegment["severity"] =
      shearPerKmMps >= 8 ? "strong" : shearPerKmMps >= 4 ? "moderate" : "light";
    shearSegments.push({
      fromIndex: a.index,
      toIndex: b.index,
      x1: a.x,
      y1: a.y,
      x2: b.x,
      y2: b.y,
      shearMps,
      shearPerKmMps,
      severity,
      inClimbBand: a.inClimbBand && b.inClimbBand,
    });
  }

  let climbBand: HodographClimbBand | null = null;
  if (climbTopM !== null && points.length >= 2) {
    const uNodes: FieldNode[] = points.map((pt) => ({ altitudeM: pt.altitudeM, value: pt.uMps }));
    const vNodes: FieldNode[] = points.map((pt) => ({ altitudeM: pt.altitudeM, value: pt.vMps }));
    const clampedTop = Math.min(climbTopM, points[points.length - 1].altitudeM);
    const clampedBottom = Math.max(climbBottomM, points[0].altitudeM);
    const uBottom = interpolateVertical(uNodes, clampedBottom);
    const vBottom = interpolateVertical(vNodes, clampedBottom);
    const uTop = interpolateVertical(uNodes, clampedTop);
    const vTop = interpolateVertical(vNodes, clampedTop);
    if (
      uBottom !== null &&
      vBottom !== null &&
      uTop !== null &&
      vTop !== null &&
      clampedTop > clampedBottom
    ) {
      const bandCoords: Array<{ x: number; y: number }> = [toXY(uBottom, vBottom)];
      for (const pt of points) {
        if (pt.altitudeM > clampedBottom && pt.altitudeM < clampedTop) {
          bandCoords.push({ x: pt.x, y: pt.y });
        }
      }
      bandCoords.push(toXY(uTop, vTop));

      const du = uTop - uBottom;
      const dv = vTop - vBottom;
      const magnitudeMps = Math.hypot(du, dv);
      const magnitudeDisplay = Math.round(convertSpeed(magnitudeMps, units.speed) * 10) / 10;
      const thicknessKm = Math.max(0.05, (clampedTop - clampedBottom) / 1000);
      const shearPerKmMps = Math.round((magnitudeMps / thicknessKm) * 10) / 10;
      const fromPt = toXY(uBottom, vBottom);
      const toPt = toXY(uTop, vTop);
      const windDir = componentsToWind(du, dv).directionDeg;
      const shearVector: HodographShearVector | null =
        magnitudeMps >= 0.25
          ? {
              fromAltitudeM: clampedBottom,
              toAltitudeM: clampedTop,
              from: fromPt,
              to: toPt,
              magnitudeMps: Math.round(magnitudeMps * 10) / 10,
              magnitudeDisplay,
              shearPerKmMps,
              directionDeg: Math.round(windDir),
              shaftPath: `M${short(fromPt.x)} ${short(fromPt.y)}L${short(toPt.x)} ${short(toPt.y)}`,
              arrowHeadPath: arrowHead(fromPt, toPt),
              label: `Shear ${magnitudeDisplay} ${speedUnitLabel(units.speed)}`,
            }
          : null;

      climbBand = {
        bottomM: clampedBottom,
        topM: clampedTop,
        path: straightPolyline(bandCoords),
        shearVector,
        label: `Climb band ${formatAltitude(clampedBottom, units.altitude)}–${formatAltitude(clampedTop, units.altitude)}`,
      };
    }
  }

  const unitLabel = speedUnitLabel(units.speed);
  const capNote = climbBand?.shearVector
    ? `${climbBand.label} · ${climbBand.shearVector.label}`
    : `${points.length} wind ${points.length === 1 ? "level" : "levels"} · rings in ${unitLabel}`;

  const scene: HodographScene = {
    width,
    height,
    ariaLabel:
      `Hodograph for ${profile.site.name}, model ${profile.model}, ${shortInstant(hour.validAt)}: ` +
      `vertical wind profile across ${points.length} levels in ${unitLabel}, ` +
      (climbBand ? `highlighting ${climbBand.label}.` : "with concentric speed rings."),
    validAt: hour.validAt,
    units: { speed: units.speed, altitude: units.altitude },
    speedUnitLabel: unitLabel,
    scales: {
      cx,
      cy,
      radius,
      maxSpeedDisplay: maxDisplay,
      maxSpeedMps,
      speedStepDisplay: stepDisplay,
      pxPerMps,
      floorM,
      topM,
    },
    rings,
    cardinals,
    points,
    curvePath: straightPolyline(points),
    shearSegments,
    climbBand,
    selection: null,
    capNote,
  };
  if (options.selection != null) {
    scene.selection = resolveHodographSelection(scene, options.selection);
  }
  return scene;
}
