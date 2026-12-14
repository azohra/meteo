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
import { createBriefingStore, type BriefingStore } from "../client/index.js";
import type { TransportFetch } from "../transport.js";
import { resolveDisplayUnits, type DisplayUnits, type ResolvedDisplayUnits } from "../units.js";
import { MeteoBriefingElement, parseUnitsFromAttributes } from "./lib/base.js";
import { provideBriefingContext, type AmbientBriefingContext } from "./lib/context.js";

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
    this.#profile = value;
    this.#notify();
  }

  get forecasts(): ReadonlyArray<SiteForecast> | Readonly<Record<string, SiteForecast>> | null {
    return this.#forecasts;
  }
  set forecasts(
    value: ReadonlyArray<SiteForecast> | Readonly<Record<string, SiteForecast>> | null,
  ) {
    this.#forecasts = value;
    this.#notify();
  }

  get smoke(): SmokeDocument | null {
    return this.#smoke;
  }
  set smoke(value: SmokeDocument | null) {
    this.#smoke = value;
    this.#notify();
  }

  get observations(): ObservationDocument | null {
    return this.#observations;
  }
  set observations(value: ObservationDocument | null) {
    this.#observations = value;
    this.#notify();
  }

  get aotObservations(): ObservationDocument | null {
    return this.#aotObservations;
  }
  set aotObservations(value: ObservationDocument | null) {
    this.#aotObservations = value;
    this.#notify();
  }

  get stationObservations(): ObservedStationSeries | null {
    return this.#stationObservations;
  }
  set stationObservations(value: ObservedStationSeries | null) {
    this.#stationObservations = value;
    this.#notify();
  }

  get siteContext(): SiteContext | null {
    return this.#siteContext;
  }
  set siteContext(value: SiteContext | null) {
    this.#siteContext = value;
    this.#notify();
  }

  get models(): ModelCatalogue | null {
    return this.#models;
  }
  set models(value: ModelCatalogue | null) {
    this.#models = value;
    this.#notify();
  }

  get sites(): SitesCatalogue | null {
    return this.#sites;
  }
  set sites(value: SitesCatalogue | null) {
    this.#sites = value;
    this.#notify();
  }

  get launch(): { name?: string; elevationM: number } | null | undefined {
    return this.#launch;
  }
  set launch(value: { name?: string; elevationM: number } | null | undefined) {
    this.#launch = value;
    this.#notify();
  }

  get launchWindows(): ReadonlyArray<LaunchWindowArc> | undefined {
    return this.#launchWindows;
  }
  set launchWindows(value: ReadonlyArray<LaunchWindowArc> | undefined) {
    this.#launchWindows = value;
    this.#notify();
  }

  get units(): DisplayUnits | undefined {
    return this.#units;
  }
  set units(value: DisplayUnits | undefined) {
    this.#units = value;
    this.#notify();
  }

  get fetch(): TransportFetch | undefined {
    return this.#fetch;
  }
  set fetch(value: TransportFetch | undefined) {
    this.#fetch = value;
  }

  get store(): BriefingStore | null {
    return this.#externalStore ?? this.#ownedStore;
  }
  set store(value: BriefingStore | null) {
    this.#externalStore = value;
    if (this.isConnected) this.#syncStore();
    this.#notify();
  }

  selectSite(siteSlug: string): void {
    this.#selectedSite = siteSlug;
    this.#selectedValidAt = null;
    this.store?.selectSite(siteSlug);
    this.#notify();
  }

  selectModel(modelSlug: string): void {
    this.#selectedModel = modelSlug;
    this.store?.selectModel(modelSlug);
    this.#notify();
  }

  selectDay(dateKey: string | null): void {
    this.#selectedDay = dateKey;
    this.#selectedValidAt = null;
    this.#notify();
  }

  selectValidAt(validAt: string | null): void {
    if (this.#selectedValidAt === validAt) return;
    this.#selectedValidAt = validAt;
    this.#notify();
  }

  refresh(): Promise<void> {
    return this.store ? this.store.refresh() : Promise.resolve();
  }

  #notify(): void {
    for (const listener of [...this.#listeners]) listener();
  }

  #activeStore(): BriefingStore | null {
    return this.#externalStore ?? this.#ownedStore;
  }

  #contextValue(): AmbientBriefingContext {
    const snap = this.#activeStore()?.getSnapshot() ?? null;
    const staticMap = normalizeForecastMap(this.#profile, this.#forecasts);
    const mergedForecasts: Record<string, SiteForecast> = snap
      ? { ...staticMap, ...snap.forecasts }
      : staticMap;

    const sites = this.#sites ?? snap?.sites ?? null;
    const models = this.#models ?? snap?.models ?? null;
    const siteContext = this.#siteContext ?? snap?.siteContext ?? null;
    const firstDoc = this.#profile ?? Object.values(mergedForecasts)[0] ?? null;

    const selectedSite =
      this.#selectedSite ??
      this.getAttribute("site") ??
      snap?.selectedSite ??
      firstDoc?.site.id ??
      sites?.sites[0]?.slug ??
      null;

    const forecastsByModel: Record<string, SiteForecast> = {};
    if (selectedSite !== null) {
      for (const m of models?.models ?? []) {
        const doc = mergedForecasts[`${m.slug}/${selectedSite}`];
        if (doc) forecastsByModel[m.slug] = doc;
      }
      for (const doc of Object.values(mergedForecasts)) {
        if (doc.site.id === selectedSite && !(doc.model in forecastsByModel)) {
          forecastsByModel[doc.model] = doc;
        }
      }
    }

    const selectedModel =
      this.#selectedModel ??
      this.getAttribute("model") ??
      snap?.selectedModel ??
      this.#profile?.model ??
      Object.keys(forecastsByModel)[0] ??
      null;

    const profile =
      (selectedModel !== null ? forecastsByModel[selectedModel] : null) ??
      Object.values(forecastsByModel)[0] ??
      this.#profile ??
      null;

    const siteEntry = sites?.sites.find((s) => s.slug === selectedSite);
    const timeZone =
      this.getAttribute("time-zone") ?? profile?.site.timeZone ?? siteEntry?.timeZone ?? "UTC";

    const availableDays: string[] = [];
    if (profile) {
      const seen = new Set<string>();
      for (const hour of profile.hours) {
        const key = localDateKey(hour.validAt, timeZone);
        if (!seen.has(key)) {
          seen.add(key);
          availableDays.push(key);
        }
      }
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
      this.#launch !== undefined
        ? this.#launch
        : selectedSite && siteContext?.sites[selectedSite]
          ? {
              name: siteEntry?.name ?? profile?.site.name,
              elevationM: siteContext.sites[selectedSite].elevation.elevationM,
            }
          : null;

    return {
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
      selectSite: (s) => this.selectSite(s),
      selectModel: (m) => this.selectModel(m),
      selectDay: (d) => this.selectDay(d),
      selectValidAt: (v) => this.selectValidAt(v),
    };
  }

  protected override connected(): void {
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
      const detail = (event as CustomEvent<{ validAt?: string }>).detail;
      if (detail?.validAt) this.selectValidAt(detail.validAt);
    };
    const onModelSelect = (event: Event) => {
      const detail = (event as CustomEvent<{ model?: string }>).detail;
      if (detail?.model) this.selectModel(detail.model);
    };
    const onSiteSelect = (event: Event) => {
      const detail = (event as CustomEvent<{ siteId?: string }>).detail;
      if (detail?.siteId) this.selectSite(detail.siteId);
    };
    this.addEventListener("meteo-select", onSelect);
    this.addEventListener("meteo-model-select", onModelSelect);
    this.addEventListener("meteo-site-select", onSiteSelect);
    this.addCleanup(() => {
      this.removeEventListener("meteo-select", onSelect);
      this.removeEventListener("meteo-model-select", onModelSelect);
      this.removeEventListener("meteo-site-select", onSiteSelect);
    });

    this.#syncStore();
    this.addCleanup(() => this.#teardownStore());
  }

  override attributeChangedCallback(name: string): void {
    if (!this.isConnected) return;
    if (name === "site") {
      this.#selectedSite = this.getAttribute("site");
      this.#selectedValidAt = null;
    }
    if (name === "model") this.#selectedModel = this.getAttribute("model");
    if (name === "day") {
      this.#selectedDay = this.getAttribute("day");
      this.#selectedValidAt = null;
    }
    if (name === "valid-at") this.#selectedValidAt = this.getAttribute("valid-at");
    if (["src", "poll-interval-ms", "paused"].includes(name)) {
      this.#syncStore();
    }
    this.#notify();
  }

  protected override render(): void {
    this.#notify();
  }

  #teardownStore(): void {
    this.#unsubscribeStore?.();
    this.#unsubscribeStore = null;
    this.#ownedStore?.destroy();
    this.#ownedStore = null;
    this.#storeKey = null;
  }

  #syncStore(): void {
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
