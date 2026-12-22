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
  MeteogramKeyElement,
  SiteOverviewElement,
  SoundingElement,
} from "../src/elements/index.js";
import { requestBriefingContext } from "../src/elements/lib/context.js";
import { buildMeteogramScene } from "../src/scene/index.js";
import type { TransportFetch, TransportResponse } from "../src/transport.js";
import {
  catalogue,
  deterministicProfile,
  manifest,
  runsIndex,
  sitesCatalogue,
} from "./fixtures.js";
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
  it("registers all 8 custom elements idempotently", () => {
    defineMeteoBriefingElements();
    expect(Object.keys(meteoBriefingElementTags)).toHaveLength(8);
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

  it("renders <meteo-forecast-deck src='...'> with live catalogues, site picker, model/day pills, agreement bar, and companion toggle", async () => {
    const BASE = "https://deck.test/data";
    const ok = (body: unknown): TransportResponse => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify(body),
    });
    const notFound = (): TransportResponse => ({ ok: false, status: 404, text: async () => "" });

    const hrdpsEntry = catalogue().models.find((m) => m.slug === "hrdps-continental")!;
    const twoModelCat = {
      ...catalogue(),
      models: [hrdpsEntry, { ...hrdpsEntry, slug: "gdps", label: "GDPS 15k" }],
      smokeModels: [],
      observationModels: [],
    };
    const makeProfile = (model: string, siteId: string, siteName: string) => {
      const base = twoDayForecast();
      return {
        ...base,
        model,
        site: { ...base.site, id: siteId, name: siteName },
      };
    };
    const sampleRef = twoDayForecast().run.referenceTime;
    const deckRuns = {
      ...runsIndex(),
      runs: {
        "hrdps-continental": { referenceTime: sampleRef, generatedAt: sampleRef },
        gdps: { referenceTime: sampleRef, generatedAt: sampleRef },
      },
    };
    const makeManifest = (model: string) => ({
      ...manifest(),
      model,
      referenceTime: sampleRef,
      generatedAt: sampleRef,
    });

    const fetch: TransportFetch = async (url) => {
      if (url === `${BASE}/models.json`) return ok(twoModelCat);
      if (url === `${BASE}/sites.json`) return ok(sitesCatalogue());
      if (url === `${BASE}/site-context.json`) return notFound();
      if (url === `${BASE}/runs.json`) return ok(deckRuns);
      if (url === `${BASE}/hrdps-continental/manifest.json`)
        return ok(makeManifest("hrdps-continental"));
      if (url === `${BASE}/gdps/manifest.json`) return ok(makeManifest("gdps"));
      if (url === `${BASE}/hrdps-continental/sites/dundee.json`)
        return ok(makeProfile("hrdps-continental", "dundee", "Dundee"));
      if (url === `${BASE}/gdps/sites/dundee.json`)
        return ok(makeProfile("gdps", "dundee", "Dundee"));
      if (url === `${BASE}/hrdps-continental/sites/red-mountain.json`)
        return ok(makeProfile("hrdps-continental", "red-mountain", "Red Mtn"));
      if (url === `${BASE}/gdps/sites/red-mountain.json`)
        return ok(makeProfile("gdps", "red-mountain", "Red Mtn"));
      return notFound();
    };

    const deck = document.createElement("meteo-forecast-deck") as ForecastDeckElement;
    deck.fetch = fetch;
    deck.setAttribute("src", BASE);
    deck.setAttribute("poll-interval-ms", "0");
    document.body.append(deck);

    // Wait for async fetch to settle
    await vi.waitFor(() => {
      expect(deck.querySelector("h2.meteo-briefing-title")?.textContent).toBe("Dundee");
      expect(deck.querySelector("svg.meteo-gram")).not.toBeNull();
    });

    // Run subtitle, site picker, catalogue-labeled model pills (group + aria-pressed), day pills, agreement bar!
    expect(deck.querySelector("p.meteo-briefing-subtitle")?.textContent).toContain("run ");
    expect(deck.querySelector("select.meteo-briefing-select")).not.toBeNull();
    expect(deck.querySelector('[role="tablist"]')).toBeNull();
    expect(deck.querySelector('[role="tab"]')).toBeNull();

    const modelGroup = deck.querySelector('[aria-label="Forecast models"]') as HTMLElement;
    expect(modelGroup).not.toBeNull();
    expect(modelGroup.getAttribute("role")).toBe("group");
    const hrdpsLabel = twoModelCat.models.find((m) => m.slug === "hrdps-continental")!.label;
    const gdpsLabel = twoModelCat.models.find((m) => m.slug === "gdps")!.label;
    expect(modelGroup.textContent).toContain(hrdpsLabel);
    expect(modelGroup.textContent).toContain(gdpsLabel);

    // Day pills computed in local timeZone (2 days, not 3 UTC dates!)
    const dayGroup = deck.querySelector('[aria-label="Forecast days"]') as HTMLElement;
    expect(dayGroup.querySelectorAll("button.meteo-briefing-pill")).toHaveLength(2);

    // Clicking a model pill dispatches bubbling meteo-model-select
    const onModel = vi.fn();
    deck.addEventListener("meteo-model-select", (ev) => {
      onModel((ev as CustomEvent<{ model: string }>).detail.model);
    });
    const gdpsBtn = [...modelGroup.querySelectorAll("button")].find(
      (b) => b.textContent === gdpsLabel,
    )!;
    gdpsBtn.click();
    expect(onModel).toHaveBeenCalledWith("gdps");

    // Companion Hide/Show toggle works
    const toggleBtn = [
      ...deck.querySelectorAll<HTMLButtonElement>("button.meteo-briefing-pill"),
    ].find((b) => /sounding & hodograph/i.test(b.textContent ?? ""))!;
    expect(toggleBtn.getAttribute("aria-expanded")).toBe("true");
    toggleBtn.click();
    expect(deck.querySelector("meteo-sounding")).toBeNull();
    const showBtn = [
      ...deck.querySelectorAll<HTMLButtonElement>("button.meteo-briefing-pill"),
    ].find((b) => /sounding & hodograph/i.test(b.textContent ?? ""))!;
    showBtn.click();
    expect(deck.querySelector("meteo-sounding")).not.toBeNull();

    // <meteo-meteogram> shows controls by default inside deck
    const gram = deck.querySelector("meteo-meteogram")!;
    expect(gram.querySelector(".meteo-briefing-toolbar")?.children.length).toBeGreaterThan(0);
  });

  it("syncs units via meteo-units-change across all elements, caches CompareBoard/SiteOverview across hovers, and supports <meteo-meteogram-key>", () => {
    const provider = document.createElement("meteo-briefing") as BriefingElement;
    provider.forecasts = [...twoModelForecasts(), twoSiteForecasts()[1]];
    provider.launch = SCENE_LAUNCH;
    provider.setAttribute("time-zone", "America/Vancouver");

    const gram = document.createElement("meteo-meteogram") as MeteogramElement;
    gram.setAttribute("width-px", "600");
    const sounding = document.createElement("meteo-sounding") as SoundingElement;
    sounding.setAttribute("width-px", "420");
    const hodo = document.createElement("meteo-hodograph") as HodographElement;
    hodo.setAttribute("size-px", "300");
    const board = document.createElement("meteo-compare-board") as CompareBoardElement;
    const overview = document.createElement("meteo-site-overview") as SiteOverviewElement;

    provider.append(gram, sounding, hodo, board, overview);
    document.body.append(provider);

    // Meteogram shows controls by default and supports hide-controls opt-out
    expect(gram.querySelector('[aria-label^="Speed unit:"]')).not.toBeNull();

    // Capture CompareBoard SVG and SiteOverview table references before hover/keyboard selection
    const boardSvgBefore = board.querySelector("svg.meteo-board");
    const overviewTableBefore = overview.querySelector("table.meteo-briefing-table");
    const stage = gram.querySelector(".meteo-briefing-stage") as HTMLElement;
    stage.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    stage.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));

    // Hover/selection updates do NOT rebuild CompareBoard or SiteOverview DOM!
    expect(board.querySelector("svg.meteo-board")).toBe(boardSvgBefore);
    expect(overview.querySelector("table.meteo-briefing-table")).toBe(overviewTableBefore);

    // Toggling speed unit in <meteo-meteogram> syncs <meteo-hodograph> and <meteo-compare-board>!
    const speedBtn = gram.querySelector('[aria-label^="Speed unit:"]') as HTMLButtonElement;
    expect(speedBtn.textContent).toBe("km/h");
    speedBtn.click();
    expect(hodo.querySelector("svg.meteo-hodo")?.textContent).toContain("kt");
    expect(board.querySelector("svg.meteo-board")?.textContent).toContain("LAUNCH kt");

    // Keyboard navigation on Sounding & Hodograph elements + Isobar + Td + °F ΔTv
    const tempBtn = gram.querySelector('[aria-label^="Temperature unit:"]') as HTMLButtonElement;
    tempBtn.click(); // C -> F
    const soundingStage = sounding.querySelector(".meteo-briefing-stage") as HTMLElement;
    soundingStage.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    soundingStage.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    expect(sounding.textContent).toContain("Pinned");
    expect(sounding.textContent).toContain("Td");
    soundingStage.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(sounding.textContent).not.toContain("Pinned");

    const hodoStage = hodo.querySelector(".meteo-briefing-stage") as HTMLElement;
    hodoStage.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    hodoStage.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    expect(hodo.textContent).toContain("Pinned");
    expect(hodo.textContent).toContain("Isobar");
    expect(hodo.textContent).toContain("kPa");
    expect(hodo.querySelector(".meteo-hodo-note")).toBeNull();

    // hide-controls hides Meteogram toolbar
    gram.setAttribute("hide-controls", "");
    expect(gram.querySelector(".meteo-briefing-toolbar")?.children.length).toBe(0);

    // Standalone <meteo-meteogram-key> mounts strictly in SVG namespace
    const scene = buildMeteogramScene(deterministicSceneProfile(), {
      timeZone: "America/Vancouver",
      launch: SCENE_LAUNCH,
    });
    const keyEl = document.createElement("meteo-meteogram-key") as MeteogramKeyElement;
    keyEl.scene = scene;
    keyEl.setAttribute("max-width-px", "480");
    document.body.append(keyEl);
    expect(keyEl.querySelector("svg.meteo-gram-key")).not.toBeNull();
    assertAllSvgInSvgNamespace(keyEl);

    // Clearing stale subtitle/readout on "Hour not in profile"
    sounding.setAttribute("valid-at", "2099-01-01T00:00:00Z");
    expect(sounding.querySelector(".meteo-briefing-subtitle")?.textContent).toBe("");
    expect(sounding.querySelector(".meteo-briefing-readout")?.textContent).toBe("");
    hodo.setAttribute("valid-at", "2099-01-01T00:00:00Z");
    expect(hodo.querySelector(".meteo-briefing-subtitle")?.textContent).toBe("");
    expect(hodo.querySelector(".meteo-briefing-readout")?.textContent).toBe("");

    // aria-sort on <meteo-site-overview>
    const th = overview.querySelector("th[aria-sort]") as HTMLElement;
    expect(th.getAttribute("aria-sort")).toBe("none");
    (th.querySelector("button") as HTMLButtonElement).click();
    expect(overview.querySelector("th[aria-sort]")?.getAttribute("aria-sort")).toBe("ascending");
  });

  it("re-syncs already-connected <meteo-briefing> when fetch property changes and avoids double-triggering model select", async () => {
    const BASE = "https://resync.test/data";
    const ok = (body: unknown): TransportResponse => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify(body),
    });
    const notFound = (): TransportResponse => ({ ok: false, status: 404, text: async () => "" });
    const singleModelCat = {
      ...catalogue(),
      models: catalogue().models.filter((m) => m.slug === "hrdps-continental"),
      smokeModels: [],
      observationModels: [],
    };
    const fetch1 = vi.fn<TransportFetch>(async () => notFound());
    const fetch2 = vi.fn<TransportFetch>(async (url) => {
      if (url === `${BASE}/models.json`) return ok(singleModelCat);
      if (url === `${BASE}/sites.json`) return ok(sitesCatalogue());
      if (url === `${BASE}/site-context.json`) return notFound();
      if (url === `${BASE}/runs.json`) return ok(runsIndex());
      if (url === `${BASE}/hrdps-continental/manifest.json`) return ok(manifest());
      if (url === `${BASE}/hrdps-continental/sites/dundee.json`) return ok(deterministicProfile());
      return notFound();
    });

    const provider = document.createElement("meteo-briefing") as BriefingElement;
    provider.fetch = fetch1;
    provider.setAttribute("src", BASE);
    provider.setAttribute("poll-interval-ms", "0");
    document.body.append(provider);

    // Replace fetch after connected -> store recreates and loads via fetch2!
    provider.fetch = fetch2;
    await vi.waitFor(() => {
      expect(provider.store?.getSnapshot().activeForecast?.site.id).toBe("dundee");
    });
    expect(fetch2).toHaveBeenCalled();

    // MeteogramElement resets local unit toggle when programmatic .units or speed-unit attribute changes
    const gram = document.createElement("meteo-meteogram") as MeteogramElement;
    gram.profile = deterministicSceneProfile();
    gram.stationObservations = day1StationSeries();
    gram.setAttribute("width-px", "600");
    document.body.append(gram);
    const speedBtn = gram.querySelector('[aria-label^="Speed unit:"]') as HTMLButtonElement;
    speedBtn.click();
    expect(gram.querySelector('[aria-label^="Speed unit:"]')?.textContent).toBe("kt");
    gram.units = { speed: "mps" };
    expect(gram.querySelector('[aria-label^="Speed unit:"]')?.textContent).toBe("m/s");
    gram.setAttribute("speed-unit", "mph");
    expect(gram.querySelector('[aria-label^="Speed unit:"]')?.textContent).toBe("mph");

    // MeteogramElement readout includes Td, Air, and Obs
    const gramStage = gram.querySelector(".meteo-briefing-stage") as HTMLElement;
    // Escape on unpinned Meteogram does not call preventDefault() so parent dialogs still receive it.
    const idleEsc = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    gramStage.dispatchEvent(idleEsc);
    expect(idleEsc.defaultPrevented).toBe(false);

    gramStage.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(gram.querySelector(".meteo-briefing-readout")?.textContent).toContain("Td");
    expect(gram.querySelector(".meteo-briefing-readout")?.textContent).toContain("Air");

    const pinnedEsc = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    gramStage.dispatchEvent(pinnedEsc);
    expect(pinnedEsc.defaultPrevented).toBe(true);
  });

  it("fills wide containers in custom elements and recovers synchronously from hidden tabs", () => {
    const profile = deterministicSceneProfile();
    const fiveHourProfile = { ...profile, hours: profile.hours.slice(0, 5) };

    const gram = document.createElement("meteo-meteogram") as MeteogramElement;
    gram.profile = fiveHourProfile;
    gram.setAttribute("width-px", "1280");
    document.body.append(gram);
    expect(Number(gram.querySelector("svg.meteo-gram")?.getAttribute("width"))).toBe(1280);

    const board = document.createElement("meteo-compare-board") as CompareBoardElement;
    board.forecasts = twoModelForecasts();
    board.setAttribute("time-zone", "America/Vancouver");
    board.setAttribute("width-px", "1280");
    document.body.append(board);
    expect(Number(board.querySelector("svg.meteo-board")?.getAttribute("width"))).toBe(1280);

    // Mobile custom elements fit exact container width (zero horizontal scroll) and hold steady height.
    board.setAttribute("width-px", "368");
    expect(Number(board.querySelector("svg.meteo-board")?.getAttribute("width"))).toBe(368);
    gram.setAttribute("width-px", "368");
    expect(Number(gram.querySelector("svg.meteo-gram")?.getAttribute("width"))).toBe(368);
    const gramHeight = Number(gram.querySelector("svg.meteo-gram")?.getAttribute("height"));
    gram.stationObservations = day1StationSeries();
    expect(Number(gram.querySelector("svg.meteo-gram")?.getAttribute("height"))).toBe(gramHeight);

    // Simulate hidden tab mount (clientWidth = 0) followed by unhiding before ResizeObserver fires.
    class SilentResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    const origRO = globalThis.ResizeObserver;
    globalThis.ResizeObserver = SilentResizeObserver as unknown as typeof ResizeObserver;
    let fakeWidth = 0;
    const widthSpy = vi
      .spyOn(HTMLElement.prototype, "clientWidth", "get")
      .mockImplementation(() => fakeWidth);
    try {
      const hodo = document.createElement("meteo-hodograph") as HodographElement;
      hodo.profile = profile;
      document.body.append(hodo);
      // Starts at fallback width (320) while hidden.
      expect(Number(hodo.querySelector("svg.meteo-hodo")?.getAttribute("width"))).toBe(320);

      // Tab unhides and a re-render occurs before ResizeObserver ticks: picks up real width immediately.
      fakeWidth = 540;
      hodo.setAttribute("time-zone", "America/Vancouver");
      expect(Number(hodo.querySelector("svg.meteo-hodo")?.getAttribute("width"))).toBe(540);
      expect(Number(hodo.querySelector("svg.meteo-hodo")?.getAttribute("height"))).toBe(480);
    } finally {
      widthSpy.mockRestore();
      globalThis.ResizeObserver = origRO;
    }
  });

  it("reuses prepared MeteogramDataModel on horizontal resize and preserves toolbar buttons across hover/selection/resize", () => {
    const raw = deterministicSceneProfile();
    let levelReads = 0;
    const trackedProfile: SiteForecast = {
      ...raw,
      hours: raw.hours.map((hour) => {
        const storedLevels = hour.levels;
        const copy = { ...hour };
        Object.defineProperty(copy, "levels", {
          enumerable: true,
          get() {
            levelReads += 1;
            return storedLevels;
          },
        });
        return copy;
      }),
    };

    const provider = document.createElement("meteo-briefing") as BriefingElement;
    provider.profile = trackedProfile;
    provider.setAttribute("time-zone", "America/Vancouver");

    const gram = document.createElement("meteo-meteogram") as MeteogramElement;
    gram.setAttribute("width-px", "720");
    provider.append(gram);
    document.body.append(provider);

    const widthBefore = Number(gram.querySelector("svg.meteo-gram")?.getAttribute("width"));
    const readsAfterMount = levelReads;
    expect(readsAfterMount).toBeGreaterThan(0);

    const toolbarButtonsBefore = [...gram.querySelectorAll(".meteo-briefing-toolbar button")];
    expect(toolbarButtonsBefore.length).toBeGreaterThan(0);

    // Horizontal resizes must re-layout SVG width without re-preparing data from profile.hours.
    gram.setAttribute("width-px", "480");
    const widthAfterResize = Number(gram.querySelector("svg.meteo-gram")?.getAttribute("width"));
    expect(widthAfterResize).toBeLessThan(widthBefore);
    expect(levelReads).toBe(readsAfterMount);

    gram.setAttribute("width-px", "600");
    expect(levelReads).toBe(readsAfterMount);

    // Selection and ambient updates must NOT destroy or recreate toolbar button DOM nodes.
    const stage = gram.querySelector(".meteo-briefing-stage") as HTMLElement;
    stage.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    stage.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    const toolbarButtonsAfter = [...gram.querySelectorAll(".meteo-briefing-toolbar button")];
    expect(toolbarButtonsAfter).toHaveLength(toolbarButtonsBefore.length);
    for (let i = 0; i < toolbarButtonsBefore.length; i += 1) {
      expect(toolbarButtonsAfter[i]).toBe(toolbarButtonsBefore[i]);
    }

    // Toggling an overlay still invalidates data & updates the toolbar pressed state.
    const dewBtn = toolbarButtonsAfter.find((btn) => btn.textContent === "Dew point")!;
    expect(dewBtn.getAttribute("aria-pressed")).toBe("false");
    dewBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(levelReads).toBeGreaterThan(readsAfterMount);
    const dewBtnAfter = [...gram.querySelectorAll(".meteo-briefing-toolbar button")].find(
      (btn) => btn.textContent === "Dew point",
    )!;
    expect(dewBtnAfter.getAttribute("aria-pressed")).toBe("true");
  });

  it("memoizes BriefingElement getValue() across subscribers, preserves availableDays across validAt scrubs, and invalidates on every mutator", () => {
    const provider = document.createElement("meteo-briefing") as BriefingElement;
    const twoDay = twoDayForecast();
    const secondModel: SiteForecast = {
      ...scienceSceneProfile(),
      model: "gdps",
      site: { ...twoDay.site },
    };
    provider.forecasts = [twoDay, secondModel];
    provider.setAttribute("time-zone", "America/Vancouver");

    const subscriber = document.createElement("div");
    provider.append(subscriber);
    document.body.append(provider);

    const provision = requestBriefingContext(subscriber);
    expect(provision).not.toBeNull();

    // Repeated reads within the same state return the exact cached context reference.
    const ctx1 = provision!.getValue();
    const ctx2 = provision!.getValue();
    expect(ctx1).toBe(ctx2);

    // Scrubbing selectedValidAt produces a fresh context with the new instant,
    // while reusing cached availableDays, forecasts, and forecastsByModel without rescanning.
    const firstValidAt = twoDay.hours[5].validAt;
    const secondValidAt = twoDay.hours[6].validAt;
    provider.selectValidAt(firstValidAt);
    const scrub1 = provision!.getValue();
    expect(scrub1).not.toBe(ctx1);
    expect(scrub1.selectedValidAt).toBe(firstValidAt);
    expect(scrub1.availableDays).toBe(ctx1.availableDays);
    expect(scrub1.forecasts).toBe(ctx1.forecasts);
    expect(scrub1.forecastsByModel).toBe(ctx1.forecastsByModel);
    expect(provision!.getValue()).toBe(scrub1);

    provider.selectValidAt(secondValidAt);
    const scrub2 = provision!.getValue();
    expect(scrub2.selectedValidAt).toBe(secondValidAt);
    expect(scrub2.availableDays).toBe(ctx1.availableDays);

    // Changing time-zone invalidates both context and availableDays.
    provider.setAttribute("time-zone", "UTC");
    const utcCtx = provision!.getValue();
    expect(utcCtx.timeZone).toBe("UTC");
    expect(utcCtx.availableDays).not.toBe(ctx1.availableDays);

    // Other mutators (selectDay, selectModel, setUnits, attribute changes, batch) never leak stale cache.
    provider.selectDay(utcCtx.availableDays[1]);
    expect(provision!.getValue().selectedDay).toBe(utcCtx.availableDays[1]);
    expect(provision!.getValue().selectedValidAt).toBeNull();

    provider.selectModel("gdps");
    expect(provision!.getValue().selectedModel).toBe("gdps");
    expect(provision!.getValue().profile?.model).toBe("gdps");

    provider.setUnits({ speed: "kt" });
    expect(provision!.getValue().units.speed).toBe("kt");

    provider.setAttribute("valid-at", secondValidAt);
    expect(provision!.getValue().selectedValidAt).toBe(secondValidAt);

    // Inside batch(), reads immediately see updated state rather than pre-batch cache.
    let midBatchModel: string | null = null;
    provider.batch(() => {
      provider.selectModel(twoDay.model);
      midBatchModel = provision!.getValue().selectedModel;
      provider.selectValidAt(firstValidAt);
    });
    expect(midBatchModel).toBe(twoDay.model);
    expect(provision!.getValue().selectedValidAt).toBe(firstValidAt);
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

  it("keeps standalone React components free of BriefingProvider, client/store, transport, and zod", () => {
    const standalone = [
      "react/BriefingContext.ts",
      "react/components/Meteogram.tsx",
      "react/components/MeteogramKey.tsx",
      "react/components/Sounding.tsx",
      "react/components/Hodograph.tsx",
      "react/components/CompareBoard.tsx",
      "react/components/SiteOverviewBoard.tsx",
    ];
    for (const rel of standalone) {
      const text = readFileSync(join(srcRoot, rel), "utf8");
      // Only check runtime imports (not `import type`)
      const runtimeImports = [
        ...text.matchAll(/^import\s+(?!type\b)[^'"]*?\s+from\s+["']([^"']+)["']/gm),
      ].map((m) => m[1]);
      for (const spec of runtimeImports) {
        expect(spec, `${rel} must not runtime-import BriefingProvider`).not.toContain(
          "BriefingProvider",
        );
        expect(spec, `${rel} must not runtime-import client/store`).not.toMatch(
          /client\/(?:index|store)/,
        );
        expect(spec, `${rel} must not runtime-import transport or zod`).not.toMatch(
          /(?:transport|zod)/,
        );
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
