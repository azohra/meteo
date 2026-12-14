import {
  unavailableStation,
  type History,
  type LiveSamples,
  type Reading,
  type RecentSummary,
  type Station,
  type StationMeta,
  type StationTelemetry,
  type UnavailableReason,
} from "../contract.js";
import {
  logUpstreamFailure,
  resolveEnvironment,
  unavailableReasonForError,
  type ResolvedEnvironment,
  type ServerEnvironment,
} from "./environment.js";
import { DEFAULT_HISTORY_HOURS } from "./feed.js";

/** Raised when a history query asks for a sampling period the source cannot serve. */
export class InvalidHistoryPeriodError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidHistoryPeriodError";
  }
}

export type StationAdapterMode = "full" | "current";

export type StationAdapterOptions = {
  historyHours?: number;
  mode?: StationAdapterMode;
  environment?: ServerEnvironment;
};

export type StationAdapterContext<O extends StationAdapterOptions = StationAdapterOptions> = {
  readonly environment: ResolvedEnvironment;
  readonly historyHours: number;
  readonly mode: StationAdapterMode;
  readonly options: O;
};

export type StationAdapterResult = {
  readonly reading: Reading;
  readonly history: History | null;
  readonly telemetry?: StationTelemetry | null;
  readonly samples?: LiveSamples | null;
  readonly recentSummaries?: RecentSummary[] | null;
  readonly meta?: Partial<StationMeta>;
};

/** A verdict the source itself supports, as opposed to a load that failed. */
export type StationAdapterUnavailable = { readonly unavailable: UnavailableReason };

export type StationAdapterDefinition<C, O extends StationAdapterOptions = StationAdapterOptions> = {
  readonly meta: (config: C) => StationMeta;
  readonly load: (
    config: C,
    context: StationAdapterContext<O>,
  ) => Promise<StationAdapterResult | StationAdapterUnavailable>;
};

export type StationAdapter<C, O extends StationAdapterOptions = StationAdapterOptions> = (
  config: C,
  options?: O,
) => Promise<Station>;

export function defineStationAdapter<C, O extends StationAdapterOptions = StationAdapterOptions>(
  definition: StationAdapterDefinition<C, O>,
): StationAdapter<C, O> {
  return async (config, options) => {
    const resolved = options ?? ({} as O);
    const environment = resolveEnvironment(resolved.environment);
    const mode = resolved.mode ?? "full";
    const meta = definition.meta(config);
    try {
      const result = await definition.load(config, {
        environment,
        historyHours: resolved.historyHours ?? DEFAULT_HISTORY_HOURS,
        mode,
        options: resolved,
      });
      if ("unavailable" in result) return unavailableStation(meta, result.unavailable);
      return {
        ...meta,
        ...result.meta,
        status: "ok",
        reading: result.reading,
        history: mode === "current" ? null : result.history,
        telemetry: result.telemetry ?? null,
        samples: result.samples ?? null,
        recentSummaries: result.recentSummaries ?? null,
      };
    } catch (error) {
      logUpstreamFailure(environment, `${meta.name} live wind unavailable`, error, {
        station: meta.id,
      });
      return unavailableStation(meta, unavailableReasonForError(error));
    }
  };
}
