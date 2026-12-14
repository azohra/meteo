// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SiteForecast } from "../src/contract.js";
import type { ObservedStationSeries } from "../src/observations.js";
import { buildMeteogramScene } from "../src/scene/index.js";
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
} from "../src/react/index.js";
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
});
