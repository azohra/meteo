// @vitest-environment jsdom
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { SiteForecast } from "../src/contract.js";
import type { ObservedStationSeries } from "../src/observations.js";
import {
  BriefingElement,
  CompareBoardElement,
  defineMeteoBriefingElements,
  ForecastDeckElement,
  HodographElement,
  meteoBriefingElementTags,
  MeteogramElement,
  SiteOverviewElement,
  SoundingElement,
} from "../src/elements/index.js";
import { deterministicSceneProfile, SCENE_LAUNCH, scienceSceneProfile } from "./scene-fixtures.js";

const SVG_NS = "http://www.w3.org/2000/svg";

beforeAll(() => {
  defineMeteoBriefingElements();
});

afterEach(() => {
  document.body.innerHTML = "";
});

function assertAllSvgInSvgNamespace(root: Element) {
  const svgs = root.querySelectorAll("svg");
  expect(svgs.length).toBeGreaterThan(0);
  for (const svg of svgs) {
    expect(svg.namespaceURI).toBe(SVG_NS);
    for (const child of svg.querySelectorAll("*")) {
      expect(child.namespaceURI).toBe(SVG_NS);
    }
  }
}

function twoModelForecasts(): SiteForecast[] {
  const hrdps = deterministicSceneProfile();
  const gdps: SiteForecast = {
    ...scienceSceneProfile(),
    model: "gdps",
    site: { ...hrdps.site },
  };
  return [hrdps, gdps];
}

function twoSiteForecasts(): SiteForecast[] {
  const dundee = deterministicSceneProfile();
  const mount7: SiteForecast = {
    ...scienceSceneProfile(),
    model: dundee.model,
    site: {
      ...dundee.site,
      id: "mount-7",
      name: "Mount 7",
      modelElevationM: 1950,
    },
  };
  return [dundee, mount7];
}

function twoDayForecast(): SiteForecast {
  const base = deterministicSceneProfile();
  const template = base.hours[0];
  const day1StartMs = Date.parse("2026-08-09T07:00:00Z");
  const day1Hours = Array.from({ length: 24 }, (_, idx) => ({
    ...template,
    validAt: new Date(day1StartMs + idx * 3_600_000).toISOString().replace(".000Z", "Z"),
    derived: { ...template.derived, thermalVelocityMps: idx === 12 ? 2.8 : 0.4 },
  }));
  const day2StartMs = Date.parse("2026-08-10T07:00:00Z");
  const day2Hours = Array.from({ length: 24 }, (_, idx) => ({
    ...template,
    validAt: new Date(day2StartMs + idx * 3_600_000).toISOString().replace(".000Z", "Z"),
    derived: { ...template.derived, thermalVelocityMps: idx === 15 ? 1.3 : 0.2 },
  }));
  return { ...base, hours: [...day1Hours, ...day2Hours] };
}

function day1StationSeries(): ObservedStationSeries {
  return {
    stationId: "dundee-top",
    stationName: "Dundee Summit",
    elevationM: 1485,
    points: [
      {
        observedAt: "2026-08-09T18:00:00Z",
        windSpeedMps: 4.1,
        windGustMps: 6.0,
        windDirectionDeg: 230,
        temperatureC: 20.5,
      },
    ],
  };
}

describe("Custom Elements (<meteo-briefing> family)", () => {
  it("registers all 7 custom elements idempotently", () => {
    defineMeteoBriefingElements();
    for (const [tag, ctor] of Object.entries(meteoBriefingElementTags)) {
      expect(customElements.get(tag)).toBe(ctor);
    }
  });

  it("mounts every SVG element in the strict SVG namespace across all chart custom elements", () => {
    const provider = document.createElement("meteo-briefing") as BriefingElement;
    provider.forecasts = twoModelForecasts();
    provider.launch = SCENE_LAUNCH;
    provider.setAttribute("time-zone", "America/Vancouver");

    const gram = document.createElement("meteo-meteogram") as MeteogramElement;
    gram.setAttribute("width-px", "560");
    const sounding = document.createElement("meteo-sounding") as SoundingElement;
    sounding.setAttribute("width-px", "420");
    const hodo = document.createElement("meteo-hodograph") as HodographElement;
    hodo.setAttribute("size-px", "300");
    const board = document.createElement("meteo-compare-board") as CompareBoardElement;

    provider.append(gram, sounding, hodo, board);
    document.body.append(provider);

    assertAllSvgInSvgNamespace(gram);
    assertAllSvgInSvgNamespace(sounding);
    assertAllSvgInSvgNamespace(hodo);
    assertAllSvgInSvgNamespace(board);
  });

  it("dispatches meteo-select from <meteo-meteogram> and syncs <meteo-sounding> & <meteo-hodograph> while preserving DOM", () => {
    const profile = deterministicSceneProfile();
    const provider = document.createElement("meteo-briefing") as BriefingElement;
    provider.profile = profile;
    provider.launch = SCENE_LAUNCH;
    provider.setAttribute("time-zone", "America/Vancouver");

    const gram = document.createElement("meteo-meteogram") as MeteogramElement;
    gram.setAttribute("width-px", "600");
    const sounding = document.createElement("meteo-sounding") as SoundingElement;
    sounding.setAttribute("width-px", "420");
    const hodo = document.createElement("meteo-hodograph") as HodographElement;
    hodo.setAttribute("size-px", "300");

    provider.append(gram, sounding, hodo);
    document.body.append(provider);

    const svgBefore = gram.querySelector("svg.meteo-gram");
    expect(svgBefore).not.toBeNull();

    const receivedEvents: Array<{ validAt: string; hourIndex: number; altitudeM: number | null }> =
      [];
    provider.addEventListener("meteo-select", (ev) => {
      receivedEvents.push(
        (ev as CustomEvent<{ validAt: string; hourIndex: number; altitudeM: number | null }>)
          .detail,
      );
    });

    // Step right twice via keyboard on <meteo-meteogram> stage.
    const stage = gram.querySelector(".meteo-briefing-stage") as HTMLElement;
    stage.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    stage.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));

    expect(receivedEvents.length).toBeGreaterThanOrEqual(2);
    const latest = receivedEvents.at(-1)!;
    expect(latest.validAt).toBeTruthy();

    // Mounting node & SVG were reused rather than torn down during selection updates!
    expect(gram.querySelector("svg.meteo-gram")).toBe(svgBefore);
    expect(gram.querySelector(".meteo-gram-selection-line")).not.toBeNull();

    // Provider propagated selectedValidAt to Sounding & Hodograph.
    const hhmm = latest.validAt.slice(11, 16);
    expect(sounding.querySelector("svg.meteo-sounding")?.getAttribute("aria-label")).toContain(
      hhmm,
    );
    expect(hodo.querySelector("svg.meteo-hodo")?.getAttribute("aria-label")).toContain(hhmm);

    // Changing an attribute (speed-unit) re-renders cleanly without wiping the pinned state!
    gram.setAttribute("speed-unit", "kt");
    expect(gram.querySelector(".meteo-briefing-readout-pin")?.textContent).toBe("Pinned");
    expect(gram.querySelector("svg.meteo-gram")?.namespaceURI).toBe(SVG_NS);
  });

  it("handles model switching via <meteo-compare-board> and site sorting/selection via <meteo-site-overview>", () => {
    const provider = document.createElement("meteo-briefing") as BriefingElement;
    provider.forecasts = twoModelForecasts();
    provider.launch = SCENE_LAUNCH;
    provider.setAttribute("time-zone", "America/Vancouver");
    provider.setAttribute("model", "hrdps-continental");

    const board = document.createElement("meteo-compare-board") as CompareBoardElement;
    provider.append(board);
    document.body.append(provider);

    const onModel = vi.fn();
    provider.addEventListener("meteo-model-select", (ev) => {
      onModel((ev as CustomEvent<{ model: string }>).detail.model);
    });

    const gdpsRow = board.querySelector('[aria-label="Select model gdps"]') as Element;
    expect(gdpsRow).not.toBeNull();
    gdpsRow.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(onModel).toHaveBeenCalledWith("gdps");
    expect(
      board.querySelector('[aria-label="Select model gdps"]')?.getAttribute("aria-pressed"),
    ).toBe("true");

    // Multi-site overview element
    const siteProvider = document.createElement("meteo-briefing") as BriefingElement;
    siteProvider.forecasts = twoSiteForecasts();
    siteProvider.setAttribute("time-zone", "America/Vancouver");
    const overview = document.createElement("meteo-site-overview") as SiteOverviewElement;
    siteProvider.append(overview);
    document.body.append(siteProvider);

    const onSite = vi.fn();
    siteProvider.addEventListener("meteo-site-select", (ev) => {
      onSite((ev as CustomEvent<{ siteId: string }>).detail.siteId);
    });

    const buttons = [...overview.querySelectorAll("button.meteo-briefing-row-btn")];
    const mount7Btn = buttons.find((b) => b.textContent?.includes("Mount 7"));
    expect(mount7Btn).toBeTruthy();
    mount7Btn!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(onSite).toHaveBeenCalledWith("mount-7");
  });

  it("renders turnkey <meteo-forecast-deck> with valid SVG namespaces throughout", () => {
    const deck = document.createElement("meteo-forecast-deck") as ForecastDeckElement;
    deck.forecasts = twoModelForecasts();
    deck.launch = SCENE_LAUNCH;
    deck.setAttribute("time-zone", "America/Vancouver");
    document.body.append(deck);

    expect(deck.querySelector("meteo-meteogram")).not.toBeNull();
    expect(deck.querySelector("meteo-sounding")).not.toBeNull();
    expect(deck.querySelector("meteo-hodograph")).not.toBeNull();
    expect(deck.querySelector("meteo-compare-board")).not.toBeNull();
    assertAllSvgInSvgNamespace(deck);
  });

  it("hides Live station pill on future days, applies daylight window, and renders key SVG in strict SVG namespace on <meteo-meteogram>", () => {
    const gram = document.createElement("meteo-meteogram") as MeteogramElement;
    gram.profile = twoDayForecast();
    gram.stationObservations = day1StationSeries();
    gram.overlays = { dewPoint: true };
    gram.setAttribute("time-zone", "America/Vancouver");
    gram.setAttribute("day", "2026-08-09");
    gram.setAttribute("width-px", "720");
    gram.setAttribute("show-controls", "");
    gram.setAttribute("show-key", "");
    document.body.append(gram);

    // Daylight window (15h) by default
    expect(gram.querySelectorAll(".meteo-gram-hour-tick")).toHaveLength(15);
    expect(gram.hasStationObservations).toBe(true);
    const pillLabels = () =>
      [...gram.querySelectorAll("button.meteo-briefing-pill")].map((b) => b.textContent);
    expect(pillLabels()).toContain("Live station");

    // Pre-enabled Dew point flips off on first click
    const dewBtn = [...gram.querySelectorAll("button.meteo-briefing-pill")].find(
      (b) => b.textContent === "Dew point",
    )!;
    expect(dewBtn.getAttribute("aria-pressed")).toBe("true");
    dewBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    const dewBtnAfter = [...gram.querySelectorAll("button.meteo-briefing-pill")].find(
      (b) => b.textContent === "Dew point",
    )!;
    expect(dewBtnAfter.getAttribute("aria-pressed")).toBe("false");

    // Key SVG is mounted in strict SVG namespace
    expect(gram.querySelector("svg.meteo-gram-key")).not.toBeNull();
    assertAllSvgInSvgNamespace(gram);

    // Future day hides Live station pill and include-night-hours expands to 24h
    gram.setAttribute("day", "2026-08-10");
    expect(gram.hasStationObservations).toBe(false);
    expect(pillLabels()).not.toContain("Live station");

    gram.setAttribute("include-night-hours", "");
    expect(gram.querySelectorAll(".meteo-gram-hour-tick")).toHaveLength(24);
  });

  it("resets selectedValidAt on <meteo-briefing> day change and scopes <meteo-sounding> & <meteo-hodograph> to active day", () => {
    const provider = document.createElement("meteo-briefing") as BriefingElement;
    provider.profile = twoDayForecast();
    provider.setAttribute("time-zone", "America/Vancouver");
    provider.setAttribute("day", "2026-08-09");

    const gram = document.createElement("meteo-meteogram") as MeteogramElement;
    gram.setAttribute("width-px", "600");
    const sounding = document.createElement("meteo-sounding") as SoundingElement;
    sounding.setAttribute("width-px", "420");
    const hodo = document.createElement("meteo-hodograph") as HodographElement;
    hodo.setAttribute("size-px", "300");

    provider.append(gram, sounding, hodo);
    document.body.append(provider);

    // Step to select an hour on Day 1
    const stage = gram.querySelector(".meteo-briefing-stage") as HTMLElement;
    stage.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(sounding.querySelector("svg")?.getAttribute("aria-label")).toContain("2026-08-09");

    // Switch day attribute to Day 2 -> resets validAt and scopes Sounding & Hodograph to Day 2 peak-w* (22:00Z)
    provider.setAttribute("day", "2026-08-10");
    expect(sounding.querySelector("svg")?.getAttribute("aria-label")).toContain(
      "2026-08-10 22:00 UTC",
    );
    expect(hodo.querySelector("svg")?.getAttribute("aria-label")).toContain("2026-08-10 22:00 UTC");
  });

  it("supports modelLabels & selectableModels on <meteo-compare-board> and neutral defaults on <meteo-site-overview>", () => {
    const board = document.createElement("meteo-compare-board") as CompareBoardElement;
    board.forecasts = twoModelForecasts();
    board.launch = SCENE_LAUNCH;
    board.setAttribute("time-zone", "America/Vancouver");
    board.modelLabels = { "hrdps-continental": "HRDPS 2.5k", gdps: "GDPS 15k" };
    board.selectableModels = new Set(["hrdps-continental"]);
    document.body.append(board);

    const onModel = vi.fn();
    board.addEventListener("meteo-model-select", (ev) => {
      onModel((ev as CustomEvent<{ model: string }>).detail.model);
    });

    expect(board.textContent).toContain("HRDPS 2.5k");
    expect(board.textContent).toContain("GDPS 15k");
    const gdpsRow = board.querySelector('[data-model="gdps"]') as Element;
    expect(gdpsRow.getAttribute("role")).toBeNull();
    gdpsRow.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(onModel).not.toHaveBeenCalled();

    const overview = document.createElement("meteo-site-overview") as SiteOverviewElement;
    const siteProvider = document.createElement("meteo-briefing") as BriefingElement;
    siteProvider.forecasts = twoSiteForecasts();
    siteProvider.setAttribute("time-zone", "America/Vancouver");
    siteProvider.append(overview);
    document.body.append(siteProvider);

    expect(overview.textContent).toContain("Site overview");
    expect(overview.textContent).toContain("with thermal/ridge window");
    expect(overview.textContent).not.toMatch(/Where to fly/i);
    expect(overview.textContent).not.toMatch(/\bflyable\b/i);
  });
});

describe("briefing boundary hygiene", () => {
  const srcRoot = join(import.meta.dirname, "..", "src");

  function walkTs(dir: string): string[] {
    const out: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) out.push(...walkTs(full));
      else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) out.push(full);
    }
    return out;
  }

  function importSpecifiers(source: string): string[] {
    const specs: string[] = [];
    for (const m of source.matchAll(/(?:import|export)\s+[^'"]*?\s+from\s+["']([^"']+)["']/g)) {
      specs.push(m[1]);
    }
    for (const m of source.matchAll(/import\s*\(\s*["']([^"']+)["']\s*\)/g)) {
      specs.push(m[1]);
    }
    return specs;
  }

  it("keeps react, react-dom, .css, and elements/register isolated to react/ and elements/", () => {
    const files = walkTs(srcRoot);
    for (const file of files) {
      const rel = relative(srcRoot, file);
      const specs = importSpecifiers(readFileSync(file, "utf8"));
      if (!rel.startsWith("react/")) {
        for (const s of specs) {
          expect(s, `${rel} must not import react`).not.toMatch(/^react($|\/|-dom)/);
        }
      }
      if (!rel.startsWith("elements/")) {
        for (const s of specs) {
          expect(s, `${rel} must not import elements/register`).not.toContain("elements/register");
        }
      }
      for (const s of specs) {
        expect(s, `${rel} must not side-effect import .css`).not.toMatch(/\.css$/);
      }
    }
  });

  it("keeps client/ and units.ts free of view imports, DOM globals, and node: builtins", () => {
    const files = [join(srcRoot, "units.ts"), ...walkTs(join(srcRoot, "client"))];
    for (const file of files) {
      const rel = relative(srcRoot, file);
      const text = readFileSync(file, "utf8");
      const specs = importSpecifiers(text);
      for (const s of specs) {
        expect(s, `${rel} must not import node:`).not.toMatch(/^node:/);
        expect(s, `${rel} must not import view modules`).not.toMatch(
          /(?:^|\/)(?:scene|svg|meteogram|sounding|hodograph|compare-board|react|elements)(?:\/|\.js|$)/,
        );
      }
    }
  });
});
