/* Framework-free briefing client store and pure interaction state reducer:
   zero React, zero DOM assumptions, zero node: imports, and zero view imports. */
export {
  createBriefingStore,
  DEFAULT_BRIEFING_POLL_INTERVAL_MS,
  type BriefingSnapshot,
  type BriefingStore,
  type BriefingStoreError,
  type BriefingStoreInitialData,
  type BriefingStoreOptions,
} from "./store.js";
export {
  activeHourIndex,
  activeSelection,
  activeValidAt,
  clearPin,
  createMeteogramSelectionState,
  defaultValidAtFor,
  pointerLeave,
  pointerMove,
  pointerPin,
  reconcileSelection,
  selectHour,
  selectValidAt,
  stepHour,
  stepLevel,
  type MeteogramSelectionState,
  type SelectionBarbGeometry,
  type SelectionPoint,
  type SelectionSceneGeometry,
} from "./selection.js";
export type {
  AltitudeUnit,
  DisplayUnits,
  PressureUnit,
  ResolvedDisplayUnits,
  SpeedUnit,
  TemperatureUnit,
} from "../units.js";
