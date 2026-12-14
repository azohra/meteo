"use client";
import { useEffect, useState } from "react";
import { subscribeTicker } from "../../client/ticker.js";
import { freshness } from "../../derive.js";
import type { FreshnessStatus, FreshnessThresholds } from "../../derive.js";

export function useFreshness(
  observedAt: string | null | undefined,
  servedAt: string | null | undefined,
  receivedAtMs: number | null | undefined,
  thresholds?: FreshnessThresholds,
): FreshnessStatus | null {
  const active = observedAt != null && servedAt != null && receivedAtMs != null;
  const [nowMs, setNowMs] = useState<number | null>(() => receivedAtMs ?? null);
  useEffect(() => {
    if (!active) return;
    setNowMs(Date.now());
    return subscribeTicker(() => setNowMs(Date.now()));
  }, [active]);
  if (!active) return null;
  return freshness(
    { observedAt, servedAt, receivedAtMs, nowMs: nowMs ?? receivedAtMs },
    thresholds,
  );
}
