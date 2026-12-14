"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { createStationFeedStore } from "../../client/index.js";
import type { PollError } from "../../client/index.js";
import type { StationFeed } from "../../contract.js";
import { usePoller } from "./usePolledJson.js";

export function useStationFeed(
  url: string,
  options: {
    pollSeconds?: number;
    enabled?: boolean;
    fetchInit?: RequestInit;
    initialData?: { feed: StationFeed; receivedAtMs: number };
  } = {},
): {
  feed: StationFeed | null;
  error: PollError | null;
  receivedAtMs: number | null;
  refresh: () => void;
} {
  const { pollSeconds, enabled = true, fetchInit, initialData } = options;
  const fetchInitRef = useRef(fetchInit);
  const [mountSeed] = useState(() => ({ url, initialData }));

  useEffect(() => {
    fetchInitRef.current = fetchInit;
  });

  const store = useMemo(
    () =>
      createStationFeedStore(url, {
        ...(pollSeconds != null ? { pollSeconds } : {}),
        fetchInit: () => fetchInitRef.current,
        ...(url === mountSeed.url && mountSeed.initialData != null
          ? {
              initial: {
                feed: mountSeed.initialData.feed,
                receivedAtMs: mountSeed.initialData.receivedAtMs,
              },
            }
          : {}),
      }),
    [url, pollSeconds, mountSeed],
  );
  const { snapshot, refresh } = usePoller(store, enabled);
  return {
    feed: snapshot.data,
    error: snapshot.error,
    receivedAtMs: snapshot.receivedAtMs,
    refresh,
  };
}
