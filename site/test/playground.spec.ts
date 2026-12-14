import { expect, test } from "@playwright/test";
import { guardStaticBrowsing } from "./helpers";

/* /playground/ runs the real published browser bindings from
   @azohra/meteo.briefing/elements and @azohra/meteo.station/elements.
   These tests hold the interactive workbench to zero console/page errors,
   zero external requests on load, live Meteogram -> Sounding/Hodograph sync,
   unit conversion, live launch-arc analysis, station presets, and mobile
   containment at 375px. */

test.describe("/playground/ interactive workbench", () => {
  test("renders all live instruments cleanly with zero errors or external requests", async ({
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

    await page.goto("/playground/", { waitUntil: "networkidle" });

    await expect(page.locator("#pg-title")).toBeVisible();
    await expect(page.locator("#pg-forecast-deck meteo-meteogram svg")).toBeVisible();
    await expect(page.locator("#pg-forecast-deck meteo-sounding svg")).toBeVisible();
    await expect(page.locator("#pg-forecast-deck meteo-hodograph svg")).toBeVisible();

    // Multi-site overview renders rows via compareSites
    await expect(page.locator("#pg-site-overview tbody tr")).toHaveCount(6);

    // Live station card and 3 s sample strip render from deterministic fixture
    const stationCard = page.locator("#pg-station-card article.meteo-station-card");
    await expect(stationCard).toBeVisible();
    await expect(stationCard.locator(".meteo-station-card-name")).toHaveText("Launch Ridge");
    await expect(stationCard.locator(".meteo-wind-dial")).toBeVisible();
    await expect(page.locator("#pg-sample-strip svg")).toBeVisible();

    // Verification scorecard renders all 3 models and lead-time buckets
    await expect(page.locator("#pg-verify-body tr")).toHaveCount(3);
    expect(await page.locator("#pg-verify-buckets tr").count()).toBeGreaterThanOrEqual(2);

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

  test("switching scenarios, units, overlays, and launch arcs updates every surface", async ({
    page,
    baseURL,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await guardStaticBrowsing(page, baseURL!);
    await page.goto("/playground/", { waitUntil: "networkidle" });

    // Multi-model scenario reveals the compare board
    await page.locator("#pg-scenario").selectOption("multi-model-timing");
    await expect(page.locator("#pg-forecast-deck meteo-compare-board svg")).toBeVisible();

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

    // Unit switching updates altitude, speed, temperature, and station display
    await page.getByRole("button", { name: "ft", exact: true }).click();
    await expect(page.locator("#pg-launch-elev-value")).toContainText("ft");

    await page.getByRole("button", { name: "kt", exact: true }).click();
    await expect(page.locator("#pg-station-card .meteo-wind-dial")).toContainText("kn");
    await expect(page.locator("#pg-verify-body")).toContainText("kt");

    await page.getByRole("button", { name: "°F", exact: true }).click();
    await expect(page.locator("#pg-verify-body")).toContainText("°F");

    // Changing launch arc preset updates analyzeForecast findings & compass
    const findings = page.locator("#pg-launch-findings");
    const beforeFindings = await findings.textContent();
    const beforeArc = await page.locator("#pg-compass-arc").getAttribute("d");

    await page.getByRole("button", { name: "N–NE (350°–50°)" }).click();
    expect(await page.locator("#pg-compass-arc").getAttribute("d")).not.toBe(beforeArc);
    expect(await findings.textContent()).not.toBe(beforeFindings);

    // Switching verification ranking metric keeps 3 valid rows
    await page.getByRole("button", { name: "Direction MAE", exact: true }).click();
    await expect(page.locator("#pg-verify-body tr")).toHaveCount(3);

    // Switching station preset updates card title
    await page.getByRole("button", { name: "Summit Logger (Campbell)" }).click();
    await expect(page.locator("#pg-station-card .meteo-station-card-name")).toHaveText(
      "Summit Logger",
    );

    // Custom JSON validation reports structured issues without throwing
    await page.locator(".pg-loader summary").click();
    await page.locator("#pg-custom-json").fill('{"schemaVersion": 2}');
    await page.getByRole("button", { name: "Validate and load" }).click();
    await expect(page.locator("#pg-custom-status")).toContainText("Contract validation failed");

    // OpenWindMap lookup degrades gracefully offline without dropping the simulated station
    await page.locator("#pg-owm-id").fill("521");
    await page.getByRole("button", { name: "Load station" }).click();
    await expect(page.locator("#pg-owm-status")).toContainText("simulated launch station remains active");
    await expect(page.locator("#pg-station-card article.meteo-station-card")).toBeVisible();

    expect(pageErrors).toEqual([]);
  });

  test("holds layout at 375px mobile width without horizontal overflow", async ({
    page,
    baseURL,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await guardStaticBrowsing(page, baseURL!);
    await page.setViewportSize({ width: 375, height: 812 });

    await page.goto("/playground/", { waitUntil: "networkidle" });
    await expect(page.locator("#pg-forecast-deck meteo-meteogram svg")).toBeVisible();
    await expect(page.locator("#pg-station-card article.meteo-station-card")).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, "horizontal overflow px at 375px").toBeLessThanOrEqual(1);
    expect(pageErrors).toEqual([]);
  });
});
