import {
  altitudeUnitLabel,
  convertAltitude,
  convertSpeed,
  speedUnitLabel,
  type AltitudeUnit,
  type DisplayUnits,
  type SpeedUnit,
} from "../units.js";
import {
  renderSvgString,
  svgEl,
  svgKeyed,
  svgStyle,
  svgText,
  type SvgAttrValue,
  type SvgChild,
  type SvgNode,
} from "../svg/node.js";
import { COMPARE_BOARD_LAYOUT, compareBoardLayout } from "./hit-test.js";
import type { CompareBoardRow, CompareBoardScene, CompareBoardVote } from "./types.js";
import { DEFAULT_BOARD_STYLESHEET } from "./theme.js";

export interface RenderCompareBoardSvgOptions {
  /** Stylesheet embedded in a <style> block; defaults to DEFAULT_BOARD_STYLESHEET, and null omits it. */
  stylesheet?: string | null;
  /** Prefix for generated element ids — give each board on a page its own so pattern ids cannot collide. Default "meteo-board". */
  idPrefix?: string;
  /** Optional display units overriding `scene.units` (`speed` defaults to `"mps"`, `altitude` to `"m"` to preserve existing goldens). */
  units?: DisplayUnits;
  /** Optional selected model slug or member key to highlight. */
  selectedModel?: string | null;
  /** Optional display-label overrides keyed by model slug (e.g. `{ "hrdps-continental": "HRDPS 2.5k" }`). */
  modelLabels?: Readonly<Record<string, string>>;
  /** Optional restriction on which rows are interactive when `onSelectModel` is supplied. */
  selectableModels?: ReadonlySet<string> | ((model: string, row: CompareBoardRow) => boolean);
  /** Optional row selection handler; enables interactive `role="button"` rows and switches root `<svg>` from `role="img"` to `role="group"`. */
  onSelectModel?: (model: string, row: CompareBoardRow) => void;
  /** Optional target SVG width in px; defaults to `COMPARE_BOARD_LAYOUT.width` (1012px). Clamped at `COMPARE_BOARD_MIN_WIDTH`. */
  widthPx?: number;
}

/** Short numeric attribute value (two decimals, no trailing zeros). */
function sh(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/** Formats speed in the active speed unit (one decimal for m/s, integer for km/h/kt/mph). */
function fmtSpeed(speedMps: number, unit: SpeedUnit): string {
  const val = convertSpeed(speedMps, unit);
  return unit === "mps" ? String(Math.round(val * 10) / 10) : String(Math.round(val));
}

function fmtAlt(altitudeM: number, unit: AltitudeUnit): string {
  return `${Math.round(convertAltitude(altitudeM, unit))} ${altitudeUnitLabel(unit)}`;
}

/** The cited instant's local clock, "HH:MM". */
function clock(at: { local: string }): string {
  return at.local.slice(11);
}

/** Graceful ellipsis truncation keeping text within column budget while full copy stays in `<title>`. */
function fitColumnText(value: string, maxPx: number, charPx: number): string {
  const maxChars = Math.max(3, Math.floor(maxPx / charPx));
  if (value.length <= maxChars) return value;
  return `${value.slice(0, maxChars - 1).trimEnd()}…`;
}

/* The lane's fixed vertical anatomy inside a row (row-relative y), from shared layout. */
const LANE_TOP = COMPARE_BOARD_LAYOUT.laneTop;
const LANE_H = COMPARE_BOARD_LAYOUT.laneHeight;
const BAR_TOP = COMPARE_BOARD_LAYOUT.barTop;
const BAR_H = COMPARE_BOARD_LAYOUT.barHeight;
const LIMIT_TOPS = COMPARE_BOARD_LAYOUT.limitTops;
const LIMIT_H = COMPARE_BOARD_LAYOUT.limitHeight;
const HEAD_H = COMPARE_BOARD_LAYOUT.headHeight;
const ROW_H = COMPARE_BOARD_LAYOUT.rowHeight;

const QUANTITY_WORDS = {
  surfaceWind: "surface wind",
  gust: "gust",
  bandWind: "band wind",
} as const;

function voteWords(vote: CompareBoardVote, altUnit: AltitudeUnit): string | null {
  switch (vote.kind) {
    case "window":
      return null;
    case "quiet":
      return `quiet — ${vote.failed.join(", ")}`;
    case "abstained":
      return vote.reason === "outOfHorizon" ? "no call — out of horizon" : "no call — partial day";
    case "benched":
      return `not counted — terrain ${sh(convertAltitude(vote.deltaM, altUnit))} ${altitudeUnitLabel(altUnit)}`;
  }
}

/** The row's full text equivalent — every mark on the lane, in words. */
function rowWords(row: CompareBoardRow, speedUnit: SpeedUnit, altUnit: AltitudeUnit): string {
  const parts: string[] = [];
  const note = voteWords(row.vote, altUnit);
  if (note) parts.push(note);
  for (const window of row.windows) {
    const opens = window.clippedAtStart
      ? `open since at least ${clock(window.start)}`
      : `opens ${clock(window.start)}`;
    const closes = window.clippedAtEnd
      ? `still open at ${clock(window.end)}`
      : `closes ${clock(window.end)}`;
    parts.push(`window ${opens}, ${closes}`);
  }
  const sUnit = speedUnitLabel(speedUnit);
  for (const exceedance of row.exceedances) {
    for (const run of exceedance.runs) {
      parts.push(
        `${QUANTITY_WORDS[exceedance.quantity]} at or above ${fmtSpeed(exceedance.thresholdMps, speedUnit)} ${sUnit} ${clock(run.start)}–${clock(run.end)} (peak ${fmtSpeed(run.peakMps, speedUnit)})`,
      );
    }
  }
  if (row.storms?.capBreak) {
    const capBreak = row.storms.capBreak;
    parts.push(
      capBreak.kind === "between"
        ? `cap breaks between ${clock(capBreak.start)} and ${clock(capBreak.end)}`
        : capBreak.kind === "alreadyOpenAt"
          ? `cap already open at ${clock(capBreak.start)}`
          : `cap breaks ${clock(capBreak.start)}`,
    );
  }
  if (row.rainStart) parts.push(`rain from ${clock(row.rainStart.at)}`);
  return parts.join(" · ");
}

function laneMarkNodes(
  row: CompareBoardRow,
  rowY: number,
  laneX: (x: number) => number,
): SvgNode[] {
  const parts: SvgNode[] = [];
  row.windows.forEach((window, wIdx) => {
    const x0 = laneX(window.x0);
    const x1 = laneX(window.x1);
    parts.push(
      svgKeyed(`w-${wIdx}`, "rect", {
        x: sh(x0),
        y: rowY + BAR_TOP,
        width: sh(Math.max(1, x1 - x0)),
        height: BAR_H,
        class: "meteo-board-window",
      }),
    );
    const chevron = (x: number, direction: 1 | -1, key: string) =>
      svgKeyed(key, "path", {
        d: `M${sh(x + 4 * direction)} ${rowY + BAR_TOP - 2} L${sh(x)} ${rowY + BAR_TOP + BAR_H / 2} L${sh(x + 4 * direction)} ${rowY + BAR_TOP + BAR_H + 2}`,
        class: "meteo-board-window-clip",
      });
    if (window.clippedAtStart) parts.push(chevron(x0 - 2, 1, `ws-${wIdx}`));
    if (window.clippedAtEnd) parts.push(chevron(x1 + 2, -1, `we-${wIdx}`));
  });
  row.exceedances.forEach((exceedance) => {
    const top = rowY + LIMIT_TOPS[exceedance.quantity];
    exceedance.runs.forEach((run, rIdx) => {
      const x0 = laneX(run.x0);
      const x1 = laneX(run.x1);
      parts.push(
        svgKeyed(`ex-${exceedance.quantity}-${rIdx}`, "rect", {
          x: sh(x0),
          y: top,
          width: sh(Math.max(1, x1 - x0)),
          height: LIMIT_H,
          class: `meteo-board-limit meteo-board-limit-${exceedance.quantity}`,
        }),
      );
    });
  });
  if (row.storms?.capBreak) {
    const capBreak = row.storms.capBreak;
    const x0 = laneX(capBreak.x0);
    const x1 = laneX(capBreak.x1);
    if (capBreak.kind === "between") {
      parts.push(
        svgKeyed("cap-span", "rect", {
          x: sh(x0),
          y: rowY + LANE_TOP,
          width: sh(Math.max(1, x1 - x0)),
          height: 4,
          class: "meteo-board-cap-span",
        }),
      );
    }
    parts.push(
      svgKeyed("cap", "path", {
        d: `M${sh(x0)} ${rowY + LANE_TOP} l3.5 0 l-2 4 l3 0 l-5 6 l1.5 -4.5 l-3 0 z`,
        class: "meteo-board-cap",
      }),
    );
  }
  if (row.rainStart) {
    const x = laneX(row.rainStart.x);
    parts.push(
      svgKeyed("rain", "path", {
        d: `M${sh(x)} ${rowY + LANE_TOP + LANE_H - 8} l2.4 4 a2.8 2.8 0 1 1 -4.8 0 z`,
        class: "meteo-board-rain",
      }),
    );
  }
  return parts;
}

interface Cell {
  lines: string[];
  class: "meteo-board-cell" | "meteo-board-cell-blank" | "meteo-board-cell-over";
  title?: string;
}

const BLANK: Cell = { lines: ["—"], class: "meteo-board-cell-blank", title: "Not available" };

function launchCell(row: CompareBoardRow, speedUnit: SpeedUnit, colWidthPx: number): Cell {
  if (!row.launch) return BLANK;
  const sUnit = speedUnitLabel(speedUnit);
  const sample = (endpoint: { directionDeg: number | null; speedMps: number }) =>
    endpoint.directionDeg === null
      ? `· ${fmtSpeed(endpoint.speedMps, speedUnit)}`
      : `${Math.round(endpoint.directionDeg)}° ${fmtSpeed(endpoint.speedMps, speedUnit)}`;
  const notes = [
    `Surface wind from window open (${clock(row.launch.window.start)}) to close (${clock(
      row.launch.window.end,
    )}); at peak lift ${sample(row.launch.peakLift)} ${sUnit} (${clock(row.launch.peakLift.at.at)}).`,
    `· marks wind below ${fmtSpeed(row.launch.directionFloorMps, speedUnit)} ${sUnit} with direction omitted.`,
  ];
  if (row.overCeiling.surfaceWind) {
    notes.push("Hours at or above the surface wind limit are marked on the timeline.");
  }
  const line0 = `${sample(row.launch.start)} → ${sample(row.launch.end)} ${sUnit}`;
  return {
    lines: [
      fitColumnText(line0, colWidthPx + 4, 5.6),
      row.launch.netVeerDeg === null ? "" : `veer ${Math.round(row.launch.netVeerDeg)}°`,
    ].filter(Boolean),
    class: row.overCeiling.surfaceWind ? "meteo-board-cell-over" : "meteo-board-cell",
    title: notes.join(" "),
  };
}

function gustCell(row: CompareBoardRow, speedUnit: SpeedUnit): Cell {
  if (!row.gust) return BLANK;
  const classWord =
    row.gust.semantics === "hourMax" ? "hr-max" : row.gust.semantics === "instant" ? "inst" : "";
  const gustType =
    row.gust.semantics === "hourMax"
      ? "hourly maximum"
      : row.gust.semantics === "instant"
        ? "instantaneous"
        : "unspecified type";
  const scope = row.gust.scope === "duringWindow" ? "during the thermal window" : "for the day";
  return {
    lines: [`${fmtSpeed(row.gust.gustMps, speedUnit)}${classWord ? ` ${classWord}` : ""}`],
    class: row.overCeiling.gust ? "meteo-board-cell-over" : "meteo-board-cell",
    title: `Strongest gust ${scope} at ${clock(row.gust.at.at)} (${gustType}). Hourly maximum and instantaneous gusts are not directly comparable.`,
  };
}

function aloftCell(row: CompareBoardRow, speedUnit: SpeedUnit, altUnit: AltitudeUnit): Cell {
  if (!row.aloft) return BLANK;
  const scope = row.aloft.scope === "duringWindow" ? "during the thermal window" : "for the day";
  return {
    lines: [`${fmtSpeed(row.aloft.windMps, speedUnit)} @ ${fmtAlt(row.aloft.heightM, altUnit)}`],
    class: row.overCeiling.bandWind ? "meteo-board-cell-over" : "meteo-board-cell",
    title: `Strongest wind in the climb band ${scope} at ${clock(row.aloft.at.at)}${
      row.aloft.directionDeg === null ? "" : `, from ${Math.round(row.aloft.directionDeg)}°`
    }.`,
  };
}

function topCell(row: CompareBoardRow, altUnit: AltitudeUnit): Cell {
  if (!row.top) return BLANK;
  const notes = [
    `Peak usable-lift top at ${clock(row.top.at.at)}${
      row.top.aboveLaunchM === null
        ? ""
        : ` (${fmtAlt(row.top.aboveLaunchM, altUnit)} above launch)`
    }.`,
  ];
  if (row.top.cloudCapped === true) {
    notes.push("Cloud base sets the usable-lift top at this hour.");
  } else if (row.top.cloudCapped === false) {
    notes.push("Updraft decay sets the usable-lift top at this hour.");
  }
  return {
    lines: [
      fmtAlt(row.top.liftTopM, altUnit),
      row.top.cloudCapped === true ? "cloud base" : "",
    ].filter(Boolean),
    class: "meteo-board-cell",
    title: notes.join(" "),
  };
}

function stormsCell(row: CompareBoardRow): Cell {
  const storms = row.storms;
  if (!storms) return BLANK;
  const cape = `CAPE ${Math.round(storms.peakCapeJkg)} J/kg`;
  let headline: string;
  let summary: string;
  switch (storms.verdict) {
    case "capBreaks": {
      const capBreak = storms.capBreak!;
      if (capBreak.kind === "between") {
        headline = `breaks ${clock(capBreak.start)}–${clock(capBreak.end)}`;
        summary = `Cap breaks between ${clock(capBreak.start)} and ${clock(capBreak.end)}.`;
      } else if (capBreak.kind === "alreadyOpenAt") {
        headline = `open from ${clock(capBreak.start)}`;
        summary = `Cap already open at ${clock(capBreak.start)}.`;
      } else {
        headline = `breaks ${clock(capBreak.start)}`;
        summary = `Cap breaks at ${clock(capBreak.start)}.`;
      }
      break;
    }
    case "cappedAllDay":
      headline = storms.cadence === "multiHour" ? "capped at all samples" : "capped all day";
      summary =
        storms.cadence === "multiHour"
          ? "Capped at all sampled forecast hours."
          : "Capped all day.";
      break;
    case "openButWeak":
      headline = "open, little energy";
      summary = "Uncapped with low convective instability.";
      break;
    case "noInstability":
      headline = "no instability";
      summary =
        storms.source === "convectiveDay"
          ? "No significant convective instability; this model does not publish CIN."
          : "No significant convective instability.";
      break;
    case "capUnjudgeable":
      headline = "no CIN data";
      summary = "Cap strength unknown because this model does not publish CIN.";
      break;
  }
  const notes = [summary];
  if (storms.precipStartsAt) notes.push(`Rain from ${clock(storms.precipStartsAt.at)}.`);
  if (storms.noPrecipAboveThreshold) notes.push("No rain above the precipitation threshold.");
  notes.push("Do not compare CAPE values across models.");
  return {
    lines: [headline, cape],
    class: "meteo-board-cell",
    title: notes.join(" "),
  };
}

function cellNode(cell: Cell, x: number, rowY: number, key: string, clipPathId?: string): SvgNode {
  const texts = cell.lines.map((line, index) =>
    svgText({ x, y: rowY + 24 + index * 13, class: cell.class }, line, `l-${index}`),
  );
  const children: SvgChild[] = cell.title
    ? [svgEl("title", undefined, cell.title), ...texts]
    : texts;
  const attrs: Record<string, SvgAttrValue> | undefined = clipPathId
    ? { "clip-path": `url(#${clipPathId})` }
    : undefined;
  return svgKeyed(key, "g", attrs, children);
}

/**
 * Builds the canonical renderer-independent `SvgNode` tree for a CompareBoard scene.
 * Shared across `renderCompareBoardSvg`, React `<CompareBoardSvg />`, and
 * custom-element `buildCompareBoardSvgDom`.
 */
export function buildCompareBoardSvgNode(
  scene: CompareBoardScene,
  options: RenderCompareBoardSvgOptions = {},
): SvgNode {
  const idPrefix = options.idPrefix ?? "meteo-board";
  const stylesheet =
    options.stylesheet === undefined ? DEFAULT_BOARD_STYLESHEET : options.stylesheet;
  const speedUnit: SpeedUnit = options.units?.speed ?? scene.units?.speed ?? "mps";
  const altUnit: AltitudeUnit = options.units?.altitude ?? scene.units?.altitude ?? "m";
  const sUnit = speedUnitLabel(speedUnit);
  const aUnit = altitudeUnitLabel(altUnit);
  const layout = compareBoardLayout(options.widthPx);
  const cols = layout.cols;
  const width = layout.width;
  const height = HEAD_H + scene.rows.length * ROW_H + layout.pad;
  const laneX = (fraction: number) => cols.lane.x + fraction * cols.lane.w;
  const titleId = `${idPrefix}-title`;
  const modelClipId = `${idPrefix}-col-model-clip`;
  const launchClipId = `${idPrefix}-col-launch-clip`;

  const isRowSelectable = (row: CompareBoardRow): boolean => {
    if (!options.onSelectModel) return false;
    if (options.selectableModels === undefined) return true;
    if (typeof options.selectableModels === "function") {
      return options.selectableModels(row.model, row);
    }
    return options.selectableModels.has(row.model);
  };
  const anySelectable = scene.rows.some(isRowSelectable);

  const body: SvgChild[] = [
    svgKeyed(
      "title",
      "title",
      { id: titleId },
      `Compare board — ${scene.dateKey} (${scene.timeZone}), ${scene.rows.length} member${scene.rows.length === 1 ? "" : "s"}`,
    ),
  ];
  if (stylesheet) body.push(svgStyle(stylesheet));

  body.push(
    svgKeyed(
      "defs",
      "defs",
      undefined,
      svgKeyed(
        "clip-model",
        "clipPath",
        { id: modelClipId },
        svgEl("rect", { x: cols.model.x - 1, y: 0, width: cols.model.w + 4, height }),
      ),
      svgKeyed(
        "clip-launch",
        "clipPath",
        { id: launchClipId },
        svgEl("rect", { x: cols.launch.x - 1, y: 0, width: cols.launch.w + 6, height }),
      ),
    ),
    svgKeyed("frame", "rect", {
      x: 0.5,
      y: 0.5,
      width: width - 1,
      height: height - 1,
      class: "meteo-board-frame",
    }),
  );

  const headY = 19;
  body.push(
    svgText({ x: cols.model.x, y: headY, class: "meteo-board-head" }, "MODEL", "h-model"),
    svgText(
      { x: cols.launch.x, y: headY, class: "meteo-board-head" },
      `LAUNCH ${sUnit}`,
      "h-launch",
    ),
    svgText({ x: cols.gust.x, y: headY, class: "meteo-board-head" }, `GUST ${sUnit}`, "h-gust"),
    svgText({ x: cols.aloft.x, y: headY, class: "meteo-board-head" }, `ALOFT ${sUnit}`, "h-aloft"),
    svgText({ x: cols.top.x, y: headY, class: "meteo-board-head" }, `TOP ${aUnit}`, "h-top"),
    svgText({ x: cols.storms.x, y: headY, class: "meteo-board-head" }, "STORMS", "h-storms"),
  );
  for (const tick of scene.axis.ticks) {
    body.push(
      svgText(
        {
          x: sh(laneX(tick.x)),
          y: headY,
          "text-anchor": "middle",
          class: "meteo-board-hour",
        },
        String(tick.hour).padStart(2, "0"),
        `hh-${tick.hour}`,
      ),
    );
  }

  scene.rows.forEach((row, index) => {
    const rowY = HEAD_H + index * ROW_H;
    const isSelected =
      options.selectedModel != null &&
      (options.selectedModel === row.model || options.selectedModel === row.member);
    const selectable = isRowSelectable(row);
    const modelLabel = options.modelLabels?.[row.model] ?? row.model;

    const parts: SvgChild[] = [];
    const words = rowWords(row, speedUnit, altUnit);
    if (words) parts.push(svgEl("title", undefined, words));

    if (isSelected || selectable) {
      parts.push(
        svgKeyed("bg", "rect", {
          x: 1,
          y: rowY,
          width: width - 2,
          height: ROW_H,
          ...(isSelected ? { class: "meteo-board-row-selected" } : { fill: "transparent" }),
        }),
      );
    }

    const modelTexts: SvgNode[] = [
      svgText(
        { x: cols.model.x, y: rowY + 20, class: "meteo-board-model" },
        fitColumnText(modelLabel, cols.model.w, 6.2),
        "m-name",
      ),
    ];
    const noteLines: Array<{ content: string; class: string }> = [];
    if (row.kind === "ensemble") noteLines.push({ content: "ENSEMBLE", class: "meteo-board-kind" });
    const note = voteWords(row.vote, altUnit);
    if (note) {
      noteLines.push({
        content: fitColumnText(note, cols.model.w, 4.9),
        class: "meteo-board-note",
      });
    }
    noteLines.forEach((line, lineIndex) => {
      modelTexts.push(
        svgText(
          { x: cols.model.x, y: rowY + 32 + lineIndex * 11, class: line.class },
          line.content,
          `m-n-${lineIndex}`,
        ),
      );
    });
    parts.push(svgKeyed("m-col", "g", { "clip-path": `url(#${modelClipId})` }, modelTexts));

    parts.push(
      svgKeyed("lane", "rect", {
        x: cols.lane.x,
        y: rowY + LANE_TOP,
        width: cols.lane.w,
        height: LANE_H,
        class: "meteo-board-lane",
      }),
    );
    for (const tick of scene.axis.ticks) {
      parts.push(
        svgKeyed(`tk-${tick.hour}`, "line", {
          x1: sh(laneX(tick.x)),
          y1: rowY + LANE_TOP,
          x2: sh(laneX(tick.x)),
          y2: rowY + LANE_TOP + LANE_H,
          class: "meteo-board-tick",
        }),
      );
    }
    parts.push(...laneMarkNodes(row, rowY, laneX));

    parts.push(
      cellNode(
        launchCell(row, speedUnit, cols.launch.w),
        cols.launch.x,
        rowY,
        "c-launch",
        launchClipId,
      ),
      cellNode(gustCell(row, speedUnit), cols.gust.x, rowY, "c-gust"),
      cellNode(aloftCell(row, speedUnit, altUnit), cols.aloft.x, rowY, "c-aloft"),
      cellNode(topCell(row, altUnit), cols.top.x, rowY, "c-top"),
      cellNode(stormsCell(row), cols.storms.x, rowY, "c-storms"),
    );

    const rowAttrs: Record<string, SvgAttrValue> = {
      class: selectable ? "meteo-board-row meteo-briefing-compare-row" : "meteo-board-row",
    };
    if (options.onSelectModel) {
      rowAttrs["data-model"] = row.model;
    }
    if (selectable) {
      rowAttrs["role"] = "button";
      rowAttrs["tabindex"] = 0;
      rowAttrs["aria-label"] = `Select model ${modelLabel}`;
      rowAttrs["aria-pressed"] = isSelected ? "true" : "false";
      rowAttrs["onClick"] = (() => {
        options.onSelectModel?.(row.model, row);
      }) as (event: never) => void;
      rowAttrs["onKeyDown"] = ((event: KeyboardEvent) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          options.onSelectModel?.(row.model, row);
        }
      }) as (event: never) => void;
    }

    body.push(svgKeyed(row.member, "g", rowAttrs, parts));
  });

  return svgEl(
    "svg",
    {
      xmlns: "http://www.w3.org/2000/svg",
      viewBox: `0 0 ${width} ${height}`,
      width,
      height,
      role: anySelectable ? "group" : "img",
      "aria-labelledby": titleId,
      class: "meteo-board",
    },
    body,
  );
}

/**
 * Serializes a compare-board scene to a self-contained SVG document —
 * the reference rendering, sized for goldens and documentation. Colour
 * is never the only encoding: windows, exceedance bars, cap marks, and
 * rain drops occupy distinct lane positions with distinct shapes,
 * clipped edges wear open chevrons, and every row and cell carries its
 * text equivalent as a <title>.
 */
export function renderCompareBoardSvg(
  scene: CompareBoardScene,
  options: RenderCompareBoardSvgOptions = {},
): string {
  return renderSvgString(buildCompareBoardSvgNode(scene, options));
}
