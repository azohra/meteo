"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { createStationCurrentStore } from "../../client/index.js";
import type { PollError } from "../../client/index.js";
import type { Station, StationCurrent } from "../../contract.js";
import { usePoller } from "./usePolledJson.js";

export function useStationCurrent(
  url: string,
  stationId: string,
  options: {
    pollSeconds?: number;
    enabled?: boolean;
    fetchInit?: RequestInit;
    initialData?: { current: StationCurrent; receivedAtMs: number };
  } = {},
): {
  current: StationCurrent | null;
  station: Station | null;
  servedAt: string | null;
  error: PollError | null;
  receivedAtMs: number | null;
  refresh: () => void;
} {
  const { pollSeconds, enabled = true, fetchInit, initialData } = options;
  const fetchInitRef = useRef(fetchInit);
  const [mountSeed] = useState(() => ({ url, stationId, initialData }));

  useEffect(() => {
    fetchInitRef.current = fetchInit;
  });

  const store = useMemo(
    () =>
      createStationCurrentStore(url, stationId, {
        ...(pollSeconds != null ? { pollSeconds } : {}),
        fetchInit: () => fetchInitRef.current,
        ...(url === mountSeed.url &&
        stationId === mountSeed.stationId &&
        mountSeed.initialData != null
          ? { initial: mountSeed.initialData }
          : {}),
      }),
    [url, stationId, pollSeconds, mountSeed],
  );
  const { snapshot, refresh } = usePoller(store, enabled);
  return {
    current: snapshot.data,
    station: snapshot.data?.station ?? null,
    servedAt: snapshot.data?.servedAt ?? null,
    error: snapshot.error,
    receivedAtMs: snapshot.receivedAtMs,
    refresh,
  };
}
