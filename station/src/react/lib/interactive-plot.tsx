"use client";
import {
  memo,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { ChartFrame } from "../../geometry.js";
import type { SceneChild } from "../../scene/node.js";
import { renderChildren } from "../components/SceneTree.js";

/* Fragment-wrapped static SVG layer: bails out via React.memo when scene data
 * is unchanged so hover/pin cursor updates never walk or reconcile static plot
 * nodes, while adding zero wrapper elements to preserve DOM parity with the
 * custom-element binding. */
const StaticPlotLayer = memo(function StaticPlotLayer({
  nodes,
}: {
  nodes: ReadonlyArray<SceneChild>;
}) {
  return <>{renderChildren(nodes)}</>;
});

export function InteractivePlotSvg({
  cursor,
  frame,
  hit,
  staticChildren,
  svg,
}: {
  cursor: ReadonlyArray<SceneChild>;
  frame: ChartFrame;
  hit: {
    onClick: (event: ReactMouseEvent<SVGRectElement>) => void;
    onKeyDown: (event: ReactKeyboardEvent<SVGRectElement>) => void;
    onPointerLeave: () => void;
    onPointerMove: (event: ReactPointerEvent<SVGRectElement>) => void;
  };
  staticChildren: ReadonlyArray<SceneChild>;
  svg: { ariaLabel: string; className: string; height: number; viewBox: string; width: number };
}) {
  return (
    <svg
      aria-label={svg.ariaLabel}
      className={svg.className}
      height={svg.height}
      role="img"
      viewBox={svg.viewBox}
      width={svg.width}
    >
      <StaticPlotLayer nodes={staticChildren} />
      {renderChildren(cursor)}
      <rect
        className="meteo-hit"
        fill="transparent"
        height={frame.height}
        onClick={hit.onClick}
        onKeyDown={hit.onKeyDown}
        onPointerLeave={hit.onPointerLeave}
        onPointerMove={hit.onPointerMove}
        tabIndex={0}
        width={frame.width}
        x={0}
        y={0}
      />
    </svg>
  );
}
