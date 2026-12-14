import {
  parseSiteContext,
  parseSiteForecast,
  siteForecastSchema,
  type SiteContext,
  type SiteContextEntry,
  type SiteForecast,
} from "@azohra/meteo.briefing/contract";
import type { ObservedWindPoint } from "@azohra/meteo.briefing";
import { normalizeDegrees, type DirectionArc } from "@azohra/meteo.core";
import rawSampleContext from "../../public/data-sample/site-context.json";
import rawTestHill from "../../public/data-sample/hrdps-continental/sites/test-hill.json";
import rawTestRidge from "../../public/data-sample/hrdps-continental/sites/test-ridge.json";
import rawTestValley from "../../public/data-sample/hrdps-continental/sites/test-valley.json";
import { scenarioById } from "./scenarios";

if (typeof window !== "undefined") {
  throw new Error(
    "[playground-data] server-only — build in Astro frontmatter and embed JSON for client scripts",
  );
}

export interface PlaygroundScenarioEntry {
  id: string;
  label: string;
  summary: string;
  timeZone: string;
  launchElevationM: number;
  defaultArc: DirectionArc;
  hasPassiveSmoke: boolean;
  profile: SiteForecast;
  /** Present for multi-model presets so `<meteo-compare-board>` renders live. */
  forecasts?: SiteForecast[];
}

export interface PlaygroundSiteOverviewEntry {
  siteId: string;
  siteName: string;
  timeZone: string;
  launchElevationM: number;
  launchWindows?: DirectionArc[];
  siteContext?: SiteContextEntry | null;
  profile: SiteForecast;
}

export interface PlaygroundSiteOverviewSet {
  id: "synthetic" | "sample";
  label: string;
  day: string;
  note: string;
  sites: PlaygroundSiteOverviewEntry[];
}

export interface PlaygroundVerificationFixture {
  siteName: string;
  note: string;
  forecasts: SiteForecast[];
  observations: ObservedWindPoint[];
}

export interface PlaygroundPayload {
  scenarios: PlaygroundScenarioEntry[];
  siteOverviewSets: PlaygroundSiteOverviewSet[];
  verification: PlaygroundVerificationFixture;
}

function buildMultiModelPair(): PlaygroundScenarioEntry {
  const earlier = scenarioById("model-timing-disagreement", "earlier");
  const later = scenarioById("model-timing-disagreement", "later");
  const hrdps = siteForecastSchema.parse({
    ...earlier.profile,
    model: "hrdps-continental",
    site: { ...earlier.profile.site, name: "Synthetic Ridge (multi-model)" },
  });
  const hrrr = siteForecastSchema.parse({
    ...later.profile,
    model: "hrrr-conus",
    site: { ...later.profile.site, name: "Synthetic Ridge (multi-model)" },
  });
  return {
    id: "multi-model-timing",
    label: "Multi-model timing (2 models)",
    summary:
      "Two deterministic runs on the same day, two hours apart. Click model tabs or compare-board rows to switch the active Meteogram, sounding, and hodograph.",
    timeZone: earlier.timeZone,
    launchElevationM: earlier.launch.elevationM,
    defaultArc: { fromDeg: 200, toDeg: 280 },
    hasPassiveSmoke: false,
    profile: hrdps,
    forecasts: [hrdps, hrrr],
  };
}

function buildScenarios(): PlaygroundScenarioEntry[] {
  const specs: Array<{
    id: string;
    label: string;
    defaultArc: DirectionArc;
    hasPassiveSmoke?: boolean;
  }> = [
    {
      id: "convective-cycle",
      label: "Fair-weather convective cycle",
      defaultArc: { fromDeg: 180, toDeg: 260 },
    },
    {
      id: "shear-through-lift-band",
      label: "Wind shear through lift band",
      defaultArc: { fromDeg: 190, toDeg: 270 },
    },
    {
      id: "smoke-over-thermals",
      label: "Wildfire smoke over thermals",
      defaultArc: { fromDeg: 180, toDeg: 260 },
      hasPassiveSmoke: true,
    },
    {
      id: "morning-inversion-erodes",
      label: "Morning inversion erodes",
      defaultArc: { fromDeg: 200, toDeg: 280 },
    },
    {
      id: "cloud-base-limits-lift",
      label: "Cloud base caps lift",
      defaultArc: { fromDeg: 200, toDeg: 280 },
    },
    {
      id: "cape-under-cap",
      label: "CAPE under weakening cap",
      defaultArc: { fromDeg: 200, toDeg: 280 },
    },
    {
      id: "front-arrival",
      label: "Frontal arrival sequence",
      defaultArc: { fromDeg: 190, toDeg: 270 },
    },
    {
      id: "ensemble-wide",
      label: "Wide ensemble spread (20 members)",
      defaultArc: { fromDeg: 200, toDeg: 280 },
    },
  ];

  const entries: PlaygroundScenarioEntry[] = specs.map((spec) => {
    const scenario = scenarioById(spec.id);
    return {
      id: spec.id,
      label: spec.label,
      summary: scenario.lesson,
      timeZone: scenario.timeZone,
      launchElevationM: scenario.launch.elevationM,
      defaultArc: spec.defaultArc,
      hasPassiveSmoke: spec.hasPassiveSmoke === true,
      profile: scenario.profile,
    };
  });

  entries.splice(1, 0, buildMultiModelPair());
  return entries;
}

function buildSiteOverviewSets(): PlaygroundSiteOverviewSet[] {
  const syntheticSpecs: Array<{ id: string; arc: DirectionArc }> = [
    { id: "convective-cycle", arc: { fromDeg: 180, toDeg: 260 } },
    { id: "cloud-base-limits-lift", arc: { fromDeg: 190, toDeg: 270 } },
    { id: "shear-through-lift-band", arc: { fromDeg: 190, toDeg: 270 } },
    { id: "morning-inversion-erodes", arc: { fromDeg: 200, toDeg: 280 } },
    { id: "cape-under-cap", arc: { fromDeg: 200, toDeg: 280 } },
    { id: "persistent-inversion", arc: { fromDeg: 200, toDeg: 280 } },
  ];

  const syntheticSites: PlaygroundSiteOverviewEntry[] = syntheticSpecs.map(({ id, arc }) => {
    const scenario = scenarioById(id);
    return {
      siteId: scenario.profile.site.id,
      siteName: scenario.profile.site.name,
      timeZone: scenario.timeZone,
      launchElevationM: scenario.launch.elevationM,
      launchWindows: [arc],
      profile: scenario.profile,
    };
  });

  const sampleContext: SiteContext | null = parseSiteContext(rawSampleContext);
  const rawSamples: ReadonlyArray<unknown> = [rawTestHill, rawTestRidge, rawTestValley];
  const sampleSites: PlaygroundSiteOverviewEntry[] = [];
  for (const raw of rawSamples) {
    const profile = parseSiteForecast(raw);
    if (!profile) continue;
    const entry = sampleContext?.sites[profile.site.id] ?? null;
    sampleSites.push({
      siteId: profile.site.id,
      siteName: profile.site.name,
      timeZone: profile.site.timeZone ?? "America/Vancouver",
      launchElevationM: entry?.elevation.elevationM ?? Math.round(profile.site.modelElevationM),
      siteContext: entry,
      profile,
    });
  }

  return [
    {
      id: "synthetic",
      label: "Synthetic sites (6 launches)",
      day: "2000-01-01",
      note: "Six committed soaring scenarios on one shared day. Click any row to load that launch into the deck above.",
      sites: syntheticSites,
    },
    {
      id: "sample",
      label: "Hosted HRDPS sample (3 BC sites)",
      day: "2026-08-12",
      note: "Real 8-hour HRDPS continental sample with terrain elevation and aspect from site-context.json.",
      sites: sampleSites,
    },
  ];
}

function buildVerificationFixture(): PlaygroundVerificationFixture {
  const base = scenarioById("convective-cycle").profile;
  const referenceMs = Date.UTC(2026, 6, 15, 6, 0, 0);
  const referenceTime = new Date(referenceMs).toISOString().replace(".000Z", "Z");
  const templateHours = base.hours;

  // Expand to 36 forecast hours across 0-12h, 12-24h, and 24-48h lead buckets
  // so every lead-time bucket has deterministic matched samples.
  const hoursCount = 36;
  const observations: ObservedWindPoint[] = [];

  const makeModelProfile = (
    modelSlug: string,
    windBiasMps: number,
    windJitterMps: number,
    dirBiasDeg: number,
    dirJitterDeg: number,
    tempBiasC: number,
    tempJitterC: number,
    leadDriftFactor: number,
  ): SiteForecast => {
    const hours = Array.from({ length: hoursCount }, (_, idx) => {
      const leadHours = idx + 1;
      const validMs = referenceMs + leadHours * 3_600_000;
      const validAt = new Date(validMs).toISOString().replace(".000Z", "Z");
      const src = templateHours[idx % templateHours.length]!;
      const wave = Math.sin(idx * 0.9 + 0.4);
      const wave2 = Math.cos(idx * 1.3);
      const drift = 1 + (leadHours / 36) * leadDriftFactor;

      const baseWind = typeof src.surface.windSpeedMps === "number" ? src.surface.windSpeedMps : 3;
      const baseDir =
        typeof src.surface.windDirectionDeg === "number" ? src.surface.windDirectionDeg : 220;
      const baseTemp = typeof src.surface.temperatureC === "number" ? src.surface.temperatureC : 18;

      const obsWind = Math.max(1.8, Math.round((baseWind + 1.4 + wave * 0.6) * 100) / 100);
      const obsDir = Math.round(normalizeDegrees(baseDir + wave2 * 14));
      const obsTemp = Math.round((baseTemp + wave * 0.5) * 100) / 100;

      if (modelSlug === "hrdps-continental") {
        observations.push({
          observedAt: validAt,
          windSpeedMps: obsWind,
          windDirectionDeg: obsDir,
          temperatureC: obsTemp,
        });
      }

      const fcWind = Math.max(
        0.5,
        Math.round((obsWind + (windBiasMps + wave2 * windJitterMps) * drift) * 100) / 100,
      );
      const fcDir = Math.round(
        normalizeDegrees(obsDir + (dirBiasDeg + wave * dirJitterDeg) * drift),
      );
      const fcTemp = Math.round((obsTemp + (tempBiasC + wave2 * tempJitterC) * drift) * 100) / 100;

      return {
        ...src,
        validAt,
        surface: {
          ...src.surface,
          windSpeedMps: fcWind,
          windDirectionDeg: fcDir,
          temperatureC: fcTemp,
        },
      };
    });

    return siteForecastSchema.parse({
      ...base,
      model: modelSlug,
      run: { referenceTime, generatedAt: referenceTime },
      site: { ...base.site, id: "launch-ridge", name: "Launch Ridge" },
      hours,
    });
  };

  const forecasts = [
    makeModelProfile("hrdps-continental", 0.35, 0.45, 7, 6, -0.4, 0.5, 0.35),
    makeModelProfile("hrrr-conus", -0.55, 0.75, -12, 9, 0.8, 0.7, 0.5),
    makeModelProfile("rdps", 1.25, 0.95, 19, 14, -1.35, 0.9, 0.7),
  ];

  return {
    siteName: "Launch Ridge (synthetic 36 h verification)",
    note: "Deterministic 36-hour comparison across three models and hourly surface observations, scored live in the browser with scoreForecastAgainstObservations and rankModelScorecards.",
    forecasts,
    observations,
  };
}

export function buildPlaygroundPayload(): PlaygroundPayload {
  return {
    scenarios: buildScenarios(),
    siteOverviewSets: buildSiteOverviewSets(),
    verification: buildVerificationFixture(),
  };
}
