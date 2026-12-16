// @vitest-environment jsdom
import { fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WindHistoryChart } from "../src/react/index.js";
import { chartFrame, chartScales, defaultStrings } from "../src/index.js";
import { gradedMeanTrace } from "../src/scene/wind-plot.js";
import { MINUTE_MS, iso, makePoints, okStation } from "./fixtures.js";

const isoTime = (date: Date) => date.toISOString();

const mockChartBounds = () =>
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    bottom: 180,
    right: 360,
    width: 360,
    height: 180,
    toJSON: () => ({}),
  } as DOMRect);

const slidPoints = (periods: number) =>
  makePoints(12).map((point) => ({
    ...point,
    observedAt: iso(Date.parse(point.observedAt) + periods * 5 * MINUTE_MS),
  }));

afterEach(() => {
  vi.restoreAllMocks();
});

describe("WindHistoryChart", () => {
  it("draws band, single mean polyline, vanes, and ticks without thresholds", () => {
    const { container } = render(<WindHistoryChart station={okStation()} />);
    expect(container.querySelector("polygon.meteo-wind-band")).not.toBeNull();
    expect(container.querySelector("polyline.meteo-wind-mean")).not.toBeNull();
    expect(container.querySelector(".meteo-wind-mean-segment")).toBeNull();
    expect(container.querySelector(".meteo-wind-zone")).toBeNull();
    expect(container.querySelectorAll(".meteo-wind-vane").length).toBeGreaterThan(0);
    expect(container.querySelectorAll(".meteo-tick").length).toBe(4);
  });

  it("grades the mean into grouped band paths, tints band zones, and labels threshold guides", () => {
    const { container } = render(
      <WindHistoryChart station={okStation()} thresholds={{ unit: "kmh", values: [12, 20] }} />,
    );
    expect(container.querySelector("polyline.meteo-wind-mean")).toBeNull();
    const bandPaths = Array.from(container.querySelectorAll("path.meteo-wind-mean-segment"));
    expect(bandPaths.map((el) => el.getAttribute("class"))).toEqual([
      "meteo-wind-mean-segment meteo-band-0",
      "meteo-wind-mean-segment meteo-band-1",
      "meteo-wind-mean-segment meteo-band-2",
    ]);
    for (const path of bandPaths) {
      const d = path.getAttribute("d") ?? "";
      expect(d).toMatch(/^M \S+ \S+ L \S+ \S+/);
    }
    expect(container.querySelectorAll(".meteo-wind-threshold").length).toBe(2);
    expect(container.querySelector(".meteo-wind-threshold.meteo-band-1")).not.toBeNull();
    expect(container.querySelector(".meteo-wind-threshold-label.meteo-band-2")?.textContent).toBe(
      "20",
    );
    expect(container.querySelectorAll(".meteo-wind-zone").length).toBe(3);
    expect(container.querySelector(".meteo-wind-zone.meteo-band-0")).not.toBeNull();
    expect(container.querySelector(".meteo-wind-zone.meteo-band-2")).not.toBeNull();
  });

  it("bounds gradedMeanTrace to at most one path per speed band even at 4,000 points and chains consecutive segments", () => {
    const dense = makePoints(4_000, (point, index) => ({
      ...point,
      windAvgMps: 1 + ((index % 50) / 50) * 14,
    }));
    const frame = chartFrame(960);
    const scales = chartScales(dense, frame);
    const boundsMps = [3, 6, 9, 12];
    const nodes = gradedMeanTrace(dense, scales, boundsMps);

    expect(nodes.length).toBeLessThanOrEqual(5);
    expect(nodes.length).toBe(5);
    expect(nodes.map((node) => (typeof node === "object" && node ? node.key : null))).toEqual([
      "band-0",
      "band-1",
      "band-2",
      "band-3",
      "band-4",
    ]);
    for (const node of nodes) {
      if (typeof node !== "object" || node == null) throw new Error("expected path node");
      expect(node.tag).toBe("path");
      const d = String(node.attrs?.d ?? "");
      /* Consecutive segments within a band extend via L without repeating M,
       * while each cycle through higher bands starts a fresh M subpath. */
      const moveCount = (d.match(/\bM /g) ?? []).length;
      const lineCount = (d.match(/\bL /g) ?? []).length;
      expect(moveCount).toBeGreaterThan(1);
      expect(lineCount).toBeGreaterThan(moveCount);
    }
  });

  it("keeps the static scene and static SVG nodes intact across pointer hover updates", () => {
    mockChartBounds();
    const formatSpy = vi.fn((date: Date) => date.toISOString());
    const { container } = render(
      <WindHistoryChart
        formatTime={formatSpy}
        station={okStation()}
        thresholds={{ unit: "kmh", values: [12, 20] }}
      />,
    );

    const bandBefore = container.querySelector("polygon.meteo-wind-band");
    const meanPathBefore = container.querySelector("path.meteo-wind-mean-segment.meteo-band-0");
    const hitBefore = container.querySelector(".meteo-hit") as SVGRectElement;
    expect(bandBefore).not.toBeNull();
    expect(meanPathBefore).not.toBeNull();

    /* Initial render formats axis ticks + idle readout range; hover must only format the single hovered point. */
    formatSpy.mockClear();
    fireEvent.pointerMove(hitBefore, { clientX: 120, pointerType: "mouse" });
    expect(formatSpy).toHaveBeenCalledTimes(1);
    expect(container.querySelector(".meteo-cursor")).not.toBeNull();

    fireEvent.pointerMove(hitBefore, { clientX: 240, pointerType: "mouse" });
    expect(formatSpy).toHaveBeenCalledTimes(2);

    fireEvent.pointerLeave(hitBefore);
    expect(container.querySelector(".meteo-cursor")).toBeNull();

    expect(container.querySelector("polygon.meteo-wind-band")).toBe(bandBefore);
    expect(container.querySelector("path.meteo-wind-mean-segment.meteo-band-0")).toBe(
      meanPathBefore,
    );
    expect(container.querySelector(".meteo-hit")).toBe(hitBefore);
  });

  it("rounds the axis in the DISPLAY unit and prints declared threshold numbers", () => {
    const { container } = render(
      <WindHistoryChart
        station={okStation()}
        thresholds={{ unit: "kmh", values: [12, 20] }}
        unit="kt"
      />,
    );
    const gridLabels = Array.from(container.querySelectorAll(".meteo-grid-label")).map(
      (label) => label.textContent,
    );
    expect(gridLabels).toEqual(["0", "8", "15"]);
    expect(container.querySelector(".meteo-wind-threshold-label.meteo-band-2")?.textContent).toBe(
      "11",
    );

    const { container: knotsDeclared } = render(
      <WindHistoryChart
        station={okStation()}
        thresholds={{ unit: "kt", values: [7.5] }}
        unit="kt"
      />,
    );
    expect(
      knotsDeclared.querySelector(".meteo-wind-threshold-label.meteo-band-1")?.textContent,
    ).toBe("7.5");
  });

  it("drops the band when any point lacks the gust-lull pair", () => {
    const station = okStation({
      history: {
        periodMinutes: 5,
        points: makePoints(12, (point, index) =>
          index === 4 ? { ...point, windGustMps: null } : point,
        ),
      },
    });
    const { container } = render(<WindHistoryChart station={station} />);
    expect(container.querySelector("polygon.meteo-wind-band")).toBeNull();
    expect(container.querySelector("polyline.meteo-wind-mean")).not.toBeNull();
  });

  it("says calm in words and dashes the vane row", () => {
    const station = okStation({
      history: {
        periodMinutes: 5,
        points: makePoints(12, (point) => ({
          ...point,
          windAvgMps: 0,
          windGustMps: 0,
          windLullMps: 0,
          windDirectionDeg: null,
        })),
      },
    });
    const { container } = render(<WindHistoryChart station={station} />);
    expect(container.querySelector(".meteo-wind-calm-note")?.textContent).toBe(
      defaultStrings.calmHistory,
    );
    expect(container.querySelectorAll(".meteo-wind-vane").length).toBe(0);
    expect(container.querySelectorAll(".meteo-wind-vane-calm").length).toBeGreaterThan(0);
  });

  it("hatches dropout gaps found against the declared period", () => {
    const points = makePoints(12).filter((_, index) => index < 4 || index > 7);
    const station = okStation({ history: { periodMinutes: 5, points } });
    const { container } = render(<WindHistoryChart station={station} />);
    expect(container.querySelectorAll("rect.meteo-wind-gap").length).toBe(1);
  });

  it("renders nothing when the station declares no history, a note when history is thin", () => {
    const undeclared = okStation({
      capabilities: { gustLull: true, temperature: true, conditions: false, history: false },
      history: null,
    });
    const { container: empty } = render(<WindHistoryChart station={undeclared} />);
    expect(empty.firstChild).toBeNull();

    const thin = okStation({ history: { periodMinutes: 5, points: makePoints(1) } });
    const { container: note } = render(<WindHistoryChart station={thin} />);
    expect(note.querySelector(".meteo-wind-chart-na")?.textContent).toBe(defaultStrings.noHistory);
  });

  it("labels the readout live region and keeps it quiet only while previewing", () => {
    const { container } = render(<WindHistoryChart station={okStation()} />);
    const readout = container.querySelector("output.meteo-wind-chart-readout");
    expect(readout?.getAttribute("aria-label")).toBe(defaultStrings.aria.readout(okStation().name));
    expect(readout?.getAttribute("aria-live")).toBe("polite");
  });

  it("pins by timestamp so a sliding window keeps the same moment, then clears when it leaves", () => {
    mockChartBounds();
    const BASE_MS = Date.parse(makePoints(12)[11]!.observedAt);
    const { container, rerender } = render(
      <WindHistoryChart formatTime={isoTime} station={okStation()} />,
    );
    const hit = container.querySelector(".meteo-hit") as SVGRectElement;
    fireEvent.click(hit, { clientX: 354 });
    const readout = () => container.querySelector(".meteo-wind-chart-readout");
    expect(readout()?.querySelector("strong")?.textContent).toBe(isoTime(new Date(BASE_MS)));
    expect(readout()?.textContent).toContain(`${defaultStrings.avgLabel} 21`);

    const slid = okStation({ history: { periodMinutes: 5, points: slidPoints(1) } });
    rerender(<WindHistoryChart formatTime={isoTime} station={slid} />);
    expect(readout()?.querySelector("strong")?.textContent).toBe(isoTime(new Date(BASE_MS)));
    expect(readout()?.textContent).toContain(`${defaultStrings.avgLabel} 20`);

    const gone = okStation({ history: { periodMinutes: 5, points: slidPoints(20) } });
    rerender(<WindHistoryChart formatTime={isoTime} station={gone} />);
    expect(readout()?.textContent).toContain(defaultStrings.inspectHint);
  });

  it("reads calm below the WMO threshold and an em dash for a blowing vaneless sample", () => {
    mockChartBounds();
    const calmish = okStation({
      history: {
        periodMinutes: 5,
        points: makePoints(12, (point) => ({
          ...point,
          windAvgMps: 1 / 3.6,
          windGustMps: 1.4 / 3.6,
          windLullMps: 0.5 / 3.6,
          windDirectionDeg: 45,
        })),
      },
    });
    const { container } = render(<WindHistoryChart formatTime={isoTime} station={calmish} />);
    fireEvent.click(container.querySelector(".meteo-hit") as SVGRectElement, { clientX: 354 });
    expect(container.querySelector(".meteo-wind-chart-readout")?.textContent).toContain(
      defaultStrings.calm,
    );

    const vaneless = okStation({
      history: {
        periodMinutes: 5,
        points: makePoints(12, (point) => ({ ...point, windDirectionDeg: null })),
      },
    });
    const { container: dashed } = render(
      <WindHistoryChart formatTime={isoTime} station={vaneless} />,
    );
    fireEvent.click(dashed.querySelector(".meteo-hit") as SVGRectElement, { clientX: 354 });
    const text = dashed.querySelector(".meteo-wind-chart-readout")?.textContent ?? "";
    expect(text).not.toContain(defaultStrings.calm);
    expect(text.trim().endsWith("—")).toBe(true);
  });

  it("honours an explicit plotHeight without forking the frame's row math", () => {
    const { container: standard } = render(<WindHistoryChart station={okStation()} />);
    expect(standard.querySelector(".meteo-wind-chart-svg")?.getAttribute("height")).toBe("150");

    const { container: tall } = render(<WindHistoryChart plotHeight={160} station={okStation()} />);
    expect(tall.querySelector(".meteo-wind-chart-svg")?.getAttribute("height")).toBe("234");
  });

  it("keeps vane guide lines above compass labels, reserves right gutter, drops crowded penultimate vanes, and haloes/flips threshold labels", () => {
    /* Non-uniform trailing bin that would crowd the penultimate vane/label without spacing checks. */
    const base = makePoints(13);
    const crowdedPoints = [
      ...base.slice(0, 12),
      {
        ...base[11]!,
        observedAt: iso(Date.parse(base[11]!.observedAt) + 30_000),
      },
    ];
    const station = okStation({ history: { periodMinutes: 5, points: crowdedPoints } });
    const { container } = render(
      <WindHistoryChart station={station} thresholds={{ unit: "kmh", values: [12, 20, 25] }} />,
    );

    /* Rightmost vane label stays >= 14px inside the 360px SVG viewBox so 3-letter compass labels never clip. */
    const vaneLabels = Array.from(container.querySelectorAll(".meteo-wind-vane-label"));
    const xs = vaneLabels.map((el) => Number(el.getAttribute("x")));
    expect(xs.length).toBeGreaterThan(0);
    expect(xs[xs.length - 1]).toBeLessThanOrEqual(346);
    for (let i = 1; i < xs.length; i += 1) {
      expect((xs[i] as number) - (xs[i - 1] as number)).toBeGreaterThanOrEqual(29.5);
    }

    /* Guide lines stop at plotBottom (86 at fallback 360px width), never cutting through compass letters (98). */
    for (const guide of Array.from(container.querySelectorAll(".meteo-wind-guide"))) {
      expect(Number(guide.getAttribute("y2"))).toBe(86);
    }

    /* Threshold labels have halo pills, stay inside the plot top (never clipped at scaleMax), and never collide vertically. */
    const pills = container.querySelectorAll(".meteo-wind-threshold-pill");
    const threshLabels = Array.from(container.querySelectorAll(".meteo-wind-threshold-label"));
    expect(pills.length).toBe(threshLabels.length);
    const ys = threshLabels.map((el) => Number(el.getAttribute("y")));
    for (const y of ys) {
      expect(y).toBeGreaterThanOrEqual(18);
      expect(y).toBeLessThanOrEqual(84);
    }
    for (let i = 1; i < ys.length; i += 1) {
      expect((ys[i] as number) - (ys[i - 1] as number)).toBeGreaterThanOrEqual(11.5);
    }
  });

  it("supports keyboard inspection with ArrowLeft, ArrowRight, Home, End, and Escape", () => {
    const station = okStation();
    const points = station.history!.points;
    const { container } = render(<WindHistoryChart formatTime={isoTime} station={station} />);
    const hit = container.querySelector(".meteo-hit") as SVGRectElement;
    expect(hit.getAttribute("tabindex")).toBe("0");

    const strong = () => container.querySelector(".meteo-wind-chart-readout strong")?.textContent;
    fireEvent.keyDown(hit, { key: "ArrowLeft" });
    expect(strong()).toBe(isoTime(new Date(points[points.length - 1]!.observedAt)));

    fireEvent.keyDown(hit, { key: "ArrowLeft" });
    expect(strong()).toBe(isoTime(new Date(points[points.length - 2]!.observedAt)));

    fireEvent.keyDown(hit, { key: "Home" });
    expect(strong()).toBe(isoTime(new Date(points[0]!.observedAt)));

    fireEvent.keyDown(hit, { key: "End" });
    expect(strong()).toBe(isoTime(new Date(points[points.length - 1]!.observedAt)));

    fireEvent.keyDown(hit, { key: "Escape" });
    expect(container.querySelector(".meteo-wind-chart-readout")?.textContent).toContain(
      defaultStrings.inspectHint,
    );
  });
});
