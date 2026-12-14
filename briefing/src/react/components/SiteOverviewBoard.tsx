"use client";
import { useMemo, useState } from "react";
import { analyzeForecast } from "../../analyze/index.js";
import {
  compareSites,
  type SiteDaySummary,
  type SiteOverview,
  type SiteOverviewInput,
} from "../../compare.js";
import { localDateKey } from "../../derive/day-window.js";
import {
  convertSpeed,
  formatAltitude,
  formatSpeed,
  resolveDisplayUnits,
  type DisplayUnits,
} from "../../units.js";
import { useBriefingContext } from "../BriefingProvider.js";
import { formatDayLabel } from "../lib/format.js";

export type SiteOverviewSortKey =
  | "mode"
  | "flyable"
  | "site"
  | "liftTop"
  | "duration"
  | "thermal"
  | "gust";

export type SiteOverviewMode = "factual" | "ranked";

export interface SiteOverviewBoardProps {
  /** Precomputed `compareSites()` output; takes precedence over `inputs` and context. */
  overview?: SiteOverview | null;
  inputs?: ReadonlyArray<SiteOverviewInput>;
  dateKey?: string | null;
  units?: DisplayUnits;
  selectedSite?: string | null;
  onSelectSite?: (siteId: string, summary: SiteDaySummary) => void;
  /** Header title and accessible table label. Defaults to `"Site overview"`. */
  title?: string;
  /**
   * Classification mode. Defaults to `"factual"` (neutral lift-mode presentation
   * without prescriptive flight-safety verdicts); pass `"ranked"` to order and badge
   * rows by `overview.flyableSiteIds`.
   */
  mode?: SiteOverviewMode;
  className?: string;
}

function clockRange(start: { local: string }, end: { local: string }): string {
  return `${start.local.slice(11)}–${end.local.slice(11)}`;
}

export function SiteOverviewBoard(props: SiteOverviewBoardProps) {
  const ctx = useBriefingContext();
  const units = useMemo(
    () => resolveDisplayUnits(props.units ?? ctx?.units),
    [props.units, ctx?.units],
  );
  const selectedSite =
    props.selectedSite !== undefined ? props.selectedSite : (ctx?.selectedSite ?? null);

  const overview = useMemo<SiteOverview | null>(() => {
    if (props.overview) return props.overview;
    if (props.inputs && props.inputs.length > 0) {
      const dateKey = props.dateKey ?? ctx?.selectedDay ?? props.inputs[0].analysis.coveredDays[0];
      if (!dateKey) return null;
      return compareSites(props.inputs, dateKey);
    }
    if (!ctx) return null;
    const allDocs = Object.values(ctx.forecasts);
    if (allDocs.length === 0) return null;

    // Pick one forecast per site (preferring selectedModel, else first available).
    const bySite = new Map<string, (typeof allDocs)[number]>();
    for (const doc of allDocs) {
      const existing = bySite.get(doc.site.id);
      if (!existing || doc.model === ctx.selectedModel) {
        bySite.set(doc.site.id, doc);
      }
    }
    const entries = [...bySite.values()];
    const targetDay =
      props.dateKey ??
      ctx.selectedDay ??
      (entries[0]?.hours[0]
        ? localDateKey(entries[0].hours[0].validAt, entries[0].site.timeZone ?? ctx.timeZone)
        : null);
    if (!targetDay) return null;

    const inputs: SiteOverviewInput[] = entries.map((profile) => {
      const tz = profile.site.timeZone ?? ctx.timeZone;
      const contextEntry = ctx.siteContext?.sites[profile.site.id] ?? null;
      const launch = contextEntry ? { elevationM: contextEntry.elevation.elevationM } : null;
      return {
        siteName: profile.site.name,
        profile,
        siteContext: contextEntry,
        analysis: analyzeForecast(profile, { timeZone: tz, launch, siteContext: contextEntry }),
      };
    });
    return compareSites(inputs, targetDay);
  }, [props.overview, props.inputs, props.dateKey, ctx]);

  const mode: SiteOverviewMode = props.mode ?? "factual";
  const title = props.title ?? "Site overview";
  const primarySortKey: SiteOverviewSortKey = mode === "ranked" ? "flyable" : "mode";
  const [explicitSortKey, setExplicitSortKey] = useState<SiteOverviewSortKey | null>(null);
  const sortKey: SiteOverviewSortKey = explicitSortKey ?? primarySortKey;
  const [ascending, setAscending] = useState<boolean>(false);

  const toggleSort = (key: SiteOverviewSortKey) => {
    if (sortKey === key) {
      setAscending((prev) => !prev);
    } else {
      setExplicitSortKey(key);
      setAscending(key === "site");
    }
  };

  const sortedSites = useMemo(() => {
    if (!overview) return [];
    const flyableOrder = new Map(overview.flyableSiteIds.map((id, idx) => [id, idx]));
    const modeRank = (site: SiteDaySummary): number => {
      if (site.truncatedOrMissing) return 3;
      if (site.modes.length === 2) return 0;
      if (site.modes.length === 1) return 1;
      return 2;
    };
    const list = [...overview.sites];
    list.sort((a, b) => {
      let cmp = 0;
      switch (sortKey) {
        case "mode": {
          cmp = modeRank(a) - modeRank(b) || a.siteName.localeCompare(b.siteName);
          return ascending ? -cmp : cmp;
        }
        case "flyable": {
          const rankA = flyableOrder.get(a.siteId) ?? Number.MAX_SAFE_INTEGER;
          const rankB = flyableOrder.get(b.siteId) ?? Number.MAX_SAFE_INTEGER;
          cmp = rankA - rankB || a.siteName.localeCompare(b.siteName);
          return ascending ? -cmp : cmp;
        }
        case "site":
          cmp = a.siteName.localeCompare(b.siteName);
          return ascending ? cmp : -cmp;
        case "liftTop": {
          const valA = a.thermalWindow?.peakLiftTopM ?? -1;
          const valB = b.thermalWindow?.peakLiftTopM ?? -1;
          cmp = valB - valA;
          return ascending ? -cmp : cmp;
        }
        case "duration": {
          const durA = (a.thermalWindow?.durationHours ?? 0) + (a.ridgeWindow?.durationHours ?? 0);
          const durB = (b.thermalWindow?.durationHours ?? 0) + (b.ridgeWindow?.durationHours ?? 0);
          cmp = durB - durA;
          return ascending ? -cmp : cmp;
        }
        case "thermal": {
          const wA = a.thermalWindow?.peakThermalVelocityMps ?? -1;
          const wB = b.thermalWindow?.peakThermalVelocityMps ?? -1;
          cmp = wB - wA;
          return ascending ? -cmp : cmp;
        }
        case "gust": {
          const gA = a.wind.maxGustMps ?? -1;
          const gB = b.wind.maxGustMps ?? -1;
          cmp = gB - gA;
          return ascending ? -cmp : cmp;
        }
      }
    });
    return list;
  }, [overview, sortKey, ascending]);

  if (!overview || overview.sites.length === 0) {
    return (
      <div className={`meteo-briefing-empty ${props.className ?? ""}`.trim()} role="note">
        No sites loaded for overview.
      </div>
    );
  }

  const flyableSet = new Set(overview.flyableSiteIds);
  const windowCount = overview.sites.filter(
    (site) => !site.truncatedOrMissing && site.modes.length > 0,
  ).length;
  const subtitle =
    mode === "ranked"
      ? `${formatDayLabel(overview.day)} · ${overview.flyableSiteIds.length} of ${overview.sites.length} clear of flags`
      : `${formatDayLabel(overview.day)} · ${windowCount} of ${overview.sites.length} with thermal/ridge window`;

  const handleSelect = (site: SiteDaySummary) => {
    ctx?.selectSite(site.siteId);
    props.onSelectSite?.(site.siteId, site);
  };

  const sortIndicator = (key: SiteOverviewSortKey) =>
    sortKey === key ? (ascending ? " ↑" : " ↓") : "";

  return (
    <div className={`meteo-briefing-overview meteo-briefing-card ${props.className ?? ""}`.trim()}>
      <div className="meteo-briefing-header">
        <span className="meteo-briefing-microlabel">{title}</span>
        <span className="meteo-briefing-subtitle">{subtitle}</span>
      </div>
      <div className="meteo-briefing-overview-scroll">
        <table className="meteo-briefing-table" aria-label={title}>
          <thead>
            <tr>
              <th>
                <button
                  type="button"
                  className="meteo-briefing-sort-btn"
                  onClick={() => toggleSort("site")}
                >
                  {`Site${sortIndicator("site")}`}
                </button>
              </th>
              <th>
                <button
                  type="button"
                  className="meteo-briefing-sort-btn"
                  onClick={() => toggleSort(primarySortKey)}
                >
                  {`${mode === "ranked" ? "Status" : "Lift"}${sortIndicator(primarySortKey)}`}
                </button>
              </th>
              <th>
                <button
                  type="button"
                  className="meteo-briefing-sort-btn"
                  onClick={() => toggleSort("duration")}
                >
                  {`Window${sortIndicator("duration")}`}
                </button>
              </th>
              <th>
                <button
                  type="button"
                  className="meteo-briefing-sort-btn"
                  onClick={() => toggleSort("liftTop")}
                >
                  {`Lift top${sortIndicator("liftTop")}`}
                </button>
              </th>
              <th>
                <button
                  type="button"
                  className="meteo-briefing-sort-btn"
                  onClick={() => toggleSort("thermal")}
                >
                  {`w*${sortIndicator("thermal")}`}
                </button>
              </th>
              <th>
                <button
                  type="button"
                  className="meteo-briefing-sort-btn"
                  onClick={() => toggleSort("gust")}
                >
                  {`Max gust${sortIndicator("gust")}`}
                </button>
              </th>
              <th>Notes</th>
            </tr>
          </thead>
          <tbody>
            {sortedSites.map((site) => {
              const isFlyable = flyableSet.has(site.siteId);
              const isSelected = selectedSite === site.siteId;
              const notes: string[] = [];
              if (site.launchAlignment?.leeRotorFlag) notes.push("lee rotor");
              if (site.wind.exceededLimits.length > 0) notes.push("wind limit");
              if (site.storms.capVerdict === "capBreaks") notes.push("cap breaks");
              if (site.storms.precipStartsAt) notes.push("rain");
              if (site.smoke && site.smoke.peakSurfaceUgm3 >= 35) {
                notes.push(`smoke ${Math.round(site.smoke.peakSurfaceUgm3)} µg/m³`);
              }
              if (site.wave?.hasTrappedLeeWave) notes.push("lee wave");

              return (
                <tr
                  key={site.siteId}
                  data-clickable="true"
                  data-selected={isSelected ? "true" : undefined}
                  onClick={() => handleSelect(site)}
                >
                  <td>
                    <button
                      type="button"
                      className="meteo-briefing-row-btn"
                      onClick={(event) => {
                        event.stopPropagation();
                        handleSelect(site);
                      }}
                    >
                      {site.siteName}
                    </button>
                  </td>
                  <td>
                    {site.truncatedOrMissing ? (
                      <span className="meteo-briefing-badge">partial</span>
                    ) : mode === "ranked" ? (
                      isFlyable ? (
                        <span className="meteo-briefing-badge" data-tone="good">
                          {site.modes.join(" + ")}
                        </span>
                      ) : site.modes.length > 0 ? (
                        <span className="meteo-briefing-badge" data-tone="warn">
                          {`${site.modes.join(" + ")} · flagged`}
                        </span>
                      ) : (
                        <span className="meteo-briefing-badge">quiet</span>
                      )
                    ) : site.modes.length > 0 ? (
                      <span className="meteo-briefing-badge" data-tone="accent">
                        {site.modes.join(" + ")}
                      </span>
                    ) : (
                      <span className="meteo-briefing-badge">quiet</span>
                    )}
                  </td>
                  <td className="meteo-briefing-mono">
                    {site.thermalWindow
                      ? `${clockRange(site.thermalWindow.start, site.thermalWindow.end)} (${site.thermalWindow.durationHours}h)`
                      : site.ridgeWindow
                        ? `${clockRange(site.ridgeWindow.start, site.ridgeWindow.end)} (${site.ridgeWindow.durationHours}h)`
                        : "—"}
                  </td>
                  <td className="meteo-briefing-mono">
                    {site.thermalWindow
                      ? formatAltitude(site.thermalWindow.peakLiftTopM, units.altitude)
                      : "—"}
                  </td>
                  <td className="meteo-briefing-mono">
                    {site.thermalWindow
                      ? units.speed === "kt"
                        ? `${convertSpeed(site.thermalWindow.peakThermalVelocityMps, "kt").toFixed(1)} kt`
                        : `${site.thermalWindow.peakThermalVelocityMps.toFixed(1)} m/s`
                      : "—"}
                  </td>
                  <td className="meteo-briefing-mono">
                    {site.wind.maxGustMps !== null
                      ? formatSpeed(site.wind.maxGustMps, units.speed)
                      : "—"}
                  </td>
                  <td>
                    {notes.length > 0 ? (
                      <span className="meteo-briefing-badge" data-tone="alert">
                        {notes.join(" · ")}
                      </span>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
