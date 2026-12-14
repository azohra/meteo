import { resolveStation } from "../../display.js";
import {
  SAMPLE_STRIP_CLASS,
  readoutAriaLive,
  sampleStripGate,
  sampleStripScene,
} from "../../scene/index.js";
import type { FavorableDirection } from "../../instruments.js";
import type { FormatTime, StationStrings } from "../../strings.js";
import type { LiveSamples } from "../../contract.js";
import type { SpeedUnit } from "../../derive.js";
import type { SampleStripScene } from "../../scene/index.js";
import { numberAttribute } from "../lib/attributes.js";
import { MeteoStationElement } from "../lib/base.js";
import { ChartWidthObserver } from "../lib/chart-width.js";
import { readoutSpan } from "../lib/fragments.js";
import { h } from "../lib/h.js";
import { PinnedCursor } from "../lib/pinned-cursor.js";
import { renderChildren, renderScene } from "../lib/render.js";

export class WindSampleStripElement extends MeteoStationElement {
  static readonly observedAttributes = [
    "favorable-directions",
    "plot-height",
    "station-id",
    "station-name",
    "unit",
  ];

  #samples: LiveSamples | null | undefined;
  readonly #widthObserver = new ChartWidthObserver(() => this.requestRender());
  #scene: SampleStripScene | null = null;
  #readout: HTMLElement | null = null;
  #wrap: HTMLElement | null = null;
  readonly #cursor = new PinnedCursor({
    scene: () => this.#scene,
    svg: () => this.#wrap?.querySelector("svg") ?? null,
    onChange: () => this.#updateCursor(),
  });

  constructor() {
    super();
    this.upgradeProperty("samples");
  }

  get samples(): LiveSamples | null | undefined {
    return this.#samples;
  }
  set samples(value: LiveSamples | null | undefined) {
    this.#samples = value;
    this.requestRender();
  }

  protected override disconnected(): void {
    this.#widthObserver.disconnect();
    this.#wrap = null;
  }

  protected override render(): void {
    const station =
      this.station ??
      (this.#samples === undefined
        ? (resolveStation(
            this.ambient()?.feed ?? null,
            this.getAttribute("station-id") ?? undefined,
          ) ?? undefined)
        : undefined);
    const samples =
      this.#samples !== undefined
        ? this.#samples
        : station?.status === "ok"
          ? (station.samples ?? null)
          : null;
    const stationName = this.getAttribute("station-name") ?? station?.name ?? "";
    const { favorableDirections, formatTime, unit, words } = this.display();

    const gate = sampleStripGate(samples, words);
    if (gate.kind === "note") {
      this.#widthObserver.disconnect();
      this.#wrap = null;
      this.#scene = null;
      this.#readout = null;
      this.replaceChildren(h("div", { class: gate.className, role: "note" }, gate.text));
      return;
    }

    let wrap = this.#wrap;
    if (wrap == null || wrap.parentElement !== this) {
      wrap = h("div", { class: SAMPLE_STRIP_CLASS });
      this.#wrap = wrap;
      this.replaceChildren(wrap);
    }
    const width = this.#widthObserver.observe(wrap);
    if (width == null) return;

    this.#buildStrip(
      wrap,
      gate.samples,
      favorableDirections,
      unit,
      words,
      formatTime,
      width,
      stationName,
    );
  }

  #buildStrip(
    wrap: HTMLElement,
    samples: LiveSamples,
    favorableDirections: FavorableDirection[] | undefined,
    unit: SpeedUnit,
    words: StationStrings,
    formatTime: FormatTime,
    width: number,
    stationName: string,
  ): void {
    const scene = sampleStripScene({
      favorableDirections,
      formatTime,
      plotHeight: numberAttribute(this.getAttribute("plot-height")),
      samples,
      stationName,
      unit,
      width,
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
    if (scene == null) throw new Error("meteo-wind-sample-strip: no scene to draw");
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
    const svg = wrap.querySelector("svg");
    const hit = svg?.querySelector(".meteo-hit") ?? null;
    if (svg == null) return;
    for (const mark of [...svg.querySelectorAll(".meteo-cursor, .meteo-cursor-dot")]) mark.remove();
    for (const node of renderChildren(inspection.cursor, true)) {
      svg.insertBefore(node as Node, hit);
    }
  }
}
