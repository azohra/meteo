/* Browser controller for /playground/.
 * Runs published @azohra/meteo.briefing and @azohra/meteo.station packages
 * live in the visitor's browser with zero external requests on page load. */
import {
  analyzeForecast,
  compareSites,
  formatAltitude,
  formatSpeed,
  p50,
  parseSiteContext,
  parseSiteForecast,
  rankModelScorecards,
  safeParseSiteForecastJson,
  scoreForecastAgainstObservations,
  type AltitudeUnit,
  type DisplayUnits,
  type ForecastFinding,
  type ObservedStationSeries,
  type ObservedWindPoint,
  type PressureUnit,
  type ScorecardRankingMetric,
  type SiteContext,
  type SiteForecast,
  type SpeedUnit,
  type TemperatureUnit,
} from "@azohra/meteo.briefing";
import {
  defineMeteoBriefingElements,
  type ForecastDeckElement,
  type SiteOverviewElement,
} from "@azohra/meteo.briefing/elements";
import { kmhToMps, normalizeDegrees, type DirectionArc } from "@azohra/meteo.core";
import {
  STATION_SCHEMA_VERSION,
  type LiveSamples,
  type Station,
  type StationFeed,
} from "@azohra/meteo.station";
import {
  defineMeteoElements,
  type StationCardElement,
  type StationFeedElement,
  type WindRoseElement,
  type WindSampleStripElement,
} from "@azohra/meteo.station/elements";
import type { PlaygroundDatasetEntry, PlaygroundPayload } from "./playground-data";
import { buildExhibitFeed } from "./station-exhibit";

const OPENWINDMAP_LIVE_BASE = "https://api.pioupiou.fr/v1/live-with-meta";

type PlaygroundTab = "deck" | "sites" | "station";

function clock(localIso: string): string {
  return localIso.slice(11, 16);
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function formatSigned(value: number | null, unit: string, decimals = 1): string {
  if (value === null) return "—";
  const rounded = Number(value.toFixed(decimals));
  const prefix = rounded > 0 ? "+" : "";
  return `${prefix}${rounded.toFixed(decimals)} ${unit}`;
}

function formatMetric(value: number | null, unit: string, decimals = 1): string {
  if (value === null) return "—";
  return `${value.toFixed(decimals)} ${unit}`;
}

function synthesizeStationOverlay(
  profile: SiteForecast,
  launchElevationM: number,
): ObservedStationSeries {
  // Deterministic observed surface points anchored to the active profile's
  // own timestamps so toggling the overlay plots visible markers on every dataset.
  const cutoff = Math.max(3, Math.ceil(profile.hours.length * 0.72));
  const points = profile.hours.slice(0, cutoff).map((hour, index) => {
    const fcSpeed = p50(hour.surface.windSpeedMps);
    const fcDir = p50(hour.surface.windDirectionDeg);
    const fcTemp = p50(hour.surface.temperatureC);
    const wobble = Math.sin(index * 1.15 + 0.35);
    const windSpeedMps =
      fcSpeed === null ? null : Math.max(0.4, round1(fcSpeed + 0.65 + wobble * 0.55));
    const windGustMps =
      windSpeedMps === null ? null : round1(windSpeedMps * 1.32 + Math.abs(wobble) * 0.9);
    const windDirectionDeg =
      fcDir === null ? null : Math.round(normalizeDegrees(fcDir + 10 + wobble * 9));
    const temperatureC = fcTemp === null ? null : round1(fcTemp + 0.45 + wobble * 0.35);
    return {
      observedAt: hour.validAt,
      windSpeedMps,
      windGustMps,
      windDirectionDeg,
      temperatureC,
    };
  });

  return {
    stationId: `${profile.site.id}-obs`,
    stationName: "Launch station (simulated)",
    elevationM: launchElevationM,
    points,
  };
}

function buildSyntheticVerificationData(base: SiteForecast): {
  forecasts: SiteForecast[];
  observations: ObservedWindPoint[];
} {
  // Deterministic 36-hour surface-only fixture across 0-12h, 12-24h, and 24-48h
  // lead buckets so every bucket has matched samples without bloating inline JSON.
  const referenceMs = Date.UTC(2026, 6, 15, 6, 0, 0);
  const referenceTime = new Date(referenceMs).toISOString().replace(".000Z", "Z");
  const templateHours = base.hours;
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
          temperatureC: fcTemp,
          windSpeedMps: fcWind,
          windDirectionDeg: fcDir,
        },
        levels: [],
      };
    });

    return {
      ...base,
      model: modelSlug,
      run: { referenceTime, generatedAt: referenceTime },
      site: { ...base.site, id: "launch-ridge", name: "Launch Ridge" },
      hours,
    };
  };

  return {
    forecasts: [
      makeModelProfile("hrdps-continental", 0.35, 0.45, 7, 6, -0.4, 0.5, 0.35),
      makeModelProfile("hrrr-conus", -0.55, 0.75, -12, 9, 0.8, 0.7, 0.5),
      makeModelProfile("rdps", 1.25, 0.95, 19, 14, -1.35, 0.9, 0.7),
    ],
    observations,
  };
}

function buildSimulatedLiveSamples(
  nowMs: number,
  baseSpeedMps: number,
  baseDirDeg: number,
): LiveSamples {
  return {
    intervalSeconds: 3,
    points: Array.from({ length: 60 }, (_, index) => ({
      observedAt: new Date(nowMs - (59 - index) * 3_000).toISOString(),
      windMps: Math.max(0.5, round1(baseSpeedMps + Math.sin(index / 5) * 1.3)),
      windDirectionDeg: Math.round(normalizeDegrees(baseDirDeg + Math.sin(index / 4) * 16)),
    })),
  };
}

function arcSectorPath(
  cx: number,
  cy: number,
  radius: number,
  fromDeg: number,
  toDeg: number,
): string {
  const from = normalizeDegrees(fromDeg);
  const to = normalizeDegrees(toDeg);
  const span = (to - from + 360) % 360;
  if (span === 0 || span >= 359) {
    return `M ${cx} ${cy - radius} A ${radius} ${radius} 0 1 1 ${cx - 0.01} ${cy - radius} Z`;
  }
  const rad = (deg: number) => ((deg - 90) * Math.PI) / 180;
  const x1 = cx + radius * Math.cos(rad(from));
  const y1 = cy + radius * Math.sin(rad(from));
  const x2 = cx + radius * Math.cos(rad(to));
  const y2 = cy + radius * Math.sin(rad(to));
  const largeArc = span > 180 ? 1 : 0;
  return `M ${cx} ${cy} L ${x1.toFixed(1)} ${y1.toFixed(1)} A ${radius} ${radius} 0 ${largeArc} 1 ${x2.toFixed(1)} ${y2.toFixed(1)} Z`;
}

function parseOpenWindMapBrowserResponse(stationId: number, raw: unknown): Station | null {
  if (typeof raw !== "object" || raw === null || !("data" in raw)) return null;
  const data = (raw as { data?: Record<string, unknown> }).data;
  if (!data || typeof data !== "object") return null;
  const status = data.status as { state?: string } | undefined;
  if (status?.state === "off") return null;
  const m = data.measurements as Record<string, unknown> | undefined;
  if (!m || typeof m.date !== "string" || typeof m.wind_speed_avg !== "number") return null;
  const meta = (data.meta as Record<string, unknown> | undefined) ?? {};
  const loc = (data.location as Record<string, unknown> | undefined) ?? {};
  const windAvgMps = kmhToMps(m.wind_speed_avg);
  const windGustMps = typeof m.wind_speed_max === "number" ? kmhToMps(m.wind_speed_max) : null;
  const windLullMps = typeof m.wind_speed_min === "number" ? kmhToMps(m.wind_speed_min) : null;
  const heading =
    typeof m.wind_heading === "number" && Number.isFinite(m.wind_heading)
      ? normalizeDegrees(m.wind_heading)
      : null;

  return {
    id: `owm-${stationId}`,
    name:
      typeof meta.name === "string" && meta.name.trim() !== ""
        ? meta.name
        : `OpenWindMap #${stationId}`,
    sourceLabel: "OpenWindMap",
    pageUrl: `https://www.openwindmap.org/PP${stationId}`,
    latitude: typeof loc.latitude === "number" ? loc.latitude : null,
    longitude: typeof loc.longitude === "number" ? loc.longitude : null,
    timeZone: null,
    elevationM: null,
    capabilities: { gustLull: true, temperature: false, conditions: false, history: false },
    samplingWindowSeconds: 240,
    recommendedPollSeconds: 120,
    status: "ok",
    reading: {
      observedAt: m.date,
      windAvgMps,
      windGustMps,
      windLullMps,
      windDirectionDeg: windAvgMps < 0.25 ? null : heading,
      temperatureC: null,
      windChillC: null,
      conditions: null,
    },
    history: null,
  };
}

export function initPlayground(): void {
  const payloadEl = document.querySelector<HTMLScriptElement>("#playground-payload");
  if (!payloadEl?.textContent) return;
  const payload = JSON.parse(payloadEl.textContent) as PlaygroundPayload;

  const deck = document.querySelector<ForecastDeckElement>("#pg-forecast-deck");
  const overviewEl = document.querySelector<SiteOverviewElement>("#pg-site-overview");
  const stationFeedEl = document.querySelector<StationFeedElement>("#pg-station-feed");
  const stationCardEl = document.querySelector<StationCardElement>("#pg-station-card");
  const sampleStripEl = document.querySelector<WindSampleStripElement>("#pg-sample-strip");
  const stationRoseEl = document.querySelector<WindRoseElement>("#pg-station-rose");
  if (!deck || !overviewEl || !stationFeedEl || !stationCardEl || !sampleStripEl) return;

  const profileCache = new Map<string, SiteForecast>(Object.entries(payload.profilesById));
  let sampleSiteContext: SiteContext | null = null;
  let sampleLoadPromise: Promise<void> | null = null;

  const loadSampleProfiles = (): Promise<void> => {
    if (sampleLoadPromise) return sampleLoadPromise;
    sampleLoadPromise = (async () => {
      const [ctxRes, ...siteRes] = await Promise.all([
        fetch(payload.siteOverview.siteContextUrl),
        ...payload.siteOverview.sites.map((site) => fetch(site.profileUrl)),
      ]);
      if (ctxRes.ok) {
        sampleSiteContext = parseSiteContext(await ctxRes.json());
      }
      await Promise.all(
        payload.siteOverview.sites.map(async (site, idx) => {
          const res = siteRes[idx];
          if (!res?.ok) return;
          const parsed = parseSiteForecast(await res.json());
          if (parsed) profileCache.set(site.profileId, parsed);
        }),
      );
    })();
    return sampleLoadPromise;
  };

  const getCachedProfile = (id: string): SiteForecast => {
    const profile = profileCache.get(id);
    if (!profile) throw new Error(`[playground] missing profile ${id}`);
    return profile;
  };

  const ensureProfile = async (id: string, url?: string): Promise<SiteForecast | null> => {
    const existing = profileCache.get(id);
    if (existing) return existing;
    if (!url) return null;
    await loadSampleProfiles();
    return profileCache.get(id) ?? null;
  };

  // Tabs & drawers
  const tabButtons = [...document.querySelectorAll<HTMLButtonElement>("[data-pg-tab]")];
  const tabPanels = [...document.querySelectorAll<HTMLElement>("[data-pg-panel]")];
  const deckLayout = document.querySelector<HTMLElement>("#pg-deck-layout");
  const launchToggleBtn = document.querySelector<HTMLButtonElement>("#pg-launch-toggle");
  const launchRail = document.querySelector<HTMLElement>("#pg-launch-rail");
  const loaderToggleBtn = document.querySelector<HTMLButtonElement>("#pg-loader-toggle");
  const loaderPanel = document.querySelector<HTMLElement>("#pg-loader-panel");

  // Controls
  const scenarioSelect = document.querySelector<HTMLSelectElement>("#pg-scenario");
  const scenarioSummary = document.querySelector<HTMLElement>("#pg-scenario-summary");
  const overlayToggle = document.querySelector<HTMLInputElement>("#pg-overlay-station");
  const smokeToggle = document.querySelector<HTMLInputElement>("#pg-smoke-adjusted");
  const smokeControlWrap = document.querySelector<HTMLElement>("#pg-smoke-wrap");

  // Custom JSON / URL loader
  const customForm = document.querySelector<HTMLFormElement>("#pg-custom-form");
  const customUrlInput = document.querySelector<HTMLInputElement>("#pg-custom-url");
  const customJsonInput = document.querySelector<HTMLTextAreaElement>("#pg-custom-json");
  const customStatus = document.querySelector<HTMLElement>("#pg-custom-status");
  const customResetBtn = document.querySelector<HTMLButtonElement>("#pg-custom-reset");

  // Launch elevation & wind arc controls
  const elevInput = document.querySelector<HTMLInputElement>("#pg-launch-elev");
  const elevNumber = document.querySelector<HTMLOutputElement>("#pg-launch-elev-value");
  const arcFromInput = document.querySelector<HTMLInputElement>("#pg-arc-from");
  const arcToInput = document.querySelector<HTMLInputElement>("#pg-arc-to");
  const compassArcPath = document.querySelector<SVGPathElement>("#pg-compass-arc");
  const compassLeePath = document.querySelector<SVGPathElement>("#pg-compass-lee");
  const findingsList = document.querySelector<HTMLElement>("#pg-launch-findings");
  const overviewNote = document.querySelector<HTMLElement>("#pg-overview-note");

  // Station controls
  const owmForm = document.querySelector<HTMLFormElement>("#pg-owm-form");
  const owmInput = document.querySelector<HTMLInputElement>("#pg-owm-id");
  const owmStatus = document.querySelector<HTMLElement>("#pg-owm-status");
  const sampleStripWrap = document.querySelector<HTMLElement>("#pg-sample-strip-wrap");
  const stationRoseWrap = document.querySelector<HTMLElement>("#pg-station-rose-wrap");

  // Verification controls
  const verifyTableBody = document.querySelector<HTMLElement>("#pg-verify-body");
  const verifyBucketsBody = document.querySelector<HTMLElement>("#pg-verify-buckets");

  // State
  let activeDataset: PlaygroundDatasetEntry = payload.datasets[0]!;
  let activeProfile: SiteForecast = getCachedProfile(activeDataset.profileId);
  let activeForecasts: SiteForecast[] | null = activeDataset.forecastIds
    ? activeDataset.forecastIds.map(getCachedProfile)
    : null;
  let activeTimeZone: string = activeDataset.timeZone;
  let launchElevationM: number = activeDataset.launchElevationM;
  let launchArc: DirectionArc = { ...activeDataset.defaultArc };
  let overlayStation = false;
  let smokeAdjusted = false;
  let activeStationPreset: "launch-ridge" | "summit-logger" | "valley-tempest" | "openwindmap" =
    "launch-ridge";
  let liveOwmFeed: StationFeed | null = null;
  let verifyMetric: ScorecardRankingMetric = "composite";

  const units: Required<DisplayUnits> = {
    speed: "kmh",
    altitude: "m",
    temperature: "C",
    pressure: "hPa",
  };

  const syncDeck = () => {
    deck.setAttribute("time-zone", activeTimeZone);
    deck.units = { ...units };
    deck.launch = { name: "Launch", elevationM: launchElevationM };
    deck.launchWindows = [{ fromDeg: launchArc.fromDeg, toDeg: launchArc.toDeg }];
    deck.stationObservations = overlayStation
      ? synthesizeStationOverlay(activeProfile, launchElevationM)
      : null;
    if (activeForecasts && activeForecasts.length > 1) {
      deck.profile = null;
      deck.forecasts = activeForecasts;
    } else {
      deck.forecasts = null;
      deck.profile = activeProfile;
    }

    // Apply smoke-adjusted directly to the inner <meteo-meteogram> element when present
    queueMicrotask(() => {
      const gram = deck.querySelector("meteo-meteogram");
      if (!gram) return;
      if (smokeAdjusted) gram.setAttribute("smoke-adjusted", "");
      else gram.removeAttribute("smoke-adjusted");
    });
  };

  const renderCompass = () => {
    if (compassArcPath) {
      compassArcPath.setAttribute(
        "d",
        arcSectorPath(60, 60, 44, launchArc.fromDeg, launchArc.toDeg),
      );
    }
    if (compassLeePath) {
      const span =
        (normalizeDegrees(launchArc.toDeg) - normalizeDegrees(launchArc.fromDeg) + 360) % 360;
      if (span === 0 || span >= 359) {
        compassLeePath.setAttribute("d", "");
      } else {
        compassLeePath.setAttribute(
          "d",
          arcSectorPath(
            60,
            60,
            44,
            normalizeDegrees(launchArc.fromDeg + 180),
            normalizeDegrees(launchArc.toDeg + 180),
          ),
        );
      }
    }
  };

  const renderLaunchFindings = () => {
    if (!findingsList) return;
    if (elevNumber) {
      elevNumber.textContent = formatAltitude(launchElevationM, units.altitude);
    }
    renderCompass();

    const analysis = analyzeForecast(activeProfile, {
      timeZone: activeTimeZone,
      launch: { elevationM: launchElevationM },
      launchWindows: [launchArc],
      windCeilings: { surfaceMps: 6.5, bandMps: 9 },
    });

    const cards: Array<{ label: string; badge?: { text: string; tone: string }; body: string }> =
      [];

    const launchFinding = analysis.findings.find(
      (f): f is Extract<ForecastFinding, { kind: "launchWindow" }> => f.kind === "launchWindow",
    );
    if (launchFinding) {
      const tone = launchFinding.leeRotorFlag
        ? "alert"
        : launchFinding.hours.onLaunch > 0
          ? "good"
          : "warn";
      const badgeText = launchFinding.leeRotorFlag
        ? "Lee-rotor warning"
        : launchFinding.hours.onLaunch > 0
          ? `${launchFinding.hours.onLaunch} h on-launch`
          : "Crosswind / off-launch";
      const runs =
        launchFinding.onLaunchRuns.length > 0
          ? `On-launch runs: ${launchFinding.onLaunchRuns
              .map(
                (r) =>
                  `${clock(r.start.local)}–${clock(r.end.local)} (mean ${formatSpeed(r.meanSpeedMps, units.speed)})`,
              )
              .join(", ")}.`
          : "No hours aligned inside the launch arc.";
      const rotorNote =
        launchFinding.overTheBackRuns.length > 0
          ? ` Over-the-back flow ${launchFinding.overTheBackRuns
              .map(
                (r) =>
                  `${clock(r.start.local)}–${clock(r.end.local)} peaking ${formatSpeed(r.peakSpeedMps, units.speed)}`,
              )
              .join(", ")}.`
          : "";
      cards.push({
        label: "Launch alignment",
        badge: { text: badgeText, tone },
        body: `${launchFinding.hours.onLaunch} h on-launch, ${launchFinding.hours.crosswind} h crosswind, ${launchFinding.hours.overTheBack} h over-the-back, ${launchFinding.hours.calm} h calm. ${runs}${rotorNote}`,
      });
    } else if (activeProfile.run.members !== undefined) {
      cards.push({
        label: "Launch alignment",
        badge: { text: "Ensemble profile", tone: "accent" },
        body: "Launch-arc alignment is computed for deterministic profiles only; ensemble wind directions are not circular percentiles.",
      });
    }

    const ridgeFinding = analysis.findings.find(
      (f): f is Extract<ForecastFinding, { kind: "ridgeWindow" }> => f.kind === "ridgeWindow",
    );
    if (ridgeFinding) {
      cards.push({
        label: "Ridge soaring window",
        badge: { text: `${ridgeFinding.durationHours} h laminar`, tone: "good" },
        body: `${clock(ridgeFinding.start.local)}–${clock(ridgeFinding.end.local)}: mean ${formatSpeed(ridgeFinding.meanSpeedMps, units.speed)} from ${ridgeFinding.meanDirectionDeg}°, peaking ${formatSpeed(ridgeFinding.peakSpeedMps, units.speed)}.`,
      });
    }

    const thermalFinding = analysis.findings.find(
      (f): f is Extract<ForecastFinding, { kind: "thermalWindow" }> => f.kind === "thermalWindow",
    );
    if (thermalFinding) {
      const agl =
        thermalFinding.peakLiftTopAboveLaunchM !== null
          ? ` (${formatAltitude(thermalFinding.peakLiftTopAboveLaunchM, units.altitude)} above launch)`
          : "";
      cards.push({
        label: "Thermal window",
        badge: { text: `${thermalFinding.durationHours} h usable lift`, tone: "good" },
        body: `${clock(thermalFinding.start.local)}–${clock(thermalFinding.end.local)}, peak w* ${thermalFinding.peakThermalVelocityMps} m/s, top ${formatAltitude(thermalFinding.peakLiftTopM, units.altitude)}${agl}.`,
      });
    } else {
      const quiet = analysis.findings.find(
        (f): f is Extract<ForecastFinding, { kind: "quietDay" }> => f.kind === "quietDay",
      );
      if (quiet) {
        cards.push({
          label: "Thermal window",
          badge: { text: "Quiet day", tone: "warn" },
          body: `No qualifying thermal window above ${formatAltitude(launchElevationM, units.altitude)} launch elevation (${quiet.failed.join(", ")}).`,
        });
      }
    }

    const shearFinding = analysis.findings.find(
      (f): f is Extract<ForecastFinding, { kind: "bandShear" }> => f.kind === "bandShear",
    );
    if (shearFinding) {
      const max = shearFinding.maxShear;
      cards.push({
        label: "Climb-band shear",
        badge: {
          text: `${max.ratePerKm} m/s per km`,
          tone: max.ratePerKm >= 5 ? "warn" : "accent",
        },
        body: `Peak shear ${formatSpeed(max.shearMps, units.speed)} across ${formatAltitude(max.layer.fromM, units.altitude)}–${formatAltitude(max.layer.toM, units.altitude)} at ${clock(max.at.local)}.`,
      });
    }

    const smokeFinding = analysis.findings.find(
      (f): f is Extract<ForecastFinding, { kind: "smokeImpact" }> => f.kind === "smokeImpact",
    );
    if (smokeFinding) {
      cards.push({
        label: "Wildfire smoke",
        badge: { text: smokeFinding.semantics, tone: "warn" },
        body:
          smokeFinding.source === "profile"
            ? `Peak surface PM2.5 ${smokeFinding.peakSurfaceUgm3 ?? "—"} µg/m³, peak AOT ${smokeFinding.peakAot ?? "—"}.`
            : `Peak surface PM2.5 ${smokeFinding.peakSurfaceUgm3 ?? "—"} µg/m³.`,
      });
    }

    findingsList.replaceChildren(
      ...cards.map((card) => {
        const item = document.createElement("div");
        item.className = "pg-finding-item";
        const head = document.createElement("div");
        head.className = "pg-finding-head";
        const title = document.createElement("strong");
        title.textContent = card.label;
        head.appendChild(title);
        if (card.badge) {
          const badge = document.createElement("span");
          badge.className = "meteo-briefing-badge";
          badge.dataset.tone = card.badge.tone;
          badge.textContent = card.badge.text;
          head.appendChild(badge);
        }
        const desc = document.createElement("p");
        desc.textContent = card.body;
        item.append(head, desc);
        return item;
      }),
    );
  };

  const renderOverview = async () => {
    const { day, note, sites } = payload.siteOverview;
    if (overviewNote) overviewNote.textContent = note;
    await loadSampleProfiles();

    const inputs = sites.flatMap((site) => {
      const profile = profileCache.get(site.profileId);
      if (!profile) return [];
      const launch = { elevationM: site.launchElevationM };
      const siteContext = sampleSiteContext?.sites[site.siteId] ?? null;
      return [
        {
          siteName: site.siteName,
          profile,
          launchWindows: site.launchWindows,
          siteContext,
          analysis: analyzeForecast(profile, {
            timeZone: site.timeZone,
            launch,
            launchWindows: site.launchWindows,
            siteContext,
          }),
        },
      ];
    });
    if (inputs.length === 0) return;
    overviewEl.units = { ...units };
    overviewEl.overview = compareSites(inputs, day);
  };

  const publishStation = () => {
    const now = Date.now();
    stationFeedEl.setAttribute("unit", units.speed);
    if (activeStationPreset === "openwindmap" && liveOwmFeed) {
      stationFeedEl.feed = liveOwmFeed;
      stationFeedEl.receivedAtMs = now;
      const primaryId = liveOwmFeed.primaryStationId ?? liveOwmFeed.stations[0]?.id;
      if (primaryId) {
        stationCardEl.setAttribute("station-id", primaryId);
        stationRoseEl?.setAttribute("station-id", primaryId);
      }
      if (sampleStripWrap) sampleStripWrap.hidden = true;
      if (stationRoseWrap) stationRoseWrap.hidden = true;
      return;
    }

    const exhibitFeed = buildExhibitFeed(now);
    const selectedId = activeStationPreset === "openwindmap" ? "launch-ridge" : activeStationPreset;
    stationFeedEl.feed = { ...exhibitFeed, primaryStationId: selectedId };
    stationFeedEl.receivedAtMs = now;
    stationCardEl.setAttribute("station-id", selectedId);
    stationRoseEl?.setAttribute("station-id", selectedId);

    const activeStn = exhibitFeed.stations.find((s) => s.id === selectedId);
    if (sampleStripWrap) sampleStripWrap.hidden = false;
    if (stationRoseWrap) stationRoseWrap.hidden = false;
    const baseSpeed = activeStn?.status === "ok" ? activeStn.reading.windAvgMps : 5.2;
    const baseDir =
      activeStn?.status === "ok" && activeStn.reading.windDirectionDeg !== null
        ? activeStn.reading.windDirectionDeg
        : 310;
    sampleStripEl.setAttribute("station-name", activeStn?.name ?? "Launch Ridge");
    sampleStripEl.setAttribute("unit", units.speed);
    sampleStripEl.samples = buildSimulatedLiveSamples(now, baseSpeed, baseDir);
  };

  const verificationData = buildSyntheticVerificationData(
    getCachedProfile(payload.verification.baseProfileId),
  );
  const verificationResult = scoreForecastAgainstObservations(
    verificationData.forecasts,
    verificationData.observations,
  );

  const renderVerification = () => {
    if (!verifyTableBody || !verifyBucketsBody) return;
    const ranked = rankModelScorecards(verificationResult.scorecards, { metric: verifyMetric });
    const speedUnitLabel = units.speed === "kmh" ? "km/h" : units.speed;
    const speedFactor =
      units.speed === "kmh"
        ? 3.6
        : units.speed === "kt"
          ? 3600 / 1852
          : units.speed === "mph"
            ? 1 / 0.44704
            : 1;
    const tempFactor = units.temperature === "F" ? 9 / 5 : 1;
    const tempLabel = units.temperature === "F" ? "°F" : "°C";

    verifyTableBody.replaceChildren(
      ...ranked.map((entry) => {
        const tr = document.createElement("tr");
        const m = entry.scorecard.overall;
        const cells = [
          entry.rank !== null ? `#${entry.rank}` : "—",
          entry.model,
          String(entry.scorecard.pairedHours),
          formatSigned(
            m.windSpeed.bias !== null ? m.windSpeed.bias * speedFactor : null,
            speedUnitLabel,
          ),
          formatMetric(
            m.windSpeed.mae !== null ? m.windSpeed.mae * speedFactor : null,
            speedUnitLabel,
          ),
          formatMetric(
            m.windSpeed.rmse !== null ? m.windSpeed.rmse * speedFactor : null,
            speedUnitLabel,
          ),
          formatMetric(m.windDirection.maeDeg, "°", 0),
          formatSigned(
            m.temperature.bias !== null ? m.temperature.bias * tempFactor : null,
            tempLabel,
          ),
          formatMetric(
            m.temperature.mae !== null ? m.temperature.mae * tempFactor : null,
            tempLabel,
          ),
          entry.score !== null ? entry.score.toFixed(2) : "—",
        ];
        for (let i = 0; i < cells.length; i += 1) {
          const td = document.createElement("td");
          if (i !== 1) td.className = "pg-mono";
          if (i === 0 && entry.rank === 1) {
            const badge = document.createElement("span");
            badge.className = "meteo-briefing-badge";
            badge.dataset.tone = "good";
            badge.textContent = cells[i]!;
            td.appendChild(badge);
          } else {
            td.textContent = cells[i]!;
          }
          tr.appendChild(td);
        }
        return tr;
      }),
    );

    const best = ranked[0]?.scorecard;
    if (best) {
      verifyBucketsBody.replaceChildren(
        ...best.byLeadBucket
          .filter((b) => b.pairedHours > 0)
          .map((bucket) => {
            const tr = document.createElement("tr");
            const cols = [
              `${best.model} · ${bucket.label}`,
              String(bucket.pairedHours),
              formatMetric(
                bucket.windSpeed.rmse !== null ? bucket.windSpeed.rmse * speedFactor : null,
                speedUnitLabel,
              ),
              formatMetric(bucket.windDirection.maeDeg, "°", 0),
              formatMetric(
                bucket.temperature.mae !== null ? bucket.temperature.mae * tempFactor : null,
                tempLabel,
              ),
            ];
            for (let i = 0; i < cols.length; i += 1) {
              const td = document.createElement("td");
              if (i > 0) td.className = "pg-mono";
              td.textContent = cols[i]!;
              tr.appendChild(td);
            }
            return tr;
          }),
      );
    }
  };

  const applyDatasetSync = (dataset: PlaygroundDatasetEntry, profile: SiteForecast) => {
    activeDataset = dataset;
    activeProfile = profile;
    activeForecasts = dataset.forecastIds ? dataset.forecastIds.map(getCachedProfile) : null;
    activeTimeZone = dataset.timeZone;
    launchElevationM = dataset.launchElevationM;
    launchArc = { ...dataset.defaultArc };
    smokeAdjusted = false;

    if (scenarioSelect && scenarioSelect.value !== dataset.id) {
      scenarioSelect.value = dataset.id;
    }
    if (scenarioSummary) scenarioSummary.textContent = dataset.summary;
    if (elevInput) elevInput.value = String(launchElevationM);
    if (arcFromInput) arcFromInput.value = String(launchArc.fromDeg);
    if (arcToInput) arcToInput.value = String(launchArc.toDeg);
    if (smokeToggle) smokeToggle.checked = false;
    if (smokeControlWrap) smokeControlWrap.hidden = !dataset.hasPassiveSmoke;

    syncDeck();
    renderLaunchFindings();
  };

  const applyDataset = async (dataset: PlaygroundDatasetEntry) => {
    const profile = await ensureProfile(dataset.profileId, dataset.profileUrl);
    if (!profile) return;
    applyDatasetSync(dataset, profile);
  };

  // Tab switching with hash deep-links (#deck, #sites, #verification, #station)
  const activateTab = (
    tab: PlaygroundTab,
    options: { updateHash?: boolean; scrollToId?: string } = {},
  ) => {
    for (const btn of tabButtons) {
      const selected = btn.dataset.pgTab === tab;
      btn.setAttribute("aria-selected", String(selected));
      btn.tabIndex = selected ? 0 : -1;
    }
    for (const panel of tabPanels) {
      panel.hidden = panel.dataset.pgPanel !== tab;
    }
    if (tab === "sites") {
      void renderOverview();
    } else if (tab === "station") {
      publishStation();
    }
    if (options.updateHash && typeof history !== "undefined") {
      const nextHash = `#${options.scrollToId ?? tab}`;
      if (window.location.hash !== nextHash) {
        history.replaceState(null, "", nextHash);
      }
    }
    if (options.scrollToId) {
      const target = document.getElementById(options.scrollToId);
      target?.scrollIntoView({ behavior: "auto", block: "start" });
    }
  };

  const syncTabFromHash = () => {
    const hash = window.location.hash.replace(/^#/, "");
    if (hash === "sites") {
      activateTab("sites");
    } else if (hash === "verification") {
      activateTab("sites", { scrollToId: "verification" });
    } else if (hash === "station") {
      activateTab("station");
    } else {
      activateTab("deck");
    }
  };

  for (const btn of tabButtons) {
    btn.addEventListener("click", () => {
      const tab = btn.dataset.pgTab as PlaygroundTab | undefined;
      if (tab) activateTab(tab, { updateHash: true });
    });
    btn.addEventListener("keydown", (event) => {
      const idx = tabButtons.indexOf(btn);
      let next = -1;
      if (event.key === "ArrowRight") next = (idx + 1) % tabButtons.length;
      else if (event.key === "ArrowLeft") next = (idx - 1 + tabButtons.length) % tabButtons.length;
      else if (event.key === "Home") next = 0;
      else if (event.key === "End") next = tabButtons.length - 1;
      if (next >= 0) {
        event.preventDefault();
        const target = tabButtons[next]!;
        target.focus();
        const tab = target.dataset.pgTab as PlaygroundTab | undefined;
        if (tab) activateTab(tab, { updateHash: true });
      }
    });
  }
  window.addEventListener("hashchange", syncTabFromHash);

  // Collapsible Launch controls side-rail & Load JSON drawer
  launchToggleBtn?.addEventListener("click", () => {
    if (!launchRail) return;
    const nextOpen = launchRail.hidden;
    launchRail.hidden = !nextOpen;
    launchToggleBtn.setAttribute("aria-expanded", String(nextOpen));
    deckLayout?.classList.toggle("pg-deck-layout--no-rail", !nextOpen);
  });

  loaderToggleBtn?.addEventListener("click", () => {
    if (!loaderPanel) return;
    const nextOpen = loaderPanel.hidden;
    loaderPanel.hidden = !nextOpen;
    loaderToggleBtn.setAttribute("aria-expanded", String(nextOpen));
    if (nextOpen) customUrlInput?.focus();
  });

  // Seed initial element properties synchronously BEFORE defining custom elements
  applyDatasetSync(activeDataset, activeProfile);
  publishStation();
  renderVerification();
  syncTabFromHash();

  defineMeteoBriefingElements();
  defineMeteoElements();

  // Keep simulated station clock ticking cleanly
  setInterval(() => {
    if (activeStationPreset !== "openwindmap") publishStation();
  }, 5_000);

  // Sync active profile when user switches model tab or compare-board row inside the deck
  deck.addEventListener("meteo-model-select", (event) => {
    const detail = (event as CustomEvent<{ model?: string }>).detail;
    if (!detail?.model || !activeForecasts) return;
    const match = activeForecasts.find((doc) => doc.model === detail.model);
    if (match) {
      activeProfile = match;
      if (overlayStation) {
        deck.stationObservations = synthesizeStationOverlay(activeProfile, launchElevationM);
      }
      renderLaunchFindings();
    }
  });

  // Unified dataset / scenario picker
  scenarioSelect?.addEventListener("change", () => {
    const found = payload.datasets.find((d) => d.id === scenarioSelect.value);
    if (found) {
      if (customStatus) customStatus.textContent = "";
      void applyDataset(found);
    }
  });

  // Station overlay & smoke toggles
  overlayToggle?.addEventListener("change", () => {
    overlayStation = overlayToggle.checked;
    syncDeck();
  });

  smokeToggle?.addEventListener("change", () => {
    smokeAdjusted = smokeToggle.checked;
    syncDeck();
  });

  // Unit control helper
  const wireSegmented = (attr: string, onPick: (value: string) => void) => {
    const buttons = [...document.querySelectorAll<HTMLButtonElement>(`[data-${attr}]`)];
    for (const btn of buttons) {
      btn.addEventListener("click", () => {
        const value = btn.getAttribute(`data-${attr}`)!;
        for (const sibling of buttons) {
          sibling.setAttribute("aria-pressed", String(sibling === btn));
        }
        onPick(value);
      });
    }
  };

  wireSegmented("pg-speed", (val) => {
    units.speed = val as SpeedUnit;
    syncDeck();
    renderLaunchFindings();
    if (sampleLoadPromise) void renderOverview();
    publishStation();
    renderVerification();
  });
  wireSegmented("pg-altitude", (val) => {
    units.altitude = val as AltitudeUnit;
    syncDeck();
    renderLaunchFindings();
    if (sampleLoadPromise) void renderOverview();
  });
  wireSegmented("pg-temp", (val) => {
    units.temperature = val as TemperatureUnit;
    syncDeck();
    renderVerification();
  });
  wireSegmented("pg-pressure", (val) => {
    units.pressure = val as PressureUnit;
    syncDeck();
  });

  // Custom JSON or URL loader
  customForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!customStatus) return;
    const rawJson = customJsonInput?.value.trim() ?? "";
    const url = customUrlInput?.value.trim() ?? "";

    let text = rawJson;
    if (text === "" && url !== "") {
      customStatus.textContent = "Fetching forecast JSON…";
      try {
        const res = await fetch(url);
        if (!res.ok) {
          customStatus.textContent = `Request returned HTTP ${res.status}. Check the URL and CORS headers on the host.`;
          return;
        }
        text = await res.text();
      } catch {
        customStatus.textContent =
          "Could not fetch that URL from the browser (CORS or network error). Paste the JSON document below instead.";
        return;
      }
    }

    if (text === "") {
      customStatus.textContent =
        "Enter a published forecast URL or paste a SiteForecast JSON document.";
      return;
    }

    const parsed = safeParseSiteForecastJson(text);
    if (!parsed.ok) {
      const detail = parsed.issues
        .slice(0, 3)
        .map((issue) => `${issue.path.join(".") || "root"}: ${issue.message}`)
        .join("; ");
      customStatus.textContent = `Contract validation failed: ${detail}`;
      return;
    }

    const doc = parsed.value;
    activeProfile = doc;
    activeForecasts = null;
    activeTimeZone = doc.site.timeZone ?? "UTC";
    launchElevationM = Math.round(doc.site.modelElevationM);
    smokeAdjusted = false;
    if (elevInput) elevInput.value = String(launchElevationM);
    if (smokeControlWrap) smokeControlWrap.hidden = doc.semantics?.smoke !== "passive";
    if (scenarioSummary) {
      scenarioSummary.textContent = `Loaded custom ${doc.model} document for ${doc.site.name} (${doc.hours.length} hours).`;
    }
    customStatus.textContent = `Loaded ${doc.site.name} (${doc.model}, ${doc.hours.length} hours).`;
    syncDeck();
    renderLaunchFindings();
  });

  customResetBtn?.addEventListener("click", () => {
    if (customUrlInput) customUrlInput.value = "";
    if (customJsonInput) customJsonInput.value = "";
    if (customStatus) customStatus.textContent = "";
    void applyDataset(activeDataset);
  });

  // Launch elevation & arc inputs
  elevInput?.addEventListener("input", () => {
    const val = Number(elevInput.value);
    if (Number.isFinite(val)) {
      launchElevationM = val;
      syncDeck();
      renderLaunchFindings();
    }
  });

  const updateArcFromInputs = () => {
    const from = Number(arcFromInput?.value);
    const to = Number(arcToInput?.value);
    if (Number.isFinite(from) && Number.isFinite(to)) {
      launchArc = { fromDeg: normalizeDegrees(from), toDeg: normalizeDegrees(to) };
      syncDeck();
      renderLaunchFindings();
    }
  };
  arcFromInput?.addEventListener("input", updateArcFromInputs);
  arcToInput?.addEventListener("input", updateArcFromInputs);

  wireSegmented("pg-arc-preset", (val) => {
    const [fromStr, toStr] = val.split("-");
    const from = Number(fromStr);
    const to = Number(toStr);
    if (!Number.isFinite(from) || !Number.isFinite(to)) return;
    launchArc = { fromDeg: from, toDeg: to };
    if (arcFromInput) arcFromInput.value = String(from);
    if (arcToInput) arcToInput.value = String(to);
    syncDeck();
    renderLaunchFindings();
  });

  // Multi-site overview row click -> load that BC sample site into Tab 1 and sync picker
  overviewEl.addEventListener("meteo-site-select", (event) => {
    const detail = (event as CustomEvent<{ siteId?: string }>).detail;
    if (!detail?.siteId) return;
    const siteEntry = payload.siteOverview.sites.find((s) => s.siteId === detail.siteId);
    if (!siteEntry) return;
    const dataset = payload.datasets.find((d) => d.id === siteEntry.datasetId);
    if (!dataset) return;
    void applyDataset(dataset);
    activateTab("deck", { updateHash: true });
    window.scrollTo({ top: 0, behavior: "auto" });
  });

  // Station preset switcher
  wireSegmented("pg-station-preset", (val) => {
    activeStationPreset = val as typeof activeStationPreset;
    if (owmStatus) owmStatus.textContent = "";
    publishStation();
  });

  // Explicit OpenWindMap / Pioupiou lookup (never fetched automatically)
  owmForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!owmInput || !owmStatus) return;
    const id = Number.parseInt(owmInput.value.trim(), 10);
    if (!Number.isInteger(id) || id <= 0) {
      owmStatus.textContent = "Enter a positive numeric OpenWindMap / Pioupiou station ID.";
      return;
    }
    owmStatus.textContent = `Loading OpenWindMap station #${id}…`;
    try {
      const response = await fetch(`${OPENWINDMAP_LIVE_BASE}/${id}`);
      if (!response.ok) {
        owmStatus.textContent = `OpenWindMap returned HTTP ${response.status} for station #${id}. Keeping simulated station active.`;
        return;
      }
      const data: unknown = await response.json();
      const station = parseOpenWindMapBrowserResponse(id, data);
      if (!station) {
        owmStatus.textContent = `Station #${id} is offline or returned no measurements. Keeping simulated station active.`;
        return;
      }
      liveOwmFeed = {
        schemaVersion: STATION_SCHEMA_VERSION,
        servedAt: new Date().toISOString(),
        primaryStationId: station.id,
        stations: [station],
      };
      activeStationPreset = "openwindmap";
      for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-pg-station-preset]")) {
        btn.setAttribute("aria-pressed", "false");
      }
      owmStatus.textContent = `Showing live OpenWindMap reading for ${station.name}.`;
      publishStation();
    } catch {
      owmStatus.textContent =
        "Browser could not reach api.pioupiou.fr (offline or CORS blocked). Use createStationFeedHandler server-side for production feeds; simulated launch station remains active.";
    }
  });

  // Verification ranking metric switcher
  wireSegmented("pg-verify-metric", (val) => {
    verifyMetric = val as ScorecardRankingMetric;
    renderVerification();
  });
}
