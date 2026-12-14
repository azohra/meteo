"use client";
import { useId, useMemo } from "react";
import { analyzeForecast, type ForecastAnalysis } from "../../analyze/index.js";
import { compareAnalyses, type ForecastComparison } from "../../compare.js";
import type { SiteForecast } from "../../contract.js";
import { localDateKey } from "../../derive/day-window.js";
import {
  buildCompareBoardScene,
  type CompareBoardRow,
  type CompareBoardScene,
} from "../../compare-board/index.js";
import type { DisplayUnits } from "../../units.js";
import { useBriefingContext } from "../BriefingProvider.js";
import { formatDayLabel } from "../lib/format.js";
import { CompareBoardSvg } from "../lib/svg-views.js";

export interface CompareBoardProps {
  /** Prebuilt compare-board scene; takes precedence over `analyses` / `forecasts`. */
  scene?: CompareBoardScene | null;
  analyses?: ReadonlyArray<ForecastAnalysis>;
  comparison?: ForecastComparison | null;
  forecasts?: ReadonlyArray<SiteForecast>;
  dateKey?: string | null;
  timeZone?: string;
  launch?: { elevationM: number } | null;
  units?: DisplayUnits;
  selectedModel?: string | null;
  /** Display-label overrides keyed by model slug (e.g. `{ "hrdps-continental": "HRDPS 2.5k" }`). */
  modelLabels?: Readonly<Record<string, string>>;
  /** Restricts which model rows are interactive/clickable (e.g. deterministic-only consumers skipping ensemble rows). */
  selectableModels?: ReadonlySet<string> | ((model: string, row: CompareBoardRow) => boolean);
  onSelectModel?: (modelSlug: string, row: CompareBoardRow) => void;
  includeStylesheet?: boolean;
  className?: string;
}

export function CompareBoard(props: CompareBoardProps) {
  const ctx = useBriefingContext();
  const timeZone = props.timeZone ?? ctx?.timeZone ?? "UTC";
  const launch = props.launch !== undefined ? props.launch : (ctx?.launch ?? null);
  const units = props.units ?? ctx?.units;
  const selectedModel =
    props.selectedModel !== undefined ? props.selectedModel : (ctx?.selectedModel ?? null);

  const sourceForecasts = useMemo(() => {
    if (props.forecasts) return props.forecasts;
    if (ctx) return Object.values(ctx.forecastsByModel);
    return [];
  }, [props.forecasts, ctx]);

  const resolvedDateKey = useMemo(() => {
    if (props.scene) return props.scene.dateKey;
    if (props.dateKey) return props.dateKey;
    if (ctx?.selectedDay) return ctx.selectedDay;
    const first = props.analyses?.[0];
    if (first && first.coveredDays.length > 0) return first.coveredDays[0];
    const firstProfile = sourceForecasts[0];
    if (firstProfile && firstProfile.hours.length > 0) {
      return localDateKey(firstProfile.hours[0].validAt, timeZone);
    }
    return null;
  }, [props.scene, props.dateKey, ctx?.selectedDay, props.analyses, sourceForecasts, timeZone]);

  const boardScene = useMemo<CompareBoardScene | null>(() => {
    if (props.scene) return props.scene;
    if (!resolvedDateKey) return null;
    const analyses =
      props.analyses ??
      sourceForecasts.map((profile) =>
        analyzeForecast(profile, {
          timeZone,
          launch,
        }),
      );
    if (analyses.length === 0) return null;
    try {
      const comparison = props.comparison ?? compareAnalyses(analyses);
      return buildCompareBoardScene(analyses, comparison, {
        dateKey: resolvedDateKey,
        timeZone,
        units,
      });
    } catch {
      return null;
    }
  }, [
    props.scene,
    props.analyses,
    props.comparison,
    sourceForecasts,
    resolvedDateKey,
    timeZone,
    launch,
    units,
  ]);

  const resolvedModelLabels = useMemo<Readonly<Record<string, string>> | undefined>(() => {
    const catalogueModels = ctx?.models?.models;
    if (!catalogueModels && !props.modelLabels) return undefined;
    const merged: Record<string, string> = {};
    if (catalogueModels) {
      for (const entry of catalogueModels) {
        merged[entry.slug] = entry.label;
      }
    }
    if (props.modelLabels) {
      Object.assign(merged, props.modelLabels);
    }
    return merged;
  }, [ctx?.models, props.modelLabels]);

  const reactId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const idPrefix = `meteo-board-${reactId}`;

  const canSelectRow = (row: CompareBoardRow): boolean => {
    if (props.selectableModels === undefined) return true;
    if (typeof props.selectableModels === "function") return props.selectableModels(row.model, row);
    return props.selectableModels.has(row.model);
  };

  const handleSelectModel = (model: string, row: CompareBoardRow) => {
    if (!canSelectRow(row)) return;
    ctx?.selectModel(model);
    props.onSelectModel?.(model, row);
  };

  if (!boardScene) {
    return (
      <div className={`meteo-briefing-empty ${props.className ?? ""}`.trim()} role="note">
        No multi-model forecasts available to compare.
      </div>
    );
  }

  const hasSelectableRow = boardScene.rows.some((row) => canSelectRow(row));

  return (
    <div
      className={`meteo-briefing-compare-board meteo-briefing-card ${props.className ?? ""}`.trim()}
    >
      <div className="meteo-briefing-header">
        <span className="meteo-briefing-microlabel">Model comparison</span>
        <span className="meteo-briefing-subtitle">
          {`${formatDayLabel(boardScene.dateKey)} · ${boardScene.rows.length} ${boardScene.rows.length === 1 ? "model" : "models"}${hasSelectableRow ? " — click a row to switch" : ""}`}
        </span>
      </div>
      <div className="meteo-briefing-compare-scroll">
        <CompareBoardSvg
          scene={boardScene}
          units={units}
          selectedModel={selectedModel}
          modelLabels={resolvedModelLabels}
          selectableModels={props.selectableModels}
          idPrefix={idPrefix}
          includeStylesheet={props.includeStylesheet}
          onSelectModel={handleSelectModel}
        />
      </div>
    </div>
  );
}
