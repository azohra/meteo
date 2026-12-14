import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseSiteForecast } from "../src/contract.js";
import { p50, usableLiftTopM } from "../src/derive/index.js";

const fixture = parseSiteForecast(
  JSON.parse(readFileSync(join(__dirname, "pipeline-parity.json"), "utf-8")),
);

describe("parameterized usable-lift top", () => {
  it("never exceeds boundaryLayerTopM or cloudBaseM across pipeline-parity.json and solves the exact analytical crossing", () => {
    expect(fixture).not.toBeNull();
    const { site, hours } = fixture!;
    expect(hours).toHaveLength(15);
    let nonNull = 0;
    for (const hour of hours) {
      const blTop = p50(hour.derived.boundaryLayerTopM);
      const cloudBase = p50(hour.derived.cloudBaseM)!;
      const wStar = p50(hour.derived.thermalVelocityMps)!;
      const rederived = usableLiftTopM({
        modelElevationM: site.modelElevationM,
        boundaryLayerTopM: blTop,
        thermalVelocityMps: wStar,
        cloudBaseM: cloudBase,
        levels: hour.levels.map((level) => ({ heightM: p50(level.heightM)! })),
      });
      const published = p50(hour.derived.usableLiftTopM);
      if (published === null) {
        expect(rederived, hour.validAt).toBeNull();
      } else {
        expect(rederived, hour.validAt).not.toBeNull();
        expect(rederived!, hour.validAt).toBeLessThanOrEqual(blTop!);
        expect(rederived!, hour.validAt).toBeLessThanOrEqual(cloudBase);
        expect(rederived!, hour.validAt).toBeGreaterThan(site.modelElevationM);
        if (hour.validAt === "2026-08-08T16:00:00Z") {
          // Exact analytical crossing below BL top for marginal w* = 1.06 m/s (no coarse-grid lag).
          expect(rederived!).toBeCloseTo(1497.0838, 3);
          expect(rederived!).toBeLessThan(blTop!);
        } else {
          // Strong afternoon thermals (0.8 * w* >= 1.0 m/s) cap cleanly at min(cloudBaseM, boundaryLayerTopM).
          expect(rederived!, hour.validAt).toBeCloseTo(Math.min(cloudBase, blTop!), 6);
        }
        nonNull += 1;
      }
    }
    expect(nonNull).toBe(10);
  });

  it("never exceeds boundaryLayerTopM and is invariant to coarse pressure-level discretization", () => {
    const baseInputs = {
      modelElevationM: 1200,
      boundaryLayerTopM: 1700, // shallow 500 m mountain BL
      thermalVelocityMps: 0.9, // core peaks ~1.83 m/s, BL top = 0.72 m/s < 1.0 m/s
      cloudBaseM: 3500,
    };
    const noLevels = usableLiftTopM({ ...baseInputs, levels: [] });
    const coarseLevels = usableLiftTopM({
      ...baseInputs,
      levels: [{ heightM: 1500 }, { heightM: 3000 }],
    });
    const denseLevels = usableLiftTopM({
      ...baseInputs,
      levels: Array.from({ length: 20 }, (_, i) => ({ heightM: 1225 + i * 25 })),
    });
    expect(noLevels).not.toBeNull();
    expect(coarseLevels).toBe(noLevels);
    expect(denseLevels).toBe(noLevels);
    expect(noLevels!).toBeGreaterThan(1200 + 0.3125 * 500);
    expect(noLevels!).toBeLessThan(1700);

    // Even with very strong W* = 4 m/s and high cloud base, usableLiftTopM never exceeds boundaryLayerTopM.
    const strong = usableLiftTopM({
      modelElevationM: 1200,
      boundaryLayerTopM: 2400,
      thermalVelocityMps: 4.0,
      cloudBaseM: 5000,
      levels: [{ heightM: 1500 }, { heightM: 4500 }],
    });
    expect(strong).toBe(2400);
  });

  it("caps at cloudBaseM when the updraft core still beats sink rate at cloud base", () => {
    const capped = usableLiftTopM({
      modelElevationM: 1000,
      boundaryLayerTopM: 3500,
      thermalVelocityMps: 2.5,
      cloudBaseM: 2200,
      levels: [{ heightM: 1800 }, { heightM: 2400 }, { heightM: 3200 }],
    });
    expect(capped).toBe(2200);
  });

  it("checks updraft falloff before exiting on level.heightM >= cloudBaseM", () => {
    // At 3800 m (z/depth = 1.4), updraft is negative, so crossing 1.0 m/s
    // happens well below cloudBaseM = 3400 m.
    const top = usableLiftTopM({
      modelElevationM: 1000,
      boundaryLayerTopM: 3000,
      thermalVelocityMps: 1.5,
      cloudBaseM: 3400,
      levels: [{ heightM: 2200 }, { heightM: 3800 }],
    });
    expect(top).not.toBeNull();
    expect(top!).toBeLessThan(3400);
    expect(top!).toBeGreaterThan(2200);
  });

  it("handles empty levels honestly via the analytical core profile rather than jumping to full BL top", () => {
    // Marginal w* = 0.6: peak core (~1.22 m/s) beats 1.0 m/s, but BL-top core
    // (0.8 * 0.6 = 0.48 m/s) does NOT beat 1.0 m/s.
    const marginal = usableLiftTopM({
      modelElevationM: 1000,
      boundaryLayerTopM: 3000,
      thermalVelocityMps: 0.6,
      cloudBaseM: 4000,
      levels: [],
    });
    expect(marginal).not.toBeNull();
    expect(marginal!).toBeGreaterThan(1000 + 0.3125 * 2000);
    expect(marginal!).toBeLessThan(3000);

    // Strong w* = 1.5: BL-top core (1.2 m/s) beats 1.0 m/s all the way to BL top.
    const strong = usableLiftTopM({
      modelElevationM: 1000,
      boundaryLayerTopM: 3000,
      thermalVelocityMps: 1.5,
      cloudBaseM: 4000,
      levels: [],
    });
    expect(strong).toBe(3000);
  });

  it("guards equal consecutive updraft speeds against NaN", () => {
    // Construct a level whose updraft equals previousUpdraftMps (1.97 * w*) and sinkRateMps.
    const wStar = 1.0;
    const sinkRateMps = 1.97 * wStar;
    const top = usableLiftTopM(
      {
        modelElevationM: 0,
        boundaryLayerTopM: 1000,
        thermalVelocityMps: wStar,
        cloudBaseM: 2000,
        // At z = 0.453, 4 * z^(1/3) * (1 - 0.8*z) ≈ 1.97 -> updraft ≈ previousUpdraftMps.
        levels: [{ heightM: 453.26836 }],
      },
      sinkRateMps,
    );
    expect(top).not.toBeNull();
    expect(Number.isFinite(top!)).toBe(true);
  });

  it("moves monotonically with the sink rate — a floatier glider climbs higher", () => {
    const { site, hours } = fixture!;
    const hour = hours.find((entry) => p50(entry.derived.usableLiftTopM) !== null)!;
    const inputs = {
      modelElevationM: site.modelElevationM,
      boundaryLayerTopM: p50(hour.derived.boundaryLayerTopM),
      thermalVelocityMps: p50(hour.derived.thermalVelocityMps)!,
      cloudBaseM: p50(hour.derived.cloudBaseM)!,
      levels: hour.levels.map((level) => ({ heightM: p50(level.heightM)! })),
    };
    const floaty = usableLiftTopM(inputs, 0.7)!;
    const standard = usableLiftTopM(inputs, 1.0)!;
    const sinky = usableLiftTopM(inputs, 1.6)!;
    expect(floaty).toBeGreaterThanOrEqual(standard);
    expect(standard).toBeGreaterThanOrEqual(sinky);
  });

  it("returns null when the strongest core cannot beat the sink rate", () => {
    const { site, hours } = fixture!;
    const hour = hours.find((entry) => p50(entry.derived.usableLiftTopM) !== null)!;
    const inputs = {
      modelElevationM: site.modelElevationM,
      boundaryLayerTopM: p50(hour.derived.boundaryLayerTopM),
      thermalVelocityMps: p50(hour.derived.thermalVelocityMps)!,
      cloudBaseM: p50(hour.derived.cloudBaseM)!,
      levels: hour.levels.map((level) => ({ heightM: p50(level.heightM)! })),
    };
    expect(usableLiftTopM(inputs, inputs.thermalVelocityMps * 2.02 + 0.01)).toBeNull();
    expect(usableLiftTopM({ ...inputs, boundaryLayerTopM: null })).toBeNull();
  });
});
