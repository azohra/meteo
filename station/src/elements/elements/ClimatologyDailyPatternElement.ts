import {
  CLIMATOLOGY_PATTERN_CLASS,
  hasClimatology,
  climatologyPatternScene,
} from "../../scene/index.js";
import type { StationClimatology } from "../../contract-climatology.js";
import { MeteoStationElement } from "../lib/base.js";
import { ChartWidthObserver } from "../lib/chart-width.js";
import { h } from "../lib/h.js";
import { renderChildren } from "../lib/render.js";
import { numberAttribute, parseMonthsAttribute } from "../lib/attributes.js";

let hatchCounter = 0;

export class ClimatologyDailyPatternElement extends MeteoStationElement {
  static readonly observedAttributes = [
    "favorable-directions",
    "months",
    "plot-height",
    "station-name",
    "thresholds",
    "unit",
  ];

  #document: StationClimatology | null | undefined;
  readonly #widthObserver = new ChartWidthObserver(() => this.requestRender());
  #wrap: HTMLElement | null = null;

  constructor() {
    super();
    for (const name of ["document"]) this.upgradeProperty(name);
  }

  get document(): StationClimatology | null | undefined {
    return this.#document;
  }
  set document(value: StationClimatology | null | undefined) {
    this.#document = value;
    this.requestRender();
  }

  protected override disconnected(): void {
    this.#widthObserver.disconnect();
    this.#wrap = null;
  }

  protected override render(): void {
    const { favorableDirections, thresholds, unit, words } = this.display();
    if (!hasClimatology(this.#document)) {
      this.#widthObserver.disconnect();
      this.#wrap = null;
      this.replaceChildren(
        ...renderChildren(
          climatologyPatternScene({
            document: this.#document,
            hatchId: "",
            plotHeight: undefined,
            stationName: undefined,
            thresholds: undefined,
            unit,
            width: 0,
            words,
          }),
        ),
      );
      return;
    }

    let wrap = this.#wrap;
    if (wrap == null || wrap.parentElement !== this) {
      wrap = h("div", { class: CLIMATOLOGY_PATTERN_CLASS });
      this.#wrap = wrap;
      this.replaceChildren(wrap);
    }
    const width = this.#widthObserver.observe(wrap);
    if (width == null) return;

    const scene = climatologyPatternScene({
      document: this.#document,
      favorableDirections,
      filters: { months: parseMonthsAttribute(this.getAttribute("months")) },
      hatchId: `meteo-climatology-hatch-e${++hatchCounter}`,
      plotHeight: numberAttribute(this.getAttribute("plot-height")),
      stationName: this.getAttribute("station-name") ?? undefined,
      thresholds,
      unit,
      width,
      words,
    });
    wrap.replaceChildren(...renderChildren(scene));
  }
}
