"use client";
import { createContext, useContext, useMemo } from "react";
import type {
  ModelCatalogue,
  ObservationDocument,
  SiteContext,
  SiteForecast,
  SitesCatalogue,
  SmokeDocument,
} from "../contract.js";
import type { ObservedStationSeries } from "../observations.js";
import type { LaunchWindowArc } from "../scene/types.js";
import type { BriefingSnapshot, BriefingStoreError } from "../client/store.js";
import type { DisplayUnits, ResolvedDisplayUnits } from "../units.js";

export interface BriefingDataContextValue {
  status: BriefingSnapshot["status"];
  refreshing: boolean;
  error: BriefingStoreError | null;
  models: ModelCatalogue | null;
  sites: SitesCatalogue | null;
  siteContext: SiteContext | null;
  /** All forecasts available across sites/models (keyed `${model}/${site}`). */
  forecasts: Readonly<Record<string, SiteForecast>>;
  /** Forecasts for the active site, keyed by model slug. */
  forecastsByModel: Readonly<Record<string, SiteForecast>>;
  /** Active site's currently selected model forecast. */
  profile: SiteForecast | null;
  smoke: SmokeDocument | null;
  observations: ObservationDocument | null;
  aotObservations: ObservationDocument | null;
  stationObservations: ObservedStationSeries | null;
  launch: { name?: string; elevationM: number } | null;
  launchWindows: ReadonlyArray<LaunchWindowArc> | undefined;
  timeZone: string;
  selectedSite: string | null;
  selectedModel: string | null;
  selectedDay: string | null;
  availableDays: ReadonlyArray<string>;
  units: ResolvedDisplayUnits;
  selectSite(siteSlug: string): void;
  selectModel(modelSlug: string): void;
  selectDay(dateKey: string | null): void;
  setUnits(next: DisplayUnits | ((prev: ResolvedDisplayUnits) => DisplayUnits)): void;
  refresh(): Promise<void>;
}

export interface BriefingSelectionContextValue {
  selectedValidAt: string | null;
  selectValidAt(validAt: string | null): void;
}

export interface BriefingContextValue
  extends BriefingDataContextValue, BriefingSelectionContextValue {}

const NOOP_SELECT_VALID_AT = (_validAt: string | null) => {};

export const BriefingDataContext = createContext<BriefingDataContextValue | null>(null);
export const BriefingSelectionContext = createContext<BriefingSelectionContextValue | null>(null);

/** Subscribes to briefing data and navigation state without re-rendering on hour hover/selection. */
export function useBriefingDataContext(): BriefingDataContextValue | null {
  return useContext(BriefingDataContext);
}

/** Subscribes only to the active hour selection (`selectedValidAt` + `selectValidAt`). */
export function useBriefingSelectionContext(): BriefingSelectionContextValue | null {
  return useContext(BriefingSelectionContext);
}

/** Nullable combined context lookup for standalone-capable components. */
export function useBriefingContext(): BriefingContextValue | null {
  const data = useContext(BriefingDataContext);
  const selection = useContext(BriefingSelectionContext);
  return useMemo(() => {
    if (data === null) return null;
    return {
      ...data,
      selectedValidAt: selection?.selectedValidAt ?? null,
      selectValidAt: selection?.selectValidAt ?? NOOP_SELECT_VALID_AT,
    };
  }, [data, selection]);
}

/** Returns the ambient `BriefingContextValue`, throwing if called outside `<BriefingProvider>`. */
export function useBriefing(): BriefingContextValue {
  const ctx = useBriefingContext();
  if (ctx === null) {
    throw new Error("useBriefing must be used inside a <BriefingProvider>.");
  }
  return ctx;
}
