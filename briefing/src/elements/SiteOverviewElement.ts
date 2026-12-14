import { analyzeForecast } from "../analyze/index.js";
import {
  compareSites,
  type SiteDaySummary,
  type SiteOverview,
  type SiteOverviewInput,
} from "../compare.js";
import { localDateKey } from "../derive/day-window.js";
import { formatAltitude, formatSpeed, resolveDisplayUnits, type DisplayUnits } from "../units.js";
import { MeteoBriefingElement, parseUnitsFromAttributes } from "./lib/base.js";
import { formatElementDayLabel, h } from "./lib/dom.js";

type SortKey = "flyable" | "site" | "liftTop" | "duration" | "thermal" | "gust";

/** Multi-site `<meteo-site-overview>` sortable table powered by `compareSites()`. */
export class SiteOverviewElement extends MeteoBriefingElement {
  static readonly observedAttributes = ["day", "units", "speed-unit", "altitude-unit"];

  #overview: SiteOverview | null | undefined = undefined;
  #inputs: ReadonlyArray<SiteOverviewInput> | undefined;
  #units: DisplayUnits | undefined;
  #sortKey: SortKey = "flyable";
  #ascending = false;

  constructor() {
    super();
    for (const prop of ["overview", "inputs", "units"]) {
      this.upgradeProperty(prop);
    }
  }

  get overview(): SiteOverview | null | undefined {
    return this.#overview;
  }
  set overview(value: SiteOverview | null | undefined) {
    this.#overview = value;
    this.requestRender();
  }

  get inputs(): ReadonlyArray<SiteOverviewInput> | undefined {
    return this.#inputs;
  }
  set inputs(value: ReadonlyArray<SiteOverviewInput> | undefined) {
    this.#inputs = value;
    this.requestRender();
  }

  get units(): DisplayUnits | undefined {
    return this.#units;
  }
  set units(value: DisplayUnits | undefined) {
    this.#units = value;
    this.requestRender();
  }

  #resolveOverview(): SiteOverview | null {
    if (this.#overview) return this.#overview;
    const ambient = this.ambient();
    const dayAttr = this.getAttribute("day");
    if (this.#inputs && this.#inputs.length > 0) {
      const dateKey = dayAttr ?? ambient?.selectedDay ?? this.#inputs[0].analysis.coveredDays[0];
      return dateKey ? compareSites(this.#inputs, dateKey) : null;
    }
    if (!ambient) return null;
    const allDocs = Object.values(ambient.forecasts);
    if (allDocs.length === 0) return null;
    const bySite = new Map<string, (typeof allDocs)[number]>();
    for (const doc of allDocs) {
      const existing = bySite.get(doc.site.id);
      if (!existing || doc.model === ambient.selectedModel) bySite.set(doc.site.id, doc);
    }
    const entries = [...bySite.values()];
    const targetDay =
      dayAttr ??
      ambient.selectedDay ??
      (entries[0]?.hours[0]
        ? localDateKey(entries[0].hours[0].validAt, entries[0].site.timeZone ?? ambient.timeZone)
        : null);
    if (!targetDay) return null;
    return compareSites(
      entries.map((profile) => {
        const tz = profile.site.timeZone ?? ambient.timeZone;
        const contextEntry = ambient.siteContext?.sites[profile.site.id] ?? null;
        const launch = contextEntry ? { elevationM: contextEntry.elevation.elevationM } : null;
        return {
          siteName: profile.site.name,
          profile,
          siteContext: contextEntry,
          analysis: analyzeForecast(profile, { timeZone: tz, launch, siteContext: contextEntry }),
        };
      }),
      targetDay,
    );
  }

  #toggleSort(key: SortKey): void {
    if (this.#sortKey === key) this.#ascending = !this.#ascending;
    else {
      this.#sortKey = key;
      this.#ascending = key === "site";
    }
    this.requestRender();
  }

  protected override render(): void {
    const overview = this.#resolveOverview();
    if (!overview || overview.sites.length === 0) {
      this.replaceChildren(
        h("div", { class: "meteo-briefing-empty", role: "note" }, "No sites loaded for overview."),
      );
      return;
    }

    const ambient = this.ambient();
    const units = resolveDisplayUnits({
      ...ambient?.units,
      ...parseUnitsFromAttributes(this),
      ...this.#units,
    });
    const flyableSet = new Set(overview.flyableSiteIds);
    const flyableOrder = new Map(overview.flyableSiteIds.map((id, idx) => [id, idx]));

    const sorted: SiteDaySummary[] = [...overview.sites].sort((a, b) => {
      let cmp = 0;
      switch (this.#sortKey) {
        case "flyable":
          cmp =
            (flyableOrder.get(a.siteId) ?? Number.MAX_SAFE_INTEGER) -
              (flyableOrder.get(b.siteId) ?? Number.MAX_SAFE_INTEGER) ||
            a.siteName.localeCompare(b.siteName);
          return this.#ascending ? -cmp : cmp;
        case "site":
          cmp = a.siteName.localeCompare(b.siteName);
          return this.#ascending ? cmp : -cmp;
        case "liftTop":
          cmp = (b.thermalWindow?.peakLiftTopM ?? -1) - (a.thermalWindow?.peakLiftTopM ?? -1);
          return this.#ascending ? -cmp : cmp;
        case "duration":
          cmp =
            (b.thermalWindow?.durationHours ?? 0) +
            (b.ridgeWindow?.durationHours ?? 0) -
            ((a.thermalWindow?.durationHours ?? 0) + (a.ridgeWindow?.durationHours ?? 0));
          return this.#ascending ? -cmp : cmp;
        case "thermal":
          cmp =
            (b.thermalWindow?.peakThermalVelocityMps ?? -1) -
            (a.thermalWindow?.peakThermalVelocityMps ?? -1);
          return this.#ascending ? -cmp : cmp;
        case "gust":
          cmp = (b.wind.maxGustMps ?? -1) - (a.wind.maxGustMps ?? -1);
          return this.#ascending ? -cmp : cmp;
      }
    });

    const sortHead = (label: string, key: SortKey) => {
      const btn = h(
        "button",
        { type: "button", class: "meteo-briefing-sort-btn" },
        `${label}${this.#sortKey === key ? (this.#ascending ? " ↑" : " ↓") : ""}`,
      );
      btn.addEventListener("click", () => this.#toggleSort(key));
      return h("th", null, btn);
    };

    const tbody = h("tbody");
    for (const site of sorted) {
      const isFlyable = flyableSet.has(site.siteId);
      const isSelected = ambient?.selectedSite === site.siteId;
      const onSelect = () => {
        ambient?.selectSite(site.siteId);
        this.dispatchEvent(
          new CustomEvent("meteo-site-select", {
            bubbles: true,
            composed: true,
            detail: { siteId: site.siteId, summary: site },
          }),
        );
      };
      const rowBtn = h(
        "button",
        { type: "button", class: "meteo-briefing-row-btn" },
        site.siteName,
      );
      rowBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        onSelect();
      });

      const badge = site.truncatedOrMissing
        ? h("span", { class: "meteo-briefing-badge" }, "partial")
        : isFlyable
          ? h(
              "span",
              { class: "meteo-briefing-badge", "data-tone": "good" },
              site.modes.join(" + "),
            )
          : site.modes.length > 0
            ? h("span", { class: "meteo-briefing-badge", "data-tone": "warn" }, "caution")
            : h("span", { class: "meteo-briefing-badge" }, "quiet");

      const windowText = site.thermalWindow
        ? `${site.thermalWindow.start.local.slice(11)}–${site.thermalWindow.end.local.slice(11)} (${site.thermalWindow.durationHours}h)`
        : site.ridgeWindow
          ? `${site.ridgeWindow.start.local.slice(11)}–${site.ridgeWindow.end.local.slice(11)} (${site.ridgeWindow.durationHours}h)`
          : "—";

      const tr = h(
        "tr",
        { "data-clickable": "true", "data-selected": isSelected ? "true" : undefined },
        h("td", null, rowBtn),
        h("td", null, badge),
        h("td", { class: "meteo-briefing-mono" }, windowText),
        h(
          "td",
          { class: "meteo-briefing-mono" },
          site.thermalWindow
            ? formatAltitude(site.thermalWindow.peakLiftTopM, units.altitude)
            : "—",
        ),
        h(
          "td",
          { class: "meteo-briefing-mono" },
          site.thermalWindow ? `${site.thermalWindow.peakThermalVelocityMps.toFixed(1)} m/s` : "—",
        ),
        h(
          "td",
          { class: "meteo-briefing-mono" },
          site.wind.maxGustMps !== null ? formatSpeed(site.wind.maxGustMps, units.speed) : "—",
        ),
      );
      tr.addEventListener("click", onSelect);
      tbody.appendChild(tr);
    }

    const table = h(
      "table",
      { class: "meteo-briefing-table", "aria-label": "Where to fly today" },
      h(
        "thead",
        null,
        h(
          "tr",
          null,
          sortHead("Site", "site"),
          sortHead("Status", "flyable"),
          sortHead("Window", "duration"),
          sortHead("Lift top", "liftTop"),
          sortHead("w*", "thermal"),
          sortHead("Max gust", "gust"),
        ),
      ),
      tbody,
    );

    this.replaceChildren(
      h(
        "div",
        { class: "meteo-briefing-overview meteo-briefing-card" },
        h(
          "div",
          { class: "meteo-briefing-header" },
          h("span", { class: "meteo-briefing-microlabel" }, "Where to fly"),
          h(
            "span",
            { class: "meteo-briefing-subtitle" },
            `${formatElementDayLabel(overview.day)} · ${overview.flyableSiteIds.length} of ${overview.sites.length} flyable`,
          ),
        ),
        h("div", { class: "meteo-briefing-overview-scroll" }, table),
      ),
    );
  }
}
