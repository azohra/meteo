import type {
  AltitudeUnit,
  DisplayUnits,
  PressureUnit,
  SpeedUnit,
  TemperatureUnit,
} from "../../units.js";
import {
  requestBriefingContext,
  type AmbientBriefingContext,
  type ContextProvision,
} from "./context.js";

const SPEED_UNITS = new Set<SpeedUnit>(["kmh", "kt", "mph", "mps"]);
const ALTITUDE_UNITS = new Set<AltitudeUnit>(["m", "ft"]);
const TEMP_UNITS = new Set<TemperatureUnit>(["C", "F"]);
const PRESSURE_UNITS = new Set<PressureUnit>(["hPa", "kPa"]);

export function parseUnitsFromAttributes(element: Element): DisplayUnits | undefined {
  const raw = element.getAttribute("units");
  let parsed: DisplayUnits | undefined;
  if (raw) {
    try {
      const obj = JSON.parse(raw) as DisplayUnits;
      if (obj && typeof obj === "object") parsed = { ...obj };
    } catch {
      // Ignore malformed JSON attribute.
    }
  }
  const speed = element.getAttribute("speed-unit") as SpeedUnit | null;
  const altitude = element.getAttribute("altitude-unit") as AltitudeUnit | null;
  const temperature = element.getAttribute("temperature-unit") as TemperatureUnit | null;
  const pressure = element.getAttribute("pressure-unit") as PressureUnit | null;
  if (speed && SPEED_UNITS.has(speed)) parsed = { ...parsed, speed };
  if (altitude && ALTITUDE_UNITS.has(altitude)) parsed = { ...parsed, altitude };
  if (temperature && TEMP_UNITS.has(temperature)) parsed = { ...parsed, temperature };
  if (pressure && PRESSURE_UNITS.has(pressure)) parsed = { ...parsed, pressure };
  return parsed;
}

export function resolveBooleanAttr(
  element: Element,
  name: string,
  defaultValue: boolean,
  negatedName?: string,
): boolean {
  if (negatedName && element.hasAttribute(negatedName)) {
    const neg = element.getAttribute(negatedName);
    if (neg !== "false") return false;
  }
  if (!element.hasAttribute(name)) return defaultValue;
  return element.getAttribute(name) !== "false";
}

export function parseNumericAttr(element: Element, name: string): number | undefined {
  const raw = element.getAttribute(name);
  if (raw === null || raw.trim() === "") return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

export abstract class MeteoBriefingElement extends HTMLElement {
  #cleanups: Array<() => void> = [];
  #ambient: ContextProvision<AmbientBriefingContext> | null = null;
  #wired = false;

  connectedCallback(): void {
    if (!this.isConnected) return;
    this.style.display = "contents";
    this.#ambient = requestBriefingContext(this);
    if (this.#ambient != null) {
      this.addCleanup(this.#ambient.subscribe(() => this.requestRender()));
    }
    this.#wired = true;
    this.connected();
    this.requestRender();
  }

  disconnectedCallback(): void {
    for (const cleanup of this.#cleanups.splice(0)) cleanup();
    this.#ambient = null;
    this.#wired = false;
    this.disconnected();
  }

  attributeChangedCallback(
    _name: string,
    _oldValue: string | null,
    _newValue: string | null,
  ): void {
    this.requestRender();
  }

  requestRender(): void {
    if (!this.isConnected || !this.#wired) return;
    this.render();
  }

  protected ambient(): AmbientBriefingContext | null {
    return this.#ambient?.getValue() ?? null;
  }

  protected addCleanup(cleanup: () => void): void {
    this.#cleanups.push(cleanup);
  }

  protected upgradeProperty(name: string): void {
    if (Object.prototype.hasOwnProperty.call(this, name)) {
      const value = (this as Record<string, unknown>)[name];
      delete (this as Record<string, unknown>)[name];
      (this as Record<string, unknown>)[name] = value;
    }
  }

  protected connected(): void {}
  protected disconnected(): void {}
  protected abstract render(): void;
}
