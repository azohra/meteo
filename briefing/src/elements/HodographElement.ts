import type { SiteForecast } from "../contract.js";
import { p50 } from "../derive/ensemble.js";
import {
  buildHodographScene,
  hodographClientPointToScene,
  hodographHitTest,
  resolveHodographSelection,
  type HodographScene,
} from "../hodograph/scene/index.js";
import {
  formatAltitude,
  formatSpeed,
  resolveDisplayUnits,
  type DisplayUnits,
  type ResolvedDisplayUnits,
} from "../units.js";
import { MeteoBriefingElement, parseUnitsFromAttributes } from "./lib/base.js";
import { compass16, formatElementLocalTime, h } from "./lib/dom.js";
import { buildHodographSvgDom, updateHodographSelectionDom } from "./lib/svg-dom.js";
import { BriefingWidthObserver } from "./lib/width-observer.js";

let hodoIdCounter = 0;

function defaultValidAt(profile: SiteForecast): string | null {
  if (profile.hours.length === 0) return null;
  let best = 0;
  let bestW = p50(profile.hours[0].derived.thermalVelocityMps) ?? 0;
  for (let i = 1; i < profile.hours.length; i += 1) {
    const w = p50(profile.hours[i].derived.thermalVelocityMps) ?? 0;
    if (w > bestW) {
      bestW = w;
      best = i;
    }
  }
  return profile.hours[best].validAt;
}

/** Interactive `<meteo-hodograph>` custom element synced to `<meteo-briefing>` or `valid-at`. */
export class HodographElement extends MeteoBriefingElement {
  static readonly observedAttributes = [
    "valid-at",
    "time-zone",
    "size-px",
    "units",
    "speed-unit",
    "altitude-unit",
  ];

  #profile: SiteForecast | null | undefined = undefined;
  #launch: { elevationM: number } | null | undefined = undefined;
  #units: DisplayUnits | undefined;

  #scene: HodographScene | null = null;
  #lastUnits: ResolvedDisplayUnits = resolveDisplayUnits();
  #hoverIdx: number | null = null;
  #pinIdx: number | null = null;
  #renderSig: string | null = null;

  #card: HTMLElement | null = null;
  #subtitle: HTMLElement | null = null;
  #readout: HTMLElement | null = null;
  #stage: HTMLElement | null = null;
  #svg: SVGSVGElement | null = null;
  #selectionLayer: SVGGElement | null = null;
  readonly #idPrefix = `meteo-hodo-el-${++hodoIdCounter}`;
  readonly #widthObserver = new BriefingWidthObserver(320, () => this.requestRender());

  constructor() {
    super();
    for (const prop of ["profile", "launch", "units"]) {
      this.upgradeProperty(prop);
    }
  }

  get profile(): SiteForecast | null | undefined {
    return this.#profile;
  }
  set profile(value: SiteForecast | null | undefined) {
    this.#profile = value;
    this.requestRender();
  }

  get launch(): { elevationM: number } | null | undefined {
    return this.#launch;
  }
  set launch(value: { elevationM: number } | null | undefined) {
    this.#launch = value;
    this.requestRender();
  }

  get units(): DisplayUnits | undefined {
    return this.#units;
  }
  set units(value: DisplayUnits | undefined) {
    this.#units = value;
    this.requestRender();
  }

  protected override disconnected(): void {
    this.#widthObserver.disconnect();
    this.#card = null;
    this.#subtitle = null;
    this.#readout = null;
    this.#stage = null;
    this.#svg = null;
    this.#selectionLayer = null;
    this.#renderSig = null;
  }

  protected override render(): void {
    const ambient = this.ambient();
    const profile = this.#profile !== undefined ? this.#profile : (ambient?.profile ?? null);
    const validAt =
      this.getAttribute("valid-at") ??
      ambient?.selectedValidAt ??
      (profile ? defaultValidAt(profile) : null);

    if (!profile || !validAt) {
      this.#widthObserver.disconnect();
      this.#card = null;
      this.#svg = null;
      this.#scene = null;
      this.#renderSig = null;
      this.replaceChildren(
        h("div", { class: "meteo-briefing-empty", role: "note" }, "No hodograph hour available."),
      );
      return;
    }

    if (this.#card == null || this.#card.parentElement !== this) {
      this.#subtitle = h("span", { class: "meteo-briefing-subtitle" });
      this.#readout = h("output", {
        class: "meteo-briefing-readout",
        "aria-label": "Hodograph level readout",
        "aria-live": "polite",
      });
      this.#stage = h("div", { class: "meteo-briefing-stage" });
      this.#card = h(
        "div",
        { class: "meteo-briefing-hodograph meteo-briefing-card" },
        h(
          "div",
          { class: "meteo-briefing-header" },
          h("span", { class: "meteo-briefing-microlabel" }, "Hodograph"),
          this.#subtitle,
        ),
        this.#readout,
        this.#stage,
      );
      this.replaceChildren(this.#card);
    }

    const fixedAttr = this.getAttribute("size-px");
    const fixedSize = fixedAttr ? Number(fixedAttr) : undefined;
    const measured = this.#widthObserver.observe(this.#stage!);
    const sizePx =
      fixedSize !== undefined && Number.isFinite(fixedSize) && fixedSize > 0
        ? fixedSize
        : Math.min(420, Math.max(240, measured));

    const timeZone =
      this.getAttribute("time-zone") ?? ambient?.timeZone ?? profile.site.timeZone ?? "UTC";
    const launch = this.#launch !== undefined ? this.#launch : (ambient?.launch ?? null);
    const attrUnits = parseUnitsFromAttributes(this);
    const units = resolveDisplayUnits({ ...ambient?.units, ...attrUnits, ...this.#units });
    this.#lastUnits = units;

    const sig = JSON.stringify([
      profile.model,
      profile.run.referenceTime,
      profile.site.id,
      validAt,
      sizePx,
      launch?.elevationM ?? null,
      units,
    ]);
    if (sig !== this.#renderSig || this.#svg === null) {
      const scene = buildHodographScene(profile, {
        validAt,
        launch,
        sizePx,
        units,
      });
      if (!scene) {
        this.#scene = null;
        this.#svg = null;
        this.#stage!.replaceChildren(
          h("div", { class: "meteo-briefing-empty", role: "note" }, "Hour not in profile."),
        );
        return;
      }
      this.#scene = scene;
      this.#renderSig = sig;
      this.#subtitle!.textContent = formatElementLocalTime(scene.validAt, timeZone);

      const built = buildHodographSvgDom(scene, this.#idPrefix);
      this.#svg = built.svg;
      this.#selectionLayer = built.selectionLayer;
      this.#svg.addEventListener("pointermove", (event) => this.#onPointerMove(event));
      this.#svg.addEventListener("pointerleave", () => {
        this.#hoverIdx = null;
        this.#updateSelection();
      });
      this.#svg.addEventListener("click", (event) => this.#onClick(event));
      this.#stage!.replaceChildren(this.#svg);
    }

    this.#updateSelection();
  }

  #onPointerMove(event: PointerEvent): void {
    if (!this.#scene || !this.#svg) return;
    const pt = hodographClientPointToScene(
      this.#scene,
      this.#svg.getBoundingClientRect(),
      event.clientX,
      event.clientY,
    );
    if (!pt) return;
    const hit = hodographHitTest(this.#scene, pt.x, pt.y);
    this.#hoverIdx = hit ? hit.pointIndex : null;
    this.#updateSelection();
  }

  #onClick(event: MouseEvent): void {
    if (!this.#scene || !this.#svg) return;
    const pt = hodographClientPointToScene(
      this.#scene,
      this.#svg.getBoundingClientRect(),
      event.clientX,
      event.clientY,
    );
    if (!pt) return;
    const hit = hodographHitTest(this.#scene, pt.x, pt.y);
    if (!hit) this.#pinIdx = null;
    else this.#pinIdx = this.#pinIdx === hit.pointIndex ? null : hit.pointIndex;
    this.#updateSelection();
  }

  #updateSelection(): void {
    if (!this.#scene || !this.#selectionLayer || !this.#readout) return;
    const idx = this.#hoverIdx ?? this.#pinIdx;
    const selection =
      idx !== null ? resolveHodographSelection(this.#scene, { pointIndex: idx }) : null;
    updateHodographSelectionDom(this.#selectionLayer, selection);
    this.#readout.setAttribute("aria-live", this.#hoverIdx !== null ? "off" : "polite");

    if (!selection) {
      this.#readout.replaceChildren(
        h(
          "span",
          null,
          this.#scene.climbBand?.shearVector
            ? `${this.#scene.climbBand.label} · ${this.#scene.climbBand.shearVector.label}`
            : "Hover wind points to inspect level speed and shear.",
        ),
      );
      return;
    }

    const pt = selection.point;
    this.#readout.replaceChildren(
      h(
        "span",
        { class: "meteo-briefing-readout-item" },
        h("span", { class: "meteo-briefing-readout-label" }, "Level"),
        h(
          "span",
          { class: "meteo-briefing-readout-value" },
          pt.surface
            ? `Surface (${formatAltitude(pt.altitudeM, this.#lastUnits.altitude)})`
            : formatAltitude(pt.altitudeM, this.#lastUnits.altitude),
        ),
      ),
      h(
        "span",
        { class: "meteo-briefing-readout-item" },
        h("span", { class: "meteo-briefing-readout-label" }, "Wind"),
        h(
          "span",
          { class: "meteo-briefing-readout-value" },
          `${compass16(pt.directionDeg)} ${Math.round(pt.directionDeg)}° · ${formatSpeed(pt.speedMps, this.#lastUnits.speed)}`,
        ),
      ),
    );
  }
}
