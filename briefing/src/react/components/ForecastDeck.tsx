"use client";
import { useMemo, useState } from "react";
import { analyzeForecast } from "../../analyze/index.js";
import {
  compareAnalyses,
  type HeightSpreadFinding,
  type WindowAgreementFinding,
} from "../../compare.js";
import type { SiteForecast } from "../../contract.js";
import { BRIEFING_STRINGS } from "../../strings.js";
import { formatAltitude } from "../../units.js";
import { useBriefingDataContext } from "../BriefingContext.js";
import { BriefingProvider, type BriefingProviderProps } from "../BriefingProvider.js";
import { formatDayLabel } from "../lib/format.js";
import { CompareBoard } from "./CompareBoard.js";
import { Hodograph } from "./Hodograph.js";
import { Meteogram } from "./Meteogram.js";
import { SiteOverviewBoard } from "./SiteOverviewBoard.js";
import { Sounding } from "./Sounding.js";

export interface ForecastDeckProps extends Omit<BriefingProviderProps, "children"> {
  /** Show companion Sounding + Hodograph panel initially expanded. Default true. */
  defaultShowCompanions?: boolean;
  /** Show multi-model CompareBoard when 2+ models are available. Default true. */
  showCompareBoard?: boolean;
  /** Show multi-site overview board when 2+ sites are available. Default true. */
  showSiteOverview?: boolean;
  /** Include embedded SVG stylesheets. Default true. */
  includeStylesheet?: boolean;
  className?: string;
}

function ForecastDeckInner({
  defaultShowCompanions = true,
  showCompareBoard = true,
  showSiteOverview = true,
  includeStylesheet = true,
  className,
}: Pick<
  ForecastDeckProps,
  | "defaultShowCompanions"
  | "showCompareBoard"
  | "showSiteOverview"
  | "includeStylesheet"
  | "className"
>) {
  const briefing = useBriefingDataContext();
  const [showCompanions, setShowCompanions] = useState(defaultShowCompanions);

  const modelSlugs = useMemo(
    () => (briefing ? Object.keys(briefing.forecastsByModel) : []),
    [briefing?.forecastsByModel],
  );
  const siteSlugs = useMemo(() => {
    const set = new Set<string>();
    for (const s of briefing?.sites?.sites ?? []) set.add(s.slug);
    for (const doc of Object.values(briefing?.forecasts ?? {})) set.add(doc.site.id);
    return [...set];
  }, [briefing?.sites, briefing?.forecasts]);

  const agreementSummary = useMemo(() => {
    if (!briefing) return null;
    const docs: SiteForecast[] = Object.values(briefing.forecastsByModel);
    if (docs.length < 2 || !briefing.selectedDay) return null;
    try {
      const analyses = docs.map((doc) =>
        analyzeForecast(doc, {
          timeZone: briefing.timeZone,
          launch: briefing.launch,
          siteContext: briefing.siteContext,
        }),
      );
      const comparison = compareAnalyses(analyses);
      const windowFinding = comparison.findings.find(
        (f): f is WindowAgreementFinding =>
          f.kind === "windowAgreement" && f.day === briefing.selectedDay,
      );
      const heightFinding = comparison.findings.find(
        (f): f is HeightSpreadFinding =>
          f.kind === "heightSpread" && f.day === briefing.selectedDay,
      );
      if (!windowFinding) return null;
      return { windowFinding, heightFinding };
    } catch {
      return null;
    }
  }, [
    briefing?.forecastsByModel,
    briefing?.selectedDay,
    briefing?.timeZone,
    briefing?.launch,
    briefing?.siteContext,
  ]);

  if (!briefing) return null;

  const siteLabel = (slug: string) => {
    const fromCat = briefing.sites?.sites.find((s) => s.slug === slug)?.name;
    if (fromCat) return fromCat;
    const fromDoc = Object.values(briefing.forecasts).find((d) => d.site.id === slug)?.site.name;
    return fromDoc ?? slug;
  };

  const modelLabel = (slug: string) =>
    briefing.models?.models.find((m) => m.slug === slug)?.label ?? slug;

  const activeSiteName =
    briefing.profile?.site.name ??
    (briefing.selectedSite ? siteLabel(briefing.selectedSite) : "Forecast");

  return (
    <section
      className={`meteo-briefing-deck meteo-root ${className ?? ""}`.trim()}
      aria-label={`${activeSiteName} forecast deck`}
    >
      <div className="meteo-briefing-card">
        <div className="meteo-briefing-header">
          <div>
            <h2 className="meteo-briefing-title">{activeSiteName}</h2>
            {briefing.profile && (
              <p className="meteo-briefing-subtitle">
                {`${modelLabel(briefing.profile.model)} · run ${briefing.profile.run.referenceTime.slice(0, 16).replace("T", " ")}Z`}
              </p>
            )}
          </div>
          {siteSlugs.length > 1 && (
            <label className="meteo-briefing-group">
              <span className="meteo-briefing-microlabel">Site</span>
              <select
                className="meteo-briefing-select"
                aria-label="Select site"
                value={briefing.selectedSite ?? ""}
                onChange={(event) => briefing.selectSite(event.target.value)}
              >
                {siteSlugs.map((slug) => (
                  <option key={slug} value={slug}>
                    {siteLabel(slug)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {modelSlugs.length <= 1 && briefing.availableDays.length <= 1 && (
            <button
              type="button"
              className="meteo-briefing-pill"
              aria-expanded={showCompanions}
              onClick={() => setShowCompanions((prev) => !prev)}
            >
              {showCompanions ? "Hide sounding & hodograph" : "Show sounding & hodograph"}
            </button>
          )}
        </div>

        {(modelSlugs.length > 1 || briefing.availableDays.length > 1) && (
          <div className="meteo-briefing-toolbar">
            {modelSlugs.length > 1 && (
              <div className="meteo-briefing-group" role="group" aria-label="Forecast models">
                {modelSlugs.map((slug) => (
                  <button
                    key={slug}
                    type="button"
                    className="meteo-briefing-pill"
                    aria-pressed={briefing.selectedModel === slug}
                    onClick={() => briefing.selectModel(slug)}
                  >
                    {modelLabel(slug)}
                  </button>
                ))}
              </div>
            )}

            {briefing.availableDays.length > 1 && (
              <div className="meteo-briefing-group" role="group" aria-label="Forecast days">
                {briefing.availableDays.map((day) => (
                  <button
                    key={day}
                    type="button"
                    className="meteo-briefing-pill"
                    aria-pressed={briefing.selectedDay === day}
                    onClick={() => briefing.selectDay(day)}
                  >
                    {formatDayLabel(day)}
                  </button>
                ))}
              </div>
            )}

            <button
              type="button"
              className="meteo-briefing-pill"
              aria-expanded={showCompanions}
              onClick={() => setShowCompanions((prev) => !prev)}
            >
              {showCompanions ? "Hide sounding & hodograph" : "Show sounding & hodograph"}
            </button>
          </div>
        )}

        {agreementSummary && (
          <div className="meteo-briefing-agreement" role="status">
            <span
              className="meteo-briefing-badge"
              data-tone={
                agreementSummary.windowFinding.unanimous === true
                  ? agreementSummary.windowFinding.windows.length > 0
                    ? "good"
                    : "accent"
                  : "warn"
              }
            >
              {agreementSummary.windowFinding.unanimous === true
                ? agreementSummary.windowFinding.windows.length > 0
                  ? BRIEFING_STRINGS.agreementWindow
                  : BRIEFING_STRINGS.agreementQuiet
                : BRIEFING_STRINGS.agreementSplit}
            </span>
            <span>
              {`${agreementSummary.windowFinding.windows.length} window · ${agreementSummary.windowFinding.quiet.length} quiet`}
              {agreementSummary.heightFinding
                ? ` · lift top spread ${formatAltitude(agreementSummary.heightFinding.spreadM, briefing.units.altitude)}`
                : ""}
            </span>
          </div>
        )}
      </div>

      <Meteogram includeStylesheet={includeStylesheet} />

      {showCompanions && (
        <div className="meteo-briefing-companions">
          <Sounding includeStylesheet={includeStylesheet} />
          <Hodograph includeStylesheet={includeStylesheet} />
        </div>
      )}

      {showCompareBoard && modelSlugs.length >= 2 && (
        <CompareBoard includeStylesheet={includeStylesheet} />
      )}

      {showSiteOverview && siteSlugs.length >= 2 && <SiteOverviewBoard />}
    </section>
  );
}

/**
 * Turnkey all-in-one club forecast component combining site/model/day selection,
 * cross-model agreement summary, interactive Meteogram, linked Sounding +
 * Hodograph companion panel, multi-model CompareBoard, and multi-site overview.
 */
export function ForecastDeck(props: ForecastDeckProps) {
  const existingCtx = useBriefingDataContext();
  const {
    defaultShowCompanions,
    showCompareBoard,
    showSiteOverview,
    includeStylesheet,
    className,
    ...providerProps
  } = props;
  const hasOwnData =
    props.baseUrl !== undefined ||
    props.store !== undefined ||
    props.profile !== undefined ||
    props.forecasts !== undefined;

  if (existingCtx && !hasOwnData) {
    return (
      <ForecastDeckInner
        defaultShowCompanions={defaultShowCompanions}
        showCompareBoard={showCompareBoard}
        showSiteOverview={showSiteOverview}
        includeStylesheet={includeStylesheet}
        className={className}
      />
    );
  }

  return (
    <BriefingProvider {...providerProps}>
      <ForecastDeckInner
        defaultShowCompanions={defaultShowCompanions}
        showCompareBoard={showCompareBoard}
        showSiteOverview={showSiteOverview}
        includeStylesheet={includeStylesheet}
        className={className}
      />
    </BriefingProvider>
  );
}
