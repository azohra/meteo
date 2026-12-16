// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { defineMeteoElements } from "../src/elements/index.js";
import type {
  StationCardElement,
  TrendChartElement,
  WindHistoryChartElement,
  WindSampleStripElement,
} from "../src/elements/index.js";
import { MINUTE_MS, iso, makePoints, okStation } from "./fixtures.js";

defineMeteoElements();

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

const slidStation = (periods: number) =>
  okStation({
    history: {
      periodMinutes: 5,
      points: makePoints(12).map((point) => ({
        ...point,
        observedAt: iso(Date.parse(point.observedAt) + periods * 5 * MINUTE_MS),
      })),
    },
  });

const mountChart = (): WindHistoryChartElement => {
  const element = document.createElement("meteo-wind-history-chart") as WindHistoryChartElement;
  element.station = okStation();
  document.body.appendChild(element);
  return element;
};

const hitOf = (element: HTMLElement): SVGRectElement =>
  element.querySelector("rect.meteo-hit") as SVGRectElement;

const readoutOf = (element: HTMLElement): HTMLOutputElement =>
  element.querySelector("output") as HTMLOutputElement;

const pointerMove = (target: Element, clientX: number, pointerType = "mouse") => {
  const event = new Event("pointermove", { bubbles: true });
  Object.defineProperty(event, "clientX", { value: clientX });
  Object.defineProperty(event, "pointerType", { value: pointerType });
  target.dispatchEvent(event);
};

const pointerLeave = (target: Element) => {
  target.dispatchEvent(new Event("pointerleave", { bubbles: true }));
};

const click = (target: Element, clientX: number) => {
  target.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX }));
};

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("meteo-wind-history-chart inspector", () => {
  it("previews on pointer move, announces nothing, and clears on leave", () => {
    mockChartBounds();
    const element = mountChart();
    const readout = readoutOf(element);
    const windowText = readout.textContent;
    expect(readout.getAttribute("aria-live")).toBe("polite");

    pointerMove(hitOf(element), 200);
    expect(readout.getAttribute("aria-live")).toBe("off");
    expect(readout.textContent).not.toBe(windowText);
    expect(readout.querySelector("strong")?.textContent).not.toContain("–");
    const cursorLine = element.querySelector(".meteo-cursor");
    const cursorDot = element.querySelector(".meteo-cursor-dot");
    expect(cursorLine).not.toBeNull();
    expect(cursorDot).not.toBeNull();
    expect(cursorLine?.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(cursorDot?.namespaceURI).toBe("http://www.w3.org/2000/svg");

    pointerLeave(hitOf(element));
    expect(readout.getAttribute("aria-live")).toBe("polite");
    expect(readout.textContent).toBe(windowText);
    expect(element.querySelector(".meteo-cursor")).toBeNull();
  });

  it("touch never previews, so a scroll stays a scroll", () => {
    mockChartBounds();
    const element = mountChart();
    const before = readoutOf(element).textContent;
    pointerMove(hitOf(element), 200, "touch");
    expect(readoutOf(element).textContent).toBe(before);
    expect(element.querySelector(".meteo-cursor")).toBeNull();
  });

  it("click pins, an identical click unpins, and the pin announces", () => {
    mockChartBounds();
    const element = mountChart();
    const readout = readoutOf(element);
    const windowText = readout.textContent;

    click(hitOf(element), 200);
    expect(readout.getAttribute("aria-live")).toBe("polite");
    const pinnedText = readout.textContent;
    expect(pinnedText).not.toBe(windowText);
    expect(element.querySelector(".meteo-cursor-dot")).not.toBeNull();

    click(hitOf(element), 200);
    expect(readout.textContent).toBe(windowText);
    expect(element.querySelector(".meteo-cursor-dot")).toBeNull();
  });

  it("a pin holds its TIMESTAMP under a sliding window and clears when the moment leaves", () => {
    mockChartBounds();
    const element = document.createElement("meteo-wind-history-chart") as WindHistoryChartElement;
    element.station = slidStation(0);
    document.body.appendChild(element);
    const readout = readoutOf(element);

    click(hitOf(element), 340);
    const pinnedMoment = readout.querySelector("strong")?.textContent;
    expect(pinnedMoment).not.toContain("–");

    element.station = slidStation(1);
    expect(readoutOf(element).querySelector("strong")?.textContent).toBe(pinnedMoment);
    expect(element.querySelector(".meteo-cursor")).not.toBeNull();

    element.station = slidStation(24);
    expect(readoutOf(element).querySelector("strong")?.textContent).toContain("–");
    expect(element.querySelector(".meteo-cursor")).toBeNull();
  });

  it("pointer chatter never re-creates the hit rect or static SVG plot, and skips redundant moves on the same sample", () => {
    mockChartBounds();
    const element = mountChart();
    const hit = hitOf(element);
    const band = element.querySelector("polygon.meteo-wind-band");
    const mean = element.querySelector(".meteo-wind-mean");

    pointerMove(hit, 200);
    const cursorLine = element.querySelector(".meteo-cursor");
    expect(cursorLine).not.toBeNull();
    /* Moving within the same nearest point keeps the exact cursor node without DOM thrashing. */
    pointerMove(hit, 201);
    expect(element.querySelector(".meteo-cursor")).toBe(cursorLine);

    for (const clientX of [100, 150, 200, 250, 300]) pointerMove(hit, clientX);
    click(hit, 220);
    expect(hitOf(element)).toBe(hit);
    expect(element.querySelector("polygon.meteo-wind-band")).toBe(band);
    expect(element.querySelector(".meteo-wind-mean")).toBe(mean);
  });
});

describe("meteo-trend-chart inspector", () => {
  it("previews and pins over the temperature series", () => {
    mockChartBounds();
    const element = document.createElement("meteo-trend-chart") as TrendChartElement;
    element.station = okStation();
    element.setAttribute("series", "temperature");
    document.body.appendChild(element);
    const readout = readoutOf(element);
    const windowText = readout.textContent;

    pointerMove(hitOf(element), 200);
    expect(readout.getAttribute("aria-live")).toBe("off");
    expect(readout.textContent).toContain("Temperature");
    expect(readout.textContent).toContain("°C");

    click(hitOf(element), 200);
    expect(readout.getAttribute("aria-live")).toBe("polite");
    pointerLeave(hitOf(element));
    expect(readout.textContent).not.toBe(windowText);
    const cursorLine = element.querySelector(".meteo-cursor");
    const cursorDot = element.querySelector(".meteo-cursor-dot");
    expect(cursorLine?.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(cursorDot?.namespaceURI).toBe("http://www.w3.org/2000/svg");
  });
});

describe("meteo-wind-sample-strip inspector", () => {
  it("previews and pins with SVG-namespaced cursor nodes", () => {
    mockChartBounds();
    const element = document.createElement("meteo-wind-sample-strip") as WindSampleStripElement;
    element.setAttribute("station-name", "Bluff Launch");
    element.samples = {
      intervalSeconds: 3,
      points: Array.from({ length: 10 }, (_, index) => ({
        observedAt: iso(Date.parse("2026-08-05T22:10:00Z") + index * 3_000),
        windMps: 4 + (index % 3),
        windDirectionDeg: 280 + index,
      })),
    };
    document.body.appendChild(element);

    pointerMove(hitOf(element), 200);
    const cursorLine = element.querySelector(".meteo-cursor");
    const cursorDot = element.querySelector(".meteo-cursor-dot");
    expect(cursorLine?.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(cursorDot?.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(readoutOf(element).getAttribute("aria-live")).toBe("off");

    click(hitOf(element), 200);
    expect(readoutOf(element).getAttribute("aria-live")).toBe("polite");

    /* Keyboard inspection on custom element charts. */
    expect(hitOf(element).getAttribute("tabindex")).toBe("0");
    hitOf(element).dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    expect(element.querySelector(".meteo-cursor")).not.toBeNull();
    hitOf(element).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(element.querySelector(".meteo-cursor")).toBeNull();
  });
});

describe("chart element lifecycle & ResizeObserver discipline", () => {
  it("keeps wrapper and ResizeObserver alive across station updates and ignores hidden zero-width ticks", () => {
    let observedCount = 0;
    let disconnectedCount = 0;
    let callback!: ResizeObserverCallback;
    class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        callback = cb;
      }
      observe() {
        observedCount += 1;
      }
      disconnect() {
        disconnectedCount += 1;
      }
      unobserve() {}
    }
    vi.stubGlobal("ResizeObserver", MockResizeObserver);

    const element = document.createElement("meteo-wind-history-chart") as WindHistoryChartElement;
    element.station = slidStation(0);
    document.body.appendChild(element);

    const wrap = element.querySelector(".meteo-wind-chart");
    expect(wrap).not.toBeNull();
    expect(observedCount).toBe(1);
    /* Hidden tab: width stays unmeasured when ResizeObserver reports 0. */
    callback([{ contentRect: { width: 0 } } as ResizeObserverEntry], {} as ResizeObserver);
    expect(element.querySelector("svg")).toBeNull();

    /* Visible tab: real width triggers chart render. */
    callback([{ contentRect: { width: 480 } } as ResizeObserverEntry], {} as ResizeObserver);
    expect(element.querySelector("svg")?.getAttribute("width")).toBe("480");

    /* Poll update keeps the same wrapper and ResizeObserver alive. */
    element.station = slidStation(1);
    expect(element.querySelector(".meteo-wind-chart")).toBe(wrap);
    expect(observedCount).toBe(1);
    expect(disconnectedCount).toBe(0);

    /* Switching away to a hidden tab (0 px) never shrinks or clears the chart. */
    callback([{ contentRect: { width: 0 } } as ResizeObserverEntry], {} as ResizeObserver);
    expect(element.querySelector("svg")?.getAttribute("width")).toBe("480");

    vi.unstubAllGlobals();
  });

  it("reads synchronous clientWidth when > 0 before the first ResizeObserver tick", () => {
    class SilentResizeObserver {
      observe() {}
      disconnect() {}
      unobserve() {}
    }
    vi.stubGlobal("ResizeObserver", SilentResizeObserver);
    const clientWidthSpy = vi
      .spyOn(HTMLElement.prototype, "clientWidth", "get")
      .mockReturnValue(512);

    const element = document.createElement("meteo-wind-history-chart") as WindHistoryChartElement;
    element.station = okStation();
    document.body.appendChild(element);

    expect(element.querySelector("svg")?.getAttribute("width")).toBe("512");
    clientWidthSpy.mockRestore();
    vi.unstubAllGlobals();
  });

  it("recovers synchronously when a hidden element becomes visible before ResizeObserver ticks", () => {
    class SilentResizeObserver {
      observe() {}
      disconnect() {}
      unobserve() {}
    }
    vi.stubGlobal("ResizeObserver", SilentResizeObserver);
    let fakeWidth = 0;
    const clientWidthSpy = vi
      .spyOn(HTMLElement.prototype, "clientWidth", "get")
      .mockImplementation(() => fakeWidth);

    const element = document.createElement("meteo-wind-history-chart") as WindHistoryChartElement;
    element.station = slidStation(0);
    document.body.appendChild(element);
    expect(element.querySelector("svg")).toBeNull();

    /* Tab becomes visible and receives a fresh station update before ResizeObserver fires. */
    fakeWidth = 540;
    element.station = slidStation(1);
    expect(element.querySelector("svg")?.getAttribute("width")).toBe("540");

    clientWidthSpy.mockRestore();
    vi.unstubAllGlobals();
  });

  it("StationCardElement reuses child instrument and chart instances across poll ticks", () => {
    mockChartBounds();
    const card = document.createElement("meteo-station-card") as StationCardElement;
    card.station = slidStation(0);
    document.body.appendChild(card);

    const instrument = card.querySelector("meteo-current-conditions");
    const chart = card.querySelector("meteo-wind-history-chart") as WindHistoryChartElement;
    expect(instrument).not.toBeNull();
    expect(chart).not.toBeNull();

    click(hitOf(chart), 340);
    const pinnedMoment = readoutOf(chart).querySelector("strong")?.textContent;
    expect(pinnedMoment).not.toContain("–");

    card.station = slidStation(1);
    expect(card.querySelector("meteo-current-conditions")).toBe(instrument);
    expect(card.querySelector("meteo-wind-history-chart")).toBe(chart);
    /* Reusing the chart element keeps the pinned cursor alive across poll ticks! */
    expect(readoutOf(chart).querySelector("strong")?.textContent).toBe(pinnedMoment);
  });
});
