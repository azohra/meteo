import { analyzeForecast, type ForecastAnalysis } from "../analyze/index.js";
import { compareAnalyses } from "../compare.js";
import type { SiteForecast } from "../contract.js";
import { localDateKey } from "../derive/day-window.js";
import {
  buildCompareBoardScene,
  type CompareBoardRow,
  type CompareBoardScene,
} from "../compare-board/index.js";
import type { DisplayUnits } from "../units.js";
import { MeteoBriefingElement, parseUnitsFromAttributes } from "./lib/base.js";
import { formatElementDayLabel, h } from "./lib/dom.js";
import { buildCompareBoardSvgDom } from "./lib/svg-dom.js";

let boardIdCounter = 0;

/** Interactive `<meteo-compare-board>` custom element; clicking a row switches model. */
export class CompareBoardElement extends MeteoBriefingElement {
  static readonly observedAttributes = [
    "day",
    "time-zone",
    "model",
    "units",
    "speed-unit",
    "altitude-unit",
  ];

  #scene: CompareBoardScene | null | undefined = undefined;
  #analyses: ReadonlyArray<ForecastAnalysis> | undefined;
  #forecasts: ReadonlyArray<SiteForecast> | undefined;
  #launch: { elevationM: number } | null | undefined = undefined;
  #units: DisplayUnits | undefined;
  #modelLabels: Readonly<Record<string, string>> | undefined;
  #selectableModels:
    | ReadonlySet<string>
    | ((model: string, row: CompareBoardRow) => boolean)
    | undefined;
  readonly #idPrefix = `meteo-board-el-${++boardIdCounter}`;

  constructor() {
    super();
    for (const prop of [
      "scene",
      "analyses",
      "forecasts",
      "launch",
      "units",
      "modelLabels",
      "selectableModels",
    ]) {
      this.upgradeProperty(prop);
    }
  }

  get scene(): CompareBoardScene | null | undefined {
    return this.#scene;
  }
  set scene(value: CompareBoardScene | null | undefined) {
    this.#scene = value;
    this.requestRender();
  }

  get analyses(): ReadonlyArray<ForecastAnalysis> | undefined {
    return this.#analyses;
  }
  set analyses(value: ReadonlyArray<ForecastAnalysis> | undefined) {
    this.#analyses = value;
    this.requestRender();
  }

  get forecasts(): ReadonlyArray<SiteForecast> | undefined {
    return this.#forecasts;
  }
  set forecasts(value: ReadonlyArray<SiteForecast> | undefined) {
    this.#forecasts = value;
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

  get modelLabels(): Readonly<Record<string, string>> | undefined {
    return this.#modelLabels;
  }
  set modelLabels(value: Readonly<Record<string, string>> | undefined) {
    this.#modelLabels = value;
    this.requestRender();
  }

  get selectableModels():
    | ReadonlySet<string>
    | ((model: string, row: CompareBoardRow) => boolean)
    | undefined {
    return this.#selectableModels;
  }
  set selectableModels(
    value: ReadonlySet<string> | ((model: string, row: CompareBoardRow) => boolean) | undefined,
  ) {
    this.#selectableModels = value;
    this.requestRender();
  }

  protected override render(): void {
    const ambient = this.ambient();
    const timeZone = this.getAttribute("time-zone") ?? ambient?.timeZone ?? "UTC";
    const launch = this.#launch !== undefined ? this.#launch : (ambient?.launch ?? null);
    const attrUnits = parseUnitsFromAttributes(this);
    const units: DisplayUnits | undefined =
      attrUnits || this.#units || ambient?.units
        ? { ...ambient?.units, ...attrUnits, ...this.#units }
        : undefined;
    const selectedModel = this.getAttribute("model") ?? ambient?.selectedModel ?? null;

    let scene: CompareBoardScene | null = this.#scene ?? null;
    if (!scene) {
      const sourceForecasts =
        this.#forecasts ?? (ambient ? Object.values(ambient.forecastsByModel) : []);
      const analyses =
        this.#analyses ??
        sourceForecasts.map((profile) => analyzeForecast(profile, { timeZone, launch }));
      const dateKey =
        this.getAttribute("day") ??
        ambient?.selectedDay ??
        analyses[0]?.coveredDays[0] ??
        (sourceForecasts[0]?.hours[0]
          ? localDateKey(sourceForecasts[0].hours[0].validAt, timeZone)
          : null);
      if (analyses.length > 0 && dateKey) {
        try {
          scene = buildCompareBoardScene(analyses, compareAnalyses(analyses), {
            dateKey,
            timeZone,
            units,
          });
        } catch {
          scene = null;
        }
      }
    }

    if (!scene) {
      this.replaceChildren(
        h(
          "div",
          { class: "meteo-briefing-empty", role: "note" },
          "No multi-model forecasts available.",
        ),
      );
      return;
    }

    const mergedModelLabels =
      ambient?.models?.models || this.#modelLabels
        ? {
            ...Object.fromEntries((ambient?.models?.models ?? []).map((m) => [m.slug, m.label])),
            ...this.#modelLabels,
          }
        : undefined;

    const canSelectRow = (row: CompareBoardRow): boolean => {
      if (this.#selectableModels === undefined) return true;
      if (typeof this.#selectableModels === "function") {
        return this.#selectableModels(row.model, row);
      }
      return this.#selectableModels.has(row.model);
    };

    const svg = buildCompareBoardSvgDom(scene, {
      idPrefix: this.#idPrefix,
      units,
      selectedModel,
      modelLabels: mergedModelLabels,
      selectableModels: this.#selectableModels,
      onSelectModel: (model: string, row: CompareBoardRow) => {
        if (!canSelectRow(row)) return;
        ambient?.selectModel(model);
        this.dispatchEvent(
          new CustomEvent("meteo-model-select", {
            bubbles: true,
            composed: true,
            detail: { model, member: row.member },
          }),
        );
      },
    });

    this.replaceChildren(
      h(
        "div",
        { class: "meteo-briefing-compare-board meteo-briefing-card" },
        h(
          "div",
          { class: "meteo-briefing-header" },
          h("span", { class: "meteo-briefing-microlabel" }, "Model comparison"),
          h(
            "span",
            { class: "meteo-briefing-subtitle" },
            `${formatElementDayLabel(scene.dateKey)} · ${scene.rows.length} ${scene.rows.length === 1 ? "model" : "models"}`,
          ),
        ),
        h("div", { class: "meteo-briefing-compare-scroll" }, svg),
      ),
    );
  }
}
