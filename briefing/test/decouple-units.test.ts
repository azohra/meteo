import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  compassDirection as coreCompassDirection,
  convertSpeed as coreConvertSpeed,
  speedToMps as coreSpeedToMps,
  speedUnitLabel as coreSpeedUnitLabel,
} from "@azohra/meteo.core";
import { describe, expect, it } from "vitest";
import { compareAnalyses } from "../src/compare.js";
import {
  BOARD_BASE_TOKENS,
  buildCompareBoardScene,
  compareBoardClientPointToScene,
  compareBoardDimensions,
  compareBoardHitTest,
  DEFAULT_BOARD_STYLESHEET,
  renderCompareBoardSvg,
} from "../src/compare-board/index.js";
import { PALETTE, PALETTE_DARK, palettePair } from "../src/palette.js";
import {
  BRIEFING_STRINGS,
  compareRowAriaLabel,
  meteogramStageAriaLabel,
  triggerHint,
} from "../src/strings.js";
import { compassDirection, convertSpeed, speedToMps, speedUnitLabel } from "../src/units.js";
import {
  buildKeySpec,
  buildMeteogramScene,
  layoutMeteogramScene,
  prepareMeteogramData,
} from "../src/scene/index.js";
import {
  buildSoundingKeySpec,
  buildSoundingScene,
  clientPointToScene as soundingClientPointToScene,
  nearestDrawnBarb as soundingNearestDrawnBarb,
  renderSoundingKeySvg,
  renderSoundingSvg,
  resolveSoundingSelection,
  SOUNDING_BASE_TOKENS,
  SOUNDING_SELF_LABELED,
  SOUNDING_TOKEN_DEFAULTS,
  DEFAULT_SOUNDING_STYLESHEET,
} from "../src/sounding.js";
import {
  DEFAULT_STYLESHEET,
  GRAM_BASE_TOKENS,
  renderKeySvg,
  renderMeteogramSvg,
  TOKEN_DEFAULTS,
} from "../src/svg/index.js";
import { boardAnalyses } from "./compare-board-fixtures.js";
import {
  deterministicSceneProfile,
  ensembleSceneProfile,
  SCENE_LAUNCH,
  scienceSceneProfile,
} from "./scene-fixtures.js";

const TZ = { timeZone: "America/Vancouver", launch: SCENE_LAUNCH };

describe("decoupled Meteogram compute & layout", () => {
  it("prepareMeteogramData + layoutMeteogramScene equals buildMeteogramScene across profiles", () => {
    const profiles = [
      {
        profile: deterministicSceneProfile(),
        overlays: { thermalIndex: true, windShear: true, relativeHumidity: true, dewPoint: true },
      },
      {
        profile: ensembleSceneProfile(),
        overlays: { thermalIndex: true, cloud: true },
      },
      {
        profile: scienceSceneProfile(),
        overlays: { cape: true, cloudLayers: true, gusts: true, pbl: true, buoyancyShear: true },
      },
    ];

    for (const { profile, overlays } of profiles) {
      const options = {
        ...TZ,
        overlays,
        widthPx: 620,
        selection: { hourIndex: 2, altitudeM: 1800 },
      };
      const direct = buildMeteogramScene(profile, options);
      const data = prepareMeteogramData(profile, options);
      const decoupled = layoutMeteogramScene(data, options);
      expect(decoupled).toEqual(direct);
    }
  });

  it("reuses prepared data & contour caches on selection changes and horizontal resizes", () => {
    const profile = deterministicSceneProfile();
    const opts = {
      ...TZ,
      overlays: { thermalIndex: true, windShear: true, relativeHumidity: true },
    };

    const data = prepareMeteogramData(profile, opts);
    const wide = layoutMeteogramScene(data, {
      widthPx: 720,
      selection: { hourIndex: 1, altitudeM: 1600 },
    });
    const hovered = layoutMeteogramScene(data, {
      widthPx: 720,
      selection: { hourIndex: 4, altitudeM: 2100 },
    });
    const narrow = layoutMeteogramScene(data, {
      widthPx: 420,
      selection: { hourIndex: 4, altitudeM: 2100 },
    });

    // Same frame layout (width/height) keeps exact identical fields array from projected frame cache.
    expect(hovered.fields).toBe(wide.fields);
    expect(hovered.selection?.hourIndex).toBe(4);
    expect(wide.selection?.hourIndex).toBe(1);

    // Resize changes width & x-coordinates cleanly without re-preparing atmospheric data.
    expect(narrow.width).toBeLessThan(wide.width);
    expect(narrow.fields.length).toBe(wide.fields.length);

    // WeakMap cache inside buildMeteogramScene hits across repeated selection updates.
    const t0 = performance.now();
    const first = buildMeteogramScene(profile, {
      ...opts,
      widthPx: 680,
      selection: { hourIndex: 0, altitudeM: 1500 },
    });
    const coldMs = performance.now() - t0;

    const t1 = performance.now();
    let last = first;
    for (let i = 0; i < 20; i += 1) {
      last = buildMeteogramScene(profile, {
        ...opts,
        widthPx: 680,
        selection: { hourIndex: i % first.hourValidAts.length, altitudeM: 1500 + (i % 5) * 200 },
      });
    }
    const warmAvgMs = (performance.now() - t1) / 20;
    // Cached per-frame selection rebuilds must share fields array and run vastly faster than cold compute.
    expect(last.fields).toBe(first.fields);
    expect(warmAvgMs).toBeLessThan(Math.max(coldMs, 5));
  });
});

describe("configurable DisplayUnits across charts", () => {
  it("converts Meteogram altitude axis, launch label, temperatures, gusts, barbs, and pressure strip", () => {
    const profile = scienceSceneProfile();
    const imperial = buildMeteogramScene(profile, {
      ...TZ,
      overlays: { gusts: true, pressure: true, dewPoint: true },
      units: { speed: "kt", altitude: "ft", temperature: "F", pressure: "hPa" },
    });
    const metric = buildMeteogramScene(profile, {
      ...TZ,
      overlays: { gusts: true, pressure: true, dewPoint: true },
    });

    expect(imperial.units).toEqual({
      speed: "kt",
      altitude: "ft",
      temperature: "F",
      pressure: "hPa",
    });
    expect(imperial.launch?.label).toMatch(/ft$/);
    expect(metric.launch?.label).toMatch(/m$/);

    const pStripImperial = imperial.strips.find((s) => s.key === "pressure");
    const pStripMetric = metric.strips.find((s) => s.key === "pressure");
    expect(pStripImperial?.unit).toBe("hPa");
    expect(pStripMetric?.unit).toBe("kPa");

    // 32°F freezing isotherm label in Fahrenheit mode, 0° in Celsius mode.
    const freezingLabelImperial = imperial.labels.find((l) => l.className.includes("freezing"));
    const freezingLabelMetric = metric.labels.find((l) => l.className.includes("freezing"));
    if (freezingLabelImperial && freezingLabelMetric) {
      expect(freezingLabelImperial.text).toBe("32°F");
      expect(freezingLabelMetric.text).toBe("0°");
    }

    // Surface temperatures convert C -> F.
    expect(Number(imperial.surfaceTemperatures[0].label.replace("°", ""))).toBeGreaterThan(
      Number(metric.surfaceTemperatures[0].label.replace("°", "")),
    );

    // SVG swaps altitude axis sides when altitude === "ft" and clips plot/strips.
    const svg = renderMeteogramSvg(imperial);
    expect(svg).toContain('id="meteo-gram-plot-clip"');
    expect(svg).toContain('clip-path="url(#meteo-gram-plot-clip)"');
    expect(svg).toContain('id="meteo-gram-strip-pressure-clip"');

    // Key mentions 32 °F freezing line when units.temperature === "F".
    const keySpec = buildKeySpec(imperial);
    const freezingEntry = keySpec.series.find((e) => e.id === "meteo-gram-isotherm-freezing");
    if (freezingEntry) {
      expect(freezingEntry.label).toBe("32 °F");
    }
  });

  it("converts Sounding temperature, altitude, pressure, and speed units", () => {
    const profile = deterministicSceneProfile();
    const validAt = profile.hours[3].validAt;
    const scene = buildSoundingScene(profile, {
      validAt,
      launch: SCENE_LAUNCH,
      units: { speed: "kt", altitude: "ft", temperature: "F", pressure: "kPa" },
    })!;
    expect(scene).not.toBeNull();
    const svg = renderSoundingSvg(scene);
    expect(svg).toContain(">°F</text>");
    expect(svg).toContain(">kPa</text>");
    expect(svg).toContain(">kt</text>");
    expect(svg).toContain("ft");
    expect(scene.marks.some((m) => m.label.includes("ft"))).toBe(true);
  });

  it("converts Compare-Board units while preserving m/s and m defaults", () => {
    const analyses = boardAnalyses();
    const cmp = compareAnalyses(analyses);

    const defaultScene = buildCompareBoardScene(analyses, cmp, {
      dateKey: "2026-08-09",
      timeZone: "America/Vancouver",
    });
    const defaultSvg = renderCompareBoardSvg(defaultScene);
    expect(defaultSvg).toContain("LAUNCH m/s");
    expect(defaultSvg).toContain("TOP m");

    const kmhFtScene = buildCompareBoardScene(analyses, cmp, {
      dateKey: "2026-08-09",
      timeZone: "America/Vancouver",
      units: { speed: "kmh", altitude: "ft" },
    });
    const kmhFtSvg = renderCompareBoardSvg(kmhFtScene, {
      selectedModel: defaultScene.rows[0].model,
    });
    expect(kmhFtSvg).toContain("LAUNCH km/h");
    expect(kmhFtSvg).toContain("GUST km/h");
    expect(kmhFtSvg).toContain("TOP ft");
    expect(kmhFtSvg).toContain("meteo-board-row-selected");
  });
});

describe("unified tokens, key wrapping, and hit-test parity", () => {
  it("keeps dewpoint light-dark pairs unified between Meteogram, Sounding, PALETTE, and PALETTE_DARK", () => {
    const expectedDew = palettePair("dewpoint");
    expect(PALETTE.dewpoint).toBe("#3a7d4f");
    expect(PALETTE_DARK.dewpoint).toBe("#6bd48c");
    expect(TOKEN_DEFAULTS.dewpoint).toBe(expectedDew);
    expect(SOUNDING_TOKEN_DEFAULTS.dewpoint).toBe(expectedDew);
    expect(TOKEN_DEFAULTS.dewpoint).toBe("light-dark(#3a7d4f, #6bd48c)");
    expect(DEFAULT_STYLESHEET).toContain("var(--meteo-surface,");
    expect(DEFAULT_SOUNDING_STYLESHEET).toContain("var(--meteo-surface,");
    expect(DEFAULT_BOARD_STYLESHEET).toContain("var(--meteo-surface,");
    expect(Object.keys(GRAM_BASE_TOKENS).length).toBeGreaterThan(0);
    expect(Object.keys(SOUNDING_BASE_TOKENS).length).toBeGreaterThan(0);
    expect(Object.keys(BOARD_BASE_TOKENS).length).toBeGreaterThan(0);
  });

  it("delegates speed/compass unit helpers to @azohra/meteo.core, exports touch-safe strings, and keeps Zod out of chart bundles", () => {
    expect(convertSpeed).toBe(coreConvertSpeed);
    expect(speedToMps).toBe(coreSpeedToMps);
    expect(speedUnitLabel).toBe(coreSpeedUnitLabel);
    expect(compassDirection).toBe(coreCompassDirection);

    // Touch-safe Canadian-English UI copy in strings.ts.
    expect(BRIEFING_STRINGS.meteogramHint).toContain("Hover or tap");
    expect(BRIEFING_STRINGS.meteogramHint).toContain("select");
    expect(BRIEFING_STRINGS.agreementWindow).toBe("Models agree: thermal window");
    expect(BRIEFING_STRINGS.noAlerts).toBe("no alerts");
    expect(triggerHint("14:00")).toContain("14:00");
    expect(meteogramStageAriaLabel("Dundee")).toContain("Dundee");
    expect(compareRowAriaLabel("HRDPS")).toBe("Select model HRDPS");

    // Standalone chart & derivation entrypoints in dist/ never import zod or contract.js at runtime.
    const distDir = join(__dirname, "..", "dist");
    for (const rel of [
      "meteogram.js",
      "sounding.js",
      "hodograph/index.js",
      "compare-board/index.js",
      "derive/index.js",
      "analyze/index.js",
      "scene/resolve.js",
      "units.js",
    ]) {
      const code = readFileSync(join(distDir, rel), "utf8");
      expect(code, `${rel} must not import zod`).not.toMatch(/from\s+["']zod["']/);
      expect(code, `${rel} must not import contract.js at runtime`).not.toMatch(
        /from\s+["'][^"']*contract\.js["']/,
      );
    }

    // styles.css enforces zero horizontal scroll on mobile Meteogram & CompareBoard stages, avoids 100% SVG upscaling, supports standalone cards, focus-visible compare rows, and reduced motion.
    const css = readFileSync(join(__dirname, "..", "styles.css"), "utf8");
    expect(css).toContain(":not(.meteo-root *, .meteo-briefing-deck *)");
    expect(css).toContain(".meteo-briefing-card");
    expect(css).toContain("--meteo-accent-ink:");
    expect(css).toContain("--meteo-cursor-ink:");
    expect(css).toContain(".meteo-briefing-compare-row:focus-visible");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).not.toMatch(/\.meteo-briefing-stage\s+svg\s*\{[^}]*(?<!-)\bwidth:\s*100%/);
    expect(css).toMatch(
      /\.meteo-briefing-stage\s+svg\s*,\s*\.meteo-briefing-key\s+svg\s*\{[^}]*max-width:\s*100%/,
    );
    expect(css).toMatch(
      /\.meteo-briefing-meteogram\s+\.meteo-briefing-stage\s*\{[^}]*overflow-x:\s*hidden/,
    );
    expect(css).toMatch(
      /\.meteo-briefing-meteogram\s+\.meteo-briefing-stage\s*\{[^}]*touch-action:\s*pan-y/,
    );
    expect(css).not.toMatch(
      /\.meteo-briefing-meteogram\s+\.meteo-briefing-stage\s*\{[^}]*overflow-x:\s*auto/,
    );
    expect(css).not.toMatch(
      /\.meteo-briefing-meteogram\s+\.meteo-briefing-stage\s+svg\s*\{[^}]*max-width:\s*none/,
    );
    expect(css).toMatch(/\.meteo-briefing-compare-scroll\s*\{[^}]*overflow-x:\s*hidden/);
    expect(css).toMatch(/\.meteo-briefing-compare-scroll\s+svg\s*\{[^}]*max-width:\s*100%/);
    expect(css).not.toMatch(/\.meteo-briefing-compare-scroll\s*\{[^}]*overflow-x:\s*auto/);
    expect(css).not.toMatch(/\.meteo-briefing-compare-scroll\s+svg\s*\{[^}]*max-width:\s*none/);
  });

  it("wraps renderKeySvg and renderSoundingKeySvg onto multiple rows when maxWidthPx is given", () => {
    const gramScene = buildMeteogramScene(deterministicSceneProfile(), {
      ...TZ,
      overlays: { thermalIndex: true, windShear: true, dewPoint: true },
    });
    const gramKey = buildKeySpec(gramScene);
    const singleRow = renderKeySvg(gramKey);
    const wrapped = renderKeySvg(gramKey, { maxWidthPx: 260 });

    const parseViewBox = (svg: string) => {
      const m = svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/);
      if (!m) throw new Error("missing viewBox");
      return { w: Number(m[1]), h: Number(m[2]) };
    };
    const singleDim = parseViewBox(singleRow);
    const wrappedDim = parseViewBox(wrapped);
    expect(wrappedDim.w).toBeLessThanOrEqual(singleDim.w);
    expect(wrappedDim.h).toBeGreaterThan(singleDim.h);

    const soundingScene = buildSoundingScene(deterministicSceneProfile(), {
      validAt: deterministicSceneProfile().hours[3].validAt,
      launch: SCENE_LAUNCH,
      overlays: {
        dryAdiabats: true,
        moistAdiabats: true,
        buoyancy: true,
        triggerTemperature: true,
      },
    })!;
    const sKey = buildSoundingKeySpec(soundingScene, { selfLabeled: SOUNDING_SELF_LABELED });
    const sSingle = parseViewBox(renderSoundingKeySvg(sKey));
    const sWrap = parseViewBox(renderSoundingKeySvg(sKey, { maxWidthPx: 200 }));
    expect(sWrap.h).toBeGreaterThan(sSingle.h);
  });

  it("supports Sounding clientPointToScene, nearestDrawnBarb, and selection rendering", () => {
    const profile = deterministicSceneProfile();
    const validAt = profile.hours[3].validAt;
    const baseScene = buildSoundingScene(profile, { validAt, launch: SCENE_LAUNCH })!;
    expect(baseScene.barbs.length).toBeGreaterThan(0);

    const pt = soundingClientPointToScene(
      baseScene,
      { left: 100, top: 50, width: baseScene.width * 2, height: baseScene.height * 2 },
      100 + baseScene.scales.barbX * 2,
      50 + baseScene.barbs[0].y * 2,
    );
    expect(pt).toEqual({ x: baseScene.scales.barbX, y: baseScene.barbs[0].y });

    const nearest = soundingNearestDrawnBarb(baseScene, baseScene.barbs[0].y + 2);
    expect(nearest?.altitudeM).toBe(baseScene.barbs[0].altitudeM);

    const sel = resolveSoundingSelection(baseScene, { altitudeM: baseScene.barbs[0].altitudeM });
    expect(sel?.barb?.altitudeM).toBe(baseScene.barbs[0].altitudeM);

    const withSel = buildSoundingScene(profile, {
      validAt,
      launch: SCENE_LAUNCH,
      selection: { altitudeM: baseScene.barbs[0].altitudeM },
    })!;
    const svg = renderSoundingSvg(withSel);
    expect(svg).toContain('class="meteo-sounding-selection-line"');
    expect(svg).toContain('class="meteo-sounding-selection-ring"');
  });

  it("supports Compare-Board clientPointToScene and row/column hit-testing", () => {
    const analyses = boardAnalyses();
    const scene = buildCompareBoardScene(analyses, compareAnalyses(analyses), {
      dateKey: "2026-08-09",
      timeZone: "America/Vancouver",
    });
    const dims = compareBoardDimensions(scene);
    const pt = compareBoardClientPointToScene(
      scene,
      { left: 10, top: 20, width: dims.width, height: dims.height },
      10 + 250,
      20 + 50,
    );
    expect(pt).toEqual({ x: 250, y: 50 });

    const hitLane = compareBoardHitTest(scene, 250, 50);
    expect(hitLane?.rowIndex).toBe(0);
    expect(hitLane?.row.model).toBe(scene.rows[0].model);
    expect(hitLane?.column).toBe("lane");
    expect(hitLane?.laneFraction).toBeGreaterThan(0);
    expect(hitLane?.laneFraction).toBeLessThan(1);

    const hitModel = compareBoardHitTest(scene, 40, 50 + 62);
    expect(hitModel?.rowIndex).toBe(1);
    expect(hitModel?.column).toBe("model");
    expect(hitModel?.laneFraction).toBeNull();

    // Header area returns null.
    expect(compareBoardHitTest(scene, 100, 10)).toBeNull();
  });
});
