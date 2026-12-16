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
import { MeteoBriefingElement, parseUnitsFromAttributes } from "./lib/base.js";
import { provideBriefingContext, type AmbientBriefingContext } from "./lib/context.js";

const EMPTY_DAYS: readonly string[] = Object.freeze([]);

function normalizeForecastMap(
  profile: SiteForecast | null,
  forecasts: ReadonlyArray<SiteForecast> | Readonly<Record<string, SiteForecast>> | null,
): Record<string, SiteForecast> {
  const out: Record<string, SiteForecast> = {};
  if (profile) out[`${profile.model}/${profile.site.id}`] = profile;
  if (Array.isArray(forecasts)) {
    for (const doc of forecasts) out[`${doc.model}/${doc.site.id}`] = doc;
  } else if (forecasts && typeof forecasts === "object") {
    for (const [key, doc] of Object.entries(forecasts)) {
      out[key.includes("/") ? key : `${doc.model}/${doc.site.id}`] = doc;
    }
  }
  return out;
}

/**
 * Light-DOM context and data provider (`<meteo-briefing>`).
 * Accepts either a live `src` dataset URL (managed via `createBriefingStore`)
 * or preloaded JS properties (`profile`, `forecasts`, `smoke`, `observations`,
 * `stationObservations`, `siteContext`, `launch`, `units`).
 */
export class BriefingElement extends MeteoBriefingElement {
  static readonly observedAttributes = [
    "src",
    "site",
    "model",
    "day",
    "valid-at",
    "time-zone",
    "units",
    "speed-unit",
    "altitude-unit",
    "temperature-unit",
    "pressure-unit",
    "poll-interval-ms",
    "paused",
  ];

  #profile: SiteForecast | null = null;
  #forecasts: ReadonlyArray<SiteForecast> | Readonly<Record<string, SiteForecast>> | null = null;
  #smoke: SmokeDocument | null = null;
  #observations: ObservationDocument | null = null;
  #aotObservations: ObservationDocument | null = null;
  #stationObservations: ObservedStationSeries | null = null;
  #siteContext: SiteContext | null = null;
  #models: ModelCatalogue | null = null;
  #sites: SitesCatalogue | null = null;
  #launch: { name?: string; elevationM: number } | null | undefined = undefined;
  #launchWindows: ReadonlyArray<LaunchWindowArc> | undefined;
  #units: DisplayUnits | undefined;
  #fetch: TransportFetch | undefined;

  #selectedSite: string | null = null;
  #selectedModel: string | null = null;
  #selectedDay: string | null = null;
  #selectedValidAt: string | null = null;

  #externalStore: BriefingStore | null = null;
  #ownedStore: BriefingStore | null = null;
  #storeKey: string | null = null;
  #unsubscribeStore: (() => void) | null = null;
  #listeners = new Set<() => void>();
  #batchDepth = 0;
  #batchDirty = false;

  #cachedContext: AmbientBriefingContext | null = null;
  #cachedSnap: BriefingSnapshot | null = null;

  #mergedForecastsProfile: SiteForecast | null = null;
  #mergedForecastsProp:
    | ReadonlyArray<SiteForecast>
    | Readonly<Record<string, SiteForecast>>
    | null = null;
  #mergedForecastsSnapMap: Readonly<Record<string, SiteForecast>> | null = null;
  #mergedForecastsCache: Record<string, SiteForecast> | null = null;
  #mergedForecastsFirstDoc: SiteForecast | null = null;

  #forecastsByModelMerged: Record<string, SiteForecast> | null = null;
  #forecastsByModelModels: ModelCatalogue | null = null;
  #forecastsByModelSite: string | null = null;
  #forecastsByModelCache: Record<string, SiteForecast> | null = null;
  #forecastsByModelFirstSlug: string | null = null;
  #forecastsByModelFirstDoc: SiteForecast | null = null;

  #availableDaysProfile: SiteForecast | null = null;
  #availableDaysTimeZone: string | null = null;
  #availableDaysCache: ReadonlyArray<string> = EMPTY_DAYS;

  readonly #onSelectSite = (s: string) => this.selectSite(s);
  readonly #onSelectModel = (m: string) => this.selectModel(m);
  readonly #onSelectDay = (d: string | null) => this.selectDay(d);
  readonly #onSelectValidAt = (v: string | null) => this.selectValidAt(v);
  readonly #onSetUnits = (u: DisplayUnits) => this.setUnits(u);

  constructor() {
    super();
    for (const prop of [
      "profile",
      "forecasts",
      "smoke",
      "observations",
      "aotObservations",
      "stationObservations",
      "siteContext",
      "models",
      "sites",
      "launch",
      "launchWindows",
      "units",
      "fetch",
      "store",
    ]) {
      this.upgradeProperty(prop);
    }
  }

  get profile(): SiteForecast | null {
    return this.#profile;
  }
  set profile(value: SiteForecast | null) {
    if (this.#profile === value) return;
    this.#profile = value;
    this.#notify();
  }

  get forecasts(): ReadonlyArray<SiteForecast> | Readonly<Record<string, SiteForecast>> | null {
    return this.#forecasts;
  }
  set forecasts(
    value: ReadonlyArray<SiteForecast> | Readonly<Record<string, SiteForecast>> | null,
  ) {
    if (this.#forecasts === value) return;
    this.#forecasts = value;
    this.#notify();
  }

  get smoke(): SmokeDocument | null {
    return this.#smoke;
  }
  set smoke(value: SmokeDocument | null) {
    if (this.#smoke === value) return;
    this.#smoke = value;
    this.#notify();
  }

  get observations(): ObservationDocument | null {
    return this.#observations;
  }
  set observations(value: ObservationDocument | null) {
    if (this.#observations === value) return;
    this.#observations = value;
    this.#notify();
  }

  get aotObservations(): ObservationDocument | null {
    return this.#aotObservations;
  }
  set aotObservations(value: ObservationDocument | null) {
    if (this.#aotObservations === value) return;
    this.#aotObservations = value;
    this.#notify();
  }

  get stationObservations(): ObservedStationSeries | null {
    return this.#stationObservations;
  }
  set stationObservations(value: ObservedStationSeries | null) {
    if (this.#stationObservations === value) return;
    this.#stationObservations = value;
    this.#notify();
  }

  get siteContext(): SiteContext | null {
    return this.#siteContext;
  }
  set siteContext(value: SiteContext | null) {
    if (this.#siteContext === value) return;
    this.#siteContext = value;
    this.#notify();
  }

  get models(): ModelCatalogue | null {
    return this.#models;
  }
  set models(value: ModelCatalogue | null) {
    if (this.#models === value) return;
    this.#models = value;
    this.#notify();
  }

  get sites(): SitesCatalogue | null {
    return this.#sites;
  }
  set sites(value: SitesCatalogue | null) {
    if (this.#sites === value) return;
    this.#sites = value;
    this.#notify();
  }

  get launch(): { name?: string; elevationM: number } | null | undefined {
    return this.#launch;
  }
  set launch(value: { name?: string; elevationM: number } | null | undefined) {
    if (this.#launch === value) return;
    this.#launch = value;
    this.#notify();
  }

  get launchWindows(): ReadonlyArray<LaunchWindowArc> | undefined {
    return this.#launchWindows;
  }
  set launchWindows(value: ReadonlyArray<LaunchWindowArc> | undefined) {
    if (this.#launchWindows === value) return;
    this.#launchWindows = value;
    this.#notify();
  }

  get units(): DisplayUnits | undefined {
    return this.#units;
  }
  set units(value: DisplayUnits | undefined) {
    if (this.#units === value) return;
    this.#units = value;
    this.#notify();
  }

  get fetch(): TransportFetch | undefined {
    return this.#fetch;
  }
  set fetch(value: TransportFetch | undefined) {
    if (this.#fetch === value) return;
    this.#fetch = value;
    if (this.isConnected && !this.#externalStore && this.getAttribute("src")) {
      this.#storeKey = null;
      this.#syncStore();
      this.#notify();
    }
  }

  get store(): BriefingStore | null {
    return this.#externalStore ?? this.#ownedStore;
  }
  set store(value: BriefingStore | null) {
    if (this.#externalStore === value) return;
    this.#externalStore = value;
    if (this.isConnected) this.#syncStore();
    this.#notify();
  }

  /** Batches multiple property/attribute mutations into a single subscriber notification. */
  batch(fn: () => void): void {
    this.#batchDepth += 1;
    try {
      fn();
    } finally {
      this.#batchDepth -= 1;
      if (this.#batchDepth === 0 && this.#batchDirty) {
        this.#batchDirty = false;
        this.#notify();
      }
    }
  }

  selectSite(siteSlug: string): void {
    const current = this.#contextValue().selectedSite;
    if (
      this.#selectedSite === siteSlug &&
      current === siteSlug &&
      (this.store === null || this.store.getSnapshot().selectedSite === siteSlug)
    ) {
      return;
    }
    this.#selectedSite = siteSlug;
    this.#selectedValidAt = null;
    this.store?.selectSite(siteSlug);
    this.#notify();
  }

  selectModel(modelSlug: string): void {
    const current = this.#contextValue().selectedModel;
    if (
      this.#selectedModel === modelSlug &&
      current === modelSlug &&
      (this.store === null || this.store.getSnapshot().selectedModel === modelSlug)
    ) {
      return;
    }
    this.#selectedModel = modelSlug;
    this.store?.selectModel(modelSlug);
    this.#notify();
  }

  selectDay(dateKey: string | null): void {
    if (this.#selectedDay === dateKey && this.#selectedValidAt === null) return;
    this.#selectedDay = dateKey;
    this.#selectedValidAt = null;
    this.#notify();
  }

  selectValidAt(validAt: string | null): void {
    if (this.#selectedValidAt === validAt) return;
    this.#selectedValidAt = validAt;
    this.#notify();
  }

  setUnits(next: DisplayUnits): void {
    const current = resolveDisplayUnits({ ...parseUnitsFromAttributes(this), ...this.#units });
    const updated = resolveDisplayUnits(next, current);
    if (
      updated.speed === current.speed &&
      updated.altitude === current.altitude &&
      updated.temperature === current.temperature &&
      updated.pressure === current.pressure
    ) {
      return;
    }
    this.#units = updated;
    this.#notify();
  }

  refresh(): Promise<void> {
    return this.store ? this.store.refresh() : Promise.resolve();
  }

  #notify(): void {
    this.#cachedContext = null;
    if (this.#batchDepth > 0) {
      this.#batchDirty = true;
      return;
    }
    for (const listener of [...this.#listeners]) listener();
  }

  #activeStore(): BriefingStore | null {
    return this.#externalStore ?? this.#ownedStore;
  }

  #contextValue(): AmbientBriefingContext {
    const snap = this.#activeStore()?.getSnapshot() ?? null;
    if (this.#cachedContext !== null && this.#cachedSnap === snap) {
      return this.#cachedContext;
    }

    const snapForecasts = snap?.forecasts ?? null;
    let mergedForecasts = this.#mergedForecastsCache;
    if (
      mergedForecasts === null ||
      this.#mergedForecastsProfile !== this.#profile ||
      this.#mergedForecastsProp !== this.#forecasts ||
      this.#mergedForecastsSnapMap !== snapForecasts
    ) {
      const staticMap = normalizeForecastMap(this.#profile, this.#forecasts);
      mergedForecasts = snapForecasts ? { ...staticMap, ...snapForecasts } : staticMap;
      const values = Object.values(mergedForecasts);
      this.#mergedForecastsProfile = this.#profile;
      this.#mergedForecastsProp = this.#forecasts;
      this.#mergedForecastsSnapMap = snapForecasts;
      this.#mergedForecastsCache = mergedForecasts;
      this.#mergedForecastsFirstDoc = values[0] ?? null;
    }

    const sites = this.#sites ?? snap?.sites ?? null;
    const models = this.#models ?? snap?.models ?? null;
    const siteContext = this.#siteContext ?? snap?.siteContext ?? null;
    const firstDoc = this.#profile ?? this.#mergedForecastsFirstDoc;

    const selectedSite =
      this.#selectedSite ??
      this.getAttribute("site") ??
      snap?.selectedSite ??
      firstDoc?.site.id ??
      sites?.sites[0]?.slug ??
      null;

    let forecastsByModel = this.#forecastsByModelCache;
    if (
      forecastsByModel === null ||
      this.#forecastsByModelMerged !== mergedForecasts ||
      this.#forecastsByModelModels !== models ||
      this.#forecastsByModelSite !== selectedSite
    ) {
      forecastsByModel = {};
      let firstSlug: string | null = null;
      let firstModelDoc: SiteForecast | null = null;
      if (selectedSite !== null) {
        for (const m of models?.models ?? []) {
          const doc = mergedForecasts[`${m.slug}/${selectedSite}`];
          if (doc) {
            forecastsByModel[m.slug] = doc;
            if (firstSlug === null) {
              firstSlug = m.slug;
              firstModelDoc = doc;
            }
          }
        }
        for (const doc of Object.values(mergedForecasts)) {
          if (doc.site.id === selectedSite && !(doc.model in forecastsByModel)) {
            forecastsByModel[doc.model] = doc;
            if (firstSlug === null) {
              firstSlug = doc.model;
              firstModelDoc = doc;
            }
          }
        }
      }
      this.#forecastsByModelMerged = mergedForecasts;
      this.#forecastsByModelModels = models;
      this.#forecastsByModelSite = selectedSite;
      this.#forecastsByModelCache = forecastsByModel;
      this.#forecastsByModelFirstSlug = firstSlug;
      this.#forecastsByModelFirstDoc = firstModelDoc;
    }

    const selectedModel =
      this.#selectedModel ??
      this.getAttribute("model") ??
      snap?.selectedModel ??
      this.#profile?.model ??
      this.#forecastsByModelFirstSlug ??
      null;

    const profile =
      (selectedModel !== null ? forecastsByModel[selectedModel] : null) ??
      this.#forecastsByModelFirstDoc ??
      this.#profile ??
      null;

    const siteEntry = sites?.sites.find((s) => s.slug === selectedSite);
    const timeZone =
      this.getAttribute("time-zone") ?? profile?.site.timeZone ?? siteEntry?.timeZone ?? "UTC";

    let availableDays: ReadonlyArray<string>;
    if (profile === null) {
      availableDays = EMPTY_DAYS;
    } else if (this.#availableDaysProfile === profile && this.#availableDaysTimeZone === timeZone) {
      availableDays = this.#availableDaysCache;
    } else {
      const days: string[] = [];
      const seen = new Set<string>();
      for (const hour of profile.hours) {
        const key = localDateKey(hour.validAt, timeZone);
        if (!seen.has(key)) {
          seen.add(key);
          days.push(key);
        }
      }
      this.#availableDaysProfile = profile;
      this.#availableDaysTimeZone = timeZone;
      this.#availableDaysCache = days;
      availableDays = days;
    }

    const requestedDay = this.#selectedDay ?? this.getAttribute("day");
    const selectedDay =
      requestedDay && (availableDays.length === 0 || availableDays.includes(requestedDay))
        ? requestedDay
        : (availableDays[0] ?? null);

    const selectedValidAt = this.#selectedValidAt ?? this.getAttribute("valid-at");
    const attrUnits = parseUnitsFromAttributes(this);
    const units: ResolvedDisplayUnits = resolveDisplayUnits({ ...attrUnits, ...this.#units });

    const launch =
      this.#launch != null
        ? this.#launch
        : selectedSite && siteContext?.sites[selectedSite]
          ? {
              name: siteEntry?.name ?? profile?.site.name,
              elevationM: siteContext.sites[selectedSite].elevation.elevationM,
            }
          : null;

    const context: AmbientBriefingContext = {
      status: snap ? snap.status : "ready",
      refreshing: snap ? snap.refreshing : false,
      error: snap ? snap.error : null,
      forecasts: mergedForecasts,
      forecastsByModel,
      profile,
      smoke: this.#smoke ?? snap?.activeSmoke ?? null,
      observations: this.#observations ?? snap?.activeObservation ?? null,
      aotObservations: this.#aotObservations ?? snap?.activeAotObservation ?? null,
      stationObservations: this.#stationObservations,
      siteContext,
      models,
      sites,
      launch,
      launchWindows: this.#launchWindows,
      timeZone,
      selectedSite,
      selectedModel,
      selectedDay,
      availableDays,
      selectedValidAt,
      units,
      selectSite: this.#onSelectSite,
      selectModel: this.#onSelectModel,
      selectDay: this.#onSelectDay,
      selectValidAt: this.#onSelectValidAt,
      setUnits: this.#onSetUnits,
    };
    this.#cachedSnap = snap;
    this.#cachedContext = context;
    return context;
  }

  protected override connected(): void {
    this.#cachedContext = null;
    this.addCleanup(
      provideBriefingContext(this, {
        getValue: () => this.#contextValue(),
        subscribe: (listener) => {
          this.#listeners.add(listener);
          return () => this.#listeners.delete(listener);
        },
      }),
    );

    const onSelect = (event: Event) => {
      const detail = (event as CustomEvent<{ validAt?: string | null }>).detail;
      if (detail && "validAt" in detail) this.selectValidAt(detail.validAt ?? null);
    };
    const onModelSelect = (event: Event) => {
      const detail = (event as CustomEvent<{ model?: string }>).detail;
      if (detail?.model) this.selectModel(detail.model);
    };
    const onSiteSelect = (event: Event) => {
      const detail = (event as CustomEvent<{ siteId?: string }>).detail;
      if (detail?.siteId) this.selectSite(detail.siteId);
    };
    const onUnitsChange = (event: Event) => {
      const detail = (event as CustomEvent<DisplayUnits>).detail;
      if (detail && typeof detail === "object") this.setUnits(detail);
    };
    this.addEventListener("meteo-select", onSelect);
    this.addEventListener("meteo-model-select", onModelSelect);
    this.addEventListener("meteo-site-select", onSiteSelect);
    this.addEventListener("meteo-units-change", onUnitsChange);
    this.addCleanup(() => {
      this.removeEventListener("meteo-select", onSelect);
      this.removeEventListener("meteo-model-select", onModelSelect);
      this.removeEventListener("meteo-site-select", onSiteSelect);
      this.removeEventListener("meteo-units-change", onUnitsChange);
    });

    this.#syncStore();
    this.addCleanup(() => this.#teardownStore());
  }

  override attributeChangedCallback(name: string): void {
    this.#cachedContext = null;
    if (!this.isConnected) return;
    if (name === "site") {
      const nextSite = this.getAttribute("site");
      this.#selectedSite = nextSite;
      this.#selectedValidAt = null;
      if (nextSite) this.store?.selectSite(nextSite);
    }
    if (name === "model") {
      const nextModel = this.getAttribute("model");
      this.#selectedModel = nextModel;
      if (nextModel) this.store?.selectModel(nextModel);
    }
    if (name === "day") {
      this.#selectedDay = this.getAttribute("day");
      this.#selectedValidAt = null;
    }
    if (name === "valid-at") this.#selectedValidAt = this.getAttribute("valid-at");
    if (name === "units") this.#units = undefined;
    if (name === "speed-unit" && this.#units) {
      const { speed: _, ...rest } = this.#units;
      this.#units = Object.keys(rest).length > 0 ? rest : undefined;
    }
    if (name === "altitude-unit" && this.#units) {
      const { altitude: _, ...rest } = this.#units;
      this.#units = Object.keys(rest).length > 0 ? rest : undefined;
    }
    if (name === "temperature-unit" && this.#units) {
      const { temperature: _, ...rest } = this.#units;
      this.#units = Object.keys(rest).length > 0 ? rest : undefined;
    }
    if (name === "pressure-unit" && this.#units) {
      const { pressure: _, ...rest } = this.#units;
      this.#units = Object.keys(rest).length > 0 ? rest : undefined;
    }
    if (["src", "poll-interval-ms", "paused"].includes(name)) {
      this.#syncStore();
    }
    this.#notify();
  }

  protected override render(): void {
    this.#notify();
  }

  #teardownStore(): void {
    this.#cachedContext = null;
    this.#unsubscribeStore?.();
    this.#unsubscribeStore = null;
    this.#ownedStore?.destroy();
    this.#ownedStore = null;
    this.#storeKey = null;
  }

  #syncStore(): void {
    this.#cachedContext = null;
    if (this.#externalStore) {
      this.#unsubscribeStore?.();
      this.#ownedStore?.destroy();
      this.#ownedStore = null;
      this.#storeKey = null;
      this.#unsubscribeStore = this.#externalStore.subscribe(() => this.#notify());
      return;
    }
    const src = this.getAttribute("src");
    const pollAttr = this.getAttribute("poll-interval-ms");
    const pollIntervalMs = pollAttr !== null && pollAttr !== "" ? Number(pollAttr) : undefined;
    const key = src ? JSON.stringify([src, pollIntervalMs ?? null]) : null;
    if (key !== this.#storeKey) {
      this.#teardownStore();
      this.#storeKey = key;
      if (src) {
        this.#ownedStore = createBriefingStore({
          baseUrl: src,
          fetch: this.#fetch,
          pollIntervalMs: Number.isFinite(pollIntervalMs) ? pollIntervalMs : undefined,
          initialSite: this.#selectedSite ?? this.getAttribute("site") ?? undefined,
          initialModel: this.#selectedModel ?? this.getAttribute("model") ?? undefined,
        });
        this.#unsubscribeStore = this.#ownedStore.subscribe(() => this.#notify());
      }
    }
    if (this.#ownedStore) {
      if (this.hasAttribute("paused")) this.#ownedStore.stop();
      else this.#ownedStore.start();
    }
  }
}
