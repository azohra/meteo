import { DIAL_SIZE } from "../../instruments.js";
import { dialScene } from "../../scene/index.js";
import type { FavorableDirection } from "../../instruments.js";
import type { SpeedThresholds, SpeedUnit } from "../../derive.js";
import type { Station } from "../../contract.js";
import type { StationStrings } from "../../strings.js";
import { numberAttribute } from "../lib/attributes.js";
import { MeteoStationElement } from "../lib/base.js";
import { renderScene } from "../lib/render.js";

let bezelCounter = 0;

export function dialSvg(options: {
  station: Station;
  thresholds: SpeedThresholds | undefined;
  favorableDirections?: FavorableDirection[] | undefined;
  unit: SpeedUnit;
  words: StationStrings;
  size?: number;
  calmWord?: boolean;
}): Element {
  const {
    station,
    thresholds,
    favorableDirections,
    unit,
    words,
    size = DIAL_SIZE,
    calmWord = true,
  } = options;
  return renderScene(
    dialScene({
      bezelId: `meteo-bezel-e${++bezelCounter}`,
      calmWord,
      favorableDirections,
      size,
      station,
      thresholds,
      unit,
      words,
    }),
  );
}

export class DialElement extends MeteoStationElement {
  static readonly observedAttributes = [
    "favorable-directions",
    "no-calm-word",
    "size",
    "station-id",
    "thresholds",
    "unit",
  ];

  protected override render(): void {
    const station = this.requiredStation("meteo-dial");
    const { favorableDirections, thresholds, unit, words } = this.display();
    this.replaceChildren(
      dialSvg({
        station,
        thresholds,
        favorableDirections,
        unit,
        words,
        size: numberAttribute(this.getAttribute("size")) ?? DIAL_SIZE,
        calmWord: !this.hasAttribute("no-calm-word"),
      }),
    );
  }
}
