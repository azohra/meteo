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

  it("keeps S cardinal >= 14 px clear of the bottom caption across widths, supports showCaption: false, and avoids 2D altitude/ring label collisions", () => {
    const base = deterministicSceneProfile();
    const h = base.hours[3];
    const spiralProfile: SiteForecast = {
      ...base,
      hours: [
        {
          ...h,
          surface: { ...h.surface, windSpeedMps: 4, windDirectionDeg: 180 },
          levels: [
            {
              ...h.levels[0],
              pressureHpa: 900,
              heightM: 1200,
              windSpeedMps: 4.5,
              windDirectionDeg: 185,
            },
            {
              ...h.levels[0],
              pressureHpa: 875,
              heightM: 1450,
              windSpeedMps: 5.0,
              windDirectionDeg: 192,
            },
            {
              ...h.levels[0],
              pressureHpa: 850,
              heightM: 1700,
              windSpeedMps: 5.5,
              windDirectionDeg: 200,
            },
            {
              ...h.levels[0],
              pressureHpa: 825,
              heightM: 1950,
              windSpeedMps: 6.2,
              windDirectionDeg: 210,
            },
            {
              ...h.levels[0],
              pressureHpa: 800,
              heightM: 2200,
              windSpeedMps: 6.8,
              windDirectionDeg: 220,
            },
            {
              ...h.levels[0],
              pressureHpa: 750,
              heightM: 2700,
              windSpeedMps: 10.5,
              windDirectionDeg: 245,
            },
            {
              ...h.levels[0],
              pressureHpa: 700,
              heightM: 3200,
              windSpeedMps: 14.0,
              windDirectionDeg: 265,
            },
          ],
        },
      ],
    };

    const boxOf = (
      x: number,
      y: number,
      w: number,
      hPx: number,
      anchor: "start" | "middle" | "end",
    ) => ({
      x1: anchor === "start" ? x : anchor === "end" ? x - w : x - w / 2,
      x2: anchor === "start" ? x + w : anchor === "end" ? x : x + w / 2,
      y1: y - hPx + 2,
      y2: y + 2,
    });
    const overlaps = (
      a: { x1: number; x2: number; y1: number; y2: number },
      b: { x1: number; x2: number; y1: number; y2: number },
    ) => a.x1 < b.x2 && a.x2 > b.x1 && a.y1 < b.y2 && a.y2 > b.y1;

    for (const sizePx of [220, 320, 420]) {
      const scene = buildHodographScene(spiralProfile, {
        validAt: h.validAt,
        sizePx,
        showCaption: true,
      })!;
      const south = scene.cardinals.find((c) => c.label === "S")!;
      const noteBaselineY = scene.height - 8;
      expect(noteBaselineY - south.y).toBeGreaterThanOrEqual(14);

      const svg = renderHodographSvg(scene, { stylesheet: null });
      expect(svg).toContain(`width="${scene.width}" height="${scene.height}"`);
      expect(svg).toContain('class="meteo-hodo-note"');

      // Verify zero 2D overlap among all placed altitude labels and all speed ring labels, all inside plot bounds.
      const labeled = scene.points.filter((p) => p.showLabel);
      expect(labeled.length).toBeGreaterThanOrEqual(2);
      const labelBoxes = labeled.map((p) => ({
        label: p.label,
        box: boxOf(p.labelX, p.labelY, Math.ceil(p.label.length * 5.6), 10, p.labelAnchor),
      }));
      const ringBoxes = scene.rings.map((ring) => ({
        label: `ring ${ring.label}`,
        box: boxOf(
          scene.scales.cx + ring.r * 0.707 + 3,
          scene.scales.cy - ring.r * 0.707 + 3,
          Math.ceil(ring.label.length * 5.2),
          10,
          "start",
        ),
      }));
      for (let i = 0; i < labelBoxes.length; i += 1) {
        const a = labelBoxes[i];
        expect(a.box.x1).toBeGreaterThanOrEqual(3);
        expect(a.box.x2).toBeLessThanOrEqual(scene.width - 3);
        for (let j = i + 1; j < labelBoxes.length; j += 1) {
          expect(
            overlaps(a.box, labelBoxes[j].box),
            `${a.label} overlapped ${labelBoxes[j].label} at sizePx=${sizePx}`,
          ).toBe(false);
        }
        for (const ring of ringBoxes) {
          expect(
            overlaps(a.box, ring.box),
            `${a.label} overlapped ${ring.label} at sizePx=${sizePx}`,
          ).toBe(false);
        }
      }
    }

    const noCaption = buildHodographScene(spiralProfile, {
      validAt: h.validAt,
      sizePx: 320,
      showCaption: false,
    })!;
    expect(noCaption.showCaption).toBe(false);
    const noCapSvg = renderHodographSvg(noCaption, { stylesheet: null });
    expect(noCapSvg).not.toContain("meteo-hodo-note");
  });

  it("avoids altitude-label, speed-ring, and dot collisions when light winds cluster near the origin", () => {
    const base = deterministicSceneProfile();
    const h = base.hours[3];
    // Clustered light-wind winter column (1.4–4.2 m/s across 1.8 / 2.3 / 3.4 / 3.9 km).
    const clustered: SiteForecast = {
      ...base,
      hours: [
        {
          ...h,
          surface: { ...h.surface, windSpeedMps: 1.6, windDirectionDeg: 215 },
          levels: [
            {
              ...h.levels[0],
              pressureHpa: 825,
              heightM: 1800,
              windSpeedMps: 2.1,
              windDirectionDeg: 222,
            },
            {
              ...h.levels[0],
              pressureHpa: 775,
              heightM: 2300,
              windSpeedMps: 2.6,
              windDirectionDeg: 230,
            },
            {
              ...h.levels[0],
              pressureHpa: 700,
              heightM: 3400,
              windSpeedMps: 3.1,
              windDirectionDeg: 238,
            },
            {
              ...h.levels[0],
              pressureHpa: 650,
              heightM: 3900,
              windSpeedMps: 3.8,
              windDirectionDeg: 245,
            },
          ],
        },
      ],
    };

    const boxOf = (x: number, y: number, w: number, anchor: "start" | "middle" | "end") => ({
      x1: anchor === "start" ? x : anchor === "end" ? x - w : x - w / 2,
      x2: anchor === "start" ? x + w : anchor === "end" ? x : x + w / 2,
      y1: y - 10,
      y2: y + 3,
    });
    const overlaps = (
      a: { x1: number; x2: number; y1: number; y2: number },
      b: { x1: number; x2: number; y1: number; y2: number },
    ) => a.x1 < b.x2 && a.x2 > b.x1 && a.y1 < b.y2 && a.y2 > b.y1;

    for (const sizePx of [260, 300, 480]) {
      const scene = buildHodographScene(clustered, {
        validAt: h.validAt,
        sizePx,
        units: { speed: "kmh", altitude: "m" },
        showCaption: false,
      })!;
      const labeled = scene.points.filter((p) => p.showLabel);
      expect(labeled.length).toBeGreaterThanOrEqual(2);
      const labelBoxes = labeled.map((p) => ({
        label: p.label,
        box: boxOf(p.labelX, p.labelY, Math.ceil(p.label.length * 6.5), p.labelAnchor),
      }));
      const ringBoxes = scene.rings.map((ring) => ({
        label: `ring ${ring.label}`,
        box: boxOf(
          scene.scales.cx + ring.r * 0.707 + 3,
          scene.scales.cy - ring.r * 0.707 + 3,
          Math.ceil(ring.label.length * 6.0),
          "start",
        ),
      }));
      for (let i = 0; i < labelBoxes.length; i += 1) {
        for (let j = i + 1; j < labelBoxes.length; j += 1) {
          expect(
            overlaps(labelBoxes[i].box, labelBoxes[j].box),
            `${labelBoxes[i].label} overlapped ${labelBoxes[j].label} at sizePx=${sizePx}`,
          ).toBe(false);
        }
        for (const ring of ringBoxes) {
          expect(
            overlaps(labelBoxes[i].box, ring.box),
            `${labelBoxes[i].label} overlapped ${ring.label} at sizePx=${sizePx}`,
          ).toBe(false);
        }
      }
    }
  });

  it("keeps altitude domain stable across multi-hour scrubs, matches instants with fractional zeros, and skips dropout hours", () => {
    const profile = deterministicSceneProfile();
    const withDropout = structuredClone(profile);
    const dropout = { members: 0, p10: null, p25: null, p50: null, p75: null, p90: null } as const;
    withDropout.hours.push({
      ...structuredClone(profile.hours[0]),
      validAt: "2026-08-09T23:00:00Z",
      surface: { ...structuredClone(profile.hours[0].surface), windSpeedMps: dropout },
      levels: [{ ...structuredClone(profile.hours[0].levels[0]), heightM: 9999 }],
    });

    expect(buildHodographScene(withDropout, { validAt: "2026-08-09T23:00:00Z" })).toBeNull();

    const first = buildHodographScene(profile, {
      validAt: profile.hours[0].validAt,
      launch: SCENE_LAUNCH,
    })!;
    for (const hour of profile.hours) {
      const scrubbed = buildHodographScene(withDropout, {
        validAt: hour.validAt,
        launch: SCENE_LAUNCH,
      })!;
      expect(scrubbed).not.toBeNull();
      expect(scrubbed.validAt).toBe(hour.validAt);
      expect(scrubbed.scales.topM).toBe(first.scales.topM);
    }

    // Instant matching works even when validAt formatting differs (.000Z).
    const fractional = buildHodographScene(profile, {
      validAt: profile.hours[3].validAt.replace("Z", ".000Z"),
      topM: 3000,
    })!;
    expect(fractional.validAt).toBe(profile.hours[3].validAt);
    expect(fractional.scales.topM).toBe(3000);
  });
});
