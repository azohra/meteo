import { convertTemperature, M_TO_FT, type TemperatureUnit } from "../units.js";
import type {
  BarbPlacement,
  MeteogramScene,
  SceneSelection,
  StationObservationMark,
} from "../scene/types.js";
import { layoutKeySpec, type KeySpec } from "../scene/key.js";
import { short } from "../scene/path.js";
import {
  renderSvgString,
  svgEl,
  svgKeyed,
  svgMultiline,
  svgStyle,
  svgText,
  type SvgAttrValue,
  type SvgChild,
  type SvgNode,
} from "./node.js";
import { DEFAULT_STYLESHEET } from "./theme.js";

export {
  DEFAULT_STYLESHEET,
  FIELD_STYLE_DEFAULTS,
  GRAM_BASE_TOKENS,
  SERIES_TOKENS,
  STABILITY_TOKEN_DEFAULTS,
  TOKEN_DEFAULTS,
} from "./theme.js";
export {
  renderSvgString,
  svgEl,
  svgKeyed,
  svgMultiline,
  svgStyle,
  svgText,
  type SvgAttrValue,
  type SvgChild,
  type SvgNode,
} from "./node.js";

export interface RenderMeteogramSvgOptions {
  /** Stylesheet embedded in a <style> block; defaults to DEFAULT_STYLESHEET, and null omits it. */
  stylesheet?: string | null;
  /** Prefix for generated element ids — give each Meteogram on a page its own so pattern ids cannot collide. Default "meteo-gram". */
  idPrefix?: string;
  /** Include `scene.selection` inside the static tree (default true; interactive React/DOM bindings set false and mount the selection layer separately). */
  includeSelection?: boolean;
}

export interface RenderKeySvgOptions extends RenderMeteogramSvgOptions {
  /** Maximum SVG width in px; when set, key items wrap cleanly onto multiple rows for mobile viewports. Omit to keep the single-row reference layout. */
  maxWidthPx?: number;
}

function stripScaleLabel(value: number): string {
  return String(Math.round(value * 10) / 10);
}

function compactFeetLabel(altitudeM: number): string {
  const feet = Math.round(altitudeM * M_TO_FT);
  if (feet < 1000) return String(feet);
  return `${(feet / 1000).toFixed(1)}k`;
}

function fitPlotLabel(text: string, maxWidthPx: number, charPx: number): string {
  const maxChars = Math.max(8, Math.floor(maxWidthPx / charPx));
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars - 1).trimEnd()}…`;
}

function barbNodes(barb: BarbPlacement, key: string): SvgNode[] {
  if (barb.calm) {
    const shared = {
      cx: short(barb.x),
      cy: short(barb.y),
      r: short(3.6 * barb.scale),
      fill: "none",
    };
    return [
      svgKeyed(`${key}-h`, "circle", {
        ...shared,
        class: "meteo-gram-barb-halo",
        "stroke-width": 2.4,
      }),
      svgKeyed(`${key}-m`, "circle", { ...shared, class: "meteo-gram-barb", "stroke-width": 1.1 }),
    ];
  }
  const parts: SvgNode[] = [
    svgKeyed("sh-h", "path", {
      d: barb.shaftPath,
      class: "meteo-gram-barb-halo",
      "stroke-width": 2.6,
      fill: "none",
      "stroke-linecap": "round",
    }),
    ...barb.pennantPaths.map((pennant, idx) =>
      svgKeyed(`ph-${idx}`, "path", {
        d: pennant,
        class: "meteo-gram-barb-fill-halo",
        "stroke-width": 1,
      }),
    ),
    svgKeyed("sh", "path", {
      d: barb.shaftPath,
      class: "meteo-gram-barb",
      "stroke-width": 1.3,
      fill: "none",
      "stroke-linecap": "round",
    }),
    ...barb.pennantPaths.map((pennant, idx) =>
      svgKeyed(`p-${idx}`, "path", {
        d: pennant,
        class: "meteo-gram-barb-fill",
        "stroke-width": 1,
      }),
    ),
  ];
  return [
    svgKeyed(
      key,
      "g",
      {
        transform: `translate(${short(barb.x)} ${short(barb.y)}) rotate(${short(barb.directionDeg)}) scale(${barb.scale})`,
      },
      parts,
    ),
  ];
}

function stationMarkNode(
  mark: StationObservationMark,
  lane: NonNullable<MeteogramScene["stationOverlay"]>["lane"],
  temperatureUnit: TemperatureUnit,
  key: string,
): SvgNode {
  const parts: SvgChild[] = [];
  const tipParts: string[] = [mark.observedAt.slice(11, 16) + "Z"];
  if (mark.windLabel) tipParts.push(`wind ${mark.windLabel}`);
  if (mark.windDirectionDeg !== null) tipParts.push(`${Math.round(mark.windDirectionDeg)}°`);
  const tempText =
    mark.tempLabel ??
    (mark.temperatureC !== null
      ? `${Math.round(convertTemperature(mark.temperatureC, temperatureUnit))}°`
      : null);
  if (tempText) tipParts.push(tempText);
  parts.push(svgEl("title", undefined, tipParts.join(" · ")));

  if (mark.barb) {
    if (mark.barb.calm) {
      const shared = {
        cx: short(mark.x),
        cy: short(mark.y),
        r: short(3.6 * mark.barb.scale),
        fill: "none",
      };
      parts.push(
        svgKeyed("calm-h", "circle", {
          ...shared,
          class: "meteo-gram-station-barb-halo",
          "stroke-width": 2.4,
        }),
        svgKeyed("calm-m", "circle", {
          ...shared,
          class: "meteo-gram-station-barb",
          "stroke-width": 1.4,
        }),
      );
    } else {
      const barbParts: SvgNode[] = [
        svgKeyed("sh-h", "path", {
          d: mark.barb.shaftPath,
          class: "meteo-gram-station-barb-halo",
          "stroke-width": 2.6,
          fill: "none",
          "stroke-linecap": "round",
        }),
        ...mark.barb.pennantPaths.map((pennant, idx) =>
          svgKeyed(`ph-${idx}`, "path", {
            d: pennant,
            class: "meteo-gram-station-barb-fill-halo",
            "stroke-width": 1,
          }),
        ),
        svgKeyed("sh", "path", {
          d: mark.barb.shaftPath,
          class: "meteo-gram-station-barb",
          "stroke-width": 1.5,
          fill: "none",
          "stroke-linecap": "round",
        }),
        ...mark.barb.pennantPaths.map((pennant, idx) =>
          svgKeyed(`p-${idx}`, "path", {
            d: pennant,
            class: "meteo-gram-station-barb-fill",
            "stroke-width": 1,
          }),
        ),
      ];
      parts.push(
        svgKeyed(
          "barb",
          "g",
          {
            transform: `translate(${short(mark.x)} ${short(mark.y)}) rotate(${short(mark.barb.directionDeg)}) scale(${mark.barb.scale})`,
          },
          barbParts,
        ),
      );
    }
  }
  const r = 2.8;
  parts.push(
    svgKeyed("anchor", "path", {
      d: `M${short(mark.x)} ${short(mark.y - r)} L${short(mark.x + r)} ${short(mark.y)} L${short(mark.x)} ${short(mark.y + r)} L${short(mark.x - r)} ${short(mark.y)} Z`,
      class: "meteo-gram-station-anchor",
      "stroke-width": 1.1,
    }),
  );
  if (mark.windLabel) {
    parts.push(
      svgText(
        {
          x: short(mark.x),
          y: short(lane.windLabelY),
          "text-anchor": "middle",
          class: "meteo-gram-station-wind meteo-gram-mono",
        },
        mark.windLabel,
        "wind",
      ),
    );
  }
  if (tempText) {
    parts.push(
      svgText(
        {
          x: short(mark.x),
          y: short(lane.tempLabelY),
          "text-anchor": "middle",
          class: "meteo-gram-station-temp meteo-gram-mono",
        },
        tempText,
        "temp",
      ),
    );
  }
  return svgKeyed(key, "g", undefined, parts);
}

/**
 * One wind-window mark: colour is never the only encoding, so the two
 * states also differ in shape — in-window hours draw a filled triangle,
 * out-of-window hours an open circle.
 */
function windWindowMarkNode(x: number, y: number, inWindow: boolean, key: string): SvgNode {
  if (inWindow) {
    return svgKeyed(key, "path", {
      d: `M${short(x)} ${short(y - 3.2)} L${short(x + 3)} ${short(y + 2.4)} L${short(x - 3)} ${short(y + 2.4)} Z`,
      class: "meteo-gram-wind-window-in",
    });
  }
  return svgKeyed(key, "circle", {
    cx: short(x),
    cy: short(y),
    r: 2.4,
    class: "meteo-gram-wind-window-out",
    fill: "none",
    "stroke-width": 1.2,
  });
}

/** Builds the canonical Meteogram selection overlay nodes (column tint, centre hairline, optional barb ring). */
export function buildMeteogramSelectionNodes(selection: SceneSelection | null): SvgNode[] {
  if (!selection) return [];
  const centre = short(selection.centerX);
  const nodes: SvgNode[] = [
    svgKeyed("sel-col", "rect", {
      x: short(selection.x),
      y: short(selection.top),
      width: short(selection.width),
      height: short(selection.bottom - selection.top),
      class: "meteo-gram-selection-column",
    }),
    svgKeyed("sel-line", "line", {
      x1: centre,
      x2: centre,
      y1: short(selection.top),
      y2: short(selection.bottom),
      class: "meteo-gram-selection-line",
      "stroke-width": 1.2,
      "stroke-dasharray": "3 4",
    }),
  ];
  if (selection.barb) {
    nodes.push(
      svgKeyed("sel-ring", "circle", {
        cx: short(selection.barb.x),
        cy: short(selection.barb.y),
        r: short(12 * selection.barb.scale),
        class: "meteo-gram-selection-ring",
        fill: "none",
        "stroke-width": 1.4,
      }),
    );
  }
  return nodes;
}

/** Root `<svg>` attributes for a Meteogram scene (shared by static and interactive renderers). */
export function meteogramSvgRootAttrs(scene: MeteogramScene): Record<string, SvgAttrValue> {
  const rightMargin = scene.width - scene.scales.plotLeft - scene.scales.plotWidth;
  const compact = scene.scales.plotLeft < 58 || rightMargin < 58 || scene.scales.columnWidth < 26;
  return {
    xmlns: "http://www.w3.org/2000/svg",
    viewBox: `0 0 ${short(scene.width)} ${short(scene.height)}`,
    width: short(scene.width),
    height: short(scene.height),
    role: "img",
    "aria-label": scene.ariaLabel,
    class: compact ? "meteo-gram meteo-gram-compact" : "meteo-gram",
  };
}

/** Builds the canonical renderer-independent `SvgNode` tree for a Meteogram scene. */
export function buildMeteogramSvgNode(
  scene: MeteogramScene,
  options: RenderMeteogramSvgOptions = {},
): SvgNode {
  const idPrefix = options.idPrefix ?? "meteo-gram";
  const stylesheet = options.stylesheet === undefined ? DEFAULT_STYLESHEET : options.stylesheet;
  const includeSelection = options.includeSelection !== false;
  const { plotLeft, plotTop, plotWidth, plotHeight, columnWidth } = scene.scales;
  const plotBottom = plotTop + plotHeight;
  const rightMargin = scene.width - plotLeft - plotWidth;
  const leftGap = plotLeft < 58 ? 5 : 8;
  const rightGap = rightMargin < 58 ? 5 : 8;
  const axisLabelStride = columnWidth < 24 ? Math.max(1, Math.ceil(24 / columnWidth)) : 1;
  const body: SvgChild[] = [];

  if (stylesheet) body.push(svgStyle(stylesheet));

  const hatchId = `${idPrefix}-cloud-hatch`;
  const plotClipId = `${idPrefix}-plot-clip`;
  const stationClipId = `${idPrefix}-station-clip`;
  const defs: SvgNode[] = [
    svgKeyed(
      "hatch",
      "pattern",
      {
        id: hatchId,
        width: 7,
        height: 7,
        patternUnits: "userSpaceOnUse",
        patternTransform: "rotate(45)",
      },
      svgEl("line", {
        x1: 0,
        y1: 0,
        x2: 0,
        y2: 7,
        class: "meteo-gram-cloud-hatch-line",
        "stroke-width": 1.2,
      }),
    ),
    svgKeyed(
      "plot-clip",
      "clipPath",
      { id: plotClipId },
      svgEl("rect", {
        x: short(plotLeft),
        y: short(plotTop),
        width: short(plotWidth),
        height: short(plotHeight),
      }),
    ),
  ];
  for (const strip of scene.strips) {
    defs.push(
      svgKeyed(
        `strip-clip-${strip.key}`,
        "clipPath",
        { id: `${idPrefix}-strip-${strip.key}-clip` },
        svgEl("rect", {
          x: short(plotLeft),
          y: short(strip.top),
          width: short(plotWidth),
          height: short(strip.height),
        }),
      ),
    );
  }
  if (scene.stationOverlay) {
    defs.push(
      svgKeyed(
        "station-clip",
        "clipPath",
        { id: stationClipId },
        svgEl("rect", {
          x: short(plotLeft),
          y: short(scene.stationOverlay.lane.top),
          width: short(plotWidth),
          height: short(scene.stationOverlay.lane.height),
        }),
      ),
    );
  }
  body.push(svgKeyed("defs", "defs", undefined, defs));

  if (scene.stripDivider) {
    body.push(
      svgKeyed("strip-div", "line", {
        x1: plotLeft,
        y1: short(scene.stripDivider.y),
        x2: plotLeft + plotWidth,
        y2: short(scene.stripDivider.y),
        class: "meteo-gram-strip-divider",
      }),
      svgText(
        {
          x: plotLeft + plotWidth,
          y: short(scene.stripDivider.y - 3),
          "text-anchor": "end",
          class: "meteo-gram-strip-divider-label",
        },
        scene.stripDivider.label,
        "strip-div-lbl",
      ),
    );
  }

  for (const strip of scene.strips) {
    const stripClipId = `${idPrefix}-strip-${strip.key}-clip`;
    body.push(
      svgKeyed(`sf-${strip.key}`, "rect", {
        x: plotLeft,
        y: strip.top,
        width: plotWidth,
        height: strip.height,
        class: "meteo-gram-strip-frame",
        "stroke-width": 0.7,
      }),
      svgKeyed(`sm-${strip.key}`, "line", {
        x1: plotLeft,
        y1: short(strip.top + strip.height / 2),
        x2: plotLeft + plotWidth,
        y2: short(strip.top + strip.height / 2),
        class: "meteo-gram-gridline",
        "stroke-width": 0.6,
        "stroke-dasharray": "2 4",
        opacity: 0.45,
      }),
    );
    const stripContent: SvgNode[] = [];
    if (strip.measuredToX !== undefined) {
      stripContent.push(
        svgKeyed("pending", "rect", {
          x: short(strip.measuredToX),
          y: strip.top,
          width: short(plotLeft + plotWidth - strip.measuredToX),
          height: strip.height,
          class: "meteo-gram-strip-pending",
        }),
      );
    }
    (strip.cells ?? []).forEach((cell, idx) => {
      if (!cell) return;
      const attrs: Record<string, SvgAttrValue> = {
        x: short(cell.x),
        y: strip.top,
        width: short(cell.width),
        height: strip.height,
        class: cell.className,
      };
      if (cell.opacity !== undefined) attrs["opacity"] = short(cell.opacity);
      stripContent.push(svgKeyed(`c-${idx}`, "rect", attrs));
    });
    (strip.rows ?? []).forEach((row, rIdx) => {
      row.cells.forEach((cell, cIdx) => {
        if (!cell) return;
        const attrs: Record<string, SvgAttrValue> = {
          x: short(cell.x),
          y: short(row.top),
          width: short(cell.width),
          height: short(row.height),
          class: cell.className,
        };
        if (cell.opacity !== undefined) attrs["opacity"] = short(cell.opacity);
        stripContent.push(svgKeyed(`r-${rIdx}-${cIdx}`, "rect", attrs));
      });
    });
    if (strip.bandPath) {
      stripContent.push(
        svgKeyed("band", "path", { d: strip.bandPath, class: `${strip.className}-band` }),
      );
    }
    if (strip.areaPath) {
      stripContent.push(
        svgKeyed("area", "path", {
          d: strip.areaPath,
          class: `${strip.className}-area`,
          opacity: 0.3,
        }),
      );
    }
    if (strip.linePath) {
      stripContent.push(
        svgKeyed("line", "path", {
          d: strip.linePath,
          class: strip.className,
          fill: "none",
          "stroke-width": 1.7,
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        }),
      );
    }
    (strip.dots ?? []).forEach((dot, idx) => {
      stripContent.push(
        svgKeyed(`d-${idx}`, "circle", {
          cx: short(dot.x),
          cy: short(dot.y),
          r: 1.8,
          class: `${strip.className}-dot`,
        }),
      );
    });
    (strip.degradedDots ?? []).forEach((dot, idx) => {
      stripContent.push(
        svgKeyed(`dd-${idx}`, "circle", {
          cx: short(dot.x),
          cy: short(dot.y),
          r: 1.8,
          class: `${strip.className}-degraded-dot`,
        }),
      );
    });
    if (stripContent.length > 0) {
      body.push(
        svgKeyed(`sc-${strip.key}`, "g", { "clip-path": `url(#${stripClipId})` }, stripContent),
      );
    }
    (strip.rows ?? []).forEach((row, rIdx) => {
      body.push(
        svgText(
          {
            x: plotLeft + plotWidth + rightGap,
            y: short(row.top + row.height / 2 + 2.5),
            class: "meteo-gram-strip-row-label meteo-gram-mono",
          },
          row.label,
          `sr-${strip.key}-${rIdx}`,
        ),
      );
    });
    body.push(
      svgText(
        {
          x: plotLeft - leftGap,
          y: short(strip.top + 9),
          "text-anchor": "end",
          class: "meteo-gram-strip-name",
        },
        strip.label,
        `sn-${strip.key}`,
      ),
      svgText(
        {
          x: plotLeft - leftGap,
          y: short(strip.top + 19.5),
          "text-anchor": "end",
          class: "meteo-gram-strip-unit",
        },
        strip.unit,
        `su-${strip.key}`,
      ),
    );
    if (strip.sourceLabel) {
      body.push(
        svgText(
          { x: plotLeft + 6, y: short(strip.top + 8.5), class: "meteo-gram-strip-source" },
          strip.sourceLabel,
          `ss-${strip.key}`,
        ),
      );
    }
    if (!strip.rows) {
      body.push(
        svgText(
          {
            x: plotLeft + plotWidth + rightGap,
            y: short(strip.top + 7.5),
            class: "meteo-gram-strip-scale meteo-gram-mono",
          },
          stripScaleLabel(strip.maximum),
          `smax-${strip.key}`,
        ),
        svgText(
          {
            x: plotLeft + plotWidth + rightGap,
            y: short(strip.top + strip.height - 1),
            class: "meteo-gram-strip-scale meteo-gram-mono",
          },
          stripScaleLabel(strip.minimum),
          `smin-${strip.key}`,
        ),
      );
    }
  }

  body.push(
    svgKeyed("frame", "rect", {
      x: plotLeft,
      y: plotTop,
      width: plotWidth,
      height: plotHeight,
      class: "meteo-gram-frame",
    }),
  );

  const clippedFields: SvgNode[] = [];
  scene.fields.forEach((layer, lIdx) => {
    layer.paths.forEach(({ className, path }, pIdx) => {
      const attrs: Record<string, SvgAttrValue> = {
        d: path,
        class: className,
        "fill-rule": "evenodd",
      };
      if (className === "meteo-gram-cloud-dense") attrs["fill"] = `url(#${hatchId})`;
      clippedFields.push(svgKeyed(`f-${lIdx}-${pIdx}`, "path", attrs));
    });
  });
  if (clippedFields.length > 0) {
    body.push(
      svgMultiline(svgKeyed("fields", "g", { "clip-path": `url(#${plotClipId})` }, clippedFields)),
    );
  }

  if (scene.scales.hourCount > 0 && scene.highlightSelectedHour) {
    const { stripTop } = scene.scales;
    const selectedLeft = plotLeft + scene.selectedHourIndex * columnWidth;
    const selectedCenter = short(selectedLeft + columnWidth / 2);
    body.push(
      svgKeyed("best-col", "rect", {
        x: short(selectedLeft),
        y: stripTop,
        width: columnWidth,
        height: plotBottom - stripTop,
        class: "meteo-gram-selected-column",
      }),
      svgKeyed("best-line", "line", {
        x1: selectedCenter,
        x2: selectedCenter,
        y1: stripTop,
        y2: plotBottom,
        class: "meteo-gram-selected-line",
        "stroke-width": 1,
        "stroke-dasharray": "3 4",
      }),
    );
  }

  if (includeSelection && scene.selection) {
    const centre = short(scene.selection.centerX);
    body.push(
      svgKeyed("sel-col", "rect", {
        x: short(scene.selection.x),
        y: short(scene.selection.top),
        width: short(scene.selection.width),
        height: short(scene.selection.bottom - scene.selection.top),
        class: "meteo-gram-selection-column",
      }),
      svgKeyed("sel-line", "line", {
        x1: centre,
        x2: centre,
        y1: short(scene.selection.top),
        y2: short(scene.selection.bottom),
        class: "meteo-gram-selection-line",
        "stroke-width": 1.2,
        "stroke-dasharray": "3 4",
      }),
    );
  }

  const feetLeft = scene.units?.altitude === "ft";
  const compactAxes = plotLeft < 58 || rightMargin < 58;
  scene.axes.altitude.forEach((tick, idx) => {
    const feetLabel = compactAxes ? compactFeetLabel(tick.altitudeM) : tick.labelFeet;
    body.push(
      svgKeyed(`ag-${idx}`, "line", {
        x1: plotLeft,
        y1: short(tick.y),
        x2: plotLeft + plotWidth,
        y2: short(tick.y),
        class: "meteo-gram-gridline",
        "stroke-width": 1,
      }),
      svgText(
        {
          x: plotLeft - leftGap,
          y: short(tick.y + 3),
          "text-anchor": "end",
          class: "meteo-gram-tick",
        },
        feetLeft ? feetLabel : tick.labelMetres,
        `al-${idx}`,
      ),
      svgText(
        { x: plotLeft + plotWidth + rightGap, y: short(tick.y + 3), class: "meteo-gram-tick" },
        feetLeft ? tick.labelMetres : feetLabel,
        `ar-${idx}`,
      ),
    );
  });
  if (compactAxes && scene.axes.altitude.length > 0) {
    body.push(
      svgText(
        feetLeft
          ? {
              x: plotLeft - leftGap,
              y: short(scene.scales.hourLabelY),
              "text-anchor": "end",
              class: "meteo-gram-strip-unit",
            }
          : {
              x: plotLeft + plotWidth + rightGap,
              y: short(scene.scales.hourLabelY),
              class: "meteo-gram-strip-unit",
            },
        "ft",
        "ft-axis-unit",
      ),
    );
  }

  for (const tick of scene.axes.hours) {
    if (tick.gridline) {
      body.push(
        svgKeyed(`hg-${tick.index}`, "line", {
          x1: short(tick.x),
          x2: short(tick.x),
          y1: plotTop,
          y2: plotBottom,
          class: "meteo-gram-hourline",
          "stroke-width": 0.6,
          opacity: 0.15,
        }),
      );
    }
    if (tick.index % axisLabelStride === 0) {
      body.push(
        svgText(
          {
            x: short(tick.x),
            y: short(scene.scales.hourLabelY),
            "text-anchor": "middle",
            class: "meteo-gram-hour-tick meteo-gram-mono",
          },
          tick.label,
          `ht-${tick.index}`,
        ),
      );
    }
  }

  if (scene.windWindow) {
    for (const mark of scene.windWindow.marks) {
      body.push(
        windWindowMarkNode(mark.x, scene.windWindow.y, mark.inWindow, `ww-${mark.hourIndex}`),
      );
    }
  }

  scene.surfaceTemperatures.forEach((mark, idx) => {
    if (idx % axisLabelStride !== 0) return;
    body.push(
      svgText(
        {
          x: short(mark.x),
          y: short(mark.y),
          "text-anchor": "middle",
          class: "meteo-gram-surface-temp meteo-gram-mono",
        },
        mark.label,
        `st-${idx}`,
      ),
    );
  });

  if (scene.launch) {
    body.push(
      svgKeyed("launch-line", "line", {
        x1: plotLeft,
        x2: plotLeft + plotWidth,
        y1: short(scene.launch.y),
        y2: short(scene.launch.y),
        class: "meteo-gram-launch-line",
        "stroke-width": 1,
        "stroke-dasharray": "2 4",
        opacity: 0.68,
      }),
      svgText(
        {
          x: plotLeft + 7,
          y: short(scene.launch.y - 6),
          class: "meteo-gram-launch-label meteo-gram-haloed-text",
          "stroke-width": 2.5,
        },
        scene.launch.label,
        "launch-lbl",
      ),
    );
  }

  const clippedSeries: SvgNode[] = [];
  scene.series.forEach((entry, idx) => {
    if (entry.bandPath) {
      clippedSeries.push(
        svgKeyed(`sb-${idx}`, "path", {
          d: entry.bandPath,
          class: `${entry.className.split(" ")[0]}-band`,
        }),
      );
    }
  });
  scene.series.forEach((entry, idx) => {
    if (!entry.path) return;
    const halo: Record<string, SvgAttrValue> = {
      d: entry.path,
      class: "meteo-gram-halo",
      fill: "none",
      "stroke-width": short(entry.strokeWidth + 1.8),
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    };
    const main: Record<string, SvgAttrValue> = {
      d: entry.path,
      class: entry.className,
      fill: "none",
      "stroke-width": entry.strokeWidth,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    };
    if (entry.dash) {
      halo["stroke-dasharray"] = entry.dash;
      main["stroke-dasharray"] = entry.dash;
    }
    clippedSeries.push(svgKeyed(`sh-${idx}`, "path", halo), svgKeyed(`sm-${idx}`, "path", main));
  });
  if (clippedSeries.length > 0) {
    body.push(
      svgMultiline(svgKeyed("series", "g", { "clip-path": `url(#${plotClipId})` }, clippedSeries)),
    );
  }

  scene.markers.forEach((marker, idx) => {
    body.push(
      svgKeyed(
        `mk-${idx}`,
        "g",
        { transform: `translate(${short(marker.x)} ${short(marker.y)})` },
        svgKeyed("h", "path", {
          d: marker.path,
          class: "meteo-gram-marker-halo",
          "stroke-width": 2.4,
        }),
        svgKeyed("m", "path", {
          d: marker.path,
          class: marker.kind === "wing" ? "meteo-gram-marker-wing" : "meteo-gram-marker-cloud",
          "stroke-width": 0.6,
        }),
      ),
    );
  });

  if (scene.barbs.length > 0) {
    const barbGroupChildren = scene.barbs.flatMap((barb, idx) => barbNodes(barb, `b-${idx}`));
    body.push(
      svgMultiline(
        svgKeyed("barbs", "g", { "clip-path": `url(#${plotClipId})` }, barbGroupChildren),
      ),
    );
  }

  if (includeSelection && scene.selection?.barb) {
    const ringed = scene.selection.barb;
    body.push(
      svgKeyed("sel-ring", "circle", {
        cx: short(ringed.x),
        cy: short(ringed.y),
        r: short(12 * ringed.scale),
        class: "meteo-gram-selection-ring",
        fill: "none",
        "stroke-width": 1.4,
      }),
    );
  }

  scene.gusts.forEach((gust, idx) => {
    body.push(
      svgText(
        {
          x: short(gust.x),
          y: short(gust.y),
          "text-anchor": "middle",
          class: "meteo-gram-gust meteo-gram-haloed-text meteo-gram-mono",
          "stroke-width": 2.2,
        },
        gust.label,
        `g-${idx}`,
      ),
    );
  });

  scene.labels.forEach((label, idx) => {
    body.push(
      svgText(
        {
          x: short(label.x),
          y: short(label.y),
          "text-anchor": label.anchor,
          class: `${label.className} meteo-gram-series-label meteo-gram-haloed-text`,
          "stroke-width": 2.5,
        },
        label.text,
        `lbl-${idx}`,
      ),
    );
  });

  // Dedicated Observed comparison lane cleanly separated below the plot & surface temperatures.
  if (scene.stationOverlay) {
    const { lane, marks, provenanceLabel } = scene.stationOverlay;
    const temperatureUnit: TemperatureUnit = scene.units?.temperature ?? "C";
    body.push(
      svgKeyed("stn-div", "line", {
        x1: plotLeft,
        y1: short(lane.dividerY),
        x2: plotLeft + plotWidth,
        y2: short(lane.dividerY),
        class: "meteo-gram-strip-divider",
      }),
      svgText(
        {
          x: plotLeft + plotWidth,
          y: short(lane.dividerY - 3),
          "text-anchor": "end",
          class: "meteo-gram-station-provenance",
        },
        fitPlotLabel(provenanceLabel, plotWidth, 4.9),
        "stn-prov",
      ),
      svgKeyed("stn-lane", "rect", {
        x: plotLeft,
        y: short(lane.top),
        width: plotWidth,
        height: lane.height,
        class: "meteo-gram-station-lane",
        "stroke-width": 0.7,
      }),
      svgText(
        {
          x: plotLeft - leftGap,
          y: short(lane.top + 20),
          "text-anchor": "end",
          class: "meteo-gram-strip-name",
        },
        "Observed",
        "stn-name",
      ),
      svgText(
        {
          x: plotLeft - leftGap,
          y: short(lane.top + 32),
          "text-anchor": "end",
          class: "meteo-gram-strip-unit",
        },
        lane.unitLabel,
        "stn-unit",
      ),
    );
    const laneContent: SvgNode[] = [];
    for (const tick of scene.axes.hours) {
      if (!tick.gridline) continue;
      laneContent.push(
        svgKeyed(`shg-${tick.index}`, "line", {
          x1: short(tick.x),
          x2: short(tick.x),
          y1: short(lane.top),
          y2: short(lane.top + lane.height),
          class: "meteo-gram-hourline",
          "stroke-width": 0.6,
          opacity: 0.12,
        }),
      );
    }
    marks.forEach((mark, idx) => {
      laneContent.push(stationMarkNode(mark, lane, temperatureUnit, `smk-${idx}`));
    });
    body.push(
      svgMultiline(
        svgKeyed("stn-marks", "g", { "clip-path": `url(#${stationClipId})` }, laneContent),
      ),
    );
  }

  return svgMultiline(svgEl("svg", meteogramSvgRootAttrs(scene), body));
}

/** Serializes a scene graph to a self-contained SVG document string. */
export function renderMeteogramSvg(
  scene: MeteogramScene,
  options: RenderMeteogramSvgOptions = {},
): string {
  return renderSvgString(buildMeteogramSvgNode(scene, options));
}

/** Builds the canonical renderer-independent `SvgNode` tree for a Meteogram key. */
export function buildMeteogramKeySvgNode(
  spec: KeySpec,
  options: RenderKeySvgOptions = {},
): SvgNode {
  const idPrefix = options.idPrefix ?? "meteo-gram-key";
  const stylesheet = options.stylesheet === undefined ? DEFAULT_STYLESHEET : options.stylesheet;
  const layout = layoutKeySpec(spec, { maxWidthPx: options.maxWidthPx });
  const hatchId = `${idPrefix}-cloud-hatch`;
  const body: SvgChild[] = [];

  if (stylesheet) body.push(svgStyle(stylesheet));
  if (layout.hasHatch) {
    body.push(
      svgKeyed(
        "defs",
        "defs",
        undefined,
        svgEl(
          "pattern",
          {
            id: hatchId,
            width: 7,
            height: 7,
            patternUnits: "userSpaceOnUse",
            patternTransform: "rotate(45)",
          },
          svgEl("line", {
            x1: 0,
            y1: 0,
            x2: 0,
            y2: 7,
            class: "meteo-gram-cloud-hatch-line",
            "stroke-width": 1.2,
          }),
        ),
      ),
    );
  }

  layout.rows.forEach((row, rowIndex) => {
    const { swatchY } = row;
    row.items.forEach((placed, itemIdx) => {
      const { item, x, swatchWidth, labelX } = placed;
      const prefix = `k-${rowIndex}-${itemIdx}`;
      if (item.kind === "series") {
        const attrs: Record<string, SvgAttrValue> = {
          d: `M${short(x)} ${short(swatchY)} H${short(x + swatchWidth)}`,
          class: item.className,
          fill: "none",
          "stroke-width": layout.swatchStroke,
          "stroke-linecap": "round",
        };
        if (item.dash) attrs["stroke-dasharray"] = item.dash;
        body.push(svgKeyed(`${prefix}-sw`, "path", attrs));
      } else if (item.kind === "ramp") {
        const rampY = short(swatchY - layout.chipHeight / 2);
        item.classes.forEach((className, cIdx) => {
          body.push(
            svgKeyed(`${prefix}-rc-${cIdx}`, "rect", {
              x: short(x + cIdx * layout.rampCellWidth),
              y: rampY,
              width: layout.rampCellWidth,
              height: layout.chipHeight,
              class: className,
            }),
          );
        });
        body.push(
          svgKeyed(`${prefix}-rf`, "rect", {
            x: short(x),
            y: rampY,
            width: swatchWidth,
            height: layout.chipHeight,
            class: "meteo-gram-key-frame",
            "stroke-width": 0.7,
          }),
        );
      } else if (item.kind === "windWindow") {
        body.push(
          windWindowMarkNode(x + layout.chipWidth / 4, swatchY, true, `${prefix}-in`),
          windWindowMarkNode(x + (3 * layout.chipWidth) / 4, swatchY, false, `${prefix}-out`),
        );
      } else if (item.kind === "stationObservation") {
        const cx = x + layout.chipWidth / 2;
        const r = 3.5;
        body.push(
          svgKeyed(`${prefix}-stn`, "path", {
            d: `M${short(cx)} ${short(swatchY - r)} L${short(cx + r)} ${short(swatchY)} L${short(cx)} ${short(swatchY + r)} L${short(cx - r)} ${short(swatchY)} Z`,
            class: "meteo-gram-station-anchor",
            "stroke-width": 1.2,
          }),
        );
      } else if (item.kind !== "note") {
        const chipX = short(x);
        const chipY = short(swatchY - layout.chipHeight / 2);
        const chip: Record<string, SvgAttrValue> = {
          x: chipX,
          y: chipY,
          width: layout.chipWidth,
          height: layout.chipHeight,
        };
        if (item.kind === "hatch") chip["fill"] = `url(#${hatchId})`;
        else if (item.kind === "smokeHaze") {
          chip["class"] = "meteo-gram-smoke-cell";
          chip["opacity"] = 0.5;
        } else if (item.kind === "measuredDimming") {
          chip["class"] = "meteo-gram-dim-cell";
          chip["opacity"] = 0.5;
        } else {
          chip["class"] = "meteo-gram-key-band";
        }
        body.push(
          svgKeyed(`${prefix}-ch`, "rect", chip),
          svgKeyed(`${prefix}-cf`, "rect", {
            x: chipX,
            y: chipY,
            width: layout.chipWidth,
            height: layout.chipHeight,
            class: "meteo-gram-key-frame",
            "stroke-width": 0.7,
          }),
        );
      }
      body.push(
        svgText(
          { x: short(labelX), y: short(swatchY + 3.5), class: "meteo-gram-key-label" },
          item.label,
          `${prefix}-lbl`,
        ),
      );
    });
  });

  if (layout.stability) {
    const stab = layout.stability;
    const cells: SvgNode[] = [
      svgText(
        {
          x: stab.titleX,
          y: short(stab.titleY),
          class: "meteo-gram-key-title",
        },
        stab.title,
        "stab-title",
      ),
      ...stab.classes.map((entry, idx) =>
        svgKeyed(
          `sc-${idx}`,
          "rect",
          {
            x: short(entry.x),
            y: short(stab.barTop),
            width: short(stab.cellW),
            height: stab.barHeight,
            class: `meteo-gram-stab-${entry.className}`,
          },
          svgEl("title", undefined, entry.label),
        ),
      ),
      ...stab.boundaries.map((boundary, idx) =>
        svgText(
          {
            x: short(boundary.x),
            y: short(stab.barTop - 4),
            "text-anchor": "middle",
            class: "meteo-gram-key-boundary meteo-gram-mono",
          },
          boundary.label,
          `sb-${idx}`,
        ),
      ),
      ...stab.groups.map((group, idx) =>
        svgText(
          {
            x: short(group.x),
            y: short(stab.barTop + stab.barHeight / 2 + 3),
            "text-anchor": "middle",
            class: "meteo-gram-key-group",
            "stroke-width": 2,
          },
          group.label,
          `sg-${idx}`,
        ),
      ),
    ];
    body.push(
      svgKeyed(
        "stab",
        "g",
        {
          role: "img",
          "aria-label":
            "Lapse-rate stability ramp: very unstable at the left through strong inversion at the right; boundary values in °C per 1,000 ft",
        },
        cells,
      ),
    );
  }

  return svgMultiline(
    svgEl(
      "svg",
      {
        xmlns: "http://www.w3.org/2000/svg",
        viewBox: `0 0 ${short(layout.width)} ${short(layout.height)}`,
        width: short(layout.width),
        height: short(layout.height),
        role: "img",
        "aria-label": layout.ariaLabel,
        class: "meteo-gram meteo-gram-key",
      },
      body,
    ),
  );
}

/**
 * Serializes a key spec (scene/buildKeySpec) to a self-contained SVG
 * string — the reference key; swatches draw with each entry's real dash,
 * stroke width and class, so the tokens theme the key exactly as they
 * theme the chart. Default `idPrefix` is "meteo-gram-key".
 */
export function renderKeySvg(spec: KeySpec, options: RenderKeySvgOptions = {}): string {
  return renderSvgString(buildMeteogramKeySvgNode(spec, options));
}
