import type { LiveSample, LiveSamples } from "../contract.js";
import { compassDirection, isCalm, speedToMps } from "../derive.js";
import type { SpeedUnit } from "../derive.js";
import { roundSpeed } from "../format.js";
import { sampleRuns, samplePoints, sampleScales, thinSampleVanes } from "../samples.js";
import { parsedTimestampsOf } from "../geometry.js";
import type { ChartFrame, ChartScales } from "../geometry.js";
import type { FavorableDirection } from "../instruments.js";
import { EM_DASH, withSecondsFormatTime } from "../strings.js";
import type { FormatTime, StationStrings } from "../strings.js";
import type { ReadoutPart } from "./chart.js";
import {
  calmNoteText,
  placeableVanes,
  speedGridLines,
  stretchedChartFrame,
  vaneCells,
  vaneGuideLines,
  vaneTickTexts,
  windRowLabels,
} from "./wind-plot.js";
import { plotLine } from "./wind-plot.js";
import { el, keyed, type SceneAttrValue, type SceneChild, type SceneNode } from "./node.js";

/* The sample strip is the history chart's live sibling: the same frame,
 * grid, labelled vane rows, and edge-anchored ticks, drawn over the rolling
 * sample window. Samples are instants — no band, no grading, and a dropout
 * splits the trace into runs rather than drawing a zero. */

export const SAMPLE_STRIP_CLASS = "meteo-sample-strip";

export type SampleStripGate =
  | { kind: "draw"; samples: LiveSamples }
  | { kind: "note"; className: string; text: string };

export function sampleStripGate(
  samples: LiveSamples | null | undefined,
  words: StationStrings,
): SampleStripGate {
  if (samples == null || samples.points.length < 2) {
    return {
      kind: "note",
      className: `${SAMPLE_STRIP_CLASS} meteo-sample-strip-na`,
      text: words.noSamples,
    };
  }
  return { kind: "draw", samples };
}

export type SampleStripInspection = {
  readout: { strong: string; span: ReadoutPart[] };
  /** The cursor line and dot, drawn inside the plot; empty when idle. */
  cursor: SceneChild[];
};

export type SampleStripTracePart =
  | { kind: "dot"; key: string; className: string; cx: number; cy: number; r: number }
  | { kind: "polyline"; key: string; className: string; points: string };

export type SampleStripScene = {
  frame: ChartFrame;
  scales: ChartScales;
  points: ReadonlyArray<LiveSample>;
  readout: { ariaLabel: string; className: string };
  svg: { ariaLabel: string; className: string; height: number; viewBox: string; width: number };
  /** Static plot layers below the cursor and hit area, built once per scene. */
  staticChildren: ReadonlyArray<SceneChild>;
  /** The whole drawing; the cursor from `inspect` slots in above the hit area. */
  draw: (cursor: SceneChild[], hit: Record<string, SceneAttrValue>) => SceneNode;
  inspect: (activeIndex: number | null) => SampleStripInspection;
};

export function sampleStripScene(input: {
  favorableDirections?: FavorableDirection[] | undefined;
  formatTime: FormatTime;
  plotHeight: number | undefined;
  samples: LiveSamples;
  stationName: string;
  unit: SpeedUnit;
  width: number;
  words: StationStrings;
}): SampleStripScene {
  const { formatTime, plotHeight, samples, stationName, unit, width, words } = input;
  const points = samples.points;
  const shown = (speedMps: number) => roundSpeed(speedMps, unit);

  const frame = stretchedChartFrame(width, plotHeight);
  const scales = sampleScales(samples, frame, {
    niceStepMps: speedToMps(5, unit),
    floorMps: speedToMps(10, unit),
  });
  const runs = sampleRuns(samples);
  const vanes = placeableVanes(thinSampleVanes(points), scales);
  const tickFormatTime =
    scales.durationMs < 10 * 60_000 ? withSecondsFormatTime(formatTime) : formatTime;
  const vaneCellList = vaneCells(
    vanes,
    frame,
    scales,
    (vane) => String(shown(vane.windAvgMps)),
    input.favorableDirections,
  );
  const timestamps = parsedTimestampsOf(points).ms;
  const [toRowLabel, avgRowLabel] = windRowLabels(frame, words);

  const staticChildren: SceneChild[] = [
    ...speedGridLines(frame, scales, shown),
    ...vaneGuideLines(vanes, frame, scales),
    ...runs.map((run) =>
      run.length === 1
        ? keyed((run[0] as LiveSample).observedAt, "circle", {
            class: "meteo-sample-dot",
            cx: scales.xAt((run[0] as LiveSample).observedAt),
            cy: scales.yAt((run[0] as LiveSample).windMps),
            r: 2,
          })
        : keyed((run[0] as LiveSample).observedAt, "polyline", {
            class: "meteo-sample-trace",
            points: samplePoints(run, scales),
          }),
    ),
    points.every((sample) => isCalm(sample.windMps)) ? calmNoteText(frame, words) : null,
    toRowLabel,
    ...vaneCellList.map((vane) => ({ ...vane.mark, key: `vm-${vane.key}` })),
    ...vaneCellList.flatMap((vane) =>
      vane.label == null ? [] : [{ ...vane.label, key: `vl-${vane.key}` }],
    ),
    avgRowLabel,
    ...vaneCellList.flatMap((vane) =>
      vane.value == null ? [] : [{ ...vane.value, key: `vv-${vane.key}` }],
    ),
    ...vaneTickTexts(vanes, frame, scales, (timeMs) => tickFormatTime(new Date(timeMs))),
  ];

  return {
    frame,
    scales,
    points,
    readout: {
      ariaLabel: words.aria.readout(stationName),
      className: "meteo-sample-strip-readout",
    },
    svg: {
      ariaLabel: words.aria.sampleStrip(stationName),
      className: "meteo-sample-strip-svg",
      height: frame.height,
      viewBox: `0 0 ${frame.width} ${frame.height}`,
      width: frame.width,
    },
    staticChildren,
    draw: (cursor, hit) =>
      el(
        "svg",
        {
          "aria-label": words.aria.sampleStrip(stationName),
          class: "meteo-sample-strip-svg",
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
            strong: `${tickFormatTime(new Date(scales.startMs))}–${tickFormatTime(new Date(scales.endMs))}`,
            span: [{ kind: "text", text: words.inspectHint }],
          },
          cursor: [],
        };
      }
      const lead = `${shown(active.windMps)} ${words.speedUnits[unit]} · `;
      const span: ReadoutPart[] = isCalm(active.windMps)
        ? [{ kind: "text", text: `${lead}${words.calm}` }]
        : active.windDirectionDeg == null
          ? [{ kind: "text", text: `${lead}${EM_DASH}` }]
          : [
              { kind: "text", text: `${lead}${words.fromLabel} ` },
              { kind: "arrow", deg: active.windDirectionDeg },
              {
                kind: "text",
                text: ` ${compassDirection(active.windDirectionDeg)} ${Math.round(active.windDirectionDeg)}°`,
              },
            ];
      const observedMs = timestamps[activeIndex] as number;
      const x = scales.xAtMs(observedMs);
      return {
        readout: { strong: tickFormatTime(new Date(observedMs)), span },
        cursor: [
          {
            ...plotLine({ class: "meteo-cursor" }, x, x, frame.plotTop, frame.vaneRow + 9),
            key: "cursor-line",
          },
          keyed("cursor-dot", "circle", {
            class: "meteo-cursor-dot",
            cx: x,
            cy: scales.yAt(active.windMps),
            r: 3,
          }),
        ],
      };
    },
  };
}
