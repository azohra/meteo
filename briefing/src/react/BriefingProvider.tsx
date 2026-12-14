"use client";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type {
  ModelCatalogue,
  ObservationDocument,
  SiteContext,
  SiteForecast,
  SitesCatalogue,
  SmokeDocument,
} from "../contract.js";
import { localDateKey } from "../derive/day-window.js";
import type { ObservedStationSeries } from "../observations.js";
import type { LaunchWindowArc } from "../scene/types.js";
import { createBriefingStore, type BriefingSnapshot, type BriefingStore } from "../client/index.js";
import type { TransportFetch } from "../transport.js";
import { resolveDisplayUnits, type DisplayUnits, type ResolvedDisplayUnits } from "../units.js";
import {
  BriefingDataContext,
  BriefingSelectionContext,
  useBriefing,
  useBriefingContext,
  useBriefingDataContext,
  useBriefingSelectionContext,
  type BriefingContextValue,
  type BriefingDataContextValue,
  type BriefingSelectionContextValue,
} from "./BriefingContext.js";

export {
  BriefingDataContext,
  BriefingSelectionContext,
  useBriefing,
  useBriefingContext,
  useBriefingDataContext,
  useBriefingSelectionContext,
  type BriefingContextValue,
  type BriefingDataContextValue,
  type BriefingSelectionContextValue,
};

export interface BriefingProviderProps {
  /** Live published dataset root URL — automatically creates and manages a `BriefingStore`. */
  baseUrl?: string;
  /** Pre-created external `BriefingStore` instance. */
  store?: BriefingStore;
  fetch?: TransportFetch;
  pollIntervalMs?: number;
  siteSlugs?: readonly string[];
  /** Preloaded single forecast shorthand. */
  profile?: SiteForecast | null;
  /** Preloaded forecasts (array or keyed record). */
  forecasts?: ReadonlyArray<SiteForecast> | Readonly<Record<string, SiteForecast>>;
  smoke?: SmokeDocument | null;
  observations?: ObservationDocument | null;
  aotObservations?: ObservationDocument | null;
  stationObservations?: ObservedStationSeries | null;
  siteContext?: SiteContext | null;
  models?: ModelCatalogue | null;
  sites?: SitesCatalogue | null;
  launch?: { name?: string; elevationM: number } | null;
  launchWindows?: ReadonlyArray<LaunchWindowArc>;
  timeZone?: string;
  selectedSite?: string;
  defaultSite?: string;
  onSelectSite?: (siteSlug: string) => void;
  selectedModel?: string;
  defaultModel?: string;
  onSelectModel?: (modelSlug: string) => void;
  selectedDay?: string | null;
  defaultDay?: string | null;
  onSelectDay?: (dateKey: string | null) => void;
  selectedValidAt?: string | null;
  defaultValidAt?: string | null;
  onSelectValidAt?: (validAt: string | null) => void;
  units?: DisplayUnits;
  defaultUnits?: DisplayUnits;
  onUnitsChange?: (units: ResolvedDisplayUnits) => void;
  children?: ReactNode;
}

const EMPTY_SNAPSHOT: BriefingSnapshot = {
  status: "ready",
  refreshing: false,
  runs: null,
  models: null,
  sites: null,
  siteContext: null,
  selectedSite: null,
  selectedModel: null,
  forecasts: {},
  forecastsByModel: {},
  activeForecast: null,
  smoke: {},
  activeSmoke: null,
  observations: {},
  activeObservation: null,
  aotObservations: {},
  activeAotObservation: null,
  misses: {},
  lastUpdatedMs: null,
  error: null,
};

function normalizeForecastRecord(
  profile: SiteForecast | null | undefined,
  forecasts: ReadonlyArray<SiteForecast> | Readonly<Record<string, SiteForecast>> | undefined,
): Record<string, SiteForecast> {
  const out: Record<string, SiteForecast> = {};
  if (profile) {
    out[`${profile.model}/${profile.site.id}`] = profile;
  }
  if (Array.isArray(forecasts)) {
    for (const doc of forecasts) {
      out[`${doc.model}/${doc.site.id}`] = doc;
    }
  } else if (forecasts && typeof forecasts === "object") {
    for (const [key, doc] of Object.entries(forecasts)) {
      const normalizedKey = key.includes("/") ? key : `${doc.model}/${doc.site.id}`;
      out[normalizedKey] = doc;
    }
  }
  return out;
}

export function BriefingProvider(props: BriefingProviderProps) {
  const {
    baseUrl,
    store: externalStore,
    fetch: fetchImpl,
    pollIntervalMs,
    siteSlugs,
    profile: profileProp,
    forecasts: forecastsProp,
    smoke: smokeProp,
    observations: observationsProp,
    aotObservations: aotObservationsProp,
    stationObservations = null,
    siteContext: siteContextProp,
    models: modelsProp,
    sites: sitesProp,
    launch: launchProp,
    launchWindows,
    timeZone: timeZoneProp,
    selectedSite: controlledSite,
    defaultSite,
    onSelectSite,
    selectedModel: controlledModel,
    defaultModel,
    onSelectModel,
    selectedDay: controlledDay,
    defaultDay,
    onSelectDay,
    selectedValidAt: controlledValidAt,
    defaultValidAt,
    onSelectValidAt,
    units: controlledUnits,
    defaultUnits,
    onUnitsChange,
    children,
  } = props;

  const siteSlugsKey = siteSlugs?.join(",") ?? "";

  const ownedStore = useMemo(() => {
    if (externalStore || !baseUrl) return null;
    return createBriefingStore({
      baseUrl,
      fetch: fetchImpl,
      pollIntervalMs,
      siteSlugs,
      initialSite: controlledSite ?? defaultSite,
      initialModel: controlledModel ?? defaultModel,
    });
  }, [externalStore, baseUrl, fetchImpl, pollIntervalMs, siteSlugsKey]);

  const activeStore = externalStore ?? ownedStore;

  useEffect(() => {
    if (!ownedStore) return;
    ownedStore.start();
    return () => ownedStore.stop();
  }, [ownedStore]);

  useEffect(() => {
    if (activeStore && controlledSite !== undefined) {
      activeStore.selectSite(controlledSite);
    }
  }, [activeStore, controlledSite]);

  useEffect(() => {
    if (activeStore && controlledModel !== undefined) {
      activeStore.selectModel(controlledModel);
    }
  }, [activeStore, controlledModel]);

  const subscribe = useCallback(
    (listener: () => void) => (activeStore ? activeStore.subscribe(listener) : () => {}),
    [activeStore],
  );
  const getSnapshot = useCallback(
    () => (activeStore ? activeStore.getSnapshot() : EMPTY_SNAPSHOT),
    [activeStore],
  );
  const storeSnap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  const staticForecasts = useMemo(
    () => normalizeForecastRecord(profileProp, forecastsProp),
    [profileProp, forecastsProp],
  );

  const mergedForecasts = useMemo(() => {
    if (!activeStore) return staticForecasts;
    return { ...staticForecasts, ...storeSnap.forecasts };
  }, [activeStore, staticForecasts, storeSnap.forecasts]);

  const [uncontrolledSite, setUncontrolledSite] = useState<string | null>(defaultSite ?? null);
  const [uncontrolledModel, setUncontrolledModel] = useState<string | null>(defaultModel ?? null);
  const [uncontrolledDay, setUncontrolledDay] = useState<string | null>(defaultDay ?? null);
  const [uncontrolledValidAt, setUncontrolledValidAt] = useState<string | null>(
    defaultValidAt ?? null,
  );
  const [uncontrolledUnits, setUncontrolledUnits] = useState<ResolvedDisplayUnits>(() =>
    resolveDisplayUnits(defaultUnits),
  );

  const firstForecast = useMemo(
    () => profileProp ?? Object.values(mergedForecasts)[0] ?? null,
    [profileProp, mergedForecasts],
  );

  const resolvedSite =
    controlledSite ??
    uncontrolledSite ??
    storeSnap.selectedSite ??
    firstForecast?.site.id ??
    sitesProp?.sites[0]?.slug ??
    null;

  const forecastsByModel = useMemo(() => {
    const out: Record<string, SiteForecast> = {};
    if (resolvedSite === null) return out;
    const modelOrder = (modelsProp ?? storeSnap.models)?.models.map((m) => m.slug) ?? [];
    for (const mSlug of modelOrder) {
      const doc = mergedForecasts[`${mSlug}/${resolvedSite}`];
      if (doc) out[mSlug] = doc;
    }
    for (const doc of Object.values(mergedForecasts)) {
      if (doc.site.id === resolvedSite && !(doc.model in out)) {
        out[doc.model] = doc;
      }
    }
    return out;
  }, [resolvedSite, mergedForecasts, modelsProp, storeSnap.models]);

  const resolvedModel =
    controlledModel ??
    uncontrolledModel ??
    storeSnap.selectedModel ??
    profileProp?.model ??
    Object.keys(forecastsByModel)[0] ??
    null;

  const activeProfile =
    (resolvedModel !== null ? forecastsByModel[resolvedModel] : null) ??
    Object.values(forecastsByModel)[0] ??
    profileProp ??
    null;

  const resolvedSites = sitesProp ?? storeSnap.sites;
  const resolvedModels = modelsProp ?? storeSnap.models;
  const resolvedContext = siteContextProp ?? storeSnap.siteContext;

  const siteEntry = resolvedSites?.sites.find((s) => s.slug === resolvedSite);
  const resolvedTimeZone =
    timeZoneProp ?? activeProfile?.site.timeZone ?? siteEntry?.timeZone ?? "UTC";

  const availableDays = useMemo(() => {
    if (!activeProfile) return [];
    const seen = new Set<string>();
    const days: string[] = [];
    for (const hour of activeProfile.hours) {
      const key = localDateKey(hour.validAt, resolvedTimeZone);
      if (!seen.has(key)) {
        seen.add(key);
        days.push(key);
      }
    }
    return days;
  }, [activeProfile, resolvedTimeZone]);

  const resolvedDay = useMemo(() => {
    const requested = controlledDay !== undefined ? controlledDay : uncontrolledDay;
    if (requested !== null && (availableDays.length === 0 || availableDays.includes(requested))) {
      return requested;
    }
    return availableDays[0] ?? null;
  }, [controlledDay, uncontrolledDay, availableDays]);

  const [trackedDay, setTrackedDay] = useState<string | null>(resolvedDay);
  const [trackedSite, setTrackedSite] = useState<string | null>(resolvedSite);
  if (resolvedDay !== trackedDay || resolvedSite !== trackedSite) {
    const dayChanged = trackedDay !== null && resolvedDay !== trackedDay;
    const siteChanged = trackedSite !== null && resolvedSite !== trackedSite;
    setTrackedDay(resolvedDay);
    setTrackedSite(resolvedSite);
    if (
      (dayChanged || siteChanged) &&
      controlledValidAt === undefined &&
      uncontrolledValidAt !== null
    ) {
      setUncontrolledValidAt(null);
    }
  }

  const resolvedValidAt = controlledValidAt !== undefined ? controlledValidAt : uncontrolledValidAt;

  const hasControlledUnits = controlledUnits !== undefined;
  const controlledSpeed = controlledUnits?.speed;
  const controlledAltitude = controlledUnits?.altitude;
  const controlledTemperature = controlledUnits?.temperature;
  const controlledPressure = controlledUnits?.pressure;

  const resolvedUnits = useMemo(
    () =>
      hasControlledUnits
        ? resolveDisplayUnits({
            speed: controlledSpeed,
            altitude: controlledAltitude,
            temperature: controlledTemperature,
            pressure: controlledPressure,
          })
        : uncontrolledUnits,
    [
      hasControlledUnits,
      controlledSpeed,
      controlledAltitude,
      controlledTemperature,
      controlledPressure,
      uncontrolledUnits,
    ],
  );

  const resolvedUnitsRef = useRef<ResolvedDisplayUnits>(resolvedUnits);
  resolvedUnitsRef.current = resolvedUnits;

  const resolvedLaunch = useMemo(() => {
    if (launchProp != null) return launchProp;
    if (resolvedSite && resolvedContext?.sites[resolvedSite]) {
      return {
        name: siteEntry?.name ?? activeProfile?.site.name,
        elevationM: resolvedContext.sites[resolvedSite].elevation.elevationM,
      };
    }
    return null;
  }, [launchProp, resolvedSite, resolvedContext, siteEntry, activeProfile]);

  const selectSite = useCallback(
    (siteSlug: string) => {
      if (controlledSite === undefined) {
        setUncontrolledSite(siteSlug);
      }
      if (controlledValidAt === undefined) {
        setUncontrolledValidAt(null);
      }
      activeStore?.selectSite(siteSlug);
      onSelectSite?.(siteSlug);
    },
    [activeStore, controlledSite, controlledValidAt, onSelectSite],
  );

  const selectModel = useCallback(
    (modelSlug: string) => {
      if (controlledModel === undefined) {
        setUncontrolledModel(modelSlug);
      }
      activeStore?.selectModel(modelSlug);
      onSelectModel?.(modelSlug);
    },
    [activeStore, controlledModel, onSelectModel],
  );

  const selectDay = useCallback(
    (dateKey: string | null) => {
      if (controlledDay === undefined) {
        setUncontrolledDay(dateKey);
      }
      if (controlledValidAt === undefined) {
        setUncontrolledValidAt(null);
      }
      onSelectDay?.(dateKey);
    },
    [controlledDay, controlledValidAt, onSelectDay],
  );

  const selectValidAt = useCallback(
    (validAt: string | null) => {
      if (controlledValidAt === undefined) {
        setUncontrolledValidAt(validAt);
      }
      onSelectValidAt?.(validAt);
    },
    [controlledValidAt, onSelectValidAt],
  );

  const setUnits = useCallback(
    (next: DisplayUnits | ((prev: ResolvedDisplayUnits) => DisplayUnits)) => {
      const current = resolvedUnitsRef.current;
      const updated = resolveDisplayUnits(
        typeof next === "function" ? next(current) : next,
        current,
      );
      if (!hasControlledUnits) {
        setUncontrolledUnits((prev) =>
          resolveDisplayUnits(typeof next === "function" ? next(prev) : next, prev),
        );
      }
      onUnitsChange?.(updated);
    },
    [hasControlledUnits, onUnitsChange],
  );

  const refresh = useCallback(
    () => (activeStore ? activeStore.refresh() : Promise.resolve()),
    [activeStore],
  );

  const dataValue = useMemo<BriefingDataContextValue>(
    () => ({
      status: activeStore ? storeSnap.status : "ready",
      refreshing: activeStore ? storeSnap.refreshing : false,
      error: activeStore ? storeSnap.error : null,
      models: resolvedModels,
      sites: resolvedSites,
      siteContext: resolvedContext,
      forecasts: mergedForecasts,
      forecastsByModel,
      profile: activeProfile,
      smoke: smokeProp !== undefined ? smokeProp : storeSnap.activeSmoke,
      observations: observationsProp !== undefined ? observationsProp : storeSnap.activeObservation,
      aotObservations:
        aotObservationsProp !== undefined ? aotObservationsProp : storeSnap.activeAotObservation,
      stationObservations,
      launch: resolvedLaunch,
      launchWindows,
      timeZone: resolvedTimeZone,
      selectedSite: resolvedSite,
      selectedModel: resolvedModel,
      selectedDay: resolvedDay,
      availableDays,
      units: resolvedUnits,
      selectSite,
      selectModel,
      selectDay,
      setUnits,
      refresh,
    }),
    [
      activeStore,
      storeSnap,
      resolvedModels,
      resolvedSites,
      resolvedContext,
      mergedForecasts,
      forecastsByModel,
      activeProfile,
      smokeProp,
      observationsProp,
      aotObservationsProp,
      stationObservations,
      resolvedLaunch,
      launchWindows,
      resolvedTimeZone,
      resolvedSite,
      resolvedModel,
      resolvedDay,
      availableDays,
      resolvedUnits,
      selectSite,
      selectModel,
      selectDay,
      setUnits,
      refresh,
    ],
  );

  const selectionValue = useMemo<BriefingSelectionContextValue>(
    () => ({
      selectedValidAt: resolvedValidAt,
      selectValidAt,
    }),
    [resolvedValidAt, selectValidAt],
  );

  return (
    <BriefingDataContext.Provider value={dataValue}>
      <BriefingSelectionContext.Provider value={selectionValue}>
        {children}
      </BriefingSelectionContext.Provider>
    </BriefingDataContext.Provider>
  );
}
