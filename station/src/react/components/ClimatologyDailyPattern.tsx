"use client";
import { useId, useRef } from "react";
import { resolveDisplay } from "../../display.js";
import {
  CLIMATOLOGY_PATTERN_CLASS,
  hasClimatology,
  climatologyPatternScene,
} from "../../scene/index.js";
import { renderChildren } from "./SceneTree.js";
import type { FavorableDirection } from "../../instruments.js";
import type { SpeedThresholds, SpeedUnit } from "../../derive.js";
import type { StationClimatology } from "../../contract-climatology.js";
import type { StationStringOverrides } from "../../strings.js";
import { useMeasuredChartWidth } from "../hooks/useMeasuredChartWidth.js";
import { useStationFeedContext } from "./StationFeedProvider.js";

/** The cube's typical day through the daily-pattern drawing, month-filtered
 * client-side. The host owns the document and the filters. */
export function ClimatologyDailyPattern({
  document,
  months,
  favorableDirections: favorableDirectionsProp,
  thresholds: thresholdsProp,
  unit: unitProp,
  plotHeight,
  stationName,
  strings: stringsProp,
}: {
  document: StationClimatology | null | undefined;
  months?: ReadonlyArray<number>;
  favorableDirections?: FavorableDirection[] | null;
  thresholds?: SpeedThresholds | null;
  unit?: SpeedUnit;
  plotHeight?: number;
  stationName?: string;
  strings?: StationStringOverrides;
}) {
  const context = useStationFeedContext();
  const { favorableDirections, thresholds, unit, words } = resolveDisplay(context, {
    strings: stringsProp,
    thresholds: thresholdsProp,
    favorableDirections: favorableDirectionsProp,
    unit: unitProp,
  });
  const wrapRef = useRef<HTMLDivElement>(null);
  const hatchId = `meteo-climatology-hatch-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const drawable = hasClimatology(document);
  const width = useMeasuredChartWidth(wrapRef, { enabled: drawable });

  if (!drawable) {
    return renderChildren(
      climatologyPatternScene({
        document,
        hatchId,
        plotHeight,
        stationName,
        thresholds,
        unit,
        width: 0,
        words,
      }),
    );
  }

  return (
    <div className={CLIMATOLOGY_PATTERN_CLASS} ref={wrapRef}>
      {width != null &&
        renderChildren(
          climatologyPatternScene({
            document,
            favorableDirections,
            filters: { months },
            hatchId,
            plotHeight,
            stationName,
            thresholds,
            unit,
            width,
            words,
          }),
        )}
    </div>
  );
}
