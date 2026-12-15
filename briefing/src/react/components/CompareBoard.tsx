"use client";
import { useId, useMemo, useRef } from "react";
import { analyzeForecast, type ForecastAnalysis } from "../../analyze/index.js";
import { compareAnalyses, type ForecastComparison } from "../../compare.js";
import type { SiteForecast } from "../../contract.js";
import { localDateKey } from "../../derive/day-window.js";
import {
  COMPARE_BOARD_LAYOUT,
  buildCompareBoardScene,
  type CompareBoardRow,
  type CompareBoardScene,
} from "../../compare-board/index.js";
import { BRIEFING_STRINGS, briefingEmptyMessage, briefingEmptyRole } from "../../strings.js";
import type { DisplayUnits } from "../../units.js";
import { useBriefingDataContext } from "../BriefingContext.js";
import { formatDayLabel } from "../lib/format.js";
import { CompareBoardSvg } from "../lib/svg-views.js";
import { useMeasuredWidth } from "../lib/use-measured-width.js";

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
  /** Optional target SVG width in px; defaults to the measured container width (clamped at `COMPARE_BOARD_MIN_WIDTH`). */
  widthPx?: number;
  includeStylesheet?: boolean;
  className?: string;
}

export function CompareBoard(props: CompareBoardProps) {
  const dataCtx = useBriefingDataContext();
  const timeZone = props.timeZone ?? dataCtx?.timeZone ?? "UTC";
  const launch = props.launch !== undefined ? props.launch : (dataCtx?.launch ?? null);
  const siteContext = dataCtx?.siteContext ?? null;

  const unitSpeed = props.units?.speed ?? dataCtx?.units.speed;
  const unitAltitude = props.units?.altitude ?? dataCtx?.units.altitude;
  const unitTemperature = props.units?.temperature ?? dataCtx?.units.temperature;
  const unitPressure = props.units?.pressure ?? dataCtx?.units.pressure;
  const hasUnits = props.units !== undefined || dataCtx !== null;

  const units = useMemo<DisplayUnits | undefined>(
    () =>
      hasUnits
        ? {
            speed: unitSpeed,
            altitude: unitAltitude,
            temperature: unitTemperature,
            pressure: unitPressure,
          }
        : undefined,
    [hasUnits, unitSpeed, unitAltitude, unitTemperature, unitPressure],
  );

  const selectedModel =
    props.selectedModel !== undefined ? props.selectedModel : (dataCtx?.selectedModel ?? null);

  const forecastsByModel = dataCtx?.forecastsByModel;
  const sourceForecasts = useMemo(() => {
    if (props.forecasts) return props.forecasts;
    if (forecastsByModel) return Object.values(forecastsByModel);
    return [];
  }, [props.forecasts, forecastsByModel]);

  const resolvedDateKey = useMemo(() => {
    if (props.scene) return props.scene.dateKey;
    if (props.dateKey) return props.dateKey;
    if (dataCtx?.selectedDay) return dataCtx.selectedDay;
    const first = props.analyses?.[0];
    if (first && first.coveredDays.length > 0) return first.coveredDays[0];
    const firstProfile = sourceForecasts[0];
    if (firstProfile && firstProfile.hours.length > 0) {
      return localDateKey(firstProfile.hours[0].validAt, timeZone);
    }
    return null;
  }, [props.scene, props.dateKey, dataCtx?.selectedDay, props.analyses, sourceForecasts, timeZone]);

  const boardScene = useMemo<CompareBoardScene | null>(() => {
    if (props.scene) return props.scene;
    if (!resolvedDateKey) return null;
    const analyses =
      props.analyses ??
      sourceForecasts.map((profile) =>
        analyzeForecast(profile, {
          timeZone,
          launch,
          siteContext,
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
    siteContext,
    units,
  ]);

  const resolvedModelLabels = useMemo<Readonly<Record<string, string>> | undefined>(() => {
    const catalogueModels = dataCtx?.models?.models;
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
  }, [dataCtx?.models, props.modelLabels]);

  const scrollRef = useRef<HTMLDivElement>(null);
  const widthPx = useMeasuredWidth(scrollRef, {
    fallbackWidth: COMPARE_BOARD_LAYOUT.width,
    fixedWidth: props.widthPx,
    enabled: boardScene !== null,
  });

  const reactId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const idPrefix = `meteo-board-${reactId}`;

  const canSelectRow = (row: CompareBoardRow): boolean => {
    if (props.selectableModels === undefined) return true;
    if (typeof props.selectableModels === "function") return props.selectableModels(row.model, row);
    return props.selectableModels.has(row.model);
  };

  const handleSelectModel = (model: string, row: CompareBoardRow) => {
    if (!canSelectRow(row)) return;
    dataCtx?.selectModel(model);
    props.onSelectModel?.(model, row);
  };

  if (!boardScene) {
    return (
      <div
        className={`meteo-briefing-empty ${props.className ?? ""}`.trim()}
        role={briefingEmptyRole(dataCtx)}
      >
        {briefingEmptyMessage(dataCtx, BRIEFING_STRINGS.emptyCompare)}
      </div>
    );
  }

  const hasSelectableRow = boardScene.rows.some((row) => canSelectRow(row));

  return (
    <div
      className={`meteo-briefing-compare-board meteo-briefing-card ${props.className ?? ""}`.trim()}
    >
      <div className="meteo-briefing-header">
        <span className="meteo-briefing-microlabel">{BRIEFING_STRINGS.compareTitle}</span>
        <span className="meteo-briefing-subtitle">
          {`${formatDayLabel(boardScene.dateKey)} · ${boardScene.rows.length} ${boardScene.rows.length === 1 ? "model" : "models"}${hasSelectableRow ? ` · ${BRIEFING_STRINGS.compareHint}` : ""}`}
        </span>
      </div>
      <div ref={scrollRef} className="meteo-briefing-compare-scroll">
        <CompareBoardSvg
          scene={boardScene}
          units={units}
          selectedModel={selectedModel}
          modelLabels={resolvedModelLabels}
          selectableModels={props.selectableModels}
          widthPx={widthPx}
          idPrefix={idPrefix}
          includeStylesheet={props.includeStylesheet}
          onSelectModel={handleSelectModel}
        />
      </div>
    </div>
  );
}
