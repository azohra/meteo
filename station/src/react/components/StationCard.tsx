"use client";
import { createContext, useContext, useMemo } from "react";
import type { ReactNode } from "react";
import { resolveDisplay } from "../../display.js";
import { stationFreshnessThresholds } from "../../derive.js";
import {
  STATION_CARD_CLASS,
  cardHeaderNode,
  cardPartFavorableDirections,
  cardPartThresholds,
  cardPartWiringError,
  summaryNode,
} from "../../scene/index.js";
import type { FavorableDirection } from "../../instruments.js";
import type { SpeedUnit } from "../../derive.js";
import type { Station } from "../../contract.js";
import { useFreshness } from "../hooks/useFreshness.js";
import { mergeStringOverrides } from "../../strings.js";
import type { FormatTime, StationStringOverrides } from "../../strings.js";
import type { SpeedThresholds } from "../../derive.js";
import { CurrentConditions } from "./CurrentConditions.js";
import { renderOptional, renderScene } from "./SceneTree.js";
import { requireResolved, resolveStation, useStationFeedContext } from "./StationFeedProvider.js";
import { WindHistoryChart } from "./WindHistoryChart.js";

type StationCardContextValue = {
  station: Station;
  servedAt: string | null;
  receivedAtMs: number | null;
  thresholds: SpeedThresholds | undefined;
  favorableDirections: FavorableDirection[] | undefined;
  unit: SpeedUnit;
  strings: StationStringOverrides | undefined;
  formatTime: FormatTime;
};

const StationCardContext = createContext<StationCardContextValue | null>(null);

function useStationCardContext(subcomponent: string): StationCardContextValue {
  const context = useContext(StationCardContext);
  if (context == null) {
    throw new Error(cardPartWiringError(`<StationCard.${subcomponent}>`, "<StationCard>"));
  }
  return context;
}

function StationCardRoot({
  station: stationProp,
  stationId,
  servedAt: servedAtProp,
  receivedAtMs: receivedAtMsProp,
  thresholds: thresholdsProp,
  favorableDirections: favorableDirectionsProp,
  unit: unitProp,
  strings: stringsProp,
  formatTime: formatTimeProp,
  children,
}: {
  station?: Station;
  stationId?: string;
  servedAt?: string;
  receivedAtMs?: number | null;
  thresholds?: SpeedThresholds | null;
  favorableDirections?: FavorableDirection[] | null;
  unit?: SpeedUnit;
  strings?: StationStringOverrides;
  formatTime?: FormatTime;
  children?: ReactNode;
}) {
  const ambient = useStationFeedContext();
  const station = requireResolved(
    "StationCard",
    "station",
    stationProp ?? resolveStation(ambient, stationId),
  );
  const servedAt = servedAtProp ?? ambient?.feed?.servedAt ?? null;
  const receivedAtMs =
    receivedAtMsProp !== undefined ? receivedAtMsProp : (ambient?.receivedAtMs ?? null);
  const { favorableDirections, formatTime, strings, thresholds, unit } = resolveDisplay(ambient, {
    favorableDirections: favorableDirectionsProp,
    formatTime: formatTimeProp,
    strings: stringsProp,
    thresholds: thresholdsProp,
    unit: unitProp,
  });
  const contextValue = useMemo<StationCardContextValue>(
    () => ({
      station,
      servedAt,
      receivedAtMs,
      thresholds,
      favorableDirections,
      unit,
      strings,
      formatTime,
    }),
    [station, servedAt, receivedAtMs, thresholds, favorableDirections, unit, strings, formatTime],
  );
  return (
    <StationCardContext.Provider value={contextValue}>
      <article className={STATION_CARD_CLASS} data-status={station.status}>
        {children === undefined ? (
          <>
            <StationCardHeader />
            <StationCardInstrument />
            <StationCardChart />
            <StationCardSummary />
          </>
        ) : (
          children
        )}
      </article>
    </StationCardContext.Provider>
  );
}

export function StationCardHeader({
  strings,
}: {
  strings?: StationStringOverrides;
} = {}) {
  const context = useStationCardContext("Header");
  const { station, servedAt, receivedAtMs } = context;
  const { words } = resolveDisplay(context, { strings });
  const status = useFreshness(
    station.reading?.observedAt ?? null,
    servedAt,
    receivedAtMs,
    stationFreshnessThresholds(station),
  );
  return renderScene(cardHeaderNode(station, status, words));
}

export function StationCardInstrument({
  thresholds,
  favorableDirections,
  unit,
  strings,
  formatTime,
}: {
  thresholds?: SpeedThresholds | null;
  favorableDirections?: FavorableDirection[] | null;
  unit?: SpeedUnit;
  strings?: StationStringOverrides;
  formatTime?: FormatTime;
} = {}) {
  const context = useStationCardContext("Instrument");
  return (
    <CurrentConditions
      favorableDirections={cardPartFavorableDirections(
        favorableDirections,
        context.favorableDirections,
      )}
      formatTime={formatTime ?? context.formatTime}
      receivedAtMs={null}
      servedAt={null}
      station={context.station}
      strings={mergeStringOverrides(context.strings, strings)}
      thresholds={cardPartThresholds(thresholds, context.thresholds)}
      unit={unit ?? context.unit}
    />
  );
}

export function StationCardChart({
  thresholds,
  favorableDirections,
  unit,
  plotHeight,
  windowHours,
  compareOffsetDays,
  nightShading,
  strings,
  formatTime,
}: {
  thresholds?: SpeedThresholds | null;
  favorableDirections?: FavorableDirection[] | null;
  unit?: SpeedUnit;
  plotHeight?: number;
  windowHours?: number;
  compareOffsetDays?: 1 | 2 | 3;
  nightShading?: boolean;
  strings?: StationStringOverrides;
  formatTime?: FormatTime;
} = {}) {
  const context = useStationCardContext("Chart");
  return (
    <WindHistoryChart
      compareOffsetDays={compareOffsetDays}
      favorableDirections={cardPartFavorableDirections(
        favorableDirections,
        context.favorableDirections,
      )}
      formatTime={formatTime ?? context.formatTime}
      nightShading={nightShading}
      plotHeight={plotHeight}
      station={context.station}
      strings={mergeStringOverrides(context.strings, strings)}
      thresholds={cardPartThresholds(thresholds, context.thresholds)}
      unit={unit ?? context.unit}
      windowHours={windowHours}
    />
  );
}

export function StationCardSummary({
  unit,
  strings,
  formatTime,
}: {
  unit?: SpeedUnit;
  strings?: StationStringOverrides;
  formatTime?: FormatTime;
} = {}) {
  const context = useStationCardContext("Summary");
  const {
    formatTime: resolvedFormatTime,
    unit: resolvedUnit,
    words,
  } = resolveDisplay(context, {
    formatTime,
    strings,
    unit,
  });
  const { station } = context;

  return renderOptional(summaryNode(station, resolvedUnit, words, resolvedFormatTime));
}

export const StationCard = Object.assign(StationCardRoot, {
  Header: StationCardHeader,
  Instrument: StationCardInstrument,
  Chart: StationCardChart,
  Summary: StationCardSummary,
});
