/**
 * Exact TypeScript types matching SkySight API v2 (OpenAPI 3.0.3, v2.0.0).
 *
 * All timestamps in the SkySight API are UTC.
 */

export type SkySightScope =
  | "forecast:tiles"
  | "forecast:point:read"
  | "forecast:route"
  | "account:status"
  | "account:units:read";

export type SkySightModelId =
  | "skysight"
  | "icon-ch1"
  | "arome"
  | "icon-d2"
  | "icon-eu"
  | "hrrr"
  | "hrrr-alaska"
  | "ecmwf"
  | "icon"
  | "gfs";

export type SkySightTileModelId = "global" | SkySightModelId;

export type SkySightWindVectorModelId =
  | "global"
  | "skysight"
  | "icon-ch1"
  | "arome"
  | "icon-d2"
  | "icon-eu"
  | "hrrr"
  | "hrrr-alaska";

export type SkySightDailyLayerId = "potential-flight-distance";

export type SkySightInstantRasterLayerId =
  | "thermal-height"
  | "ridge-lift"
  | "surface-wind"
  | "xc-speed"
  | "convergence"
  | "wave-1000m"
  | "wave-2000m"
  | "wave-3000m"
  | "wave-4000m"
  | "wave-5000m"
  | "wave-6000m"
  | "wave-7000m"
  | "wind-500m"
  | "wind-1000m"
  | "wind-2000m"
  | "wind-3000m"
  | "wind-4000m"
  | "wind-5000m"
  | "wind-6000m"
  | "wind-7000m";

export type SkySightRasterLayerId = SkySightInstantRasterLayerId | SkySightDailyLayerId;

export type SkySightWindVectorStyle =
  | "surface-wind"
  | "wind-500m"
  | "wind-1000m"
  | "wind-2000m"
  | "wind-3000m"
  | "wind-4000m"
  | "wind-5000m"
  | "wind-6000m"
  | "wind-7000m";

export type SkySightVectorLayerId = "pg-launches" | SkySightWindVectorStyle;

export type SkySightObservationProduct =
  | "satellite"
  | "radar"
  | "lightning"
  | "satelliteMotion"
  | "radarMotion";

/** Minimal structural subset of Web Storage (localStorage / sessionStorage). */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface OAuthTokenResponse {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  scope: string;
  refresh_token?: string;
}

export interface SkySightTokenSet {
  accessToken: string;
  tokenType: "Bearer";
  /** Unix epoch milliseconds when the access token expires. */
  expiresAtMs: number;
  /** Parsed granted scopes from the token response. */
  scopes: SkySightScope[];
  /** Raw space-separated scope string from the token response. */
  scope: string;
  /** Single-use refresh token, replaced on every refresh (90-day expiry). */
  refreshToken?: string;
  /** Unix epoch milliseconds when this token set was received. */
  obtainedAtMs: number;
}

export interface OAuthErrorResponse {
  error: string;
  error_description?: string;
}

export interface DeviceAuthorizationResponse {
  device_code: string;
  user_code: string;
  verification_uri: string;
  verification_uri_complete: string;
  expires_in: number;
  interval: number;
}

export interface SkySightProblemValidationError {
  field: string;
  message: string;
}

export interface SkySightProblem {
  type: string;
  title: string;
  status: number;
  code: string;
  detail: string;
  requestId?: string;
  errors?: SkySightProblemValidationError[];
}

export interface LayerColorStop {
  value: number;
  rgba: readonly [number, number, number, number];
}

export interface LayerLegend {
  mode: string;
  colorStops: LayerColorStop[];
}

export interface RasterLayerTiles {
  mediaType: "image/webp";
  crs: "EPSG:3857";
  scheme: "xyz";
  tileSize: 256;
  minZoom: number;
  maxZoom: number;
  templates: {
    global: string;
    model: string;
  };
}

export interface RasterLayer {
  id: SkySightRasterLayerId;
  name: string;
  units: string;
  revision: number;
  timeResolution: "instant" | "daily";
  legend: LayerLegend;
  tiles: RasterLayerTiles;
}

export interface VectorLayerTiles {
  encoding: "mlt";
  mediaType: "application/vnd.maplibre-tile";
  sourceLayer: string;
  crs: "EPSG:3857";
  scheme: "xyz";
  minZoom: number;
  maxZoom: number;
  template: string;
}

export interface VectorLayer {
  id: SkySightVectorLayerId;
  name: string;
  timeResolution: "instant";
  tiles: VectorLayerTiles;
}

export interface ForecastLocation {
  latitude: number;
  longitude: number;
}

export interface ForecastFrame {
  validTime: string;
  updatedAt: string;
  pgArea?: string;
}

export interface DailyForecast {
  layerId: SkySightDailyLayerId;
  date: string;
  updatedAt: string;
}

export interface ForecastModel {
  id: SkySightModelId;
  name: string;
  updatedAt: string;
  frames: ForecastFrame[];
  daily: DailyForecast[];
}

export interface ForecastAvailability {
  location: ForecastLocation;
  date: string;
  timeZone: "UTC";
  updatedAt: string | null;
  models: ForecastModel[];
  frames: ForecastFrame[];
  daily: DailyForecast[];
  links: {
    layers: string;
    tileSession: string;
  };
}

export interface PartnerTileTemplates {
  pgLaunches?: string;
  windVectors?: string;
  raster?: string;
  rasterModel?: string;
  rasterDaily?: string;
  rasterDailyModel?: string;
  satellite?: string;
  radar?: string;
  lightning?: string;
  satelliteMotion?: string;
  radarMotion?: string;
}

export interface PartnerTileSession {
  serverTime: number;
  expiresAt: number;
  refreshAfterSeconds: number;
  tileOrigin: string;
  satelliteStatusUrl?: string;
  authorizationQuery: string;
  tileTemplates: PartnerTileTemplates;
}

export interface PointWind {
  /** Wind speed in m/s. */
  speed: number;
  /** Direction the wind blows from, in degrees clockwise from true north (0-359). */
  direction: number;
}

export interface PointForecast {
  location: ForecastLocation;
  validTime: string;
  model: SkySightModelId;
  /** Soarable thermal top in metres above mean sea level. */
  thermalHeight: number;
  /** Thermal climb rate in m/s. */
  thermalStrength: number;
  /** Potential cumulus base in metres above mean sea level. */
  cloudBase: number;
  /** Mean cloud fraction from 4,000 m to 6,500 m MSL (0-1), or null when unavailable. */
  midCloudCover: number | null;
  /** Mean cloud fraction at and above 6,500 m MSL (0-1), or null when unavailable. */
  highCloudCover: number | null;
  /** Near-surface air temperature in degrees C. */
  temperature: number;
  surfaceWind: PointWind;
  /** Surface gust speed in m/s. */
  surfaceGust: number;
  thermalTopWind: PointWind;
  /** Mean sea level pressure in hPa. */
  pressure: number;
}

export interface AccountStatus {
  status: "active" | "trial" | "expired";
  hasAccess: boolean;
  expiresAt: string | null;
}

export interface AccountUnits {
  height: "m" | "ft" | null;
  distance: "km" | "mi" | "nm" | null;
  windSpeed: "kt" | "m/s" | "km/h" | "mph" | null;
  verticalSpeed: "kt" | "m/s" | null;
  temperature: "°C" | "°F" | null;
}

export interface ObservationBounds {
  lat_min: number;
  lat_max: number;
  lon_min: number;
  lon_max: number;
}

export interface ObservationProductStatus {
  available: boolean;
  bounds: ObservationBounds;
  forecast?: number[];
  interval?: number;
  iso_timestamp?: string;
  /** Latest frame Unix timestamp in seconds. */
  timestamp: number;
  type: string;
}

export type ObservationStatusMap = Record<string, ObservationProductStatus>;

export interface GeoJSONPoint {
  type: "Point";
  /** [longitude, latitude] in WGS 84 decimal degrees. */
  coordinates: [number, number];
}

export interface RouteLineString {
  type: "LineString";
  /** Ordered [longitude, latitude] coordinates in WGS 84 decimal degrees. */
  coordinates: Array<[number, number]>;
}

export type RouteAircraftType = "glider" | "paraglider" | "hangglider";

export type RouteFlightMode = "thermal" | "ridge" | "final";

export type RouteSettingSource = "request" | "profile" | "default";

export interface RouteSettings {
  airspace: boolean;
  performanceFactor: number;
  aircraftType: RouteAircraftType;
}

export interface RouteSettingSources {
  airspace: RouteSettingSource;
  performanceFactor: RouteSettingSource;
  aircraftType: RouteSettingSource;
}

export interface RouteOverviewWind {
  altitudeM?: number;
  speedMps?: number;
  /** Meteorological direction from which the wind blows, degrees true. */
  directionDegreesTrue?: number | null;
}

export interface RouteOverviewCumulus {
  expected: boolean;
  cloudbaseM: number;
  depthM: number;
  coverOktas: number;
}

export interface RouteOverviewThermal {
  heightM: number;
  topM: number;
  peakStrengthMps: number;
}

export interface RouteOverviewSample {
  time: string;
  position: GeoJSONPoint;
  plannedAltitudeM: number;
  flightMode: RouteFlightMode;
  wind: RouteOverviewWind | null;
  cumulus: RouteOverviewCumulus;
  thermal: RouteOverviewThermal;
}

export interface RouteOverview {
  available: boolean;
  samples: RouteOverviewSample[];
}

export interface RouteWarning {
  code?: string;
  detail?: string;
}

export interface RouteProperties {
  apiVersion: string;
  requestId: string;
  model: SkySightModelId | null;
  forecastStepMinutes: number;
  generatedAt: string;
  departureTime: string;
  arrivalTime: string;
  durationSeconds: number;
  distanceMeters: number;
  timestamps: string[];
  elapsedSeconds: number[];
  plannedAltitudesMeters: number[];
  flightModes: RouteFlightMode[];
  finalGlideStartIndex: number | null;
  settings: RouteSettings;
  settingSources: RouteSettingSources;
  overview?: RouteOverview;
  warnings?: RouteWarning[];
}

export interface RouteFeature {
  type: "Feature";
  geometry: RouteLineString;
  properties: RouteProperties;
}

export interface RouteFeatureCollection {
  type: "FeatureCollection";
  features: [RouteFeature];
}

export interface RouteRequest {
  /** Two to ten ordered GeoJSON points. */
  points: GeoJSONPoint[];
  /** UTC departure at whole-minute precision. Defaults to current UTC minute. */
  departureTime?: string;
  /** Latest acceptable arrival at whole-minute precision (<= 10 h after departure). */
  latestArrivalTime?: string;
  /** Use airspace-aware routing. Defaults to user's profile. */
  airspace?: boolean;
  /** Pilot performance percentage (integer 60-130). Defaults to user's profile. */
  performanceFactor?: number;
  /** Aircraft type. Defaults to user's profile, otherwise glider. */
  aircraftType?: RouteAircraftType;
  /** Include compact weather samples along the optimal route. */
  overview?: boolean;
}
