import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseSiteForecast } from "../src/contract.js";
import { p50, usableLiftTopM } from "../src/derive/index.js";

const fixture = parseSiteForecast(
  JSON.parse(readFileSync(join(__dirname, "pipeline-parity.json"), "utf-8")),
);

describe("parameterized usable-lift top", () => {
  it("reproduces published values on well-behaved hours and catches updraft falloff before cloud base", () => {
    expect(fixture).not.toBeNull();
    const { site, hours } = fixture!;
    expect(hours).toHaveLength(15);
    let nonNull = 0;
    for (const hour of hours) {
      const rederived = usableLiftTopM({
        modelElevationM: site.modelElevationM,
        boundaryLayerTopM: p50(hour.derived.boundaryLayerTopM),
        thermalVelocityMps: p50(hour.derived.thermalVelocityMps)!,
        cloudBaseM: p50(hour.derived.cloudBaseM)!,
        levels: hour.levels.map((level) => ({ heightM: p50(level.heightM)! })),
      });
      const published = p50(hour.derived.usableLiftTopM);
      if (published === null) {
        expect(rederived, hour.validAt).toBeNull();
      } else if (hour.validAt === "2026-08-08T21:00:00Z") {
        // Legacy fixture exited early on level.heightM >= cloudBaseM (4407.8 >= 4173.5)
        // before noticing the core updraft fell below 1.0 m/s at 4045.86 m.
        expect(rederived!).toBeCloseTo(4045.8630023845326, 6);
        expect(rederived!).toBeLessThan(p50(hour.derived.cloudBaseM)!);
        nonNull += 1;
      } else {
        expect(rederived, hour.validAt).not.toBeNull();
        expect(rederived!, hour.validAt).toBeCloseTo(published, 9);
        nonNull += 1;
      }
    }
    expect(nonNull).toBe(10);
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
