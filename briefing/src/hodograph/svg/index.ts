import { short } from "../../scene/path.js";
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
} from "../../svg/node.js";
import type { HodographScene, HodographSelection } from "../scene/types.js";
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
  /** Include `scene.selection` inside the static tree (default true; interactive React/DOM bindings set false). */
  includeSelection?: boolean;
  /** Override whether to render the bottom caption text; defaults to `scene.showCaption`. */
  showCaption?: boolean;
}

/** Builds the canonical Hodograph selection ring node. */
export function buildHodographSelectionNodes(selection: HodographSelection | null): SvgNode[] {
  if (!selection) return [];
  return [
    svgKeyed("sel-ring", "circle", {
      cx: short(selection.point.x),
      cy: short(selection.point.y),
      r: 7.5,
      class: "meteo-hodo-selection-ring",
      "stroke-width": 1.6,
    }),
  ];
}

/** Root `<svg>` attributes for a Hodograph scene (shared by static and interactive renderers). */
export function hodographSvgRootAttrs(scene: HodographScene): Record<string, SvgAttrValue> {
  return {
    xmlns: "http://www.w3.org/2000/svg",
    viewBox: `0 0 ${short(scene.width)} ${short(scene.height)}`,
    width: short(scene.width),
    height: short(scene.height),
    role: "img",
    "aria-label": scene.ariaLabel,
    class: "meteo-hodo",
  };
}

/** Builds the canonical renderer-independent `SvgNode` tree for a Hodograph scene. */
export function buildHodographSvgNode(
  scene: HodographScene,
  options: RenderHodographSvgOptions = {},
): SvgNode {
  const idPrefix = options.idPrefix ?? "meteo-hodo";
  const clipId = `${idPrefix}-dial-clip`;
  const stylesheet =
    options.stylesheet === undefined ? DEFAULT_HODOGRAPH_STYLESHEET : options.stylesheet;
  const includeSelection = options.includeSelection !== false;
  const showCaption = options.showCaption ?? scene.showCaption;
  const { cx, cy, radius } = scene.scales;
  const body: SvgChild[] = [];

  if (stylesheet) body.push(svgStyle(stylesheet));
  body.push(
    svgKeyed(
      "defs",
      "defs",
      undefined,
      svgEl(
        "clipPath",
        { id: clipId },
        svgEl("circle", { cx: short(cx), cy: short(cy), r: short(radius + 2) }),
      ),
    ),
    svgKeyed("face", "circle", {
      cx: short(cx),
      cy: short(cy),
      r: short(radius),
      class: "meteo-hodo-face",
      "stroke-width": 1,
    }),
    svgKeyed("axis-ew", "line", {
      x1: short(cx - radius),
      x2: short(cx + radius),
      y1: short(cy),
      y2: short(cy),
      class: "meteo-hodo-axis",
      "stroke-width": 0.7,
      opacity: 0.35,
    }),
    svgKeyed("axis-ns", "line", {
      x1: short(cx),
      x2: short(cx),
      y1: short(cy - radius),
      y2: short(cy + radius),
      class: "meteo-hodo-axis",
      "stroke-width": 0.7,
      opacity: 0.35,
    }),
  );

  scene.rings.forEach((ring, idx) => {
    body.push(
      svgKeyed(`r-${idx}`, "circle", {
        cx: short(cx),
        cy: short(cy),
        r: short(ring.r),
        class: "meteo-hodo-ring",
        "stroke-width": 0.7,
        "stroke-dasharray": "2 3",
        opacity: 0.45,
      }),
      svgText(
        {
          x: short(cx + ring.r * 0.707 + 3),
          y: short(cy - ring.r * 0.707 + 3),
          class: "meteo-hodo-ring-label meteo-hodo-mono meteo-hodo-haloed-text",
          "stroke-width": 2,
        },
        ring.label,
        `rl-${idx}`,
      ),
    );
  });

  body.push(
    svgText(
      {
        x: short(scene.width - 10),
        y: 16,
        "text-anchor": "end",
        class: "meteo-hodo-ring-label meteo-hodo-mono",
      },
      scene.speedUnitLabel,
      "unit",
    ),
  );

  for (const cardinal of scene.cardinals) {
    body.push(
      svgText(
        {
          x: short(cardinal.x),
          y: short(cardinal.y),
          "text-anchor": cardinal.anchor,
          class: "meteo-hodo-cardinal",
        },
        cardinal.label,
        `c-${cardinal.label}`,
      ),
    );
  }

  const clipped: SvgNode[] = [];
  if (scene.curvePath) {
    clipped.push(
      svgKeyed("curve", "path", {
        d: scene.curvePath,
        class: "meteo-hodo-curve",
        "stroke-width": 1.6,
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      }),
    );
  }
  scene.shearSegments.forEach((seg, idx) => {
    if (seg.severity === "light") return;
    clipped.push(
      svgKeyed(`ss-${idx}`, "line", {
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
  });
  if (scene.climbBand?.path) {
    clipped.push(
      svgKeyed("climb", "path", {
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
      svgKeyed("svec", "path", {
        d: vec.shaftPath,
        class: "meteo-hodo-shear-vector",
        "stroke-width": 1.6,
        "stroke-dasharray": "4 3",
      }),
    );
    if (vec.arrowHeadPath) {
      clipped.push(
        svgKeyed("shead", "path", {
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
      svgKeyed(`pt-${point.index}`, "circle", {
        cx: short(point.x),
        cy: short(point.y),
        r: point.surface ? 3.5 : point.inClimbBand ? 3 : 2.5,
        class: pointClass,
        "stroke-width": 1.4,
      }),
    );
  }
  if (includeSelection && scene.selection) {
    clipped.push(...buildHodographSelectionNodes(scene.selection));
  }
  if (clipped.length > 0) {
    body.push(svgMultiline(svgKeyed("clipped", "g", { "clip-path": `url(#${clipId})` }, clipped)));
  }

  for (const point of scene.points) {
    if (!point.showLabel) continue;
    body.push(
      svgText(
        {
          x: short(point.labelX),
          y: short(point.labelY),
          "text-anchor": point.labelAnchor,
          class: "meteo-hodo-point-label meteo-hodo-mono meteo-hodo-haloed-text",
          "stroke-width": 2.4,
        },
        point.label,
        `pl-${point.index}`,
      ),
    );
  }

  if (showCaption) {
    body.push(
      svgText(
        {
          x: short(scene.width / 2),
          y: short(scene.height - 9),
          "text-anchor": "middle",
          class: "meteo-hodo-note",
        },
        scene.capNote,
        "cap-note",
      ),
    );
  }

  return svgMultiline(svgEl("svg", hodographSvgRootAttrs(scene), body));
}

/** Serializes a hodograph scene into a self-contained, deterministic SVG document string. */
export function renderHodographSvg(
  scene: HodographScene,
  options: RenderHodographSvgOptions = {},
): string {
  return renderSvgString(buildHodographSvgNode(scene, options));
}
