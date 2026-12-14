import { analyzeForecast } from "../analyze/index.js";
import type { BriefingStore } from "../client/index.js";
import {
  compareAnalyses,
  type HeightSpreadFinding,
  type WindowAgreementFinding,
} from "../compare.js";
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
import { BRIEFING_STRINGS } from "../strings.js";
import type { TransportFetch } from "../transport.js";
import { formatAltitude, type DisplayUnits } from "../units.js";
import type { BriefingElement } from "./BriefingElement.js";
import { MeteoBriefingElement, resolveBooleanAttr } from "./lib/base.js";
import {
  requestBriefingContext,
  type AmbientBriefingContext,
  type ContextProvision,
} from "./lib/context.js";
import { formatElementDayLabel, h } from "./lib/dom.js";

const PROVIDER_FORWARDED_ATTRS = [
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
  "poll-interval-ms",
  "paused",
] as const;

interface AgreementSummary {
  windowFinding: WindowAgreementFinding;
  heightFinding: HeightSpreadFinding | undefined;
}

interface AgreementCache {
  docs: SiteForecast[];
  day: string | null;
  timeZone: string;
  launchM: number | null;
  siteContext: SiteContext | null;
  summary: AgreementSummary | null;
}

function sameDocRefs(a: readonly SiteForecast[], b: readonly SiteForecast[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Turnkey `<meteo-forecast-deck>` custom element.
 * Composes an internal `<meteo-briefing>` provider with site/model/day switchers,
 * cross-model agreement bar, `<meteo-meteogram>`, toggleable linked
 * `<meteo-sounding>` + `<meteo-hodograph>`, `<meteo-compare-board>`, and
 * `<meteo-site-overview>`. Works identically with live `src` URLs or preloaded data.
 */
export class ForecastDeckElement extends MeteoBriefingElement {
  static readonly observedAttributes = [
    ...PROVIDER_FORWARDED_ATTRS,
    "default-show-companions",
    "hide-companions",
    "show-compare-board",
    "show-site-overview",
    "include-stylesheet",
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
  #store: BriefingStore | null = null;

  #showCompanions = true;
  #userToggledCompanions = false;
  #provider: BriefingElement | null = null;
  #providerContext: ContextProvision<AmbientBriefingContext> | null = null;
  #unsubscribeProvider: (() => void) | null = null;
  #section: HTMLElement | null = null;
  #headerCard: HTMLElement | null = null;
  #meteogram: HTMLElement | null = null;
  #companionsWrap: HTMLElement | null = null;
  #sounding: HTMLElement | null = null;
  #hodograph: HTMLElement | null = null;
  #compareWrap: HTMLElement | null = null;
  #compareBoard: HTMLElement | null = null;
  #overviewWrap: HTMLElement | null = null;

  #chromeSig: string | null = null;
  #agreementCache: AgreementCache | null = null;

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

  get fetch(): TransportFetch | undefined {
    return this.#fetch;
  }
  set fetch(value: TransportFetch | undefined) {
    this.#fetch = value;
    this.requestRender();
  }

  get store(): BriefingStore | null {
    return this.#store;
  }
  set store(value: BriefingStore | null) {
    this.#store = value;
    this.requestRender();
  }

  protected override disconnected(): void {
    this.#unsubscribeProvider?.();
    this.#unsubscribeProvider = null;
    this.#providerContext = null;
    this.#provider = null;
    this.#section = null;
    this.#headerCard = null;
    this.#meteogram = null;
    this.#companionsWrap = null;
    this.#sounding = null;
    this.#hodograph = null;
    this.#compareWrap = null;
    this.#compareBoard = null;
    this.#overviewWrap = null;
    this.#chromeSig = null;
    this.#agreementCache = null;
    this.#userToggledCompanions = false;
  }

  protected override render(): void {
    if (!this.#userToggledCompanions) {
      this.#showCompanions = resolveBooleanAttr(
        this,
        "default-show-companions",
        true,
        "hide-companions",
      );
    }

    if (this.#provider == null || !this.contains(this.#provider)) {
      this.#unsubscribeProvider?.();
      this.#unsubscribeProvider = null;

      const provider = document.createElement("meteo-briefing") as BriefingElement;
      const section = h("section", { class: "meteo-briefing-deck meteo-root" });
      this.#headerCard = h("div", { class: "meteo-briefing-card" });
      this.#meteogram = document.createElement("meteo-meteogram");
      this.#sounding = document.createElement("meteo-sounding");
      this.#hodograph = document.createElement("meteo-hodograph");
      this.#companionsWrap = h(
        "div",
        { class: "meteo-briefing-companions" },
        this.#sounding,
        this.#hodograph,
      );
      this.#compareBoard = document.createElement("meteo-compare-board");
      this.#compareWrap = h("div", null, this.#compareBoard);
      this.#overviewWrap = h("div", null, document.createElement("meteo-site-overview"));

      section.append(
        this.#headerCard,
        this.#meteogram,
        ...(this.#showCompanions ? [this.#companionsWrap] : []),
        this.#compareWrap,
        this.#overviewWrap,
      );
      provider.appendChild(section);
      this.#provider = provider;
      this.#section = section;
      this.replaceChildren(provider);

      this.#providerContext = requestBriefingContext(section);
      if (this.#providerContext) {
        this.#unsubscribeProvider = this.#providerContext.subscribe(() => this.#updateChrome());
      }
    }

    const includeStylesheet = resolveBooleanAttr(this, "include-stylesheet", true);
    for (const child of [this.#meteogram, this.#sounding, this.#hodograph, this.#compareBoard]) {
      if (!child) continue;
      if (includeStylesheet) {
        if (child.hasAttribute("include-stylesheet")) child.removeAttribute("include-stylesheet");
      } else if (child.getAttribute("include-stylesheet") !== "false") {
        child.setAttribute("include-stylesheet", "false");
      }
    }

    const provider = this.#provider;
    provider.batch(() => {
      // Sync fetch/store before src attribute so live store starts with custom fetch/store.
      provider.fetch = this.#fetch;
      provider.store = this.#store;
      for (const attr of PROVIDER_FORWARDED_ATTRS) {
        const val = this.getAttribute(attr);
        if (val === null) {
          if (provider.hasAttribute(attr)) provider.removeAttribute(attr);
        } else if (provider.getAttribute(attr) !== val) {
          provider.setAttribute(attr, val);
        }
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
    });

    this.#updateChrome();
  }

  #resolveAgreement(ctx: AmbientBriefingContext): AgreementSummary | null {
    const docs = Object.values(ctx.forecastsByModel);
    if (docs.length < 2 || !ctx.selectedDay) return null;
    const launchM = ctx.launch?.elevationM ?? null;
    const cached = this.#agreementCache;
    if (
      cached &&
      sameDocRefs(cached.docs, docs) &&
      cached.day === ctx.selectedDay &&
      cached.timeZone === ctx.timeZone &&
      cached.launchM === launchM &&
      cached.siteContext === ctx.siteContext
    ) {
      return cached.summary;
    }

    let summary: AgreementSummary | null = null;
    try {
      const analyses = docs.map((doc) =>
        analyzeForecast(doc, {
          timeZone: ctx.timeZone,
          launch: ctx.launch,
          siteContext: ctx.siteContext,
        }),
      );
      const comparison = compareAnalyses(analyses);
      const windowFinding = comparison.findings.find(
        (f): f is WindowAgreementFinding =>
          f.kind === "windowAgreement" && f.day === ctx.selectedDay,
      );
      const heightFinding = comparison.findings.find(
        (f): f is HeightSpreadFinding => f.kind === "heightSpread" && f.day === ctx.selectedDay,
      );
      if (windowFinding) summary = { windowFinding, heightFinding };
    } catch {
      summary = null;
    }
    this.#agreementCache = {
      docs,
      day: ctx.selectedDay,
      timeZone: ctx.timeZone,
      launchM,
      siteContext: ctx.siteContext,
      summary,
    };
    return summary;
  }

  #syncCompanionsDom(): void {
    if (!this.#section || !this.#companionsWrap || !this.#compareWrap) return;
    const mounted = this.#companionsWrap.parentElement === this.#section;
    if (this.#showCompanions && !mounted) {
      this.#section.insertBefore(this.#companionsWrap, this.#compareWrap);
    } else if (!this.#showCompanions && mounted) {
      this.#companionsWrap.remove();
    }
  }

  #updateChrome(): void {
    if (
      !this.#provider ||
      !this.#section ||
      !this.#headerCard ||
      !this.#compareWrap ||
      !this.#overviewWrap
    ) {
      return;
    }
    const ctx = this.#providerContext?.getValue();
    if (!ctx) return;

    const showCompareBoard = resolveBooleanAttr(this, "show-compare-board", true);
    const showSiteOverview = resolveBooleanAttr(this, "show-site-overview", true);

    const modelSlugs = Object.keys(ctx.forecastsByModel);
    const siteSlugSet = new Set<string>();
    for (const s of ctx.sites?.sites ?? []) siteSlugSet.add(s.slug);
    for (const doc of Object.values(ctx.forecasts)) siteSlugSet.add(doc.site.id);
    const siteSlugs = [...siteSlugSet];

    const siteLabel = (slug: string) => {
      const fromCat = ctx.sites?.sites.find((s) => s.slug === slug)?.name;
      if (fromCat) return fromCat;
      const fromDoc = Object.values(ctx.forecasts).find((d) => d.site.id === slug)?.site.name;
      return fromDoc ?? slug;
    };

    const modelLabel = (slug: string) =>
      ctx.models?.models.find((m) => m.slug === slug)?.label ?? slug;

    const activeSiteName =
      ctx.profile?.site.name ?? (ctx.selectedSite ? siteLabel(ctx.selectedSite) : "Forecast");
    const runRef = ctx.profile ? `${ctx.profile.model}|${ctx.profile.run.referenceTime}` : "";

    const chromeSig = JSON.stringify([
      activeSiteName,
      runRef,
      ctx.selectedSite,
      ctx.selectedModel,
      ctx.selectedDay,
      ctx.availableDays,
      modelSlugs.map((slug) => `${slug}:${modelLabel(slug)}`),
      siteSlugs.map((slug) => `${slug}:${siteLabel(slug)}`),
      ctx.units.altitude,
      ctx.launch?.elevationM ?? null,
      ctx.status,
      ctx.error?.message ?? null,
      this.#showCompanions,
      showCompareBoard,
      showSiteOverview,
    ]);
    if (chromeSig === this.#chromeSig) return;
    this.#chromeSig = chromeSig;

    this.#section.setAttribute("aria-label", `${activeSiteName} forecast deck`);
    this.#syncCompanionsDom();

    const titleWrap = h(
      "div",
      null,
      h("h2", { class: "meteo-briefing-title" }, activeSiteName),
      ctx.profile
        ? h(
            "p",
            { class: "meteo-briefing-subtitle" },
            `${modelLabel(ctx.profile.model)} · run ${ctx.profile.run.referenceTime.slice(0, 16).replace("T", " ")}Z`,
          )
        : null,
    );

    const headerChildren: Node[] = [titleWrap];
    if (siteSlugs.length > 1) {
      const select = h(
        "select",
        { class: "meteo-briefing-select", "aria-label": "Select site" },
        ...siteSlugs.map((slug) =>
          h(
            "option",
            { value: slug, selected: slug === ctx.selectedSite ? true : undefined },
            siteLabel(slug),
          ),
        ),
      );
      select.value = ctx.selectedSite ?? siteSlugs[0];
      select.addEventListener("change", () => {
        this.#headerCard?.dispatchEvent(
          new CustomEvent("meteo-site-select", {
            bubbles: true,
            composed: true,
            detail: { siteId: select.value },
          }),
        );
      });
      headerChildren.push(
        h(
          "label",
          { class: "meteo-briefing-group" },
          h("span", { class: "meteo-briefing-microlabel" }, "Site"),
          select,
        ),
      );
    }

    const toolbar = h("div", { class: "meteo-briefing-toolbar" });
    if (modelSlugs.length > 1) {
      const group = h("div", {
        class: "meteo-briefing-group",
        role: "group",
        "aria-label": "Forecast models",
      });
      for (const slug of modelSlugs) {
        const btn = h(
          "button",
          {
            type: "button",
            class: "meteo-briefing-pill",
            "aria-pressed": String(ctx.selectedModel === slug),
          },
          modelLabel(slug),
        );
        btn.addEventListener("click", () => {
          btn.dispatchEvent(
            new CustomEvent("meteo-model-select", {
              bubbles: true,
              composed: true,
              detail: { model: slug },
            }),
          );
        });
        group.appendChild(btn);
      }
      toolbar.appendChild(group);
    }

    if (ctx.availableDays.length > 1) {
      const group = h("div", {
        class: "meteo-briefing-group",
        role: "group",
        "aria-label": "Forecast days",
      });
      for (const day of ctx.availableDays) {
        const btn = h(
          "button",
          {
            type: "button",
            class: "meteo-briefing-pill",
            "aria-pressed": String(ctx.selectedDay === day),
          },
          formatElementDayLabel(day),
        );
        btn.addEventListener("click", () => {
          this.#provider?.selectDay(day);
        });
        group.appendChild(btn);
      }
      toolbar.appendChild(group);
    }

    const companionsBtn = h(
      "button",
      {
        type: "button",
        class: "meteo-briefing-pill",
        "aria-expanded": String(this.#showCompanions),
      },
      this.#showCompanions ? "Hide sounding & hodograph" : "Show sounding & hodograph",
    );
    companionsBtn.addEventListener("click", () => {
      this.#userToggledCompanions = true;
      this.#showCompanions = !this.#showCompanions;
      this.#updateChrome();
    });

    const hasPickerToolbar = toolbar.childNodes.length > 0;
    if (hasPickerToolbar) {
      toolbar.appendChild(companionsBtn);
    } else {
      headerChildren.push(companionsBtn);
    }

    const cardChildren: Node[] = [h("div", { class: "meteo-briefing-header" }, ...headerChildren)];
    if (hasPickerToolbar) {
      cardChildren.push(toolbar);
    }

    const agreement = this.#resolveAgreement(ctx);
    if (agreement) {
      const tone =
        agreement.windowFinding.unanimous === true
          ? agreement.windowFinding.windows.length > 0
            ? "good"
            : "accent"
          : "warn";
      const verdictLabel =
        agreement.windowFinding.unanimous === true
          ? agreement.windowFinding.windows.length > 0
            ? BRIEFING_STRINGS.agreementWindow
            : BRIEFING_STRINGS.agreementQuiet
          : BRIEFING_STRINGS.agreementSplit;
      const spreadText = agreement.heightFinding
        ? ` · lift top spread ${formatAltitude(agreement.heightFinding.spreadM, ctx.units.altitude)}`
        : "";
      cardChildren.push(
        h(
          "div",
          { class: "meteo-briefing-agreement", role: "status" },
          h("span", { class: "meteo-briefing-badge", "data-tone": tone }, verdictLabel),
          h(
            "span",
            null,
            `${agreement.windowFinding.windows.length} window · ${agreement.windowFinding.quiet.length} quiet${spreadText}`,
          ),
        ),
      );
    }

    this.#headerCard.replaceChildren(...cardChildren);

    this.#compareWrap.style.display = showCompareBoard && modelSlugs.length >= 2 ? "" : "none";
    this.#overviewWrap.style.display = showSiteOverview && siteSlugs.length >= 2 ? "" : "none";
  }
}
