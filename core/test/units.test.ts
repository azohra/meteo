import { describe, expect, it } from "vitest";
import {
  KMH_PER_MPS,
  KT_PER_MPS,
  MPH_PER_MPS,
  convertSpeed,
  isSpeedUnit,
  kmhToMps,
  plausibleWindMps,
  speedToMps,
  speedUnitLabel,
} from "../src/units.js";

describe("kmhToMps", () => {
  it("converts km/h to m/s", () => {
    expect(kmhToMps(36)).toBeCloseTo(10, 12);
    expect(kmhToMps(0)).toBe(0);
  });
});

describe("SpeedUnit conversions", () => {
  it("converts between m/s and every canonical speed unit with exact factors", () => {
    expect(convertSpeed(10, "kmh")).toBeCloseTo(10 * KMH_PER_MPS, 12);
    expect(convertSpeed(10, "kt")).toBeCloseTo(10 * KT_PER_MPS, 12);
    expect(convertSpeed(10, "mph")).toBeCloseTo(10 * MPH_PER_MPS, 12);
    expect(convertSpeed(10, "mps")).toBe(10);

    for (const unit of ["kmh", "kt", "mph", "mps"] as const) {
      expect(speedToMps(convertSpeed(12.34, unit), unit)).toBeCloseTo(12.34, 12);
    }
    expect(speedUnitLabel("kmh")).toBe("km/h");
    expect(speedUnitLabel("kt")).toBe("kt");
    expect(speedUnitLabel("mph")).toBe("mph");
    expect(speedUnitLabel("mps")).toBe("m/s");
    expect(isSpeedUnit("kt")).toBe(true);
    expect(isSpeedUnit("knots")).toBe(false);
  });
});

describe("plausibleWindMps", () => {
  it("passes the plausible range through unchanged, bounds included", () => {
    expect(plausibleWindMps(0, "adapter")).toBe(0);
    expect(plausibleWindMps(37.2, "adapter")).toBe(37.2);
    expect(plausibleWindMps(140, "adapter")).toBe(140);
  });

  it("refuses an implausible or non-finite speed and names the subject", () => {
    expect(() => plausibleWindMps(-0.1, "the records road")).toThrowError(
      "the records road returned an invalid wind speed",
    );
    expect(() => plausibleWindMps(140.1, "the records road")).toThrowError(
      "the records road returned an invalid wind speed",
    );
    expect(() => plausibleWindMps(Number.NaN, "the records road")).toThrowError(
      "the records road returned an invalid wind speed",
    );
    expect(() => plausibleWindMps(Number.POSITIVE_INFINITY, "the records road")).toThrowError(
      "the records road returned an invalid wind speed",
    );
    expect(() => plausibleWindMps(Number.NEGATIVE_INFINITY, "the records road")).toThrowError(
      "the records road returned an invalid wind speed",
    );
  });
});
