import { expect, test } from "@playwright/test";
import { guardStaticBrowsing } from "./helpers";

/* /playground/ runs the real published browser bindings from
   @azohra/meteo.briefing/elements and @azohra/meteo.station/elements.
   These tests hold the tabbed workbench to zero console/page errors,
   zero external requests on load, compact above-the-fold Meteogram layout,
   live Meteogram -> Sounding/Hodograph sync, unit conversion, colocated
   launch-arc analysis, 3-site HRDPS overview, live station deck, and mobile
   containment at 375px. */

test.describe("/playground/ interactive workbench", () => {
  test("renders the tabbed workbench with Meteogram above the fold and zero errors or external requests", async ({
    page,
    baseURL,
  }) => {
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text());
    });
    const externalRequests = await guardStaticBrowsing(page, baseURL!);

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/playground/", { waitUntil: "networkidle" });

    await expect(page.locator("#pg-title")).toBeVisible();
    const gramSvg = page.locator("#pg-forecast-deck meteo-meteogram svg");
    await expect(gramSvg).toBeVisible();
    await expect(page.locator("#pg-forecast-deck meteo-sounding svg")).toBeVisible();
    await expect(page.locator("#pg-forecast-deck meteo-hodograph svg")).toBeVisible();

    // Above-the-fold check: the Meteogram starts comfortably in the top half of a 1280x800 screen
    // with zero duplicate unit toolbars.
    await expect(
      page.locator('#pg-forecast-deck meteo-meteogram [aria-label="Display units"]'),
    ).toBeHidden();
    const gramBox = await gramSvg.boundingBox();
    expect(gramBox, "Meteogram bounding box").not.toBeNull();
    expect(gramBox!.y).toBeLessThan(370);

    // Responsive 1:1 filling: Meteogram and Hodograph fill their stage containers cleanly.
    const gramStageBox = await page
      .locator("#pg-forecast-deck meteo-meteogram .meteo-briefing-stage")
      .boundingBox();
    expect(gramStageBox).not.toBeNull();
    expect(gramBox!.width / gramStageBox!.width).toBeGreaterThanOrEqual(0.98);

    const hodoSvgBox = await page.locator("#pg-forecast-deck meteo-hodograph svg").boundingBox();
    const hodoStageBox = await page
      .locator("#pg-forecast-deck meteo-hodograph .meteo-briefing-stage")
      .boundingBox();
    expect(hodoSvgBox).not.toBeNull();
    expect(hodoStageBox).not.toBeNull();
    expect(hodoSvgBox!.width / hodoStageBox!.width).toBeGreaterThanOrEqual(0.98);

    // Unified picker carries dynamic ensemble member count (9 members, not hardcoded 20).
    await expect(page.locator('#pg-scenario option[value="ensemble-wide"]')).toHaveText(
      "Wide ensemble spread (9 members)",
    );

    // Tab 2: Multi-site overview (real 3 BC HRDPS sites) & verification scorecard with synthetic disclosure.
    await page.getByRole("tab", { name: "Multi-site & verification" }).click();
    await expect(page.locator("#pg-site-overview tbody tr")).toHaveCount(3);
    await expect(page.locator(".pg-disclosure")).toContainText("Synthetic 36-hour fixture");
    await expect(page.locator("#pg-verify-body tr")).toHaveCount(3);
    expect(await page.locator("#pg-verify-buckets tr").count()).toBeGreaterThanOrEqual(2);

    // Clicking a BC sample site switches to Tab 1 and syncs the unified picker.
    await page.locator("#pg-site-overview tbody tr button").first().click();
    await expect(page.locator("#pg-panel-deck")).toBeVisible();
    await expect(page.locator("#pg-scenario")).toHaveValue(/^sample-/);

    // Tab 3: Live station card, 3 s sample strip, and wind rose render from deterministic fixture.
    await page.getByRole("tab", { name: "Live station" }).click();
    const stationCard = page.locator("#pg-station-card article.meteo-station-card");
    await expect(stationCard).toBeVisible();
    await expect(stationCard.locator(".meteo-station-card-name")).toHaveText("Launch Ridge");
    await expect(stationCard.locator(".meteo-wind-dial")).toBeVisible();
    await expect(page.locator("#pg-sample-strip svg")).toBeVisible();
    await expect(page.locator("#pg-station-rose svg")).toBeVisible();
    const stripSvgBox = await page.locator("#pg-sample-strip svg").boundingBox();
    const stripWrapBox = await page.locator("#pg-sample-strip .meteo-sample-strip").boundingBox();
    expect(stripSvgBox).not.toBeNull();
    expect(stripWrapBox).not.toBeNull();
    expect(stripSvgBox!.width / stripWrapBox!.width).toBeGreaterThanOrEqual(0.98);

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
    expect(externalRequests, "/playground/ attempted external network access").toEqual([]);
  });

  test("scrubbing the Meteogram updates the linked Sounding and Hodograph", async ({
    page,
    baseURL,
  }) => {
    await guardStaticBrowsing(page, baseURL!);
    await page.goto("/playground/", { waitUntil: "networkidle" });

    const stage = page.locator("#pg-forecast-deck meteo-meteogram .meteo-briefing-stage");
    const readout = page.locator("#pg-forecast-deck meteo-meteogram output.meteo-briefing-readout");
    const soundingSub = page.locator("#pg-forecast-deck meteo-sounding .meteo-briefing-subtitle");
    const hodoSub = page.locator("#pg-forecast-deck meteo-hodograph .meteo-briefing-subtitle");

    await expect(stage).toBeVisible();
    const initialHodoTime = (await hodoSub.textContent())?.trim() ?? "";
    expect(initialHodoTime).not.toBe("");

    // Focus the Meteogram stage and step hours via keyboard arrows
    await stage.focus();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");

    const updatedHodoTime = (await hodoSub.textContent())?.trim() ?? "";
    expect(updatedHodoTime).not.toBe(initialHodoTime);
    await expect(soundingSub).toContainText(updatedHodoTime);
    await expect(readout).toContainText(updatedHodoTime);
  });

  test("switching scenarios, models, units, overlays, and launch arcs updates every surface", async ({
    page,
    baseURL,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await guardStaticBrowsing(page, baseURL!);
    await page.goto("/playground/", { waitUntil: "networkidle" });

    // Multi-model scenario reveals the compare board and syncs findings on model pill switch
    await page.locator("#pg-scenario").selectOption("multi-model-timing");
    const boardSvg = page.locator("#pg-forecast-deck meteo-compare-board svg");
    await expect(boardSvg).toBeVisible();
    const boardBox = await boardSvg.boundingBox();
    const boardScrollBox = await page
      .locator("#pg-forecast-deck meteo-compare-board .meteo-briefing-compare-scroll")
      .boundingBox();
    expect(boardBox).not.toBeNull();
    expect(boardScrollBox).not.toBeNull();
    expect(boardBox!.width / boardScrollBox!.width).toBeGreaterThanOrEqual(0.98);
    const findingsBeforeModel = await page.locator("#pg-launch-findings").textContent();
    await page
      .locator("#pg-forecast-deck")
      .getByRole("button", { name: "hrrr-conus", exact: true })
      .click();
    expect(await page.locator("#pg-launch-findings").textContent()).not.toBe(findingsBeforeModel);

    // Passive smoke scenario exposes smoke-adjusted toggle
    await page.locator("#pg-scenario").selectOption("smoke-over-thermals");
    const smokeCheckbox = page.locator("#pg-smoke-adjusted");
    await expect(smokeCheckbox).toBeVisible();
    await smokeCheckbox.check();
    await expect(page.locator("#pg-forecast-deck meteo-meteogram")).toHaveAttribute(
      "smoke-adjusted",
      "",
    );

    // Return to fair-weather scenario and toggle station wind overlay
    await page.locator("#pg-scenario").selectOption("convective-cycle");
    await page.locator("#pg-overlay-station").check();
    await expect(page.locator("#pg-forecast-deck meteo-meteogram svg")).toBeVisible();

    // Unit switching updates altitude, speed, temperature, verification, and station display
    await page.getByRole("button", { name: "ft", exact: true }).click();
    await expect(page.locator("#pg-launch-elev-value")).toContainText("ft");

    await page.getByRole("button", { name: "kt", exact: true }).click();
    await page.getByRole("button", { name: "°F", exact: true }).click();

    // Changing launch arc preset updates colocated analyzeForecast findings & compass
    const findings = page.locator("#pg-launch-findings");
    const beforeFindings = await findings.textContent();
    const beforeArc = await page.locator("#pg-compass-arc").getAttribute("d");

    await page.getByRole("button", { name: "N–NE (350°–50°)" }).click();
    expect(await page.locator("#pg-compass-arc").getAttribute("d")).not.toBe(beforeArc);
    expect(await findings.textContent()).not.toBe(beforeFindings);

    // Collapsing and re-opening Launch controls rail works cleanly
    await page.locator("#pg-launch-toggle").click();
    await expect(page.locator("#pg-launch-rail")).toBeHidden();
    await page.locator("#pg-launch-toggle").click();
    await expect(page.locator("#pg-launch-rail")).toBeVisible();

    // Custom JSON drawer toggles open and reports structured validation issues without throwing
    await page.locator("#pg-loader-toggle").click();
    await expect(page.locator("#pg-loader-panel")).toBeVisible();
    await page.locator("#pg-custom-json").fill('{"schemaVersion": 2}');
    await page.getByRole("button", { name: "Validate and load" }).click();
    await expect(page.locator("#pg-custom-status")).toContainText("Contract validation failed");

    // Verification tab reflects active units and ranking metric switcher
    await page.getByRole("tab", { name: "Multi-site & verification" }).click();
    await expect(page.locator("#pg-verify-body")).toContainText("kt");
    await expect(page.locator("#pg-verify-body")).toContainText("°F");
    await page.getByRole("button", { name: "Direction MAE", exact: true }).click();
    await expect(page.locator("#pg-verify-body tr")).toHaveCount(3);

    // Live station tab reflects kt unit, preset switch, and OpenWindMap offline fallback
    await page.getByRole("tab", { name: "Live station" }).click();
    await expect(page.locator("#pg-station-card .meteo-wind-dial")).toContainText("kt");
    await page.getByRole("button", { name: "Summit Logger (Campbell)" }).click();
    await expect(page.locator("#pg-station-card .meteo-station-card-name")).toHaveText(
      "Summit Logger",
    );

    await page.locator("#pg-owm-id").fill("521");
    await page.getByRole("button", { name: "Load station" }).click();
    await expect(page.locator("#pg-owm-status")).toContainText(
      "simulated launch station remains active",
    );
    await expect(page.locator("#pg-station-card article.meteo-station-card")).toBeVisible();

    expect(pageErrors).toEqual([]);
  });

  test("deep-linking #station and #verification opens the matching tab", async ({
    page,
    baseURL,
  }) => {
    await guardStaticBrowsing(page, baseURL!);

    await page.goto("/playground/#station", { waitUntil: "networkidle" });
    await expect(page.locator("#pg-panel-station")).toBeVisible();
    await expect(page.locator("#pg-panel-deck")).toBeHidden();

    await page.goto("/playground/#verification", { waitUntil: "networkidle" });
    await expect(page.locator("#pg-panel-sites")).toBeVisible();
    await expect(page.locator("#pg-verify-body tr")).toHaveCount(3);
  });

  test("holds layout at 375px mobile width without horizontal overflow and compact header", async ({
    page,
    baseURL,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await guardStaticBrowsing(page, baseURL!);
    await page.setViewportSize({ width: 375, height: 812 });

    await page.goto("/playground/", { waitUntil: "networkidle" });
    await expect(page.locator("#pg-forecast-deck meteo-meteogram svg")).toBeVisible();

    // Mobile sticky header stays compact on a single row (<= 68px).
    const headerBox = await page.locator(".site-header").boundingBox();
    expect(headerBox).not.toBeNull();
    expect(headerBox!.height).toBeLessThanOrEqual(68);

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, "horizontal overflow px at 375px").toBeLessThanOrEqual(1);

    await page.getByRole("tab", { name: "Live station" }).click();
    await expect(page.locator("#pg-station-card article.meteo-station-card")).toBeVisible();
    const stationOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(stationOverflow, "station tab horizontal overflow px at 375px").toBeLessThanOrEqual(1);

    expect(pageErrors).toEqual([]);
  });
});
