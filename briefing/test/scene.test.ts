import { describe, expect, it } from "vitest";
import { pressureAltitudeTicks } from "../src/scene/altitude-axis.js";
import {
  buildMeteogramScene,
  cursorReading,
  DEFAULT_OVERLAYS,
  prepareMeteogramData,
  xForHour,
  yForAltitude,
} from "../src/scene/index.js";
import {
  deterministicSceneProfile,
  ensembleSceneProfile,
  tinySceneProfile,
} from "../test/scene-fixtures.js";

const TZ = { timeZone: "America/Vancouver" };

describe("scales and layout", () => {
  const scene = buildMeteogramScene(deterministicSceneProfile(), TZ);

  it("places the plot below the default four strips", () => {
    expect(scene.scales.plotTop).toBe(122);
    expect(scene.scales.plotHeight).toBe(290);
  });

  it("sizes one 44px column per hour inside 60px margins", () => {
    expect(scene.scales.plotLeft).toBe(60);
    expect(scene.scales.plotWidth).toBe(44 * 8);
    expect(scene.width).toBe(60 + 44 * 8 + 60);
  });

  it("floors the domain at model elevation and pads the plot span by 4%", () => {
    expect(scene.scales.floorM).toBe(1072.5);
    expect(scene.scales.topM).toBeCloseTo(1072.5 + (3650 - 1072.5) * 1.04, 6);
  });

  it("shrinks the plot top when a default strip's overlay is off", () => {
    const noClouds = buildMeteogramScene(deterministicSceneProfile(), {
      ...TZ,
      overlays: { clouds: false },
    });
    expect(noClouds.scales.plotTop).toBe(122 - 25);
    expect(noClouds.strips.map((strip) => strip.key)).toEqual([
      "pressure",
      "precipitation",
      "thermalStrength",
    ]);
  });

  it("renders a subset via hourIndices", () => {
    const subset = buildMeteogramScene(deterministicSceneProfile(), {
      ...TZ,
      hourIndices: [2, 3, 4],
    });
    expect(subset.scales.hourCount).toBe(3);
    expect(subset.hourValidAts).toEqual([
      "2026-08-09T16:00:00Z",
      "2026-08-09T17:00:00Z",
      "2026-08-09T18:00:00Z",
    ]);
  });

  it("renders the same subset via hour objects — no index bookkeeping", () => {
    const profile = deterministicSceneProfile();
    const byIndices = buildMeteogramScene(profile, { ...TZ, hourIndices: [2, 3, 4] });
    const byHours = buildMeteogramScene(profile, { ...TZ, hours: profile.hours.slice(2, 5) });
    expect(byHours).toEqual(byIndices);
    const byCopies = buildMeteogramScene(profile, {
      ...TZ,
      hours: [
        { validAt: "2026-08-09T16:00:00Z" },
        { validAt: "2026-08-09T17:00:00Z" },
        { validAt: "2026-08-09T18:00:00Z" },
        { validAt: "2031-01-01T00:00:00Z" },
      ],
    });
    expect(byCopies).toEqual(byIndices);
  });

  it("renders one local day via { timeZone, dateKey }", () => {
    const profile = deterministicSceneProfile();
    const day = buildMeteogramScene(profile, {
      ...TZ,
      hours: { timeZone: "America/Vancouver", dateKey: "2026-08-09" },
    });
    expect(day).toEqual(buildMeteogramScene(profile, TZ));
    const sydney = buildMeteogramScene(profile, {
      ...TZ,
      hours: { timeZone: "Australia/Sydney", dateKey: "2026-08-10" },
    });
    expect(sydney.hourValidAts).toEqual(profile.hours.map((hour) => hour.validAt));
  });

  it("filters full 24h days to daylight display hours by default unless includeNightHours is true", () => {
    const base = deterministicSceneProfile();
    const template = base.hours[0];
    // Full 24h day in America/Vancouver (PDT = UTC-7): 00:00..23:00 local = 07:00Z..06:00Z next day
    const startMs = Date.parse("2026-08-09T07:00:00Z");
    const fullDay = {
      ...base,
      hours: Array.from({ length: 24 }, (_, idx) => ({
        ...template,
        validAt: new Date(startMs + idx * 3_600_000).toISOString().replace(".000Z", "Z"),
      })),
    };
    const daylight = buildMeteogramScene(fullDay, {
      ...TZ,
      hours: { timeZone: "America/Vancouver", dateKey: "2026-08-09" },
    });
    expect(daylight.scales.hourCount).toBe(15);
    expect(daylight.axes.hours[0].label).toBe("7");
    expect(daylight.axes.hours.at(-1)?.label).toBe("21");

    const allHours = buildMeteogramScene(fullDay, {
      ...TZ,
      hours: {
        timeZone: "America/Vancouver",
        dateKey: "2026-08-09",
        includeNightHours: true,
      },
    });
    expect(allHours.scales.hourCount).toBe(24);
    expect(allHours.axes.hours[0].label).toBe("0");
    expect(allHours.axes.hours.at(-1)?.label).toBe("23");
  });

  it("gives hourIndices precedence over hours when both are passed", () => {
    const profile = deterministicSceneProfile();
    const both = buildMeteogramScene(profile, {
      ...TZ,
      hourIndices: [0, 1],
      hours: profile.hours.slice(4),
    });
    expect(both.hourValidAts).toEqual(profile.hours.slice(0, 2).map((hour) => hour.validAt));
  });
});

describe("axes", () => {
  const scene = buildMeteogramScene(deterministicSceneProfile(), TZ);

  it("draws six altitude gridlines from floor to top", () => {
    expect(scene.axes.altitude).toHaveLength(6);
    expect(scene.axes.altitude[0].altitudeM).toBe(scene.scales.floorM);
    expect(scene.axes.altitude[0].y).toBeCloseTo(scene.scales.plotTop + 290, 6);
    expect(scene.axes.altitude[5].altitudeM).toBeCloseTo(scene.scales.topM, 6);
    expect(scene.axes.altitude[0].labelMetres).toBe("1073m");
    expect(scene.axes.altitude[0].labelFeet).toBe("3519ft");
  });

  it("labels hours in the requested timezone", () => {
    expect(scene.axes.hours[0].label).toBe("7");
    expect(scene.axes.hours[0].gridline).toBe(true);
    expect(scene.axes.hours[1].gridline).toBe(false);
    const sydney = buildMeteogramScene(deterministicSceneProfile(), {
      timeZone: "Australia/Sydney",
    });
    expect(sydney.axes.hours[0].label).toBe("0");
  });

  it("builds pressure-altitude ticks from median level heights, 80 m apart", () => {
    const ticks = scene.axes.pressureAltitude;
    expect(ticks[0]).toMatchObject({ altitudeM: 1073, pressureHpa: null });
    expect(ticks.map((tick) => tick.pressureHpa)).toEqual([null, 925, 900, 875, 850, 800]);
    for (let index = 1; index < ticks.length; index += 1) {
      expect(ticks[index].altitudeM - ticks[index - 1].altitudeM).toBeGreaterThanOrEqual(80);
    }
  });
});

describe("strips", () => {
  it("shows today's four strips by default, in order", () => {
    const scene = buildMeteogramScene(deterministicSceneProfile(), TZ);
    expect(scene.strips.map((strip) => strip.key)).toEqual([
      "pressure",
      "precipitation",
      "cloudCover",
      "thermalStrength",
    ]);
    for (const strip of scene.strips) {
      expect(strip.linePath).not.toBe("");
      expect(strip.areaPath).not.toBe("");
      expect(strip.bandPath).toBeNull();
    }
  });

  it("adds the B/S strip when the overlay is on, with gaps where BL or levels are missing", () => {
    const scene = buildMeteogramScene(deterministicSceneProfile(), {
      ...TZ,
      overlays: { buoyancyShear: true },
    });
    const strip = scene.strips.find((entry) => entry.key === "buoyancyShear");
    expect(strip).toBeDefined();
    expect(strip!.values[0]).toBeNull();
    expect(strip!.values[4]).not.toBeNull();
    expect(strip!.areaPath).toBe("");
    expect(strip!.cells).toBeUndefined();
  });

  it("marks an unopposed-buoyancy hour with a cell — the best reading is not a gap", () => {
    const profile = deterministicSceneProfile();
    const hour = profile.hours[4];
    const wind = { windSpeedMps: 3, windDirectionDeg: 200 };
    Object.assign(hour.surface, wind);
    hour.levels = hour.levels.map((level) => ({ ...level, ...wind }));
    const scene = buildMeteogramScene(profile, { ...TZ, overlays: { buoyancyShear: true } });
    const strip = scene.strips.find((entry) => entry.key === "buoyancyShear")!;
    expect(strip.values[4]).toBeNull();
    expect(strip.cells![4]).toMatchObject({ className: "meteo-gram-bs-unopposed" });
    expect(strip.cells![0]).toBeNull();
    expect(strip.cells![3]).toBeNull();
  });

  it("carries p25-p75 envelopes for ensemble strips", () => {
    const scene = buildMeteogramScene(ensembleSceneProfile(), TZ);
    for (const strip of scene.strips) {
      expect(strip.bandPath, strip.key).not.toBeNull();
    }
  });
});

describe("fields", () => {
  it("classifies the default stability and cloud fields", () => {
    const scene = buildMeteogramScene(deterministicSceneProfile(), TZ);
    const keys = scene.fields.map((field) => field.key);
    expect(keys).toEqual(["stability", "clouds"]);
    const stability = scene.fields[0];
    expect(stability.paths.length).toBeGreaterThan(0);
    for (const { className } of stability.paths) {
      expect(className).toMatch(/^meteo-gram-stab-/);
    }
    const clouds = scene.fields[1];
    expect(clouds.paths.map((entry) => entry.className)).toContain("meteo-gram-cloud-dense");
  });

  it("adds TI, shear, RH and omega fields when toggled on", () => {
    const scene = buildMeteogramScene(deterministicSceneProfile(), {
      ...TZ,
      overlays: {
        thermalIndex: true,
        windShear: true,
        relativeHumidity: true,
        verticalVelocity: true,
      },
    });
    const keys = scene.fields.map((field) => field.key);
    expect(keys).toContain("thermalIndex");
    expect(keys).toContain("windShear");
    expect(keys).toContain("relativeHumidity");
    expect(keys).toContain("verticalVelocity");
  });

  it("omits the omega field when the model publishes no verticalVelocityPaS", () => {
    const scene = buildMeteogramScene(tinySceneProfile(), {
      ...TZ,
      overlays: { verticalVelocity: true },
    });
    expect(scene.fields.map((field) => field.key)).not.toContain("verticalVelocity");
  });

  it("handles a model without levels gracefully: no fields, no isotherms, surface-only barbs", () => {
    const scene = buildMeteogramScene(ensembleSceneProfile(), TZ);
    expect(scene.fields).toEqual([]);
    expect(scene.series.filter((entry) => entry.key === "isotherm")).toEqual([]);
    expect(scene.barbs).toHaveLength(6);
    expect(scene.axes.pressureAltitude.map((tick) => tick.pressureHpa)).toEqual([null]);
  });
});

describe("series", () => {
  it("draws the three derived series with the reference strokes", () => {
    const scene = buildMeteogramScene(deterministicSceneProfile(), TZ);
    const byKey = Object.fromEntries(scene.series.map((entry) => [entry.key, entry]));
    expect(byKey["boundaryLayerTop"]).toMatchObject({ strokeWidth: 2, dash: "10 5" });
    expect(byKey["cloudBase"]).toMatchObject({ strokeWidth: 1.8, dash: "1 5" });
    expect(byKey["usableLiftTop"]).toMatchObject({ strokeWidth: 2.3, dash: null });
    expect(byKey["boundaryLayerTop"].bandPath).toBeNull();
  });

  it("applies 1-2-1 smoothing to cloud base and usable lift by default, and only to them", () => {
    const smoothed = buildMeteogramScene(deterministicSceneProfile(), TZ);
    const raw = buildMeteogramScene(deterministicSceneProfile(), { ...TZ, smooth: false });
    const pick = (scene: typeof smoothed, key: string) =>
      scene.series.find((entry) => entry.key === key)!.path;
    expect(pick(smoothed, "cloudBase")).toBe(pick(raw, "cloudBase"));
    expect(pick(smoothed, "boundaryLayerTop")).toBe(pick(raw, "boundaryLayerTop"));
    expect(pick(smoothed, "usableLiftTop")).not.toBe(pick(raw, "usableLiftTop"));
  });

  it("renders a full-dropout position as a gap, never a fabricated point", () => {
    const profile = ensembleSceneProfile();
    const dropout = { members: 0, p10: null, p25: null, p50: null, p75: null, p90: null };
    profile.hours[3].derived.usableLiftTopM = dropout as never;
    const baseline = buildMeteogramScene(ensembleSceneProfile(), { ...TZ, smooth: false });
    const scene = buildMeteogramScene(profile, { ...TZ, smooth: false });
    const usable = (s: typeof scene) => s.series.find((entry) => entry.key === "usableLiftTop")!;
    expect(usable(scene).path).not.toBe(usable(baseline).path);
    expect(usable(scene).path).not.toContain("NaN");
    expect(usable(scene).bandPath).not.toContain("NaN");
    expect(scene.scales.hourCount).toBe(baseline.scales.hourCount);
  });

  it("exposes p25-p75 band geometry for ensemble series", () => {
    const scene = buildMeteogramScene(ensembleSceneProfile(), TZ);
    const byKey = Object.fromEntries(scene.series.map((entry) => [entry.key, entry]));
    expect(byKey["cloudBase"].bandPath).not.toBeNull();
    expect(byKey["usableLiftTop"].bandPath).not.toBeNull();
    expect(byKey["boundaryLayerTop"].bandPath).not.toBeNull();
  });

  it("draws isotherms with the freezing level emphasized, plus labels", () => {
    const scene = buildMeteogramScene(deterministicSceneProfile(), TZ);
    const isotherms = scene.series.filter((entry) => entry.key === "isotherm");
    expect(isotherms.length).toBeGreaterThan(0);
    expect(
      isotherms.some((entry) => entry.className.includes("meteo-gram-isotherm-freezing")),
    ).toBe(true);
    expect(scene.labels.some((label) => label.text === "0°")).toBe(true);
  });

  it("draws isodrosotherms under the dewPoint overlay", () => {
    const scene = buildMeteogramScene(deterministicSceneProfile(), {
      ...TZ,
      overlays: { dewPoint: true },
    });
    expect(scene.series.some((entry) => entry.key === "dewPointIsoline")).toBe(true);
    expect(scene.labels.some((label) => label.text.startsWith("Td "))).toBe(true);
  });
});

describe("barbs and markers", () => {
  it("places surface + level barbs per hour, in km/h", () => {
    const scene = buildMeteogramScene(deterministicSceneProfile(), TZ);
    expect(scene.barbs).toHaveLength(8 * 5);
    expect(scene.barbs[0].speedKmh).toBeCloseTo(1 * 3.6, 6);
    expect(scene.barbs[0].calm).toBe(false);
  });

  it("omits barbs when the wind overlay is off", () => {
    const scene = buildMeteogramScene(deterministicSceneProfile(), {
      ...TZ,
      overlays: { wind: false },
    });
    expect(scene.barbs).toEqual([]);
  });

  it("marks the max-W* hour with wing and cloud glyphs", () => {
    const scene = buildMeteogramScene(deterministicSceneProfile(), TZ);
    expect(scene.selectedHourIndex).toBe(5);
    expect(scene.markers.map((marker) => marker.kind).sort()).toEqual(["cloud", "wing"]);
  });

  it("draws the launch marker from options.launch only — documents carry no launch", () => {
    expect(buildMeteogramScene(deterministicSceneProfile(), TZ).launch).toBeNull();

    const withLaunch = buildMeteogramScene(deterministicSceneProfile(), {
      ...TZ,
      launch: { elevationM: 1485 },
    });
    expect(withLaunch.launch?.label).toBe("Launch 1485 m");
    expect(withLaunch.launch?.altitudeM).toBe(1485);
    const { plotTop, plotHeight, floorM, topM } = withLaunch.scales;
    expect(withLaunch.launch?.y).toBeCloseTo(
      plotTop + plotHeight * (1 - (1485 - floorM) / (topM - floorM)),
      6,
    );
  });

  it("joins a provided launch name into the label", () => {
    const named = buildMeteogramScene(deterministicSceneProfile(), {
      ...TZ,
      launch: { name: "Dundee upper", elevationM: 1485 },
    });
    expect(named.launch?.label).toBe("Dundee upper 1485 m");
  });

  it("stretches the altitude domain to a provided launch, and only to a provided one", () => {
    const stretched = buildMeteogramScene(deterministicSceneProfile(), {
      ...TZ,
      launch: { elevationM: 5000 },
    });
    expect(stretched.scales.topM).toBeCloseTo(1072.5 + (5000 - 1072.5) * 1.04, 6);
    expect(stretched.launch?.altitudeM).toBe(5000);
    expect(buildMeteogramScene(deterministicSceneProfile(), TZ).scales.topM).toBeCloseTo(
      1072.5 + (3650 - 1072.5) * 1.04,
      6,
    );
  });

  it("skips a launch below the model's ground — outside the drawable domain", () => {
    const scene = buildMeteogramScene(tinySceneProfile(), { ...TZ, launch: { elevationM: 900 } });
    expect(scene.launch).toBeNull();
  });
});

describe("defaults", () => {
  it("keeps the default overlay set equal to today's Meteogram", () => {
    expect(DEFAULT_OVERLAYS).toMatchObject({
      temperature: true,
      wind: true,
      clouds: true,
      thermalStrength: true,
      stability: true,
      thermalIndex: false,
      windShear: false,
      buoyancyShear: false,
      dewPoint: false,
      relativeHumidity: false,
      verticalVelocity: false,
    });
  });

  it("defaults every complete-control overlay on, so the default render is unchanged", () => {
    expect(DEFAULT_OVERLAYS).toMatchObject({
      pressure: true,
      precipitation: true,
      boundaryLayerTop: true,
      cloudBase: true,
      usableLiftTop: true,
      launch: true,
      selectedHour: true,
    });
  });
});

describe("complete overlay control", () => {
  it("removes the pressure and precipitation strips, shrinking the plot top", () => {
    const scene = buildMeteogramScene(deterministicSceneProfile(), {
      ...TZ,
      overlays: { pressure: false, precipitation: false },
    });
    expect(scene.strips.map((strip) => strip.key)).toEqual(["cloudCover", "thermalStrength"]);
    expect(scene.scales.plotTop).toBe(122 - 2 * 25);
  });

  it("removes each derived-height line — and its selected-hour glyph — per toggle", () => {
    const base = buildMeteogramScene(deterministicSceneProfile(), TZ);
    expect(base.series.map((entry) => entry.key)).toContain("boundaryLayerTop");

    const noBoundary = buildMeteogramScene(deterministicSceneProfile(), {
      ...TZ,
      overlays: { boundaryLayerTop: false },
    });
    expect(noBoundary.series.some((entry) => entry.key === "boundaryLayerTop")).toBe(false);

    const noCloudBase = buildMeteogramScene(deterministicSceneProfile(), {
      ...TZ,
      overlays: { cloudBase: false },
    });
    expect(noCloudBase.series.some((entry) => entry.key === "cloudBase")).toBe(false);
    expect(noCloudBase.markers.some((marker) => marker.kind === "cloud")).toBe(false);
    expect(noCloudBase.markers.some((marker) => marker.kind === "wing")).toBe(true);

    const noUsable = buildMeteogramScene(deterministicSceneProfile(), {
      ...TZ,
      overlays: { usableLiftTop: false },
    });
    expect(noUsable.series.some((entry) => entry.key === "usableLiftTop")).toBe(false);
    expect(noUsable.markers.some((marker) => marker.kind === "wing")).toBe(false);
    expect(noUsable.markers.some((marker) => marker.kind === "cloud")).toBe(true);
  });

  it("drops a hidden height line from the altitude-domain scan", () => {
    const scene = buildMeteogramScene(deterministicSceneProfile(), {
      ...TZ,
      overlays: { cloudBase: false },
    });
    expect(scene.scales.topM).toBeCloseTo(1072.5 + (3450 - 1072.5) * 1.04, 6);
  });

  it("removes even a provided launch under its toggle", () => {
    const scene = buildMeteogramScene(deterministicSceneProfile(), {
      ...TZ,
      launch: { elevationM: 1485 },
      overlays: { launch: false },
    });
    expect(scene.launch).toBeNull();
    const hiddenTall = buildMeteogramScene(deterministicSceneProfile(), {
      ...TZ,
      launch: { elevationM: 5000 },
      overlays: { launch: false },
    });
    expect(hiddenTall.scales.topM).toBeCloseTo(1072.5 + (3650 - 1072.5) * 1.04, 6);
  });

  it("suppresses the selected-hour highlight while keeping the index computed", () => {
    const scene = buildMeteogramScene(deterministicSceneProfile(), {
      ...TZ,
      overlays: { selectedHour: false },
    });
    expect(scene.highlightSelectedHour).toBe(false);
    expect(scene.selectedHourIndex).toBe(5);
    expect(buildMeteogramScene(deterministicSceneProfile(), TZ).highlightSelectedHour).toBe(true);
  });

  it("scales the profile panel via plotHeightPx without touching the strips", () => {
    const tall = buildMeteogramScene(deterministicSceneProfile(), { ...TZ, plotHeightPx: 480 });
    const base = buildMeteogramScene(deterministicSceneProfile(), TZ);
    expect(tall.scales.plotHeight).toBe(480);
    expect(tall.scales.plotTop).toBe(base.scales.plotTop);
    expect(tall.height).toBe(base.height + (480 - 290));
    expect(tall.axes.altitude[0].y - tall.axes.altitude[5].y).toBeCloseTo(480, 6);
  });

  it("keeps top-row barbs clear of the plot ceiling and avoids gust vs southerly-barb and isotherm collisions", () => {
    const profile = deterministicSceneProfile();
    for (const hour of profile.hours) {
      hour.surface.temperatureC = 20.5;
      hour.surface.windSpeedMps = 4;
      hour.surface.windDirectionDeg = 180;
      hour.surface.windGustMps = 8;
      hour.levels = [
        {
          pressureHpa: 875,
          heightM: 1220, // low aloft level right above surface with southerly wind
          temperatureC: 19.5,
          dewPointC: 8,
          windSpeedMps: 6,
          windDirectionDeg: 180,
        },
        {
          pressureHpa: 700,
          heightM: 3640, // very near plot topM
          temperatureC: 0,
          dewPointC: -10,
          windSpeedMps: 14,
          windDirectionDeg: 0, // northerly shaft points upward
        },
      ];
    }
    const scene = buildMeteogramScene(profile, {
      ...TZ,
      overlays: { gusts: true, temperature: true, wind: true },
    });
    const topSafeY = scene.scales.plotTop + 14;
    for (const barb of scene.barbs) {
      expect(barb.y).toBeGreaterThanOrEqual(topSafeY - 1e-6);
    }
    // Gust labels stay cleanly separated from isotherm labels (no 20° vs G29 collision).
    expect(scene.gusts.length).toBeGreaterThan(0);
    for (const gust of scene.gusts) {
      const gw = Math.ceil(gust.label.length * 5.6);
      const gx1 = gust.x - gw / 2;
      const gx2 = gust.x + gw / 2;
      const gy1 = gust.y - 8;
      const gy2 = gust.y + 2;
      for (const lbl of scene.labels) {
        const lw = Math.ceil(lbl.text.length * 6.2);
        const lx1 = lbl.anchor === "end" ? lbl.x - lw : lbl.x;
        const lx2 = lbl.anchor === "end" ? lbl.x : lbl.x + lw;
        const ly1 = lbl.y - 10;
        const ly2 = lbl.y + 3;
        const overlap = gx1 < lx2 && gx2 > lx1 && gy1 < ly2 && gy2 > ly1;
        expect(overlap, `gust ${gust.label} overlapped ${lbl.text}`).toBe(false);
      }
    }
  });

  it("thins pressure ticks against the last kept tick rather than dropping an entire staircase", () => {
    // 1000m (floor), 1050m (+50m -> skipped), 1100m (+100m from 1000m -> MUST be kept!).
    const ticks = pressureAltitudeTicks(
      [
        {
          levels: [
            { pressureHpa: 890, heightM: 1050 },
            { pressureHpa: 880, heightM: 1100 },
            { pressureHpa: 870, heightM: 1150 },
            { pressureHpa: 860, heightM: 1200 },
          ],
        },
      ],
      1000,
      (altitudeM) => 500 - altitudeM * 0.1,
    );
    expect(ticks.map((t) => t.altitudeM)).toEqual([1000, 1100, 1200]);
  });

  it("traces multi-crossing temperature inversions as separate smooth branches and adapts isotherm ranges dynamically", () => {
    // Cold winter alpine profile with a strong mid-level inversion crossing 0°C THREE times
    // (-5°C surface -> +4°C at 1500 m -> -6°C at 2400 m -> +2°C at 3100 m -> -18°C at 4200 m).
    const profile = deterministicSceneProfile();
    for (const hour of profile.hours) {
      hour.surface.temperatureC = -5;
      hour.surface.dewPointC = -12;
      hour.levels = [
        {
          pressureHpa: 850,
          heightM: 1500,
          temperatureC: 4,
          dewPointC: -4,
          windSpeedMps: 3,
          windDirectionDeg: 240,
        },
        {
          pressureHpa: 760,
          heightM: 2400,
          temperatureC: -6,
          dewPointC: -14,
          windSpeedMps: 5,
          windDirectionDeg: 250,
        },
        {
          pressureHpa: 690,
          heightM: 3100,
          temperatureC: 2,
          dewPointC: -8,
          windSpeedMps: 7,
          windDirectionDeg: 260,
        },
        {
          pressureHpa: 600,
          heightM: 4200,
          temperatureC: -18,
          dewPointC: -26,
          windSpeedMps: 10,
          windDirectionDeg: 270,
        },
      ];
    }
    const winterScene = buildMeteogramScene(profile, {
      ...TZ,
      overlays: { temperature: true, dewPoint: true },
    });
    const freezingLine = winterScene.series.find(
      (entry) =>
        entry.key === "isotherm" && entry.className.includes("meteo-gram-isotherm-freezing"),
    );
    expect(freezingLine).toBeDefined();
    // All three 0°C inversion crossings become separate `M...` branches instead of one jagged jump!
    expect(freezingLine!.path.match(/M/g)?.length).toBeGreaterThanOrEqual(3);
    // Dynamic range includes sub-zero -10°C isotherm and -20°C dewpoint contour!
    expect(
      winterScene.labels.some(
        (label) => label.className === "meteo-gram-isotherm-label" && label.text === "-10°",
      ),
    ).toBe(true);
    expect(
      winterScene.labels.some(
        (label) => label.className === "meteo-gram-dewpoint-label" && label.text === "Td -20°",
      ),
    ).toBe(true);

    // Hot summer desert profile reaches >30°C and emits a 30°C isotherm dynamically!
    const hotProfile = deterministicSceneProfile();
    for (const hour of hotProfile.hours) {
      hour.surface.temperatureC = 36;
      hour.surface.dewPointC = 14;
      hour.levels = [
        {
          pressureHpa: 850,
          heightM: 1600,
          temperatureC: 31,
          dewPointC: 10,
          windSpeedMps: 3,
          windDirectionDeg: 220,
        },
        {
          pressureHpa: 700,
          heightM: 3200,
          temperatureC: 15,
          dewPointC: 0,
          windSpeedMps: 6,
          windDirectionDeg: 230,
        },
      ];
    }
    const hotScene = buildMeteogramScene(hotProfile, {
      ...TZ,
      overlays: { temperature: true },
    });
    expect(
      hotScene.labels.some(
        (label) => label.className === "meteo-gram-isotherm-label" && label.text === "30°",
      ),
    ).toBe(true);
  });

  it("defers thermal-index and relative-humidity node computation when their overlays are off while preserving cursorReading parity", () => {
    const profile = deterministicSceneProfile();
    const defaultData = prepareMeteogramData(profile, TZ);
    const tiDescriptor = Object.getOwnPropertyDescriptor(defaultData.sampling[0], "thermalIndexC");
    const rhDescriptor = Object.getOwnPropertyDescriptor(
      defaultData.sampling[0],
      "relativeHumidityPercent",
    );
    expect(tiDescriptor?.get).toBeTypeOf("function");
    expect(rhDescriptor?.get).toBeTypeOf("function");
    expect(tiDescriptor?.enumerable).toBe(true);
    expect(rhDescriptor?.enumerable).toBe(true);

    // Memoized on demand and identical to eager overlay computation.
    const firstTi = defaultData.sampling[3].thermalIndexC;
    expect(defaultData.sampling[3].thermalIndexC).toBe(firstTi);

    const defaultScene = buildMeteogramScene(profile, TZ);
    const eagerScene = buildMeteogramScene(profile, {
      ...TZ,
      overlays: { thermalIndex: true, relativeHumidity: true },
    });
    const x = xForHour(defaultScene, 3);
    const y = yForAltitude(defaultScene, 1800);
    const lazyReading = cursorReading(defaultScene, x, y);
    const eagerReading = cursorReading(eagerScene, x, y);
    expect(lazyReading?.thermalIndexC).toBeCloseTo(eagerReading!.thermalIndexC!, 9);
    expect(lazyReading?.relativeHumidityPercent).toBeCloseTo(
      eagerReading!.relativeHumidityPercent!,
      9,
    );
  });
});
