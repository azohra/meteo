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
import type { DisplayUnits } from "../units.js";
import type { BriefingElement } from "./BriefingElement.js";
import { MeteoBriefingElement } from "./lib/base.js";
import { formatElementDayLabel, h } from "./lib/dom.js";

/**
 * Turnkey `<meteo-forecast-deck>` custom element.
 * Composes an internal `<meteo-briefing>` provider with model/day switcher pills,
 * `<meteo-meteogram>`, linked `<meteo-sounding>` + `<meteo-hodograph>`, and
 * `<meteo-compare-board>`.
 */
export class ForecastDeckElement extends MeteoBriefingElement {
  static readonly observedAttributes = [
    "src",
    "site",
    "model",
    "day",
    "time-zone",
    "units",
    "speed-unit",
    "altitude-unit",
    "temperature-unit",
    "pressure-unit",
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

  #provider: BriefingElement | null = null;
  #headerCard: HTMLElement | null = null;
  #compareWrap: HTMLElement | null = null;
  #overviewWrap: HTMLElement | null = null;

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
    ]) {
      this.upgradeProperty(prop);
    }
  }

  get profile(): SiteForecast | null {
    return this.#profile;
  }
  set profile(value: SiteForecast | null) {
    this.#profile = value;
    this.requestRender();
  }

  get forecasts(): ReadonlyArray<SiteForecast> | Readonly<Record<string, SiteForecast>> | null {
    return this.#forecasts;
  }
  set forecasts(
    value: ReadonlyArray<SiteForecast> | Readonly<Record<string, SiteForecast>> | null,
  ) {
    this.#forecasts = value;
    this.requestRender();
  }

  get smoke(): SmokeDocument | null {
    return this.#smoke;
  }
  set smoke(value: SmokeDocument | null) {
    this.#smoke = value;
    this.requestRender();
  }

  get observations(): ObservationDocument | null {
    return this.#observations;
  }
  set observations(value: ObservationDocument | null) {
    this.#observations = value;
    this.requestRender();
  }

  get aotObservations(): ObservationDocument | null {
    return this.#aotObservations;
  }
  set aotObservations(value: ObservationDocument | null) {
    this.#aotObservations = value;
    this.requestRender();
  }

  get stationObservations(): ObservedStationSeries | null {
    return this.#stationObservations;
  }
  set stationObservations(value: ObservedStationSeries | null) {
    this.#stationObservations = value;
    this.requestRender();
  }

  get siteContext(): SiteContext | null {
    return this.#siteContext;
  }
  set siteContext(value: SiteContext | null) {
    this.#siteContext = value;
    this.requestRender();
  }

  get models(): ModelCatalogue | null {
    return this.#models;
  }
  set models(value: ModelCatalogue | null) {
    this.#models = value;
    this.requestRender();
  }

  get sites(): SitesCatalogue | null {
    return this.#sites;
  }
  set sites(value: SitesCatalogue | null) {
    this.#sites = value;
    this.requestRender();
  }

  get launch(): { name?: string; elevationM: number } | null | undefined {
    return this.#launch;
  }
  set launch(value: { name?: string; elevationM: number } | null | undefined) {
    this.#launch = value;
    this.requestRender();
  }

  get launchWindows(): ReadonlyArray<LaunchWindowArc> | undefined {
    return this.#launchWindows;
  }
  set launchWindows(value: ReadonlyArray<LaunchWindowArc> | undefined) {
    this.#launchWindows = value;
    this.requestRender();
  }

  get units(): DisplayUnits | undefined {
    return this.#units;
  }
  set units(value: DisplayUnits | undefined) {
    this.#units = value;
    this.requestRender();
  }

  protected override disconnected(): void {
    this.#provider = null;
    this.#headerCard = null;
    this.#compareWrap = null;
    this.#overviewWrap = null;
  }

  protected override render(): void {
    if (this.#provider == null || !this.contains(this.#provider)) {
      const provider = document.createElement("meteo-briefing") as BriefingElement;
      const section = h("section", { class: "meteo-briefing-deck meteo-root" });
      this.#headerCard = h("div", { class: "meteo-briefing-card" });
      const meteogram = document.createElement("meteo-meteogram");
      const companions = h(
        "div",
        { class: "meteo-briefing-companions" },
        document.createElement("meteo-sounding"),
        document.createElement("meteo-hodograph"),
      );
      this.#compareWrap = h("div", null, document.createElement("meteo-compare-board"));
      this.#overviewWrap = h("div", null, document.createElement("meteo-site-overview"));

      section.append(
        this.#headerCard,
        meteogram,
        companions,
        this.#compareWrap,
        this.#overviewWrap,
      );
      provider.appendChild(section);
      provider.addEventListener("meteo-model-select", () => this.#updateChrome());
      provider.addEventListener("meteo-site-select", () => this.#updateChrome());
      this.#provider = provider;
      this.replaceChildren(provider);
    }

    const provider = this.#provider;
    for (const attr of ForecastDeckElement.observedAttributes) {
      const val = this.getAttribute(attr);
      if (val === null) provider.removeAttribute(attr);
      else if (provider.getAttribute(attr) !== val) provider.setAttribute(attr, val);
    }
    provider.profile = this.#profile;
    provider.forecasts = this.#forecasts;
    provider.smoke = this.#smoke;
    provider.observations = this.#observations;
    provider.aotObservations = this.#aotObservations;
    provider.stationObservations = this.#stationObservations;
    provider.siteContext = this.#siteContext;
    provider.models = this.#models;
    provider.sites = this.#sites;
    provider.launch = this.#launch;
    provider.launchWindows = this.#launchWindows;
    provider.units = this.#units;

    this.#updateChrome();
  }

  #updateChrome(): void {
    if (!this.#provider || !this.#headerCard || !this.#compareWrap || !this.#overviewWrap) return;
    const provider = this.#provider;

    // Collect model & site slugs from provided data
    const allDocs: SiteForecast[] = [];
    if (this.#profile) allDocs.push(this.#profile);
    if (Array.isArray(this.#forecasts)) allDocs.push(...this.#forecasts);
    else if (this.#forecasts && typeof this.#forecasts === "object") {
      allDocs.push(...Object.values(this.#forecasts));
    }

    const uniqueModels = [...new Set(allDocs.map((doc) => doc.model))];
    const uniqueSites = [...new Set(allDocs.map((doc) => doc.site.id))];
    const activeDoc = allDocs[0] ?? null;

    const toolbar = h("div", { class: "meteo-briefing-toolbar" });
    if (uniqueModels.length > 0) {
      const group = h("div", {
        class: "meteo-briefing-group",
        role: "tablist",
        "aria-label": "Models",
      });
      for (const model of uniqueModels) {
        const btn = h(
          "button",
          { type: "button", role: "tab", class: "meteo-briefing-pill" },
          model,
        );
        btn.addEventListener("click", () => {
          provider.selectModel(model);
          this.#updateChrome();
        });
        group.appendChild(btn);
      }
      toolbar.appendChild(group);
    }

    if (activeDoc && activeDoc.hours.length > 0) {
      const seenDays = new Set<string>();
      const tz = this.getAttribute("time-zone") ?? activeDoc.site.timeZone ?? "UTC";
      const days: string[] = [];
      for (const hour of activeDoc.hours) {
        const d = hour.validAt.slice(0, 10);
        if (!seenDays.has(d)) {
          seenDays.add(d);
          days.push(d);
        }
      }
      if (days.length > 1) {
        const group = h("div", {
          class: "meteo-briefing-group",
          role: "tablist",
          "aria-label": "Days",
        });
        for (const day of days) {
          const btn = h(
            "button",
            { type: "button", role: "tab", class: "meteo-briefing-pill", title: tz },
            formatElementDayLabel(day),
          );
          btn.addEventListener("click", () => {
            provider.selectDay(day);
          });
          group.appendChild(btn);
        }
        toolbar.appendChild(group);
      }
    }

    this.#headerCard.replaceChildren(
      h(
        "div",
        { class: "meteo-briefing-header" },
        h("h2", { class: "meteo-briefing-title" }, activeDoc?.site.name ?? "Forecast"),
      ),
      toolbar,
    );

    this.#compareWrap.style.display = uniqueModels.length >= 2 ? "" : "none";
    this.#overviewWrap.style.display = uniqueSites.length >= 2 ? "" : "none";
  }
}
