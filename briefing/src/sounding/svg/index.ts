import { el, text, type AttrValue } from "../../xml.js";
import {
  convertPressure,
  pressureUnitLabel,
  speedUnitLabel,
  temperatureUnitLabel,
} from "../../units.js";
import { short } from "../../scene/path.js";
import type { SoundingKeySpec } from "../scene/key.js";
import type { SoundingBarb, SoundingScene } from "../scene/types.js";
import { DEFAULT_SOUNDING_STYLESHEET } from "./theme.js";

export {
  DEFAULT_SOUNDING_STYLESHEET,
  SOUNDING_BASE_TOKENS,
  SOUNDING_MARK_TOKENS,
  SOUNDING_TOKEN_DEFAULTS,
  SOUNDING_TRACE_TOKENS,
} from "./theme.js";

export interface RenderSoundingSvgOptions {
  /** Stylesheet embedded in a <style> block; defaults to DEFAULT_SOUNDING_STYLESHEET, and null omits it. */
  stylesheet?: string | null;
  /** Prefix for generated element ids — give each sounding on a page its own. Default "meteo-sounding". */
  idPrefix?: string;
}

export interface RenderSoundingKeySvgOptions extends RenderSoundingSvgOptions {
  /** Maximum SVG width in px; when set, key entries wrap onto multiple rows for narrow viewports. Omit for the single-row reference layout. */
  maxWidthPx?: number;
}

const DOT_RADIUS = 2.75;
const DOT_HALO_WIDTH = 2;
const LCL_RADIUS = 3.2;
const CALM_RADIUS = 3.6;

function renderBarb(barb: SoundingBarb, barbX: number): string {
  if (barb.calm) {
    return el("circle", {
      cx: short(barbX),
      cy: short(barb.y),
      r: CALM_RADIUS,
      class: "meteo-sounding-barb",
      "stroke-width": 1.1,
      fill: "none",
    });
  }
  const parts: string[] = [
    el("path", {
      d: barb.shaftPath,
      class: "meteo-sounding-barb",
      "stroke-width": 1.3,
      fill: "none",
      "stroke-linecap": "round",
    }),
  ];
  for (const pennant of barb.pennantPaths) {
    parts.push(el("path", { d: pennant, class: "meteo-sounding-barb-fill", "stroke-width": 1 }));
  }
  return el(
    "g",
    {
      transform: `translate(${short(barbX)} ${short(barb.y)}) rotate(${short(barb.directionDeg)})`,
    },
    parts.join(""),
  );
}

/** Serializes a sounding scene to a self-contained, deterministic SVG document string. */
export function renderSoundingSvg(
  scene: SoundingScene,
  options: RenderSoundingSvgOptions = {},
): string {
  const idPrefix = options.idPrefix ?? "meteo-sounding";
  const plotClipId = `${idPrefix}-plot-clip`;
  const stylesheet =
    options.stylesheet === undefined ? DEFAULT_SOUNDING_STYLESHEET : options.stylesheet;
  const { plotLeft, plotTop, plotWidth, plotHeight, barbX } = scene.scales;
  const plotBottom = plotTop + plotHeight;
  const plotRight = plotLeft + plotWidth;
  const body: string[] = [];

  if (stylesheet) body.push(el("style", {}, `\n${stylesheet}\n`));
  body.push(
    el(
      "defs",
      {},
      el(
        "clipPath",
        { id: plotClipId },
        el("rect", { x: plotLeft, y: plotTop, width: plotWidth, height: plotHeight }),
      ),
    ),
  );

  body.push(
    el("rect", {
      x: plotLeft,
      y: plotTop,
      width: plotWidth,
      height: plotHeight,
      class: "meteo-sounding-frame",
    }),
  );

  const useFeet = scene.units?.altitude === "ft";
  for (const tick of scene.axes.altitude) {
    body.push(
      el("line", {
        x1: plotLeft,
        y1: short(tick.y),
        x2: plotRight,
        y2: short(tick.y),
        class: "meteo-sounding-gridline",
        "stroke-width": 1,
        opacity: 0.28,
      }),
      text(
        {
          x: plotLeft - 8,
          y: short(tick.y + 3),
          "text-anchor": "end",
          class: "meteo-sounding-tick",
        },
        useFeet ? tick.labelFeet : tick.labelMetres,
      ),
    );
  }

  const pUnit = scene.units?.pressure ?? "hPa";
  body.push(
    text(
      { x: plotRight + 8, y: plotTop - 6, class: "meteo-sounding-unit meteo-sounding-mono" },
      pressureUnitLabel(pUnit),
    ),
  );
  // hPa ticks are secondary furniture — present, but muted below the
  // altitude labels they shadow.
  for (const tick of scene.axes.pressureAltitude) {
    if (tick.pressureHpa === null) continue;
    const pressureText =
      pUnit === "kPa"
        ? String(Math.round(convertPressure(tick.pressureHpa, "kPa") * 10) / 10)
        : String(tick.pressureHpa);
    body.push(
      el("line", {
        x1: plotRight,
        y1: short(tick.y),
        x2: plotRight + 4,
        y2: short(tick.y),
        class: "meteo-sounding-gridline",
        "stroke-width": 1,
        opacity: 0.6,
      }),
      text(
        {
          x: plotRight + 8,
          y: short(tick.y + 3),
          class: "meteo-sounding-tick meteo-sounding-mono",
          opacity: 0.7,
        },
        pressureText,
      ),
    );
  }

  for (const tick of scene.axes.temperature) {
    body.push(
      el("line", {
        x1: short(tick.x),
        x2: short(tick.x),
        y1: plotTop,
        y2: plotBottom,
        class: "meteo-sounding-gridline",
        "stroke-width": 0.6,
        opacity: 0.12,
      }),
      text(
        {
          x: short(tick.x),
          y: plotBottom + 16,
          "text-anchor": "middle",
          class: "meteo-sounding-tick meteo-sounding-mono",
        },
        tick.label,
      ),
    );
  }
  body.push(
    text(
      {
        x: short(plotLeft + plotWidth / 2),
        y: plotBottom + 30,
        "text-anchor": "middle",
        class: "meteo-sounding-unit",
      },
      temperatureUnitLabel(scene.units?.temperature ?? "C"),
    ),
  );
  if (scene.barbs.length > 0) {
    body.push(
      text(
        {
          x: short(barbX),
          y: plotTop - 6,
          "text-anchor": "middle",
          class: "meteo-sounding-unit meteo-sounding-mono",
        },
        speedUnitLabel(scene.units?.speed ?? "kmh"),
      ),
    );
  }

  const clipped: string[] = [];
  for (const curve of scene.adiabats?.dry ?? []) {
    clipped.push(
      el("path", {
        d: curve.path,
        class: "meteo-sounding-dry-adiabat",
        "stroke-width": 0.8,
      }),
    );
  }
  for (const curve of scene.adiabats?.moist ?? []) {
    clipped.push(
      el("path", {
        d: curve.path,
        class: "meteo-sounding-moist-adiabat",
        "stroke-width": 0.8,
      }),
    );
  }
  if (scene.buoyancy?.positivePath) {
    clipped.push(
      el("path", {
        d: scene.buoyancy.positivePath,
        class: "meteo-sounding-buoyancy-pos",
      }),
    );
  }
  if (scene.buoyancy?.negativePath) {
    clipped.push(
      el("path", {
        d: scene.buoyancy.negativePath,
        class: "meteo-sounding-buoyancy-neg",
      }),
    );
  }
  if (scene.triggerTemperature) {
    clipped.push(
      el("path", {
        d: scene.triggerTemperature.path,
        class: "meteo-sounding-trigger-line",
        "stroke-width": 1.2,
      }),
    );
  }
  for (const mark of scene.marks) {
    if (mark.band) {
      clipped.push(
        el("rect", {
          x: plotLeft,
          y: short(mark.band.yHigh),
          width: plotWidth,
          height: short(Math.max(0, mark.band.yLow - mark.band.yHigh)),
          class: `${mark.className}-band`,
        }),
      );
    }
    const line: Record<string, AttrValue> = {
      x1: plotLeft,
      x2: plotRight,
      y1: short(mark.y),
      y2: short(mark.y),
      class: mark.className,
      "stroke-width": 1.3,
    };
    if (mark.dash) line["stroke-dasharray"] = mark.dash;
    clipped.push(el("line", line));
  }

  for (const trace of scene.traces) {
    if (trace.bandPath) {
      clipped.push(el("path", { d: trace.bandPath, class: `${trace.className}-band` }));
    }
  }
  // Hierarchy in paint order too: the dashed parcel derivation sits under
  // the solid environment traces, and every published-level dot sits over
  // every line.
  const tracePath = (trace: (typeof scene.traces)[number]) => {
    if (trace.segmentPath === "") return;
    const attrs: Record<string, AttrValue> = {
      d: trace.segmentPath,
      class: trace.className,
      fill: "none",
      "stroke-width": trace.strokeWidth,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    };
    if (trace.dash) attrs["stroke-dasharray"] = trace.dash;
    clipped.push(el("path", attrs));
  };
  for (const trace of scene.traces) if (trace.key === "parcel") tracePath(trace);
  for (const trace of scene.traces) if (trace.key !== "parcel") tracePath(trace);
  for (const trace of scene.traces) {
    if (trace.key === "parcel") continue;
    for (const sample of trace.samples) {
      clipped.push(
        el("circle", {
          cx: short(sample.x),
          cy: short(sample.y),
          r: DOT_RADIUS,
          class: `${trace.className}-dot`,
          "stroke-width": DOT_HALO_WIDTH,
        }),
      );
    }
  }

  if (scene.lcl) {
    clipped.push(
      el("circle", {
        cx: short(scene.lcl.x),
        cy: short(scene.lcl.y),
        r: LCL_RADIUS,
        class: "meteo-sounding-lcl",
        "stroke-width": 1.2,
      }),
    );
  }

  if (clipped.length > 0) {
    body.push(el("g", { "clip-path": `url(#${plotClipId})` }, `\n${clipped.join("\n")}\n`));
  }

  // Mark and LCL labels: collision-solved by the scene, printed in ink
  // over the traces; a nudged label carries a leader tick — in the mark's
  // own hue — back to the true height.
  for (const label of scene.markLabels) {
    if (label.leader) {
      body.push(
        el("line", {
          x1: short(label.leader.x),
          x2: short(label.leader.x),
          y1: short(label.leader.y1),
          y2: short(label.leader.y2),
          class: label.className,
          "stroke-width": 1,
        }),
      );
    }
    body.push(
      text(
        {
          x: short(label.x),
          y: short(label.y),
          "text-anchor": label.anchor,
          class: "meteo-sounding-mark-label meteo-sounding-haloed-text",
          "stroke-width": 2.5,
        },
        label.text,
      ),
    );
  }

  // Trace identity labels: the chip wears the trace's colour and real
  // dash; the word wears ink.
  for (const trace of scene.traces) {
    const chipAttrs: Record<string, AttrValue> = {
      x1: short(trace.label.chip.x1),
      x2: short(trace.label.chip.x2),
      y1: short(trace.label.chip.y),
      y2: short(trace.label.chip.y),
      class: trace.className,
      "stroke-width": trace.strokeWidth,
      "stroke-linecap": "round",
    };
    if (trace.dash) chipAttrs["stroke-dasharray"] = trace.dash;
    body.push(
      el("line", chipAttrs),
      text(
        {
          x: short(trace.label.x),
          y: short(trace.label.y),
          "text-anchor": trace.label.anchor,
          class: "meteo-sounding-trace-label meteo-sounding-haloed-text",
          "stroke-width": 2.5,
        },
        trace.label.text,
      ),
    );
  }

  if (scene.triggerTemperature) {
    const trig = scene.triggerTemperature;
    const tx = Math.min(plotRight - 4, Math.max(plotLeft + 4, trig.x));
    const anchor = tx > plotLeft + plotWidth * 0.62 ? "end" : "start";
    const labelX = anchor === "end" ? tx - 6 : tx + 6;
    body.push(
      el("path", {
        d: `M${short(trig.x)} ${short(trig.y - 5)} L${short(trig.x + 4)} ${short(trig.y + 2)} L${short(trig.x - 4)} ${short(trig.y + 2)} Z`,
        class: "meteo-sounding-trigger",
        "stroke-width": 1.1,
      }),
      text(
        {
          x: short(labelX),
          y: short(trig.y - 6),
          "text-anchor": anchor,
          class: "meteo-sounding-trigger-label meteo-sounding-haloed-text meteo-sounding-mono",
          "stroke-width": 2.4,
        },
        trig.label,
      ),
    );
  }

  for (const barb of scene.barbs) body.push(renderBarb(barb, barbX));

  if (scene.selection) {
    body.push(
      el("line", {
        x1: short(scene.selection.x1),
        x2: short(scene.selection.x2),
        y1: short(scene.selection.y),
        y2: short(scene.selection.y),
        class: "meteo-sounding-selection-line",
        "stroke-width": 1.2,
        "stroke-dasharray": "3 4",
      }),
    );
    if (scene.selection.barb) {
      body.push(
        el("circle", {
          cx: short(barbX),
          cy: short(scene.selection.barb.y),
          r: 11,
          class: "meteo-sounding-selection-ring",
          "stroke-width": 1.4,
        }),
      );
    }
  }

  body.push(
    text(
      {
        x: short(plotLeft + plotWidth / 2),
        y: scene.height - 5,
        "text-anchor": "middle",
        class: "meteo-sounding-note",
      },
      scene.capNote,
    ),
  );

  return el(
    "svg",
    {
      xmlns: "http://www.w3.org/2000/svg",
      viewBox: `0 0 ${short(scene.width)} ${short(scene.height)}`,
      role: "img",
      "aria-label": scene.ariaLabel,
      class: "meteo-sounding",
    },
    `\n${body.join("\n")}\n`,
  );
}

const KEY_PAD = 12;
const KEY_LABEL_CHAR_PX = 5.8;
const KEY_SWATCH_W = 26;
const KEY_CHIP_W = 24;
const KEY_CHIP_H = 9;
const KEY_LABEL_GAP = 6;
const KEY_ENTRY_GAP = 18;
const KEY_ROW_H = 26;

type KeyRowItem =
  | { kind: "line"; label: string; className: string; dash: string | null; strokeWidth: number }
  | { kind: "dot"; label: string; className: string }
  | { kind: "calm"; label: string; className: string }
  | { kind: "chip"; label: string; className: string };

function keyRowItems(spec: SoundingKeySpec): KeyRowItem[][] {
  const traces: KeyRowItem[] = spec.series.map((entry) => ({
    kind: "line" as const,
    label: entry.label,
    className: entry.className,
    dash: entry.dash,
    strokeWidth: entry.strokeWidth,
  }));
  if (spec.levelDot) {
    traces.push({
      kind: "dot",
      label: spec.levelDot.label,
      className: "meteo-sounding-temp-dot",
    });
  }
  if (spec.band)
    traces.push({ kind: "chip", label: spec.band.label, className: "meteo-sounding-key-band" });
  if (spec.calm)
    traces.push({ kind: "calm", label: spec.calm.label, className: "meteo-sounding-barb" });
  const marks: KeyRowItem[] = spec.marks.map((entry) => ({
    kind: "line" as const,
    label: entry.label,
    className: entry.className,
    dash: entry.dash,
    strokeWidth: 1.3,
  }));
  if (spec.lcl) marks.push({ kind: "dot", label: spec.lcl.label, className: "meteo-sounding-lcl" });
  return [traces, marks].filter((row) => row.length > 0);
}

/**
 * Serializes a sounding key spec (scene/buildSoundingKeySpec) to a
 * self-contained SVG string; swatches draw with each entry's real dash,
 * stroke width, and class, so the tokens theme the key exactly as they
 * theme the chart. Default `idPrefix` is "meteo-sounding-key".
 */
export function renderSoundingKeySvg(
  spec: SoundingKeySpec,
  options: RenderSoundingKeySvgOptions = {},
): string {
  const idPrefix = options.idPrefix ?? "meteo-sounding-key";
  const stylesheet =
    options.stylesheet === undefined ? DEFAULT_SOUNDING_STYLESHEET : options.stylesheet;
  const rawRows = keyRowItems(spec);
  const swatchWidth = (item: KeyRowItem) => {
    if (item.kind === "line") return KEY_SWATCH_W;
    if (item.kind === "chip") return KEY_CHIP_W;
    if (item.kind === "calm") return 2 * CALM_RADIUS + 4;
    return 2 * DOT_RADIUS + 4;
  };
  const itemWidth = (item: KeyRowItem) =>
    swatchWidth(item) + KEY_LABEL_GAP + Math.ceil(item.label.length * KEY_LABEL_CHAR_PX);
  const rowWidth = (row: KeyRowItem[]) =>
    row.reduce((sum, item) => sum + itemWidth(item), 0) +
    KEY_ENTRY_GAP * Math.max(row.length - 1, 0);

  const rows: KeyRowItem[][] = [];
  if (options.maxWidthPx !== undefined && options.maxWidthPx > 0) {
    const innerBudget = Math.max(1, options.maxWidthPx - 2 * KEY_PAD);
    for (const sourceRow of rawRows) {
      let current: KeyRowItem[] = [];
      let currentW = 0;
      for (const item of sourceRow) {
        const w = itemWidth(item);
        if (current.length > 0 && currentW + KEY_ENTRY_GAP + w > innerBudget) {
          rows.push(current);
          current = [item];
          currentW = w;
        } else {
          currentW = current.length === 0 ? w : currentW + KEY_ENTRY_GAP + w;
          current.push(item);
        }
      }
      if (current.length > 0) rows.push(current);
    }
  } else {
    rows.push(...rawRows);
  }

  const naturalWidth = Math.max(...rows.map(rowWidth), 0) + 2 * KEY_PAD;
  const width =
    options.maxWidthPx !== undefined && options.maxWidthPx > 0
      ? Math.max(options.maxWidthPx, naturalWidth)
      : naturalWidth;
  const height = rows.length * KEY_ROW_H + 12;

  const body: string[] = [];
  if (stylesheet) body.push(el("style", {}, `\n${stylesheet}\n`));

  rows.forEach((row, rowIndex) => {
    let x = KEY_PAD;
    const swatchY = 6 + rowIndex * KEY_ROW_H + KEY_ROW_H / 2;
    for (const item of row) {
      if (item.kind === "line") {
        const attrs: Record<string, AttrValue> = {
          d: `M${short(x)} ${short(swatchY)} H${short(x + KEY_SWATCH_W)}`,
          class: item.className,
          fill: "none",
          "stroke-width": item.strokeWidth,
          "stroke-linecap": "round",
        };
        if (item.dash) attrs["stroke-dasharray"] = item.dash;
        body.push(el("path", attrs));
        x += KEY_SWATCH_W;
      } else if (item.kind === "dot") {
        body.push(
          el("circle", {
            cx: short(x + DOT_RADIUS + 2),
            cy: short(swatchY),
            r: DOT_RADIUS,
            class: item.className,
            "stroke-width": 1,
          }),
        );
        x += 2 * DOT_RADIUS + 4;
      } else if (item.kind === "calm") {
        body.push(
          el("circle", {
            cx: short(x + CALM_RADIUS + 2),
            cy: short(swatchY),
            r: CALM_RADIUS,
            class: item.className,
            "stroke-width": 1.1,
            fill: "none",
          }),
        );
        x += 2 * CALM_RADIUS + 4;
      } else {
        body.push(
          el("rect", {
            x: short(x),
            y: short(swatchY - KEY_CHIP_H / 2),
            width: KEY_CHIP_W,
            height: KEY_CHIP_H,
            class: item.className,
          }),
          el("rect", {
            x: short(x),
            y: short(swatchY - KEY_CHIP_H / 2),
            width: KEY_CHIP_W,
            height: KEY_CHIP_H,
            class: "meteo-sounding-key-frame",
            "stroke-width": 0.7,
          }),
        );
        x += KEY_CHIP_W;
      }
      x += KEY_LABEL_GAP;
      body.push(
        text(
          { x: short(x), y: short(swatchY + 3.5), class: "meteo-sounding-key-label" },
          item.label,
        ),
      );
      x += Math.ceil(item.label.length * KEY_LABEL_CHAR_PX) + KEY_ENTRY_GAP;
    }
  });

  const labels = rows.flat().map((item) => item.label);
  return el(
    "svg",
    {
      xmlns: "http://www.w3.org/2000/svg",
      id: idPrefix,
      viewBox: `0 0 ${short(width)} ${short(height)}`,
      role: "img",
      "aria-label": `Sounding key: ${labels.join(", ") || "empty"}.`,
      class: "meteo-sounding meteo-sounding-key",
    },
    `\n${body.join("\n")}\n`,
  );
}
