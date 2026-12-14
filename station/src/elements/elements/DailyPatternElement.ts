import { DAILY_PATTERN_DEFAULT_SLOT_MINUTES } from "../../geometry.js";
import { resolveStation } from "../../display.js";
import {
  DAILY_PATTERN_CLASS,
  dailyPatternGate,
  dailyPatternScene,
  dailyPatternSource,
} from "../../scene/index.js";
import type { FavorableDirection } from "../../instruments.js";
import type { HistoryPoint } from "../../contract.js";
import type { SpeedThresholds, SpeedUnit } from "../../derive.js";
import type { StationStrings } from "../../strings.js";
import { numberAttribute } from "../lib/attributes.js";
import { MeteoStationElement } from "../lib/base.js";
import { ChartWidthObserver } from "../lib/chart-width.js";
import { h } from "../lib/h.js";
import { renderChildren } from "../lib/render.js";

let hatchCounter = 0;

export class DailyPatternElement extends MeteoStationElement {
  static readonly observedAttributes = [
    "favorable-directions",
    "plot-height",
    "slot-minutes",
    "station-id",
    "thresholds",
    "unit",
    "utc-offset-minutes",
  ];

  #points: HistoryPoint[] | undefined;
  readonly #widthObserver = new ChartWidthObserver(() => this.requestRender());
  #wrap: HTMLElement | null = null;

  constructor() {
    super();
    this.upgradeProperty("points");
  }

  get points(): HistoryPoint[] | undefined {
    return this.#points;
  }
  set points(value: HistoryPoint[] | undefined) {
    this.#points = value;
    this.requestRender();
  }

  protected override disconnected(): void {
    this.#widthObserver.disconnect();
    this.#wrap = null;
  }

  protected override render(): void {
    const station =
      this.station ??
      (this.#points == null
        ? (resolveStation(
            this.ambient()?.feed ?? null,
            this.getAttribute("station-id") ?? undefined,
          ) ?? undefined)
        : undefined);
    const { favorableDirections, thresholds, unit, words } = this.display();
    const { source, periodMinutes } = dailyPatternSource(this.#points, station);

    const gate = dailyPatternGate(source, words);
    if (gate.kind === "note") {
      this.#widthObserver.disconnect();
      this.#wrap = null;
      this.replaceChildren(h("div", { class: gate.className, role: "note" }, gate.text));
      return;
    }

    let wrap = this.#wrap;
    if (wrap == null || wrap.parentElement !== this) {
      wrap = h("div", { class: DAILY_PATTERN_CLASS });
      this.#wrap = wrap;
      this.replaceChildren(wrap);
    }
    const width = this.#widthObserver.observe(wrap);
    if (width == null) return;

    this.#buildChart(
      wrap,
      source,
      periodMinutes,
      thresholds,
      favorableDirections,
      unit,
      words,
      width,
      station?.name,
    );
  }

  #buildChart(
    wrap: HTMLElement,
    points: HistoryPoint[],
    periodMinutes: number | null,
    thresholds: SpeedThresholds | undefined,
    favorableDirections: FavorableDirection[] | undefined,
    unit: SpeedUnit,
    words: StationStrings,
    width: number,
    stationName: string | undefined,
  ): void {
    const scene = dailyPatternScene({
      favorableDirections,
      hatchId: `meteo-daily-pattern-hatch-e${++hatchCounter}`,
      periodMinutes,
      plotHeight: numberAttribute(this.getAttribute("plot-height")),
      points,
      slotMinutes:
        numberAttribute(this.getAttribute("slot-minutes")) ?? DAILY_PATTERN_DEFAULT_SLOT_MINUTES,
      stationName,
      thresholds,
      unit,
      utcOffsetMinutes: numberAttribute(this.getAttribute("utc-offset-minutes")) ?? 0,
      width,
      words,
    });
    wrap.replaceChildren(...renderChildren(scene));
  }
}
