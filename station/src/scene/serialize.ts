import type { SceneAttrValue, SceneChild, SceneNode } from "./node.js";

export type SerializeSceneOptions = {
  /** Extra or overriding attributes applied to the root element. */
  attrs?: Record<string, SceneAttrValue>;
  /** Adds `xmlns="http://www.w3.org/2000/svg"` on a root `<svg>` when absent. */
  includeXmlns?: boolean;
};

function escapeXmlText(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function escapeXmlAttr(value: string): string {
  return escapeXmlText(value).replaceAll('"', "&quot;");
}

function formatCssProperty(name: string): string {
  if (name.startsWith("--")) return name;
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

function serializeStyle(style: Record<string, string>): string {
  return Object.entries(style)
    .map(([property, value]) => `${formatCssProperty(property)}:${value}`)
    .join(";");
}

function serializeAttrs(
  attrs: Record<string, SceneAttrValue> | undefined,
  style: Record<string, string> | undefined,
): string {
  const parts: string[] = [];
  if (attrs != null) {
    for (const [name, value] of Object.entries(attrs)) {
      if (value == null || value === false || typeof value === "function") continue;
      if (value === true) {
        parts.push(`${name}=""`);
      } else {
        parts.push(`${name}="${escapeXmlAttr(String(value))}"`);
      }
    }
  }
  if (style != null) {
    const serialized = serializeStyle(style);
    if (serialized !== "") parts.push(`style="${escapeXmlAttr(serialized)}"`);
  }
  return parts.length > 0 ? ` ${parts.join(" ")}` : "";
}

function serializeChild(child: SceneChild): string {
  if (child == null || child === false) return "";
  if (typeof child === "string") return escapeXmlText(child);
  if (typeof child === "number") return String(child);
  return renderSceneToMarkup(child);
}

/**
 * Pure, DOM-free static XML/SVG/HTML serializer for station's SceneNode tree.
 * Drops event handlers, escapes text and attributes, and emits well-formed
 * self-closing tags for childless nodes.
 */
export function renderSceneToMarkup(node: SceneNode, options: SerializeSceneOptions = {}): string {
  const mergedAttrs: Record<string, SceneAttrValue> | undefined =
    options.attrs != null || options.includeXmlns
      ? {
          ...(options.includeXmlns && node.tag === "svg"
            ? { xmlns: "http://www.w3.org/2000/svg" }
            : {}),
          ...node.attrs,
          ...options.attrs,
        }
      : node.attrs;

  const attrsText = serializeAttrs(mergedAttrs, node.style);
  const children = node.children;
  if (children == null || children.length === 0) {
    return `<${node.tag}${attrsText}/>`;
  }
  const inner = renderSceneChildrenToMarkup(children);
  if (inner === "") return `<${node.tag}${attrsText}/>`;
  return `<${node.tag}${attrsText}>${inner}</${node.tag}>`;
}

/** Serializes a run of SceneChild values with no surrounding wrapper element. */
export function renderSceneChildrenToMarkup(children: ReadonlyArray<SceneChild>): string {
  return children.map(serializeChild).join("");
}

/** Serializes a SceneNode rooted at `<svg>` (or SVG subtree) to a standalone SVG string. */
export function renderSceneToSvgString(
  node: SceneNode,
  options: SerializeSceneOptions = {},
): string {
  return renderSceneToMarkup(node, options);
}
