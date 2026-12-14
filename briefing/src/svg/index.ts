import { el, escapeXml, text, type AttrValue } from "../xml.js";
import { convertTemperature, type TemperatureUnit } from "../units.js";
import type { BarbPlacement, MeteogramScene, StationObservationMark } from "../scene/types.js";
import { layoutKeySpec, type KeySpec } from "../scene/key.js";
import { short } from "../scene/path.js";
import { DEFAULT_STYLESHEET } from "./theme.js";

export {
  DEFAULT_STYLESHEET,
  FIELD_STYLE_DEFAULTS,
  GRAM_BASE_TOKENS,
  SERIES_TOKENS,
  STABILITY_TOKEN_DEFAULTS,
  TOKEN_DEFAULTS,
} from "./theme.js";

export interface RenderMeteogramSvgOptions {
  /** Stylesheet embedded in a <style> block; defaults to DEFAULT_STYLESHEET, and null omits it. */
  stylesheet?: string | null;
  /** Prefix for generated element ids — give each Meteogram on a page its own so pattern ids cannot collide. Default "meteo-gram". */
  idPrefix?: string;
}

export interface RenderKeySvgOptions extends RenderMeteogramSvgOptions {
  /** Maximum SVG width in px; when set, key items wrap cleanly onto multiple rows for mobile viewports. Omit to keep the single-row reference layout. */
  maxWidthPx?: number;
}

function stripScaleLabel(value: number): string {
  return String(Math.round(value * 10) / 10);
}

function renderBarb(barb: BarbPlacement): string {
  if (barb.calm) {
    const shared = {
      cx: short(barb.x),
      cy: short(barb.y),
      r: short(3.6 * barb.scale),
      fill: "none",
    };
    return [
      el("circle", { ...shared, class: "meteo-gram-barb-halo", "stroke-width": 2.4 }),
      el("circle", { ...shared, class: "meteo-gram-barb", "stroke-width": 1.1 }),
    ].join("");
  }
  const parts: string[] = [];
  parts.push(
    el("path", {
      d: barb.shaftPath,
      class: "meteo-gram-barb-halo",
      "stroke-width": 2.6,
      fill: "none",
      "stroke-linecap": "round",
    }),
  );
  for (const pennant of barb.pennantPaths) {
    parts.push(el("path", { d: pennant, class: "meteo-gram-barb-fill-halo", "stroke-width": 1 }));
  }
  parts.push(
    el("path", {
      d: barb.shaftPath,
      class: "meteo-gram-barb",
      "stroke-width": 1.3,
      fill: "none",
      "stroke-linecap": "round",
    }),
  );
  for (const pennant of barb.pennantPaths) {
    parts.push(el("path", { d: pennant, class: "meteo-gram-barb-fill", "stroke-width": 1 }));
  }
  return el(
    "g",
    {
      transform: `translate(${short(barb.x)} ${short(barb.y)}) rotate(${short(barb.directionDeg)}) scale(${barb.scale})`,
    },
    parts.join(""),
  );
}

function renderStationMark(mark: StationObservationMark, temperatureUnit: TemperatureUnit): string {
  const parts: string[] = [];
  if (mark.barb) {
    if (mark.barb.calm) {
      const shared = {
        cx: short(mark.x),
        cy: short(mark.y),
        r: short(4 * mark.barb.scale),
        fill: "none",
      };
      parts.push(
        el("circle", { ...shared, class: "meteo-gram-barb-halo", "stroke-width": 2.6 }),
        el("circle", { ...shared, class: "meteo-gram-station-barb", "stroke-width": 1.4 }),
      );
    } else {
      const barbParts: string[] = [
        el("path", {
          d: mark.barb.shaftPath,
          class: "meteo-gram-barb-halo",
          "stroke-width": 2.8,
          fill: "none",
          "stroke-linecap": "round",
        }),
        ...mark.barb.pennantPaths.map((pennant) =>
          el("path", { d: pennant, class: "meteo-gram-barb-fill-halo", "stroke-width": 1 }),
        ),
        el("path", {
          d: mark.barb.shaftPath,
          class: "meteo-gram-station-barb",
          "stroke-width": 1.5,
          fill: "none",
          "stroke-linecap": "round",
        }),
        ...mark.barb.pennantPaths.map((pennant) =>
          el("path", { d: pennant, class: "meteo-gram-station-barb-fill", "stroke-width": 1 }),
        ),
      ];
      parts.push(
        el(
          "g",
          {
            transform: `translate(${short(mark.x)} ${short(mark.y)}) rotate(${short(mark.barb.directionDeg)}) scale(${mark.barb.scale})`,
          },
          barbParts.join(""),
        ),
      );
    }
  }
  const r = 3.2;
  parts.push(
    el("path", {
      d: `M${short(mark.x)} ${short(mark.y - r)} L${short(mark.x + r)} ${short(mark.y)} L${short(mark.x)} ${short(mark.y + r)} L${short(mark.x - r)} ${short(mark.y)} Z`,
      class: "meteo-gram-station-anchor",
      "stroke-width": 1.2,
    }),
  );
  if (mark.temperatureC !== null) {
    parts.push(
      text(
        {
          x: short(mark.x),
          y: short(mark.y + 13),
          "text-anchor": "middle",
          class: "meteo-gram-station-temp meteo-gram-haloed-text meteo-gram-mono",
          "stroke-width": 2.2,
        },
        `${Math.round(convertTemperature(mark.temperatureC, temperatureUnit))}°`,
      ),
    );
  }
  return parts.join("");
}

/**
 * One wind-window mark: colour is never the only encoding, so the two
 * states also differ in shape — in-window hours draw a filled triangle,
 * out-of-window hours an open circle.
 */
function renderWindWindowMark(x: number, y: number, inWindow: boolean): string {
  if (inWindow) {
    return el("path", {
      d: `M${short(x)} ${short(y - 3.2)} L${short(x + 3)} ${short(y + 2.4)} L${short(x - 3)} ${short(y + 2.4)} Z`,
      class: "meteo-gram-wind-window-in",
    });
  }
  return el("circle", {
    cx: short(x),
    cy: short(y),
    r: 2.4,
    class: "meteo-gram-wind-window-out",
    fill: "none",
    "stroke-width": 1.2,
  });
}

/** Serializes a scene graph to a self-contained SVG document string. */
export function renderMeteogramSvg(
  scene: MeteogramScene,
  options: RenderMeteogramSvgOptions = {},
): string {
  const idPrefix = options.idPrefix ?? "meteo-gram";
  const stylesheet = options.stylesheet === undefined ? DEFAULT_STYLESHEET : options.stylesheet;
  const { plotLeft, plotTop, plotWidth, plotHeight, columnWidth } = scene.scales;
  const plotBottom = plotTop + plotHeight;
  const body: string[] = [];

  if (stylesheet) body.push(el("style", {}, `\n${stylesheet}\n`));

  const hatchId = `${idPrefix}-cloud-hatch`;
  const plotClipId = `${idPrefix}-plot-clip`;
  const defs: string[] = [
    el(
      "pattern",
      {
        id: hatchId,
        width: 7,
        height: 7,
        patternUnits: "userSpaceOnUse",
        patternTransform: "rotate(45)",
      },
      el("line", {
        x1: 0,
        y1: 0,
        x2: 0,
        y2: 7,
        class: "meteo-gram-cloud-hatch-line",
        "stroke-width": 1.2,
      }),
    ),
    el(
      "clipPath",
      { id: plotClipId },
      el("rect", {
        x: short(plotLeft),
        y: short(plotTop),
        width: short(plotWidth),
        height: short(plotHeight),
      }),
    ),
  ];
  for (const strip of scene.strips) {
    defs.push(
      el(
        "clipPath",
        { id: `${idPrefix}-strip-${strip.key}-clip` },
        el("rect", {
          x: short(plotLeft),
          y: short(strip.top),
          width: short(plotWidth),
          height: short(strip.height),
        }),
      ),
    );
  }
  body.push(el("defs", {}, defs.join("")));

  if (scene.stripDivider) {
    body.push(
      el("line", {
        x1: plotLeft,
        y1: short(scene.stripDivider.y),
        x2: plotLeft + plotWidth,
        y2: short(scene.stripDivider.y),
        class: "meteo-gram-strip-divider",
      }),
      text(
        {
          x: plotLeft + plotWidth,
          y: short(scene.stripDivider.y - 3),
          "text-anchor": "end",
          class: "meteo-gram-strip-divider-label",
        },
        scene.stripDivider.label,
      ),
    );
  }

  for (const strip of scene.strips) {
    const stripClipId = `${idPrefix}-strip-${strip.key}-clip`;
    body.push(
      el("rect", {
        x: plotLeft,
        y: strip.top,
        width: plotWidth,
        height: strip.height,
        class: "meteo-gram-strip-frame",
        "stroke-width": 0.7,
      }),
      el("line", {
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
    const stripContent: string[] = [];
    if (strip.measuredToX !== undefined) {
      stripContent.push(
        el("rect", {
          x: short(strip.measuredToX),
          y: strip.top,
          width: short(plotLeft + plotWidth - strip.measuredToX),
          height: strip.height,
          class: "meteo-gram-strip-pending",
        }),
      );
    }
    for (const cell of strip.cells ?? []) {
      if (!cell) continue;
      const attrs: Record<string, AttrValue> = {
        x: short(cell.x),
        y: strip.top,
        width: short(cell.width),
        height: strip.height,
        class: cell.className,
      };
      if (cell.opacity !== undefined) attrs["opacity"] = short(cell.opacity);
      stripContent.push(el("rect", attrs));
    }
    for (const row of strip.rows ?? []) {
      for (const cell of row.cells) {
        if (!cell) continue;
        const attrs: Record<string, AttrValue> = {
          x: short(cell.x),
          y: short(row.top),
          width: short(cell.width),
          height: short(row.height),
          class: cell.className,
        };
        if (cell.opacity !== undefined) attrs["opacity"] = short(cell.opacity);
        stripContent.push(el("rect", attrs));
      }
    }
    if (strip.bandPath) {
      stripContent.push(el("path", { d: strip.bandPath, class: `${strip.className}-band` }));
    }
    if (strip.areaPath) {
      stripContent.push(
        el("path", { d: strip.areaPath, class: `${strip.className}-area`, opacity: 0.3 }),
      );
    }
    if (strip.linePath) {
      stripContent.push(
        el("path", {
          d: strip.linePath,
          class: strip.className,
          fill: "none",
          "stroke-width": 1.7,
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        }),
      );
    }
    for (const dot of strip.dots ?? []) {
      stripContent.push(
        el("circle", {
          cx: short(dot.x),
          cy: short(dot.y),
          r: 1.8,
          class: `${strip.className}-dot`,
        }),
      );
    }
    for (const dot of strip.degradedDots ?? []) {
      stripContent.push(
        el("circle", {
          cx: short(dot.x),
          cy: short(dot.y),
          r: 1.8,
          class: `${strip.className}-degraded-dot`,
        }),
      );
    }
    if (stripContent.length > 0) {
      body.push(el("g", { "clip-path": `url(#${stripClipId})` }, stripContent.join("")));
    }
    for (const row of strip.rows ?? []) {
      body.push(
        text(
          {
            x: plotLeft + plotWidth + 8,
            y: short(row.top + row.height / 2 + 2.5),
            class: "meteo-gram-strip-row-label meteo-gram-mono",
          },
          row.label,
        ),
      );
    }
    body.push(
      text(
        {
          x: plotLeft - 8,
          y: strip.top + 11,
          "text-anchor": "end",
          class: "meteo-gram-strip-name",
        },
        strip.label,
      ),
      text(
        {
          x: plotLeft - 8,
          y: strip.top + 22,
          "text-anchor": "end",
          class: "meteo-gram-strip-unit",
        },
        strip.unit,
      ),
    );
    if (strip.sourceLabel) {
      body.push(
        text(
          { x: plotLeft + 6, y: strip.top + 9, class: "meteo-gram-strip-source" },
          strip.sourceLabel,
        ),
      );
    }
    if (!strip.rows) {
      body.push(
        text(
          {
            x: plotLeft + plotWidth + 8,
            y: strip.top + 8,
            class: "meteo-gram-strip-scale meteo-gram-mono",
          },
          stripScaleLabel(strip.maximum),
        ),
        text(
          {
            x: plotLeft + plotWidth + 8,
            y: strip.top + strip.height,
            class: "meteo-gram-strip-scale meteo-gram-mono",
          },
          stripScaleLabel(strip.minimum),
        ),
      );
    }
  }

  body.push(
    el("rect", {
      x: plotLeft,
      y: plotTop,
      width: plotWidth,
      height: plotHeight,
      class: "meteo-gram-frame",
    }),
  );
  const clippedFields: string[] = [];
  for (const layer of scene.fields) {
    for (const { className, path } of layer.paths) {
      const attrs: Record<string, AttrValue> = {
        d: path,
        class: className,
        "fill-rule": "evenodd",
      };
      if (className === "meteo-gram-cloud-dense") attrs["fill"] = `url(#${hatchId})`;
      clippedFields.push(el("path", attrs));
    }
  }
  if (clippedFields.length > 0) {
    body.push(el("g", { "clip-path": `url(#${plotClipId})` }, `\n${clippedFields.join("\n")}\n`));
  }
  if (scene.scales.hourCount > 0 && scene.highlightSelectedHour) {
    const { stripTop } = scene.scales;
    const selectedLeft = plotLeft + scene.selectedHourIndex * columnWidth;
    const selectedCenter = short(selectedLeft + columnWidth / 2);
    body.push(
      el("rect", {
        x: short(selectedLeft),
        y: stripTop,
        width: columnWidth,
        height: plotBottom - stripTop,
        class: "meteo-gram-selected-column",
      }),
      el("line", {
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
  if (scene.selection) {
    const centre = short(scene.selection.centerX);
    body.push(
      el("rect", {
        x: short(scene.selection.x),
        y: short(scene.selection.top),
        width: short(scene.selection.width),
        height: short(scene.selection.bottom - scene.selection.top),
        class: "meteo-gram-selection-column",
      }),
      el("line", {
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
  for (const tick of scene.axes.altitude) {
    body.push(
      el("line", {
        x1: plotLeft,
        y1: short(tick.y),
        x2: plotLeft + plotWidth,
        y2: short(tick.y),
        class: "meteo-gram-gridline",
        "stroke-width": 1,
      }),
      text(
        { x: plotLeft - 8, y: short(tick.y + 3), "text-anchor": "end", class: "meteo-gram-tick" },
        feetLeft ? tick.labelFeet : tick.labelMetres,
      ),
      text(
        { x: plotLeft + plotWidth + 8, y: short(tick.y + 3), class: "meteo-gram-tick" },
        feetLeft ? tick.labelMetres : tick.labelFeet,
      ),
    );
  }
  for (const tick of scene.axes.hours) {
    if (tick.gridline) {
      body.push(
        el("line", {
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
    body.push(
      text(
        {
          x: short(tick.x),
          y: short(scene.scales.hourLabelY),
          "text-anchor": "middle",
          class: "meteo-gram-hour-tick meteo-gram-mono",
        },
        tick.label,
      ),
    );
  }
  if (scene.windWindow) {
    for (const mark of scene.windWindow.marks) {
      body.push(renderWindWindowMark(mark.x, scene.windWindow.y, mark.inWindow));
    }
  }
  for (const mark of scene.surfaceTemperatures) {
    body.push(
      text(
        {
          x: short(mark.x),
          y: short(mark.y),
          "text-anchor": "middle",
          class: "meteo-gram-surface-temp meteo-gram-mono",
        },
        mark.label,
      ),
    );
  }

  if (scene.launch) {
    body.push(
      el("line", {
        x1: plotLeft,
        x2: plotLeft + plotWidth,
        y1: short(scene.launch.y),
        y2: short(scene.launch.y),
        class: "meteo-gram-launch-line",
        "stroke-width": 1,
        "stroke-dasharray": "2 4",
        opacity: 0.68,
      }),
      text(
        {
          x: plotLeft + 7,
          y: short(scene.launch.y - 6),
          class: "meteo-gram-launch-label meteo-gram-haloed-text",
          "stroke-width": 2.5,
        },
        scene.launch.label,
      ),
    );
  }

  const clippedSeries: string[] = [];
  for (const entry of scene.series) {
    if (entry.bandPath) {
      clippedSeries.push(
        el("path", { d: entry.bandPath, class: `${entry.className.split(" ")[0]}-band` }),
      );
    }
  }
  for (const entry of scene.series) {
    if (!entry.path) continue;
    const halo: Record<string, AttrValue> = {
      d: entry.path,
      class: "meteo-gram-halo",
      fill: "none",
      "stroke-width": short(entry.strokeWidth + 1.8),
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    };
    const main: Record<string, AttrValue> = {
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
    clippedSeries.push(el("path", halo), el("path", main));
  }
  if (clippedSeries.length > 0) {
    body.push(el("g", { "clip-path": `url(#${plotClipId})` }, `\n${clippedSeries.join("\n")}\n`));
  }

  for (const marker of scene.markers) {
    body.push(
      el(
        "g",
        { transform: `translate(${short(marker.x)} ${short(marker.y)})` },
        el("path", { d: marker.path, class: "meteo-gram-marker-halo", "stroke-width": 2.4 }) +
          el("path", {
            d: marker.path,
            class: marker.kind === "wing" ? "meteo-gram-marker-wing" : "meteo-gram-marker-cloud",
            "stroke-width": 0.6,
          }),
      ),
    );
  }
  for (const barb of scene.barbs) body.push(renderBarb(barb));
  const temperatureUnit: TemperatureUnit = scene.units?.temperature ?? "C";
  if (scene.stationOverlay) {
    for (const mark of scene.stationOverlay.marks) {
      body.push(renderStationMark(mark, temperatureUnit));
    }
    body.push(
      text(
        {
          x: plotLeft + plotWidth - 6,
          y: plotTop + 12,
          "text-anchor": "end",
          class: "meteo-gram-station-provenance meteo-gram-haloed-text",
          "stroke-width": 2.4,
        },
        scene.stationOverlay.provenanceLabel,
      ),
    );
  }
  if (scene.selection?.barb) {
    const ringed = scene.selection.barb;
    body.push(
      el("circle", {
        cx: short(ringed.x),
        cy: short(ringed.y),
        r: short(12 * ringed.scale),
        class: "meteo-gram-selection-ring",
        fill: "none",
        "stroke-width": 1.4,
      }),
    );
  }
  for (const gust of scene.gusts) {
    body.push(
      text(
        {
          x: short(gust.x),
          y: short(gust.y),
          "text-anchor": "middle",
          class: "meteo-gram-gust meteo-gram-haloed-text meteo-gram-mono",
          "stroke-width": 2.2,
        },
        gust.label,
      ),
    );
  }
  for (const label of scene.labels) {
    body.push(
      text(
        {
          x: short(label.x),
          y: short(label.y),
          "text-anchor": label.anchor,
          class: `${label.className} meteo-gram-series-label meteo-gram-haloed-text`,
          "stroke-width": 2.5,
        },
        label.text,
      ),
    );
  }

  return el(
    "svg",
    {
      xmlns: "http://www.w3.org/2000/svg",
      viewBox: `0 0 ${short(scene.width)} ${short(scene.height)}`,
      role: "img",
      "aria-label": scene.ariaLabel,
      class: "meteo-gram",
    },
    `\n${body.join("\n")}\n`,
  );
}

/**
 * Serializes a key spec (scene/buildKeySpec) to a self-contained SVG
 * string — the reference key; swatches draw with each entry's real dash,
 * stroke width and class, so the tokens theme the key exactly as they
 * theme the chart. Default `idPrefix` is "meteo-gram-key".
 */
export function renderKeySvg(spec: KeySpec, options: RenderKeySvgOptions = {}): string {
  const idPrefix = options.idPrefix ?? "meteo-gram-key";
  const stylesheet = options.stylesheet === undefined ? DEFAULT_STYLESHEET : options.stylesheet;
  const layout = layoutKeySpec(spec, { maxWidthPx: options.maxWidthPx });

  const body: string[] = [];
  if (stylesheet) body.push(el("style", {}, `\n${stylesheet}\n`));
  if (layout.hasHatch) {
    const hatchId = `${idPrefix}-cloud-hatch`;
    body.push(
      el(
        "defs",
        {},
        el(
          "pattern",
          {
            id: hatchId,
            width: 7,
            height: 7,
            patternUnits: "userSpaceOnUse",
            patternTransform: "rotate(45)",
          },
          el("line", {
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

  for (const row of layout.rows) {
    const { swatchY } = row;
    for (const placed of row.items) {
      const { item, x, swatchWidth, labelX } = placed;
      if (item.kind === "series") {
        const attrs: Record<string, AttrValue> = {
          d: `M${short(x)} ${short(swatchY)} H${short(x + swatchWidth)}`,
          class: item.className,
          fill: "none",
          "stroke-width": layout.swatchStroke,
          "stroke-linecap": "round",
        };
        if (item.dash) attrs["stroke-dasharray"] = item.dash;
        body.push(el("path", attrs));
      } else if (item.kind === "ramp") {
        const rampY = short(swatchY - layout.chipHeight / 2);
        item.classes.forEach((className, index) => {
          body.push(
            el("rect", {
              x: short(x + index * layout.rampCellWidth),
              y: rampY,
              width: layout.rampCellWidth,
              height: layout.chipHeight,
              class: className,
            }),
          );
        });
        body.push(
          el("rect", {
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
          renderWindWindowMark(x + layout.chipWidth / 4, swatchY, true),
          renderWindWindowMark(x + (3 * layout.chipWidth) / 4, swatchY, false),
        );
      } else if (item.kind === "stationObservation") {
        const cx = x + layout.chipWidth / 2;
        const r = 3.5;
        body.push(
          el("path", {
            d: `M${short(cx)} ${short(swatchY - r)} L${short(cx + r)} ${short(swatchY)} L${short(cx)} ${short(swatchY + r)} L${short(cx - r)} ${short(swatchY)} Z`,
            class: "meteo-gram-station-anchor",
            "stroke-width": 1.2,
          }),
        );
      } else if (item.kind === "note") {
        // Text-only: no swatch.
      } else {
        const chipX = short(x);
        const chipY = short(swatchY - layout.chipHeight / 2);
        const chip: Record<string, AttrValue> = {
          x: chipX,
          y: chipY,
          width: layout.chipWidth,
          height: layout.chipHeight,
        };
        if (item.kind === "hatch") chip["fill"] = `url(#${idPrefix}-cloud-hatch)`;
        else if (item.kind === "smokeHaze") {
          chip["class"] = "meteo-gram-smoke-cell";
          chip["opacity"] = 0.5;
        } else if (item.kind === "measuredDimming") {
          chip["class"] = "meteo-gram-dim-cell";
          chip["opacity"] = 0.5;
        } else chip["class"] = "meteo-gram-key-band";
        body.push(
          el("rect", chip),
          el("rect", {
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
        text(
          { x: short(labelX), y: short(swatchY + 3.5), class: "meteo-gram-key-label" },
          item.label,
        ),
      );
    }
  }

  if (layout.stability) {
    const stab = layout.stability;
    const cells: string[] = [];
    cells.push(
      text(
        {
          x: stab.titleX,
          y: short(stab.barTop + stab.barHeight / 2 + 3),
          class: "meteo-gram-key-title",
        },
        stab.title,
      ),
    );
    for (const entry of stab.classes) {
      cells.push(
        el(
          "rect",
          {
            x: short(entry.x),
            y: short(stab.barTop),
            width: short(stab.cellW),
            height: stab.barHeight,
            class: `meteo-gram-stab-${entry.className}`,
          },
          el("title", {}, escapeXml(entry.label)),
        ),
      );
    }
    for (const boundary of stab.boundaries) {
      cells.push(
        text(
          {
            x: short(boundary.x),
            y: short(stab.barTop - 4),
            "text-anchor": "middle",
            class: "meteo-gram-key-boundary meteo-gram-mono",
          },
          boundary.label,
        ),
      );
    }
    for (const group of stab.groups) {
      cells.push(
        text(
          {
            x: short(group.x),
            y: short(stab.barTop + stab.barHeight / 2 + 3),
            "text-anchor": "middle",
            class: "meteo-gram-key-group",
            "stroke-width": 2,
          },
          group.label,
        ),
      );
    }
    body.push(
      el(
        "g",
        {
          role: "img",
          "aria-label":
            "Lapse-rate stability ramp: very unstable at the left through strong inversion at the right; boundary values in °C per 1,000 ft",
        },
        cells.join(""),
      ),
    );
  }

  return el(
    "svg",
    {
      xmlns: "http://www.w3.org/2000/svg",
      viewBox: `0 0 ${short(layout.width)} ${short(layout.height)}`,
      role: "img",
      "aria-label": layout.ariaLabel,
      class: "meteo-gram meteo-gram-key",
    },
    `\n${body.join("\n")}\n`,
  );
}
