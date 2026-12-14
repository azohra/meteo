import type { FavorableDirection } from "../../instruments.js";
import type { SpeedThresholds, SpeedUnit } from "../../derive.js";
import type { StationFeed } from "../../contract.js";
import type { FormatTime, StationStringOverrides } from "../../strings.js";

export const STATION_FEED_CONTEXT_KEY = "station-feed";

export const ELEMENTS_AMBIENT_HINT = "render inside <meteo-station-feed> with a feed";

export type AmbientStationFeed = {
  feed: StationFeed | null;
  receivedAtMs: number | null;
  strings: StationStringOverrides | undefined;
  unit: SpeedUnit | undefined;
  formatTime: FormatTime | undefined;
  thresholds: SpeedThresholds | undefined;
  favorableDirections: FavorableDirection[] | undefined;
};
