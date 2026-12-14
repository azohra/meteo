import { describe, expect, it } from "vitest";
import {
  DIAL_SIZE,
  defaultFormatTime,
  defaultStrings,
  dialScene,
  renderSceneToMarkup,
  renderSceneToSvgString,
  windChartScene,
} from "../src/index.js";
import { el } from "../src/scene/node.js";
import { okStation } from "./fixtures.js";

describe("scene static serializer", () => {
  it("escapes text and attributes, drops event handlers, and formats camelCase styles", () => {
    const node = el(
      "g",
      {
        "aria-label": 'Wind <10 & "calm"',
        class: "meteo-test",
        hidden: false,
        disabled: true,
        onClick: () => {},
      },
      {
        tag: "text",
        attrs: { x: 10, y: 20 },
        style: { fontSize: "12px", "--custom-token": "#fff" },
        children: ["A < B & C > D"],
      },
    );
    const markup = renderSceneToMarkup(node);
    expect(markup).toBe(
      '<g aria-label="Wind &lt;10 &amp; &quot;calm&quot;" class="meteo-test" disabled="">' +
        '<text x="10" y="20" style="font-size:12px;--custom-token:#fff">A &lt; B &amp; C &gt; D</text>' +
        "</g>",
    );
  });

  it("serializes dialScene and windChartScene to self-contained XML/SVG strings", () => {
    const station = okStation();
    const dial = renderSceneToSvgString(
      dialScene({
        bezelId: "bezel-1",
        calmWord: false,
        size: DIAL_SIZE,
        station,
        thresholds: { unit: "kmh", values: [12, 20, 28] },
        unit: "kmh",
        words: defaultStrings,
      }),
      { includeXmlns: true, attrs: { x: 12, y: 24 } },
    );
    expect(dial).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(dial).toContain('x="12" y="24"');
    expect(dial).toContain('class="meteo-wind-dial"');
    expect(dial).toContain('id="bezel-1"');

    if (station.status !== "ok" || station.history == null) throw new Error("expected history");
    const chart = renderSceneToSvgString(
      windChartScene({
        compareOffsetDays: undefined,
        formatTime: defaultFormatTime,
        hatchId: "hatch-1",
        history: station.history,
        plotHeight: 116,
        stationName: station.name,
        thresholds: { unit: "kmh", values: [12, 20, 28] },
        unit: "kmh",
        width: 524,
        windowHours: undefined,
        words: defaultStrings,
      }).draw([], {}),
      { attrs: { x: 340, y: 116 } },
    );
    expect(chart).toContain('class="meteo-wind-chart-svg"');
    expect(chart).toContain('x="340" y="116"');
    expect(chart).toContain("meteo-wind-mean-segment");
    expect(chart).toContain("meteo-wind-vane");
    expect(chart).not.toContain("onClick");
  });
});
