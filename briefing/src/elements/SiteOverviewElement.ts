import { analyzeForecast } from "../analyze/index.js";
import {
  compareSites,
  type SiteDaySummary,
  type SiteOverview,
  type SiteOverviewInput,
} from "../compare.js";
import type { SiteContext, SiteForecast } from "../contract.js";
import { localDateKey } from "../derive/day-window.js";
import { BRIEFING_STRINGS, briefingEmptyMessage, briefingEmptyRole } from "../strings.js";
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

function sameRefs<T>(a: readonly T[] | undefined, b: readonly T[] | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

interface OverviewCache {
  explicitOverview: SiteOverview | null | undefined;
  inputs: ReadonlyArray<SiteOverviewInput> | undefined;
  entries: ReadonlyArray<SiteForecast>;
  targetDay: string | null;
  timeZone: string;
  siteContext: SiteContext | null;
  result: SiteOverview | null;
}

interface RenderCache {
  overview: SiteOverview | null;
  mode: OverviewMode;
  heading: string;
  activeSort: SortKey;
  ascending: boolean;
  selectedSite: string | null;
  unitsKey: string;
  emptyMsg: string;
  emptyRole: string;
}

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
  #overviewCache: OverviewCache | null = null;
  #renderCache: RenderCache | null = null;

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

  protected override disconnected(): void {
    this.#renderCache = null;
  }

  #resolveOverview(): SiteOverview | null {
    if (this.#overview) return this.#overview;
    const ambient = this.ambient();
    const dayAttr = this.getAttribute("day");
    const timeZone = ambient?.timeZone ?? "UTC";
    const siteContext = ambient?.siteContext ?? null;

    if (this.#inputs && this.#inputs.length > 0) {
      const targetDay =
        dayAttr ?? ambient?.selectedDay ?? this.#inputs[0].analysis.coveredDays[0] ?? null;
      const cached = this.#overviewCache;
      if (
        cached &&
        cached.explicitOverview === this.#overview &&
        sameRefs(cached.inputs, this.#inputs) &&
        cached.targetDay === targetDay
      ) {
        return cached.result;
      }
      const result = targetDay ? compareSites(this.#inputs, targetDay) : null;
      this.#overviewCache = {
        explicitOverview: this.#overview,
        inputs: [...this.#inputs],
        entries: [],
        targetDay,
        timeZone,
        siteContext,
        result,
      };
      return result;
    }

    if (!ambient) return null;
    const allDocs = Object.values(ambient.forecasts);
    if (allDocs.length === 0) return null;
    const bySite = new Map<string, SiteForecast>();
    for (const doc of allDocs) {
      const existing = bySite.get(doc.site.id);
      if (!existing || doc.model === ambient.selectedModel) bySite.set(doc.site.id, doc);
    }
    const entries = [...bySite.values()];
    const targetDay =
      dayAttr ??
      ambient.selectedDay ??
      (entries[0]?.hours[0]
        ? localDateKey(entries[0].hours[0].validAt, entries[0].site.timeZone ?? timeZone)
        : null);

    const cached = this.#overviewCache;
    if (
      cached &&
      cached.explicitOverview === this.#overview &&
      cached.inputs === undefined &&
      sameRefs(cached.entries, entries) &&
      cached.targetDay === targetDay &&
      cached.timeZone === timeZone &&
      cached.siteContext === siteContext
    ) {
      return cached.result;
    }

    const result = targetDay
      ? compareSites(
          entries.map((profile) => {
            const tz = profile.site.timeZone ?? timeZone;
            const contextEntry = siteContext?.sites[profile.site.id] ?? null;
            const launch = contextEntry ? { elevationM: contextEntry.elevation.elevationM } : null;
            return {
              siteName: profile.site.name,
              profile,
              siteContext: contextEntry,
              analysis: analyzeForecast(profile, {
                timeZone: tz,
                launch,
                siteContext: contextEntry,
              }),
            };
          }),
          targetDay,
        )
      : null;

    this.#overviewCache = {
      explicitOverview: this.#overview,
      inputs: undefined,
      entries,
      targetDay,
      timeZone,
      siteContext,
      result,
    };
    return result;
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
    const ambient = this.ambient();
    const overview = this.#resolveOverview();
    const mode = this.#mode();
    const heading = this.getAttribute("heading") ?? BRIEFING_STRINGS.siteOverviewTitle;
    const activeSort = this.#activeSortKey();
    const primarySortKey: SortKey = mode === "ranked" ? "flyable" : "mode";
    const selectedSite = ambient?.selectedSite ?? null;
    const units = resolveDisplayUnits({
      ...ambient?.units,
      ...parseUnitsFromAttributes(this),
      ...this.#units,
    });
    const unitsKey = `${units.speed}|${units.altitude}|${units.temperature}|${units.pressure}`;
    const emptyMsg = briefingEmptyMessage(ambient, BRIEFING_STRINGS.emptySites);
    const emptyRole = briefingEmptyRole(ambient);

    const prevRender = this.#renderCache;
    if (
      prevRender &&
      prevRender.overview === overview &&
      prevRender.mode === mode &&
      prevRender.heading === heading &&
      prevRender.activeSort === activeSort &&
      prevRender.ascending === this.#ascending &&
      prevRender.selectedSite === selectedSite &&
      prevRender.unitsKey === unitsKey &&
      prevRender.emptyMsg === emptyMsg &&
      prevRender.emptyRole === emptyRole
    ) {
      return;
    }
    this.#renderCache = {
      overview,
      mode,
      heading,
      activeSort,
      ascending: this.#ascending,
      selectedSite,
      unitsKey,
      emptyMsg,
      emptyRole,
    };

    if (!overview || overview.sites.length === 0) {
      this.replaceChildren(h("div", { class: "meteo-briefing-empty", role: emptyRole }, emptyMsg));
      return;
    }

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
      const ariaSort = activeSort === key ? (this.#ascending ? "ascending" : "descending") : "none";
      const btn = h(
        "button",
        { type: "button", class: "meteo-briefing-sort-btn" },
        `${label}${activeSort === key ? (this.#ascending ? " ↑" : " ↓") : ""}`,
      );
      btn.addEventListener("click", () => this.#toggleSort(key));
      return h("th", { "aria-sort": ariaSort }, btn);
    };

    const tbody = h("tbody");
    for (const site of sorted) {
      const isFlyable = flyableSet.has(site.siteId);
      const isSelected = selectedSite === site.siteId;
      const hazards: string[] = [];
      if (site.launchAlignment?.leeRotorFlag) hazards.push("lee rotor");
      if (site.wind.exceededLimits.length > 0) hazards.push("wind limit");
      if (site.storms.capVerdict === "capBreaks") hazards.push("cap breaks");
      if (site.storms.precipStartsAt) hazards.push("rain");
      if (site.smoke && site.smoke.peakSurfaceUgm3 >= 35) {
        hazards.push(`smoke ${Math.round(site.smoke.peakSurfaceUgm3)} µg/m³`);
      }
      const infoNotes: string[] = [];
      if (site.wave?.hasTrappedLeeWave) infoNotes.push("lee wave");

      const onSelect = () => {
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

      const formatWindowClock = (start: { local: string }, end: { local: string }) => {
        const s = start.local.slice(11);
        const e = end.local.slice(11);
        return s === e ? s : `${s}–${e}`;
      };
      const windowText = site.thermalWindow
        ? `${formatWindowClock(site.thermalWindow.start, site.thermalWindow.end)} (${site.thermalWindow.durationHours}h)`
        : site.ridgeWindow
          ? `${formatWindowClock(site.ridgeWindow.start, site.ridgeWindow.end)} (${site.ridgeWindow.durationHours}h)`
          : "—";

      const wStarText = site.thermalWindow
        ? units.speed === "kt"
          ? `${convertSpeed(site.thermalWindow.peakThermalVelocityMps, "kt").toFixed(1)} kt`
          : `${site.thermalWindow.peakThermalVelocityMps.toFixed(1)} m/s`
        : "—";

      const notesCellContent =
        hazards.length > 0 || infoNotes.length > 0
          ? h(
              "span",
              { class: "meteo-briefing-group" },
              hazards.length > 0
                ? h(
                    "span",
                    { class: "meteo-briefing-badge", "data-tone": "alert" },
                    hazards.join(" · "),
                  )
                : null,
              infoNotes.length > 0
                ? h(
                    "span",
                    { class: "meteo-briefing-badge", "data-tone": "accent" },
                    infoNotes.join(" · "),
                  )
                : null,
            )
          : h("span", { class: "meteo-briefing-subtitle" }, BRIEFING_STRINGS.noAlerts);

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
        h("td", null, notesCellContent),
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
