import { inDirectionArcs, solarEventsForDate } from "@azohra/meteo.core";
import type { HistoryPoint } from "../contract.js";
import { compassDirection, isCalm, speedToMps } from "../derive.js";
import type { SpeedThresholds, SpeedUnit } from "../derive.js";
import type { FavorableDirection } from "../instruments.js";
import {
  CHART_WIDE_PLOT_HEIGHT,
  CHART_WIDE_PLOT_MIN_WIDTH,
  averagePoints,
  chartFrame,
  chartScales,
  parsedTimestampsOf,
  speedBand,
  stretchFrame,
  vanePath,
  vaneTicks,
} from "../geometry.js";
import type { ChartFrame, ChartScales, Vane } from "../geometry.js";
import { EM_DASH } from "../strings.js";
import type { StationStrings } from "../strings.js";
import { tickAnchor } from "./chart.js";
import { el, keyed, type SceneChild, type SceneNode } from "./node.js";
import type { TickAnchor } from "./chart.js";

/** A plot label: the anchor is the SVG attribute, spelled as the DOM does. */
export function plotText(
  attrs: { class: string },
  anchor: TickAnchor,
  x: number,
  y: number,
  text: string,
): SceneNode {
  return el("text", { ...attrs, "text-anchor": anchor, x, y }, text);
}

export function plotLine(
  attrs: { class: string },
  x1: number,
  x2: number,
  y1: number,
  y2: number,
): SceneNode {
  return el("line", { ...attrs, x1, x2, y1, y2 });
}

export function stretchedChartFrame(width: number, plotHeight: number | undefined): ChartFrame {
  const core = chartFrame(width);
  const corePlotHeight = core.plotBottom - core.plotTop;
  return stretchFrame(
    core,
    plotHeight ??
      (width < CHART_WIDE_PLOT_MIN_WIDTH
        ? corePlotHeight
        : Math.max(corePlotHeight, CHART_WIDE_PLOT_HEIGHT)),
  );
}

export function displaySpeedScales(
  points: ReadonlyArray<HistoryPoint>,
  frame: ChartFrame,
  unit: SpeedUnit,
): ChartScales {
  return chartScales(points, frame, {
    niceStepMps: speedToMps(5, unit),
    floorMps: speedToMps(10, unit),
  });
}

export function speedGridLines(
  frame: ChartFrame,
  scales: ChartScales,
  shown: (speedMps: number) => number,
): SceneChild[] {
  return [0, 0.5, 1].map((fraction) => {
    const gridY = frame.plotBottom - fraction * (frame.plotBottom - frame.plotTop);
    return keyed(
      `grid-${fraction}`,
      "g",
      undefined,
      plotLine({ class: "meteo-grid-line" }, frame.left, frame.right, gridY, gridY),
      plotText(
        { class: "meteo-grid-label" },
        "end",
        frame.left - 6,
        gridY + 5,
        String(shown(scales.scaleMax * fraction)),
      ),
    );
  });
}

type PlacedThreshold = {
  band: number;
  boundMps: number;
  label: string;
  lineY: number;
  labelY: number;
};

const THRESHOLD_LABEL_MIN_SEP = 12;

function placeThresholdGuides(
  thresholds: SpeedThresholds | undefined,
  boundsMps: number[] | null,
  unit: SpeedUnit,
  frame: ChartFrame,
  scales: ChartScales,
  shown: (speedMps: number) => number,
): PlacedThreshold[] {
  if (thresholds == null || boundsMps == null) return [];
  const visible = boundsMps
    .map((boundMps, index) => ({
      band: speedBand(boundMps, boundsMps),
      boundMps,
      label: unit === thresholds.unit ? String(thresholds.values[index]) : String(shown(boundMps)),
      lineY: scales.yAt(boundMps),
    }))
    .filter(({ boundMps }) => boundMps > 0 && boundMps <= scales.scaleMax)
    .sort((a, b) => a.lineY - b.lineY);

  let lastLabelY = -Infinity;
  const minBaseline = frame.plotTop + 10;
  const maxBaseline = frame.plotBottom - 2;
  return visible.map((entry) => {
    const preferred = entry.lineY - 3 < minBaseline ? entry.lineY + 11 : entry.lineY - 3;
    const labelY = Math.min(maxBaseline, Math.max(preferred, lastLabelY + THRESHOLD_LABEL_MIN_SEP));
    lastLabelY = labelY;
    return { ...entry, labelY };
  });
}

export function windThresholdLines(
  thresholds: SpeedThresholds | undefined,
  boundsMps: number[] | null,
  unit: SpeedUnit,
  frame: ChartFrame,
  scales: ChartScales,
  shown: (speedMps: number) => number,
): SceneChild[] {
  return placeThresholdGuides(thresholds, boundsMps, unit, frame, scales, shown).map(
    ({ band, boundMps, lineY }) =>
      keyed(`thresh-line-${boundMps}`, "line", {
        class: `meteo-wind-threshold meteo-band-${band}`,
        x1: frame.left,
        x2: frame.right,
        y1: lineY,
        y2: lineY,
      }),
  );
}

export function windThresholdLabels(
  thresholds: SpeedThresholds | undefined,
  boundsMps: number[] | null,
  unit: SpeedUnit,
  frame: ChartFrame,
  scales: ChartScales,
  shown: (speedMps: number) => number,
): SceneChild[] {
  return placeThresholdGuides(thresholds, boundsMps, unit, frame, scales, shown).map(
    ({ band, boundMps, label, labelY }) => {
      const pillWidth = Math.max(16, Math.ceil(label.length * 6.2 + 6));
      const pillHeight = 12;
      return keyed(
        `thresh-label-${boundMps}`,
        "g",
        undefined,
        el("rect", {
          class: "meteo-wind-threshold-pill",
          height: pillHeight,
          rx: 3,
          ry: 3,
          width: pillWidth,
          x: frame.right - pillWidth - 1,
          y: labelY - 9.5,
        }),
        plotText(
          { class: `meteo-wind-threshold-label meteo-band-${band}` },
          "end",
          frame.right - 3,
          labelY,
          label,
        ),
      );
    },
  );
}

export function windThresholdGuides(
  thresholds: SpeedThresholds | undefined,
  boundsMps: number[] | null,
  unit: SpeedUnit,
  frame: ChartFrame,
  scales: ChartScales,
  shown: (speedMps: number) => number,
): SceneChild[] {
  return [
    ...windThresholdLines(thresholds, boundsMps, unit, frame, scales, shown),
    ...windThresholdLabels(thresholds, boundsMps, unit, frame, scales, shown),
  ];
}

export function windZoneRects(
  boundsMps: number[] | null,
  frame: ChartFrame,
  scales: ChartScales,
): SceneChild[] {
  if (boundsMps == null) return [];
  const cuts = [
    0,
    ...boundsMps.filter((bound) => bound > 0 && bound < scales.scaleMax),
    scales.scaleMax,
  ];
  return cuts.slice(0, -1).map((lower, index) => {
    const upper = cuts[index + 1] as number;
    return keyed(`zone-${lower}`, "rect", {
      class: `meteo-wind-zone meteo-band-${speedBand((lower + upper) / 2, boundsMps)}`,
      height: scales.yAt(lower) - scales.yAt(upper),
      width: frame.right - frame.left,
      x: frame.left,
      y: scales.yAt(upper),
    });
  });
}

export function vaneGuideLines(
  vanes: ReadonlyArray<Vane>,
  frame: ChartFrame,
  scales: ChartScales,
): SceneChild[] {
  return vanes.map((vane) => ({
    ...plotLine(
      { class: "meteo-wind-guide" },
      scales.xAtMs(vane.midMs),
      scales.xAtMs(vane.midMs),
      frame.plotTop,
      frame.plotBottom,
    ),
    key: `guide-${vane.midMs}`,
  }));
}

export function gapHatchPattern(hatchId: string): SceneNode {
  return el(
    "pattern",
    {
      height: "6",
      id: hatchId,
      patternTransform: "rotate(45)",
      patternUnits: "userSpaceOnUse",
      width: "6",
    },
    el("line", { class: "meteo-wind-gap-hatch", x1: "0", x2: "0", y1: "0", y2: "6" }),
  );
}

export function gapHatchRect(
  hatchId: string,
  frame: ChartFrame,
  key: number,
  x: number,
  width: number,
): SceneNode {
  return keyed(`gap-${key}`, "rect", {
    class: "meteo-wind-gap",
    fill: `url(#${hatchId})`,
    height: frame.plotBottom - frame.plotTop,
    width,
    x,
    y: frame.plotTop,
  });
}

export function gradedMeanTrace(
  points: ReadonlyArray<HistoryPoint>,
  scales: ChartScales,
  boundsMps: number[] | null,
): SceneChild[] {
  if (boundsMps == null) {
    return [el("polyline", { class: "meteo-wind-mean", points: averagePoints(points, scales) })];
  }
  if (points.length < 2) return [];
  const bandCount = boundsMps.length + 1;
  const commands: Array<string[] | null> = Array.from({ length: bandCount }, () => null);
  const lastEndIndex = new Int32Array(bandCount).fill(-1);
  const { ms } = parsedTimestampsOf(points);

  const first = points[0] as HistoryPoint;
  let prevX = scales.xAtMs(ms[0] as number);
  let prevY = scales.yAt(first.windAvgMps);
  let prevSpeed = first.windAvgMps;

  for (let index = 1; index < points.length; index += 1) {
    const point = points[index] as HistoryPoint;
    const x = scales.xAtMs(ms[index] as number);
    const y = scales.yAt(point.windAvgMps);
    const band = speedBand((prevSpeed + point.windAvgMps) / 2, boundsMps);
    let parts = commands[band];
    if (parts == null) {
      parts = [];
      commands[band] = parts;
    }
    if (lastEndIndex[band] === index - 1) {
      parts.push(`L ${x.toFixed(1)} ${y.toFixed(1)}`);
    } else {
      parts.push(`M ${prevX.toFixed(1)} ${prevY.toFixed(1)} L ${x.toFixed(1)} ${y.toFixed(1)}`);
    }
    lastEndIndex[band] = index;
    prevX = x;
    prevY = y;
    prevSpeed = point.windAvgMps;
  }

  const paths: SceneChild[] = [];
  for (let band = 0; band < bandCount; band += 1) {
    const parts = commands[band];
    if (parts == null) continue;
    paths.push(
      keyed(`band-${band}`, "path", {
        class: `meteo-wind-mean-segment meteo-band-${band}`,
        d: parts.join(" "),
      }),
    );
  }
  return paths;
}

export function calmNoteText(frame: ChartFrame, words: StationStrings): SceneNode {
  return plotText(
    { class: "meteo-wind-calm-note" },
    "middle",
    (frame.left + frame.right) / 2,
    (frame.plotTop + frame.plotBottom) / 2 + 4,
    words.calmHistory,
  );
}

export function windRowLabels(frame: ChartFrame, words: StationStrings): SceneChild[] {
  return [
    {
      ...plotText(
        { class: "meteo-wind-row-label" },
        "end",
        frame.left - 8,
        frame.vaneRow + 4,
        words.toLabel,
      ),
      key: "to",
    },
    {
      ...plotText(
        { class: "meteo-wind-row-label" },
        "end",
        frame.left - 8,
        frame.valueRow + 4,
        words.avgLabel,
      ),
      key: "avg",
    },
  ];
}

/* Night shading: gray columns from each sunset to the next sunrise. No
 * coordinates, no shading; polar day and night draw nothing. */
export function nightRects(
  points: ReadonlyArray<HistoryPoint>,
  frame: ChartFrame,
  scales: ChartScales,
  night: { latitude: number | null; longitude: number | null } | null | undefined,
): SceneChild[] {
  if (night?.latitude == null || night?.longitude == null || points.length < 2) return [];
  const { ms } = parsedTimestampsOf(points);
  const startMs = ms[0] as number;
  const endMs = ms[points.length - 1] as number;
  const rects: SceneChild[] = [];
  const dayMs = 86_400_000;
  for (
    let dayStart = Math.floor(startMs / dayMs - 1) * dayMs;
    dayStart <= endMs;
    dayStart += dayMs
  ) {
    const today = solarEventsForDate(
      new Date(dayStart).toISOString().slice(0, 10),
      night.latitude,
      night.longitude,
    );
    const tomorrow = solarEventsForDate(
      new Date(dayStart + dayMs).toISOString().slice(0, 10),
      night.latitude,
      night.longitude,
    );
    if (today == null || tomorrow == null) continue;
    const darkFrom = Math.max(today.sunset.getTime(), startMs);
    const darkTo = Math.min(tomorrow.sunrise.getTime(), endMs);
    if (darkFrom >= darkTo) continue;
    const x = scales.xAtMs(darkFrom);
    rects.push(
      keyed(`night-${dayStart}`, "rect", {
        class: "meteo-night",
        height: frame.plotBottom - frame.plotTop,
        width: scales.xAtMs(darkTo) - x,
        x,
        y: frame.plotTop,
      }),
    );
  }
  return rects;
}

export type VaneCell = {
  key: number;
  mark: SceneNode;
  /** Null when the width cannot seat this vane's label; the arrow still draws. */
  label: SceneNode | null;
  value: SceneNode | null;
};

/* Px one label or arrow needs beside its neighbours (measured at shipped sizes). */
const VANE_MARK_MIN_PX = 18;
const COMPASS_LABEL_PX = 30;
const VALUE_LABEL_PX = 24;
const TIME_LABEL_PX = 75;

/** Drops any interior vane whose mark would crowd the newest retained vane,
 * keeping the rightmost (newest) bin intact. */
export function placeableVanes(vanes: ReadonlyArray<Vane>, scales: ChartScales): Vane[] {
  if (vanes.length < 2) return [...vanes];
  const kept: Vane[] = [];
  let nextX = Infinity;
  for (let index = vanes.length - 1; index >= 0; index -= 1) {
    const vane = vanes[index] as Vane;
    const x = scales.xAtMs(vane.midMs);
    if (nextX - x >= VANE_MARK_MIN_PX) {
      kept.push(vane);
      nextX = x;
    }
  }
  return kept.reverse();
}

export function vaneCells(
  vanes: ReadonlyArray<Vane>,
  frame: ChartFrame,
  scales: ChartScales,
  valueText: (vane: Vane) => string,
  favorableDirections?: ReadonlyArray<FavorableDirection>,
): VaneCell[] {
  /* Verdict classes appear only when the consumer supplied arcs; a calm
   * vane never carries one — calm has no direction to judge. */
  const verdict = (directionDeg: number) =>
    favorableDirections == null || favorableDirections.length === 0
      ? ""
      : inDirectionArcs(directionDeg, favorableDirections)
        ? " meteo-wind-vane-favorable"
        : " meteo-wind-vane-unfavorable";
  /* Walk backwards from the newest vane using actual pixel positions so
   * uneven or partial trailing bins never crowd neighbouring labels. */
  const xs = vanes.map((vane) => scales.xAtMs(vane.midMs));
  const showLabel = Array.from({ length: vanes.length }, () => false);
  const showValue = Array.from({ length: vanes.length }, () => false);
  let lastLabelX = Infinity;
  let lastValueX = Infinity;
  for (let index = vanes.length - 1; index >= 0; index -= 1) {
    const x = xs[index] as number;
    if (lastLabelX - x >= COMPASS_LABEL_PX) {
      showLabel[index] = true;
      lastLabelX = x;
    }
    if (lastValueX - x >= VALUE_LABEL_PX) {
      showValue[index] = true;
      lastValueX = x;
    }
  }
  return vanes.map((vane, index) => {
    const x = xs[index] as number;
    return {
      key: vane.midMs,
      mark:
        vane.windDirectionDeg == null
          ? plotText(
              {
                class: isCalm(vane.windAvgMps) ? "meteo-wind-vane-calm" : "meteo-wind-vane-unknown",
              },
              "middle",
              x,
              frame.vaneRow + 4,
              EM_DASH,
            )
          : el("path", {
              class: `meteo-wind-vane${verdict(vane.windDirectionDeg)}`,
              d: vanePath(x, frame.vaneRow, vane.windDirectionDeg),
            }),
      label: showLabel[index]
        ? plotText(
            { class: "meteo-wind-vane-label" },
            "middle",
            x,
            frame.vaneLabelRow + 4,
            vane.windDirectionDeg == null ? EM_DASH : compassDirection(vane.windDirectionDeg),
          )
        : null,
      value: showValue[index]
        ? plotText(
            { class: "meteo-wind-vane-value" },
            "middle",
            x,
            frame.valueRow + 4,
            valueText(vane),
          )
        : null,
    };
  });
}

export function vaneTickTexts(
  vanes: ReadonlyArray<Vane>,
  frame: ChartFrame,
  scales: ChartScales,
  labelText: (timeMs: number) => string,
): SceneChild[] {
  const ticks = vaneTicks(vanes, scales, Math.floor((frame.right - frame.left) / TIME_LABEL_PX));
  return ticks.map(({ index, timeMs, x }) => ({
    ...plotText(
      { class: "meteo-tick" },
      tickAnchor(index, ticks.length - 1),
      x,
      frame.labelRow,
      labelText(timeMs),
    ),
    key: `tick-${index}`,
  }));
}
