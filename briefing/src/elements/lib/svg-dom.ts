import { layoutKeySpec, type KeySpec } from "../../scene/key.js";
import { short } from "../../scene/path.js";
import type {
  BarbPlacement,
  MeteogramScene,
  SceneSelection,
  StationObservationMark,
} from "../../scene/types.js";
import { DEFAULT_STYLESHEET } from "../../svg/theme.js";
import type { SoundingBarb, SoundingScene, SoundingSelection } from "../../sounding/scene/types.js";
import { DEFAULT_SOUNDING_STYLESHEET } from "../../sounding/svg/theme.js";
import type { HodographScene, HodographSelection } from "../../hodograph/scene/types.js";
import { DEFAULT_HODOGRAPH_STYLESHEET } from "../../hodograph/svg/theme.js";
import { COMPARE_BOARD_LAYOUT, compareBoardDimensions } from "../../compare-board/hit-test.js";
import { DEFAULT_BOARD_STYLESHEET } from "../../compare-board/theme.js";
import type {
  CompareBoardRow,
  CompareBoardScene,
  CompareBoardVote,
} from "../../compare-board/types.js";
import {
  altitudeUnitLabel,
  convertAltitude,
  convertPressure,
  convertSpeed,
  convertTemperature,
  pressureUnitLabel,
  speedUnitLabel,
  temperatureUnitLabel,
  type AltitudeUnit,
  type DisplayUnits,
  type SpeedUnit,
  type TemperatureUnit,
} from "../../units.js";
import { hs } from "./dom.js";

function stripScaleLabel(value: number): string {
  return String(Math.round(value * 10) / 10);
}

function createMeteogramBarbNode(barb: BarbPlacement): SVGElement {
  if (barb.calm) {
    const r = short(3.6 * barb.scale);
    return hs(
      "g",
      null,
      hs("circle", {
        cx: short(barb.x),
        cy: short(barb.y),
        r,
        fill: "none",
        class: "meteo-gram-barb-halo",
        "stroke-width": 2.4,
      }),
      hs("circle", {
        cx: short(barb.x),
        cy: short(barb.y),
        r,
        fill: "none",
        class: "meteo-gram-barb",
        "stroke-width": 1.1,
      }),
    );
  }
  const g = hs("g", {
    transform: `translate(${short(barb.x)} ${short(barb.y)}) rotate(${short(barb.directionDeg)}) scale(${barb.scale})`,
  });
  g.appendChild(
    hs("path", {
      d: barb.shaftPath,
      class: "meteo-gram-barb-halo",
      "stroke-width": 2.6,
      fill: "none",
      "stroke-linecap": "round",
    }),
  );
  for (const p of barb.pennantPaths) {
    g.appendChild(hs("path", { d: p, class: "meteo-gram-barb-fill-halo", "stroke-width": 1 }));
  }
  g.appendChild(
    hs("path", {
      d: barb.shaftPath,
      class: "meteo-gram-barb",
      "stroke-width": 1.3,
      fill: "none",
      "stroke-linecap": "round",
    }),
  );
  for (const p of barb.pennantPaths) {
    g.appendChild(hs("path", { d: p, class: "meteo-gram-barb-fill", "stroke-width": 1 }));
  }
  return g;
}

function createStationMarkNode(
  mark: StationObservationMark,
  temperatureUnit: TemperatureUnit,
): SVGElement {
  const g = hs("g");
  if (mark.barb) {
    if (mark.barb.calm) {
      const r = short(4 * mark.barb.scale);
      g.appendChild(
        hs("circle", {
          cx: short(mark.x),
          cy: short(mark.y),
          r,
          fill: "none",
          class: "meteo-gram-barb-halo",
          "stroke-width": 2.6,
        }),
      );
      g.appendChild(
        hs("circle", {
          cx: short(mark.x),
          cy: short(mark.y),
          r,
          fill: "none",
          class: "meteo-gram-station-barb",
          "stroke-width": 1.4,
        }),
      );
    } else {
      const bg = hs("g", {
        transform: `translate(${short(mark.x)} ${short(mark.y)}) rotate(${short(mark.barb.directionDeg)}) scale(${mark.barb.scale})`,
      });
      bg.appendChild(
        hs("path", {
          d: mark.barb.shaftPath,
          class: "meteo-gram-barb-halo",
          "stroke-width": 2.8,
          fill: "none",
          "stroke-linecap": "round",
        }),
      );
      for (const p of mark.barb.pennantPaths)
        bg.appendChild(hs("path", { d: p, class: "meteo-gram-barb-fill-halo", "stroke-width": 1 }));
      bg.appendChild(
        hs("path", {
          d: mark.barb.shaftPath,
          class: "meteo-gram-station-barb",
          "stroke-width": 1.5,
          fill: "none",
          "stroke-linecap": "round",
        }),
      );
      for (const p of mark.barb.pennantPaths)
        bg.appendChild(
          hs("path", { d: p, class: "meteo-gram-station-barb-fill", "stroke-width": 1 }),
        );
      g.appendChild(bg);
    }
  }
  const r = 3.2;
  g.appendChild(
    hs("path", {
      d: `M${short(mark.x)} ${short(mark.y - r)} L${short(mark.x + r)} ${short(mark.y)} L${short(mark.x)} ${short(mark.y + r)} L${short(mark.x - r)} ${short(mark.y)} Z`,
      class: "meteo-gram-station-anchor",
      "stroke-width": 1.2,
    }),
  );
  if (mark.temperatureC !== null) {
    g.appendChild(
      hs(
        "text",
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
  return g;
}

/**
 * Builds a Meteogram SVG DOM element strictly via `createElementNS`, returning
 * both the `<svg>` root and the dedicated `<g data-role="selection-layer">`
 * so pointer hover and keyboard selection update only 2–3 overlay nodes.
 */
export function buildMeteogramSvgDom(
  scene: MeteogramScene,
  idPrefix: string,
): { svg: SVGSVGElement; selectionLayer: SVGGElement } {
  const { plotLeft, plotTop, plotWidth, plotHeight, columnWidth } = scene.scales;
  const plotBottom = plotTop + plotHeight;
  const hatchId = `${idPrefix}-cloud-hatch`;
  const plotClipId = `${idPrefix}-plot-clip`;
  const feetLeft = scene.units?.altitude === "ft";
  const temperatureUnit: TemperatureUnit = scene.units?.temperature ?? "C";

  const svg = hs("svg", {
    viewBox: `0 0 ${short(scene.width)} ${short(scene.height)}`,
    role: "img",
    "aria-label": scene.ariaLabel,
    class: "meteo-gram",
  }) as SVGSVGElement;

  svg.appendChild(hs("style", null, DEFAULT_STYLESHEET));

  const defs = hs("defs");
  defs.appendChild(
    hs(
      "pattern",
      {
        id: hatchId,
        width: 7,
        height: 7,
        patternUnits: "userSpaceOnUse",
        patternTransform: "rotate(45)",
      },
      hs("line", {
        x1: 0,
        y1: 0,
        x2: 0,
        y2: 7,
        class: "meteo-gram-cloud-hatch-line",
        "stroke-width": 1.2,
      }),
    ),
  );
  defs.appendChild(
    hs(
      "clipPath",
      { id: plotClipId },
      hs("rect", {
        x: short(plotLeft),
        y: short(plotTop),
        width: short(plotWidth),
        height: short(plotHeight),
      }),
    ),
  );
  for (const strip of scene.strips) {
    defs.appendChild(
      hs(
        "clipPath",
        { id: `${idPrefix}-strip-${strip.key}-clip` },
        hs("rect", {
          x: short(plotLeft),
          y: short(strip.top),
          width: short(plotWidth),
          height: short(strip.height),
        }),
      ),
    );
  }
  svg.appendChild(defs);

  if (scene.stripDivider) {
    svg.appendChild(
      hs("line", {
        x1: plotLeft,
        y1: short(scene.stripDivider.y),
        x2: plotLeft + plotWidth,
        y2: short(scene.stripDivider.y),
        class: "meteo-gram-strip-divider",
      }),
    );
    svg.appendChild(
      hs(
        "text",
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
    svg.appendChild(
      hs("rect", {
        x: plotLeft,
        y: strip.top,
        width: plotWidth,
        height: strip.height,
        class: "meteo-gram-strip-frame",
        "stroke-width": 0.7,
      }),
    );
    svg.appendChild(
      hs("line", {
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

    const sg = hs("g", { "clip-path": `url(#${idPrefix}-strip-${strip.key}-clip)` });
    if (strip.measuredToX !== undefined) {
      sg.appendChild(
        hs("rect", {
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
      sg.appendChild(
        hs("rect", {
          x: short(cell.x),
          y: strip.top,
          width: short(cell.width),
          height: strip.height,
          class: cell.className,
          opacity: cell.opacity,
        }),
      );
    }
    for (const row of strip.rows ?? []) {
      for (const cell of row.cells) {
        if (!cell) continue;
        sg.appendChild(
          hs("rect", {
            x: short(cell.x),
            y: short(row.top),
            width: short(cell.width),
            height: short(row.height),
            class: cell.className,
            opacity: cell.opacity,
          }),
        );
      }
    }
    if (strip.bandPath)
      sg.appendChild(hs("path", { d: strip.bandPath, class: `${strip.className}-band` }));
    if (strip.areaPath)
      sg.appendChild(
        hs("path", { d: strip.areaPath, class: `${strip.className}-area`, opacity: 0.3 }),
      );
    if (strip.linePath)
      sg.appendChild(
        hs("path", {
          d: strip.linePath,
          class: strip.className,
          fill: "none",
          "stroke-width": 1.7,
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        }),
      );
    for (const dot of strip.dots ?? [])
      sg.appendChild(
        hs("circle", {
          cx: short(dot.x),
          cy: short(dot.y),
          r: 1.8,
          class: `${strip.className}-dot`,
        }),
      );
    for (const dot of strip.degradedDots ?? [])
      sg.appendChild(
        hs("circle", {
          cx: short(dot.x),
          cy: short(dot.y),
          r: 1.8,
          class: `${strip.className}-degraded-dot`,
        }),
      );
    svg.appendChild(sg);

    for (const row of strip.rows ?? []) {
      svg.appendChild(
        hs(
          "text",
          {
            x: plotLeft + plotWidth + 8,
            y: short(row.top + row.height / 2 + 2.5),
            class: "meteo-gram-strip-row-label meteo-gram-mono",
          },
          row.label,
        ),
      );
    }
    svg.appendChild(
      hs(
        "text",
        {
          x: plotLeft - 8,
          y: strip.top + 11,
          "text-anchor": "end",
          class: "meteo-gram-strip-name",
        },
        strip.label,
      ),
    );
    svg.appendChild(
      hs(
        "text",
        {
          x: plotLeft - 8,
          y: strip.top + 22,
          "text-anchor": "end",
          class: "meteo-gram-strip-unit",
        },
        strip.unit,
      ),
    );
    if (strip.sourceLabel)
      svg.appendChild(
        hs(
          "text",
          { x: plotLeft + 6, y: strip.top + 9, class: "meteo-gram-strip-source" },
          strip.sourceLabel,
        ),
      );
    if (!strip.rows) {
      svg.appendChild(
        hs(
          "text",
          {
            x: plotLeft + plotWidth + 8,
            y: strip.top + 8,
            class: "meteo-gram-strip-scale meteo-gram-mono",
          },
          stripScaleLabel(strip.maximum),
        ),
      );
      svg.appendChild(
        hs(
          "text",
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

  svg.appendChild(
    hs("rect", {
      x: plotLeft,
      y: plotTop,
      width: plotWidth,
      height: plotHeight,
      class: "meteo-gram-frame",
    }),
  );

  if (scene.fields.length > 0) {
    const fg = hs("g", { "clip-path": `url(#${plotClipId})` });
    for (const layer of scene.fields) {
      for (const { className, path } of layer.paths) {
        fg.appendChild(
          hs("path", {
            d: path,
            class: className,
            "fill-rule": "evenodd",
            fill: className === "meteo-gram-cloud-dense" ? `url(#${hatchId})` : undefined,
          }),
        );
      }
    }
    svg.appendChild(fg);
  }

  if (scene.scales.hourCount > 0 && scene.highlightSelectedHour) {
    const { stripTop } = scene.scales;
    const selLeft = plotLeft + scene.selectedHourIndex * columnWidth;
    const selCenter = short(selLeft + columnWidth / 2);
    svg.appendChild(
      hs("rect", {
        x: short(selLeft),
        y: stripTop,
        width: columnWidth,
        height: plotBottom - stripTop,
        class: "meteo-gram-selected-column",
      }),
    );
    svg.appendChild(
      hs("line", {
        x1: selCenter,
        x2: selCenter,
        y1: stripTop,
        y2: plotBottom,
        class: "meteo-gram-selected-line",
        "stroke-width": 1,
        "stroke-dasharray": "3 4",
      }),
    );
  }

  for (const tick of scene.axes.altitude) {
    svg.appendChild(
      hs("line", {
        x1: plotLeft,
        y1: short(tick.y),
        x2: plotLeft + plotWidth,
        y2: short(tick.y),
        class: "meteo-gram-gridline",
        "stroke-width": 1,
      }),
    );
    svg.appendChild(
      hs(
        "text",
        { x: plotLeft - 8, y: short(tick.y + 3), "text-anchor": "end", class: "meteo-gram-tick" },
        feetLeft ? tick.labelFeet : tick.labelMetres,
      ),
    );
    svg.appendChild(
      hs(
        "text",
        { x: plotLeft + plotWidth + 8, y: short(tick.y + 3), class: "meteo-gram-tick" },
        feetLeft ? tick.labelMetres : tick.labelFeet,
      ),
    );
  }
  for (const tick of scene.axes.hours) {
    if (tick.gridline) {
      svg.appendChild(
        hs("line", {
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
    svg.appendChild(
      hs(
        "text",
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
      if (mark.inWindow) {
        svg.appendChild(
          hs("path", {
            d: `M${short(mark.x)} ${short(scene.windWindow.y - 3.2)} L${short(mark.x + 3)} ${short(scene.windWindow.y + 2.4)} L${short(mark.x - 3)} ${short(scene.windWindow.y + 2.4)} Z`,
            class: "meteo-gram-wind-window-in",
          }),
        );
      } else {
        svg.appendChild(
          hs("circle", {
            cx: short(mark.x),
            cy: short(scene.windWindow.y),
            r: 2.4,
            class: "meteo-gram-wind-window-out",
            fill: "none",
            "stroke-width": 1.2,
          }),
        );
      }
    }
  }
  for (const mark of scene.surfaceTemperatures) {
    svg.appendChild(
      hs(
        "text",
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
    svg.appendChild(
      hs("line", {
        x1: plotLeft,
        x2: plotLeft + plotWidth,
        y1: short(scene.launch.y),
        y2: short(scene.launch.y),
        class: "meteo-gram-launch-line",
        "stroke-width": 1,
        "stroke-dasharray": "2 4",
        opacity: 0.68,
      }),
    );
    svg.appendChild(
      hs(
        "text",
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

  if (scene.series.length > 0) {
    const cg = hs("g", { "clip-path": `url(#${plotClipId})` });
    for (const entry of scene.series) {
      if (entry.bandPath)
        cg.appendChild(
          hs("path", { d: entry.bandPath, class: `${entry.className.split(" ")[0]}-band` }),
        );
    }
    for (const entry of scene.series) {
      if (!entry.path) continue;
      cg.appendChild(
        hs("path", {
          d: entry.path,
          class: "meteo-gram-halo",
          fill: "none",
          "stroke-width": short(entry.strokeWidth + 1.8),
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
          "stroke-dasharray": entry.dash,
        }),
      );
      cg.appendChild(
        hs("path", {
          d: entry.path,
          class: entry.className,
          fill: "none",
          "stroke-width": entry.strokeWidth,
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
          "stroke-dasharray": entry.dash,
        }),
      );
    }
    svg.appendChild(cg);
  }

  for (const marker of scene.markers) {
    svg.appendChild(
      hs(
        "g",
        { transform: `translate(${short(marker.x)} ${short(marker.y)})` },
        hs("path", { d: marker.path, class: "meteo-gram-marker-halo", "stroke-width": 2.4 }),
        hs("path", {
          d: marker.path,
          class: marker.kind === "wing" ? "meteo-gram-marker-wing" : "meteo-gram-marker-cloud",
          "stroke-width": 0.6,
        }),
      ),
    );
  }
  for (const barb of scene.barbs) svg.appendChild(createMeteogramBarbNode(barb));
  if (scene.stationOverlay) {
    for (const mark of scene.stationOverlay.marks)
      svg.appendChild(createStationMarkNode(mark, temperatureUnit));
    svg.appendChild(
      hs(
        "text",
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
  for (const gust of scene.gusts) {
    svg.appendChild(
      hs(
        "text",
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
    svg.appendChild(
      hs(
        "text",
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

  const selectionLayer = hs("g", {
    class: "meteo-gram-interactive-layer",
    "data-role": "selection-layer",
    "pointer-events": "none",
  }) as SVGGElement;
  svg.appendChild(selectionLayer);

  return { svg, selectionLayer };
}

export function updateMeteogramSelectionDom(
  selectionLayer: SVGGElement,
  selection: SceneSelection | null,
): void {
  selectionLayer.replaceChildren();
  if (!selection) return;
  selectionLayer.appendChild(
    hs("rect", {
      x: short(selection.x),
      y: short(selection.top),
      width: short(selection.width),
      height: short(selection.bottom - selection.top),
      class: "meteo-gram-selection-column",
    }),
  );
  selectionLayer.appendChild(
    hs("line", {
      x1: short(selection.centerX),
      x2: short(selection.centerX),
      y1: short(selection.top),
      y2: short(selection.bottom),
      class: "meteo-gram-selection-line",
      "stroke-width": 1.2,
      "stroke-dasharray": "3 4",
    }),
  );
  if (selection.barb) {
    selectionLayer.appendChild(
      hs("circle", {
        cx: short(selection.barb.x),
        cy: short(selection.barb.y),
        r: short(12 * selection.barb.scale),
        class: "meteo-gram-selection-ring",
        fill: "none",
        "stroke-width": 1.4,
      }),
    );
  }
}

/** Builds a Meteogram key SVG DOM element strictly via `createElementNS`. */
export function buildMeteogramKeySvgDom(
  spec: KeySpec,
  options: { idPrefix: string; maxWidthPx?: number },
): SVGSVGElement {
  const layout = layoutKeySpec(spec, { maxWidthPx: options.maxWidthPx });
  const hatchId = `${options.idPrefix}-cloud-hatch`;
  const svg = hs("svg", {
    viewBox: `0 0 ${short(layout.width)} ${short(layout.height)}`,
    role: "img",
    "aria-label": layout.ariaLabel,
    class: "meteo-gram meteo-gram-key",
  }) as SVGSVGElement;

  svg.appendChild(hs("style", null, DEFAULT_STYLESHEET));
  if (layout.hasHatch) {
    svg.appendChild(
      hs(
        "defs",
        null,
        hs(
          "pattern",
          {
            id: hatchId,
            width: 7,
            height: 7,
            patternUnits: "userSpaceOnUse",
            patternTransform: "rotate(45)",
          },
          hs("line", {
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
    for (const { item, x, swatchWidth, labelX } of row.items) {
      const chipY = swatchY - layout.chipHeight / 2;
      if (item.kind === "series") {
        svg.appendChild(
          hs("path", {
            d: `M${short(x)} ${short(swatchY)} H${short(x + swatchWidth)}`,
            class: item.className,
            fill: "none",
            "stroke-width": layout.swatchStroke,
            "stroke-linecap": "round",
            "stroke-dasharray": item.dash,
          }),
        );
      } else if (item.kind === "ramp") {
        item.classes.forEach((className, cIdx) => {
          svg.appendChild(
            hs("rect", {
              x: short(x + cIdx * layout.rampCellWidth),
              y: short(chipY),
              width: layout.rampCellWidth,
              height: layout.chipHeight,
              class: className,
            }),
          );
        });
        svg.appendChild(
          hs("rect", {
            x: short(x),
            y: short(chipY),
            width: swatchWidth,
            height: layout.chipHeight,
            class: "meteo-gram-key-frame",
            "stroke-width": 0.7,
          }),
        );
      } else if (item.kind === "windWindow") {
        const xIn = x + layout.chipWidth / 4;
        svg.appendChild(
          hs("path", {
            d: `M${short(xIn)} ${short(swatchY - 3.2)} L${short(xIn + 3)} ${short(swatchY + 2.4)} L${short(xIn - 3)} ${short(swatchY + 2.4)} Z`,
            class: "meteo-gram-wind-window-in",
          }),
        );
        svg.appendChild(
          hs("circle", {
            cx: short(x + (3 * layout.chipWidth) / 4),
            cy: short(swatchY),
            r: 2.4,
            class: "meteo-gram-wind-window-out",
            fill: "none",
            "stroke-width": 1.2,
          }),
        );
      } else if (item.kind === "stationObservation") {
        const cx = x + layout.chipWidth / 2;
        const r = 3.5;
        svg.appendChild(
          hs("path", {
            d: `M${short(cx)} ${short(swatchY - r)} L${short(cx + r)} ${short(swatchY)} L${short(cx)} ${short(swatchY + r)} L${short(cx - r)} ${short(swatchY)} Z`,
            class: "meteo-gram-station-anchor",
            "stroke-width": 1.2,
          }),
        );
      } else if (item.kind !== "note") {
        svg.appendChild(
          hs("rect", {
            x: short(x),
            y: short(chipY),
            width: layout.chipWidth,
            height: layout.chipHeight,
            fill: item.kind === "hatch" ? `url(#${hatchId})` : undefined,
            class:
              item.kind === "smokeHaze"
                ? "meteo-gram-smoke-cell"
                : item.kind === "measuredDimming"
                  ? "meteo-gram-dim-cell"
                  : item.kind === "band"
                    ? "meteo-gram-key-band"
                    : undefined,
            opacity: item.kind === "smokeHaze" || item.kind === "measuredDimming" ? 0.5 : undefined,
          }),
        );
        svg.appendChild(
          hs("rect", {
            x: short(x),
            y: short(chipY),
            width: layout.chipWidth,
            height: layout.chipHeight,
            class: "meteo-gram-key-frame",
            "stroke-width": 0.7,
          }),
        );
      }
      svg.appendChild(
        hs(
          "text",
          { x: short(labelX), y: short(swatchY + 3.5), class: "meteo-gram-key-label" },
          item.label,
        ),
      );
    }
  }

  if (layout.stability) {
    const stab = layout.stability;
    const g = hs("g", {
      role: "img",
      "aria-label":
        "Lapse-rate stability ramp: very unstable at the left through strong inversion at the right; boundary values in °C per 1,000 ft",
    });
    g.appendChild(
      hs(
        "text",
        {
          x: stab.titleX,
          y: short(stab.barTop + stab.barHeight / 2 + 3),
          class: "meteo-gram-key-title",
        },
        stab.title,
      ),
    );
    for (const entry of stab.classes) {
      g.appendChild(
        hs(
          "rect",
          {
            x: short(entry.x),
            y: short(stab.barTop),
            width: short(stab.cellW),
            height: stab.barHeight,
            class: `meteo-gram-stab-${entry.className}`,
          },
          hs("title", null, entry.label),
        ),
      );
    }
    for (const boundary of stab.boundaries) {
      g.appendChild(
        hs(
          "text",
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
      g.appendChild(
        hs(
          "text",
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
    svg.appendChild(g);
  }

  return svg;
}

function createSoundingBarbNode(barb: SoundingBarb, barbX: number): SVGElement {
  if (barb.calm) {
    return hs("circle", {
      cx: short(barbX),
      cy: short(barb.y),
      r: 3.6,
      class: "meteo-sounding-barb",
      "stroke-width": 1.1,
      fill: "none",
    });
  }
  const g = hs("g", {
    transform: `translate(${short(barbX)} ${short(barb.y)}) rotate(${short(barb.directionDeg)})`,
  });
  g.appendChild(
    hs("path", {
      d: barb.shaftPath,
      class: "meteo-sounding-barb",
      "stroke-width": 1.3,
      fill: "none",
      "stroke-linecap": "round",
    }),
  );
  for (const p of barb.pennantPaths)
    g.appendChild(hs("path", { d: p, class: "meteo-sounding-barb-fill", "stroke-width": 1 }));
  return g;
}

export function buildSoundingSvgDom(
  scene: SoundingScene,
  idPrefix: string,
): { svg: SVGSVGElement; selectionLayer: SVGGElement } {
  const { plotLeft, plotTop, plotWidth, plotHeight, barbX } = scene.scales;
  const plotBottom = plotTop + plotHeight;
  const plotRight = plotLeft + plotWidth;
  const plotClipId = `${idPrefix}-plot-clip`;
  const useFeet = scene.units?.altitude === "ft";
  const pUnit = scene.units?.pressure ?? "hPa";

  const svg = hs("svg", {
    viewBox: `0 0 ${short(scene.width)} ${short(scene.height)}`,
    role: "img",
    "aria-label": scene.ariaLabel,
    class: "meteo-sounding",
  }) as SVGSVGElement;
  svg.appendChild(hs("style", null, DEFAULT_SOUNDING_STYLESHEET));
  svg.appendChild(
    hs(
      "defs",
      null,
      hs(
        "clipPath",
        { id: plotClipId },
        hs("rect", { x: plotLeft, y: plotTop, width: plotWidth, height: plotHeight }),
      ),
    ),
  );
  svg.appendChild(
    hs("rect", {
      x: plotLeft,
      y: plotTop,
      width: plotWidth,
      height: plotHeight,
      class: "meteo-sounding-frame",
    }),
  );

  for (const tick of scene.axes.altitude) {
    svg.appendChild(
      hs("line", {
        x1: plotLeft,
        y1: short(tick.y),
        x2: plotRight,
        y2: short(tick.y),
        class: "meteo-sounding-gridline",
        "stroke-width": 1,
        opacity: 0.28,
      }),
    );
    svg.appendChild(
      hs(
        "text",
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
  svg.appendChild(
    hs(
      "text",
      { x: plotRight + 8, y: plotTop - 6, class: "meteo-sounding-unit meteo-sounding-mono" },
      pressureUnitLabel(pUnit),
    ),
  );
  for (const tick of scene.axes.pressureAltitude) {
    if (tick.pressureHpa === null) continue;
    const pText =
      pUnit === "kPa"
        ? String(Math.round(convertPressure(tick.pressureHpa, "kPa") * 10) / 10)
        : String(tick.pressureHpa);
    svg.appendChild(
      hs("line", {
        x1: plotRight,
        y1: short(tick.y),
        x2: plotRight + 4,
        y2: short(tick.y),
        class: "meteo-sounding-gridline",
        "stroke-width": 1,
        opacity: 0.6,
      }),
    );
    svg.appendChild(
      hs(
        "text",
        {
          x: plotRight + 8,
          y: short(tick.y + 3),
          class: "meteo-sounding-tick meteo-sounding-mono",
          opacity: 0.7,
        },
        pText,
      ),
    );
  }
  for (const tick of scene.axes.temperature) {
    svg.appendChild(
      hs("line", {
        x1: short(tick.x),
        x2: short(tick.x),
        y1: plotTop,
        y2: plotBottom,
        class: "meteo-sounding-gridline",
        "stroke-width": 0.6,
        opacity: 0.12,
      }),
    );
    svg.appendChild(
      hs(
        "text",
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
  svg.appendChild(
    hs(
      "text",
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
    svg.appendChild(
      hs(
        "text",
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

  const cg = hs("g", { "clip-path": `url(#${plotClipId})` });
  for (const curve of scene.adiabats.dry)
    cg.appendChild(
      hs("path", { d: curve.path, class: "meteo-sounding-dry-adiabat", "stroke-width": 0.8 }),
    );
  for (const curve of scene.adiabats.moist)
    cg.appendChild(
      hs("path", { d: curve.path, class: "meteo-sounding-moist-adiabat", "stroke-width": 0.8 }),
    );
  if (scene.buoyancy?.positivePath)
    cg.appendChild(
      hs("path", { d: scene.buoyancy.positivePath, class: "meteo-sounding-buoyancy-pos" }),
    );
  if (scene.buoyancy?.negativePath)
    cg.appendChild(
      hs("path", { d: scene.buoyancy.negativePath, class: "meteo-sounding-buoyancy-neg" }),
    );
  if (scene.triggerTemperature)
    cg.appendChild(
      hs("path", {
        d: scene.triggerTemperature.path,
        class: "meteo-sounding-trigger-line",
        "stroke-width": 1.2,
      }),
    );
  for (const mark of scene.marks) {
    if (mark.band) {
      cg.appendChild(
        hs("rect", {
          x: plotLeft,
          y: short(mark.band.yHigh),
          width: plotWidth,
          height: short(Math.max(0, mark.band.yLow - mark.band.yHigh)),
          class: `${mark.className}-band`,
        }),
      );
    }
    cg.appendChild(
      hs("line", {
        x1: plotLeft,
        x2: plotRight,
        y1: short(mark.y),
        y2: short(mark.y),
        class: mark.className,
        "stroke-width": 1.3,
        "stroke-dasharray": mark.dash,
      }),
    );
  }
  for (const trace of scene.traces) {
    if (trace.bandPath)
      cg.appendChild(hs("path", { d: trace.bandPath, class: `${trace.className}-band` }));
  }
  for (const trace of scene.traces) {
    if (trace.key === "parcel" && trace.segmentPath !== "") {
      cg.appendChild(
        hs("path", {
          d: trace.segmentPath,
          class: trace.className,
          fill: "none",
          "stroke-width": trace.strokeWidth,
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
          "stroke-dasharray": trace.dash,
        }),
      );
    }
  }
  for (const trace of scene.traces) {
    if (trace.key !== "parcel" && trace.segmentPath !== "") {
      cg.appendChild(
        hs("path", {
          d: trace.segmentPath,
          class: trace.className,
          fill: "none",
          "stroke-width": trace.strokeWidth,
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
          "stroke-dasharray": trace.dash,
        }),
      );
    }
  }
  for (const trace of scene.traces) {
    if (trace.key === "parcel") continue;
    for (const sample of trace.samples) {
      cg.appendChild(
        hs("circle", {
          cx: short(sample.x),
          cy: short(sample.y),
          r: 2.75,
          class: `${trace.className}-dot`,
          "stroke-width": 2,
        }),
      );
    }
  }
  if (scene.lcl)
    cg.appendChild(
      hs("circle", {
        cx: short(scene.lcl.x),
        cy: short(scene.lcl.y),
        r: 3.2,
        class: "meteo-sounding-lcl",
        "stroke-width": 1.2,
      }),
    );
  svg.appendChild(cg);

  for (const label of scene.markLabels) {
    if (label.leader) {
      svg.appendChild(
        hs("line", {
          x1: short(label.leader.x),
          x2: short(label.leader.x),
          y1: short(label.leader.y1),
          y2: short(label.leader.y2),
          class: label.className,
          "stroke-width": 1,
        }),
      );
    }
    svg.appendChild(
      hs(
        "text",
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
  for (const trace of scene.traces) {
    svg.appendChild(
      hs("line", {
        x1: short(trace.label.chip.x1),
        x2: short(trace.label.chip.x2),
        y1: short(trace.label.chip.y),
        y2: short(trace.label.chip.y),
        class: trace.className,
        "stroke-width": trace.strokeWidth,
        "stroke-linecap": "round",
        "stroke-dasharray": trace.dash,
      }),
    );
    svg.appendChild(
      hs(
        "text",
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
    svg.appendChild(
      hs("path", {
        d: `M${short(trig.x)} ${short(trig.y - 5)} L${short(trig.x + 4)} ${short(trig.y + 2)} L${short(trig.x - 4)} ${short(trig.y + 2)} Z`,
        class: "meteo-sounding-trigger",
        "stroke-width": 1.1,
      }),
    );
    svg.appendChild(
      hs(
        "text",
        {
          x: short(trig.labelPlacement.x),
          y: short(trig.labelPlacement.y),
          "text-anchor": trig.labelPlacement.anchor,
          class: "meteo-sounding-trigger-label meteo-sounding-haloed-text meteo-sounding-mono",
          "stroke-width": 2.4,
        },
        trig.label,
      ),
    );
  }
  for (const barb of scene.barbs) svg.appendChild(createSoundingBarbNode(barb, barbX));
  svg.appendChild(
    hs(
      "text",
      {
        x: short(plotLeft + plotWidth / 2),
        y: scene.height - 5,
        "text-anchor": "middle",
        class: "meteo-sounding-note",
      },
      scene.capNote,
    ),
  );

  const selectionLayer = hs("g", {
    class: "meteo-sounding-interactive-layer",
    "data-role": "selection-layer",
    "pointer-events": "none",
  }) as SVGGElement;
  svg.appendChild(selectionLayer);
  return { svg, selectionLayer };
}

export function updateSoundingSelectionDom(
  selectionLayer: SVGGElement,
  selection: SoundingSelection | null,
  barbX: number,
): void {
  selectionLayer.replaceChildren();
  if (!selection) return;
  selectionLayer.appendChild(
    hs("line", {
      x1: short(selection.x1),
      x2: short(selection.x2),
      y1: short(selection.y),
      y2: short(selection.y),
      class: "meteo-sounding-selection-line",
      "stroke-width": 1.2,
      "stroke-dasharray": "3 4",
    }),
  );
  if (selection.barb) {
    selectionLayer.appendChild(
      hs("circle", {
        cx: short(barbX),
        cy: short(selection.barb.y),
        r: 11,
        class: "meteo-sounding-selection-ring",
        "stroke-width": 1.4,
      }),
    );
  }
}

export function buildHodographSvgDom(
  scene: HodographScene,
  idPrefix: string,
): { svg: SVGSVGElement; selectionLayer: SVGGElement } {
  const { cx, cy, radius } = scene.scales;
  const clipId = `${idPrefix}-dial-clip`;
  const svg = hs("svg", {
    viewBox: `0 0 ${short(scene.width)} ${short(scene.height)}`,
    role: "img",
    "aria-label": scene.ariaLabel,
    class: "meteo-hodo",
  }) as SVGSVGElement;

  svg.appendChild(hs("style", null, DEFAULT_HODOGRAPH_STYLESHEET));
  svg.appendChild(
    hs(
      "defs",
      null,
      hs(
        "clipPath",
        { id: clipId },
        hs("circle", { cx: short(cx), cy: short(cy), r: short(radius + 2) }),
      ),
    ),
  );
  svg.appendChild(
    hs("circle", {
      cx: short(cx),
      cy: short(cy),
      r: short(radius),
      class: "meteo-hodo-face",
      "stroke-width": 1,
    }),
  );
  svg.appendChild(
    hs("line", {
      x1: short(cx - radius),
      x2: short(cx + radius),
      y1: short(cy),
      y2: short(cy),
      class: "meteo-hodo-axis",
      "stroke-width": 0.7,
      opacity: 0.35,
    }),
  );
  svg.appendChild(
    hs("line", {
      x1: short(cx),
      x2: short(cx),
      y1: short(cy - radius),
      y2: short(cy + radius),
      class: "meteo-hodo-axis",
      "stroke-width": 0.7,
      opacity: 0.35,
    }),
  );

  for (const ring of scene.rings) {
    svg.appendChild(
      hs("circle", {
        cx: short(cx),
        cy: short(cy),
        r: short(ring.r),
        class: "meteo-hodo-ring",
        "stroke-width": 0.7,
        "stroke-dasharray": "2 3",
        opacity: 0.45,
      }),
    );
    svg.appendChild(
      hs(
        "text",
        {
          x: short(cx + ring.r * 0.707 + 3),
          y: short(cy - ring.r * 0.707 + 3),
          class: "meteo-hodo-ring-label meteo-hodo-mono meteo-hodo-haloed-text",
          "stroke-width": 2,
        },
        ring.label,
      ),
    );
  }
  svg.appendChild(
    hs(
      "text",
      {
        x: short(scene.width - 10),
        y: 16,
        "text-anchor": "end",
        class: "meteo-hodo-ring-label meteo-hodo-mono",
      },
      scene.speedUnitLabel,
    ),
  );
  for (const cardinal of scene.cardinals) {
    svg.appendChild(
      hs(
        "text",
        {
          x: short(cardinal.x),
          y: short(cardinal.y),
          "text-anchor": cardinal.anchor,
          class: "meteo-hodo-cardinal",
        },
        cardinal.label,
      ),
    );
  }

  const cg = hs("g", { "clip-path": `url(#${clipId})` });
  if (scene.curvePath)
    cg.appendChild(
      hs("path", {
        d: scene.curvePath,
        class: "meteo-hodo-curve",
        "stroke-width": 1.6,
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      }),
    );
  for (const seg of scene.shearSegments) {
    if (seg.severity === "light") continue;
    cg.appendChild(
      hs("line", {
        x1: short(seg.x1),
        y1: short(seg.y1),
        x2: short(seg.x2),
        y2: short(seg.y2),
        class: `meteo-hodo-shear-${seg.severity}`,
        "stroke-width": seg.severity === "strong" ? 3.2 : 2.4,
        "stroke-linecap": "round",
        opacity: 0.45,
      }),
    );
  }
  if (scene.climbBand?.path)
    cg.appendChild(
      hs("path", {
        d: scene.climbBand.path,
        class: "meteo-hodo-climb",
        "stroke-width": 2.8,
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      }),
    );
  if (scene.climbBand?.shearVector) {
    const vec = scene.climbBand.shearVector;
    cg.appendChild(
      hs("path", {
        d: vec.shaftPath,
        class: "meteo-hodo-shear-vector",
        "stroke-width": 1.6,
        "stroke-dasharray": "4 3",
      }),
    );
    if (vec.arrowHeadPath)
      cg.appendChild(hs("path", { d: vec.arrowHeadPath, class: "meteo-hodo-shear-head" }));
  }
  for (const point of scene.points) {
    cg.appendChild(
      hs("circle", {
        cx: short(point.x),
        cy: short(point.y),
        r: point.surface ? 3.5 : point.inClimbBand ? 3 : 2.5,
        class: point.surface
          ? "meteo-hodo-point-surface"
          : point.inClimbBand
            ? "meteo-hodo-point-climb"
            : "meteo-hodo-point",
        "stroke-width": 1.4,
      }),
    );
  }
  svg.appendChild(cg);

  for (const point of scene.points) {
    if (!point.showLabel) continue;
    const rightSide = point.x >= cx;
    svg.appendChild(
      hs(
        "text",
        {
          x: short(point.x + (rightSide ? 6 : -6)),
          y: short(point.y + 3),
          "text-anchor": rightSide ? "start" : "end",
          class: "meteo-hodo-point-label meteo-hodo-mono meteo-hodo-haloed-text",
          "stroke-width": 2.4,
        },
        point.label,
      ),
    );
  }
  svg.appendChild(
    hs(
      "text",
      {
        x: short(scene.width / 2),
        y: short(scene.height - 8),
        "text-anchor": "middle",
        class: "meteo-hodo-note",
      },
      scene.capNote,
    ),
  );

  const selectionLayer = hs("g", {
    class: "meteo-hodo-interactive-layer",
    "data-role": "selection-layer",
    "pointer-events": "none",
  }) as SVGGElement;
  svg.appendChild(selectionLayer);
  return { svg, selectionLayer };
}

export function updateHodographSelectionDom(
  selectionLayer: SVGGElement,
  selection: HodographSelection | null,
): void {
  selectionLayer.replaceChildren();
  if (!selection) return;
  selectionLayer.appendChild(
    hs("circle", {
      cx: short(selection.point.x),
      cy: short(selection.point.y),
      r: 7.5,
      class: "meteo-hodo-selection-ring",
      "stroke-width": 1.6,
    }),
  );
}

function boardSpeed(speedMps: number, unit: SpeedUnit): string {
  const val = convertSpeed(speedMps, unit);
  return unit === "mps" ? String(Math.round(val * 10) / 10) : String(Math.round(val));
}

function boardAlt(altitudeM: number, unit: AltitudeUnit): string {
  return `${Math.round(convertAltitude(altitudeM, unit))} ${altitudeUnitLabel(unit)}`;
}

function boardClock(at: { local: string }): string {
  return at.local.slice(11);
}

function boardVoteWords(vote: CompareBoardVote, altUnit: AltitudeUnit): string | null {
  switch (vote.kind) {
    case "window":
      return null;
    case "quiet":
      return `quiet — ${vote.failed.join(", ")}`;
    case "abstained":
      return vote.reason === "outOfHorizon" ? "no call — out of horizon" : "no call — partial day";
    case "benched":
      return `not counted — terrain ${short(convertAltitude(vote.deltaM, altUnit))} ${altitudeUnitLabel(altUnit)}`;
  }
}

export function buildCompareBoardSvgDom(
  scene: CompareBoardScene,
  options: {
    idPrefix: string;
    units?: DisplayUnits;
    selectedModel?: string | null;
    modelLabels?: Readonly<Record<string, string>>;
    selectableModels?: ReadonlySet<string> | ((model: string, row: CompareBoardRow) => boolean);
    onSelectModel?: (model: string, row: CompareBoardRow) => void;
  },
): SVGSVGElement {
  const speedUnit: SpeedUnit = options.units?.speed ?? scene.units?.speed ?? "mps";
  const altUnit: AltitudeUnit = options.units?.altitude ?? scene.units?.altitude ?? "m";
  const sUnit = speedUnitLabel(speedUnit);
  const aUnit = altitudeUnitLabel(altUnit);
  const { width, height } = compareBoardDimensions(scene);
  const {
    cols,
    headHeight,
    rowHeight,
    laneTop,
    laneHeight,
    barTop,
    barHeight,
    limitTops,
    limitHeight,
  } = COMPARE_BOARD_LAYOUT;
  const laneX = (fraction: number) => cols.lane.x + fraction * cols.lane.w;
  const titleId = `${options.idPrefix}-title`;

  const svg = hs("svg", {
    viewBox: `0 0 ${width} ${height}`,
    role: "img",
    "aria-labelledby": titleId,
    class: "meteo-board",
  }) as SVGSVGElement;

  svg.appendChild(
    hs(
      "title",
      { id: titleId },
      `Compare board — ${scene.dateKey} (${scene.timeZone}), ${scene.rows.length} member${scene.rows.length === 1 ? "" : "s"}`,
    ),
  );
  svg.appendChild(hs("style", null, DEFAULT_BOARD_STYLESHEET));
  svg.appendChild(
    hs("rect", {
      x: 0.5,
      y: 0.5,
      width: width - 1,
      height: height - 1,
      class: "meteo-board-frame",
    }),
  );

  svg.appendChild(hs("text", { x: cols.model.x, y: 19, class: "meteo-board-head" }, "MODEL"));
  svg.appendChild(
    hs("text", { x: cols.launch.x, y: 19, class: "meteo-board-head" }, `LAUNCH ${sUnit}`),
  );
  svg.appendChild(
    hs("text", { x: cols.gust.x, y: 19, class: "meteo-board-head" }, `GUST ${sUnit}`),
  );
  svg.appendChild(
    hs("text", { x: cols.aloft.x, y: 19, class: "meteo-board-head" }, `ALOFT ${sUnit}`),
  );
  svg.appendChild(hs("text", { x: cols.top.x, y: 19, class: "meteo-board-head" }, `TOP ${aUnit}`));
  svg.appendChild(hs("text", { x: cols.storms.x, y: 19, class: "meteo-board-head" }, "STORMS"));
  for (const tick of scene.axis.ticks) {
    svg.appendChild(
      hs(
        "text",
        { x: short(laneX(tick.x)), y: 19, "text-anchor": "middle", class: "meteo-board-hour" },
        String(tick.hour).padStart(2, "0"),
      ),
    );
  }

  const isRowSelectable = (row: CompareBoardRow): boolean => {
    if (!options.onSelectModel) return false;
    if (options.selectableModels === undefined) return true;
    if (typeof options.selectableModels === "function") {
      return options.selectableModels(row.model, row);
    }
    return options.selectableModels.has(row.model);
  };

  scene.rows.forEach((row, index) => {
    const rowY = headHeight + index * rowHeight;
    const isSelected =
      options.selectedModel != null &&
      (options.selectedModel === row.model || options.selectedModel === row.member);
    const displayLabel = options.modelLabels?.[row.model] ?? row.model;
    const selectable = isRowSelectable(row);
    const rg = hs("g", {
      class: selectable ? "meteo-board-row meteo-briefing-compare-row" : "meteo-board-row",
      "data-model": row.model,
      role: selectable ? "button" : undefined,
      tabindex: selectable ? 0 : undefined,
      "aria-label": selectable ? `Select model ${displayLabel}` : undefined,
      "aria-pressed": selectable ? String(isSelected) : undefined,
    });
    if (selectable && options.onSelectModel) {
      const cb = options.onSelectModel;
      rg.addEventListener("click", () => cb(row.model, row));
      rg.addEventListener("keydown", (event: Event) => {
        const ke = event as KeyboardEvent;
        if (ke.key === "Enter" || ke.key === " ") {
          ke.preventDefault();
          cb(row.model, row);
        }
      });
    }
    rg.appendChild(
      hs("rect", {
        x: 1,
        y: rowY,
        width: width - 2,
        height: rowHeight,
        fill: "transparent",
        class: isSelected ? "meteo-board-row-selected" : undefined,
      }),
    );
    rg.appendChild(
      hs("text", { x: cols.model.x, y: rowY + 20, class: "meteo-board-model" }, displayLabel),
    );
    const notes: Array<{ content: string; className: string }> = [];
    if (row.kind === "ensemble") notes.push({ content: "ENSEMBLE", className: "meteo-board-kind" });
    const vText = boardVoteWords(row.vote, altUnit);
    if (vText) notes.push({ content: vText, className: "meteo-board-note" });
    notes.forEach((line, lIdx) => {
      rg.appendChild(
        hs(
          "text",
          { x: cols.model.x, y: rowY + 32 + lIdx * 11, class: line.className },
          line.content,
        ),
      );
    });

    rg.appendChild(
      hs("rect", {
        x: cols.lane.x,
        y: rowY + laneTop,
        width: cols.lane.w,
        height: laneHeight,
        class: "meteo-board-lane",
      }),
    );
    for (const tick of scene.axis.ticks) {
      rg.appendChild(
        hs("line", {
          x1: short(laneX(tick.x)),
          y1: rowY + laneTop,
          x2: short(laneX(tick.x)),
          y2: rowY + laneTop + laneHeight,
          class: "meteo-board-tick",
        }),
      );
    }
    for (const win of row.windows) {
      const x0 = laneX(win.x0);
      const x1 = laneX(win.x1);
      rg.appendChild(
        hs("rect", {
          x: short(x0),
          y: rowY + barTop,
          width: short(Math.max(1, x1 - x0)),
          height: barHeight,
          class: "meteo-board-window",
        }),
      );
      if (win.clippedAtStart)
        rg.appendChild(
          hs("path", {
            d: `M${short(x0 + 2)} ${rowY + barTop - 2} L${short(x0 - 2)} ${rowY + barTop + barHeight / 2} L${short(x0 + 2)} ${rowY + barTop + barHeight + 2}`,
            class: "meteo-board-window-clip",
          }),
        );
      if (win.clippedAtEnd)
        rg.appendChild(
          hs("path", {
            d: `M${short(x1 - 2)} ${rowY + barTop - 2} L${short(x1 + 2)} ${rowY + barTop + barHeight / 2} L${short(x1 - 2)} ${rowY + barTop + barHeight + 2}`,
            class: "meteo-board-window-clip",
          }),
        );
    }
    for (const exc of row.exceedances) {
      for (const run of exc.runs) {
        rg.appendChild(
          hs("rect", {
            x: short(laneX(run.x0)),
            y: rowY + limitTops[exc.quantity],
            width: short(Math.max(1, laneX(run.x1) - laneX(run.x0))),
            height: limitHeight,
            class: `meteo-board-limit meteo-board-limit-${exc.quantity}`,
          }),
        );
      }
    }
    if (row.storms?.capBreak) {
      const cb = row.storms.capBreak;
      if (cb.kind === "between") {
        rg.appendChild(
          hs("rect", {
            x: short(laneX(cb.x0)),
            y: rowY + laneTop,
            width: short(Math.max(1, laneX(cb.x1) - laneX(cb.x0))),
            height: 4,
            class: "meteo-board-cap-span",
          }),
        );
      }
      rg.appendChild(
        hs("path", {
          d: `M${short(laneX(cb.x0))} ${rowY + laneTop} l3.5 0 l-2 4 l3 0 l-5 6 l1.5 -4.5 l-3 0 z`,
          class: "meteo-board-cap",
        }),
      );
    }
    if (row.rainStart) {
      rg.appendChild(
        hs("path", {
          d: `M${short(laneX(row.rainStart.x))} ${rowY + laneTop + laneHeight - 8} l2.4 4 a2.8 2.8 0 1 1 -4.8 0 z`,
          class: "meteo-board-rain",
        }),
      );
    }

    const addCell = (x: number, lines: string[], className: string) => {
      lines.forEach((line, lIdx) => {
        rg.appendChild(hs("text", { x, y: rowY + 24 + lIdx * 13, class: className }, line));
      });
    };

    if (row.launch) {
      const fmt = (ep: { directionDeg: number | null; speedMps: number }) =>
        ep.directionDeg === null
          ? `· ${boardSpeed(ep.speedMps, speedUnit)}`
          : `${Math.round(ep.directionDeg)}° ${boardSpeed(ep.speedMps, speedUnit)}`;
      addCell(
        cols.launch.x,
        [
          `${fmt(row.launch.start)} → ${fmt(row.launch.end)} ${sUnit}`,
          ...(row.launch.netVeerDeg === null ? [] : [`veer ${Math.round(row.launch.netVeerDeg)}°`]),
        ],
        row.overCeiling.surfaceWind ? "meteo-board-cell-over" : "meteo-board-cell",
      );
    } else addCell(cols.launch.x, ["—"], "meteo-board-cell-blank");

    if (row.gust) {
      const suffix =
        row.gust.semantics === "hourMax"
          ? " hr-max"
          : row.gust.semantics === "instant"
            ? " inst"
            : "";
      addCell(
        cols.gust.x,
        [`${boardSpeed(row.gust.gustMps, speedUnit)}${suffix}`],
        row.overCeiling.gust ? "meteo-board-cell-over" : "meteo-board-cell",
      );
    } else addCell(cols.gust.x, ["—"], "meteo-board-cell-blank");

    if (row.aloft) {
      addCell(
        cols.aloft.x,
        [`${boardSpeed(row.aloft.windMps, speedUnit)} @ ${boardAlt(row.aloft.heightM, altUnit)}`],
        row.overCeiling.bandWind ? "meteo-board-cell-over" : "meteo-board-cell",
      );
    } else addCell(cols.aloft.x, ["—"], "meteo-board-cell-blank");

    if (row.top) {
      addCell(
        cols.top.x,
        [
          boardAlt(row.top.liftTopM, altUnit),
          ...(row.top.cloudCapped === true ? ["cloud base"] : []),
        ],
        "meteo-board-cell",
      );
    } else addCell(cols.top.x, ["—"], "meteo-board-cell-blank");

    if (row.storms) {
      let headline = "no instability";
      if (row.storms.verdict === "capBreaks" && row.storms.capBreak) {
        const cb = row.storms.capBreak;
        headline =
          cb.kind === "between"
            ? `breaks ${boardClock(cb.start)}–${boardClock(cb.end)}`
            : cb.kind === "alreadyOpenAt"
              ? `open from ${boardClock(cb.start)}`
              : `breaks ${boardClock(cb.start)}`;
      } else if (row.storms.verdict === "cappedAllDay") {
        headline = row.storms.cadence === "multiHour" ? "capped at all samples" : "capped all day";
      } else if (row.storms.verdict === "openButWeak") {
        headline = "open, little energy";
      } else if (row.storms.verdict === "capUnjudgeable") {
        headline = "no CIN data";
      }
      addCell(
        cols.storms.x,
        [headline, `CAPE ${Math.round(row.storms.peakCapeJkg)} J/kg`],
        "meteo-board-cell",
      );
    } else addCell(cols.storms.x, ["—"], "meteo-board-cell-blank");

    svg.appendChild(rg);
  });

  return svg;
}
