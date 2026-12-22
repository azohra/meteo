"use client";
import { createElement, memo, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import type { KeySpec } from "../../scene/key.js";
import type { MeteogramScene, SceneSelection } from "../../scene/types.js";
import {
  buildMeteogramKeySvgNode,
  buildMeteogramSelectionNodes,
  buildMeteogramSvgNode,
  meteogramSvgRootAttrs,
  type SvgChild,
  type SvgNode,
} from "../../svg/index.js";
import type { SoundingScene, SoundingSelection } from "../../sounding/scene/types.js";
import {
  buildSoundingSelectionNodes,
  buildSoundingSvgNode,
  soundingSvgRootAttrs,
} from "../../sounding/svg/index.js";
import type { HodographScene, HodographSelection } from "../../hodograph/scene/types.js";
import {
  buildHodographSelectionNodes,
  buildHodographSvgNode,
  hodographSvgRootAttrs,
} from "../../hodograph/svg/index.js";
import { buildCompareBoardSvgNode } from "../../compare-board/svg.js";
import type { CompareBoardRow, CompareBoardScene } from "../../compare-board/types.js";
import type { DisplayUnits } from "../../units.js";

function toReactSvgPropName(name: string): string {
  if (name === "class") return "className";
  if (name === "tabindex") return "tabIndex";
  if (name.startsWith("aria-") || name.startsWith("data-")) return name;
  if (!name.includes("-")) return name;
  return name.replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
}

function toReactSvgProps(
  attrs: SvgNode["attrs"],
  extra?: Record<string, unknown>,
): Record<string, unknown> {
  const props: Record<string, unknown> = {};
  if (attrs) {
    for (const [name, value] of Object.entries(attrs)) {
      if (value === null || value === undefined || value === false) continue;
      props[toReactSvgPropName(name)] = value;
    }
  }
  if (extra) {
    for (const [name, value] of Object.entries(extra)) {
      if (value !== undefined) props[name] = value;
    }
  }
  return props;
}

function renderSvgChild(child: SvgChild, fallbackKey: number): ReactNode {
  if (child === null || child === undefined || child === false) return null;
  if (typeof child === "string" || typeof child === "number") return child;
  return renderSvgNode(child, child.key ?? fallbackKey);
}

function renderSvgNode(node: SvgNode, key?: string | number): ReactNode {
  const props = toReactSvgProps(node.attrs, key !== undefined ? { key } : undefined);
  const children = node.children?.map((child, idx) => renderSvgChild(child, idx));
  return children && children.length > 0
    ? createElement(node.tag, props, ...children)
    : createElement(node.tag, props);
}

function renderChildren(children: readonly SvgChild[] | undefined): ReactNode[] {
  if (!children) return [];
  return children.map((child, idx) => renderSvgChild(child, idx));
}

const MeteogramStaticLayer = memo(function MeteogramStaticLayer({
  scene,
  idPrefix,
  includeStylesheet,
}: {
  scene: MeteogramScene;
  idPrefix: string;
  includeStylesheet: boolean;
}) {
  const tree = buildMeteogramSvgNode(scene, {
    idPrefix,
    stylesheet: includeStylesheet ? undefined : null,
    includeSelection: false,
  });
  return <>{renderChildren(tree.children)}</>;
});

export function MeteogramSvg({
  scene,
  selection,
  idPrefix,
  includeStylesheet = true,
  svgRef,
  onPointerMove,
  onPointerLeave,
  onClick,
}: {
  scene: MeteogramScene;
  selection: SceneSelection | null;
  idPrefix: string;
  includeStylesheet?: boolean;
  svgRef?: { current: SVGSVGElement | null };
  onPointerMove?: (event: PointerEvent<SVGSVGElement>) => void;
  onPointerLeave?: () => void;
  onClick?: (event: MouseEvent<SVGSVGElement>) => void;
}) {
  const props = toReactSvgProps(meteogramSvgRootAttrs(scene), {
    ref: svgRef,
    onPointerMove,
    onPointerLeave,
    onClick,
  });
  return createElement(
    "svg",
    props,
    <MeteogramStaticLayer
      scene={scene}
      idPrefix={idPrefix}
      includeStylesheet={includeStylesheet}
    />,
    selection ? (
      <g className="meteo-gram-interactive-layer" pointerEvents="none">
        {renderChildren(buildMeteogramSelectionNodes(selection))}
      </g>
    ) : null,
  );
}

export const MeteogramKeySvg = memo(function MeteogramKeySvg({
  spec,
  idPrefix,
  maxWidthPx,
  includeStylesheet = true,
}: {
  spec: KeySpec;
  idPrefix: string;
  maxWidthPx?: number;
  includeStylesheet?: boolean;
}) {
  return renderSvgNode(
    buildMeteogramKeySvgNode(spec, {
      idPrefix,
      maxWidthPx,
      stylesheet: includeStylesheet ? undefined : null,
    }),
  );
});

const SoundingStaticLayer = memo(function SoundingStaticLayer({
  scene,
  idPrefix,
  includeStylesheet,
}: {
  scene: SoundingScene;
  idPrefix: string;
  includeStylesheet: boolean;
}) {
  const tree = buildSoundingSvgNode(scene, {
    idPrefix,
    stylesheet: includeStylesheet ? undefined : null,
    includeSelection: false,
  });
  return <>{renderChildren(tree.children)}</>;
});

export function SoundingSvg({
  scene,
  selection,
  idPrefix,
  includeStylesheet = true,
  svgRef,
  onPointerMove,
  onPointerLeave,
  onClick,
}: {
  scene: SoundingScene;
  selection: SoundingSelection | null;
  idPrefix: string;
  includeStylesheet?: boolean;
  svgRef?: { current: SVGSVGElement | null };
  onPointerMove?: (event: PointerEvent<SVGSVGElement>) => void;
  onPointerLeave?: () => void;
  onClick?: (event: MouseEvent<SVGSVGElement>) => void;
}) {
  const props = toReactSvgProps(soundingSvgRootAttrs(scene), {
    ref: svgRef,
    onPointerMove,
    onPointerLeave,
    onClick,
  });
  return createElement(
    "svg",
    props,
    <SoundingStaticLayer scene={scene} idPrefix={idPrefix} includeStylesheet={includeStylesheet} />,
    selection ? (
      <g className="meteo-sounding-interactive-layer" pointerEvents="none">
        {renderChildren(buildSoundingSelectionNodes(selection, scene.scales.barbX))}
      </g>
    ) : null,
  );
}

const HodographStaticLayer = memo(function HodographStaticLayer({
  scene,
  idPrefix,
  includeStylesheet,
  showCaption,
}: {
  scene: HodographScene;
  idPrefix: string;
  includeStylesheet: boolean;
  showCaption?: boolean;
}) {
  const tree = buildHodographSvgNode(scene, {
    idPrefix,
    stylesheet: includeStylesheet ? undefined : null,
    includeSelection: false,
    showCaption,
  });
  return <>{renderChildren(tree.children)}</>;
});

export function HodographSvg({
  scene,
  selection,
  idPrefix,
  includeStylesheet = true,
  showCaption,
  svgRef,
  onPointerMove,
  onPointerLeave,
  onClick,
}: {
  scene: HodographScene;
  selection: HodographSelection | null;
  idPrefix: string;
  includeStylesheet?: boolean;
  showCaption?: boolean;
  svgRef?: { current: SVGSVGElement | null };
  onPointerMove?: (event: PointerEvent<SVGSVGElement>) => void;
  onPointerLeave?: () => void;
  onClick?: (event: MouseEvent<SVGSVGElement>) => void;
}) {
  const props = toReactSvgProps(hodographSvgRootAttrs(scene), {
    ref: svgRef,
    onPointerMove,
    onPointerLeave,
    onClick,
  });
  return createElement(
    "svg",
    props,
    <HodographStaticLayer
      scene={scene}
      idPrefix={idPrefix}
      includeStylesheet={includeStylesheet}
      showCaption={showCaption}
    />,
    selection ? (
      <g className="meteo-hodo-interactive-layer" pointerEvents="none">
        {renderChildren(buildHodographSelectionNodes(selection))}
      </g>
    ) : null,
  );
}

export function CompareBoardSvg({
  scene,
  units,
  selectedModel,
  modelLabels,
  selectableModels,
  widthPx,
  idPrefix,
  includeStylesheet = true,
  onSelectModel,
}: {
  scene: CompareBoardScene;
  units?: DisplayUnits;
  selectedModel?: string | null;
  modelLabels?: Readonly<Record<string, string>>;
  selectableModels?: ReadonlySet<string> | ((model: string, row: CompareBoardRow) => boolean);
  widthPx?: number;
  idPrefix: string;
  includeStylesheet?: boolean;
  onSelectModel?: (model: string, row: CompareBoardRow) => void;
}) {
  const tree = buildCompareBoardSvgNode(scene, {
    idPrefix,
    units,
    selectedModel,
    modelLabels,
    selectableModels,
    widthPx,
    onSelectModel,
    stylesheet: includeStylesheet ? undefined : null,
  });
  const props = toReactSvgProps(tree.attrs);
  const children = tree.children?.map((child, idx) => renderSvgChild(child, idx));
  return children && children.length > 0
    ? createElement(tree.tag, props, ...children)
    : createElement(tree.tag, props);
}
