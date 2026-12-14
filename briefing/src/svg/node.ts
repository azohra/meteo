import { escapeXml } from "../xml.js";

/**
 * Renderer-independent SVG element tree shared by all five chart families
 * (Meteogram, MeteogramKey, Sounding, Hodograph, CompareBoard).
 *
 * One builder emits this tree; three thin targets consume it:
 * - `renderSvgString` for deterministic standalone SVG strings
 * - `svg-views.tsx` for React elements
 * - `svg-dom.ts` for strict-namespace custom-element DOM
 *
 * Attribute names follow DOM/SVG spelling (`class`, `stroke-width`, `tabindex`);
 * event handlers follow React camelCase (`onClick`, `onKeyDown`) and are ignored
 * during string serialization while wired cleanly by React and DOM walkers.
 */
export type SvgAttrValue = string | number | boolean | null | undefined | ((event: never) => void);

export interface SvgNode {
  tag: string;
  attrs?: Record<string, SvgAttrValue>;
  key?: string;
  children?: SvgChild[];
  /** Emit text children verbatim during string serialization (used for `<style>`). */
  rawText?: boolean;
  /** Separate child elements with newlines during string serialization for readable diffs. */
  multiline?: boolean;
}

export type SvgChild = SvgNode | string | number | null | false | undefined;

/** Creates an SVG element node; nested child arrays are flattened. */
export function svgEl(
  tag: string,
  attrs?: Record<string, SvgAttrValue>,
  ...children: (SvgChild | SvgChild[])[]
): SvgNode {
  const node: SvgNode = { tag };
  if (attrs !== undefined) node.attrs = attrs;
  if (children.length > 0) {
    const flat = children.flat().filter((child): child is SvgNode | string | number => {
      return child !== null && child !== undefined && child !== false;
    });
    if (flat.length > 0) node.children = flat;
  }
  return node;
}

/** Creates an SVG element node carrying explicit list identity for React reconciliation. */
export function svgKeyed(
  key: string,
  tag: string,
  attrs?: Record<string, SvgAttrValue>,
  ...children: (SvgChild | SvgChild[])[]
): SvgNode {
  return { ...svgEl(tag, attrs, ...children), key };
}

/** Creates an SVG `<text>` element node. */
export function svgText(
  attrs: Record<string, SvgAttrValue>,
  content: string,
  key?: string,
): SvgNode {
  const node: SvgNode = { tag: "text", attrs, children: [content] };
  if (key !== undefined) node.key = key;
  return node;
}

/** Creates an SVG `<style>` node whose CSS text serializes without XML quote escaping. */
export function svgStyle(css: string): SvgNode {
  return { tag: "style", key: "style", children: [`\n${css}\n`], rawText: true };
}

/** Marks a node for newline-separated child serialization. */
export function svgMultiline(node: SvgNode): SvgNode {
  return { ...node, multiline: true };
}

/** Deterministically serializes an `SvgNode` tree to an SVG/XML document string. */
export function renderSvgString(node: SvgNode): string {
  const attrParts: string[] = [];
  if (node.attrs) {
    for (const [name, value] of Object.entries(node.attrs)) {
      if (value === null || value === undefined || value === false || typeof value === "function") {
        continue;
      }
      if (value === true) {
        attrParts.push(` ${name}=""`);
      } else {
        attrParts.push(` ${name}="${escapeXml(String(value))}"`);
      }
    }
  }
  const attrsStr = attrParts.join("");
  const children = node.children;
  if (!children || children.length === 0) {
    return `<${node.tag}${attrsStr}/>`;
  }
  const rendered: string[] = [];
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (typeof child === "string" || typeof child === "number") {
      rendered.push(node.rawText ? String(child) : escapeXml(String(child)));
    } else {
      rendered.push(renderSvgString(child));
    }
  }
  if (rendered.length === 0) {
    return `<${node.tag}${attrsStr}/>`;
  }
  const inner = node.multiline ? `\n${rendered.join("\n")}\n` : rendered.join("");
  return `<${node.tag}${attrsStr}>${inner}</${node.tag}>`;
}
