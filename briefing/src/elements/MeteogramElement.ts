import type { ObservationDocument, SiteForecast, SmokeDocument } from "../contract.js";
import type { ObservedStationSeries } from "../observations.js";
import {
  activeSelection,
  clearPin,
  createMeteogramSelectionState,
  pointerLeave,
  pointerMove,
  pointerPin,
  reconcileSelection,
  selectValidAt as selectValidAtState,
  stepHour,
  stepLevel,
  type MeteogramSelectionState,
} from "../client/selection.js";
import {
  DEFAULT_OVERLAYS,
  buildKeySpec,
  clientPointToScene,
  cursorReading,
  layoutMeteogramScene,
  prepareMeteogramData,
  resolveSelection,
  xForHour,
  yForAltitude,
  type KeySpecOptions,
  type LaunchWindowArc,
  type MeteogramDataModel,
  type MeteogramOptions,
  type MeteogramScene,
  type OverlayName,
} from "../scene/index.js";
import {
  BRIEFING_STRINGS,
  briefingEmptyMessage,
  briefingEmptyRole,
  meteogramStageAriaLabel,
} from "../strings.js";
import {
  compassDirection,
  formatAltitude,
  formatSpeed,
  formatTemperature,
  resolveDisplayUnits,
  speedUnitLabel,
  type DisplayUnits,
  type ResolvedDisplayUnits,
  type SpeedUnit,
} from "../units.js";
import { responsiveMeteogramSvgHeight } from "../responsive.js";
import {
  MeteoBriefingElement,
  parseNumericAttr,
  parseUnitsFromAttributes,
  resolveBooleanAttr,
} from "./lib/base.js";
import { formatElementLocalTime, h } from "./lib/dom.js";
import {
  buildMeteogramKeySvgDom,
  buildMeteogramSvgDom,
  updateMeteogramSelectionDom,
} from "./lib/svg-dom.js";
import { BriefingWidthObserver } from "./lib/width-observer.js";

let meteogramIdCounter = 0;

const SPEED_CYCLE: readonly SpeedUnit[] = ["kmh", "kt", "mph", "mps"];
const TOGGLEABLE_OVERLAYS: ReadonlyArray<{ key: OverlayName; label: string }> = [
  { key: "thermalIndex", label: "Thermal index" },
  { key: "windShear", label: "Wind shear" },
  { key: "relativeHumidity", label: "Humidity" },
  { key: "dewPoint", label: "Dew point" },
];
const UNIT_ATTRS = new Set([
  "units",
  "speed-unit",
  "altitude-unit",
  "temperature-unit",
  "pressure-unit",
]);

/**
 * Interactive `<meteo-meteogram>` custom element.
 * Reuses its mounted DOM, `ResizeObserver`, and `<svg>` across hover/pin/keyboard
 * updates, updating only the selection overlay `<g>` and dispatching bubbling
 * `meteo-select` custom events (`{ validAt, hourIndex, altitudeM, pinned }`).
 */
export class MeteogramElement extends MeteoBriefingElement {
  static readonly observedAttributes = [
    "time-zone",
    "day",
    "include-night-hours",
    "width-px",
    "plot-height-px",
    "svg-height-px",
    "units",
    "speed-unit",
    "altitude-unit",
    "temperature-unit",
    "pressure-unit",
    "smoke-adjusted",
    "show-controls",
    "hide-controls",
    "show-readout",
    "hide-readout",
    "show-key",
    "include-stylesheet",
  ];

  #profile: SiteForecast | null | undefined = undefined;
  #smoke: SmokeDocument | null | undefined = undefined;
  #observations: ObservationDocument | null | undefined = undefined;
  #aotObservations: ObservationDocument | null | undefined = undefined;
  #stationObservations: ObservedStationSeries | null | undefined = undefined;
  #launch: { name?: string; elevationM: number } | null | undefined = undefined;
  #launchWindows: ReadonlyArray<LaunchWindowArc> | undefined;
  #overlays: Partial<Record<OverlayName, boolean>> | undefined;
  #overlayToggles: Partial<Record<OverlayName, boolean>> = {};
  #units: DisplayUnits | undefined;
  #localUnits: DisplayUnits = {};
  #markerStride: MeteogramOptions["markerStride"];
  #stripLabels: MeteogramOptions["stripLabels"];
  #keyOptions: KeySpecOptions | undefined;

  #dataModel: MeteogramDataModel | null = null;
  #scene: MeteogramScene | null = null;
  #dataSig: string | null = null;
  #renderSig: string | null = null;
  #toolbarSig: string | null = null;
  #lastProfile: SiteForecast | null = null;
  #lastStationObservations: ObservedStationSeries | null = null;
  #lastSmoke: SmokeDocument | null = null;
  #lastObservations: ObservationDocument | null = null;
  #lastAotObservations: ObservationDocument | null = null;
  #lastDateKey: string | null = null;
  #lastAmbientValidAt: string | null | undefined = undefined;
  #lastTimeZone = "UTC";
  #lastUnits: ResolvedDisplayUnits = resolveDisplayUnits();
  #selState: MeteogramSelectionState = createMeteogramSelectionState();

  #card: HTMLElement | null = null;
  #toolbar: HTMLElement | null = null;
  #readout: HTMLElement | null = null;
  #stage: HTMLElement | null = null;
  #keyWrap: HTMLElement | null = null;
  #svg: SVGSVGElement | null = null;
  #selectionLayer: SVGGElement | null = null;
  readonly #idPrefix = `meteo-gram-el-${++meteogramIdCounter}`;
  readonly #widthObserver = new BriefingWidthObserver(720, () => this.requestRender());

  constructor() {
    super();
    for (const prop of [
      "profile",
      "smoke",
      "observations",
      "aotObservations",
      "stationObservations",
      "launch",
      "launchWindows",
      "overlays",
      "units",
      "markerStride",
      "stripLabels",
      "keyOptions",
    ]) {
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

  get smoke(): SmokeDocument | null | undefined {
    return this.#smoke;
  }
  set smoke(value: SmokeDocument | null | undefined) {
    this.#smoke = value;
    this.requestRender();
  }

  get observations(): ObservationDocument | null | undefined {
    return this.#observations;
  }
  set observations(value: ObservationDocument | null | undefined) {
    this.#observations = value;
    this.requestRender();
  }

  get aotObservations(): ObservationDocument | null | undefined {
    return this.#aotObservations;
  }
  set aotObservations(value: ObservationDocument | null | undefined) {
    this.#aotObservations = value;
    this.requestRender();
  }

  get stationObservations(): ObservedStationSeries | null | undefined {
    return this.#stationObservations;
  }
  set stationObservations(value: ObservedStationSeries | null | undefined) {
    this.#stationObservations = value;
    this.requestRender();
  }

  get launch(): { name?: string; elevationM: number } | null | undefined {
    return this.#launch;
  }
  set launch(value: { name?: string; elevationM: number } | null | undefined) {
    this.#launch = value;
    this.requestRender();
  }

  get launchWindows(): ReadonlyArray<LaunchWindowArc> | undefined {
    return this.#launchWindows;
  }
  set launchWindows(value: ReadonlyArray<LaunchWindowArc> | undefined) {
    this.#launchWindows = value;
    this.requestRender();
  }

  get overlays(): Partial<Record<OverlayName, boolean>> | undefined {
    return this.#overlays;
  }
  set overlays(value: Partial<Record<OverlayName, boolean>> | undefined) {
    this.#overlays = value;
    this.requestRender();
  }

  get units(): DisplayUnits | undefined {
    return this.#units;
  }
  set units(value: DisplayUnits | undefined) {
    this.#units = value;
    this.#localUnits = {};
    this.requestRender();
  }

  get markerStride(): MeteogramOptions["markerStride"] {
    return this.#markerStride;
  }
  set markerStride(value: MeteogramOptions["markerStride"]) {
    this.#markerStride = value;
    this.requestRender();
  }

  get stripLabels(): MeteogramOptions["stripLabels"] {
    return this.#stripLabels;
  }
  set stripLabels(value: MeteogramOptions["stripLabels"]) {
    this.#stripLabels = value;
    this.requestRender();
  }

  get keyOptions(): KeySpecOptions | undefined {
    return this.#keyOptions;
  }
  set keyOptions(value: KeySpecOptions | undefined) {
    this.#keyOptions = value;
    this.requestRender();
  }

  /** True when supplied `stationObservations` overlap the currently rendered hour window. */
  get hasStationObservations(): boolean {
    return this.#dataModel?.hasStationObservationsInWindow ?? false;
  }

  override attributeChangedCallback(
    name: string,
    oldValue: string | null,
    newValue: string | null,
  ): void {
    if (UNIT_ATTRS.has(name)) {
      this.#localUnits = {};
      if (name === "units") {
        this.#units = undefined;
      } else if (this.#units) {
        const keyMap: Record<string, keyof DisplayUnits> = {
          "speed-unit": "speed",
          "altitude-unit": "altitude",
          "temperature-unit": "temperature",
          "pressure-unit": "pressure",
        };
        const field = keyMap[name];
        if (field && field in this.#units) {
          const next = { ...this.#units };
          delete next[field];
          this.#units = Object.keys(next).length > 0 ? next : undefined;
        }
      }
    }
    super.attributeChangedCallback(name, oldValue, newValue);
  }

  protected override disconnected(): void {
    this.#widthObserver.disconnect();
    this.#card = null;
    this.#toolbar = null;
    this.#readout = null;
    this.#stage = null;
    this.#keyWrap = null;
    this.#svg = null;
    this.#selectionLayer = null;
    this.#renderSig = null;
    this.#toolbarSig = null;
  }

  protected override render(): void {
    const ambient = this.ambient();
    const profile = this.#profile !== undefined ? this.#profile : (ambient?.profile ?? null);
    if (!profile) {
      this.#widthObserver.disconnect();
      this.#card = null;
      this.#toolbar = null;
      this.#readout = null;
      this.#stage = null;
      this.#keyWrap = null;
      this.#svg = null;
      this.#selectionLayer = null;
      this.#dataModel = null;
      this.#scene = null;
      this.#dataSig = null;
      this.#renderSig = null;
      this.#toolbarSig = null;
      this.#lastProfile = null;
      this.#lastStationObservations = null;
      this.#lastSmoke = null;
      this.#lastObservations = null;
      this.#lastAotObservations = null;
      this.replaceChildren(
        h(
          "div",
          { class: "meteo-briefing-empty", role: briefingEmptyRole(ambient) },
          briefingEmptyMessage(ambient, BRIEFING_STRINGS.emptyMeteogram),
        ),
      );
      return;
    }

    if (this.#card == null || this.#card.parentElement !== this) {
      this.#toolbar = h("div", {
        class: "meteo-briefing-toolbar",
        role: "toolbar",
        "aria-label": "Meteogram controls",
      });
      this.#toolbarSig = null;
      this.#readout = h("output", {
        class: "meteo-briefing-readout",
        "aria-label": "Meteogram cursor readout",
        "aria-live": "polite",
      });
      this.#stage = h("div", {
        class: "meteo-briefing-stage",
        tabindex: 0,
        role: "application",
        "aria-label": meteogramStageAriaLabel(profile.site.name),
      });
      this.#stage.addEventListener("keydown", (event) => this.#handleKeyDown(event));
      this.#keyWrap = h("div", { class: "meteo-briefing-key" });
      this.#card = h(
        "div",
        { class: "meteo-briefing-meteogram meteo-briefing-card" },
        this.#toolbar,
        this.#readout,
        this.#stage,
        this.#keyWrap,
      );
      this.replaceChildren(this.#card);
    }

    this.#stage!.setAttribute("aria-label", meteogramStageAriaLabel(profile.site.name));

    const fixedWidth = parseNumericAttr(this, "width-px");
    let widthPx: number;
    if (fixedWidth !== undefined && fixedWidth > 0) {
      this.#widthObserver.disconnect();
      widthPx = fixedWidth;
    } else {
      widthPx = this.#widthObserver.observe(this.#stage!);
    }

    const explicitPlotHeightPx = parseNumericAttr(this, "plot-height-px");
    const explicitSvgHeightPx = parseNumericAttr(this, "svg-height-px");
    const svgHeightPx =
      explicitSvgHeightPx ??
      (explicitPlotHeightPx === undefined ? responsiveMeteogramSvgHeight(widthPx) : undefined);
    const plotHeightPx = explicitPlotHeightPx;

    const timeZone =
      this.getAttribute("time-zone") ?? ambient?.timeZone ?? profile.site.timeZone ?? "UTC";
    const dateKey = this.getAttribute("day") ?? ambient?.selectedDay ?? null;
    const includeNightHours = this.hasAttribute("include-night-hours");
    const showControls = resolveBooleanAttr(this, "show-controls", true, "hide-controls");
    const showReadout = resolveBooleanAttr(this, "show-readout", true, "hide-readout");
    const showKey = resolveBooleanAttr(this, "show-key", false);
    const includeStylesheet = resolveBooleanAttr(this, "include-stylesheet", true);
    const launch = this.#launch !== undefined ? this.#launch : (ambient?.launch ?? null);
    const launchWindows = this.#launchWindows ?? ambient?.launchWindows;
    const smoke = this.#smoke !== undefined ? this.#smoke : (ambient?.smoke ?? null);
    const observations =
      this.#observations !== undefined ? this.#observations : (ambient?.observations ?? null);
    const aotObservations =
      this.#aotObservations !== undefined
        ? this.#aotObservations
        : (ambient?.aotObservations ?? null);
    const stationObservations =
      this.#stationObservations !== undefined
        ? this.#stationObservations
        : (ambient?.stationObservations ?? null);
    const smokeAdjusted = this.hasAttribute("smoke-adjusted");
    const attrUnits = parseUnitsFromAttributes(this);
    const units = resolveDisplayUnits({
      ...ambient?.units,
      ...attrUnits,
      ...this.#units,
      ...this.#localUnits,
    });
    const mergedOverlays: Partial<Record<OverlayName, boolean>> = {
      ...this.#overlays,
      ...this.#overlayToggles,
    };

    if (this.#lastDateKey !== null && dateKey !== this.#lastDateKey) {
      this.#selState = createMeteogramSelectionState({ validAt: ambient?.selectedValidAt ?? null });
    }
    this.#lastDateKey = dateKey;
    this.#lastTimeZone = timeZone;
    this.#lastUnits = units;

    const dataSig = JSON.stringify([
      profile.model,
      profile.run.referenceTime,
      profile.site.id,
      profile.hours.length,
      timeZone,
      dateKey,
      includeNightHours,
      launch?.elevationM ?? null,
      launch?.name ?? null,
      smokeAdjusted,
      mergedOverlays,
      units,
      smoke?.run.referenceTime ?? null,
      observations?.observed.lastObservedAt ?? null,
      aotObservations?.observed.lastObservedAt ?? null,
      launchWindows ?? null,
    ]);
    const layoutSig = `${dataSig}|w=${widthPx}|h=${plotHeightPx ?? ""}|sh=${svgHeightPx ?? ""}|ms=${JSON.stringify(this.#markerStride ?? null)}|sl=${JSON.stringify(this.#stripLabels ?? null)}|sk=${showKey}|ko=${JSON.stringify(this.#keyOptions ?? null)}|css=${includeStylesheet}`;

    const needsData =
      this.#dataModel === null ||
      this.#dataSig !== dataSig ||
      this.#lastProfile !== profile ||
      this.#lastStationObservations !== stationObservations ||
      this.#lastSmoke !== smoke ||
      this.#lastObservations !== observations ||
      this.#lastAotObservations !== aotObservations;

    if (needsData) {
      this.#dataSig = dataSig;
      this.#lastProfile = profile;
      this.#lastStationObservations = stationObservations;
      this.#lastSmoke = smoke;
      this.#lastObservations = observations;
      this.#lastAotObservations = aotObservations;
      this.#dataModel = prepareMeteogramData(profile, {
        timeZone,
        hours: dateKey ? { timeZone, dateKey, includeNightHours } : undefined,
        overlays: mergedOverlays,
        launch,
        launchWindows,
        smoke,
        smokeAdjusted,
        observations,
        aotObservations,
        stationObservations,
        units,
      });
    }

    if (needsData || this.#renderSig !== layoutSig || this.#svg === null) {
      const scene = layoutMeteogramScene(this.#dataModel!, {
        widthPx,
        plotHeightPx,
        svgHeightPx,
        markerStride: this.#markerStride,
        stripLabels: this.#stripLabels,
      });
      this.#scene = scene;
      this.#renderSig = layoutSig;

      const built = buildMeteogramSvgDom(scene, this.#idPrefix, { includeStylesheet });
      this.#svg = built.svg;
      this.#selectionLayer = built.selectionLayer;
      this.#svg.addEventListener("pointermove", (event) => this.#handlePointerMove(event));
      this.#svg.addEventListener("pointerleave", () => this.#handlePointerLeave());
      this.#svg.addEventListener("click", (event) => this.#handleClick(event));
      this.#stage!.replaceChildren(this.#svg);

      if (this.#keyWrap) {
        if (showKey) {
          this.#keyWrap.style.display = "";
          this.#keyWrap.replaceChildren(
            buildMeteogramKeySvgDom(buildKeySpec(scene, this.#keyOptions), {
              idPrefix: `${this.#idPrefix}-key`,
              maxWidthPx: widthPx,
              includeStylesheet,
            }),
          );
        } else {
          this.#keyWrap.style.display = "none";
          this.#keyWrap.replaceChildren();
        }
      }

      this.#selState = reconcileSelection(this.#selState, scene);
    }

    if (this.#toolbar) {
      const stationAvailable = this.#dataModel?.hasStationObservationsInWindow ?? false;
      const toolbarSig =
        showControls && this.#dataModel
          ? [
              ...TOGGLEABLE_OVERLAYS.map(({ key }) =>
                (mergedOverlays[key] ?? DEFAULT_OVERLAYS[key]) ? "1" : "0",
              ),
              stationAvailable
                ? (mergedOverlays.stationObservations ?? DEFAULT_OVERLAYS.stationObservations)
                  ? "s1"
                  : "s0"
                : "s-",
              units.speed,
              units.altitude,
              units.temperature,
            ].join("|")
          : "hidden";
      if (this.#toolbarSig !== toolbarSig) {
        this.#toolbarSig = toolbarSig;
        if (showControls && this.#dataModel) {
          this.#toolbar.style.display = "";
          this.#renderToolbar(mergedOverlays, units, stationAvailable);
        } else {
          this.#toolbar.style.display = "none";
          this.#toolbar.replaceChildren();
        }
      }
    }

    if (this.#readout) {
      this.#readout.style.display = showReadout ? "" : "none";
    }

    const prevAmbientValidAt = this.#lastAmbientValidAt;
    const ambientValidAt = ambient?.selectedValidAt;
    this.#lastAmbientValidAt = ambientValidAt;

    if (this.#scene && ambient) {
      if (ambientValidAt === null) {
        if (
          prevAmbientValidAt != null &&
          (this.#selState.pin !== null || this.#selState.validAt !== null)
        ) {
          this.#selState = { hover: this.#selState.hover, pin: null, validAt: null };
        }
      } else if (ambientValidAt && this.#selState.validAt !== ambientValidAt) {
        this.#selState = selectValidAtState(this.#selState, this.#scene, ambientValidAt);
      }
    }

    this.#updateSelectionOverlay();
  }

  #toggleOverlay(key: OverlayName): void {
    const current = this.#overlayToggles[key] ?? this.#overlays?.[key] ?? DEFAULT_OVERLAYS[key];
    this.#overlayToggles = { ...this.#overlayToggles, [key]: !current };
    this.requestRender();
  }

  #updateLocalUnits(patch: DisplayUnits): void {
    const updated = resolveDisplayUnits(patch, this.#lastUnits);
    const ambient = this.ambient();
    const hasElementOverride =
      this.#units !== undefined || parseUnitsFromAttributes(this) !== undefined;
    if (!ambient || hasElementOverride) {
      this.#localUnits = updated;
    }
    this.dispatchEvent(
      new CustomEvent("meteo-units-change", {
        bubbles: true,
        composed: true,
        detail: updated,
      }),
    );
    if (!ambient || hasElementOverride) {
      this.requestRender();
    }
  }

  #renderToolbar(
    mergedOverlays: Partial<Record<OverlayName, boolean>>,
    units: ResolvedDisplayUnits,
    stationAvailable: boolean,
  ): void {
    if (!this.#toolbar) return;
    const overlayGroup = h("div", {
      class: "meteo-briefing-group",
      role: "group",
      "aria-label": "Overlays",
    });
    for (const { key, label } of TOGGLEABLE_OVERLAYS) {
      const active = Boolean(mergedOverlays[key] ?? DEFAULT_OVERLAYS[key]);
      const btn = h(
        "button",
        { type: "button", class: "meteo-briefing-pill", "aria-pressed": String(active) },
        label,
      );
      btn.addEventListener("click", () => this.#toggleOverlay(key));
      overlayGroup.appendChild(btn);
    }
    if (stationAvailable) {
      const stationEnabled =
        mergedOverlays.stationObservations ?? DEFAULT_OVERLAYS.stationObservations;
      const btn = h(
        "button",
        { type: "button", class: "meteo-briefing-pill", "aria-pressed": String(stationEnabled) },
        BRIEFING_STRINGS.liveStation,
      );
      btn.addEventListener("click", () => this.#toggleOverlay("stationObservations"));
      overlayGroup.appendChild(btn);
    }

    const unitGroup = h("div", {
      class: "meteo-briefing-group",
      role: "group",
      "aria-label": "Display units",
    });
    const speedBtn = h(
      "button",
      {
        type: "button",
        class: "meteo-briefing-pill",
        "aria-label": `Speed unit: ${speedUnitLabel(units.speed)}`,
      },
      speedUnitLabel(units.speed),
    );
    speedBtn.addEventListener("click", () => {
      const nextIdx = (SPEED_CYCLE.indexOf(units.speed) + 1) % SPEED_CYCLE.length;
      this.#updateLocalUnits({ speed: SPEED_CYCLE[nextIdx] });
    });
    const altBtn = h(
      "button",
      {
        type: "button",
        class: "meteo-briefing-pill",
        "aria-label": `Altitude unit: ${units.altitude}`,
      },
      units.altitude,
    );
    altBtn.addEventListener("click", () => {
      this.#updateLocalUnits({ altitude: units.altitude === "m" ? "ft" : "m" });
    });
    const tempBtn = h(
      "button",
      {
        type: "button",
        class: "meteo-briefing-pill",
        "aria-label": `Temperature unit: °${units.temperature}`,
      },
      `°${units.temperature}`,
    );
    tempBtn.addEventListener("click", () => {
      this.#updateLocalUnits({ temperature: units.temperature === "C" ? "F" : "C" });
    });
    unitGroup.append(speedBtn, altBtn, tempBtn);
    this.#toolbar.replaceChildren(overlayGroup, unitGroup);
  }

  #syncAmbientValidAt(): string | null {
    const scene = this.#scene;
    if (!scene) return null;
    const active = activeSelection(this.#selState);
    const nextValidAt = active ? (scene.hourValidAts[active.hourIndex] ?? null) : null;
    this.ambient()?.selectValidAt(nextValidAt);
    return nextValidAt;
  }

  #dispatchSelect(pinned: boolean): void {
    const scene = this.#scene;
    if (!scene) return;
    const active = activeSelection(this.#selState);
    const validAt = this.#syncAmbientValidAt();
    if (!validAt || !active) return;
    this.dispatchEvent(
      new CustomEvent("meteo-select", {
        bubbles: true,
        composed: true,
        detail: {
          validAt,
          hourIndex: active.hourIndex,
          altitudeM: active.altitudeM,
          pinned,
        },
      }),
    );
  }

  #handlePointerMove(event: PointerEvent): void {
    if (!this.#scene || !this.#svg) return;
    const pt = clientPointToScene(
      this.#scene,
      this.#svg.getBoundingClientRect(),
      event.clientX,
      event.clientY,
    );
    if (!pt) return;
    const next = pointerMove(this.#selState, this.#scene, pt.x, pt.y);
    if (next !== this.#selState) {
      this.#selState = next;
      this.#updateSelectionOverlay();
      this.#dispatchSelect(this.#selState.pin !== null);
    }
  }

  #handlePointerLeave(): void {
    const next = pointerLeave(this.#selState, this.#scene ?? undefined);
    if (next !== this.#selState) {
      this.#selState = next;
      this.#updateSelectionOverlay();
      this.#syncAmbientValidAt();
    }
  }

  #handleClick(event: MouseEvent): void {
    if (!this.#scene || !this.#svg) return;
    const pt = clientPointToScene(
      this.#scene,
      this.#svg.getBoundingClientRect(),
      event.clientX,
      event.clientY,
    );
    if (!pt) return;
    this.#selState = pointerPin(this.#selState, this.#scene, pt.x, pt.y);
    this.#updateSelectionOverlay();
    this.#dispatchSelect(this.#selState.pin !== null);
  }

  #handleKeyDown(event: KeyboardEvent): void {
    if (!this.#scene) return;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      this.#selState = stepHour(this.#selState, this.#scene, -1);
      this.#updateSelectionOverlay();
      this.#dispatchSelect(true);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      this.#selState = stepHour(this.#selState, this.#scene, 1);
      this.#updateSelectionOverlay();
      this.#dispatchSelect(true);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      this.#selState = stepLevel(this.#selState, this.#scene, 1);
      this.#updateSelectionOverlay();
      this.#dispatchSelect(true);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      this.#selState = stepLevel(this.#selState, this.#scene, -1);
      this.#updateSelectionOverlay();
      this.#dispatchSelect(true);
    } else if (event.key === "Escape") {
      const cleared = clearPin(this.#selState);
      if (cleared !== this.#selState) {
        event.preventDefault();
        this.#selState = cleared;
        this.#updateSelectionOverlay();
        this.#syncAmbientValidAt();
      }
    }
  }

  #updateSelectionOverlay(): void {
    if (!this.#scene || !this.#selectionLayer || !this.#readout) return;
    const active = activeSelection(this.#selState);
    const resolved = active ? resolveSelection(this.#scene, active) : null;
    updateMeteogramSelectionDom(this.#selectionLayer, resolved);

    this.#readout.setAttribute("aria-live", this.#selState.hover ? "off" : "polite");
    if (!resolved) {
      this.#readout.replaceChildren(h("span", null, BRIEFING_STRINGS.meteogramHint));
      return;
    }

    const altM = resolved.barb?.altitudeM ?? active?.altitudeM ?? this.#scene.scales.floorM;
    const reading = cursorReading(
      this.#scene,
      xForHour(this.#scene, resolved.hourIndex),
      yForAltitude(this.#scene, altM),
    );
    if (!reading) return;

    const nodes: Node[] = [];
    if (this.#selState.pin !== null && this.#selState.hover === null) {
      nodes.push(h("span", { class: "meteo-briefing-readout-pin" }, BRIEFING_STRINGS.pinned));
    }
    nodes.push(h("strong", null, formatElementLocalTime(reading.validAt, this.#lastTimeZone)));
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
    if (reading.windSpeedMps !== null && reading.windDirectionDeg !== null) {
      nodes.push(
        h(
          "span",
          { class: "meteo-briefing-readout-item" },
          h("span", { class: "meteo-briefing-readout-label" }, "Wind"),
          h(
            "span",
            { class: "meteo-briefing-readout-value" },
            `${compassDirection(reading.windDirectionDeg)} ${Math.round(reading.windDirectionDeg)}° · ${formatSpeed(reading.windSpeedMps, this.#lastUnits.speed)}`,
          ),
        ),
      );
    }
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
    if (reading.stabilityClassName !== null) {
      nodes.push(
        h(
          "span",
          { class: "meteo-briefing-readout-item" },
          h("span", { class: "meteo-briefing-readout-label" }, "Air"),
          h(
            "span",
            { class: "meteo-briefing-readout-value" },
            reading.stabilityClassName.replaceAll("-", " "),
          ),
        ),
      );
    }
    if (reading.observedWindSpeedMps !== null) {
      nodes.push(
        h(
          "span",
          { class: "meteo-briefing-readout-item" },
          h("span", { class: "meteo-briefing-readout-label" }, "Obs"),
          h(
            "span",
            { class: "meteo-briefing-readout-value" },
            formatSpeed(reading.observedWindSpeedMps, this.#lastUnits.speed),
          ),
        ),
      );
    }
    this.#readout.replaceChildren(...nodes);
  }
}
