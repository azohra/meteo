"use client";
import { resolveDisplay } from "../../display.js";
import { airExtremesScene } from "../../scene/index.js";
import type { Station } from "../../contract.js";
import type { StationStringOverrides } from "../../strings.js";
import { renderOptional } from "./SceneTree.js";
import { resolveStation, useStationFeedContext } from "./StationFeedProvider.js";

/** Derived atmo tiles from served history: the last completed night's low
 * (real astronomy — no coordinates, no tile) and the trailing pressure
 * delta. Nothing derivable, nothing rendered. */
export function AirExtremes({
  station: stationProp,
  stationId,
  nowMs,
  strings: stringsProp,
}: {
  station?: Station;
  stationId?: string;
  /** Optional clock anchor; defaults deterministically to feed.servedAt or reading.observedAt. */
  nowMs?: number;
  strings?: StationStringOverrides;
}) {
  const context = useStationFeedContext();
  const station = stationProp ?? resolveStation(context, stationId) ?? undefined;
  const { words } = resolveDisplay(context, { strings: stringsProp });
  return renderOptional(
    airExtremesScene({ nowMs, servedAt: context?.feed?.servedAt, station, words }),
  );
}
