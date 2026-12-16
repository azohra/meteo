import { describe, expect, it } from "vitest";
import { bandPath, curvedPath, pathYAtX, type PlotPoint } from "../src/scene/index.js";
import { short } from "../src/scene/path.js";

const point = (x: number, y: number): PlotPoint => ({ x, y });

describe("pathYAtX", () => {
  it("passes through every knot the serializer draws through", () => {
    const points = [point(0, 10), point(10, 40), point(20, 20), point(30, 35)];
    for (const knot of points) {
      expect(pathYAtX(points, knot.x)).toBeCloseTo(knot.y, 6);
    }
  });

  it("reproduces a straight line exactly — Catmull-Rom is linear-precise on collinear points", () => {
    const points = [point(0, 0), point(10, 20), point(20, 40), point(30, 60)];
    for (const x of [3.5, 12.25, 17, 29.9]) {
      expect(pathYAtX(points, x)).toBeCloseTo(2 * x, 4);
    }
  });

  it("a two-point run answers with the straight segment the serializer draws", () => {
    expect(pathYAtX([point(0, 0), point(10, 30)], 5)).toBeCloseTo(15, 6);
    // The serializer agrees: two points emit an L command, not a cubic.
    expect(curvedPath([point(0, 0), point(10, 30)])).toBe("M0,0 L10,30");
  });

  it("nulls split runs like pointPath: a gap answers null, the next run still answers", () => {
    const points = [point(0, 0), point(10, 20), null, point(30, 5), point(40, 15)];
    expect(pathYAtX(points, 5)).not.toBeNull();
    expect(pathYAtX(points, 20)).toBeNull();
    expect(pathYAtX(points, 35)).toBeCloseTo(10, 6);
  });

  it("answers null outside every run and on degenerate inputs", () => {
    const points = [point(10, 5), point(20, 8)];
    expect(pathYAtX(points, 9.99)).toBeNull();
    expect(pathYAtX(points, 20.01)).toBeNull();
    expect(pathYAtX([], 5)).toBeNull();
    expect(pathYAtX([point(5, 5)], 5)).toBeNull();
  });

  it("uses Fritsch-Carlson monotone cubics so step transitions never overshoot [0, 100]", () => {
    const step = [point(0, 0), point(10, 0), point(20, 100), point(30, 100)];
    for (let x = 0; x <= 30; x += 0.5) {
      const y = pathYAtX(step, x)!;
      expect(y).toBeGreaterThanOrEqual(-1e-9);
      expect(y).toBeLessThanOrEqual(100 + 1e-9);
    }
    // Flat intervals remain strictly flat with zero Gibbs ringing.
    expect(pathYAtX(step, 5)).toBeCloseTo(0, 9);
    expect(pathYAtX(step, 25)).toBeCloseTo(100, 9);
  });

  it("stays monotone across irregular x spacing (hourly core + 3-hourly tail)", () => {
    const irregular = [point(0, 10), point(1, 12), point(2, 20), point(5, 50), point(8, 80)];
    let previous = pathYAtX(irregular, 0)!;
    for (let x = 0.25; x <= 8; x += 0.25) {
      const current = pathYAtX(irregular, x)!;
      expect(current).toBeGreaterThanOrEqual(previous - 1e-9);
      previous = current;
    }
  });

  it("keeps bandPath lower edges from crossing the upper edge on sharp ramps", () => {
    const upper = [point(0, 10), point(10, 10), point(20, 80), point(30, 80)];
    const lower = [point(0, 10), point(10, 10), point(20, 90), point(30, 90)];
    const d = bandPath(upper.map((pt, index) => ({ x: pt.x, yHigh: pt.y, yLow: lower[index]!.y })));
    expect(d).toContain("M0,10");
    expect(d).toContain("Z");
    // Upper edge <= lower edge at every sampled x (in SVG y-down coordinates).
    for (let x = 0; x <= 30; x += 1) {
      expect(pathYAtX(upper, x)!).toBeLessThanOrEqual(pathYAtX(lower, x)! + 1e-9);
    }
  });
});

describe("short", () => {
  it("rounds to two decimals and normalizes -0 to 0", () => {
    expect(short(12.345)).toBe(12.35);
    expect(short(12.344)).toBe(12.34);
    expect(short(-4.126)).toBe(-4.13);
    expect(Object.is(short(-0.001), 0)).toBe(true);
    expect(Object.is(short(-0), 0)).toBe(true);
  });
});
