import { analyzeForecast } from "../analyze/index.js";
import {
  compareSites,
  type SiteDaySummary,
  type SiteOverview,
  type SiteOverviewInput,
} from "../compare.js";
import { localDateKey } from "../derive/day-window.js";
import {
  convertSpeed,
  formatAltitude,
  formatSpeed,
  resolveDisplayUnits,
  type DisplayUnits,
} from "../units.js";
import { MeteoBriefingElement, parseUnitsFromAttributes } from "./lib/base.js";
import { formatElementDayLabel, h } from "./lib/dom.js";

type SortKey = "mode" | "flyable" | "site" | "liftTop" | "duration" | "thermal" | "gust";
type OverviewMode = "factual" | "ranked";

/** Multi-site `<meteo-site-overview>` sortable table powered by `compareSites()`. */
export class SiteOverviewElement extends MeteoBriefingElement {
  static readonly observedAttributes = [
    "day",
    "heading",
    "mode",
    "units",
    "speed-unit",
    "altitude-unit",
  ];

  #overview: SiteOverview | null | undefined = undefined;
  #inputs: ReadonlyArray<SiteOverviewInput> | undefined;
  #units: DisplayUnits | undefined;
  #sortKey: SortKey | null = null;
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
    const activeSort = this.#activeSortKey();
    if (activeSort === key) this.#ascending = !this.#ascending;
    else {
      this.#sortKey = key;
      this.#ascending = key === "site";
    }
    this.requestRender();
  }

  #mode(): OverviewMode {
    return this.getAttribute("mode") === "ranked" ? "ranked" : "factual";
  }

  #activeSortKey(): SortKey {
    return this.#sortKey ?? (this.#mode() === "ranked" ? "flyable" : "mode");
  }

  protected override render(): void {
    const overview = this.#resolveOverview();
    if (!overview || overview.sites.length === 0) {
      this.replaceChildren(
        h("div", { class: "meteo-briefing-empty", role: "note" }, "No sites loaded for overview."),
      );
      return;
    }

    const mode = this.#mode();
    const heading = this.getAttribute("heading") ?? "Site overview";
    const activeSort = this.#activeSortKey();
    const primarySortKey: SortKey = mode === "ranked" ? "flyable" : "mode";

    const ambient = this.ambient();
    const units = resolveDisplayUnits({
      ...ambient?.units,
      ...parseUnitsFromAttributes(this),
      ...this.#units,
    });
    const flyableSet = new Set(overview.flyableSiteIds);
    const flyableOrder = new Map(overview.flyableSiteIds.map((id, idx) => [id, idx]));
    const modeRank = (site: SiteDaySummary): number => {
      if (site.truncatedOrMissing) return 3;
      if (site.modes.length === 2) return 0;
      if (site.modes.length === 1) return 1;
      return 2;
    };

    const sorted: SiteDaySummary[] = [...overview.sites].sort((a, b) => {
      let cmp = 0;
      switch (activeSort) {
        case "mode":
          cmp = modeRank(a) - modeRank(b) || a.siteName.localeCompare(b.siteName);
          return this.#ascending ? -cmp : cmp;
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
        `${label}${activeSort === key ? (this.#ascending ? " ↑" : " ↓") : ""}`,
      );
      btn.addEventListener("click", () => this.#toggleSort(key));
      return h("th", null, btn);
    };

    const tbody = h("tbody");
    for (const site of sorted) {
      const isFlyable = flyableSet.has(site.siteId);
      const isSelected = ambient?.selectedSite === site.siteId;
      const notes: string[] = [];
      if (site.launchAlignment?.leeRotorFlag) notes.push("lee rotor");
      if (site.wind.exceededLimits.length > 0) notes.push("wind limit");
      if (site.storms.capVerdict === "capBreaks") notes.push("cap breaks");
      if (site.storms.precipStartsAt) notes.push("rain");
      if (site.smoke && site.smoke.peakSurfaceUgm3 >= 35) {
        notes.push(`smoke ${Math.round(site.smoke.peakSurfaceUgm3)} µg/m³`);
      }
      if (site.wave?.hasTrappedLeeWave) notes.push("lee wave");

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
        : mode === "ranked"
          ? isFlyable
            ? h(
                "span",
                { class: "meteo-briefing-badge", "data-tone": "good" },
                site.modes.join(" + "),
              )
            : site.modes.length > 0
              ? h(
                  "span",
                  { class: "meteo-briefing-badge", "data-tone": "warn" },
                  `${site.modes.join(" + ")} · flagged`,
                )
              : h("span", { class: "meteo-briefing-badge" }, "quiet")
          : site.modes.length > 0
            ? h(
                "span",
                { class: "meteo-briefing-badge", "data-tone": "accent" },
                site.modes.join(" + "),
              )
            : h("span", { class: "meteo-briefing-badge" }, "quiet");

      const windowText = site.thermalWindow
        ? `${site.thermalWindow.start.local.slice(11)}–${site.thermalWindow.end.local.slice(11)} (${site.thermalWindow.durationHours}h)`
        : site.ridgeWindow
          ? `${site.ridgeWindow.start.local.slice(11)}–${site.ridgeWindow.end.local.slice(11)} (${site.ridgeWindow.durationHours}h)`
          : "—";

      const wStarText = site.thermalWindow
        ? units.speed === "kt"
          ? `${convertSpeed(site.thermalWindow.peakThermalVelocityMps, "kt").toFixed(1)} kt`
          : `${site.thermalWindow.peakThermalVelocityMps.toFixed(1)} m/s`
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
        h("td", { class: "meteo-briefing-mono" }, wStarText),
        h(
          "td",
          { class: "meteo-briefing-mono" },
          site.wind.maxGustMps !== null ? formatSpeed(site.wind.maxGustMps, units.speed) : "—",
        ),
        h(
          "td",
          null,
          notes.length > 0
            ? h("span", { class: "meteo-briefing-badge", "data-tone": "alert" }, notes.join(" · "))
            : "—",
        ),
      );
      tr.addEventListener("click", onSelect);
      tbody.appendChild(tr);
    }

    const windowCount = overview.sites.filter(
      (site) => !site.truncatedOrMissing && site.modes.length > 0,
    ).length;
    const subtitle =
      mode === "ranked"
        ? `${formatElementDayLabel(overview.day)} · ${overview.flyableSiteIds.length} of ${overview.sites.length} clear of flags`
        : `${formatElementDayLabel(overview.day)} · ${windowCount} of ${overview.sites.length} with thermal/ridge window`;

    const table = h(
      "table",
      { class: "meteo-briefing-table", "aria-label": heading },
      h(
        "thead",
        null,
        h(
          "tr",
          null,
          sortHead("Site", "site"),
          sortHead(mode === "ranked" ? "Status" : "Lift", primarySortKey),
          sortHead("Window", "duration"),
          sortHead("Lift top", "liftTop"),
          sortHead("w*", "thermal"),
          sortHead("Max gust", "gust"),
          h("th", null, "Notes"),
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
          h("span", { class: "meteo-briefing-microlabel" }, heading),
          h("span", { class: "meteo-briefing-subtitle" }, subtitle),
        ),
        h("div", { class: "meteo-briefing-overview-scroll" }, table),
      ),
    );
  }
}
