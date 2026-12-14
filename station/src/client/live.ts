import {
  parseStationLiveFrameJson,
  STATION_SCHEMA_VERSION,
  type LiveSample,
  type Station,
  type StationCurrent,
  type StationLiveFrame,
} from "../contract.js";
import { liveEndpoint } from "../endpoints.js";
import { sseEvents } from "../sse.js";
import type { PollError } from "./poll.js";

export const LIVE_BACKOFF_MIN_MS = 1_000;
export const LIVE_BACKOFF_MAX_MS = 30_000;
/* No frame — not even a ping — for this long means the pipe is dead. */
export const LIVE_IDLE_RECONNECT_MS = 60_000;
const DEFAULT_WINDOW_SECONDS = 600;

export type LiveStatus = "connecting" | "open" | "backoff" | "stopped" | "unsupported";

export type StationLiveSnapshot = {
  status: LiveStatus;
  /* Seeded by the init frame, refreshed in place by reading frames. */
  station: Station | null;
  /* Rolling sample window, oldest first, deduplicated by observedAt. */
  samples: LiveSample[];
  /* Seconds between samples, from the last frame that carried a samples
   * block; null until one has — the wire owns the cadence, never a client
   * default. */
  sampleIntervalSeconds: number | null;
  /* The server clock of the last frame that carried one. */
  servedAt: string | null;
  receivedAtMs: number | null;
  error: PollError | null;
};

export type StationLiveStore = {
  getSnapshot(): StationLiveSnapshot;
  subscribe(listener: () => void): () => void;
  start(): void;
  stop(): void;
};

type FetchInitOption = RequestInit | (() => RequestInit | undefined);

type Session = {
  disposed: boolean;
  hiddenAbort: boolean;
  controller: AbortController | null;
  attempt: number;
  wake: (() => void) | null;
  timer: ReturnType<typeof setTimeout> | undefined;
  idleTimer: ReturnType<typeof setTimeout> | undefined;
  onVisibilityChange: () => void;
};

/**
 * Subscribes to the /live route and folds its frames into one snapshot. The
 * store owns the reconnect loop — exponential backoff from 1 s capped at
 * 30 s with full jitter, reset by a successful init frame — and an idle
 * watchdog that forces a reconnect on a silent pipe. Permanent 404 responses
 * transition cleanly to "unsupported" without retrying. Hidden documents
 * disconnect and reconnect on return; a reconnect's fresh init frame heals
 * any gap the ring can cover.
 */
export function createStationLiveStore(
  base: string,
  stationId: string,
  options: {
    fetchInit?: FetchInitOption;
    windowSeconds?: number;
    now?: () => number;
  } = {},
): StationLiveStore {
  const windowSeconds = options.windowSeconds ?? DEFAULT_WINDOW_SECONDS;
  const now = options.now ?? (() => Date.now());
  const fetchInitFor = (): RequestInit | undefined =>
    typeof options.fetchInit === "function" ? options.fetchInit() : options.fetchInit;

  let snapshot: StationLiveSnapshot = {
    status: "stopped",
    station: null,
    samples: [],
    sampleIntervalSeconds: null,
    servedAt: null,
    receivedAtMs: null,
    error: null,
  };
  /* Server-clock anchor so sample aging respects both server servedAt and
   * elapsed client time without letting clock skew wipe fresh samples. */
  let lastServerClock: { servedAtMs: number; receivedAtMs: number } | null = null;
  const listeners = new Set<() => void>();
  let session: Session | null = null;

  const setSnapshot = (next: StationLiveSnapshot) => {
    snapshot = next;
    for (const listener of [...listeners]) listener();
  };

  const hidden = () => typeof document !== "undefined" && document.hidden;

  const currentAnchorMs = (servedAtIso?: string): number => {
    const clientNowMs = now();
    if (servedAtIso != null) {
      const parsed = Date.parse(servedAtIso);
      if (Number.isFinite(parsed)) {
        lastServerClock = { servedAtMs: parsed, receivedAtMs: clientNowMs };
        return parsed;
      }
    }
    if (lastServerClock != null) {
      return lastServerClock.servedAtMs + Math.max(0, clientNowMs - lastServerClock.receivedAtMs);
    }
    return clientNowMs;
  };

  const applyFrame = (frame: StationLiveFrame, current: Session): void => {
    switch (frame.type) {
      case "init": {
        current.attempt = 0;
        const anchorMs = currentAnchorMs(frame.servedAt);
        const ring = frame.station.status === "ok" ? (frame.station.samples ?? null) : null;
        setSnapshot({
          status: "open",
          station: frame.station,
          samples: mergeSamples(snapshot.samples, ring?.points ?? [], windowSeconds, anchorMs),
          sampleIntervalSeconds: ring?.intervalSeconds ?? snapshot.sampleIntervalSeconds,
          servedAt: frame.servedAt,
          receivedAtMs: now(),
          error: null,
        });
        return;
      }
      case "samples": {
        const anchorMs = currentAnchorMs();
        setSnapshot({
          ...snapshot,
          status: "open",
          samples: mergeSamples(snapshot.samples, frame.samples.points, windowSeconds, anchorMs),
          sampleIntervalSeconds: frame.samples.intervalSeconds,
          receivedAtMs: now(),
          error: null,
        });
        return;
      }
      case "reading": {
        const anchorMs = currentAnchorMs(frame.servedAt);
        const station = snapshot.station;
        setSnapshot({
          ...snapshot,
          status: "open",
          station:
            station?.status === "ok"
              ? { ...station, reading: frame.reading, telemetry: frame.telemetry }
              : station,
          samples: pruneSamples(snapshot.samples, windowSeconds, anchorMs),
          servedAt: frame.servedAt,
          receivedAtMs: now(),
          error: null,
        });
        return;
      }
      case "summaries": {
        const anchorMs = currentAnchorMs(frame.servedAt);
        const station = snapshot.station;
        setSnapshot({
          ...snapshot,
          status: "open",
          station:
            station?.status === "ok" ? { ...station, recentSummaries: frame.summaries } : station,
          samples: pruneSamples(snapshot.samples, windowSeconds, anchorMs),
          servedAt: frame.servedAt,
          receivedAtMs: now(),
          error: null,
        });
        return;
      }
      case "ping": {
        /* Fed the idle watchdog by arriving; only update the snapshot if
         * stale pre-outage samples aged past the window. */
        const anchorMs = currentAnchorMs(frame.servedAt);
        const pruned = pruneSamples(snapshot.samples, windowSeconds, anchorMs);
        if (pruned.length !== snapshot.samples.length) {
          setSnapshot({ ...snapshot, samples: pruned });
        }
        return;
      }
      case "unavailable": {
        /* Terminal — the server closes after it; the loop reconnects. The
         * last station stays and ages visibly rather than vanishing, while
         * samples older than the rolling window age out. */
        const anchorMs = currentAnchorMs();
        setSnapshot({
          ...snapshot,
          samples: pruneSamples(snapshot.samples, windowSeconds, anchorMs),
          error: { kind: "network" },
        });
        return;
      }
    }
  };

  const connect = async (current: Session): Promise<"retry" | "permanent" | "hidden"> => {
    const controller = new AbortController();
    current.controller = controller;
    current.hiddenAbort = false;
    setSnapshot({ ...snapshot, status: "connecting" });
    const resetIdle = () => {
      if (current.idleTimer != null) clearTimeout(current.idleTimer);
      current.idleTimer = setTimeout(() => controller.abort(), LIVE_IDLE_RECONNECT_MS);
    };
    try {
      /* Armed before the request so a hung connect reconnects too. */
      resetIdle();
      const init = fetchInitFor();
      const signal = init?.signal
        ? AbortSignal.any([init.signal, controller.signal])
        : controller.signal;
      const response = await fetch(liveEndpoint(base, stationId), {
        ...init,
        signal,
      });
      if (!response.ok || response.body == null) {
        await response.body?.cancel();
        if (current.hiddenAbort) return "hidden";
        if (!current.disposed) {
          if (response.status === 404) {
            setSnapshot({
              ...snapshot,
              status: "unsupported",
              error: { kind: "network", status: 404 },
            });
            return "permanent";
          }
          setSnapshot({ ...snapshot, error: { kind: "network", status: response.status } });
        }
        return "retry";
      }
      resetIdle();
      for await (const event of sseEvents(response.body, { signal: controller.signal })) {
        if (current.disposed) return "retry";
        if (current.hiddenAbort) return "hidden";
        resetIdle();
        const frame = parseStationLiveFrameJson(event.data);
        if (frame == null) {
          setSnapshot({ ...snapshot, error: { kind: "contract" } });
          return "retry"; /* reconnect for a clean init */
        }
        applyFrame(frame, current);
      }
      if (current.hiddenAbort) return "hidden";
      /* Server closed the stream; the loop reconnects. */
      return "retry";
    } catch {
      if (current.hiddenAbort) return "hidden";
      if (!current.disposed) setSnapshot({ ...snapshot, error: { kind: "network" } });
      return "retry";
    } finally {
      if (current.idleTimer != null) clearTimeout(current.idleTimer);
      current.idleTimer = undefined;
      controller.abort();
      if (current.controller === controller) current.controller = null;
    }
  };

  const sleep = (current: Session, delayMs: number): Promise<void> =>
    new Promise((resolve) => {
      current.wake = () => {
        current.wake = null;
        if (current.timer != null) clearTimeout(current.timer);
        current.timer = undefined;
        resolve();
      };
      current.timer = setTimeout(() => current.wake?.(), delayMs);
    });

  const runLoop = async (current: Session): Promise<void> => {
    while (!current.disposed) {
      if (hidden()) {
        setSnapshot({ ...snapshot, status: "backoff" });
        await sleep(current, LIVE_BACKOFF_MAX_MS);
        continue;
      }
      const outcome = await connect(current);
      if (current.disposed) return;
      if (outcome === "hidden") continue;
      if (outcome === "permanent") {
        if (typeof document !== "undefined") {
          document.removeEventListener("visibilitychange", current.onVisibilityChange);
        }
        if (session === current) session = null;
        return;
      }
      setSnapshot({ ...snapshot, status: "backoff" });
      const delay = backoffDelayMs(current.attempt);
      current.attempt += 1;
      await sleep(current, delay);
    }
  };

  const start = () => {
    if (session != null) return;
    const current: Session = {
      disposed: false,
      hiddenAbort: false,
      controller: null,
      attempt: 0,
      wake: null,
      timer: undefined,
      idleTimer: undefined,
      onVisibilityChange: () => {
        if (hidden()) {
          current.hiddenAbort = true;
          current.controller?.abort();
        } else {
          current.hiddenAbort = false;
          if (current.timer != null) {
            clearTimeout(current.timer);
            current.timer = undefined;
          }
          current.wake?.();
        }
      },
    };
    session = current;
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", current.onVisibilityChange);
    }
    void runLoop(current);
  };

  const stop = () => {
    const current = session;
    if (current != null) {
      session = null;
      current.disposed = true;
      current.controller?.abort();
      current.wake?.();
      if (current.timer != null) clearTimeout(current.timer);
      if (current.idleTimer != null) clearTimeout(current.idleTimer);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", current.onVisibilityChange);
      }
    }
    if (snapshot.status !== "stopped") {
      setSnapshot({ ...snapshot, status: "stopped" });
    }
  };

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    start,
    stop,
  };
}

/* Shapes a live snapshot into the current document the fold understands,
 * with the rolling sample window standing in for the init frame's ring.
 * Without a wire-seen interval the station keeps its own samples block
 * as-is — the cadence is never invented client-side. */
export function liveSnapshotToCurrent(
  live: Pick<StationLiveSnapshot, "station" | "servedAt" | "samples" | "sampleIntervalSeconds">,
): StationCurrent | null {
  if (live.station == null || live.servedAt == null) return null;
  const station =
    live.station.status === "ok" && live.samples.length > 0 && live.sampleIntervalSeconds != null
      ? {
          ...live.station,
          samples: {
            intervalSeconds: live.sampleIntervalSeconds,
            points: live.samples,
          },
        }
      : live.station;
  return { schemaVersion: STATION_SCHEMA_VERSION, servedAt: live.servedAt, station };
}

function backoffDelayMs(attempt: number): number {
  const ceiling = Math.min(LIVE_BACKOFF_MAX_MS, LIVE_BACKOFF_MIN_MS * 2 ** attempt);
  return Math.random() * ceiling;
}

function pruneSamples(
  samples: readonly LiveSample[],
  windowSeconds: number,
  anchorMs: number,
): LiveSample[] {
  if (samples.length === 0) return [];
  const latest = samples[samples.length - 1] as LiveSample;
  const ceilingMs = Math.max(Date.parse(latest.observedAt), anchorMs);
  const cutoffMs = ceilingMs - windowSeconds * 1_000;
  return samples.filter((sample) => Date.parse(sample.observedAt) >= cutoffMs);
}

function mergeSamples(
  existing: readonly LiveSample[],
  incoming: readonly LiveSample[],
  windowSeconds: number,
  anchorMs: number,
): LiveSample[] {
  const byObservedAt = new Map<string, LiveSample>();
  for (const sample of existing) byObservedAt.set(sample.observedAt, sample);
  for (const sample of incoming) byObservedAt.set(sample.observedAt, sample);
  const merged = [...byObservedAt.values()].sort(
    (a, b) => Date.parse(a.observedAt) - Date.parse(b.observedAt),
  );
  return pruneSamples(merged, windowSeconds, anchorMs);
}
