import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseSiteForecast, type SiteForecast } from "../src/contract.js";
import { p50, usableLiftTopM } from "../src/derive/index.js";
import { buildMeteogramScene } from "../src/scene/index.js";
import { deterministicSceneProfile, ensembleSceneProfile } from "../test/scene-fixtures.js";

const fixture = parseSiteForecast(
  JSON.parse(readFileSync(join(__dirname, "pipeline-parity.json"), "utf-8")),
)!;

/** Fixture normalized to the current `usableLiftTopM` so 1.0 m/s recomputation matches published values identically. */
function consistentFixture(): SiteForecast {
  return {
    ...fixture,
    hours: fixture.hours.map((hour) => ({
      ...hour,
      derived: {
        ...hour.derived,
        usableLiftTopM: usableLiftTopM({
          modelElevationM: fixture.site.modelElevationM,
          boundaryLayerTopM: p50(hour.derived.boundaryLayerTopM),
          thermalVelocityMps: p50(hour.derived.thermalVelocityMps)!,
          cloudBaseM: p50(hour.derived.cloudBaseM)!,
          levels: hour.levels.map((level) => ({ heightM: p50(level.heightM)! })),
        }),
      },
    })),
  };
}

describe("scene option sinkRateMps", () => {
  const TZ = { timeZone: "America/Vancouver" };

  it("at 1.0 the recomputed series equals the published one — the whole scene is unchanged", () => {
    const profile = consistentFixture();
    const published = buildMeteogramScene(profile, TZ);
    const recomputed = buildMeteogramScene(profile, { ...TZ, sinkRateMps: 1.0 });
    expect(JSON.stringify(recomputed)).toBe(JSON.stringify(published));
  });

  it("a different sink rate moves the drawn line without touching the published document", () => {
    const usableSeries = (sinkRateMps?: number) =>
      buildMeteogramScene(
        fixture,
        sinkRateMps === undefined ? TZ : { ...TZ, sinkRateMps },
      ).series.find((entry) => entry.key === "usableLiftTop")!;
    expect(usableSeries(1.6).path).not.toBe(usableSeries().path);
    expect(usableSeries(0.7).path).not.toBe(usableSeries().path);
  });

  it("recomputes sampling.cloudCapped against the sink-rate-adjusted lift top", () => {
    const profile = deterministicSceneProfile();
    // Place cloudBase just below BL top so a floaty sink rate reaches cloud
    // while a sinky one stays below cloud.
    const hour = profile.hours[5];
    hour.derived.boundaryLayerTopM = 2800;
    hour.derived.thermalVelocityMps = 1.6;
    hour.derived.cloudBaseM = 2600;
    hour.derived.usableLiftTopM = 2400;

    const floaty = buildMeteogramScene(profile, { ...TZ, sinkRateMps: 0.4 });
    const sinky = buildMeteogramScene(profile, { ...TZ, sinkRateMps: 2.2 });
    expect(floaty.sampling[5].cloudCapped).toBe(true);
    expect(sinky.sampling[5].cloudCapped).toBe(false);
  });

  it("no-ops for ensemble documents — the published percentile series is kept, not a fabricated p50 rerun", () => {
    const published = buildMeteogramScene(ensembleSceneProfile(), TZ);
    const requested = buildMeteogramScene(ensembleSceneProfile(), { ...TZ, sinkRateMps: 0.7 });
    expect(JSON.stringify(requested)).toBe(JSON.stringify(published));
  });
});
