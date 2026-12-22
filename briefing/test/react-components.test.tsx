// @vitest-environment jsdom
import { StrictMode, useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SiteContext, SiteForecast } from "../src/contract.js";
import type { ObservedStationSeries } from "../src/observations.js";
import { buildMeteogramScene } from "../src/scene/index.js";
import type { TransportFetch, TransportResponse } from "../src/transport.js";
import {
  BriefingProvider,
  CompareBoard,
  ForecastDeck,
  Hodograph,
  Meteogram,
  MeteogramKey,
  SiteOverviewBoard,
  Sounding,
  useBriefing,
  useBriefingDataContext,
} from "../src/react/index.js";
import {
  catalogue,
  deterministicProfile,
  manifest,
  runsIndex,
  sitesCatalogue,
} from "./fixtures.js";
import { deterministicSceneProfile, SCENE_LAUNCH, scienceSceneProfile } from "./scene-fixtures.js";

afterEach(() => {
  cleanup();
});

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
  // Day 1 (2026-08-09 PDT): full 24h day peaking at w* = 2.8 at 19:00Z (12:00 PDT)
  const day1StartMs = Date.parse("2026-08-09T07:00:00Z");
  const day1Hours = Array.from({ length: 24 }, (_, idx) => {
    const validAt = new Date(day1StartMs + idx * 3_600_000).toISOString().replace(".000Z", "Z");
    const wStar = idx === 12 ? 2.8 : idx >= 9 && idx <= 17 ? 1.4 : 0.1;
    return {
      ...template,
      validAt,
      derived: { ...template.derived, thermalVelocityMps: wStar },
    };
  });
  // Day 2 (2026-08-10 PDT): full 24h day peaking at lower w* = 1.3 at 22:00Z (15:00 PDT)
  const day2StartMs = Date.parse("2026-08-10T07:00:00Z");
  const day2Hours = Array.from({ length: 24 }, (_, idx) => {
    const validAt = new Date(day2StartMs + idx * 3_600_000).toISOString().replace(".000Z", "Z");
    const wStar = idx === 15 ? 1.3 : idx >= 10 && idx <= 17 ? 0.7 : 0.1;
    return {
      ...template,
      validAt,
      derived: { ...template.derived, thermalVelocityMps: wStar },
    };
  });
  return { ...base, hours: [...day1Hours, ...day2Hours] };
}

function day1StationSeries(): ObservedStationSeries {
  return {
    stationId: "dundee-top",
    stationName: "Dundee Summit",
    elevationM: 1485,
    points: [
      {
        observedAt: "2026-08-09T17:00:00Z",
        windSpeedMps: 3.4,
        windGustMps: 5.0,
        windDirectionDeg: 225,
        temperatureC: 19.5,
      },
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

function mockSvgRect(svg: SVGSVGElement, width = 600, height = 560) {
  vi.spyOn(svg, "getBoundingClientRect").mockReturnValue({
    left: 0,
    top: 0,
    right: width,
    bottom: height,
    width,
    height,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
}

describe("React briefing components", () => {
  it("renders interactive Meteogram with pointer hover, click pin, keyboard navigation, unit switch, and overlay toggles", () => {
    const profile = deterministicSceneProfile();
    const onSelect = vi.fn();

    const { container } = render(
      <Meteogram
        profile={profile}
        timeZone="America/Vancouver"
        launch={SCENE_LAUNCH}
        widthPx={600}
        onSelect={onSelect}
      />,
    );

    const svg = container.querySelector("svg.meteo-gram") as SVGSVGElement;
    expect(svg).not.toBeNull();
    expect(svg.namespaceURI).toBe("http://www.w3.org/2000/svg");
    mockSvgRect(svg, 600, 560);

    // Pointer hover updates readout and shows selection layer.
    fireEvent.pointerMove(svg, { clientX: 250, clientY: 320 });
    expect(container.querySelector(".meteo-gram-interactive-layer")).not.toBeNull();
    expect(onSelect).toHaveBeenCalled();

    // Click pins the hour and shows Pinned badge on pointer leave.
    fireEvent.click(svg, { clientX: 250, clientY: 320 });
    fireEvent.pointerLeave(svg);
    expect(screen.getByText("Pinned")).toBeTruthy();

    // Keyboard navigation steps hour & level, Escape unpins.
    const stage = container.querySelector(".meteo-briefing-stage") as HTMLElement;
    const beforeCalls = onSelect.mock.calls.length;
    fireEvent.keyDown(stage, { key: "ArrowRight" });
    expect(onSelect.mock.calls.length).toBeGreaterThan(beforeCalls);
    const rightEvent = onSelect.mock.calls.at(-1)?.[0];
    expect(rightEvent?.pinned).toBe(true);

    fireEvent.keyDown(stage, { key: "ArrowUp" });
    fireEvent.keyDown(stage, { key: "ArrowLeft" });
    fireEvent.keyDown(stage, { key: "Escape" });
    expect(screen.queryByText("Pinned")).toBeNull();

    // Unit toggle buttons cycle km/h -> kt, m -> ft, °C -> °F.
    const speedBtn = screen.getByRole("button", { name: /Speed unit:/i });
    expect(speedBtn.textContent).toBe("km/h");
    fireEvent.click(speedBtn);
    expect(speedBtn.textContent).toBe("kt");

    const altBtn = screen.getByRole("button", { name: /Altitude unit:/i });
    expect(altBtn.textContent).toBe("m");
    fireEvent.click(altBtn);
    expect(altBtn.textContent).toBe("ft");
    expect(svg.textContent).toContain("ft");

    const tempBtn = screen.getByRole("button", { name: /Temperature unit:/i });
    expect(tempBtn.textContent).toBe("°C");
    fireEvent.click(tempBtn);
    expect(tempBtn.textContent).toBe("°F");

    // Overlay toggle enables Thermal index contours.
    const tiBtn = screen.getByRole("button", { name: "Thermal index" });
    expect(tiBtn.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(tiBtn);
    expect(tiBtn.getAttribute("aria-pressed")).toBe("true");
    expect(svg.querySelector('[class*="meteo-gram-ti-"]')).not.toBeNull();
  });

  it("syncs active hour from Meteogram to linked Sounding and Hodograph via BriefingProvider", () => {
    const profile = deterministicSceneProfile();

    function StatusProbe() {
      const ctx = useBriefing();
      return <span data-testid="active-valid-at">{ctx.selectedValidAt ?? ""}</span>;
    }

    const { container } = render(
      <BriefingProvider profile={profile} timeZone="America/Vancouver" launch={SCENE_LAUNCH}>
        <StatusProbe />
        <Meteogram widthPx={600} />
        <Sounding widthPx={420} />
        <Hodograph sizePx={300} />
      </BriefingProvider>,
    );

    const soundingSvg = container.querySelector("svg.meteo-sounding") as SVGSVGElement;
    const hodoSvg = container.querySelector("svg.meteo-hodo") as SVGSVGElement;
    expect(soundingSvg).not.toBeNull();
    expect(hodoSvg).not.toBeNull();

    // Interactive Sounding enables adiabats and buoyancy shading by default.
    expect(soundingSvg.querySelector(".meteo-sounding-dry-adiabat")).not.toBeNull();
    expect(soundingSvg.querySelector(".meteo-sounding-moist-adiabat")).not.toBeNull();

    // Stepping hour with ArrowRight on Meteogram updates BriefingProvider's selectedValidAt
    // AND updates Sounding & Hodograph aria-labels to match!
    const stage = container.querySelector(".meteo-briefing-stage") as HTMLElement;
    const beforeValidAt = screen.getByTestId("active-valid-at").textContent;
    fireEvent.keyDown(stage, { key: "ArrowRight" });
    fireEvent.keyDown(stage, { key: "ArrowRight" });
    const afterValidAt = screen.getByTestId("active-valid-at").textContent;
    expect(afterValidAt).toBeTruthy();
    expect(afterValidAt).not.toBe(beforeValidAt);

    // Sounding & Hodograph follow the newly selected hour.
    const hhmm = afterValidAt!.slice(11, 16);
    expect(soundingSvg.getAttribute("aria-label")).toContain(hhmm);
    expect(hodoSvg.getAttribute("aria-label")).toContain(hhmm);
  });

  it("switches active model when clicking a CompareBoard row", () => {
    const forecasts = twoModelForecasts();

    function ModelProbe() {
      const ctx = useBriefing();
      return <span data-testid="active-model">{ctx.selectedModel ?? ""}</span>;
    }

    const { container } = render(
      <BriefingProvider
        forecasts={forecasts}
        defaultModel="hrdps-continental"
        timeZone="America/Vancouver"
        launch={SCENE_LAUNCH}
      >
        <ModelProbe />
        <CompareBoard />
      </BriefingProvider>,
    );

    expect(screen.getByTestId("active-model").textContent).toBe("hrdps-continental");
    const gdpsRow = container.querySelector('[aria-label="Select model gdps"]');
    expect(gdpsRow).not.toBeNull();
    fireEvent.click(gdpsRow!);
    expect(screen.getByTestId("active-model").textContent).toBe("gdps");
  });

  it("renders sortable SiteOverviewBoard with neutral factual defaults and selects site on click", () => {
    const forecasts = twoSiteForecasts();
    const onSelectSite = vi.fn();

    const { container } = render(
      <BriefingProvider forecasts={forecasts} timeZone="America/Vancouver">
        <SiteOverviewBoard onSelectSite={onSelectSite} />
      </BriefingProvider>,
    );

    const table = screen.getByRole("table", { name: /Site overview/i });
    expect(container.textContent).toContain("with thermal/ridge window");
    expect(container.textContent).not.toMatch(/Where to fly/i);
    expect(container.textContent).not.toMatch(/\bflyable\b/i);
    expect(within(table).getByText("Dundee")).toBeTruthy();
    expect(within(table).getByText("Mount 7")).toBeTruthy();

    // Sort by Site name header button
    const siteSortBtn = within(table).getByRole("button", { name: /Site/i });
    fireEvent.click(siteSortBtn);

    // Click Mount 7 site button
    const mount7Btn = within(table).getByRole("button", { name: /Mount 7/i });
    fireEvent.click(mount7Btn);
    expect(onSelectSite).toHaveBeenCalledTimes(1);
    expect(onSelectSite.mock.calls[0][0]).toBe("mount-7");

    // Configurable title and ranked mode still work when opted in
    cleanup();
    const ranked = render(
      <BriefingProvider forecasts={forecasts} timeZone="America/Vancouver">
        <SiteOverviewBoard title="Kootenay sites" mode="ranked" />
      </BriefingProvider>,
    );
    expect(screen.getByRole("table", { name: /Kootenay sites/i })).toBeTruthy();
    expect(ranked.container.textContent).toContain("clear of flags");
  });

  it("emits zero React console.error warnings during hover, click, and arrow keys inside BriefingProvider", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const profile = deterministicSceneProfile();
      const onSelect = vi.fn();
      const { container } = render(
        <BriefingProvider profile={profile} timeZone="America/Vancouver" launch={SCENE_LAUNCH}>
          <Meteogram widthPx={600} onSelect={onSelect} />
          <Sounding widthPx={420} />
          <Hodograph sizePx={300} />
        </BriefingProvider>,
      );

      const svg = container.querySelector("svg.meteo-gram") as SVGSVGElement;
      const stage = container.querySelector(".meteo-briefing-stage") as HTMLElement;
      mockSvgRect(svg, 600, 560);

      fireEvent.pointerMove(svg, { clientX: 250, clientY: 320 });
      fireEvent.pointerMove(svg, { clientX: 310, clientY: 280 });
      fireEvent.click(svg, { clientX: 310, clientY: 280 });
      fireEvent.pointerLeave(svg);
      fireEvent.keyDown(stage, { key: "ArrowRight" });
      fireEvent.keyDown(stage, { key: "ArrowUp" });
      fireEvent.keyDown(stage, { key: "ArrowLeft" });
      fireEvent.keyDown(stage, { key: "ArrowDown" });
      fireEvent.keyDown(stage, { key: "Escape" });

      expect(onSelect).toHaveBeenCalled();
      expect(errorSpy).not.toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("flips pre-enabled overlays on the very first click and keeps Live station toggleable", () => {
    const profile = deterministicSceneProfile();
    render(
      <Meteogram
        profile={profile}
        timeZone="America/Vancouver"
        launch={SCENE_LAUNCH}
        overlays={{ dewPoint: true, stationObservations: false }}
        stationObservations={day1StationSeries()}
        widthPx={600}
      />,
    );

    const dewBtn = screen.getByRole("button", { name: "Dew point" });
    expect(dewBtn.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(dewBtn);
    expect(dewBtn.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(dewBtn);
    expect(dewBtn.getAttribute("aria-pressed")).toBe("true");

    const stnBtn = screen.getByRole("button", { name: "Live station" });
    expect(stnBtn.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(stnBtn);
    expect(stnBtn.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(stnBtn);
    expect(stnBtn.getAttribute("aria-pressed")).toBe("false");
  });

  it("hides the Live station pill on future days with no overlapping observations", () => {
    const profile = twoDayForecast();
    const obs = day1StationSeries();

    const { rerender } = render(
      <Meteogram
        profile={profile}
        timeZone="America/Vancouver"
        dateKey="2026-08-09"
        stationObservations={obs}
        widthPx={600}
      />,
    );
    expect(screen.getByRole("button", { name: "Live station" })).toBeTruthy();

    rerender(
      <Meteogram
        profile={profile}
        timeZone="America/Vancouver"
        dateKey="2026-08-10"
        stationObservations={obs}
        widthPx={600}
      />,
    );
    expect(screen.queryByRole("button", { name: "Live station" })).toBeNull();
  });

  it("scopes Sounding/Hodograph fallback to selectedDay and resets uncontrolledValidAt on controlled day change", () => {
    const profile = twoDayForecast();

    function ValidAtProbe() {
      const ctx = useBriefing();
      return <span data-testid="valid-at-probe">{ctx.selectedValidAt ?? ""}</span>;
    }

    const { container, rerender } = render(
      <BriefingProvider
        profile={profile}
        selectedDay="2026-08-09"
        timeZone="America/Vancouver"
        launch={SCENE_LAUNCH}
      >
        <ValidAtProbe />
        <Meteogram widthPx={600} />
        <Sounding widthPx={420} />
        <Hodograph sizePx={300} />
      </BriefingProvider>,
    );

    // Day 1 default peak-w* is 2026-08-09T19:00:00Z
    expect(container.querySelector("svg.meteo-sounding")?.getAttribute("aria-label")).toContain(
      "2026-08-09 19:00 UTC",
    );

    // Select an hour on Day 1 via Meteogram arrow key
    const stage = container.querySelector(".meteo-briefing-stage") as HTMLElement;
    fireEvent.keyDown(stage, { key: "ArrowRight" });
    expect(screen.getByTestId("valid-at-probe").textContent).toContain("2026-08-09");

    // Switch controlled selectedDay externally to Day 2
    rerender(
      <BriefingProvider
        profile={profile}
        selectedDay="2026-08-10"
        timeZone="America/Vancouver"
        launch={SCENE_LAUNCH}
      >
        <ValidAtProbe />
        <Meteogram widthPx={600} />
        <Sounding widthPx={420} />
        <Hodograph sizePx={300} />
      </BriefingProvider>,
    );

    // Provider cleared uncontrolledValidAt and Sounding/Hodograph fall back to Day 2's peak-w* (22:00Z), NOT Day 1's!
    expect(screen.getByTestId("valid-at-probe").textContent).toBe("");
    expect(container.querySelector("svg.meteo-sounding")?.getAttribute("aria-label")).toContain(
      "2026-08-10 22:00 UTC",
    );
    expect(container.querySelector("svg.meteo-hodo")?.getAttribute("aria-label")).toContain(
      "2026-08-10 22:00 UTC",
    );
  });

  it("applies daylight display window for dateKey by default and allows opt-in includeNightHours", () => {
    const profile = twoDayForecast();
    const { container, rerender } = render(
      <Meteogram
        profile={profile}
        timeZone="America/Vancouver"
        dateKey="2026-08-09"
        widthPx={720}
      />,
    );
    const daylightTicks = [...container.querySelectorAll(".meteo-gram-hour-tick")].map(
      (n) => n.textContent,
    );
    expect(daylightTicks).toHaveLength(15);
    expect(daylightTicks[0]).toBe("7");
    expect(daylightTicks.at(-1)).toBe("21");

    rerender(
      <Meteogram
        profile={profile}
        timeZone="America/Vancouver"
        dateKey="2026-08-09"
        includeNightHours
        widthPx={720}
      />,
    );
    const allTicks = [...container.querySelectorAll(".meteo-gram-hour-tick")].map(
      (n) => n.textContent,
    );
    expect(allTicks).toHaveLength(24);
    expect(allTicks[0]).toBe("0");
    expect(allTicks.at(-1)).toBe("23");
  });

  it("supports club-ergonomic Meteogram props (markerStride, stripLabels, svgHeightPx, onUnitsChange, showKey) and standalone MeteogramKey", () => {
    const profile = deterministicSceneProfile();
    const onUnitsChange = vi.fn();

    const { container } = render(
      <Meteogram
        profile={profile}
        timeZone="America/Vancouver"
        launch={SCENE_LAUNCH}
        widthPx={600}
        svgHeightPx={540}
        markerStride={{ cloudBase: 2, usableLiftTop: 2 }}
        stripLabels={{ thermalStrength: "LIFT" }}
        onUnitsChange={onUnitsChange}
        showKey
      />,
    );

    const gramSvg = container.querySelector("svg.meteo-gram:not(.meteo-gram-key)") as SVGSVGElement;
    expect(gramSvg.getAttribute("viewBox")).toMatch(/ 540$/);
    expect(gramSvg.textContent).toContain("LIFT");
    expect(gramSvg.querySelectorAll(".meteo-gram-marker-cloud").length).toBeGreaterThan(1);

    // Inline key renders matching entries
    const keySvg = container.querySelector("svg.meteo-gram-key") as SVGSVGElement;
    expect(keySvg).not.toBeNull();
    expect(keySvg.textContent).toContain("Usable lift");

    // Unit toggle invokes onUnitsChange with resolved units
    fireEvent.click(screen.getByRole("button", { name: /Speed unit:/i }));
    expect(onUnitsChange).toHaveBeenCalledTimes(1);
    expect(onUnitsChange.mock.calls[0][0].speed).toBe("kt");

    // Standalone MeteogramKey works from a scene directly
    const scene = buildMeteogramScene(profile, {
      timeZone: "America/Vancouver",
      launch: SCENE_LAUNCH,
    });
    const standalone = render(<MeteogramKey scene={scene} maxWidthPx={480} />);
    expect(standalone.container.querySelector("svg.meteo-gram-key")).not.toBeNull();
  });

  it("supports CompareBoard modelLabels and selectableModels to disable non-selectable rows", () => {
    const forecasts = twoModelForecasts();
    const onSelectModel = vi.fn();

    function ModelProbe() {
      const ctx = useBriefing();
      return <span data-testid="selected-model-probe">{ctx.selectedModel ?? ""}</span>;
    }

    const { container } = render(
      <BriefingProvider
        forecasts={forecasts}
        defaultModel="hrdps-continental"
        timeZone="America/Vancouver"
        launch={SCENE_LAUNCH}
      >
        <ModelProbe />
        <CompareBoard
          modelLabels={{ "hrdps-continental": "HRDPS 2.5k", gdps: "GDPS 15k" }}
          selectableModels={new Set(["hrdps-continental"])}
          onSelectModel={onSelectModel}
        />
      </BriefingProvider>,
    );

    expect(container.textContent).toContain("HRDPS 2.5k");
    expect(container.textContent).toContain("GDPS 15k");

    const hrdpsRow = container.querySelector('[data-model="hrdps-continental"]') as SVGGElement;
    const gdpsRow = container.querySelector('[data-model="gdps"]') as SVGGElement;
    expect(hrdpsRow.getAttribute("role")).toBe("button");
    expect(hrdpsRow.getAttribute("aria-label")).toBe("Select model HRDPS 2.5k");
    expect(gdpsRow.getAttribute("role")).toBeNull();
    expect(gdpsRow.getAttribute("tabindex")).toBeNull();

    // Clicking disabled gdps row does nothing
    fireEvent.click(gdpsRow);
    expect(onSelectModel).not.toHaveBeenCalled();
    expect(screen.getByTestId("selected-model-probe").textContent).toBe("hrdps-continental");

    // Clicking enabled hrdps row works
    fireEvent.click(hrdpsRow);
    expect(onSelectModel).toHaveBeenCalledTimes(1);
    expect(onSelectModel.mock.calls[0][0]).toBe("hrdps-continental");
  });

  it("renders turnkey ForecastDeck combining selector, Meteogram, Sounding, Hodograph, and CompareBoard", () => {
    const forecasts = twoModelForecasts();
    const { container } = render(
      <ForecastDeck forecasts={forecasts} timeZone="America/Vancouver" launch={SCENE_LAUNCH} />,
    );

    expect(container.querySelector("svg.meteo-gram")).not.toBeNull();
    expect(container.querySelector("svg.meteo-sounding")).not.toBeNull();
    expect(container.querySelector("svg.meteo-hodo")).not.toBeNull();
    expect(container.querySelector("svg.meteo-board")).not.toBeNull();

    // Toggle Sounding + Hodograph drawer off and back on.
    const drawerBtn = screen.getByRole("button", { name: /Sounding & Hodograph/i });
    expect(drawerBtn.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(drawerBtn);
    expect(container.querySelector("svg.meteo-sounding")).toBeNull();
    fireEvent.click(drawerBtn);
    expect(container.querySelector("svg.meteo-sounding")).not.toBeNull();
  });

  it("supports clean server-side rendering via renderToStaticMarkup without DOM errors", () => {
    const forecasts = twoModelForecasts();
    const html = renderToStaticMarkup(
      <ForecastDeck forecasts={forecasts} timeZone="America/Vancouver" launch={SCENE_LAUNCH} />,
    );
    expect(html).toContain("meteo-briefing-deck");
    expect(html).toContain('class="meteo-gram"');
    expect(html).toContain('class="meteo-sounding"');
    expect(html).toContain('class="meteo-hodo"');
    expect(html).toContain('class="meteo-board"');
  });

  it("survives React StrictMode mount -> cleanup -> remount with BriefingProvider baseUrl", async () => {
    const BASE = "https://strictmode.test/data";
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
    const fetch: TransportFetch = async (url) => {
      if (url === `${BASE}/models.json`) return ok(singleModelCat);
      if (url === `${BASE}/sites.json`) return ok(sitesCatalogue());
      if (url === `${BASE}/site-context.json`) return notFound();
      if (url === `${BASE}/runs.json`) return ok(runsIndex());
      if (url === `${BASE}/hrdps-continental/manifest.json`) return ok(manifest());
      if (url === `${BASE}/hrdps-continental/sites/dundee.json`) return ok(deterministicProfile());
      return notFound();
    };

    function Probe() {
      const ctx = useBriefing();
      return (
        <span data-testid="strict-status">
          {ctx.profile ? `${ctx.status}:${ctx.profile.site.id}` : ctx.status}
        </span>
      );
    }

    render(
      <StrictMode>
        <BriefingProvider baseUrl={BASE} fetch={fetch} pollIntervalMs={0}>
          <Probe />
        </BriefingProvider>
      </StrictMode>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("strict-status").textContent).toBe("ready:dundee");
    });
  });

  it("isolates hover selection updates from CompareBoard and SiteOverviewBoard via BriefingSelectionContext", () => {
    const forecasts = [...twoModelForecasts(), twoSiteForecasts()[1]];
    let dataRenders = 0;

    function DataSubscriberProbe() {
      dataRenders += 1;
      const data = useBriefingDataContext();
      return <span data-testid="data-model">{data?.selectedModel ?? ""}</span>;
    }

    const { container } = render(
      <BriefingProvider forecasts={forecasts} timeZone="America/Vancouver" launch={SCENE_LAUNCH}>
        <DataSubscriberProbe />
        <Meteogram widthPx={600} />
        <Sounding widthPx={420} />
        <Hodograph sizePx={300} />
        <CompareBoard />
        <SiteOverviewBoard />
      </BriefingProvider>,
    );

    const svg = container.querySelector("svg.meteo-gram") as SVGSVGElement;
    mockSvgRect(svg, 600, 560);
    const rendersBeforeHover = dataRenders;

    // Hover across several hours and leave -> Sounding/Hodograph follow, data subscribers never re-render!
    fireEvent.pointerMove(svg, { clientX: 200, clientY: 300 });
    fireEvent.pointerMove(svg, { clientX: 300, clientY: 280 });
    fireEvent.pointerMove(svg, { clientX: 400, clientY: 260 });
    fireEvent.pointerLeave(svg);

    expect(dataRenders).toBe(rendersBeforeHover);
  });

  it("reverts Sounding/Hodograph on Meteogram pointerLeave & Escape, and honors inbound selectedValidAt={null}", () => {
    const profile = deterministicSceneProfile();
    const defaultAriaLabel = () =>
      container.querySelector("svg.meteo-sounding")?.getAttribute("aria-label") ?? "";

    function ControlledHarness() {
      const [validAt, setValidAt] = useState<string | null>(null);
      return (
        <BriefingProvider
          profile={profile}
          timeZone="America/Vancouver"
          launch={SCENE_LAUNCH}
          selectedValidAt={validAt}
          onSelectValidAt={setValidAt}
        >
          <span data-testid="sel-valid-at">{validAt ?? "null"}</span>
          <button type="button" onClick={() => setValidAt(null)}>
            Clear validAt
          </button>
          <Meteogram widthPx={600} />
          <Sounding widthPx={420} />
          <Hodograph sizePx={300} />
        </BriefingProvider>
      );
    }

    const { container } = render(<ControlledHarness />);
    const initialSoundingLabel = defaultAriaLabel();
    const svg = container.querySelector("svg.meteo-gram") as SVGSVGElement;
    mockSvgRect(svg, 600, 560);

    // Hovering updates selectedValidAt; pointerLeave when unpinned resets it back to null!
    fireEvent.pointerMove(svg, { clientX: 140, clientY: 300 });
    expect(screen.getByTestId("sel-valid-at").textContent).not.toBe("null");
    fireEvent.pointerLeave(svg);
    expect(screen.getByTestId("sel-valid-at").textContent).toBe("null");
    expect(defaultAriaLabel()).toBe(initialSoundingLabel);

    // Pin an hour, hover another hour, leave -> snaps back to pinned hour!
    fireEvent.click(svg, { clientX: 140, clientY: 300 });
    const pinnedValidAt = screen.getByTestId("sel-valid-at").textContent;
    expect(pinnedValidAt).not.toBe("null");
    fireEvent.pointerMove(svg, { clientX: 420, clientY: 300 });
    expect(screen.getByTestId("sel-valid-at").textContent).not.toBe(pinnedValidAt);
    fireEvent.pointerLeave(svg);
    expect(screen.getByTestId("sel-valid-at").textContent).toBe(pinnedValidAt);

    // Escape unpins and clears selectedValidAt back to null!
    const stage = container.querySelector(".meteo-briefing-stage") as HTMLElement;
    fireEvent.keyDown(stage, { key: "Escape" });
    expect(screen.getByTestId("sel-valid-at").textContent).toBe("null");

    // Re-pin then clear externally via selectedValidAt={null} -> Meteogram unpins!
    fireEvent.click(svg, { clientX: 140, clientY: 300 });
    expect(screen.getByText("Pinned")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear validAt" }));
    expect(screen.queryByText("Pinned")).toBeNull();
  });

  it("supports launch={null} siteContext fallback, inline units stability, and Meteogram uncontrolled units prop", () => {
    const profile = deterministicSceneProfile();
    const siteContext: SiteContext = {
      schemaVersion: 2,
      generatedAt: "2026-08-09T00:00:00Z",
      sources: [
        {
          id: "glo30",
          product: "Copernicus GLO-30 DEM",
          kind: "surfaceModel",
          resolutionM: 30,
          licence: "Copernicus DEM licence",
          attribution: "Copernicus DEM",
          url: "https://registry.opendata.aws/copernicus-dem/",
        },
      ],
      sites: {
        [profile.site.id]: {
          elevation: { source: "glo30", elevationM: 1525 },
          terrain: {
            source: "glo30",
            elevationM: 1525,
            slopeDeg: 22,
            aspectDeg: 210,
            relief: [{ radiusKm: 3, minM: 600, maxM: 1900, percentile: 75 }],
          },
          landCover: {
            source: "glo30",
            atLaunch: "treeCover",
            fractions: [{ radiusKm: 1, byClass: { treeCover: 0.7, grassland: 0.3 } }],
          },
        },
      },
    };

    const seenUnitsRefs: unknown[] = [];
    function ContextProbe() {
      const ctx = useBriefingDataContext();
      seenUnitsRefs.push(ctx?.units);
      return <span data-testid="launch-elev">{ctx?.launch?.elevationM ?? "none"}</span>;
    }

    const { rerender } = render(
      <BriefingProvider
        profile={profile}
        siteContext={siteContext}
        launch={null}
        units={{ speed: "kt" }}
      >
        <ContextProbe />
      </BriefingProvider>,
    );
    expect(screen.getByTestId("launch-elev").textContent).toBe("1525");

    // Re-rendering with a new inline object with identical values preserves resolvedUnits reference!
    rerender(
      <BriefingProvider
        profile={profile}
        siteContext={siteContext}
        launch={null}
        units={{ speed: "kt" }}
      >
        <ContextProbe />
      </BriefingProvider>,
    );
    expect(seenUnitsRefs[0]).toBe(seenUnitsRefs[1]);

    // Standalone Meteogram with `units` prop but no `onUnitsChange` still lets toolbar toggle!
    cleanup();
    const { rerender: rerenderGram } = render(
      <Meteogram profile={profile} units={{ speed: "kt" }} widthPx={600} />,
    );
    const speedBtn = screen.getByRole("button", { name: /Speed unit:/i });
    expect(speedBtn.textContent).toBe("kt");
    fireEvent.click(speedBtn);
    expect(speedBtn.textContent).toBe("mph");
    // Updating `units` prop overrides local toggle cleanly.
    rerenderGram(<Meteogram profile={profile} units={{ speed: "mps" }} widthPx={600} />);
    expect(speedBtn.textContent).toBe("m/s");
  });

  it("renders compact Sounding & Hodograph with °F ΔTv, kPa Isobar, no duplicate caption, keyboard nav, and touch-safe copy", () => {
    const profile = deterministicSceneProfile();
    const { container } = render(
      <BriefingProvider
        profile={profile}
        timeZone="America/Vancouver"
        launch={SCENE_LAUNCH}
        defaultUnits={{ speed: "kmh", altitude: "m", temperature: "F", pressure: "kPa" }}
      >
        <Sounding widthPx={420} />
        <Hodograph sizePx={300} />
      </BriefingProvider>,
    );

    const soundingSvg = container.querySelector("svg.meteo-sounding") as SVGSVGElement;
    const hodoSvg = container.querySelector("svg.meteo-hodo") as SVGSVGElement;
    // Compact interactive Sounding height (<= 400)
    expect(Number(soundingSvg.getAttribute("height"))).toBeLessThanOrEqual(400);
    // Hodograph hides duplicate bottom caption when readout bar is visible
    expect(hodoSvg.querySelector(".meteo-hodo-note")).toBeNull();
    // Sounding & Hodograph readouts render concise instrument readouts with no tutorial filler.
    const soundingCard = container.querySelector(".meteo-briefing-sounding") as HTMLElement;
    expect(soundingCard.textContent).not.toContain("Trigger Tc");
    expect(soundingCard.textContent).not.toMatch(/hover or tap/i);
    expect(soundingCard.textContent).toContain("Sfc");
    expect(soundingCard.textContent).toContain("Td");

    // Keyboard navigation on Sounding shows °F ΔTv and Pinned badge, Escape unpins
    const soundingStage = soundingCard.querySelector(".meteo-briefing-stage") as HTMLElement;
    fireEvent.keyDown(soundingStage, { key: "ArrowUp" });
    fireEvent.keyDown(soundingStage, { key: "ArrowUp" });
    expect(soundingCard.textContent).toContain("Pinned");
    if (soundingCard.textContent?.includes("ΔTv")) {
      expect(soundingCard.textContent).toContain("°F");
    }
    fireEvent.keyDown(soundingStage, { key: "Escape" });
    expect(soundingCard.textContent).not.toContain("Pinned");

    // Keyboard navigation on Hodograph shows kPa Isobar and Pinned badge, Escape unpins
    const hodoCard = container.querySelector(".meteo-briefing-hodograph") as HTMLElement;
    expect(hodoCard.textContent).not.toMatch(/hover or tap/i);
    const hodoStage = hodoCard.querySelector(".meteo-briefing-stage") as HTMLElement;
    fireEvent.keyDown(hodoStage, { key: "ArrowUp" });
    fireEvent.keyDown(hodoStage, { key: "ArrowUp" });
    expect(hodoCard.textContent).toContain("Pinned");
    expect(hodoCard.textContent).toContain("Isobar");
    expect(hodoCard.textContent).toContain("kPa");
    fireEvent.keyDown(hodoStage, { key: "Escape" });
    expect(hodoCard.textContent).not.toContain("Pinned");
  });

  it("only calls preventDefault() on Escape when Meteogram, Sounding, or Hodograph actually clears a pin", () => {
    const profile = deterministicSceneProfile();
    const { container } = render(
      <BriefingProvider profile={profile} timeZone="America/Vancouver" launch={SCENE_LAUNCH}>
        <Meteogram widthPx={600} />
        <Sounding widthPx={420} />
        <Hodograph sizePx={300} />
      </BriefingProvider>,
    );

    const gramStage = container.querySelector(
      ".meteo-briefing-meteogram .meteo-briefing-stage",
    ) as HTMLElement;
    const soundingStage = container.querySelector(
      ".meteo-briefing-sounding .meteo-briefing-stage",
    ) as HTMLElement;
    const hodoStage = container.querySelector(
      ".meteo-briefing-hodograph .meteo-briefing-stage",
    ) as HTMLElement;

    for (const stage of [gramStage, soundingStage, hodoStage]) {
      const idleEscape = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      });
      stage.dispatchEvent(idleEscape);
      expect(idleEscape.defaultPrevented).toBe(false);
    }

    // Once pinned, Escape clears the pin AND calls preventDefault().
    fireEvent.keyDown(gramStage, { key: "ArrowRight" });
    const pinnedGramEsc = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    gramStage.dispatchEvent(pinnedGramEsc);
    expect(pinnedGramEsc.defaultPrevented).toBe(true);

    fireEvent.keyDown(soundingStage, { key: "ArrowUp" });
    const pinnedSoundingEsc = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    soundingStage.dispatchEvent(pinnedSoundingEsc);
    expect(pinnedSoundingEsc.defaultPrevented).toBe(true);

    fireEvent.keyDown(hodoStage, { key: "ArrowUp" });
    const pinnedHodoEsc = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    hodoStage.dispatchEvent(pinnedHodoEsc);
    expect(pinnedHodoEsc.defaultPrevented).toBe(true);
  });

  it("uses group + aria-pressed pills in ForecastDeck and aria-sort + no alerts + non-alert lee wave in SiteOverviewBoard", () => {
    const forecasts = twoModelForecasts();
    const { container } = render(
      <ForecastDeck forecasts={forecasts} timeZone="America/Vancouver" launch={SCENE_LAUNCH} />,
    );
    expect(container.querySelector('[role="tablist"]')).toBeNull();
    expect(container.querySelector('[role="tab"]')).toBeNull();
    const modelGroup = screen.getByRole("group", { name: "Forecast models" });
    const pressedBtns = within(modelGroup).getAllByRole("button");
    expect(pressedBtns.some((b) => b.getAttribute("aria-pressed") === "true")).toBe(true);
    expect(container.textContent).not.toContain("soaring window");

    cleanup();
    const siteForecasts = twoSiteForecasts();
    const { container: siteContainer } = render(
      <BriefingProvider forecasts={siteForecasts} timeZone="America/Vancouver">
        <SiteOverviewBoard />
      </BriefingProvider>,
    );
    const siteHeader = siteContainer.querySelector("th[aria-sort]") as HTMLElement;
    expect(siteHeader).not.toBeNull();
    expect(siteHeader.getAttribute("aria-sort")).toBe("none");
    fireEvent.click(within(siteHeader).getByRole("button"));
    expect(siteHeader.getAttribute("aria-sort")).toBe("ascending");
    fireEvent.click(within(siteHeader).getByRole("button"));
    expect(siteHeader.getAttribute("aria-sort")).toBe("descending");

    // Separate non-hazard "lee wave" (accent) from alert hazards and render "no alerts" when quiet
    cleanup();
    const { container: waveContainer } = render(
      <SiteOverviewBoard
        overview={{
          day: "2026-08-09",
          flyableSiteIds: ["wave-site", "quiet-site"],
          sites: [
            {
              siteId: "wave-site",
              siteName: "Wave Ridge",
              modes: ["thermal"],
              truncatedOrMissing: false,
              thermalWindow: null,
              ridgeWindow: null,
              launchAlignment: null,
              wind: { maxGustMps: 5, exceededLimits: [] },
              storms: { capVerdict: null, precipStartsAt: null },
              smoke: null,
              wave: { hasTrappedLeeWave: true, peakScorerDrop: 0.7 },
            } as unknown as import("../src/compare.js").SiteDaySummary,
            {
              siteId: "quiet-site",
              siteName: "Calm Valley",
              modes: [],
              truncatedOrMissing: false,
              thermalWindow: null,
              ridgeWindow: null,
              launchAlignment: null,
              wind: { maxGustMps: 2, exceededLimits: [] },
              storms: { capVerdict: null, precipStartsAt: null },
              smoke: null,
              wave: null,
            } as unknown as import("../src/compare.js").SiteDaySummary,
          ],
        }}
      />,
    );
    const waveBadge = [...waveContainer.querySelectorAll(".meteo-briefing-badge")].find(
      (el) => el.textContent === "lee wave",
    );
    expect(waveBadge?.getAttribute("data-tone")).toBe("accent");
    expect(waveContainer.textContent).toContain("no alerts");
  });

  it("syncs controlled selectedSite/selectedModel into BriefingStore and differentiates loading/error states", async () => {
    const BASE = "https://ctrl.test/data";
    const ok = (body: unknown): TransportResponse => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify(body),
    });
    const notFound = (): TransportResponse => ({ ok: false, status: 404, text: async () => "" });
    const hrdpsEntry = catalogue().models.find((m) => m.slug === "hrdps-continental")!;
    const twoModelCat = {
      ...catalogue(),
      models: [hrdpsEntry, { ...hrdpsEntry, slug: "gdps", label: "GDPS" }],
      smokeModels: [],
      observationModels: [],
    };
    const makeProfile = (model: string, siteId: string, name: string) => ({
      ...deterministicProfile(),
      model,
      site: { ...deterministicProfile().site, id: siteId, name },
    });
    const fetch: TransportFetch = async (url) => {
      if (url === `${BASE}/models.json`) return ok(twoModelCat);
      if (url === `${BASE}/sites.json`) return ok(sitesCatalogue());
      if (url === `${BASE}/site-context.json`) return notFound();
      if (url === `${BASE}/runs.json`) return ok(runsIndex());
      if (url === `${BASE}/hrdps-continental/manifest.json`) return ok(manifest());
      if (url === `${BASE}/gdps/manifest.json`) return ok({ ...manifest(), model: "gdps" });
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

    const { rerender, container } = render(
      <BriefingProvider
        baseUrl={BASE}
        fetch={fetch}
        pollIntervalMs={0}
        selectedSite="dundee"
        selectedModel="hrdps-continental"
      >
        <Meteogram widthPx={600} />
      </BriefingProvider>,
    );

    // Loading state shows "Loading forecast…" immediately before fetch settles
    expect(container.textContent).toContain("Loading forecast");
    await waitFor(() => {
      expect(container.querySelector("svg.meteo-gram")).not.toBeNull();
    });

    // Controlled site + model switch syncs into store and fetches red-mountain!
    rerender(
      <BriefingProvider
        baseUrl={BASE}
        fetch={fetch}
        pollIntervalMs={0}
        selectedSite="red-mountain"
        selectedModel="gdps"
      >
        <Meteogram widthPx={600} />
      </BriefingProvider>,
    );
    await waitFor(() => {
      expect(container.querySelector("svg.meteo-gram")?.getAttribute("aria-label")).toContain(
        "Red Mtn",
      );
    });

    // Error state shows "Forecast unavailable." with role="alert"
    cleanup();
    const failingFetch: TransportFetch = async () => ({
      ok: false,
      status: 500,
      text: async () => "boom",
    });
    const { container: errContainer } = render(
      <BriefingProvider baseUrl={BASE} fetch={failingFetch} pollIntervalMs={0}>
        <Meteogram widthPx={600} />
      </BriefingProvider>,
    );
    await waitFor(() => {
      expect(errContainer.querySelector('[role="alert"]')?.textContent).toContain(
        "Forecast unavailable.",
      );
    });
  });

  it("fills wide containers edge-to-edge without artificial caps across Meteogram, Sounding, Hodograph, and CompareBoard", () => {
    const profile = deterministicSceneProfile();
    const fiveHourProfile = { ...profile, hours: profile.hours.slice(0, 5) };
    const forecasts = twoModelForecasts();

    // 5-hour Meteogram (like 3-hourly GFS) fills 1310px instead of stopping at 5*68+120=460px,
    // and adapts its default plot height upward for wide cards.
    const { container: gramNarrow } = render(
      <Meteogram profile={fiveHourProfile} timeZone="America/Vancouver" widthPx={640} />,
    );
    const narrowSvg = gramNarrow.querySelector("svg.meteo-gram") as SVGSVGElement;
    expect(Number(narrowSvg.getAttribute("width"))).toBe(640);
    const narrowHeight = Number(narrowSvg.getAttribute("height"));

    const { container: gramWide } = render(
      <Meteogram profile={fiveHourProfile} timeZone="America/Vancouver" widthPx={1310} />,
    );
    const wideSvg = gramWide.querySelector("svg.meteo-gram") as SVGSVGElement;
    expect(Number(wideSvg.getAttribute("width"))).toBe(1310);
    expect(Number(wideSvg.getAttribute("height"))).toBeGreaterThan(narrowHeight);

    // Sounding opens vertically to 480px on wide cards while staying compact at 420px.
    const { container: soundingWide } = render(
      <Sounding profile={profile} timeZone="America/Vancouver" widthPx={704} />,
    );
    const wideSoundingSvg = soundingWide.querySelector("svg.meteo-sounding") as SVGSVGElement;
    expect(Number(wideSoundingSvg.getAttribute("width"))).toBe(704);
    expect(Number(wideSoundingSvg.getAttribute("height"))).toBe(480);

    // Hodograph fills measured stage width and aligns its height cap (480px) with Sounding.
    const originalRO = globalThis.ResizeObserver;
    class ImmediateRO {
      constructor(private readonly cb: ResizeObserverCallback) {}
      observe(target: Element) {
        this.cb(
          [{ target, contentRect: { width: 557.8 } as DOMRectReadOnly } as ResizeObserverEntry],
          this as unknown as ResizeObserver,
        );
      }
      unobserve() {}
      disconnect() {}
    }
    globalThis.ResizeObserver = ImmediateRO as unknown as typeof ResizeObserver;
    try {
      const { container: hodoWide } = render(
        <Hodograph profile={profile} timeZone="America/Vancouver" />,
      );
      const hodoSvg = hodoWide.querySelector("svg.meteo-hodo") as SVGSVGElement;
      // Floors subpixel width (557.8 -> 557) and caps polar-dial height at 480.
      expect(Number(hodoSvg.getAttribute("width"))).toBe(557);
      expect(Number(hodoSvg.getAttribute("height"))).toBe(480);
    } finally {
      globalThis.ResizeObserver = originalRO;
    }

    // CompareBoard expands to fill wide containers cleanly and switches to stacked cards on mobile with zero horizontal scroll.
    const { container: boardWide } = render(
      <CompareBoard forecasts={forecasts} timeZone="America/Vancouver" widthPx={1310} />,
    );
    const boardSvg = boardWide.querySelector("svg.meteo-board") as SVGSVGElement;
    expect(Number(boardSvg.getAttribute("width"))).toBe(1310);

    const { container: boardMobile } = render(
      <CompareBoard forecasts={forecasts} timeZone="America/Vancouver" widthPx={368} />,
    );
    const mobileBoardSvg = boardMobile.querySelector("svg.meteo-board") as SVGSVGElement;
    expect(Number(mobileBoardSvg.getAttribute("width"))).toBe(368);

    // Mobile Meteogram fits 15-hour and 24-hour days inside 368px with zero horizontal overflow,
    // and keeps total SVG height stable across optional strip / Observed-lane changes (zero vertical shift).
    const startMs = Date.parse(profile.hours[0].validAt);
    const fullDayProfile: SiteForecast = {
      ...profile,
      hours: Array.from({ length: 15 }, (_, idx) => {
        const src = profile.hours[idx % profile.hours.length];
        return {
          ...src,
          validAt: new Date(startMs + idx * 3_600_000).toISOString().replace(".000Z", "Z"),
        };
      }),
    };
    const { container: mobileGram, rerender: rerenderMobile } = render(
      <Meteogram
        profile={fullDayProfile}
        timeZone="America/Vancouver"
        widthPx={368}
        stationObservations={day1StationSeries()}
      />,
    );
    const mobileGramSvg = mobileGram.querySelector("svg.meteo-gram") as SVGSVGElement;
    expect(Number(mobileGramSvg.getAttribute("width"))).toBe(368);
    const heightWithStation = Number(mobileGramSvg.getAttribute("height"));

    // Removing station observations & CAPE/cloud-layer strips preserves exact SVG height (zero vertical shift).
    rerenderMobile(
      <Meteogram
        profile={fullDayProfile}
        timeZone="America/Vancouver"
        widthPx={368}
        stationObservations={null}
        overlays={{ cape: false, cloudLayers: false }}
      />,
    );
    const heightWithoutStation = Number(
      (mobileGram.querySelector("svg.meteo-gram") as SVGSVGElement).getAttribute("height"),
    );
    expect(heightWithoutStation).toBe(heightWithStation);
  });
});
