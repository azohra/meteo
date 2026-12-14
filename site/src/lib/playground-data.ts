import {
  parseSiteContext,
  parseSiteForecast,
  siteForecastSchema,
  type SiteContext,
  type SiteForecast,
} from "@azohra/meteo.briefing/contract";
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

export interface PlaygroundDatasetEntry {
  id: string;
  group: "sample" | "scenario";
  label: string;
  summary: string;
  timeZone: string;
  launchElevationM: number;
  defaultArc: DirectionArc;
  hasPassiveSmoke: boolean;
  /** Key in `PlaygroundPayload.profilesById` (or populated on-demand from `profileUrl`). */
  profileId: string;
  /** Same-origin static JSON path for bundled sample profiles loaded on demand. */
  profileUrl?: string;
  /** Keys in `PlaygroundPayload.profilesById` for multi-model presets. */
  forecastIds?: string[];
}

export interface PlaygroundSiteOverviewEntry {
  datasetId: string;
  siteId: string;
  siteName: string;
  timeZone: string;
  launchElevationM: number;
  launchWindows?: DirectionArc[];
  /** Key in `PlaygroundPayload.profilesById` (fetched on demand via `profileUrl`). */
  profileId: string;
  profileUrl: string;
}

export interface PlaygroundSiteOverview {
  day: string;
  note: string;
  siteContextUrl: string;
  sites: PlaygroundSiteOverviewEntry[];
}

export interface PlaygroundVerificationMeta {
  siteName: string;
  note: string;
  baseProfileId: string;
}

export interface PlaygroundPayload {
  profilesById: Record<string, SiteForecast>;
  datasets: PlaygroundDatasetEntry[];
  siteOverview: PlaygroundSiteOverview;
  verification: PlaygroundVerificationMeta;
}

function aspectArc(aspectDeg: number | undefined): DirectionArc {
  if (typeof aspectDeg !== "number" || !Number.isFinite(aspectDeg)) {
    return { fromDeg: 200, toDeg: 280 };
  }
  return {
    fromDeg: Math.round(normalizeDegrees(aspectDeg - 45)),
    toDeg: Math.round(normalizeDegrees(aspectDeg + 45)),
  };
}

function buildDatasetsAndOverview(): {
  profilesById: Record<string, SiteForecast>;
  datasets: PlaygroundDatasetEntry[];
  siteOverview: PlaygroundSiteOverview;
} {
  const profilesById: Record<string, SiteForecast> = {};
  const datasets: PlaygroundDatasetEntry[] = [];

  // 1. Teaching scenarios (6 distinct cases; deduplicated by profileId)
  const convective = scenarioById("convective-cycle");
  profilesById["scenario:convective-cycle"] = convective.profile;
  datasets.push({
    id: "convective-cycle",
    group: "scenario",
    label: "Fair-weather convective cycle",
    summary: convective.lesson,
    timeZone: convective.timeZone,
    launchElevationM: convective.launch.elevationM,
    defaultArc: { fromDeg: 180, toDeg: 260 },
    hasPassiveSmoke: false,
    profileId: "scenario:convective-cycle",
  });

  // Multi-model pair: store each run once in profilesById and reference by id.
  const earlier = scenarioById("model-timing-disagreement", "earlier");
  const later = scenarioById("model-timing-disagreement", "later");
  const hrdpsPair = siteForecastSchema.parse({
    ...earlier.profile,
    model: "hrdps-continental",
    site: { ...earlier.profile.site, name: "Synthetic Ridge (multi-model)" },
  });
  const hrrrPair = siteForecastSchema.parse({
    ...later.profile,
    model: "hrrr-conus",
    site: { ...later.profile.site, name: "Synthetic Ridge (multi-model)" },
  });
  profilesById["scenario:multi-model-hrdps"] = hrdpsPair;
  profilesById["scenario:multi-model-hrrr"] = hrrrPair;
  datasets.push({
    id: "multi-model-timing",
    group: "scenario",
    label: "Multi-model timing (2 models)",
    summary:
      "Two deterministic runs on the same day, two hours apart. Click model pills or compare-board rows to switch the active Meteogram, sounding, and hodograph.",
    timeZone: earlier.timeZone,
    launchElevationM: earlier.launch.elevationM,
    defaultArc: { fromDeg: 200, toDeg: 280 },
    hasPassiveSmoke: false,
    profileId: "scenario:multi-model-hrdps",
    forecastIds: ["scenario:multi-model-hrdps", "scenario:multi-model-hrrr"],
  });

  const singleSpecs: Array<{
    id: string;
    label: string;
    defaultArc: DirectionArc;
    hasPassiveSmoke?: boolean;
  }> = [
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
      id: "cape-under-cap",
      label: "CAPE under weakening cap",
      defaultArc: { fromDeg: 200, toDeg: 280 },
    },
  ];

  for (const spec of singleSpecs) {
    const scenario = scenarioById(spec.id);
    const profileId = `scenario:${spec.id}`;
    profilesById[profileId] = scenario.profile;
    datasets.push({
      id: spec.id,
      group: "scenario",
      label: spec.label,
      summary: scenario.lesson,
      timeZone: scenario.timeZone,
      launchElevationM: scenario.launch.elevationM,
      defaultArc: spec.defaultArc,
      hasPassiveSmoke: spec.hasPassiveSmoke === true,
      profileId,
    });
  }

  const ensemble = scenarioById("ensemble-wide");
  const memberCount = ensemble.profile.run.members;
  profilesById["scenario:ensemble-wide"] = ensemble.profile;
  datasets.push({
    id: "ensemble-wide",
    group: "scenario",
    label:
      typeof memberCount === "number"
        ? `Wide ensemble spread (${memberCount} members)`
        : "Wide ensemble spread",
    summary: ensemble.lesson,
    timeZone: ensemble.timeZone,
    launchElevationM: ensemble.launch.elevationM,
    defaultArc: { fromDeg: 200, toDeg: 280 },
    hasPassiveSmoke: false,
    profileId: "scenario:ensemble-wide",
  });

  // 2. Bundled HRDPS continental sample (3 BC sites) — metadata validated at build time;
  // full documents already live under /data-sample/ and load on demand from the same origin.
  const sampleContext: SiteContext | null = parseSiteContext(rawSampleContext);
  const rawSamples: ReadonlyArray<unknown> = [rawTestHill, rawTestRidge, rawTestValley];
  const sampleSites: PlaygroundSiteOverviewEntry[] = [];

  for (const raw of rawSamples) {
    const profile = parseSiteForecast(raw);
    if (!profile) continue;
    const entry = sampleContext?.sites[profile.site.id] ?? null;
    const launchElevationM = Math.round(
      entry?.elevation.elevationM ?? profile.site.modelElevationM,
    );
    const defaultArc = aspectArc(entry?.terrain.aspectDeg);
    const profileId = `sample:${profile.site.id}`;
    const profileUrl = `/data-sample/hrdps-continental/sites/${profile.site.id}.json`;
    const datasetId = `sample-${profile.site.id}`;
    const timeZone = profile.site.timeZone ?? "America/Vancouver";

    datasets.push({
      id: datasetId,
      group: "sample",
      label: `${profile.site.name} (${launchElevationM.toLocaleString("en-CA")} m)`,
      summary: `Bundled 8-hour HRDPS continental sample (2026-08-12 12Z) for ${profile.site.name}, BC, with terrain elevation from site-context.json.`,
      timeZone,
      launchElevationM,
      defaultArc,
      hasPassiveSmoke: false,
      profileId,
      profileUrl,
    });
    sampleSites.push({
      datasetId,
      siteId: profile.site.id,
      siteName: profile.site.name,
      timeZone,
      launchElevationM,
      launchWindows: [defaultArc],
      profileId,
      profileUrl,
    });
  }

  return {
    profilesById,
    datasets,
    siteOverview: {
      day: "2026-08-12",
      note: "Three British Columbia test sites from the bundled 8-hour HRDPS continental sample (2026-08-12 12Z), with terrain elevation and aspect from site-context.json. Click any row to load that site in the forecast deck.",
      siteContextUrl: "/data-sample/site-context.json",
      sites: sampleSites,
    },
  };
}

export function buildPlaygroundPayload(): PlaygroundPayload {
  const { profilesById, datasets, siteOverview } = buildDatasetsAndOverview();
  return {
    profilesById,
    datasets,
    siteOverview,
    verification: {
      siteName: "Launch Ridge (synthetic 36 h verification)",
      note: "Synthetic 36-hour fixture comparing three simulated runs against simulated hourly surface observations. Scored live in the browser with scoreForecastAgainstObservations and rankModelScorecards — numbers illustrate the verification API, not real model rankings.",
      baseProfileId: "scenario:convective-cycle",
    },
  };
}
