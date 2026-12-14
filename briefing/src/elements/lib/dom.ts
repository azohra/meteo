export const SVG_NS = "http://www.w3.org/2000/svg";

export type DomAttrValue = string | number | boolean | null | undefined;
export type DomChild = Node | string | number | null | undefined | false;

function applyAttrs(element: Element, attrs: Record<string, DomAttrValue> | null): void {
  if (!attrs) return;
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue;
    if (value === true) element.setAttribute(key, "");
    else element.setAttribute(key, String(value));
  }
}

function appendChildren(element: Element, children: DomChild[]): void {
  for (const child of children) {
    if (child == null || child === false) continue;
    if (typeof child === "string" || typeof child === "number") {
      element.appendChild(document.createTextNode(String(child)));
    } else {
      element.appendChild(child);
    }
  }
}

/** Creates an HTML element in the HTML namespace with attributes and children. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Record<string, DomAttrValue> | null,
  ...children: DomChild[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  applyAttrs(element, attrs ?? null);
  appendChildren(element, children);
  return element;
}

/** Creates an SVG element strictly in the W3C SVG namespace (`createElementNS`). */
export function hs(
  tag: string,
  attrs?: Record<string, DomAttrValue> | null,
  ...children: DomChild[]
): SVGElement {
  const element = document.createElementNS(SVG_NS, tag);
  applyAttrs(element, attrs ?? null);
  appendChildren(element, children);
  return element;
}

export function formatElementLocalTime(validAt: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone,
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date(validAt));
  } catch {
    return `${validAt.slice(0, 10)} ${validAt.slice(11, 16)}Z`;
  }
}

export function formatElementDayLabel(dateKey: string): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return dateKey;
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: "UTC",
      weekday: "short",
      month: "short",
      day: "numeric",
    }).format(dt);
  } catch {
    return dateKey;
  }
}

export function compass16(deg: number): string {
  const dirs = [
    "N",
    "NNE",
    "NE",
    "ENE",
    "E",
    "ESE",
    "SE",
    "SSE",
    "S",
    "SSW",
    "SW",
    "WSW",
    "W",
    "WNW",
    "NW",
    "NNW",
  ];
  return dirs[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];
}
