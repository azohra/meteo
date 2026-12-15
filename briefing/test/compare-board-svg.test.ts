import { describe, expect, it } from "vitest";
import { compareAnalyses } from "../src/compare.js";
import {
  BOARD_BASE_TOKENS,
  BOARD_TOKEN_DEFAULTS,
  COMPARE_BOARD_LAYOUT,
  COMPARE_BOARD_MIN_WIDTH,
  buildCompareBoardScene,
  compareBoardDimensions,
  compareBoardHitTest,
  compareBoardLayout,
  DEFAULT_BOARD_STYLESHEET,
  renderCompareBoardSvg,
} from "../src/compare-board/index.js";
import { boardAnalyses } from "./compare-board-fixtures.js";

function boardSvg(): string {
  const analyses = boardAnalyses();
  const scene = buildCompareBoardScene(analyses, compareAnalyses(analyses), {
    dateKey: "2026-08-09",
    timeZone: "America/Vancouver",
  });
  return renderCompareBoardSvg(scene);
}

describe("golden compare-board SVG", () => {
  it("matches the compare-board golden", async () => {
    await expect(boardSvg()).toMatchFileSnapshot("golden/compare-board.svg");
  });
});

describe("renderCompareBoardSvg structure", () => {
  const svg = boardSvg();

  it("is a self-contained SVG document with the default stylesheet", () => {
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(svg.endsWith("</svg>")).toBe(true);
    expect(svg).toContain("<style>");
    expect(svg).toContain(`--meteo-board-window, ${BOARD_TOKEN_DEFAULTS.window}`);
    expect(svg).toContain(`--meteo-board-limit, ${BOARD_TOKEN_DEFAULTS.limit}`);
  });

  it("derives every stylesheet fallback from the exported token map", () => {
    let sheet = DEFAULT_BOARD_STYLESHEET;
    for (const [name, value] of Object.entries(BOARD_TOKEN_DEFAULTS)) {
      const base = BOARD_BASE_TOKENS[name as keyof typeof BOARD_TOKEN_DEFAULTS];
      const expr = base
        ? `var(--meteo-board-${name}, var(${base}, ${value}))`
        : `var(--meteo-board-${name}, ${value})`;
      sheet = sheet.replaceAll(expr, "");
    }
    expect(sheet).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(sheet).not.toContain("var(");
  });

  it("is accessible: labelled as an image, with text equivalents on every row", () => {
    expect(svg).toContain('role="img"');
    expect(svg).toContain('aria-labelledby="meteo-board-title"');
    expect(svg).toContain("Compare board — 2026-08-09 (America/Vancouver), 3 members");
    expect(svg).toContain("window opens 09:00, still open at 14:00");
    expect(svg).toContain("surface wind at or above 3 m/s");
    expect(svg).toContain("rain from 11:00");
    expect(svg).toContain("cap breaks 09:00");
    expect(svg).not.toContain("capTiming verdict");
    expect(svg).not.toContain("reporting class");
    expect(svg).not.toContain("the caller");
  });

  it("never converts units: winds stay m/s and the gust cell carries its class", () => {
    expect(svg).toContain("LAUNCH m/s");
    expect(svg).toContain("13.5 inst");
    expect(svg).not.toContain("km/h");
  });

  it("marks the ensemble row and encodes marks by shape and position, not colour alone", () => {
    expect(svg).toContain("ENSEMBLE");
    expect(svg).toContain('class="meteo-board-window-clip"');
    expect(svg).toContain("meteo-board-limit meteo-board-limit-surfaceWind");
    expect(svg).toContain('class="meteo-board-rain"');
    expect(svg).toContain('class="meteo-board-cap"');
  });

  it("prefixes generated ids so two boards can share a page", () => {
    const prefixed = renderCompareBoardSvg(
      buildCompareBoardScene(boardAnalyses(), null, {
        dateKey: "2026-08-09",
        timeZone: "America/Vancouver",
      }),
      { idPrefix: "second-board" },
    );
    expect(prefixed).toContain('aria-labelledby="second-board-title"');
    expect(prefixed).not.toContain('"meteo-board-title"');
  });

  it("supports human-readable modelLabels overrides in renderCompareBoardSvg", () => {
    const analyses = boardAnalyses();
    const scene = buildCompareBoardScene(analyses, compareAnalyses(analyses), {
      dateKey: "2026-08-09",
      timeZone: "America/Vancouver",
    });
    const firstSlug = scene.rows[0].model;
    const labeled = renderCompareBoardSvg(scene, {
      modelLabels: { [firstSlug]: "Club HRDPS 2.5k" },
    });
    expect(labeled).toContain(">Club HRDPS 2.5k</text>");
  });

  it("clips model and launch columns, emits intrinsic dimensions, and switches role to group when interactive", () => {
    expect(svg).toContain('id="meteo-board-col-model-clip"');
    expect(svg).toContain('id="meteo-board-col-launch-clip"');
    expect(svg).toContain('clip-path="url(#meteo-board-col-model-clip)"');
    expect(svg).toContain('clip-path="url(#meteo-board-col-launch-clip)"');
    const vb = svg.match(/viewBox="0 0 (\d+) (\d+)"/);
    expect(vb).not.toBeNull();
    expect(svg).toContain(`width="${vb![1]}" height="${vb![2]}"`);

    const analyses = boardAnalyses();
    const scene = buildCompareBoardScene(analyses, compareAnalyses(analyses), {
      dateKey: "2026-08-09",
      timeZone: "America/Vancouver",
    });
    const interactive = renderCompareBoardSvg(scene, {
      onSelectModel: () => {},
      modelLabels: {
        [scene.rows[0].model]: "Very Long Experimental Regional Model Name That Would Overflow",
      },
    });
    expect(interactive).toContain('role="group"');
    expect(interactive).toContain('role="button"');
    expect(interactive).toContain("meteo-briefing-compare-row");
    expect(interactive).toContain("…");
  });

  it("adapts compareBoardLayout, SVG width, and hit-testing cleanly to responsive container widths", () => {
    const analyses = boardAnalyses();
    const scene = buildCompareBoardScene(analyses, compareAnalyses(analyses), {
      dateKey: "2026-08-09",
      timeZone: "America/Vancouver",
    });

    // Omitting widthPx preserves the canonical 1012px reference layout.
    expect(compareBoardLayout()).toBe(COMPARE_BOARD_LAYOUT);

    // Wide containers expand timeline lane and text columns to fill 100% cleanly.
    const wideLayout = compareBoardLayout(1310);
    expect(wideLayout.width).toBe(1310);
    expect(wideLayout.cols.lane.w).toBeGreaterThan(COMPARE_BOARD_LAYOUT.cols.lane.w);
    expect(wideLayout.cols.model.w).toBeGreaterThan(COMPARE_BOARD_LAYOUT.cols.model.w);
    const wideSvg = renderCompareBoardSvg(scene, { widthPx: 1310 });
    expect(wideSvg).toContain('viewBox="0 0 1310 ');
    expect(wideSvg).toContain('width="1310"');

    // Mid-width containers (e.g. 956px) trim the timeline lane without triggering overflow.
    const midLayout = compareBoardLayout(956);
    expect(midLayout.width).toBe(956);
    expect(midLayout.cols.lane.w).toBeLessThan(COMPARE_BOARD_LAYOUT.cols.lane.w);

    // Narrow mobile widths clamp at COMPARE_BOARD_MIN_WIDTH so columns stay legible when scrolling.
    const narrowLayout = compareBoardLayout(360);
    expect(narrowLayout.width).toBe(COMPARE_BOARD_MIN_WIDTH);
    expect(compareBoardDimensions(scene, { widthPx: 360 }).width).toBe(COMPARE_BOARD_MIN_WIDTH);

    // Hit-testing uses the same responsive column boundaries.
    const laneMidX = wideLayout.cols.lane.x + wideLayout.cols.lane.w / 2;
    const hit = compareBoardHitTest(scene, laneMidX, wideLayout.headHeight + 10, { widthPx: 1310 });
    expect(hit?.column).toBe("lane");
    expect(hit?.laneFraction).toBeCloseTo(0.5, 4);
    const stormsHit = compareBoardHitTest(
      scene,
      wideLayout.cols.storms.x + 10,
      wideLayout.headHeight + 10,
      { widthPx: 1310 },
    );
    expect(stormsHit?.column).toBe("storms");
  });
});
