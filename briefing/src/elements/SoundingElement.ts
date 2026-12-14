import type { SiteForecast } from "../contract.js";
import { p50 } from "../derive/ensemble.js";
import {
  altitudeForY,
  buildSoundingScene,
  clientPointToScene,
  readingAtAltitude,
  resolveSoundingSelection,
  type SoundingOverlays,
  type SoundingScene,
} from "../sounding/scene/index.js";
import {
  formatAltitude,
  formatSpeed,
  formatTemperature,
  resolveDisplayUnits,
  type DisplayUnits,
  type ResolvedDisplayUnits,
} from "../units.js";
import { MeteoBriefingElement, parseUnitsFromAttributes } from "./lib/base.js";
import { compass16, formatElementLocalTime, h } from "./lib/dom.js";
import { buildSoundingSvgDom, updateSoundingSelectionDom } from "./lib/svg-dom.js";
import { BriefingWidthObserver } from "./lib/width-observer.js";

let soundingIdCounter = 0;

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

/** Interactive `<meteo-sounding>` custom element synced to `<meteo-briefing>` or `valid-at`. */
export class SoundingElement extends MeteoBriefingElement {
  static readonly observedAttributes = [
    "valid-at",
    "time-zone",
    "width-px",
    "height-px",
    "units",
    "speed-unit",
    "altitude-unit",
    "temperature-unit",
    "pressure-unit",
  ];

  #profile: SiteForecast | null | undefined = undefined;
  #launch: { elevationM: number } | null | undefined = undefined;
  #overlays: Partial<SoundingOverlays> | undefined;
  #units: DisplayUnits | undefined;

  #scene: SoundingScene | null = null;
  #lastUnits: ResolvedDisplayUnits = resolveDisplayUnits(undefined, { pressure: "hPa" });
  #hoverAltM: number | null = null;
  #pinAltM: number | null = null;
  #renderSig: string | null = null;

  #card: HTMLElement | null = null;
  #subtitle: HTMLElement | null = null;
  #readout: HTMLElement | null = null;
  #stage: HTMLElement | null = null;
  #svg: SVGSVGElement | null = null;
  #selectionLayer: SVGGElement | null = null;
  readonly #idPrefix = `meteo-sounding-el-${++soundingIdCounter}`;
  readonly #widthObserver = new BriefingWidthObserver(420, () => this.requestRender());

  constructor() {
    super();
    for (const prop of ["profile", "launch", "overlays", "units"]) {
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

  get overlays(): Partial<SoundingOverlays> | undefined {
    return this.#overlays;
  }
  set overlays(value: Partial<SoundingOverlays> | undefined) {
    this.#overlays = value;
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
        h("div", { class: "meteo-briefing-empty", role: "note" }, "No sounding hour available."),
      );
      return;
    }

    if (this.#card == null || this.#card.parentElement !== this) {
      this.#subtitle = h("span", { class: "meteo-briefing-subtitle" });
      this.#readout = h("output", {
        class: "meteo-briefing-readout",
        "aria-label": "Sounding cursor readout",
        "aria-live": "polite",
      });
      this.#stage = h("div", { class: "meteo-briefing-stage" });
      this.#card = h(
        "div",
        { class: "meteo-briefing-sounding meteo-briefing-card" },
        h(
          "div",
          { class: "meteo-briefing-header" },
          h("span", { class: "meteo-briefing-microlabel" }, "Sounding"),
          this.#subtitle,
        ),
        this.#readout,
        this.#stage,
      );
      this.replaceChildren(this.#card);
    }

    const fixedW = this.getAttribute("width-px")
      ? Number(this.getAttribute("width-px"))
      : undefined;
    const widthPx =
      fixedW !== undefined && Number.isFinite(fixedW) && fixedW > 0
        ? fixedW
        : this.#widthObserver.observe(this.#stage!);
    const fixedH = this.getAttribute("height-px")
      ? Number(this.getAttribute("height-px"))
      : undefined;
    const heightPx =
      fixedH !== undefined && Number.isFinite(fixedH) && fixedH > 0
        ? fixedH
        : Math.round(Math.min(560, Math.max(380, widthPx * 1.15)));

    const timeZone =
      this.getAttribute("time-zone") ?? ambient?.timeZone ?? profile.site.timeZone ?? "UTC";
    const launch = this.#launch !== undefined ? this.#launch : (ambient?.launch ?? null);
    const attrUnits = parseUnitsFromAttributes(this);
    const units = resolveDisplayUnits(
      { ...ambient?.units, ...attrUnits, ...this.#units },
      { speed: "kmh", altitude: "m", temperature: "C", pressure: "hPa" },
    );
    this.#lastUnits = units;

    const overlays: Partial<SoundingOverlays> = {
      dryAdiabats: true,
      moistAdiabats: true,
      buoyancy: true,
      triggerTemperature: true,
      ...this.#overlays,
    };

    const sig = JSON.stringify([
      profile.model,
      profile.run.referenceTime,
      profile.site.id,
      validAt,
      widthPx,
      heightPx,
      launch?.elevationM ?? null,
      overlays,
      units,
      timeZone,
    ]);
    if (sig !== this.#renderSig || this.#svg === null) {
      const scene = buildSoundingScene(profile, {
        validAt,
        launch,
        widthPx,
        heightPx,
        overlays,
        units,
        timeZone,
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
      this.#subtitle!.textContent =
        formatElementLocalTime(scene.validAt, timeZone) +
        (scene.triggerTemperature ? ` · ${scene.triggerTemperature.label}` : "");

      const built = buildSoundingSvgDom(scene, this.#idPrefix);
      this.#svg = built.svg;
      this.#selectionLayer = built.selectionLayer;
      this.#svg.addEventListener("pointermove", (event) => this.#onPointerMove(event));
      this.#svg.addEventListener("pointerleave", () => {
        this.#hoverAltM = null;
        this.#updateSelection();
      });
      this.#svg.addEventListener("click", (event) => this.#onClick(event));
      this.#stage!.replaceChildren(this.#svg);
    }

    this.#updateSelection();
  }

  #onPointerMove(event: PointerEvent): void {
    if (!this.#scene || !this.#svg) return;
    const pt = clientPointToScene(
      this.#scene,
      this.#svg.getBoundingClientRect(),
      event.clientX,
      event.clientY,
    );
    if (
      !pt ||
      pt.y < this.#scene.scales.plotTop ||
      pt.y > this.#scene.scales.plotTop + this.#scene.scales.plotHeight
    ) {
      this.#hoverAltM = null;
    } else {
      this.#hoverAltM = altitudeForY(this.#scene, pt.y);
    }
    this.#updateSelection();
  }

  #onClick(event: MouseEvent): void {
    if (!this.#scene || !this.#svg) return;
    const pt = clientPointToScene(
      this.#scene,
      this.#svg.getBoundingClientRect(),
      event.clientX,
      event.clientY,
    );
    if (
      !pt ||
      pt.y < this.#scene.scales.plotTop ||
      pt.y > this.#scene.scales.plotTop + this.#scene.scales.plotHeight
    ) {
      this.#pinAltM = null;
    } else {
      const alt = altitudeForY(this.#scene, pt.y);
      this.#pinAltM = this.#pinAltM !== null && Math.abs(this.#pinAltM - alt) < 35 ? null : alt;
    }
    this.#updateSelection();
  }

  #updateSelection(): void {
    if (!this.#scene || !this.#selectionLayer || !this.#readout) return;
    const activeAlt = this.#hoverAltM ?? this.#pinAltM;
    const selection =
      activeAlt !== null ? resolveSoundingSelection(this.#scene, { altitudeM: activeAlt }) : null;
    updateSoundingSelectionDom(this.#selectionLayer, selection, this.#scene.scales.barbX);
    this.#readout.setAttribute("aria-live", this.#hoverAltM !== null ? "off" : "polite");

    const reading = selection ? readingAtAltitude(this.#scene, selection.y) : null;
    if (!reading) {
      this.#readout.replaceChildren(
        h(
          "span",
          null,
          this.#scene.triggerTemperature
            ? `Trigger ${this.#scene.triggerTemperature.label} — hover column to inspect.`
            : "Hover column to inspect temperature, buoyancy, and winds.",
        ),
      );
      return;
    }

    const nodes: Node[] = [
      h(
        "span",
        { class: "meteo-briefing-readout-item" },
        h("span", { class: "meteo-briefing-readout-label" }, "Alt"),
        h(
          "span",
          { class: "meteo-briefing-readout-value" },
          formatAltitude(reading.altitudeM, this.#lastUnits.altitude),
        ),
      ),
    ];
    if (reading.temperatureC !== null) {
      nodes.push(
        h(
          "span",
          { class: "meteo-briefing-readout-item" },
          h("span", { class: "meteo-briefing-readout-label" }, "T"),
          h(
            "span",
            { class: "meteo-briefing-readout-value" },
            formatTemperature(reading.temperatureC, this.#lastUnits.temperature),
          ),
        ),
      );
    }
    if (reading.buoyancyC !== null) {
      nodes.push(
        h(
          "span",
          { class: "meteo-briefing-readout-item" },
          h("span", { class: "meteo-briefing-readout-label" }, "ΔTv"),
          h(
            "span",
            { class: "meteo-briefing-readout-value" },
            `${reading.buoyancyC >= 0 ? "+" : ""}${reading.buoyancyC.toFixed(1)}°`,
          ),
        ),
      );
    }
    if (reading.windSpeedMps !== null && reading.windDirectionDeg !== null) {
      nodes.push(
        h(
          "span",
          { class: "meteo-briefing-readout-item" },
          h("span", { class: "meteo-briefing-readout-label" }, "Wind"),
          h(
            "span",
            { class: "meteo-briefing-readout-value" },
            `${compass16(reading.windDirectionDeg)} ${formatSpeed(reading.windSpeedMps, this.#lastUnits.speed)}`,
          ),
        ),
      );
    }
    this.#readout.replaceChildren(...nodes);
  }
}
