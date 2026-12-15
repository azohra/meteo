import { analyzeForecast, type ForecastAnalysis } from "../analyze/index.js";
import { compareAnalyses } from "../compare.js";
import type { SiteContext, SiteForecast } from "../contract.js";
import { localDateKey } from "../derive/day-window.js";
import {
  COMPARE_BOARD_LAYOUT,
  buildCompareBoardScene,
  type CompareBoardRow,
  type CompareBoardScene,
} from "../compare-board/index.js";
import { BRIEFING_STRINGS, briefingEmptyMessage, briefingEmptyRole } from "../strings.js";
import type { DisplayUnits } from "../units.js";
import {
  MeteoBriefingElement,
  parseNumericAttr,
  parseUnitsFromAttributes,
  resolveBooleanAttr,
} from "./lib/base.js";
import { formatElementDayLabel, h } from "./lib/dom.js";
import { buildCompareBoardSvgDom } from "./lib/svg-dom.js";
import { BriefingWidthObserver } from "./lib/width-observer.js";

let boardIdCounter = 0;

function sameRefs<T>(a: readonly T[] | undefined, b: readonly T[] | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

interface SceneCache {
  explicitScene: CompareBoardScene | null | undefined;
  analyses: ReadonlyArray<ForecastAnalysis> | undefined;
  forecasts: ReadonlyArray<SiteForecast>;
  dateKey: string | null;
  timeZone: string;
  launchM: number | null;
  siteContext: SiteContext | null;
  unitsKey: string;
  result: CompareBoardScene | null;
}

interface RenderCache {
  scene: CompareBoardScene | null;
  selectedModel: string | null;
  modelLabelsKey: string;
  selectableModels:
    | ReadonlySet<string>
    | ((model: string, row: CompareBoardRow) => boolean)
    | undefined;
  unitsKey: string;
  widthPx: number;
  includeStylesheet: boolean;
  emptyMsg: string;
  emptyRole: string;
}

/** Interactive `<meteo-compare-board>` custom element; selecting a row switches model. */
export class CompareBoardElement extends MeteoBriefingElement {
  static readonly observedAttributes = [
    "day",
    "time-zone",
    "model",
    "width-px",
    "units",
    "speed-unit",
    "altitude-unit",
    "include-stylesheet",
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
  #sceneCache: SceneCache | null = null;
  #renderCache: RenderCache | null = null;
  #card: HTMLElement | null = null;
  #subtitle: HTMLElement | null = null;
  #scroll: HTMLElement | null = null;
  readonly #idPrefix = `meteo-board-el-${++boardIdCounter}`;
  readonly #widthObserver = new BriefingWidthObserver(COMPARE_BOARD_LAYOUT.width, () =>
    this.requestRender(),
  );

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

  protected override disconnected(): void {
    this.#widthObserver.disconnect();
    this.#card = null;
    this.#subtitle = null;
    this.#scroll = null;
    this.#renderCache = null;
  }

  protected override render(): void {
    const ambient = this.ambient();
    const timeZone = this.getAttribute("time-zone") ?? ambient?.timeZone ?? "UTC";
    const launch = this.#launch !== undefined ? this.#launch : (ambient?.launch ?? null);
    const siteContext = ambient?.siteContext ?? null;
    const attrUnits = parseUnitsFromAttributes(this);
    const units: DisplayUnits | undefined =
      attrUnits || this.#units || ambient?.units
        ? { ...ambient?.units, ...attrUnits, ...this.#units }
        : undefined;
    const unitsKey = `${units?.speed ?? ""}|${units?.altitude ?? ""}|${units?.temperature ?? ""}|${units?.pressure ?? ""}`;
    const selectedModel = this.getAttribute("model") ?? ambient?.selectedModel ?? null;
    const includeStylesheet = resolveBooleanAttr(this, "include-stylesheet", true);

    const sourceForecasts =
      this.#forecasts ?? (ambient ? Object.values(ambient.forecastsByModel) : []);
    const requestedDateKey =
      this.#scene?.dateKey ??
      this.getAttribute("day") ??
      ambient?.selectedDay ??
      this.#analyses?.[0]?.coveredDays[0] ??
      (sourceForecasts[0]?.hours[0]
        ? localDateKey(sourceForecasts[0].hours[0].validAt, timeZone)
        : null);
    const launchM = launch?.elevationM ?? null;

    let scene: CompareBoardScene | null;
    const cached = this.#sceneCache;
    if (
      cached &&
      cached.explicitScene === this.#scene &&
      sameRefs(cached.analyses, this.#analyses) &&
      sameRefs(cached.forecasts, sourceForecasts) &&
      cached.dateKey === requestedDateKey &&
      cached.timeZone === timeZone &&
      cached.launchM === launchM &&
      cached.siteContext === siteContext &&
      cached.unitsKey === unitsKey
    ) {
      scene = cached.result;
    } else {
      scene = this.#scene ?? null;
      if (!scene && requestedDateKey) {
        const analyses =
          this.#analyses ??
          sourceForecasts.map((profile) =>
            analyzeForecast(profile, { timeZone, launch, siteContext }),
          );
        if (analyses.length > 0) {
          try {
            scene = buildCompareBoardScene(analyses, compareAnalyses(analyses), {
              dateKey: requestedDateKey,
              timeZone,
              units,
            });
          } catch {
            scene = null;
          }
        }
      }
      this.#sceneCache = {
        explicitScene: this.#scene,
        analyses: this.#analyses ? [...this.#analyses] : undefined,
        forecasts: [...sourceForecasts],
        dateKey: requestedDateKey,
        timeZone,
        launchM,
        siteContext,
        unitsKey,
        result: scene,
      };
    }

    const mergedModelLabels =
      ambient?.models?.models || this.#modelLabels
        ? {
            ...Object.fromEntries((ambient?.models?.models ?? []).map((m) => [m.slug, m.label])),
            ...this.#modelLabels,
          }
        : undefined;
    const modelLabelsKey = mergedModelLabels ? JSON.stringify(mergedModelLabels) : "";
    const emptyMsg = briefingEmptyMessage(ambient, BRIEFING_STRINGS.emptyCompare);
    const emptyRole = briefingEmptyRole(ambient);

    if (!scene) {
      this.#widthObserver.disconnect();
      this.#card = null;
      this.#subtitle = null;
      this.#scroll = null;
      const prevRender = this.#renderCache;
      if (
        prevRender &&
        prevRender.scene === null &&
        prevRender.emptyMsg === emptyMsg &&
        prevRender.emptyRole === emptyRole
      ) {
        return;
      }
      this.#renderCache = {
        scene: null,
        selectedModel,
        modelLabelsKey,
        selectableModels: this.#selectableModels,
        unitsKey,
        widthPx: COMPARE_BOARD_LAYOUT.width,
        includeStylesheet,
        emptyMsg,
        emptyRole,
      };
      this.replaceChildren(h("div", { class: "meteo-briefing-empty", role: emptyRole }, emptyMsg));
      return;
    }

    if (this.#card == null || this.#card.parentElement !== this) {
      this.#subtitle = h("span", { class: "meteo-briefing-subtitle" });
      this.#scroll = h("div", { class: "meteo-briefing-compare-scroll" });
      this.#card = h(
        "div",
        { class: "meteo-briefing-compare-board meteo-briefing-card" },
        h(
          "div",
          { class: "meteo-briefing-header" },
          h("span", { class: "meteo-briefing-microlabel" }, BRIEFING_STRINGS.compareTitle),
          this.#subtitle,
        ),
        this.#scroll,
      );
      this.replaceChildren(this.#card);
    }

    const fixedWidth = parseNumericAttr(this, "width-px");
    let widthPx: number;
    if (fixedWidth !== undefined && fixedWidth > 0) {
      this.#widthObserver.disconnect();
      widthPx = fixedWidth;
    } else {
      widthPx = this.#widthObserver.observe(this.#scroll!);
    }

    const prevRender = this.#renderCache;
    if (
      prevRender &&
      prevRender.scene === scene &&
      prevRender.selectedModel === selectedModel &&
      prevRender.modelLabelsKey === modelLabelsKey &&
      prevRender.selectableModels === this.#selectableModels &&
      prevRender.unitsKey === unitsKey &&
      prevRender.widthPx === widthPx &&
      prevRender.includeStylesheet === includeStylesheet &&
      prevRender.emptyMsg === emptyMsg &&
      prevRender.emptyRole === emptyRole
    ) {
      return;
    }
    this.#renderCache = {
      scene,
      selectedModel,
      modelLabelsKey,
      selectableModels: this.#selectableModels,
      unitsKey,
      widthPx,
      includeStylesheet,
      emptyMsg,
      emptyRole,
    };

    const canSelectRow = (row: CompareBoardRow): boolean => {
      if (this.#selectableModels === undefined) return true;
      if (typeof this.#selectableModels === "function") {
        return this.#selectableModels(row.model, row);
      }
      return this.#selectableModels.has(row.model);
    };

    const hasSelectableRow = scene.rows.some((row) => canSelectRow(row));

    const svg = buildCompareBoardSvgDom(scene, {
      idPrefix: this.#idPrefix,
      units,
      selectedModel,
      modelLabels: mergedModelLabels,
      selectableModels: this.#selectableModels,
      widthPx,
      includeStylesheet,
      onSelectModel: (model: string, row: CompareBoardRow) => {
        if (!canSelectRow(row)) return;
        this.dispatchEvent(
          new CustomEvent("meteo-model-select", {
            bubbles: true,
            composed: true,
            detail: { model, member: row.member },
          }),
        );
      },
    });

    this.#subtitle!.textContent = `${formatElementDayLabel(scene.dateKey)} · ${scene.rows.length} ${scene.rows.length === 1 ? "model" : "models"}${hasSelectableRow ? ` · ${BRIEFING_STRINGS.compareHint}` : ""}`;
    this.#scroll!.replaceChildren(svg);
  }
}
