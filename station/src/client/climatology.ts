import { parseStationClimatologyJson } from "../contract-climatology.js";
import type { StationClimatology } from "../contract-climatology.js";
import { REQUEST_TIMEOUT_MS } from "./poll.js";
import type { PollError } from "./poll.js";

export type StationClimatologySnapshot = {
  document: StationClimatology | null;
  receivedAtMs: number | null;
  loading: boolean;
  error: PollError | null;
};

export type StationClimatologyStore = {
  getSnapshot(): StationClimatologySnapshot;
  subscribe(listener: () => void): () => void;
  /** Fetches once; further calls while a document is held are no-ops. */
  load(): Promise<void>;
  /** Forces a refetch — e.g. after the served document's cache lifetime. */
  refresh(): Promise<void>;
  /** Aborts any in-flight request without recording a network error. */
  stop(): void;
};

type FetchInitOption = RequestInit | (() => RequestInit | undefined);

/**
 * Fetch-once store for the climatology document: slow-changing history
 * needs no poller. Every filter interaction re-aggregates the held cube
 * client-side; only load()/refresh() touch the network.
 */
export function createStationClimatologyStore(
  url: string,
  options: { fetchInit?: FetchInitOption } = {},
): StationClimatologyStore {
  let snapshot: StationClimatologySnapshot = {
    document: null,
    receivedAtMs: null,
    loading: false,
    error: null,
  };
  const listeners = new Set<() => void>();
  const setSnapshot = (next: StationClimatologySnapshot) => {
    snapshot = next;
    for (const listener of [...listeners]) listener();
  };

  let inFlight: Promise<void> | null = null;
  let controller: AbortController | null = null;

  const fetchDocument = (): Promise<void> => {
    const requestController = new AbortController();
    controller = requestController;
    setSnapshot({ ...snapshot, loading: true });
    let request: Promise<void> | null = null;
    request = (async () => {
      try {
        const init =
          typeof options.fetchInit === "function" ? options.fetchInit() : options.fetchInit;
        const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
        const signals = init?.signal
          ? [init.signal, timeout, requestController.signal]
          : [timeout, requestController.signal];
        const response = await fetch(url, {
          ...init,
          signal: AbortSignal.any(signals),
        });
        if (requestController.signal.aborted) return;
        if (!response.ok) {
          setSnapshot({
            ...snapshot,
            loading: false,
            error: { kind: "network", status: response.status },
          });
          return;
        }
        const document = parseStationClimatologyJson(await response.text());
        if (requestController.signal.aborted) return;
        if (document == null) {
          setSnapshot({ ...snapshot, loading: false, error: { kind: "contract" } });
          return;
        }
        setSnapshot({ document, receivedAtMs: Date.now(), loading: false, error: null });
      } catch {
        if (!requestController.signal.aborted) {
          setSnapshot({ ...snapshot, loading: false, error: { kind: "network" } });
        }
      } finally {
        if (controller === requestController) controller = null;
        if (inFlight === request) inFlight = null;
      }
    })();
    return request;
  };

  const refresh = (): Promise<void> => {
    inFlight ??= fetchDocument();
    return inFlight;
  };

  const stop = (): void => {
    const active = controller;
    if (active == null) return;
    controller = null;
    inFlight = null;
    active.abort();
    if (snapshot.loading) {
      setSnapshot({ ...snapshot, loading: false });
    }
  };

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    load: () => (snapshot.document != null ? Promise.resolve() : refresh()),
    refresh,
    stop,
  };
}
