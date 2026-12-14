"use client";
import { useId, useRef } from "react";
import { DAILY_PATTERN_DEFAULT_SLOT_MINUTES } from "../../geometry.js";
import { resolveDisplay } from "../../display.js";
import {
  DAILY_PATTERN_CLASS,
  dailyPatternGate,
  dailyPatternScene,
  dailyPatternSource,
} from "../../scene/index.js";
import { renderChildren } from "./SceneTree.js";
import type { FavorableDirection } from "../../instruments.js";
import type { HistoryPoint, Station } from "../../contract.js";
import type { SpeedUnit } from "../../derive.js";
import type { StationStringOverrides, StationStrings } from "../../strings.js";
import type { SpeedThresholds } from "../../derive.js";
import { useMeasuredChartWidth } from "../hooks/useMeasuredChartWidth.js";
import { resolveStation, useStationFeedContext } from "./StationFeedProvider.js";

export function DailyPattern({
  station: stationProp,
  stationId,
  points,
  slotMinutes = DAILY_PATTERN_DEFAULT_SLOT_MINUTES,
  utcOffsetMinutes = 0,
  thresholds: thresholdsProp,
  favorableDirections: favorableDirectionsProp,
  unit: unitProp,
  plotHeight,
  strings: stringsProp,
}: {
  station?: Station;
  stationId?: string;
  points?: HistoryPoint[];
  slotMinutes?: number;
  utcOffsetMinutes?: number;
  thresholds?: SpeedThresholds | null;
  favorableDirections?: FavorableDirection[] | null;
  unit?: SpeedUnit;
  plotHeight?: number;
  strings?: StationStringOverrides;
}) {
  const context = useStationFeedContext();
  const station =
    stationProp ?? (points == null ? (resolveStation(context, stationId) ?? undefined) : undefined);
  const { favorableDirections, thresholds, unit, words } = resolveDisplay(context, {
    strings: stringsProp,
    thresholds: thresholdsProp,
    favorableDirections: favorableDirectionsProp,
    unit: unitProp,
  });
  const wrapRef = useRef<HTMLDivElement>(null);
  const { source, periodMinutes } = dailyPatternSource(points, station);
  const gate = dailyPatternGate(source, words);
  const width = useMeasuredChartWidth(wrapRef, { enabled: gate.kind === "draw" });

  if (gate.kind === "note") {
    return (
      <div className={gate.className} role="note">
        {gate.text}
      </div>
    );
  }

  return (
    <div className={DAILY_PATTERN_CLASS} ref={wrapRef}>
      {width != null && (
        <MeasuredDailyPattern
          favorableDirections={favorableDirections}
          periodMinutes={periodMinutes}
          plotHeight={plotHeight}
          points={source}
          slotMinutes={slotMinutes}
          stationName={station?.name}
          thresholds={thresholds}
          unit={unit}
          utcOffsetMinutes={utcOffsetMinutes}
          width={width}
          words={words}
        />
      )}
    </div>
  );
}

function MeasuredDailyPattern({
  favorableDirections,
  periodMinutes,
  plotHeight,
  points,
  slotMinutes,
  stationName,
  thresholds,
  unit,
  utcOffsetMinutes,
  width,
  words,
}: {
  favorableDirections: FavorableDirection[] | undefined;
  periodMinutes: number | null;
  plotHeight: number | undefined;
  points: HistoryPoint[];
  slotMinutes: number;
  stationName: string | undefined;
  thresholds: SpeedThresholds | undefined;
  unit: SpeedUnit;
  utcOffsetMinutes: number;
  width: number;
  words: StationStrings;
}) {
  const hatchId = `meteo-daily-pattern-hatch-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;

  const scene = dailyPatternScene({
    favorableDirections,
    hatchId,
    periodMinutes,
    plotHeight,
    points,
    slotMinutes,
    stationName,
    thresholds,
    unit,
    utcOffsetMinutes,
    width,
    words,
  });

  return renderChildren(scene);
}
