import { describe, expect, it } from "vitest";
import type { SiteForecast } from "../src/contract.js";
import { triggerTemperature } from "../src/derive/index.js";
import {
  buildHodographScene,
  DEFAULT_HODOGRAPH_STYLESHEET,
  HODOGRAPH_BASE_TOKENS,
  HODOGRAPH_TOKEN_DEFAULTS,
  hodographClientPointToScene,
  hodographHitTest,
  renderHodographSvg,
  resolveHodographSelection,
} from "../src/hodograph/index.js";
import {
  buildHodographScene as soundingBuildHodographScene,
  buildSoundingScene,
  DEFAULT_SOUNDING_OVERLAYS,
  renderHodographSvg as soundingRenderHodographSvg,
  renderSoundingSvg,
} from "../src/sounding.js";
import { deterministicSceneProfile, SCENE_LAUNCH } from "./scene-fixtures.js";

describe("upgraded Sounding: adiabats, buoyancy shading, and trigger temperature", () => {
  it("keeps adiabats, buoyancy, and trigger temperature off in DEFAULT_SOUNDING_OVERLAYS", () => {
    expect(DEFAULT_SOUNDING_OVERLAYS.dryAdiabats).toBe(false);
    expect(DEFAULT_SOUNDING_OVERLAYS.moistAdiabats).toBe(false);
    expect(DEFAULT_SOUNDING_OVERLAYS.buoyancy).toBe(false);
    expect(DEFAULT_SOUNDING_OVERLAYS.triggerTemperature).toBe(false);

    const profile = deterministicSceneProfile();
    const scene = buildSoundingScene(profile, {
      validAt: profile.hours[3].validAt,
      launch: SCENE_LAUNCH,
    })!;
    expect(scene).not.toBeNull();
    expect(scene.adiabats.dry).toHaveLength(0);
    expect(scene.adiabats.moist).toHaveLength(0);
    expect(scene.buoyancy).toBeNull();
    expect(scene.triggerTemperature).toBeNull();
  });

  it("renders dry & moist adiabats, buoyancy polygons, and trigger temperature when enabled", () => {
    const profile = deterministicSceneProfile();
    const scene = buildSoundingScene(profile, {
      validAt: profile.hours[3].validAt,
      launch: SCENE_LAUNCH,
      timeZone: "America/Vancouver",
      overlays: {
        dryAdiabats: true,
        moistAdiabats: true,
        buoyancy: true,
        triggerTemperature: true,
      },
    })!;

    expect(scene.adiabats.dry.length).toBeGreaterThan(2);
    expect(scene.adiabats.moist.length).toBeGreaterThan(2);
    expect(scene.buoyancy).not.toBeNull();
    expect(
      (scene.buoyancy?.positivePath?.length ?? 0) + (scene.buoyancy?.negativePath?.length ?? 0),
    ).toBeGreaterThan(0);

    const svg = renderSoundingSvg(scene);
    expect(svg).toContain('class="meteo-sounding-dry-adiabat"');
    expect(svg).toContain('class="meteo-sounding-moist-adiabat"');
    if (scene.buoyancy?.positivePath) {
      expect(svg).toContain('class="meteo-sounding-buoyancy-pos"');
    }
    if (scene.buoyancy?.negativePath) {
      expect(svg).toContain('class="meteo-sounding-buoyancy-neg"');
    }
    if (scene.triggerTemperature) {
      expect(svg).toContain('class="meteo-sounding-trigger"');
      expect(svg).toContain("Tc ");
    }
  });

  it("computes triggerTemperature (T_c) and estimates triggerAt when morning warms into afternoon", () => {
    const profile = deterministicSceneProfile();
    // Morning hour (cooler surface than upper levels) should have a trigger temp and later triggerAt.
    const morning = profile.hours[0];
    const trig = triggerTemperature({
      surface: {
        temperatureC: morning.surface.temperatureC as number,
        dewPointC: morning.surface.dewPointC as number,
        elevationM: profile.site.modelElevationM,
        seaLevelPressureHpa: morning.surface.seaLevelPressureHpa as number | undefined,
      },
      levels: morning.levels.map((l) => ({
        heightM: l.heightM as number,
        temperatureC: l.temperatureC as number,
        dewPointC: l.dewPointC as number,
        pressureHpa: l.pressureHpa as number | undefined,
      })),
      launchElevationM: SCENE_LAUNCH.elevationM,
      dayHours: profile.hours.map((h) => ({
        validAt: h.validAt,
        temperatureC: h.surface.temperatureC as number,
      })),
    });
    expect(trig).not.toBeNull();
    expect(trig!.temperatureC).toBeGreaterThanOrEqual(morning.surface.temperatureC as number);
    expect(trig!.targetAltitudeM).toBeGreaterThan(profile.site.modelElevationM);
  });
});

describe("companion Hodograph scene, SVG, and hit-test", () => {
  it("is re-exported identically from both ./hodograph and ./sounding", () => {
    expect(soundingBuildHodographScene).toBe(buildHodographScene);
    expect(soundingRenderHodographSvg).toBe(renderHodographSvg);
  });

  it("maps meteorological wind direction to polar (u, v) vector coordinates correctly", () => {
    const base = deterministicSceneProfile();
    // Construct a profile hour with known pure cardinal winds:
    // Surface: 270° (westerly -> blows East -> +x, cy)
    // Level 1: 180° (southerly -> blows North -> cx, -y)
    const testProfile: SiteForecast = {
      ...base,
      hours: [
        {
          ...base.hours[3],
          surface: {
            ...base.hours[3].surface,
            windSpeedMps: 10,
            windDirectionDeg: 270,
          },
          levels: [
            {
              ...base.hours[3].levels[0],
              heightM: 1800,
              windSpeedMps: 10,
              windDirectionDeg: 180,
            },
            {
              ...base.hours[3].levels[1],
              heightM: 2500,
              windSpeedMps: 15,
              windDirectionDeg: 90,
            },
          ],
        },
      ],
    };

    const scene = buildHodographScene(testProfile, {
      validAt: testProfile.hours[0].validAt,
      launch: SCENE_LAUNCH,
      units: { speed: "mps", altitude: "m" },
    })!;

    const { cx, cy } = scene.scales;
    const sfc = scene.points[0];
    const lvl1 = scene.points[1];
    const lvl2 = scene.points[2];

    // 270° westerly blows East (+u -> x > cx, y ≈ cy).
    expect(sfc.uMps).toBeCloseTo(10, 4);
    expect(sfc.vMps).toBeCloseTo(0, 4);
    expect(sfc.x).toBeGreaterThan(cx);
    expect(sfc.y).toBeCloseTo(cy, 1);

    // 180° southerly blows North (+v -> x ≈ cx, y < cy).
    expect(lvl1.uMps).toBeCloseTo(0, 4);
    expect(lvl1.vMps).toBeCloseTo(10, 4);
    expect(lvl1.x).toBeCloseTo(cx, 1);
    expect(lvl1.y).toBeLessThan(cy);

    // 90° easterly blows West (-u -> x < cx, y ≈ cy).
    expect(lvl2.uMps).toBeCloseTo(-15, 4);
    expect(lvl2.x).toBeLessThan(cx);
  });

  it("draws speed rings in requested speed unit, climb-band highlight, shear vector, and supports hit-testing", () => {
    const profile = deterministicSceneProfile();
    const validAt = profile.hours[3].validAt;

    const kmhScene = buildHodographScene(profile, {
      validAt,
      launch: SCENE_LAUNCH,
      units: { speed: "kmh", altitude: "m" },
    })!;
    const ktScene = buildHodographScene(profile, {
      validAt,
      launch: SCENE_LAUNCH,
      units: { speed: "kt", altitude: "ft" },
    })!;

    expect(kmhScene.speedUnitLabel).toBe("km/h");
    expect(ktScene.speedUnitLabel).toBe("kt");
    expect(kmhScene.rings.length).toBeGreaterThan(0);
    expect(kmhScene.climbBand).not.toBeNull();
    expect(kmhScene.climbBand?.shearVector).not.toBeNull();
    expect(ktScene.points.some((p) => p.label.endsWith("ft"))).toBe(true);

    // Hit-test exact point & selection resolution.
    const target = kmhScene.points[1];
    const pt = hodographClientPointToScene(
      kmhScene,
      { left: 0, top: 0, width: kmhScene.width, height: kmhScene.height },
      target.x,
      target.y,
    );
    expect(pt).toEqual({ x: target.x, y: target.y });
    const hit = hodographHitTest(kmhScene, target.x + 1, target.y - 1);
    expect(hit?.pointIndex).toBe(target.index);

    const sel = resolveHodographSelection(kmhScene, { pointIndex: target.index });
    expect(sel?.point.index).toBe(target.index);

    // Render SVG with selection and verify stylesheet hygiene.
    const selectedScene = buildHodographScene(profile, {
      validAt,
      launch: SCENE_LAUNCH,
      selection: { pointIndex: target.index },
    })!;
    const svg = renderHodographSvg(selectedScene);
    expect(svg).toContain('class="meteo-hodo"');
    expect(svg).toContain('class="meteo-hodo-climb"');
    expect(svg).toContain('class="meteo-hodo-shear-vector"');
    expect(svg).toContain('class="meteo-hodo-selection-ring"');

    // No hardcoded hex outside <style>.
    const body = svg.slice(svg.indexOf("</style>"));
    expect(body).not.toMatch(/#[0-9a-f]{3,6}\b/i);

    // Every stylesheet fallback derived from HODOGRAPH_TOKEN_DEFAULTS + HODOGRAPH_BASE_TOKENS.
    let sheet = DEFAULT_HODOGRAPH_STYLESHEET;
    for (const [name, value] of Object.entries(HODOGRAPH_TOKEN_DEFAULTS)) {
      const base = HODOGRAPH_BASE_TOKENS[name as keyof typeof HODOGRAPH_TOKEN_DEFAULTS];
      const expr = base
        ? `var(--meteo-hodo-${name}, var(${base}, ${value}))`
        : `var(--meteo-hodo-${name}, ${value})`;
      sheet = sheet.replaceAll(expr, "");
    }
    expect(sheet).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(sheet).not.toContain("var(");
  });
});
