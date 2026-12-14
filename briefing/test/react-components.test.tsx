// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SiteForecast } from "../src/contract.js";
import {
  BriefingProvider,
  CompareBoard,
  ForecastDeck,
  Hodograph,
  Meteogram,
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

  it("renders sortable SiteOverviewBoard and selects site on click", () => {
    const forecasts = twoSiteForecasts();
    const onSelectSite = vi.fn();

    render(
      <BriefingProvider forecasts={forecasts} timeZone="America/Vancouver">
        <SiteOverviewBoard onSelectSite={onSelectSite} />
      </BriefingProvider>,
    );

    const table = screen.getByRole("table", { name: /Where to fly today/i });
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
