import {
  WIND_CHART_CLASS,
  readoutAriaLive,
  windChartGate,
  windChartScene,
} from "../../scene/index.js";
import type { FavorableDirection } from "../../instruments.js";
import type { FormatTime, StationStrings } from "../../strings.js";
import type { History } from "../../contract.js";
import type { SpeedThresholds, SpeedUnit } from "../../derive.js";
import type { WindChartScene } from "../../scene/index.js";
import { numberAttribute } from "../lib/attributes.js";
import { MeteoStationElement } from "../lib/base.js";
import { ChartWidthObserver } from "../lib/chart-width.js";
import { readoutSpan } from "../lib/fragments.js";
import { PinnedCursor } from "../lib/pinned-cursor.js";
import { h } from "../lib/h.js";
import { renderChildren, renderScene } from "../lib/render.js";

let hatchCounter = 0;

export class WindHistoryChartElement extends MeteoStationElement {
  static readonly observedAttributes = [
    "compare-offset-days",
    "favorable-directions",
    "night-shading",
    "plot-height",
    "station-id",
    "thresholds",
    "unit",
    "window-hours",
  ];

  readonly #widthObserver = new ChartWidthObserver(() => this.requestRender());
  #scene: WindChartScene | null = null;
  #readout: HTMLElement | null = null;
  #wrap: HTMLElement | null = null;
  readonly #cursor = new PinnedCursor({
    scene: () => this.#scene,
    svg: () => this.#wrap?.querySelector("svg") ?? null,
    onChange: () => this.#updateCursor(),
  });

  protected override disconnected(): void {
    this.#widthObserver.disconnect();
    this.#wrap = null;
  }

  protected override render(): void {
    const station = this.requiredStation("meteo-wind-history-chart");
    const { favorableDirections, formatTime, thresholds, unit, words } = this.display();

    const gate = windChartGate(station, words);
    if (gate.kind !== "draw") {
      this.#widthObserver.disconnect();
      this.#wrap = null;
      this.#scene = null;
      this.#readout = null;
      if (gate.kind === "hidden") {
        this.replaceChildren();
      } else {
        this.replaceChildren(h("div", { class: gate.className, role: "note" }, gate.text));
      }
      return;
    }

    let wrap = this.#wrap;
    if (wrap == null || wrap.parentElement !== this) {
      wrap = h("div", { class: WIND_CHART_CLASS });
      this.#wrap = wrap;
      this.replaceChildren(wrap);
    }
    const width = this.#widthObserver.observe(wrap);
    if (width == null) return;

    this.#buildChart(
      wrap,
      gate.history,
      thresholds,
      favorableDirections,
      unit,
      words,
      formatTime,
      width,
      station.name,
      this.hasAttribute("night-shading")
        ? { latitude: station.latitude, longitude: station.longitude }
        : null,
    );
  }

  #buildChart(
    wrap: HTMLElement,
    history: History,
    thresholds: SpeedThresholds | undefined,
    favorableDirections: FavorableDirection[] | undefined,
    unit: SpeedUnit,
    words: StationStrings,
    formatTime: FormatTime,
    width: number,
    stationName: string,
    night: { latitude: number | null; longitude: number | null } | null,
  ): void {
    const scene = windChartScene({
      compareOffsetDays: numberAttribute(this.getAttribute("compare-offset-days")),
      favorableDirections,
      formatTime,
      night,
      hatchId: `meteo-hatch-e${++hatchCounter}`,
      history,
      plotHeight: numberAttribute(this.getAttribute("plot-height")),
      stationName,
      thresholds,
      unit,
      width,
      windowHours: numberAttribute(this.getAttribute("window-hours")),
      words,
    });
    this.#scene = scene;

    const readout = h("output", {
      "aria-label": scene.readout.ariaLabel,
      class: scene.readout.className,
    });
    this.#readout = readout;

    wrap.replaceChildren(readout, this.#drawSvg());
    this.#updateCursor();
  }

  #drawSvg(): Element {
    const scene = this.#scene;
    if (scene == null) throw new Error("meteo-wind-history-chart: no scene to draw");
    return renderScene(
      scene.draw([], {
        onClick: (event: Event) => this.#cursor.handleClick(event as MouseEvent),
        onKeyDown: (event: Event) => this.#cursor.handleKeyDown(event as KeyboardEvent),
        onPointerLeave: () => this.#cursor.handlePointerLeave(),
        onPointerMove: (event: Event) => this.#cursor.handlePointerMove(event as PointerEvent),
        tabindex: 0,
      }),
    );
  }

  #updateCursor(): void {
    const scene = this.#scene;
    const readout = this.#readout;
    const wrap = this.#wrap;
    if (scene == null || readout == null || wrap == null) return;
    const inspection = scene.inspect(this.#cursor.activeIndex());

    readout.setAttribute("aria-live", readoutAriaLive(this.#cursor.previewIndex));
    readout.replaceChildren(
      h("strong", null, inspection.readout.strong),
      readoutSpan(inspection.readout.span),
    );
    /* The cursor splices in above the hit area, which must keep its
       identity across a gesture — replacing it would drop the pointer. */
    const svg = wrap.querySelector("svg");
    const hit = svg?.querySelector(".meteo-hit") ?? null;
    if (svg == null) return;
    for (const mark of [...svg.querySelectorAll(".meteo-cursor, .meteo-cursor-dot")]) mark.remove();
    for (const node of renderChildren(inspection.cursor, true)) {
      svg.insertBefore(node as Node, hit);
    }
  }
}
