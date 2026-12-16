import type { History, HistoryPoint, Station } from "../contract.js";
import {
  chartFrame,
  chartScales,
  parsedTimestampsOf,
  trendRuns,
  trendSeriesPad,
  trendValueOf,
  valueScale,
} from "../geometry.js";
import type { ChartFrame, ChartScales, TrendSeries } from "../geometry.js";
import { EM_DASH } from "../strings.js";
import type { FormatTime, StationStrings } from "../strings.js";
import { tickAnchor } from "./chart.js";
import { el, keyed, type SceneAttrValue, type SceneChild, type SceneNode } from "./node.js";
import { plotLine, plotText } from "./wind-plot.js";

export const TREND_CLASS = "meteo-trend";

export type TrendGate =
  | { kind: "draw"; history: History }
  | { kind: "hidden" }
  | { kind: "note"; className: string; text: string };

export function trendGate(station: Station, series: TrendSeries, words: StationStrings): TrendGate {
  if (!station.capabilities.history) return { kind: "hidden" };
  const history = station.status === "ok" ? station.history : null;
  if (history == null || history.points.length < 2) {
    return { kind: "note", className: `${TREND_CLASS} meteo-trend-na`, text: words.noHistory };
  }
  const carrying = history.points.filter((point) => trendValueOf(point, series) != null).length;
  if (carrying < 2) {
    return { kind: "note", className: `${TREND_CLASS} meteo-trend-na`, text: words.notMeasured };
  }
  return { kind: "draw", history };
}

export function trendFrame(width: number): ChartFrame {
  const core = chartFrame(width);
  return {
    ...core,
    vaneRow: core.plotBottom,
    labelRow: core.plotBottom + 22,
    height: core.plotBottom + 30,
  };
}

export type TrendInspection = {
  readout: { strong: string; span: string };
  /** The cursor line and dot, drawn inside the plot; empty when idle. */
  cursor: SceneChild[];
};

export type TrendScene = {
  frame: ChartFrame;
  scales: ChartScales;
  points: ReadonlyArray<HistoryPoint>;
  readout: { ariaLabel: string; className: string };
  svg: { ariaLabel: string; className: string; height: number; viewBox: string; width: number };
  /** Static plot layers below the cursor and hit area, built once per scene. */
  staticChildren: ReadonlyArray<SceneChild>;
  /** The whole drawing; the cursor from `inspect` slots in above the hit area. */
  draw: (cursor: SceneChild[], hit: Record<string, SceneAttrValue>) => SceneNode;
  inspect: (activeIndex: number | null) => TrendInspection;
};

export function trendScene(input: {
  formatTime: FormatTime;
  history: History;
  series: TrendSeries;
  stationName: string;
  width: number;
  words: StationStrings;
}): TrendScene {
  const { formatTime, history, series, stationName, width, words } = input;
  const points = history.points;
  const frame = trendFrame(width);
  const scales = chartScales(points, frame);

  const scale = valueScale(
    points.map((point) => trendValueOf(point, series)),
    frame,
    { paddingMin: trendSeriesPad(series) },
  );

  const segments: SceneChild[] = trendRuns(points, series, history.periodMinutes).map((run) => {
    const coords = run.samples.map(([ms, value]) => [scales.xAtMs(ms), scale.yAt(value)] as const);
    const only = coords[0];
    return coords.length === 1 && only != null
      ? keyed(run.startedAt, "circle", {
          class: "meteo-trend-dot",
          cx: only[0],
          cy: only[1],
          r: 2.5,
        })
      : keyed(run.startedAt, "polyline", {
          class: "meteo-trend-line",
          points: coords.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" "),
        });
  });

  const seriesLabel = series === "temperature" ? words.trendTemperature : words.trendPressure;
  const unitWord = series === "temperature" ? words.degC : words.air.unitHpa;

  const grid: SceneChild[] = [0, 0.5, 1].map((fraction) => {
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
        String(Math.round(scale.min + fraction * (scale.max - scale.min))),
      ),
    );
  });

  /* Floor 2 time labels (the ends), ceiling 5 — what the width seats. */
  const tickCount = Math.max(2, Math.min(5, Math.floor((frame.right - frame.left) / 75)));
  const ticks: SceneChild[] = Array.from(
    { length: tickCount },
    (_, at) => at / (tickCount - 1),
  ).map((fraction, index) => {
    const timeMs = scales.startMs + fraction * scales.durationMs;
    return {
      ...plotText(
        { class: "meteo-tick" },
        tickAnchor(index, tickCount - 1),
        scales.xAtMs(timeMs),
        frame.labelRow,
        formatTime(new Date(timeMs)),
      ),
      key: `tick-${index}`,
    };
  });

  const timestamps = parsedTimestampsOf(points).ms;
  const staticChildren: SceneChild[] = [...grid, ...segments, ...ticks];

  return {
    frame,
    scales,
    points,
    readout: { ariaLabel: words.aria.readout(stationName), className: "meteo-trend-readout" },
    svg: {
      ariaLabel: words.aria.trend(stationName, seriesLabel),
      className: "meteo-trend-svg",
      height: frame.height,
      viewBox: `0 0 ${frame.width} ${frame.height}`,
      width: frame.width,
    },
    staticChildren,
    draw: (cursor, hit) =>
      el(
        "svg",
        {
          "aria-label": words.aria.trend(stationName, seriesLabel),
          class: "meteo-trend-svg",
          height: frame.height,
          role: "img",
          viewBox: `0 0 ${frame.width} ${frame.height}`,
          width: frame.width,
        },
        staticChildren,
        cursor,
        keyed("hit", "rect", {
          class: "meteo-hit",
          fill: "transparent",
          height: frame.height,
          width: frame.width,
          x: 0,
          y: 0,
          ...hit,
        }),
      ),
    inspect: (activeIndex) => {
      const active = activeIndex == null ? undefined : points[activeIndex];
      if (active == null || activeIndex == null) {
        return {
          readout: {
            strong: `${formatTime(new Date(scales.startMs))}–${formatTime(new Date(scales.endMs))}`,
            span: words.inspectHint,
          },
          cursor: [],
        };
      }
      const activeValue = trendValueOf(active, series);
      const observedMs = timestamps[activeIndex] as number;
      const x = scales.xAtMs(observedMs);
      return {
        readout: {
          strong: formatTime(new Date(observedMs)),
          span: `${seriesLabel} ${activeValue == null ? EM_DASH : `${activeValue.toFixed(1)} ${unitWord}`}`,
        },
        cursor: [
          {
            ...plotLine({ class: "meteo-cursor" }, x, x, frame.plotTop, frame.plotBottom + 4),
            key: "cursor-line",
          },
          activeValue == null
            ? null
            : keyed("cursor-dot", "circle", {
                class: "meteo-cursor-dot",
                cx: x,
                cy: scale.yAt(activeValue),
                r: 3,
              }),
        ],
      };
    },
  };
}
