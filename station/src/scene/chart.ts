import { nearestIndex } from "../geometry.js";
import type { ChartFrame, ChartScales } from "../geometry.js";

export { measuredChartWidth, tickAnchor } from "../geometry.js";
export type { TickAnchor } from "../geometry.js";

export type ReadoutPart = { kind: "text"; text: string } | { kind: "arrow"; deg: number };

/* Typed on the instant alone, like nearestIndex: history points and live
 * samples pin, preview, and inspect through the same cursor math. */
export function pinnedIndexOf(
  points: ReadonlyArray<{ observedAt: string }>,
  pinnedAt: string | null,
): number | null {
  if (pinnedAt == null) return null;
  const found = points.findIndex((point) => point.observedAt === pinnedAt);
  return found === -1 ? null : found;
}

export function activeChartIndex(
  points: ReadonlyArray<{ observedAt: string }>,
  pinnedAt: string | null,
  previewIndex: number | null,
): number | null {
  return previewIndex ?? pinnedIndexOf(points, pinnedAt);
}

export function chartIndexAtClient(
  points: ReadonlyArray<{ observedAt: string }>,
  frame: ChartFrame,
  scales: ChartScales,
  clientX: number,
  bounds: { left: number; width: number },
): number | null {
  if (bounds.width === 0) return null;
  const chartX = ((clientX - bounds.left) / bounds.width) * frame.width;
  return nearestIndex(points, chartX, frame, scales);
}

export function togglePinnedAt(current: string | null, observedAt: string): string | null {
  return current === observedAt ? null : observedAt;
}

export function stepPinnedIndex(
  points: ReadonlyArray<{ observedAt: string }>,
  activeIndex: number | null,
  key: string,
): { handled: true; pinnedAt: string | null } | { handled: false } {
  if (points.length === 0) return { handled: false };
  if (key === "Escape") {
    return activeIndex == null ? { handled: false } : { handled: true, pinnedAt: null };
  }
  if (key === "ArrowLeft") {
    const next = activeIndex == null ? points.length - 1 : Math.max(0, activeIndex - 1);
    return { handled: true, pinnedAt: (points[next] as { observedAt: string }).observedAt };
  }
  if (key === "ArrowRight") {
    const next = activeIndex == null ? 0 : Math.min(points.length - 1, activeIndex + 1);
    return { handled: true, pinnedAt: (points[next] as { observedAt: string }).observedAt };
  }
  if (key === "Home") {
    return { handled: true, pinnedAt: (points[0] as { observedAt: string }).observedAt };
  }
  if (key === "End") {
    return {
      handled: true,
      pinnedAt: (points[points.length - 1] as { observedAt: string }).observedAt,
    };
  }
  return { handled: false };
}

export function readoutAriaLive(previewIndex: number | null): "off" | "polite" {
  return previewIndex == null ? "polite" : "off";
}
