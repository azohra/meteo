"use client";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createJsonPoller } from "../../client/index.js";
import type { ParseOutcome, PollError, PollSeed } from "../../client/index.js";

type PolledState<T> = {
  data: T | null;
  error: PollError | null;
  receivedAtMs: number | null;
};

export function usePoller<S>(
  poller: {
    getSnapshot(): S;
    subscribe(listener: () => void): () => void;
    start(): void;
    stop(): void;
    refresh(): void;
  },
  enabled: boolean,
): { snapshot: S; refresh: () => void } {
  const snapshot = useSyncExternalStore(poller.subscribe, poller.getSnapshot, poller.getSnapshot);
  useEffect(() => {
    if (!enabled) return;
    poller.start();
    return () => poller.stop();
  }, [poller, enabled]);
  const refresh = useCallback(() => poller.refresh(), [poller]);
  return { snapshot, refresh };
}

export function usePolledJson<T>(
  url: string,
  parse: (text: string) => ParseOutcome<T>,
  intervalMsFor: (last: T | null) => number,
  enabled: boolean,
  fetchInit?: RequestInit,
  initial?: PollSeed<T>,
): PolledState<T> & { refresh: () => void } {
  const parseRef = useRef(parse);
  const intervalRef = useRef(intervalMsFor);
  const fetchInitRef = useRef(fetchInit);
  const [mountSeed] = useState(() => ({ url, initial }));

  useEffect(() => {
    parseRef.current = parse;
    intervalRef.current = intervalMsFor;
    fetchInitRef.current = fetchInit;
  });

  const poller = useMemo(
    () =>
      createJsonPoller<T>(url, {
        parse: (text) => parseRef.current(text),
        intervalMsFor: (last) => intervalRef.current(last),
        fetchInit: () => fetchInitRef.current,
        ...(url === mountSeed.url && mountSeed.initial != null
          ? { initial: mountSeed.initial }
          : {}),
      }),
    [url, mountSeed],
  );

  const { snapshot, refresh } = usePoller(poller, enabled);
  return { ...snapshot, refresh };
}
