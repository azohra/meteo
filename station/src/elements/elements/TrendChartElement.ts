import { requireResolved } from "../../display.js";
import { TREND_CLASS, readoutAriaLive, trendGate, trendScene } from "../../scene/index.js";
import type { FormatTime, StationStrings } from "../../strings.js";
import type { History } from "../../contract.js";
import type { TrendSeries } from "../../geometry.js";
import type { TrendScene } from "../../scene/index.js";
import { ELEMENTS_AMBIENT_HINT } from "../lib/ambient.js";
import { MeteoStationElement } from "../lib/base.js";
import { ChartWidthObserver } from "../lib/chart-width.js";
import { h } from "../lib/h.js";
import { renderChildren, renderScene } from "../lib/render.js";
import { PinnedCursor } from "../lib/pinned-cursor.js";

export class TrendChartElement extends MeteoStationElement {
  static readonly observedAttributes = ["series", "station-id"];

  readonly #widthObserver = new ChartWidthObserver(() => this.requestRender());
  #scene: TrendScene | null = null;
  #readout: HTMLElement | null = null;
  #wrap: HTMLElement | null = null;
  #svg: SVGElement | null = null;
  #hit: Element | null = null;
  #cursorNodes: Node[] = [];
  readonly #cursor = new PinnedCursor({
    scene: () => this.#scene,
    svg: () => this.#svg,
    onChange: () => this.#updateCursor(),
  });

  protected override disconnected(): void {
    this.#widthObserver.disconnect();
    this.#wrap = null;
    this.#svg = null;
    this.#hit = null;
    this.#cursorNodes = [];
  }

  protected override render(): void {
    const station = this.requiredStation("meteo-trend-chart");
    const series = requireResolved(
      "meteo-trend-chart",
      "series",
      this.getAttribute("series") === "temperature" || this.getAttribute("series") === "pressure"
        ? (this.getAttribute("series") as TrendSeries)
        : null,
      ELEMENTS_AMBIENT_HINT,
    );
    const { formatTime, words } = this.display();

    const gate = trendGate(station, series, words);
    if (gate.kind !== "draw") {
      this.#widthObserver.disconnect();
      this.#wrap = null;
      this.#scene = null;
      this.#readout = null;
      this.#svg = null;
      this.#hit = null;
      this.#cursorNodes = [];
      if (gate.kind === "hidden") {
        this.replaceChildren();
      } else {
        this.replaceChildren(h("div", { class: gate.className, role: "note" }, gate.text));
      }
      return;
    }

    let wrap = this.#wrap;
    if (wrap == null || wrap.parentElement !== this) {
      wrap = h("div", { class: TREND_CLASS });
      this.#wrap = wrap;
      this.replaceChildren(wrap);
    }
    const width = this.#widthObserver.observe(wrap);
    if (width == null) return;

    this.#buildTrend(wrap, gate.history, series, words, formatTime, width, station.name);
  }

  #buildTrend(
    wrap: HTMLElement,
    history: History,
    series: TrendSeries,
    words: StationStrings,
    formatTime: FormatTime,
    width: number,
    stationName: string,
  ): void {
    const scene = trendScene({ formatTime, history, series, stationName, width, words });
    this.#scene = scene;

    const readout = h("output", {
      "aria-label": scene.readout.ariaLabel,
      class: scene.readout.className,
    });
    this.#readout = readout;

    const svg = this.#drawSvg() as SVGElement;
    this.#svg = svg;
    this.#hit = svg.querySelector(".meteo-hit");
    this.#cursorNodes = [];

    wrap.replaceChildren(readout, svg);
    this.#updateCursor();
  }

  #drawSvg(): Element {
    const scene = this.#scene;
    if (scene == null) throw new Error("meteo-trend-chart: no scene to draw");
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
    const svg = this.#svg;
    if (scene == null || readout == null || svg == null) return;
    const inspection = scene.inspect(this.#cursor.activeIndex());

    readout.setAttribute("aria-live", readoutAriaLive(this.#cursor.previewIndex));
    readout.replaceChildren(
      h("strong", null, inspection.readout.strong),
      h("span", null, inspection.readout.span),
    );
    /* The cursor splices in above the hit area, which must keep its
       identity across a gesture — replacing it would drop the pointer. */
    for (const mark of this.#cursorNodes) mark.parentNode?.removeChild(mark);
    const nextCursor: Node[] = [];
    for (const node of renderChildren(inspection.cursor, true)) {
      const domNode = node as Node;
      svg.insertBefore(domNode, this.#hit);
      nextCursor.push(domNode);
    }
    this.#cursorNodes = nextCursor;
  }
}
