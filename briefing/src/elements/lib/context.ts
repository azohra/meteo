import type {
  ModelCatalogue,
  ObservationDocument,
  SiteContext,
  SiteForecast,
  SitesCatalogue,
  SmokeDocument,
} from "../../contract.js";
import type { BriefingSnapshot, BriefingStoreError } from "../../client/store.js";
import type { ObservedStationSeries } from "../../observations.js";
import type { LaunchWindowArc } from "../../scene/types.js";
import type { DisplayUnits, ResolvedDisplayUnits } from "../../units.js";

export const BRIEFING_CONTEXT_EVENT = "meteo-briefing-context-request";
export const BRIEFING_CONTEXT_KEY = "meteo-briefing";

export interface AmbientBriefingContext {
  status: BriefingSnapshot["status"];
  refreshing: boolean;
  error: BriefingStoreError | null;
  forecasts: Readonly<Record<string, SiteForecast>>;
  forecastsByModel: Readonly<Record<string, SiteForecast>>;
  profile: SiteForecast | null;
  smoke: SmokeDocument | null;
  observations: ObservationDocument | null;
  aotObservations: ObservationDocument | null;
  stationObservations: ObservedStationSeries | null;
  siteContext: SiteContext | null;
  models: ModelCatalogue | null;
  sites: SitesCatalogue | null;
  launch: { name?: string; elevationM: number } | null;
  launchWindows: ReadonlyArray<LaunchWindowArc> | undefined;
  timeZone: string;
  selectedSite: string | null;
  selectedModel: string | null;
  selectedDay: string | null;
  availableDays: ReadonlyArray<string>;
  selectedValidAt: string | null;
  units: ResolvedDisplayUnits;
  selectSite(siteSlug: string): void;
  selectModel(modelSlug: string): void;
  selectDay(dateKey: string | null): void;
  selectValidAt(validAt: string | null): void;
  setUnits(next: DisplayUnits): void;
}

export interface ContextProvision<T> {
  getValue(): T;
  subscribe(listener: () => void): () => void;
}

interface ContextRequestDetail {
  key: string;
  callback: (provision: ContextProvision<unknown>) => void;
}

export function requestBriefingContext(
  from: Element,
): ContextProvision<AmbientBriefingContext> | null {
  let provision: ContextProvision<AmbientBriefingContext> | null = null;
  from.dispatchEvent(
    new CustomEvent<ContextRequestDetail>(BRIEFING_CONTEXT_EVENT, {
      bubbles: true,
      composed: false,
      detail: {
        key: BRIEFING_CONTEXT_KEY,
        callback: (answered) => {
          provision = answered as ContextProvision<AmbientBriefingContext>;
        },
      },
    }),
  );
  return provision;
}

export function provideBriefingContext(
  host: Element,
  provision: ContextProvision<AmbientBriefingContext>,
): () => void {
  const handler = (event: Event) => {
    const request = event as CustomEvent<ContextRequestDetail>;
    if (request.detail?.key !== BRIEFING_CONTEXT_KEY || event.target === host) return;
    event.stopPropagation();
    request.detail.callback(provision as ContextProvision<unknown>);
  };
  host.addEventListener(BRIEFING_CONTEXT_EVENT, handler);
  return () => host.removeEventListener(BRIEFING_CONTEXT_EVENT, handler);
}
