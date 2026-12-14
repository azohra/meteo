"use client";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createStationStore } from "../../client/index.js";
import type { PollError } from "../../client/index.js";
import type { Station, StationFeed } from "../../contract.js";

export function useStation(
  url: string,
  stationId: string,
  options: {
    pollSeconds?: number;
    currentPollSeconds?: number;
    enabled?: boolean;
    fetchInit?: RequestInit;
    initialData?: { feed: StationFeed; receivedAtMs: number };
    /* Replace the current-poll leg with the /live stream; the feed poll and
     * the fold are unchanged. */
    live?: boolean;
  } = {},
): {
  feed: StationFeed | null;
  station: Station | null;
  receivedAtMs: number | null;
  error: PollError | null;
  refresh: () => void;
} {
  const { pollSeconds, currentPollSeconds, enabled = true, fetchInit, initialData } = options;
  const live = options.live === true;
  const fetchInitRef = useRef(fetchInit);
  const [mountSeed] = useState(() => ({ url, initialData }));

  useEffect(() => {
    fetchInitRef.current = fetchInit;
  });

  const store = useMemo(
    () =>
      createStationStore(url, stationId, {
        ...(pollSeconds != null ? { pollSeconds } : {}),
        ...(currentPollSeconds != null ? { currentPollSeconds } : {}),
        fetchInit: () => fetchInitRef.current,
        ...(url === mountSeed.url && mountSeed.initialData != null
          ? { initialData: mountSeed.initialData }
          : {}),
        live,
      }),
    [url, stationId, pollSeconds, currentPollSeconds, live, mountSeed],
  );
  useEffect(() => {
    if (!enabled) return;
    store.start();
    return () => store.stop();
  }, [store, enabled]);
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const refresh = useCallback(() => store.refresh(), [store]);
  return {
    feed: snapshot.feed,
    station: snapshot.station,
    receivedAtMs: snapshot.receivedAtMs,
    error: snapshot.error,
    refresh,
  };
}
