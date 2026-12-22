import type { ForecastHour, SiteForecast } from "../../contract.js";
import { parseInstantMs } from "../../derive/day-window.js";
import { componentsToWind, p50, windToComponents } from "../../derive/index.js";
import {
  convertAltitude,
  convertSpeed,
  formatAltitude,
  resolveDisplayUnits,
  speedToMps,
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
const PAD_BOTTOM_WITH_CAPTION = 48;
const PAD_BOTTOM_NO_CAPTION = 26;
const PAD_SIDE = 28;
const HODO_LABEL_CHAR_PX = 6.8;
const HODO_LABEL_ASCENT_PX = 10.5;
const HODO_LABEL_DESCENT_PX = 4;
const HODO_LABEL_PAD_PX = 5;
const MIN_INTERMEDIATE_POINT_SEP_PX = 14;

interface HodoBox {
  x1: number;
  x2: number;
  y1: number;
  y2: number;
}

function hodoBoxesOverlap(a: HodoBox, b: HodoBox, pad = HODO_LABEL_PAD_PX): boolean {
  return a.x1 < b.x2 + pad && a.x2 + pad > b.x1 && a.y1 < b.y2 + pad && a.y2 + pad > b.y1;
}

function textBox(
  x: number,
  y: number,
  width: number,
  anchor: "start" | "middle" | "end",
  ascent = HODO_LABEL_ASCENT_PX,
  descent = HODO_LABEL_DESCENT_PX,
): HodoBox {
  const x1 = anchor === "start" ? x : anchor === "end" ? x - width : x - width / 2;
  return { x1, x2: x1 + width, y1: y - ascent, y2: y + descent };
}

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

interface HodographProfileIndex {
  hoursRef: ReadonlyArray<ForecastHour>;
  hoursLength: number;
  indexByValidAt: Map<string, number>;
  indexByMs: Map<number, number>;
  resolvedHours: Array<ResolvedHour | null | undefined>;
  maxDomainCandidateM: number | null | undefined;
}

const hodographProfileIndexCache = new WeakMap<SiteForecast, HodographProfileIndex>();

function getHodographProfileIndex(profile: SiteForecast): HodographProfileIndex {
  const cached = hodographProfileIndexCache.get(profile);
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
  for (let i = 0; i < hours.length; i += 1) {
    const validAt = hours[i].validAt;
    const ms = parseInstantMs(validAt);
    if (!Number.isNaN(ms)) {
      if (!indexByValidAt.has(validAt)) indexByValidAt.set(validAt, i);
      if (!indexByMs.has(ms)) indexByMs.set(ms, i);
    }
  }
  const index: HodographProfileIndex = {
    hoursRef: hours,
    hoursLength: hours.length,
    indexByValidAt,
    indexByMs,
    resolvedHours: Array.from({ length: hours.length }),
    maxDomainCandidateM: undefined,
  };
  hodographProfileIndexCache.set(profile, index);
  return index;
}

function profileMaxDomainCandidateM(
  profile: SiteForecast,
  index: HodographProfileIndex,
): number | null {
  if (index.maxDomainCandidateM !== undefined) return index.maxDomainCandidateM;
  let maxM: number | null = null;
  const raise = (candidate: number | null) => {
    if (candidate !== null && (maxM === null || candidate > maxM)) maxM = candidate;
  };
  for (let i = 0; i < profile.hours.length; i += 1) {
    const raw = profile.hours[i];
    const cloudBaseM = p50(raw.derived.cloudBaseM);
    if (
      p50(raw.surface.seaLevelPressureHpa) === null ||
      p50(raw.surface.temperatureC) === null ||
      p50(raw.surface.dewPointC) === null ||
      p50(raw.surface.windSpeedMps) === null ||
      p50(raw.surface.windDirectionDeg) === null ||
      p50(raw.surface.cloudCoverPercent) === null ||
      p50(raw.surface.precipitationMmHr) === null ||
      p50(raw.derived.thermalVelocityMps) === null ||
      cloudBaseM === null
    ) {
      index.resolvedHours[i] = null;
      continue;
    }
    raise(cloudBaseM);
    raise(p50(raw.derived.usableLiftTopM));
    raise(p50(raw.derived.boundaryLayerTopM));
    for (let j = 0; j < raw.levels.length; j += 1) {
      const level = raw.levels[j];
      const heightM = p50(level.heightM);
      if (
        heightM === null ||
        p50(level.pressureHpa) === null ||
        p50(level.temperatureC) === null ||
        p50(level.dewPointC) === null ||
        p50(level.windSpeedMps) === null ||
        p50(level.windDirectionDeg) === null
      ) {
        continue;
      }
      raise(heightM);
    }
  }
  index.maxDomainCandidateM = maxM;
  return maxM;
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
  const profileIndex = getHodographProfileIndex(profile);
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

  const units = resolveDisplayUnits(options.units, { speed: "kmh", altitude: "m" });
  const floorM = options.floorM ?? profile.site.modelElevationM;
  const launchElevationM = options.launch?.elevationM ?? null;

  const topM =
    options.topM ??
    altitudeDomainTopM(floorM, launchElevationM, [
      profileMaxDomainCandidateM(profile, profileIndex),
    ]);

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

  const showCaption = options.showCaption !== false;
  const padBottom = showCaption ? PAD_BOTTOM_WITH_CAPTION : PAD_BOTTOM_NO_CAPTION;
  const width = options.widthPx ?? options.sizePx ?? DEFAULT_SIZE;
  const height = options.heightPx ?? options.sizePx ?? DEFAULT_SIZE;
  const radius = Math.max(
    40,
    Math.min((width - 2 * PAD_SIDE) / 2, (height - PAD_TOP - padBottom) / 2),
  );
  const cx = width / 2;
  const cy = PAD_TOP + (height - PAD_TOP - padBottom) / 2;

  const peakSpeedMps = rawPoints.reduce((max, pt) => Math.max(max, pt.speedMps), 0);
  const peakDisplay = convertSpeed(peakSpeedMps, units.speed);
  const { stepDisplay, maxDisplay } = chooseRingScale(peakDisplay, units.speed);
  const maxSpeedMps = speedToMps(maxDisplay, units.speed);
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
    const speedMps = speedToMps(speedDisplay, units.speed);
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

  const unitLabel = speedUnitLabel(units.speed);

  const points: HodographPoint[] = rawPoints.map((raw, index) => {
    const { uMps, vMps } = windToComponents(raw.speedMps, raw.directionDeg);
    const { x, y } = toXY(uMps, vMps);
    const inClimbBand =
      climbTopM !== null && raw.altitudeM >= climbBottomM - 50 && raw.altitudeM <= climbTopM + 50;
    const rightSide = x >= cx;
    return {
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
      showLabel: false,
      labelX: x + (rightSide ? 6 : -6),
      labelY: y + 3,
      labelAnchor: rightSide ? "start" : "end",
    };
  });

  // 2D bounding-box collision solver: avoids ALL previously placed altitude tags,
  // ALL concentric speed-ring tick labels, cardinals, the unit badge, and stays
  // strictly inside the SVG viewport bounds. Tightly clustered intermediate levels
  // near the origin stay clean (inspectable via hover/tap/keyboard) instead of
  // piling unreadable tags over dots and speed-ring labels.
  {
    const occupied: HodoBox[] = [];
    // Speed-ring numeric labels along the NE radial (generous box for mono + halo)
    for (const ring of rings) {
      const rx = cx + ring.r * 0.707 + 3;
      const ry = cy - ring.r * 0.707 + 3;
      occupied.push(
        textBox(rx, ry, Math.ceil(ring.label.length * HODO_LABEL_CHAR_PX) + 4, "start", 11, 4),
      );
    }
    // Top-right speed unit badge
    occupied.push(
      textBox(width - 10, 16, Math.ceil(unitLabel.length * HODO_LABEL_CHAR_PX) + 2, "end", 11, 4),
    );
    // Cardinal labels (N, E, S, W)
    for (const c of cardinals) {
      occupied.push(textBox(c.x, c.y, 12, c.anchor, 11, 3));
    }

    const minX = 4;
    const maxX = width - 4;
    const minY = 14;
    const maxY = showCaption ? height - 22 : height - 6;

    const offsets: ReadonlyArray<{ dx: number; dy: number; anchor: "start" | "middle" | "end" }> = [
      { dx: 7, dy: 3, anchor: "start" },
      { dx: -7, dy: 3, anchor: "end" },
      { dx: 6, dy: -7, anchor: "start" },
      { dx: -6, dy: -7, anchor: "end" },
      { dx: 6, dy: 13, anchor: "start" },
      { dx: -6, dy: 13, anchor: "end" },
      { dx: 0, dy: -9, anchor: "middle" },
      { dx: 0, dy: 14, anchor: "middle" },
      { dx: 11, dy: 3, anchor: "start" },
      { dx: -11, dy: 3, anchor: "end" },
      { dx: 10, dy: -9, anchor: "start" },
      { dx: -10, dy: -9, anchor: "end" },
      { dx: 10, dy: 15, anchor: "start" },
      { dx: -10, dy: 15, anchor: "end" },
      { dx: 0, dy: -13, anchor: "middle" },
      { dx: 0, dy: 18, anchor: "middle" },
    ];

    const placedPoints: HodographPoint[] = [];

    const tryPlace = (idx: number, allowDotFallback: boolean): boolean => {
      const pt = points[idx];
      const w = Math.ceil(pt.label.length * HODO_LABEL_CHAR_PX);
      const outX = pt.x - cx;
      const outY = pt.y - cy;
      const ranked = [...offsets].sort((a, b) => {
        const ringA = Math.hypot(a.dx, a.dy - 3) > 12 ? 1 : 0;
        const ringB = Math.hypot(b.dx, b.dy - 3) > 12 ? 1 : 0;
        if (ringA !== ringB) return ringA - ringB;
        const dotA = a.dx * outX + (a.dy - 3) * outY;
        const dotB = b.dx * outX + (b.dy - 3) * outY;
        return dotB - dotA;
      });

      let dotFallback: {
        x: number;
        y: number;
        anchor: "start" | "middle" | "end";
        box: HodoBox;
      } | null = null;
      let chosen: {
        x: number;
        y: number;
        anchor: "start" | "middle" | "end";
        box: HodoBox;
      } | null = null;

      for (const cand of ranked) {
        let lx = pt.x + cand.dx;
        const ly = pt.y + cand.dy;
        if (cand.anchor === "start") {
          if (lx + w > maxX) lx = Math.max(minX, maxX - w);
          if (lx < minX) lx = minX;
        } else if (cand.anchor === "end") {
          if (lx - w < minX) lx = Math.min(maxX, minX + w);
          if (lx > maxX) lx = maxX;
        } else {
          lx = Math.max(minX + w / 2, Math.min(maxX - w / 2, lx));
        }
        const box = textBox(lx, ly, w, cand.anchor);
        if (
          box.x1 < minX ||
          box.x2 > maxX ||
          box.y1 < minY - HODO_LABEL_ASCENT_PX ||
          box.y2 > maxY
        ) {
          continue;
        }
        if (occupied.some((other) => hodoBoxesOverlap(box, other))) continue;
        const hitsOtherDot = points.some(
          (other) =>
            other.index !== pt.index &&
            hodoBoxesOverlap(
              box,
              {
                x1: other.x - 4,
                x2: other.x + 4,
                y1: other.y - 4,
                y2: other.y + 4,
              },
              0,
            ),
        );
        if (!hitsOtherDot) {
          chosen = { x: lx, y: ly, anchor: cand.anchor, box };
          break;
        }
        if (allowDotFallback && dotFallback === null) {
          dotFallback = { x: lx, y: ly, anchor: cand.anchor, box };
        }
      }

      const finalChoice = chosen ?? dotFallback;
      if (finalChoice !== null) {
        pt.showLabel = true;
        pt.labelX = finalChoice.x;
        pt.labelY = finalChoice.y;
        pt.labelAnchor = finalChoice.anchor;
        occupied.push(finalChoice.box);
        placedPoints.push(pt);
        return true;
      }
      return false;
    };

    // Place surface first and topmost level second so anchor altitudes stay legible.
    if (points.length > 0) tryPlace(0, true);
    if (points.length > 1) tryPlace(points.length - 1, true);

    // Select intermediate levels by farthest-point separation from already-labeled
    // points, skipping tightly clustered points near the origin.
    const remaining = new Set<number>();
    for (let i = 1; i < points.length - 1; i += 1) remaining.add(i);
    while (remaining.size > 0) {
      let bestIdx = -1;
      let bestDist = -1;
      for (const idx of remaining) {
        const pt = points[idx];
        const minDist =
          placedPoints.length === 0
            ? Number.POSITIVE_INFINITY
            : placedPoints.reduce(
                (min, placed) => Math.min(min, Math.hypot(pt.x - placed.x, pt.y - placed.y)),
                Number.POSITIVE_INFINITY,
              );
        if (minDist > bestDist || (minDist === bestDist && idx < bestIdx)) {
          bestDist = minDist;
          bestIdx = idx;
        }
      }
      if (bestIdx === -1 || bestDist < MIN_INTERMEDIATE_POINT_SEP_PX) break;
      remaining.delete(bestIdx);
      tryPlace(bestIdx, false);
    }
  }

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
    showCaption,
  };
  if (options.selection != null) {
    scene.selection = resolveHodographSelection(scene, options.selection);
  }
  return scene;
}
