import type { SiteForecast } from "../contract.js";
import { defaultValidAtFor } from "../client/selection.js";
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
  BRIEFING_STRINGS,
  briefingEmptyMessage,
  briefingEmptyRole,
  soundingStageAriaLabel,
} from "../strings.js";
import {
  compassDirection,
  convertTemperatureDelta,
  formatAltitude,
  formatSpeed,
  formatTemperature,
  resolveDisplayUnits,
  temperatureUnitLabel,
  type DisplayUnits,
  type ResolvedDisplayUnits,
} from "../units.js";
import { responsiveSoundingHeight } from "../responsive.js";
import {
  MeteoBriefingElement,
  parseNumericAttr,
  parseUnitsFromAttributes,
  resolveBooleanAttr,
} from "./lib/base.js";
import { formatElementLocalTime, h } from "./lib/dom.js";
import { buildSoundingSvgDom, updateSoundingSelectionDom } from "./lib/svg-dom.js";
import { BriefingWidthObserver } from "./lib/width-observer.js";

let soundingIdCounter = 0;

/** Interactive `<meteo-sounding>` custom element synced to `<meteo-briefing>` or `valid-at`. */
export class SoundingElement extends MeteoBriefingElement {
  static readonly observedAttributes = [
    "valid-at",
    "day",
    "time-zone",
    "width-px",
    "height-px",
    "floor-m",
    "top-m",
    "show-readout",
    "hide-readout",
    "include-stylesheet",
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
  #lastProfile: SiteForecast | null = null;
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
    this.#lastProfile = null;
  }

  protected override render(): void {
    const ambient = this.ambient();
    const profile = this.#profile !== undefined ? this.#profile : (ambient?.profile ?? null);
    const timeZone =
      this.getAttribute("time-zone") ?? ambient?.timeZone ?? profile?.site.timeZone ?? "UTC";
    const dateKey = this.getAttribute("day") ?? ambient?.selectedDay ?? null;
    const validAt =
      this.getAttribute("valid-at") ??
      ambient?.selectedValidAt ??
      (profile ? defaultValidAtFor(profile, dateKey, timeZone) : null);

    if (!profile || !validAt) {
      this.#widthObserver.disconnect();
      this.#card = null;
      this.#subtitle = null;
      this.#readout = null;
      this.#stage = null;
      this.#svg = null;
      this.#selectionLayer = null;
      this.#scene = null;
      this.#renderSig = null;
      this.#lastProfile = null;
      this.replaceChildren(
        h(
          "div",
          { class: "meteo-briefing-empty", role: briefingEmptyRole(ambient) },
          briefingEmptyMessage(ambient, BRIEFING_STRINGS.emptySounding),
        ),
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
      this.#stage = h("div", {
        class: "meteo-briefing-stage",
        tabindex: 0,
        role: "application",
        "aria-label": soundingStageAriaLabel(profile.site.name),
      });
      this.#stage.addEventListener("keydown", (event) => this.#onKeyDown(event));
      this.#card = h(
        "div",
        { class: "meteo-briefing-sounding meteo-briefing-card" },
        h(
          "div",
          { class: "meteo-briefing-header" },
          h("span", { class: "meteo-briefing-microlabel" }, BRIEFING_STRINGS.soundingTitle),
          this.#subtitle,
        ),
        this.#readout,
        this.#stage,
      );
      this.replaceChildren(this.#card);
    }

    this.#stage!.setAttribute("aria-label", soundingStageAriaLabel(profile.site.name));

    const fixedW = parseNumericAttr(this, "width-px");
    let widthPx: number;
    if (fixedW !== undefined && fixedW > 0) {
      this.#widthObserver.disconnect();
      widthPx = fixedW;
    } else {
      widthPx = this.#widthObserver.observe(this.#stage!);
    }

    const fixedH = parseNumericAttr(this, "height-px");
    const heightPx =
      fixedH !== undefined && fixedH > 0 ? fixedH : responsiveSoundingHeight(widthPx);

    const floorM = parseNumericAttr(this, "floor-m");
    const topM = parseNumericAttr(this, "top-m");
    const showReadout = resolveBooleanAttr(this, "show-readout", true, "hide-readout");
    const includeStylesheet = resolveBooleanAttr(this, "include-stylesheet", true);

    if (this.#readout) {
      this.#readout.style.display = showReadout ? "" : "none";
    }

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
      floorM ?? null,
      topM ?? null,
      launch?.elevationM ?? null,
      overlays,
      units,
      timeZone,
      includeStylesheet,
    ]);
    if (sig !== this.#renderSig || this.#lastProfile !== profile || this.#svg === null) {
      this.#lastProfile = profile;
      this.#renderSig = sig;
      const scene = buildSoundingScene(profile, {
        validAt,
        launch,
        widthPx,
        heightPx,
        floorM,
        topM,
        overlays,
        units,
        timeZone,
      });
      if (!scene) {
        this.#scene = null;
        this.#svg = null;
        this.#selectionLayer = null;
        this.#subtitle!.textContent = "";
        this.#readout!.replaceChildren();
        this.#stage!.replaceChildren(
          h("div", { class: "meteo-briefing-empty", role: "note" }, "Hour not in profile."),
        );
        return;
      }
      this.#scene = scene;
      this.#subtitle!.textContent =
        formatElementLocalTime(scene.validAt, timeZone) +
        (scene.triggerTemperature ? ` · ${scene.triggerTemperature.label}` : "");

      const built = buildSoundingSvgDom(scene, this.#idPrefix, { includeStylesheet });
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

  #levelAltitudes(): number[] {
    if (!this.#scene) return [];
    const seen = new Set<number>();
    const alts: number[] = [];
    for (const node of this.#scene.sampling.temperatureC) {
      if (!seen.has(node.altitudeM)) {
        seen.add(node.altitudeM);
        alts.push(node.altitudeM);
      }
    }
    alts.sort((a, b) => a - b);
    return alts;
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

  #onKeyDown(event: KeyboardEvent): void {
    if (!this.#scene) return;
    if (event.key === "Escape") {
      if (this.#pinAltM !== null || this.#hoverAltM !== null) {
        event.preventDefault();
        this.#pinAltM = null;
        this.#hoverAltM = null;
        this.#updateSelection();
      }
      return;
    }
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    const alts = this.#levelAltitudes();
    if (alts.length === 0) return;
    event.preventDefault();
    const delta = event.key === "ArrowUp" ? 1 : -1;
    const current = this.#pinAltM ?? this.#hoverAltM;
    this.#hoverAltM = null;
    if (current === null) {
      this.#pinAltM = delta > 0 ? alts[0] : alts[alts.length - 1];
    } else {
      let closest = 0;
      let bestDiff = Math.abs(alts[0] - current);
      for (let i = 1; i < alts.length; i += 1) {
        const diff = Math.abs(alts[i] - current);
        if (diff < bestDiff) {
          closest = i;
          bestDiff = diff;
        }
      }
      const nextIdx = Math.min(alts.length - 1, Math.max(0, closest + delta));
      this.#pinAltM = alts[nextIdx];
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
      const summaryNodes: Node[] = [];
      const sfcT = this.#scene.sampling.temperatureC[0]?.value ?? null;
      const sfcTd = this.#scene.sampling.dewPointC[0]?.value ?? null;
      const usableMark = this.#scene.marks.find((m) => m.key === "usableLiftTop") ?? null;
      const blMark = this.#scene.marks.find((m) => m.key === "boundaryLayerTop") ?? null;
      const ceilingMark = usableMark ?? blMark;
      if (sfcT !== null) {
        summaryNodes.push(
          h(
            "span",
            { class: "meteo-briefing-readout-item" },
            h("span", { class: "meteo-briefing-readout-label" }, "Sfc"),
            h(
              "span",
              { class: "meteo-briefing-readout-value" },
              formatTemperature(sfcT, this.#lastUnits.temperature),
            ),
          ),
        );
      }
      if (sfcTd !== null) {
        summaryNodes.push(
          h(
            "span",
            { class: "meteo-briefing-readout-item" },
            h("span", { class: "meteo-briefing-readout-label" }, "Td"),
            h(
              "span",
              { class: "meteo-briefing-readout-value" },
              formatTemperature(sfcTd, this.#lastUnits.temperature),
            ),
          ),
        );
      }
      if (this.#scene.lcl) {
        summaryNodes.push(
          h(
            "span",
            { class: "meteo-briefing-readout-item" },
            h("span", { class: "meteo-briefing-readout-label" }, "LCL"),
            h(
              "span",
              { class: "meteo-briefing-readout-value" },
              formatAltitude(this.#scene.lcl.altitudeM, this.#lastUnits.altitude),
            ),
          ),
        );
      }
      if (ceilingMark) {
        summaryNodes.push(
          h(
            "span",
            { class: "meteo-briefing-readout-item" },
            h("span", { class: "meteo-briefing-readout-label" }, usableMark ? "Lift" : "BL"),
            h(
              "span",
              { class: "meteo-briefing-readout-value" },
              formatAltitude(ceilingMark.altitudeM, this.#lastUnits.altitude),
            ),
          ),
        );
      }
      if (summaryNodes.length === 0) {
        summaryNodes.push(h("span", null, this.#scene.capNote));
      }
      this.#readout.replaceChildren(...summaryNodes);
      return;
    }

    const nodes: Node[] = [];
    if (this.#pinAltM !== null && this.#hoverAltM === null) {
      nodes.push(h("span", { class: "meteo-briefing-readout-pin" }, BRIEFING_STRINGS.pinned));
    }
    nodes.push(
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
    );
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
    if (reading.dewPointC !== null) {
      nodes.push(
        h(
          "span",
          { class: "meteo-briefing-readout-item" },
          h("span", { class: "meteo-briefing-readout-label" }, "Td"),
          h(
            "span",
            { class: "meteo-briefing-readout-value" },
            formatTemperature(reading.dewPointC, this.#lastUnits.temperature),
          ),
        ),
      );
    }
    if (reading.buoyancyC !== null) {
      const delta = convertTemperatureDelta(reading.buoyancyC, this.#lastUnits.temperature);
      nodes.push(
        h(
          "span",
          { class: "meteo-briefing-readout-item" },
          h("span", { class: "meteo-briefing-readout-label" }, "ΔTv"),
          h(
            "span",
            { class: "meteo-briefing-readout-value" },
            `${delta >= 0 ? "+" : ""}${delta.toFixed(1)}${temperatureUnitLabel(this.#lastUnits.temperature)}`,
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
            `${compassDirection(reading.windDirectionDeg)} ${formatSpeed(reading.windSpeedMps, this.#lastUnits.speed)}`,
          ),
        ),
      );
    }
    this.#readout.replaceChildren(...nodes);
  }
}
