import { el, text } from "../../xml.js";
import { short } from "../../scene/path.js";
import type { HodographScene } from "../scene/types.js";
import { DEFAULT_HODOGRAPH_STYLESHEET } from "./theme.js";

export {
  DEFAULT_HODOGRAPH_STYLESHEET,
  HODOGRAPH_BASE_TOKENS,
  HODOGRAPH_TOKEN_DEFAULTS,
} from "./theme.js";

export interface RenderHodographSvgOptions {
  /** Stylesheet embedded in a <style> block; defaults to DEFAULT_HODOGRAPH_STYLESHEET, and null omits it. */
  stylesheet?: string | null;
  /** Prefix for generated element ids. Default "meteo-hodo". */
  idPrefix?: string;
}

/** Serializes a hodograph scene into a self-contained, deterministic SVG document string. */
export function renderHodographSvg(
  scene: HodographScene,
  options: RenderHodographSvgOptions = {},
): string {
  const idPrefix = options.idPrefix ?? "meteo-hodo";
  const clipId = `${idPrefix}-dial-clip`;
  const stylesheet =
    options.stylesheet === undefined ? DEFAULT_HODOGRAPH_STYLESHEET : options.stylesheet;
  const { cx, cy, radius } = scene.scales;
  const body: string[] = [];

  if (stylesheet) body.push(el("style", {}, `\n${stylesheet}\n`));
  body.push(
    el(
      "defs",
      {},
      el(
        "clipPath",
        { id: clipId },
        el("circle", { cx: short(cx), cy: short(cy), r: short(radius + 2) }),
      ),
    ),
  );

  // Outer dial face
  body.push(
    el("circle", {
      cx: short(cx),
      cy: short(cy),
      r: short(radius),
      class: "meteo-hodo-face",
      "stroke-width": 1,
    }),
  );

  // Crosshair axes (N-S, E-W)
  body.push(
    el("line", {
      x1: short(cx - radius),
      x2: short(cx + radius),
      y1: short(cy),
      y2: short(cy),
      class: "meteo-hodo-axis",
      "stroke-width": 0.7,
      opacity: 0.35,
    }),
    el("line", {
      x1: short(cx),
      x2: short(cx),
      y1: short(cy - radius),
      y2: short(cy + radius),
      class: "meteo-hodo-axis",
      "stroke-width": 0.7,
      opacity: 0.35,
    }),
  );

  // Concentric speed rings + numeric labels along the NE radial
  for (const ring of scene.rings) {
    body.push(
      el("circle", {
        cx: short(cx),
        cy: short(cy),
        r: short(ring.r),
        class: "meteo-hodo-ring",
        "stroke-width": 0.7,
        "stroke-dasharray": "2 3",
        opacity: 0.45,
      }),
      text(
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

  // Unit badge in top-right corner
  body.push(
    text(
      {
        x: short(scene.width - 10),
        y: 16,
        "text-anchor": "end",
        class: "meteo-hodo-ring-label meteo-hodo-mono",
      },
      scene.speedUnitLabel,
    ),
  );

  // Cardinal labels
  for (const cardinal of scene.cardinals) {
    body.push(
      text(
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

  // Clipped wind profile, climb band, shear vector, and level markers
  const clipped: string[] = [];
  if (scene.curvePath) {
    clipped.push(
      el("path", {
        d: scene.curvePath,
        class: "meteo-hodo-curve",
        "stroke-width": 1.6,
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      }),
    );
  }
  for (const seg of scene.shearSegments) {
    if (seg.severity === "light") continue;
    clipped.push(
      el("line", {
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
  if (scene.climbBand?.path) {
    clipped.push(
      el("path", {
        d: scene.climbBand.path,
        class: "meteo-hodo-climb",
        "stroke-width": 2.8,
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      }),
    );
  }
  if (scene.climbBand?.shearVector) {
    const vec = scene.climbBand.shearVector;
    clipped.push(
      el("path", {
        d: vec.shaftPath,
        class: "meteo-hodo-shear-vector",
        "stroke-width": 1.6,
        "stroke-dasharray": "4 3",
      }),
    );
    if (vec.arrowHeadPath) {
      clipped.push(
        el("path", {
          d: vec.arrowHeadPath,
          class: "meteo-hodo-shear-head",
        }),
      );
    }
  }
  for (const point of scene.points) {
    const pointClass = point.surface
      ? "meteo-hodo-point-surface"
      : point.inClimbBand
        ? "meteo-hodo-point-climb"
        : "meteo-hodo-point";
    clipped.push(
      el("circle", {
        cx: short(point.x),
        cy: short(point.y),
        r: point.surface ? 3.5 : point.inClimbBand ? 3 : 2.5,
        class: pointClass,
        "stroke-width": 1.4,
      }),
    );
  }
  if (scene.selection) {
    clipped.push(
      el("circle", {
        cx: short(scene.selection.point.x),
        cy: short(scene.selection.point.y),
        r: 7.5,
        class: "meteo-hodo-selection-ring",
        "stroke-width": 1.6,
      }),
    );
  }
  if (clipped.length > 0) {
    body.push(el("g", { "clip-path": `url(#${clipId})` }, `\n${clipped.join("\n")}\n`));
  }

  // Altitude labels outside clip so edge tags never slice
  for (const point of scene.points) {
    if (!point.showLabel) continue;
    const rightSide = point.x >= cx;
    body.push(
      text(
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

  // Footer caption
  body.push(
    text(
      {
        x: short(scene.width / 2),
        y: short(scene.height - 8),
        "text-anchor": "middle",
        class: "meteo-hodo-note",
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
      class: "meteo-hodo",
    },
    `\n${body.join("\n")}\n`,
  );
}
