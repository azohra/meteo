import type { KeySpec } from "../../scene/key.js";
import type { MeteogramScene, SceneSelection } from "../../scene/types.js";
import {
  buildMeteogramKeySvgNode,
  buildMeteogramSelectionNodes,
  buildMeteogramSvgNode,
  type SvgNode,
} from "../../svg/index.js";
import type { SoundingScene, SoundingSelection } from "../../sounding/scene/types.js";
import { buildSoundingSelectionNodes, buildSoundingSvgNode } from "../../sounding/svg/index.js";
import type { HodographScene, HodographSelection } from "../../hodograph/scene/types.js";
import { buildHodographSelectionNodes, buildHodographSvgNode } from "../../hodograph/svg/index.js";
import { buildCompareBoardSvgNode } from "../../compare-board/svg.js";
import type { CompareBoardRow, CompareBoardScene } from "../../compare-board/types.js";
import type { DisplayUnits } from "../../units.js";
import { SVG_NS, hs } from "./dom.js";

/** Mounts a canonical `SvgNode` tree strictly via `document.createElementNS(SVG_NS, ...)`. */
function mountSvgNode(node: SvgNode): SVGElement {
  const el = document.createElementNS(SVG_NS, node.tag);
  if (node.attrs) {
    for (const [name, value] of Object.entries(node.attrs)) {
      if (value === null || value === undefined || value === false) continue;
      if (typeof value === "function") {
        if (name.startsWith("on") && name.length > 2) {
          el.addEventListener(name.slice(2).toLowerCase(), value as EventListener);
        }
      } else if (value === true) {
        el.setAttribute(name, "");
      } else {
        el.setAttribute(name, String(value));
      }
    }
  }
  if (node.children) {
    for (const child of node.children) {
      if (child === null || child === undefined || child === false) continue;
      if (typeof child === "string" || typeof child === "number") {
        el.appendChild(document.createTextNode(String(child)));
      } else {
        el.appendChild(mountSvgNode(child));
      }
    }
  }
  return el;
}

/**
 * Builds a Meteogram SVG DOM element strictly via `createElementNS`, returning
 * both the `<svg>` root and the dedicated `<g data-role="selection-layer">`
 * so pointer hover and keyboard selection update only 2–3 overlay nodes.
 */
export function buildMeteogramSvgDom(
  scene: MeteogramScene,
  idPrefix: string,
  options?: { includeStylesheet?: boolean },
): { svg: SVGSVGElement; selectionLayer: SVGGElement } {
  const svg = mountSvgNode(
    buildMeteogramSvgNode(scene, {
      idPrefix,
      includeSelection: false,
      stylesheet: options?.includeStylesheet === false ? null : undefined,
    }),
  ) as SVGSVGElement;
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
  selectionLayer.replaceChildren(...buildMeteogramSelectionNodes(selection).map(mountSvgNode));
}

/** Builds a Meteogram key SVG DOM element strictly via `createElementNS`. */
export function buildMeteogramKeySvgDom(
  spec: KeySpec,
  options: { idPrefix: string; maxWidthPx?: number; includeStylesheet?: boolean },
): SVGSVGElement {
  return mountSvgNode(
    buildMeteogramKeySvgNode(spec, {
      idPrefix: options.idPrefix,
      maxWidthPx: options.maxWidthPx,
      stylesheet: options.includeStylesheet === false ? null : undefined,
    }),
  ) as SVGSVGElement;
}

export function buildSoundingSvgDom(
  scene: SoundingScene,
  idPrefix: string,
  options?: { includeStylesheet?: boolean },
): { svg: SVGSVGElement; selectionLayer: SVGGElement } {
  const svg = mountSvgNode(
    buildSoundingSvgNode(scene, {
      idPrefix,
      includeSelection: false,
      stylesheet: options?.includeStylesheet === false ? null : undefined,
    }),
  ) as SVGSVGElement;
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
  selectionLayer.replaceChildren(
    ...buildSoundingSelectionNodes(selection, barbX).map(mountSvgNode),
  );
}

export function buildHodographSvgDom(
  scene: HodographScene,
  idPrefix: string,
  options?: { showCaption?: boolean; includeStylesheet?: boolean },
): { svg: SVGSVGElement; selectionLayer: SVGGElement } {
  const svg = mountSvgNode(
    buildHodographSvgNode(scene, {
      idPrefix,
      includeSelection: false,
      showCaption: options?.showCaption,
      stylesheet: options?.includeStylesheet === false ? null : undefined,
    }),
  ) as SVGSVGElement;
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
  selectionLayer.replaceChildren(...buildHodographSelectionNodes(selection).map(mountSvgNode));
}

export function buildCompareBoardSvgDom(
  scene: CompareBoardScene,
  options: {
    idPrefix: string;
    units?: DisplayUnits;
    selectedModel?: string | null;
    modelLabels?: Readonly<Record<string, string>>;
    selectableModels?: ReadonlySet<string> | ((model: string, row: CompareBoardRow) => boolean);
    widthPx?: number;
    onSelectModel?: (model: string, row: CompareBoardRow) => void;
    includeStylesheet?: boolean;
  },
): SVGSVGElement {
  return mountSvgNode(
    buildCompareBoardSvgNode(scene, {
      idPrefix: options.idPrefix,
      units: options.units,
      selectedModel: options.selectedModel,
      modelLabels: options.modelLabels,
      selectableModels: options.selectableModels,
      widthPx: options.widthPx,
      onSelectModel: options.onSelectModel,
      stylesheet: options.includeStylesheet === false ? null : undefined,
    }),
  ) as SVGSVGElement;
}
