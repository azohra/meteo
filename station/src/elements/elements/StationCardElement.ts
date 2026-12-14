import { freshness, stationFreshnessThresholds } from "../../derive.js";
import { mergeStringOverrides, resolveStrings } from "../../strings.js";
import {
  STATION_CARD_CLASS,
  cardHeaderNode,
  cardPartFavorableDirections,
  cardPartThresholds,
  cardPartWiringError,
  summaryNode,
} from "../../scene/index.js";
import type { FavorableDirection } from "../../instruments.js";
import type { FormatTime, StationStringOverrides } from "../../strings.js";
import type { FreshnessStatus, SpeedThresholds, SpeedUnit } from "../../derive.js";
import type { Station } from "../../contract.js";
import { MeteoElement, MeteoStationElement } from "../lib/base.js";
import { provideContext, requestContext } from "../lib/context.js";
import type { ContextProvision } from "../lib/context.js";
import { h } from "../lib/h.js";
import { renderOptional, renderScene } from "../lib/render.js";
import {
  numberAttribute,
  parseArcsAttribute,
  parseThresholdsAttribute,
  unitAttribute,
} from "../lib/attributes.js";
import { subscribeTicker } from "../../client/ticker.js";
import type { CurrentConditionsElement } from "./CurrentConditionsElement.js";
import type { WindHistoryChartElement } from "./WindHistoryChartElement.js";

const STATION_CARD_CONTEXT_KEY = "meteo-station-card";

type StationCardContextValue = {
  station: Station;
  servedAt: string | null;
  receivedAtMs: number | null;
  thresholds: SpeedThresholds | undefined;
  favorableDirections: FavorableDirection[] | undefined;
  unit: SpeedUnit;
  strings: StationStringOverrides | undefined;
  formatTime: FormatTime;
};

export class StationCardElement extends MeteoStationElement {
  static readonly observedAttributes = [
    "compose",
    "favorable-directions",
    "received-at-ms",
    "served-at",
    "station-id",
    "thresholds",
    "unit",
  ];

  #listeners = new Set<() => void>();
  #article: HTMLElement | null = null;

  protected override connected(): void {
    this.addCleanup(
      provideContext<StationCardContextValue>(this, STATION_CARD_CONTEXT_KEY, {
        getValue: () => this.#value(),
        subscribe: (listener) => {
          this.#listeners.add(listener);
          return () => this.#listeners.delete(listener);
        },
      }),
    );
  }

  #value(): StationCardContextValue {
    const station = this.requiredStation("meteo-station-card");
    const { favorableDirections, formatTime, strings, thresholds, unit } = this.display();
    return {
      station,
      servedAt: this.servedAtValue(),
      receivedAtMs: this.receivedAtMsValue(),
      thresholds,
      favorableDirections,
      unit,
      strings,
      formatTime,
    };
  }

  protected override render(): void {
    const value = this.#value();
    if (this.#article == null) {
      const authoredText = [...this.childNodes].some(
        (node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? "").trim() !== "",
      );
      const composing = this.hasAttribute("compose") || this.children.length > 0 || authoredText;
      const article = h("article", {
        class: STATION_CARD_CLASS,
        "data-status": value.station.status,
      });
      if (composing) {
        article.append(...this.childNodes);
      } else {
        article.append(
          document.createElement("meteo-station-card-header"),
          document.createElement("meteo-station-card-instrument"),
          document.createElement("meteo-station-card-chart"),
          document.createElement("meteo-station-card-summary"),
        );
      }
      this.#article = article;
      this.replaceChildren(article);
    } else {
      this.#article.setAttribute("data-status", value.station.status);
    }
    for (const listener of [...this.#listeners]) listener();
  }
}

abstract class StationCardPartElement extends MeteoElement {
  #context: ContextProvision<StationCardContextValue> | null = null;
  #strings: StationStringOverrides | undefined;
  #formatTime: FormatTime | undefined;
  protected abstract readonly partName: string;

  constructor() {
    super();
    for (const name of ["strings", "formatTime"]) this.upgradeProperty(name);
  }

  get strings(): StationStringOverrides | undefined {
    return this.#strings;
  }
  set strings(value: StationStringOverrides | undefined) {
    this.#strings = value;
    this.requestRender();
  }

  get formatTime(): FormatTime | undefined {
    return this.#formatTime;
  }
  set formatTime(value: FormatTime | undefined) {
    this.#formatTime = value;
    this.requestRender();
  }

  protected override connected(): void {
    this.#context = requestContext<StationCardContextValue>(this, STATION_CARD_CONTEXT_KEY);
    if (this.#context == null) {
      throw new Error(
        cardPartWiringError(`<meteo-station-card-${this.partName}>`, "<meteo-station-card>"),
      );
    }
    this.addCleanup(this.#context.subscribe(() => this.requestRender()));
    this.addCleanup(() => {
      this.#context = null;
    });
  }

  protected card(): StationCardContextValue {
    const context = this.#context;
    if (context == null) {
      throw new Error(
        `<meteo-station-card-${this.partName}> must render inside <meteo-station-card> — ` +
          "the provider carries the station, clocks, and display settings.",
      );
    }
    const value = context.getValue();
    return {
      ...value,
      strings: mergeStringOverrides(value.strings, this.#strings),
      formatTime: this.#formatTime ?? value.formatTime,
    };
  }
}

export class StationCardHeaderElement extends StationCardPartElement {
  protected override readonly partName = "header";

  protected override connected(): void {
    super.connected();
    this.addCleanup(subscribeTicker(() => this.requestRender()));
  }

  protected override render(): void {
    const { station, servedAt, receivedAtMs, strings } = this.card();
    const words = resolveStrings(strings);
    const observedAt = station.reading?.observedAt ?? null;
    const status: FreshnessStatus | null =
      observedAt == null || servedAt == null || receivedAtMs == null
        ? null
        : freshness(
            { observedAt, servedAt, receivedAtMs, nowMs: Date.now() },
            stationFreshnessThresholds(station),
          );

    this.replaceChildren(renderScene(cardHeaderNode(station, status, words)));
  }
}

export class StationCardInstrumentElement extends StationCardPartElement {
  static readonly observedAttributes = ["favorable-directions", "thresholds", "unit"];
  protected override readonly partName = "instrument";
  #child: CurrentConditionsElement | null = null;
  #thresholds: SpeedThresholds | null | undefined = undefined;
  #thresholdsSet = false;
  #favorableDirections: FavorableDirection[] | null | undefined = undefined;
  #favorableDirectionsSet = false;

  constructor() {
    super();
    for (const name of ["thresholds", "favorableDirections"]) this.upgradeProperty(name);
  }

  get thresholds(): SpeedThresholds | null | undefined {
    return this.#thresholds;
  }
  set thresholds(value: SpeedThresholds | null | undefined) {
    this.#thresholds = value;
    this.#thresholdsSet = value !== undefined;
    this.requestRender();
  }

  get favorableDirections(): FavorableDirection[] | null | undefined {
    return this.#favorableDirections;
  }
  set favorableDirections(value: FavorableDirection[] | null | undefined) {
    this.#favorableDirections = value;
    this.#favorableDirectionsSet = value !== undefined;
    this.requestRender();
  }

  protected override render(): void {
    const context = this.card();
    const mount = this.#child == null || this.#child.parentElement !== this;
    const child = mount
      ? (document.createElement("meteo-current-conditions") as CurrentConditionsElement)
      : (this.#child as CurrentConditionsElement);
    this.#child = child;

    const nextThresholds = cardPartThresholds(
      this.#thresholdsSet
        ? this.#thresholds
        : parseThresholdsAttribute(this.getAttribute("thresholds")),
      context.thresholds,
    );
    const nextFavorable = cardPartFavorableDirections(
      this.#favorableDirectionsSet
        ? this.#favorableDirections
        : parseArcsAttribute(this.getAttribute("favorable-directions")),
      context.favorableDirections,
    );
    const nextUnit = unitAttribute(this.getAttribute("unit")) ?? context.unit;

    if (mount || child.strings !== context.strings) child.strings = context.strings;
    if (mount || child.thresholds !== nextThresholds) child.thresholds = nextThresholds;
    if (mount || child.favorableDirections !== nextFavorable) {
      child.favorableDirections = nextFavorable;
    }
    if (mount || child.formatTime !== context.formatTime) child.formatTime = context.formatTime;
    if (mount || child.servedAt !== null) child.servedAt = null;
    if (mount || child.receivedAtMs !== null) child.receivedAtMs = null;
    if (child.getAttribute("unit") !== nextUnit) child.setAttribute("unit", nextUnit);
    if (mount || child.station !== context.station) child.station = context.station;

    if (mount) this.replaceChildren(child);
  }
}

export class StationCardChartElement extends StationCardPartElement {
  static readonly observedAttributes = [
    "compare-offset-days",
    "favorable-directions",
    "night-shading",
    "plot-height",
    "thresholds",
    "unit",
    "window-hours",
  ];
  protected override readonly partName = "chart";
  #child: WindHistoryChartElement | null = null;
  #thresholds: SpeedThresholds | null | undefined = undefined;
  #thresholdsSet = false;
  #favorableDirections: FavorableDirection[] | null | undefined = undefined;
  #favorableDirectionsSet = false;

  constructor() {
    super();
    for (const name of ["thresholds", "favorableDirections"]) this.upgradeProperty(name);
  }

  get thresholds(): SpeedThresholds | null | undefined {
    return this.#thresholds;
  }
  set thresholds(value: SpeedThresholds | null | undefined) {
    this.#thresholds = value;
    this.#thresholdsSet = value !== undefined;
    this.requestRender();
  }

  get favorableDirections(): FavorableDirection[] | null | undefined {
    return this.#favorableDirections;
  }
  set favorableDirections(value: FavorableDirection[] | null | undefined) {
    this.#favorableDirections = value;
    this.#favorableDirectionsSet = value !== undefined;
    this.requestRender();
  }

  protected override render(): void {
    const context = this.card();
    const mount = this.#child == null || this.#child.parentElement !== this;
    const child = mount
      ? (document.createElement("meteo-wind-history-chart") as WindHistoryChartElement)
      : (this.#child as WindHistoryChartElement);
    this.#child = child;

    const nextThresholds = cardPartThresholds(
      this.#thresholdsSet
        ? this.#thresholds
        : parseThresholdsAttribute(this.getAttribute("thresholds")),
      context.thresholds,
    );
    const nextFavorable = cardPartFavorableDirections(
      this.#favorableDirectionsSet
        ? this.#favorableDirections
        : parseArcsAttribute(this.getAttribute("favorable-directions")),
      context.favorableDirections,
    );
    const nextUnit = unitAttribute(this.getAttribute("unit")) ?? context.unit;

    if (mount || child.strings !== context.strings) child.strings = context.strings;
    if (mount || child.thresholds !== nextThresholds) child.thresholds = nextThresholds;
    if (mount || child.favorableDirections !== nextFavorable) {
      child.favorableDirections = nextFavorable;
    }
    if (mount || child.formatTime !== context.formatTime) child.formatTime = context.formatTime;
    if (child.getAttribute("unit") !== nextUnit) child.setAttribute("unit", nextUnit);
    const syncNumberAttr = (attrName: string) => {
      const value = numberAttribute(this.getAttribute(attrName));
      if (value != null) {
        const next = String(value);
        if (child.getAttribute(attrName) !== next) child.setAttribute(attrName, next);
      } else {
        child.removeAttribute(attrName);
      }
    };
    syncNumberAttr("plot-height");
    syncNumberAttr("window-hours");
    syncNumberAttr("compare-offset-days");
    if (this.hasAttribute("night-shading")) {
      if (!child.hasAttribute("night-shading")) child.setAttribute("night-shading", "");
    } else {
      child.removeAttribute("night-shading");
    }
    if (mount || child.station !== context.station) child.station = context.station;

    if (mount) this.replaceChildren(child);
  }
}

export class StationCardSummaryElement extends StationCardPartElement {
  protected override readonly partName = "summary";

  protected override render(): void {
    const context = this.card();
    const words = resolveStrings(context.strings);
    this.replaceChildren(
      ...renderOptional(summaryNode(context.station, context.unit, words, context.formatTime)),
    );
  }
}
