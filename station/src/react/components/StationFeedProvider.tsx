"use client";
import { createContext, useContext, useMemo } from "react";
import type { ReactNode } from "react";
import {
  requireResolved as requireResolvedWith,
  resolveStation as resolveFeedStation,
} from "../../display.js";
import type { SpeedUnit } from "../../derive.js";
import type { Station, StationFeed } from "../../contract.js";
import { localeFormatTime } from "../../strings.js";
import type { FormatTime, StationStringOverrides } from "../../strings.js";
import type { FavorableDirection } from "../../instruments.js";
import type { SpeedThresholds } from "../../derive.js";

export type StationFeedContextValue = {
  feed: StationFeed | null;
  receivedAtMs: number | null;
  strings: StationStringOverrides | undefined;
  unit: SpeedUnit | undefined;
  formatTime: FormatTime | undefined;
  thresholds: SpeedThresholds | undefined;
  favorableDirections: FavorableDirection[] | undefined;
};

const StationFeedContext = createContext<StationFeedContextValue | null>(null);

export function StationFeedProvider({
  feed,
  receivedAtMs,
  strings,
  unit,
  formatTime,
  thresholds,
  favorableDirections,
  locale,
  children,
}: {
  feed: StationFeed | null;
  receivedAtMs: number | null;
  strings?: StationStringOverrides;
  unit?: SpeedUnit;
  formatTime?: FormatTime;
  thresholds?: SpeedThresholds;
  favorableDirections?: FavorableDirection[];
  locale?: string;
  children?: ReactNode;
}) {
  const resolvedFormatTime = useMemo(
    () => formatTime ?? (locale == null ? undefined : localeFormatTime(locale)),
    [formatTime, locale],
  );
  const value = useMemo<StationFeedContextValue>(
    () => ({
      feed,
      receivedAtMs,
      strings,
      unit,
      formatTime: resolvedFormatTime,
      thresholds,
      favorableDirections,
    }),
    [feed, receivedAtMs, strings, unit, resolvedFormatTime, thresholds, favorableDirections],
  );
  return <StationFeedContext.Provider value={value}>{children}</StationFeedContext.Provider>;
}

export function useStationFeedContext(): StationFeedContextValue | null {
  return useContext(StationFeedContext);
}

export function resolveStation(
  context: StationFeedContextValue | null,
  stationId: string | undefined,
): Station | null {
  return resolveFeedStation(context?.feed ?? null, stationId);
}

export function requireResolved<T>(
  component: string,
  what: string,
  value: T | null | undefined,
): T {
  return requireResolvedWith(
    component,
    what,
    value,
    "render inside <StationFeedProvider> with a feed",
  );
}
