import type { SiteForecast } from "../contract.js";
import { defaultValidAtFor } from "../client/selection.js";
import {
  buildHodographScene,
  hodographClientPointToScene,
  hodographHitTest,
  resolveHodographSelection,
  type HodographScene,
} from "../hodograph/scene/index.js";
import {
  BRIEFING_STRINGS,
  briefingEmptyMessage,
  briefingEmptyRole,
  hodographStageAriaLabel,
} from "../strings.js";
import {
  compassDirection,
  formatAltitude,
  formatPressure,
  formatSpeed,
  resolveDisplayUnits,
  type DisplayUnits,
  type ResolvedDisplayUnits,
} from "../units.js";
import { responsiveHodographDimensions } from "../responsive.js";
import {
  MeteoBriefingElement,
  parseNumericAttr,
  parseUnitsFromAttributes,
  resolveBooleanAttr,
} from "./lib/base.js";
import { formatElementLocalTime, h } from "./lib/dom.js";
import { buildHodographSvgDom, updateHodographSelectionDom } from "./lib/svg-dom.js";
import { BriefingWidthObserver } from "./lib/width-observer.js";

let hodoIdCounter = 0;

/** Interactive `<meteo-hodograph>` custom element synced to `<meteo-briefing>` or `valid-at`. */
export class HodographElement extends MeteoBriefingElement {
  static readonly observedAttributes = [
    "valid-at",
    "day",
    "time-zone",
    "size-px",
    "floor-m",
    "top-m",
    "show-readout",
    "hide-readout",
    "include-stylesheet",
    "units",
    "speed-unit",
    "altitude-unit",
    "pressure-unit",
  ];

  #profile: SiteForecast | null | undefined = undefined;
  #launch: { elevationM: number } | null | undefined = undefined;
  #units: DisplayUnits | undefined;

  #scene: HodographScene | null = null;
  #lastProfile: SiteForecast | null = null;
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
          briefingEmptyMessage(ambient, BRIEFING_STRINGS.emptyHodograph),
        ),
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
      this.#stage = h("div", {
        class: "meteo-briefing-stage",
        tabindex: 0,
        role: "application",
        "aria-label": hodographStageAriaLabel(profile.site.name),
      });
      this.#stage.addEventListener("keydown", (event) => this.#onKeyDown(event));
      this.#card = h(
        "div",
        { class: "meteo-briefing-hodograph meteo-briefing-card" },
        h(
          "div",
          { class: "meteo-briefing-header" },
          h("span", { class: "meteo-briefing-microlabel" }, BRIEFING_STRINGS.hodographTitle),
          this.#subtitle,
        ),
        this.#readout,
        this.#stage,
      );
      this.replaceChildren(this.#card);
    }

    this.#stage!.setAttribute("aria-label", hodographStageAriaLabel(profile.site.name));

    const fixedSize = parseNumericAttr(this, "size-px");
    let widthPx: number;
    let heightPx: number;
    if (fixedSize !== undefined && fixedSize > 0) {
      this.#widthObserver.disconnect();
      widthPx = fixedSize;
      heightPx = fixedSize;
    } else {
      const measured = this.#widthObserver.observe(this.#stage!);
      const dims = responsiveHodographDimensions(measured);
      widthPx = dims.widthPx;
      heightPx = dims.heightPx;
    }

    const floorM = parseNumericAttr(this, "floor-m");
    const topM = parseNumericAttr(this, "top-m");
    const showReadout = resolveBooleanAttr(this, "show-readout", true, "hide-readout");
    const showCaption = !showReadout;
    const includeStylesheet = resolveBooleanAttr(this, "include-stylesheet", true);

    if (this.#readout) {
      this.#readout.style.display = showReadout ? "" : "none";
    }

    const launch = this.#launch !== undefined ? this.#launch : (ambient?.launch ?? null);
    const attrUnits = parseUnitsFromAttributes(this);
    const units = resolveDisplayUnits({ ...ambient?.units, ...attrUnits, ...this.#units });
    this.#lastUnits = units;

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
      units,
      showCaption,
      includeStylesheet,
    ]);
    if (sig !== this.#renderSig || this.#lastProfile !== profile || this.#svg === null) {
      this.#lastProfile = profile;
      this.#renderSig = sig;
      const scene = buildHodographScene(profile, {
        validAt,
        launch,
        widthPx,
        heightPx,
        floorM,
        topM,
        units,
        showCaption,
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
      this.#subtitle!.textContent = formatElementLocalTime(scene.validAt, timeZone);

      const built = buildHodographSvgDom(scene, this.#idPrefix, {
        showCaption,
        includeStylesheet,
      });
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

  #onKeyDown(event: KeyboardEvent): void {
    if (!this.#scene) return;
    if (event.key === "Escape") {
      if (this.#pinIdx !== null || this.#hoverIdx !== null) {
        event.preventDefault();
        this.#pinIdx = null;
        this.#hoverIdx = null;
        this.#updateSelection();
      }
      return;
    }
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    const count = this.#scene.points.length;
    if (count === 0) return;
    event.preventDefault();
    const delta = event.key === "ArrowUp" ? 1 : -1;
    const current = this.#pinIdx ?? this.#hoverIdx;
    this.#hoverIdx = null;
    this.#pinIdx =
      current === null
        ? delta > 0
          ? 0
          : count - 1
        : Math.min(count - 1, Math.max(0, current + delta));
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
      if (this.#scene.climbBand?.shearVector) {
        this.#readout.replaceChildren(
          h(
            "span",
            null,
            `${this.#scene.climbBand.label} · ${this.#scene.climbBand.shearVector.label}`,
          ),
        );
      } else if (this.#scene.points.length > 0) {
        const sfc = this.#scene.points[0];
        const peak = this.#scene.points.reduce(
          (best, pt) => (pt.speedMps > best.speedMps ? pt : best),
          sfc,
        );
        const summaryNodes: Node[] = [
          h(
            "span",
            { class: "meteo-briefing-readout-item" },
            h("span", { class: "meteo-briefing-readout-label" }, "Sfc"),
            h(
              "span",
              { class: "meteo-briefing-readout-value" },
              `${compassDirection(sfc.directionDeg)} ${formatSpeed(sfc.speedMps, this.#lastUnits.speed)}`,
            ),
          ),
        ];
        if (peak !== sfc) {
          summaryNodes.push(
            h(
              "span",
              { class: "meteo-briefing-readout-item" },
              h("span", { class: "meteo-briefing-readout-label" }, "Peak"),
              h(
                "span",
                { class: "meteo-briefing-readout-value" },
                `${compassDirection(peak.directionDeg)} ${formatSpeed(peak.speedMps, this.#lastUnits.speed)} @ ${peak.label}`,
              ),
            ),
          );
        }
        this.#readout.replaceChildren(...summaryNodes);
      } else {
        this.#readout.replaceChildren(h("span", null, this.#scene.capNote));
      }
      return;
    }

    const pt = selection.point;
    const nodes: Node[] = [];
    if (this.#pinIdx !== null && this.#hoverIdx === null) {
      nodes.push(h("span", { class: "meteo-briefing-readout-pin" }, BRIEFING_STRINGS.pinned));
    }
    nodes.push(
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
          `${compassDirection(pt.directionDeg)} ${Math.round(pt.directionDeg)}° · ${formatSpeed(pt.speedMps, this.#lastUnits.speed)}`,
        ),
      ),
    );
    if (pt.pressureHpa !== null) {
      nodes.push(
        h(
          "span",
          { class: "meteo-briefing-readout-item" },
          h("span", { class: "meteo-briefing-readout-label" }, "Isobar"),
          h(
            "span",
            { class: "meteo-briefing-readout-value" },
            formatPressure(pt.pressureHpa, this.#lastUnits.pressure),
          ),
        ),
      );
    }
    this.#readout.replaceChildren(...nodes);
  }
}
