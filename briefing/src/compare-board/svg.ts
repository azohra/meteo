import { el, escapeXml, text } from "../xml.js";
import {
  altitudeUnitLabel,
  convertAltitude,
  convertSpeed,
  speedUnitLabel,
  type AltitudeUnit,
  type DisplayUnits,
  type SpeedUnit,
} from "../units.js";
import { COMPARE_BOARD_LAYOUT } from "./hit-test.js";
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

/* The lane's fixed vertical anatomy inside a row (row-relative y), from shared layout. */
const LANE_TOP = COMPARE_BOARD_LAYOUT.laneTop;
const LANE_H = COMPARE_BOARD_LAYOUT.laneHeight;
const BAR_TOP = COMPARE_BOARD_LAYOUT.barTop;
const BAR_H = COMPARE_BOARD_LAYOUT.barHeight;
const LIMIT_TOPS = COMPARE_BOARD_LAYOUT.limitTops;
const LIMIT_H = COMPARE_BOARD_LAYOUT.limitHeight;
const COLS = { pad: COMPARE_BOARD_LAYOUT.pad, ...COMPARE_BOARD_LAYOUT.cols };
const WIDTH = COMPARE_BOARD_LAYOUT.width;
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
    /* Clip flags keep a horizon from reading as a forecast: an edge at
       the document's own first/last hour is a data boundary. */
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

function laneMarks(row: CompareBoardRow, rowY: number, laneX: (x: number) => number): string {
  const parts: string[] = [];
  for (const window of row.windows) {
    const x0 = laneX(window.x0);
    const x1 = laneX(window.x1);
    parts.push(
      el("rect", {
        x: sh(x0),
        y: rowY + BAR_TOP,
        width: sh(Math.max(1, x1 - x0)),
        height: BAR_H,
        class: "meteo-board-window",
      }),
    );
    /* A clipped edge is a data boundary, not an opening or a decay — it
       wears an open chevron instead of ending like a forecast edge. */
    const chevron = (x: number, direction: 1 | -1) =>
      el("path", {
        d: `M${sh(x + 4 * direction)} ${rowY + BAR_TOP - 2} L${sh(x)} ${rowY + BAR_TOP + BAR_H / 2} L${sh(x + 4 * direction)} ${rowY + BAR_TOP + BAR_H + 2}`,
        class: "meteo-board-window-clip",
      });
    if (window.clippedAtStart) parts.push(chevron(x0 - 2, 1));
    if (window.clippedAtEnd) parts.push(chevron(x1 + 2, -1));
  }
  for (const exceedance of row.exceedances) {
    const top = rowY + LIMIT_TOPS[exceedance.quantity];
    for (const run of exceedance.runs) {
      const x0 = laneX(run.x0);
      const x1 = laneX(run.x1);
      parts.push(
        el("rect", {
          x: sh(x0),
          y: top,
          width: sh(Math.max(1, x1 - x0)),
          height: LIMIT_H,
          class: `meteo-board-limit meteo-board-limit-${exceedance.quantity}`,
        }),
      );
    }
  }
  if (row.storms?.capBreak) {
    const capBreak = row.storms.capBreak;
    const x0 = laneX(capBreak.x0);
    const x1 = laneX(capBreak.x1);
    if (capBreak.kind === "between") {
      parts.push(
        el("rect", {
          x: sh(x0),
          y: rowY + LANE_TOP,
          width: sh(Math.max(1, x1 - x0)),
          height: 4,
          class: "meteo-board-cap-span",
        }),
      );
    }
    parts.push(
      el("path", {
        d: `M${sh(x0)} ${rowY + LANE_TOP} l3.5 0 l-2 4 l3 0 l-5 6 l1.5 -4.5 l-3 0 z`,
        class: "meteo-board-cap",
      }),
    );
  }
  if (row.rainStart) {
    const x = laneX(row.rainStart.x);
    parts.push(
      el("path", {
        d: `M${sh(x)} ${rowY + LANE_TOP + LANE_H - 8} l2.4 4 a2.8 2.8 0 1 1 -4.8 0 z`,
        class: "meteo-board-rain",
      }),
    );
  }
  return parts.join("");
}

interface Cell {
  lines: string[];
  class: "meteo-board-cell" | "meteo-board-cell-blank" | "meteo-board-cell-over";
  title?: string;
}

const BLANK: Cell = { lines: ["—"], class: "meteo-board-cell-blank", title: "Not available" };

function launchCell(row: CompareBoardRow, speedUnit: SpeedUnit): Cell {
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
  return {
    lines: [
      `${sample(row.launch.start)} → ${sample(row.launch.end)} ${sUnit}`,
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

function cellText(cell: Cell, x: number, rowY: number): string {
  const body = cell.lines
    .map((line, index) => text({ x, y: rowY + 24 + index * 13, class: cell.class }, line))
    .join("");
  return cell.title ? el("g", {}, el("title", {}, escapeXml(cell.title)) + body) : body;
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
  const idPrefix = options.idPrefix ?? "meteo-board";
  const stylesheet =
    options.stylesheet === undefined ? DEFAULT_BOARD_STYLESHEET : options.stylesheet;
  const speedUnit: SpeedUnit = options.units?.speed ?? scene.units?.speed ?? "mps";
  const altUnit: AltitudeUnit = options.units?.altitude ?? scene.units?.altitude ?? "m";
  const sUnit = speedUnitLabel(speedUnit);
  const aUnit = altitudeUnitLabel(altUnit);
  const height = HEAD_H + scene.rows.length * ROW_H + COLS.pad;
  const laneX = (fraction: number) => COLS.lane.x + fraction * COLS.lane.w;

  const body: string[] = [];
  const titleId = `${idPrefix}-title`;
  body.push(
    el(
      "title",
      { id: titleId },
      escapeXml(
        `Compare board — ${scene.dateKey} (${scene.timeZone}), ${scene.rows.length} member${scene.rows.length === 1 ? "" : "s"}`,
      ),
    ),
  );
  if (stylesheet) body.push(el("style", {}, `\n${stylesheet}\n`));

  body.push(
    el("rect", {
      x: 0.5,
      y: 0.5,
      width: WIDTH - 1,
      height: height - 1,
      class: "meteo-board-frame",
    }),
  );

  /* Header: column names with units, and the axis hours over the lane. */
  const headY = 19;
  body.push(
    text({ x: COLS.model.x, y: headY, class: "meteo-board-head" }, "MODEL"),
    text({ x: COLS.launch.x, y: headY, class: "meteo-board-head" }, `LAUNCH ${sUnit}`),
    text({ x: COLS.gust.x, y: headY, class: "meteo-board-head" }, `GUST ${sUnit}`),
    text({ x: COLS.aloft.x, y: headY, class: "meteo-board-head" }, `ALOFT ${sUnit}`),
    text({ x: COLS.top.x, y: headY, class: "meteo-board-head" }, `TOP ${aUnit}`),
    text({ x: COLS.storms.x, y: headY, class: "meteo-board-head" }, "STORMS"),
  );
  for (const tick of scene.axis.ticks) {
    body.push(
      text(
        {
          x: sh(laneX(tick.x)),
          y: headY,
          "text-anchor": "middle",
          class: "meteo-board-hour",
        },
        String(tick.hour).padStart(2, "0"),
      ),
    );
  }

  scene.rows.forEach((row, index) => {
    const rowY = HEAD_H + index * ROW_H;
    const parts: string[] = [];
    const words = rowWords(row, speedUnit, altUnit);
    if (words) parts.push(el("title", {}, escapeXml(words)));
    if (
      options.selectedModel != null &&
      (options.selectedModel === row.model || options.selectedModel === row.member)
    ) {
      parts.push(
        el("rect", {
          x: 1,
          y: rowY,
          width: WIDTH - 2,
          height: ROW_H,
          class: "meteo-board-row-selected",
        }),
      );
    }

    const modelLabel = options.modelLabels?.[row.model] ?? row.model;
    parts.push(text({ x: COLS.model.x, y: rowY + 20, class: "meteo-board-model" }, modelLabel));
    const noteLines: Array<{ content: string; class: string }> = [];
    if (row.kind === "ensemble") noteLines.push({ content: "ENSEMBLE", class: "meteo-board-kind" });
    const note = voteWords(row.vote, altUnit);
    if (note) noteLines.push({ content: note, class: "meteo-board-note" });
    noteLines.forEach((line, lineIndex) => {
      parts.push(
        text({ x: COLS.model.x, y: rowY + 32 + lineIndex * 11, class: line.class }, line.content),
      );
    });

    parts.push(
      el("rect", {
        x: COLS.lane.x,
        y: rowY + LANE_TOP,
        width: COLS.lane.w,
        height: LANE_H,
        class: "meteo-board-lane",
      }),
    );
    for (const tick of scene.axis.ticks) {
      parts.push(
        el("line", {
          x1: sh(laneX(tick.x)),
          y1: rowY + LANE_TOP,
          x2: sh(laneX(tick.x)),
          y2: rowY + LANE_TOP + LANE_H,
          class: "meteo-board-tick",
        }),
      );
    }
    parts.push(laneMarks(row, rowY, laneX));

    parts.push(cellText(launchCell(row, speedUnit), COLS.launch.x, rowY));
    parts.push(cellText(gustCell(row, speedUnit), COLS.gust.x, rowY));
    parts.push(cellText(aloftCell(row, speedUnit, altUnit), COLS.aloft.x, rowY));
    parts.push(cellText(topCell(row, altUnit), COLS.top.x, rowY));
    parts.push(cellText(stormsCell(row), COLS.storms.x, rowY));

    body.push(el("g", { class: "meteo-board-row" }, parts.join("")));
  });

  return el(
    "svg",
    {
      xmlns: "http://www.w3.org/2000/svg",
      viewBox: `0 0 ${WIDTH} ${height}`,
      width: WIDTH,
      height,
      role: "img",
      "aria-labelledby": titleId,
      class: "meteo-board",
    },
    body.join(""),
  );
}
