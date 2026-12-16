import { describe, expect, it } from "vitest";
import { buildSampledFieldContour, sampledFieldPaths } from "../src/scene/index.js";

const frame = { floorM: 0, topM: 100, plotLeft: 0, plotTop: 0, plotBottom: 100, plotWidth: 100 };
const ramp = [
  { altitudeM: 0, value: 0 },
  { altitudeM: 100, value: 10 },
];

function xs(path: string): number[] {
  return [...path.matchAll(/[ML]([-\d.]+) [-\d.]+/g)].map((match) => Number(match[1]));
}

function ys(path: string): number[] {
  return [...path.matchAll(/[ML][-\d.]+ ([-\d.]+)/g)].map((match) => Number(match[1]));
}

describe("sampledFieldPaths iso-bands", () => {
  it("places the class boundary at the exact threshold crossing", () => {
    const paths = sampledFieldPaths({
      ...frame,
      banding: { breakpoints: [5], classNames: ["low", "high"] },
      nodesByHour: [ramp, ramp],
    });
    expect(Math.max(...ys(paths["high"]))).toBe(50);
    expect(paths["high"]).toBe("M0 0L100 0L100 50L0 50L0 0Z");
  });

  it("pairs the bottom band with the domain outline for even-odd fill", () => {
    const paths = sampledFieldPaths({
      ...frame,
      banding: { breakpoints: [5], classNames: ["low", "high"] },
      nodesByHour: [ramp, ramp],
    });
    expect(paths["low"].match(/M/g)).toHaveLength(2);
    expect(paths["low"]).toContain(paths["high"]);
  });

  it("leaves null regions out of the domain — nodes starting above the floor", () => {
    const lifted = [
      { altitudeM: 50, value: 0 },
      { altitudeM: 100, value: 10 },
    ];
    const paths = sampledFieldPaths({
      ...frame,
      banding: { breakpoints: [], classNames: ["all"] },
      nodesByHour: [lifted, lifted],
    });
    expect(Math.max(...ys(paths["all"]))).toBeLessThanOrEqual(51.6);
    expect(Math.max(...ys(paths["all"]))).toBeGreaterThanOrEqual(48.4);
  });

  it("rejects a banding whose classNames do not cover every interval", () => {
    expect(() =>
      sampledFieldPaths({
        ...frame,
        banding: { breakpoints: [5], classNames: ["only-one"] },
        nodesByHour: [ramp],
      }),
    ).toThrow(/classNames/);
  });

  it("places exact piecewise-linear time crossings on the H+1 time-kink grid", () => {
    const lowHour = [
      { altitudeM: 0, value: 0 },
      { altitudeM: 100, value: 0 },
    ];
    const highHour = [
      { altitudeM: 0, value: 10 },
      { altitudeM: 100, value: 10 },
    ];
    const contour = buildSampledFieldContour({
      banding: { breakpoints: [2.5], classNames: ["low", "high"] },
      nodesByHour: [lowHour, highHour],
      floorM: 0,
      topM: 100,
      rows: 10,
    });
    expect(contour.columns).toBe(3);

    const paths = sampledFieldPaths({
      ...frame,
      banding: { breakpoints: [2.5], classNames: ["low", "high"] },
      nodesByHour: [lowHour, highHour],
    });
    // Hour centres sit at x=25 (value 0) and x=75 (value 10); value 2.5 crosses at exact x=37.5.
    expect(Math.min(...xs(paths["high"]))).toBe(37.5);
    expect(Math.max(...xs(paths["high"]))).toBe(100);
  });

  it("terminates null-hour transitions cleanly at the hour boundary without overlap", () => {
    const filled = [
      { altitudeM: 0, value: 5 },
      { altitudeM: 100, value: 5 },
    ];
    const leftPaths = sampledFieldPaths({
      ...frame,
      banding: { breakpoints: [], classNames: ["present"] },
      nodesByHour: [filled, []],
    });
    const rightPaths = sampledFieldPaths({
      ...frame,
      banding: { breakpoints: [], classNames: ["present"] },
      nodesByHour: [[], filled],
    });
    expect(Math.min(...xs(leftPaths["present"]))).toBe(0);
    expect(Math.max(...xs(leftPaths["present"]))).toBe(50);
    expect(Math.min(...xs(rightPaths["present"]))).toBe(50);
    expect(Math.max(...xs(rightPaths["present"]))).toBe(100);
  });

  it("closes every ring cleanly on exact lattice threshold ties and saddles", () => {
    const contour = buildSampledFieldContour({
      banding: { breakpoints: [5], classNames: ["low", "high"] },
      nodesByHour: [
        [
          { altitudeM: 0, value: 10 },
          { altitudeM: 50, value: 5 },
          { altitudeM: 100, value: 0 },
        ],
        [
          { altitudeM: 0, value: 0 },
          { altitudeM: 50, value: 5 },
          { altitudeM: 100, value: 10 },
        ],
        [
          { altitudeM: 0, value: 10 },
          { altitudeM: 50, value: 5 },
          { altitudeM: 100, value: 0 },
        ],
      ],
      floorM: 0,
      topM: 100,
      rows: 20,
    });
    for (const rings of Object.values(contour.ringSetsByClass)) {
      expect(rings.length).toBeGreaterThan(0);
      for (const ring of rings) {
        expect(ring.length).toBeGreaterThanOrEqual(4);
        expect(ring[0][0]).toBeCloseTo(ring[ring.length - 1][0], 5);
        expect(ring[0][1]).toBeCloseTo(ring[ring.length - 1][1], 5);
      }
    }
  });
});
