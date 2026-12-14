/**
 * Pure, framework-free interaction state reducer for Meteogram hover, pin,
 * and keyboard navigation (Left/Right hours, Up/Down altitude barbs, Escape
 * unpin). Structurally compatible with `MeteogramScene` without importing any
 * view or DOM module.
 */

import type { SiteForecast } from "../contract.js";
import { localDateKey } from "../derive/day-window.js";
import { p50 } from "../derive/ensemble.js";

export interface SelectionBarbGeometry {
  hourIndex: number;
  y: number;
  altitudeM: number;
}

export interface SelectionSceneGeometry {
  scales: {
    plotLeft: number;
    plotTop: number;
    plotWidth: number;
    plotHeight: number;
    columnWidth: number;
    floorM: number;
    topM: number;
    hourCount: number;
  };
  selectedHourIndex: number;
  hourValidAts: ReadonlyArray<string>;
  barbs: ReadonlyArray<SelectionBarbGeometry>;
}

export interface SelectionPoint {
  hourIndex: number;
  altitudeM: number | null;
}

export interface MeteogramSelectionState {
  /** Ephemeral pointer hover position; null when pointer is outside the plot. */
  hover: SelectionPoint | null;
  /** User-pinned position from click/tap or keyboard navigation; null when unpinned. */
  pin: SelectionPoint | null;
  /** UTC validAt of the active hour (hover, else pin), carried across rebuilds. */
  validAt: string | null;
}

export function createMeteogramSelectionState(
  initial: {
    hourIndex?: number;
    altitudeM?: number | null;
    validAt?: string | null;
  } = {},
): MeteogramSelectionState {
  if (initial.hourIndex !== undefined) {
    return {
      hover: null,
      pin: { hourIndex: initial.hourIndex, altitudeM: initial.altitudeM ?? null },
      validAt: initial.validAt ?? null,
    };
  }
  return {
    hover: null,
    pin: null,
    validAt: initial.validAt ?? null,
  };
}

function clampHour(scene: SelectionSceneGeometry, index: number): number {
  const count = scene.scales.hourCount;
  if (count <= 0) return 0;
  return Math.min(count - 1, Math.max(0, Math.floor(index)));
}

function hourAtX(scene: SelectionSceneGeometry, x: number): number | null {
  const { plotLeft, plotWidth, columnWidth, hourCount } = scene.scales;
  if (hourCount <= 0 || columnWidth <= 0) return null;
  if (x < plotLeft || x > plotLeft + plotWidth) return null;
  return clampHour(scene, Math.floor((x - plotLeft) / columnWidth));
}

function altitudeAtY(scene: SelectionSceneGeometry, y: number): number | null {
  const { plotTop, plotHeight, floorM, topM } = scene.scales;
  if (plotHeight <= 0) return null;
  if (y < plotTop || y > plotTop + plotHeight) return null;
  return topM - ((y - plotTop) / plotHeight) * (topM - floorM);
}

function barbsForHourSorted(
  scene: SelectionSceneGeometry,
  hourIndex: number,
): SelectionBarbGeometry[] {
  return scene.barbs
    .filter((barb) => barb.hourIndex === hourIndex)
    .sort((a, b) => a.altitudeM - b.altitudeM);
}

function nearestBarbAltitude(
  scene: SelectionSceneGeometry,
  hourIndex: number,
  y: number,
): number | null {
  let best: SelectionBarbGeometry | null = null;
  for (const barb of scene.barbs) {
    if (barb.hourIndex !== hourIndex) continue;
    if (best === null || Math.abs(barb.y - y) < Math.abs(best.y - y)) {
      best = barb;
    }
  }
  return best === null ? altitudeAtY(scene, y) : best.altitudeM;
}

function validAtFor(scene: SelectionSceneGeometry, hourIndex: number): string | null {
  return scene.hourValidAts[hourIndex] ?? null;
}

/** Returns the active selection target (hover takes precedence when present, else pin). */
export function activeSelection(
  state: MeteogramSelectionState,
  options: { preferHover?: boolean } = {},
): SelectionPoint | null {
  const preferHover = options.preferHover !== false;
  if (preferHover) return state.hover ?? state.pin;
  return state.pin ?? state.hover;
}

/** Resolves the active hour index: hover, else pin, else the scene's default selectedHourIndex. */
export function activeHourIndex(
  state: MeteogramSelectionState,
  scene: Pick<SelectionSceneGeometry, "hourValidAts" | "selectedHourIndex">,
): number {
  const count = scene.hourValidAts.length;
  if (count === 0) return 0;
  const active = state.hover ?? state.pin;
  if (active !== null) {
    return Math.min(count - 1, Math.max(0, Math.floor(active.hourIndex)));
  }
  return Math.min(count - 1, Math.max(0, scene.selectedHourIndex));
}

/** Resolves the active hour's UTC `validAt` string for linking companion views (Sounding, Hodograph). */
export function activeValidAt(
  state: MeteogramSelectionState,
  scene: Pick<SelectionSceneGeometry, "hourValidAts" | "selectedHourIndex">,
): string | null {
  if (scene.hourValidAts.length === 0) return state.validAt;
  return scene.hourValidAts[activeHourIndex(state, scene)] ?? state.validAt;
}

/** Updates ephemeral hover state for a scene-coordinate pointer position. */
export function pointerMove(
  state: MeteogramSelectionState,
  scene: SelectionSceneGeometry,
  x: number,
  y: number,
): MeteogramSelectionState {
  const hourIndex = hourAtX(scene, x);
  if (hourIndex === null) {
    return pointerLeave(state);
  }
  const altitudeM =
    y >= scene.scales.plotTop && y <= scene.scales.plotTop + scene.scales.plotHeight
      ? nearestBarbAltitude(scene, hourIndex, y)
      : null;
  if (
    state.hover !== null &&
    state.hover.hourIndex === hourIndex &&
    state.hover.altitudeM === altitudeM
  ) {
    return state;
  }
  return {
    ...state,
    hover: { hourIndex, altitudeM },
    validAt: validAtFor(scene, hourIndex) ?? state.validAt,
  };
}

/** Clears hover while retaining any active pin (and restoring pinned/null `validAt`). */
export function pointerLeave(
  state: MeteogramSelectionState,
  scene?: Pick<SelectionSceneGeometry, "hourValidAts">,
): MeteogramSelectionState {
  if (state.hover === null) return state;
  const nextValidAt =
    state.pin === null
      ? null
      : scene
        ? (scene.hourValidAts[state.pin.hourIndex] ?? state.validAt)
        : state.validAt;
  return {
    hover: null,
    pin: state.pin,
    validAt: nextValidAt,
  };
}

/**
 * Pins (or toggles off if clicking the exact same pinned hour & altitude) at
 * scene coordinates `(x, y)`. Clicking outside the plot clears the pin.
 */
export function pointerPin(
  state: MeteogramSelectionState,
  scene: SelectionSceneGeometry,
  x: number,
  y: number,
): MeteogramSelectionState {
  const hourIndex = hourAtX(scene, x);
  if (hourIndex === null) return clearPin(state);
  const altitudeM =
    y >= scene.scales.plotTop && y <= scene.scales.plotTop + scene.scales.plotHeight
      ? nearestBarbAltitude(scene, hourIndex, y)
      : null;
  if (
    state.pin !== null &&
    state.pin.hourIndex === hourIndex &&
    state.pin.altitudeM === altitudeM
  ) {
    return {
      hover: state.hover,
      pin: null,
      validAt: state.hover ? validAtFor(scene, state.hover.hourIndex) : null,
    };
  }
  return {
    hover: state.hover,
    pin: { hourIndex, altitudeM },
    validAt: validAtFor(scene, hourIndex),
  };
}

/** Clears the pinned selection while keeping any active hover. */
export function clearPin(state: MeteogramSelectionState): MeteogramSelectionState {
  if (state.pin === null) return state;
  return {
    hover: state.hover,
    pin: null,
    validAt: state.hover ? state.validAt : null,
  };
}

/** Directly pins a specific hour index (and optional altitude). */
export function selectHour(
  state: MeteogramSelectionState,
  scene: SelectionSceneGeometry,
  hourIndex: number,
  altitudeM: number | null = null,
): MeteogramSelectionState {
  if (scene.scales.hourCount === 0) return state;
  const clamped = clampHour(scene, hourIndex);
  return {
    hover: null,
    pin: { hourIndex: clamped, altitudeM },
    validAt: validAtFor(scene, clamped),
  };
}

/** Directly pins the hour matching `validAt` (timestamp comparison), preserving altitude. */
export function selectValidAt(
  state: MeteogramSelectionState,
  scene: SelectionSceneGeometry,
  validAt: string,
): MeteogramSelectionState {
  const targetMs = Date.parse(validAt);
  if (Number.isNaN(targetMs)) return state;
  const index = scene.hourValidAts.findIndex((candidate) => Date.parse(candidate) === targetMs);
  if (index === -1) return state;
  const altitudeM = state.pin?.altitudeM ?? state.hover?.altitudeM ?? null;
  return {
    hover: null,
    pin: { hourIndex: index, altitudeM },
    validAt: scene.hourValidAts[index],
  };
}

/**
 * Steps the pinned hour left (`-1`) or right (`+1`) for keyboard arrow
 * navigation, clamping to the rendered window and preserving altitude.
 */
export function stepHour(
  state: MeteogramSelectionState,
  scene: SelectionSceneGeometry,
  delta: -1 | 1,
): MeteogramSelectionState {
  if (scene.scales.hourCount === 0) return state;
  const current = state.pin?.hourIndex ?? state.hover?.hourIndex ?? scene.selectedHourIndex;
  const nextIndex = clampHour(scene, current + delta);
  const altitudeM = state.pin?.altitudeM ?? state.hover?.altitudeM ?? null;
  return {
    hover: null,
    pin: { hourIndex: nextIndex, altitudeM },
    validAt: validAtFor(scene, nextIndex),
  };
}

/**
 * Steps the pinned altitude up (`+1`) or down (`-1`) across the active hour's
 * drawn wind barbs for keyboard Up/Down arrow navigation.
 */
export function stepLevel(
  state: MeteogramSelectionState,
  scene: SelectionSceneGeometry,
  delta: -1 | 1,
): MeteogramSelectionState {
  if (scene.scales.hourCount === 0) return state;
  const hourIndex = clampHour(
    scene,
    state.pin?.hourIndex ?? state.hover?.hourIndex ?? scene.selectedHourIndex,
  );
  const ladder = barbsForHourSorted(scene, hourIndex);
  if (ladder.length === 0) {
    return {
      hover: null,
      pin: { hourIndex, altitudeM: null },
      validAt: validAtFor(scene, hourIndex),
    };
  }
  const currentAlt = state.pin?.altitudeM ?? state.hover?.altitudeM ?? null;
  let nextIdx: number;
  if (currentAlt === null) {
    nextIdx = delta > 0 ? 0 : ladder.length - 1;
  } else {
    let closest = 0;
    let bestDiff = Math.abs(ladder[0].altitudeM - currentAlt);
    for (let i = 1; i < ladder.length; i += 1) {
      const diff = Math.abs(ladder[i].altitudeM - currentAlt);
      if (diff < bestDiff) {
        closest = i;
        bestDiff = diff;
      }
    }
    nextIdx = Math.min(ladder.length - 1, Math.max(0, closest + delta));
  }
  return {
    hover: null,
    pin: { hourIndex, altitudeM: ladder[nextIdx].altitudeM },
    validAt: validAtFor(scene, hourIndex),
  };
}

/**
 * Carries an active pin across scene rebuilds (model switches, day changes,
 * resizes) by matching `state.validAt` back into the new scene's rendered hours.
 */
export function reconcileSelection(
  state: MeteogramSelectionState,
  scene: SelectionSceneGeometry,
): MeteogramSelectionState {
  if (state.pin === null && state.validAt === null) return state;
  if (scene.scales.hourCount === 0) {
    return { hover: null, pin: null, validAt: null };
  }
  if (state.validAt !== null) {
    const targetMs = Date.parse(state.validAt);
    if (!Number.isNaN(targetMs)) {
      const matched = scene.hourValidAts.findIndex((item) => Date.parse(item) === targetMs);
      if (matched !== -1) {
        if (state.pin && state.pin.hourIndex === matched) return state;
        return {
          hover: null,
          pin: { hourIndex: matched, altitudeM: state.pin?.altitudeM ?? null },
          validAt: scene.hourValidAts[matched],
        };
      }
    }
  }
  if (state.pin !== null) {
    const clamped = clampHour(scene, state.pin.hourIndex);
    return {
      hover: null,
      pin: { hourIndex: clamped, altitudeM: state.pin.altitudeM },
      validAt: validAtFor(scene, clamped),
    };
  }
  return { hover: null, pin: null, validAt: null };
}

/**
 * Picks the peak-w* hour in `profile`, scoped to `selectedDay` (in `timeZone`)
 * when provided and non-empty; falls back to the full profile only when
 * `selectedDay` is null/omitted or matches no hours.
 */
export function defaultValidAtFor(
  profile: SiteForecast,
  selectedDay?: string | null,
  timeZone?: string,
): string | null {
  if (profile.hours.length === 0) return null;
  const tz = timeZone ?? profile.site.timeZone ?? "UTC";
  const scoped =
    selectedDay != null
      ? profile.hours.filter((hour) => localDateKey(hour.validAt, tz) === selectedDay)
      : [];
  const candidates = scoped.length > 0 ? scoped : profile.hours;
  let bestIndex = 0;
  let bestW = p50(candidates[0].derived.thermalVelocityMps) ?? 0;
  for (let i = 1; i < candidates.length; i += 1) {
    const w = p50(candidates[i].derived.thermalVelocityMps) ?? 0;
    if (w > bestW) {
      bestW = w;
      bestIndex = i;
    }
  }
  return candidates[bestIndex].validAt;
}
