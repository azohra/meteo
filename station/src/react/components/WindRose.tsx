"use client";
import { resolveDisplay } from "../../display.js";
import { windRoseScene, windRoseSource } from "../../scene/index.js";
import type { FavorableDirection } from "../../instruments.js";
import type { HistoryPoint, Station } from "../../contract.js";
import type { StationStringOverrides } from "../../strings.js";
import type { SpeedThresholds } from "../../derive.js";
import { renderScene } from "./SceneTree.js";
import { resolveStation, useStationFeedContext } from "./StationFeedProvider.js";

export function WindRose({
  station: stationProp,
  stationId,
  points,
  sectorCount = 16,
  thresholds: thresholdsProp,
  favorableDirections: favorableDirectionsProp,
  strings: stringsProp,
}: {
  station?: Station;
  stationId?: string;
  points?: HistoryPoint[];
  sectorCount?: number;
  thresholds?: SpeedThresholds | null;
  favorableDirections?: FavorableDirection[] | null;
  strings?: StationStringOverrides;
}) {
  const context = useStationFeedContext();
  const station =
    stationProp ?? (points == null ? (resolveStation(context, stationId) ?? undefined) : undefined);
  const { favorableDirections, thresholds, words } = resolveDisplay(context, {
    strings: stringsProp,
    thresholds: thresholdsProp,
    favorableDirections: favorableDirectionsProp,
  });
  return renderScene(
    windRoseScene({
      favorableDirections,
      sectorCount,
      source: windRoseSource(points, station),
      stationName: station?.name,
      thresholds,
      words,
    }),
  );
}
