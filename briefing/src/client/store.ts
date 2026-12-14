import type {
  ModelCatalogue,
  ObservationDocument,
  RunsIndex,
  SiteContext,
  SiteForecast,
  SitesCatalogue,
  SmokeDocument,
} from "../contract.js";
import {
  loadForecast,
  loadModels,
  loadObservation,
  loadRuns,
  loadSiteContext,
  loadSites,
  loadSmoke,
  TransportHttpError,
  type DocumentMiss,
  type RetryOptions,
  type TransportFetch,
} from "../transport.js";

export const DEFAULT_BRIEFING_POLL_INTERVAL_MS = 300_000;

export interface BriefingStoreError {
  stage: "catalogue" | "runs" | "forecast" | "smoke" | "observation";
  message: string;
  status?: number;
  url?: string;
}

export interface BriefingStoreInitialData {
  runs?: RunsIndex | null;
  models?: ModelCatalogue | null;
  sites?: SitesCatalogue | null;
  siteContext?: SiteContext | null;
  forecasts?: Readonly<Record<string, SiteForecast>>;
  smoke?: Readonly<Record<string, SmokeDocument>>;
  observations?: Readonly<Record<string, ObservationDocument>>;
  aotObservations?: Readonly<Record<string, ObservationDocument>>;
}

export interface BriefingStoreOptions {
  /** Published dataset root URL (trailing slash tolerated). */
  baseUrl: string;
  /** Optional custom fetch implementation; defaults to `globalThis.fetch`. */
  fetch?: TransportFetch;
  /** Polling interval for `runs.json`, ms. Default 300_000 (5 min); 0 disables automatic polling. */
  pollIntervalMs?: number;
  /** Optional site slugs to keep loaded in addition to the active site (e.g. for multi-site overview). */
  siteSlugs?: readonly string[];
  /** Initial active site slug (defaults to first catalogued site). */
  initialSite?: string;
  /** Initial active model slug (defaults to first catalogued model). */
  initialModel?: string;
  /** Retry options forwarded to manifest-paired transport loaders. */
  retry?: RetryOptions;
  /** Optional SSR/preloaded initial data for immediate first paint. */
  initial?: BriefingStoreInitialData;
}

export interface BriefingSnapshot {
  status: "idle" | "loading" | "ready" | "error";
  /** True while a refresh is in flight over already-loaded data (stale-while-revalidate). */
  refreshing: boolean;
  runs: RunsIndex | null;
  models: ModelCatalogue | null;
  sites: SitesCatalogue | null;
  siteContext: SiteContext | null;
  selectedSite: string | null;
  selectedModel: string | null;
  /** All loaded forecasts keyed by `${modelSlug}/${siteSlug}`. */
  forecasts: Readonly<Record<string, SiteForecast>>;
  /** Forecasts for `selectedSite`, keyed by `modelSlug`. */
  forecastsByModel: Readonly<Record<string, SiteForecast>>;
  /** Active forecast for `(selectedModel, selectedSite)`, or null. */
  activeForecast: SiteForecast | null;
  /** Loaded smoke documents keyed by `${smokeModelSlug}/${siteSlug}`. */
  smoke: Readonly<Record<string, SmokeDocument>>;
  /** First available smoke document for `selectedSite`, or null. */
  activeSmoke: SmokeDocument | null;
  /** Loaded downward-shortwave observation documents keyed by `${obsModelSlug}/${siteSlug}`. */
  observations: Readonly<Record<string, ObservationDocument>>;
  /** First available downward-shortwave observation document for `selectedSite`, or null. */
  activeObservation: ObservationDocument | null;
  /** Loaded AOT observation documents keyed by `${obsModelSlug}/${siteSlug}`. */
  aotObservations: Readonly<Record<string, ObservationDocument>>;
  /** First available AOT observation document for `selectedSite`, or null. */
  activeAotObservation: ObservationDocument | null;
  /** Non-fatal document misses keyed by `${modelSlug}/${siteSlug}` or catalogue key. */
  misses: Readonly<Record<string, DocumentMiss>>;
  lastUpdatedMs: number | null;
  error: BriefingStoreError | null;
}

export interface BriefingStore {
  getSnapshot(): BriefingSnapshot;
  subscribe(listener: () => void): () => void;
  start(): void;
  stop(): void;
  refresh(): Promise<void>;
  selectSite(siteSlug: string): void;
  selectModel(modelSlug: string): void;
  destroy(): void;
}

function docKey(modelSlug: string, siteSlug: string): string {
  return `${modelSlug}/${siteSlug}`;
}

function isMiss<T extends object>(value: T | DocumentMiss): value is DocumentMiss {
  return "miss" in value;
}

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && error.name === "AbortError")
  );
}

function toStoreError(stage: BriefingStoreError["stage"], error: unknown): BriefingStoreError {
  if (error instanceof TransportHttpError) {
    return { stage, message: error.message, status: error.status, url: error.url };
  }
  return {
    stage,
    message: error instanceof Error ? error.message : String(error),
  };
}

function defaultFetch(): TransportFetch {
  return (url, init) => globalThis.fetch(url, init);
}

function isAotObservationDocument(doc: ObservationDocument): boolean {
  if (doc.quantity === "aot") return true;
  if (doc.quantity === "downwardShortwave") return false;
  const first = doc.observations[0];
  return first !== undefined && "aot" in first;
}

/**
 * Creates a framework-free reactive client store for a published meteo
 * briefing dataset. Polls `runs.json`, loads catalogues (`models.json`,
 * `sites.json`, `site-context.json`), and fetches coherent manifest-paired
 * site forecasts, smoke documents, and GOES observation series with
 * stale-while-revalidate caching and `AbortController` cleanup.
 */
export function createBriefingStore(options: BriefingStoreOptions): BriefingStore {
  const fetchImpl = options.fetch ?? defaultFetch();
  const baseUrl = options.baseUrl;
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_BRIEFING_POLL_INTERVAL_MS;
  const configuredSites = options.siteSlugs ? [...options.siteSlugs] : [];
  const retry = options.retry;

  let runs: RunsIndex | null = options.initial?.runs ?? null;
  let models: ModelCatalogue | null = options.initial?.models ?? null;
  let sites: SitesCatalogue | null = options.initial?.sites ?? null;
  let siteContext: SiteContext | null = options.initial?.siteContext ?? null;
  let selectedSite: string | null =
    options.initialSite ?? configuredSites[0] ?? sites?.sites[0]?.slug ?? null;
  let selectedModel: string | null = options.initialModel ?? models?.models[0]?.slug ?? null;

  let forecasts: Record<string, SiteForecast> = { ...(options.initial?.forecasts ?? {}) };
  let smoke: Record<string, SmokeDocument> = { ...(options.initial?.smoke ?? {}) };
  let observations: Record<string, ObservationDocument> = {
    ...(options.initial?.observations ?? {}),
  };
  let aotObservations: Record<string, ObservationDocument> = {
    ...(options.initial?.aotObservations ?? {}),
  };
  let misses: Record<string, DocumentMiss> = {};

  const hasInitialData =
    Object.keys(forecasts).length > 0 || models !== null || sites !== null || runs !== null;
  let status: BriefingSnapshot["status"] = hasInitialData ? "ready" : "idle";
  let refreshing = false;
  let lastUpdatedMs: number | null = hasInitialData ? Date.now() : null;
  let error: BriefingStoreError | null = null;

  let loadedRunStamp = new Map<string, string>();
  const listeners = new Set<() => void>();

  let destroyed = false;
  let running = false;
  let pollTimer: ReturnType<typeof setTimeout> | undefined;
  let activeController: AbortController | null = null;
  let visibilityHandler: (() => void) | null = null;

  const buildSnapshot = (): BriefingSnapshot => {
    const forecastsByModel: Record<string, SiteForecast> = {};
    if (selectedSite !== null) {
      const modelOrder = models ? models.models.map((m) => m.slug) : [];
      for (const modelSlug of modelOrder) {
        const found = forecasts[docKey(modelSlug, selectedSite)];
        if (found) forecastsByModel[modelSlug] = found;
      }
      for (const [key, doc] of Object.entries(forecasts)) {
        const slash = key.indexOf("/");
        if (slash === -1) continue;
        const mSlug = key.slice(0, slash);
        const sSlug = key.slice(slash + 1);
        if (sSlug === selectedSite && !(mSlug in forecastsByModel)) {
          forecastsByModel[mSlug] = doc;
        }
      }
    }

    const activeForecast =
      selectedSite !== null && selectedModel !== null
        ? (forecasts[docKey(selectedModel, selectedSite)] ??
          Object.values(forecastsByModel)[0] ??
          null)
        : null;

    let activeSmoke: SmokeDocument | null = null;
    let activeObservation: ObservationDocument | null = null;
    let activeAotObservation: ObservationDocument | null = null;
    if (selectedSite !== null) {
      for (const smokeModel of models?.smokeModels ?? []) {
        const doc = smoke[docKey(smokeModel.slug, selectedSite)];
        if (doc) {
          activeSmoke = doc;
          break;
        }
      }
      if (activeSmoke === null) {
        const suffix = `/${selectedSite}`;
        for (const [key, doc] of Object.entries(smoke)) {
          if (key.endsWith(suffix)) {
            activeSmoke = doc;
            break;
          }
        }
      }

      for (const obsModel of models?.observationModels ?? []) {
        const key = docKey(obsModel.slug, selectedSite);
        if (obsModel.quantity === "aot") {
          if (activeAotObservation === null && aotObservations[key]) {
            activeAotObservation = aotObservations[key];
          }
        } else {
          if (activeObservation === null && observations[key]) {
            activeObservation = observations[key];
          }
        }
      }
      const suffix = `/${selectedSite}`;
      if (activeObservation === null) {
        for (const [key, doc] of Object.entries(observations)) {
          if (key.endsWith(suffix)) {
            activeObservation = doc;
            break;
          }
        }
      }
      if (activeAotObservation === null) {
        for (const [key, doc] of Object.entries(aotObservations)) {
          if (key.endsWith(suffix)) {
            activeAotObservation = doc;
            break;
          }
        }
      }
    }

    return {
      status,
      refreshing,
      runs,
      models,
      sites,
      siteContext,
      selectedSite,
      selectedModel,
      forecasts,
      forecastsByModel,
      activeForecast,
      smoke,
      activeSmoke,
      observations,
      activeObservation,
      aotObservations,
      activeAotObservation,
      misses,
      lastUpdatedMs,
      error,
    };
  };

  let snapshot: BriefingSnapshot = buildSnapshot();

  const emit = () => {
    snapshot = buildSnapshot();
    for (const listener of [...listeners]) listener();
  };

  const isDocumentHidden = (): boolean =>
    typeof document !== "undefined" && document.hidden === true;

  const targetSiteSlugs = (): string[] => {
    const set = new Set<string>(configuredSites);
    if (selectedSite !== null) set.add(selectedSite);
    if (set.size === 0 && sites && sites.sites.length > 0) {
      set.add(sites.sites[0].slug);
    }
    return [...set];
  };

  const runStampFor = (modelSlug: string): string | null => {
    const entry = runs?.runs[modelSlug];
    return entry ? `${entry.referenceTime}|${entry.generatedAt}` : null;
  };

  const loadForCurrentState = async (
    signal: AbortSignal,
    forceCatalogues: boolean,
  ): Promise<void> => {
    const hadData = Object.keys(forecasts).length > 0 || models !== null;
    if (hadData) {
      refreshing = true;
    } else {
      status = "loading";
    }
    emit();

    try {
      // 1. Always fetch runs.json; fetch catalogues on first load or when missing.
      const needCatalogues = forceCatalogues || models === null || sites === null;
      const [runsRes, modelsRes, sitesRes, contextRes] = await Promise.all([
        loadRuns({ fetch: fetchImpl, baseUrl, signal }),
        needCatalogues
          ? loadModels({ fetch: fetchImpl, baseUrl, signal })
          : Promise.resolve(models),
        needCatalogues ? loadSites({ fetch: fetchImpl, baseUrl, signal }) : Promise.resolve(sites),
        needCatalogues || siteContext === null
          ? loadSiteContext({ fetch: fetchImpl, baseUrl, signal })
          : Promise.resolve(siteContext),
      ]);
      if (signal.aborted || destroyed) return;

      const nextMisses: Record<string, DocumentMiss> = { ...misses };

      if (runsRes && !isMiss(runsRes)) {
        runs = runsRes;
        delete nextMisses["runs.json"];
      } else if (runsRes && isMiss(runsRes)) {
        nextMisses["runs.json"] = runsRes;
      }

      if (modelsRes && !isMiss(modelsRes)) {
        models = modelsRes;
        delete nextMisses["models.json"];
      } else if (modelsRes && isMiss(modelsRes)) {
        nextMisses["models.json"] = modelsRes;
      }

      if (sitesRes && !isMiss(sitesRes)) {
        sites = sitesRes;
        delete nextMisses["sites.json"];
      } else if (sitesRes && isMiss(sitesRes)) {
        nextMisses["sites.json"] = sitesRes;
      }

      if (contextRes && !isMiss(contextRes)) {
        siteContext = contextRes;
        delete nextMisses["site-context.json"];
      } else if (contextRes && isMiss(contextRes)) {
        nextMisses["site-context.json"] = contextRes;
      }

      if (selectedSite === null) {
        selectedSite = configuredSites[0] ?? sites?.sites[0]?.slug ?? null;
      }
      if (selectedModel === null) {
        selectedModel = models?.models[0]?.slug ?? null;
      }

      const siteTargets = targetSiteSlugs();
      const profileModelSlugs = models
        ? models.models.map((entry) => entry.slug)
        : selectedModel !== null
          ? [selectedModel]
          : runs
            ? Object.keys(runs.runs)
            : [];
      const smokeModelSlugs = models?.smokeModels?.map((entry) => entry.slug) ?? [];
      const observationModelEntries = models?.observationModels ?? [];

      const nextForecasts: Record<string, SiteForecast> = { ...forecasts };
      const nextSmoke: Record<string, SmokeDocument> = { ...smoke };
      const nextObs: Record<string, ObservationDocument> = { ...observations };
      const nextAot: Record<string, ObservationDocument> = { ...aotObservations };
      const nextLoadedRunStamp = new Map<string, string>(loadedRunStamp);

      const tasks: Array<{ stage: BriefingStoreError["stage"]; promise: Promise<void> }> = [];
      let updatedAny = false;

      for (const siteSlug of siteTargets) {
        for (const modelSlug of profileModelSlugs) {
          const key = docKey(modelSlug, siteSlug);
          const stamp = runStampFor(modelSlug);
          if (
            nextForecasts[key] !== undefined &&
            stamp !== null &&
            loadedRunStamp.get(key) === stamp
          ) {
            continue;
          }
          tasks.push({
            stage: "forecast",
            promise: loadForecast({
              fetch: fetchImpl,
              baseUrl,
              modelSlug,
              siteSlug,
              retry,
              signal,
            }).then((loaded) => {
              if (signal.aborted || destroyed) return;
              if (isMiss(loaded)) {
                nextMisses[key] = loaded;
              } else {
                nextForecasts[key] = loaded.profile;
                delete nextMisses[key];
                updatedAny = true;
                if (!loaded.stale) {
                  nextLoadedRunStamp.set(key, stamp ?? loaded.manifest.referenceTime);
                }
              }
            }),
          });
        }

        for (const smokeSlug of smokeModelSlugs) {
          const key = docKey(smokeSlug, siteSlug);
          const stamp = runStampFor(smokeSlug);
          if (nextSmoke[key] !== undefined && stamp !== null && loadedRunStamp.get(key) === stamp) {
            continue;
          }
          tasks.push({
            stage: "smoke",
            promise: loadSmoke({
              fetch: fetchImpl,
              baseUrl,
              modelSlug: smokeSlug,
              siteSlug,
              retry,
              signal,
            }).then((loaded) => {
              if (signal.aborted || destroyed) return;
              if (isMiss(loaded)) {
                nextMisses[key] = loaded;
              } else {
                nextSmoke[key] = loaded.smoke;
                delete nextMisses[key];
                updatedAny = true;
                if (!loaded.stale) {
                  nextLoadedRunStamp.set(key, stamp ?? loaded.manifest.referenceTime);
                }
              }
            }),
          });
        }

        for (const obsEntry of observationModelEntries) {
          const key = docKey(obsEntry.slug, siteSlug);
          const stamp = runStampFor(obsEntry.slug);
          const existing = obsEntry.quantity === "aot" ? nextAot[key] : nextObs[key];
          if (existing !== undefined && stamp !== null && loadedRunStamp.get(key) === stamp) {
            continue;
          }
          tasks.push({
            stage: "observation",
            promise: loadObservation({
              fetch: fetchImpl,
              baseUrl,
              modelSlug: obsEntry.slug,
              siteSlug,
              signal,
            }).then((loaded) => {
              if (signal.aborted || destroyed) return;
              if (isMiss(loaded)) {
                nextMisses[key] = loaded;
              } else {
                const isAot = obsEntry.quantity === "aot" || isAotObservationDocument(loaded);
                if (isAot) nextAot[key] = loaded;
                else nextObs[key] = loaded;
                delete nextMisses[key];
                updatedAny = true;
                nextLoadedRunStamp.set(key, stamp ?? loaded.observed.lastObservedAt);
              }
            }),
          });
        }
      }

      const settled = await Promise.allSettled(tasks.map((task) => task.promise));
      if (signal.aborted || destroyed) return;

      let firstFailure: { stage: BriefingStoreError["stage"]; reason: unknown } | null = null;
      for (let i = 0; i < settled.length; i += 1) {
        const result = settled[i];
        if (result.status === "rejected") {
          if (isAbortError(result.reason)) return;
          if (firstFailure === null) {
            firstFailure = { stage: tasks[i].stage, reason: result.reason };
          }
        }
      }

      forecasts = nextForecasts;
      smoke = nextSmoke;
      observations = nextObs;
      aotObservations = nextAot;
      misses = nextMisses;
      loadedRunStamp = nextLoadedRunStamp;
      refreshing = false;
      if (firstFailure !== null) {
        error = toStoreError(firstFailure.stage, firstFailure.reason);
        status = Object.keys(forecasts).length > 0 ? "ready" : "error";
        if (updatedAny) lastUpdatedMs = Date.now();
      } else {
        error = null;
        status = "ready";
        lastUpdatedMs = Date.now();
      }
      emit();
    } catch (caught) {
      if (signal.aborted || destroyed || isAbortError(caught)) return;
      refreshing = false;
      error = toStoreError(models === null ? "catalogue" : "forecast", caught);
      status = Object.keys(forecasts).length > 0 ? "ready" : "error";
      emit();
    }
  };

  const triggerRefresh = async (forceCatalogues = false): Promise<void> => {
    if (destroyed) return;
    activeController?.abort();
    const controller = new AbortController();
    activeController = controller;
    try {
      await loadForCurrentState(controller.signal, forceCatalogues);
    } finally {
      if (activeController === controller) {
        activeController = null;
      }
    }
  };

  const schedulePoll = () => {
    if (!running || destroyed || pollIntervalMs <= 0) return;
    if (pollTimer !== undefined) clearTimeout(pollTimer);
    pollTimer = setTimeout(() => {
      if (!running || destroyed) return;
      if (isDocumentHidden()) {
        schedulePoll();
        return;
      }
      void triggerRefresh(false).finally(() => {
        if (running && !destroyed) schedulePoll();
      });
    }, pollIntervalMs);
  };

  const start = () => {
    if (destroyed || running) return;
    running = true;
    void triggerRefresh(models === null || sites === null).finally(() => {
      if (running && !destroyed) schedulePoll();
    });
    if (typeof document !== "undefined" && visibilityHandler === null) {
      visibilityHandler = () => {
        if (!isDocumentHidden() && running && !destroyed) {
          void triggerRefresh(false);
        }
      };
      document.addEventListener("visibilitychange", visibilityHandler);
    }
  };

  const stop = () => {
    running = false;
    if (pollTimer !== undefined) {
      clearTimeout(pollTimer);
      pollTimer = undefined;
    }
    activeController?.abort();
    activeController = null;
    if (typeof document !== "undefined" && visibilityHandler !== null) {
      document.removeEventListener("visibilitychange", visibilityHandler);
      visibilityHandler = null;
    }
    let changed = false;
    if (refreshing) {
      refreshing = false;
      changed = true;
    }
    if (status === "loading") {
      const hasData =
        Object.keys(forecasts).length > 0 || models !== null || sites !== null || runs !== null;
      status = hasData ? "ready" : "idle";
      changed = true;
    }
    if (changed) {
      if (destroyed) {
        snapshot = buildSnapshot();
      } else {
        emit();
      }
    }
  };

  const selectSite = (siteSlug: string) => {
    if (destroyed || siteSlug === selectedSite) return;
    selectedSite = siteSlug;
    emit();
    if (running && baseUrl !== "") {
      void triggerRefresh(false);
    }
  };

  const selectModel = (modelSlug: string) => {
    if (destroyed || modelSlug === selectedModel) return;
    selectedModel = modelSlug;
    emit();
    if (
      running &&
      baseUrl !== "" &&
      selectedSite !== null &&
      forecasts[docKey(modelSlug, selectedSite)] === undefined
    ) {
      void triggerRefresh(false);
    }
  };

  const destroy = () => {
    destroyed = true;
    stop();
    listeners.clear();
  };

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    start,
    stop,
    refresh: () => triggerRefresh(false),
    selectSite,
    selectModel,
    destroy,
  };
}
