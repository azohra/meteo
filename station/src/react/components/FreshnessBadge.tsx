"use client";
import { resolveDisplay } from "../../display.js";
import { freshnessBadgeNode } from "../../scene/index.js";
import type { FreshnessStatus } from "../../derive.js";
import type { StationStringOverrides } from "../../strings.js";
import { renderScene } from "./SceneTree.js";
import { useStationFeedContext } from "./StationFeedProvider.js";

export function FreshnessBadge({
  status,
  strings,
}: {
  status: FreshnessStatus;
  strings?: StationStringOverrides;
}) {
  const context = useStationFeedContext();
  const { words } = resolveDisplay(context, { strings });
  return renderScene(freshnessBadgeNode(status, words));
}
