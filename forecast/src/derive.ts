import {
  deriveBoundaryLayerDepthM,
  deriveCloudBaseM,
  deriveThermalVelocityMps,
  normalizeDegrees,
  usableLiftTopM,
} from "@azohra/meteo.briefing/derive";
import {
  SITE_FORECAST_SCHEMA_VERSION,
  type ForecastHour,
  type ForecastLevel,
  type ForecastSemantics,
  type ForecastSite,
  type ForecastSmoke,
  type ForecastSurface,
  type SiteForecast,
} from "@azohra/meteo.briefing/contract";

export interface SourceLevel {
  pressureHpa: number;
  heightM: number;
  temperatureC: number;
  dewPointDepressionC: number;
  windSpeedMps: number;
  windDirectionDeg: number;
  verticalVelocityPaS?: number;
  cloudFractionPercent?: number;
}

export interface SourceHour {
  validAt: string;
  seaLevelPressureHpa: number;
  temperatureC: number;
  dewPointDepressionC: number;
  windSpeedMps: number;
  windDirectionDeg: number;
  cloudCoverPercent: number;
  precipitationMm: number;
  sensibleHeatFluxWm2: number;
  latentHeatFluxWm2: number;
  levels: SourceLevel[];
  windGustMps?: number;
  capeJkg?: number;
  cinJkg?: number;
  pblHeightM?: number;
  lowCloudPercent?: number;
  midCloudPercent?: number;
  highCloudPercent?: number;
  smoke?: Record<string, number>;
}

export interface SourceProfile {
  generatedAt: string;
  referenceTime: string;
  latitude: number;
  longitude: number;
  modelElevationM: number;
  siteId: string;
  siteName: string;
  siteTimeZone?: string | null;
  hours: SourceHour[];
}

export function deriveSiteForecast(
  source: SourceProfile,
  model: string,
  semantics: ForecastSemantics,
): SiteForecast {
  const site: ForecastSite = {
    id: source.siteId,
    name: source.siteName,
    latitude: source.latitude,
    longitude: source.longitude,
    modelElevationM: source.modelElevationM,
  };
  if (source.siteTimeZone) {
    site.timeZone = source.siteTimeZone;
  }
  return {
    schemaVersion: SITE_FORECAST_SCHEMA_VERSION,
    model,
    run: {
      referenceTime: source.referenceTime,
      generatedAt: source.generatedAt,
    },
    site,
    semantics,
    hours: source.hours.map((hour) => deriveHour(hour, source.modelElevationM)),
  };
}

function deriveHour(source: SourceHour, modelElevationM: number): ForecastHour {
  const levels = source.levels
    .filter((level) => Number.isFinite(level.heightM) && level.heightM > modelElevationM + 20)
    .sort((a, b) => a.heightM - b.heightM);

  const cloudBaseM = deriveCloudBaseM({
    surfaceTemperatureC: source.temperatureC,
    surfaceDewPointDepressionC: source.dewPointDepressionC,
    modelElevationM,
    levels,
  });
  const boundaryLayerDepthM = deriveBoundaryLayerDepthM({
    surfaceTemperatureC: source.temperatureC,
    modelElevationM,
    levels,
  });
  const firstLevel = levels.length > 0 ? levels[0] : null;
  const thermalVelocityMps = deriveThermalVelocityMps({
    surfaceTemperatureC: source.temperatureC,
    modelElevationM,
    firstLevel: firstLevel
      ? {
          pressureHpa: firstLevel.pressureHpa,
          heightM: firstLevel.heightM,
          temperatureC: firstLevel.temperatureC,
        }
      : null,
    seaLevelPressureHpa: source.seaLevelPressureHpa,
    sensibleHeatFluxWm2: source.sensibleHeatFluxWm2,
    latentHeatFluxWm2: source.latentHeatFluxWm2,
    boundaryLayerDepthM,
  });
  const boundaryLayerTopM = boundaryLayerDepthM > 0 ? modelElevationM + boundaryLayerDepthM : null;
  const usableLiftTopMValue = usableLiftTopM(
    {
      modelElevationM,
      boundaryLayerTopM,
      thermalVelocityMps,
      cloudBaseM,
      levels,
    },
    // usableLiftTopM's own published-contract default sink rate applies.
  );

  const surface: ForecastSurface = {
    seaLevelPressureHpa: source.seaLevelPressureHpa,
    temperatureC: source.temperatureC,
    dewPointC: source.temperatureC - source.dewPointDepressionC,
    windSpeedMps: Math.max(0.0, source.windSpeedMps),
    windDirectionDeg: normalizeDegrees(source.windDirectionDeg),
    cloudCoverPercent: clamp(source.cloudCoverPercent, 0.0, 100.0),
    precipitationMmHr: Math.max(0.0, source.precipitationMm),
    sensibleHeatFluxWm2: source.sensibleHeatFluxWm2,
    latentHeatFluxWm2: source.latentHeatFluxWm2,
  };
  for (const [fieldName, sanitize] of OPTIONAL_SURFACE_FIELDS_IN_CONTRACT_ORDER) {
    if (fieldName in source) {
      surface[fieldName] = sanitize(source[fieldName] as number);
    }
  }

  const hour: ForecastHour = {
    validAt: source.validAt,
    surface,
    levels: levels.map(deriveLevel),
    derived: {
      boundaryLayerTopM,
      thermalVelocityMps,
      cloudBaseM,
      usableLiftTopM: usableLiftTopMValue,
    },
  };
  if (source.smoke !== undefined) {
    hour.smoke = Object.fromEntries(
      Object.entries(source.smoke).map(([name, value]) => [name, Math.max(0.0, value)]),
    ) as unknown as ForecastSmoke;
  }
  return hour;
}

const OPTIONAL_SURFACE_FIELDS_IN_CONTRACT_ORDER = [
  ["windGustMps", (v: number) => Math.max(0.0, v)],
  ["capeJkg", (v: number) => Math.max(0.0, v)],
  ["cinJkg", (v: number) => Math.min(0.0, v)],
  ["pblHeightM", (v: number) => Math.max(0.0, v)],
  ["lowCloudPercent", (v: number) => clamp(v, 0.0, 100.0)],
  ["midCloudPercent", (v: number) => clamp(v, 0.0, 100.0)],
  ["highCloudPercent", (v: number) => clamp(v, 0.0, 100.0)],
] as const;

function deriveLevel(level: SourceLevel): ForecastLevel {
  const derived: ForecastLevel = {
    pressureHpa: level.pressureHpa,
    heightM: level.heightM,
    temperatureC: level.temperatureC,
    dewPointC: level.temperatureC - level.dewPointDepressionC,
    windSpeedMps: Math.max(0.0, level.windSpeedMps),
    windDirectionDeg: normalizeDegrees(level.windDirectionDeg),
  };
  if (level.verticalVelocityPaS !== undefined) {
    derived.verticalVelocityPaS = level.verticalVelocityPaS;
  }
  if (level.cloudFractionPercent !== undefined) {
    derived.cloudFractionPercent = clamp(level.cloudFractionPercent, 0.0, 100.0);
  }
  return derived;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}
