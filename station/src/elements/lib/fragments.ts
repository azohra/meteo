import {
  freshnessBadgeNode,
  stationNameNode as stationNameSceneNode,
  windArrowNode,
  type ReadoutPart,
} from "../../scene/index.js";
import type { FreshnessStatus } from "../../derive.js";
import type { Station } from "../../contract.js";
import type { StationStrings } from "../../strings.js";
import { h, type ElementChild } from "./h.js";
import { renderScene } from "./render.js";

export function windArrowSvg(deg: number, size = 12): Element {
  return renderScene(windArrowNode(deg, size));
}

export function readoutSpan(parts: ReadoutPart[]): HTMLElement {
  const children: ElementChild[] = parts.map((part) =>
    part.kind === "arrow" ? windArrowSvg(part.deg) : part.text,
  );
  return h("span", null, ...children);
}

export function stationNameNode(station: Station): ElementChild {
  const node = stationNameSceneNode(station);
  return typeof node === "object" && node !== null ? renderScene(node) : (node as ElementChild);
}

export function freshnessBadgeSpan(status: FreshnessStatus, words: StationStrings): Element {
  return renderScene(freshnessBadgeNode(status, words));
}
