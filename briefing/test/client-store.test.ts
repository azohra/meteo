import { afterEach, describe, expect, it, vi } from "vitest";
import {
  activeHourIndex,
  activeSelection,
  activeValidAt,
  clearPin,
  createBriefingStore,
  createMeteogramSelectionState,
  pointerLeave,
  pointerMove,
  pointerPin,
  reconcileSelection,
  selectValidAt,
  stepHour,
  stepLevel,
} from "../src/client/index.js";
import { buildMeteogramScene, xForHour, yForAltitude } from "../src/scene/index.js";
import type { TransportFetch, TransportResponse } from "../src/transport.js";
import {
  catalogue,
  deterministicProfile,
  manifest,
  runsIndex,
  sitesCatalogue,
} from "./fixtures.js";
import { deterministicSceneProfile, SCENE_LAUNCH } from "./scene-fixtures.js";

const BASE = "https://briefing.test/data";

function ok(body: unknown): TransportResponse {
  return { ok: true, status: 200, text: async () => JSON.stringify(body) };
}

function notFound(): TransportResponse {
  return { ok: false, status: 404, text: async () => "" };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("createBriefingStore", () => {
  it("loads catalogues, runs, and coherent site forecasts, and dedupes unchanged polls", async () => {
    let runRef = "2026-08-09T12:00:00Z";
    const calls: string[] = [];

    const singleModelCatalogue = () => ({
      ...catalogue(),
      models: catalogue().models.filter((m) => m.slug === "hrdps-continental"),
      smokeModels: [],
      observationModels: [],
    });
    const makeRunIndex = () => ({
      ...runsIndex(),
      runs: {
        "hrdps-continental": {
          referenceTime: runRef,
          generatedAt: runRef,
        },
      },
    });
    const makeManifest = () => ({ ...manifest(), referenceTime: runRef, generatedAt: runRef });
    const makeProfile = (siteId: string) => {
      const base = deterministicProfile();
      return {
        ...base,
        site: { ...base.site, id: siteId, name: siteId === "dundee" ? "Dundee" : "Mount 7" },
        run: { ...base.run, referenceTime: runRef, generatedAt: runRef },
      };
    };

    const fetch: TransportFetch = async (url) => {
      calls.push(url);
      if (url === `${BASE}/models.json`) return ok(singleModelCatalogue());
      if (url === `${BASE}/sites.json`) return ok(sitesCatalogue());
      if (url === `${BASE}/site-context.json`) return notFound();
      if (url === `${BASE}/runs.json`) return ok(makeRunIndex());
      if (url === `${BASE}/hrdps-continental/manifest.json`) return ok(makeManifest());
      if (url === `${BASE}/hrdps-continental/sites/dundee.json`) return ok(makeProfile("dundee"));
      if (url === `${BASE}/hrdps-continental/sites/mount-7.json`) return ok(makeProfile("mount-7"));
      return notFound();
    };

    const store = createBriefingStore({
      baseUrl: BASE,
      fetch,
      pollIntervalMs: 0,
      retry: { delayMs: 0, sleep: async () => {} },
    });

    const snapshots: string[] = [];
    const unsub = store.subscribe(() => {
      snapshots.push(store.getSnapshot().status);
    });

    await store.refresh();

    const snap1 = store.getSnapshot();
    expect(snap1.status).toBe("ready");
    expect(snap1.selectedSite).toBe("dundee");
    expect(snap1.selectedModel).toBe("hrdps-continental");
    expect(snap1.activeForecast?.site.id).toBe("dundee");
    expect(snap1.activeForecast?.run.referenceTime).toBe("2026-08-09T12:00:00Z");
    expect(snapshots).toContain("ready");

    // Second refresh with same runs.json stamp does NOT re-fetch site documents.
    const countBefore = calls.filter((u) => u.endsWith("/dundee.json")).length;
    await store.refresh();
    const countAfter = calls.filter((u) => u.endsWith("/dundee.json")).length;
    expect(countAfter).toBe(countBefore);

    // Advance runs.json stamp -> store refetches coherently (stale-while-revalidate).
    runRef = "2026-08-09T18:00:00Z";
    await store.refresh();
    expect(store.getSnapshot().activeForecast?.run.referenceTime).toBe("2026-08-09T18:00:00Z");
    expect(calls.filter((u) => u.endsWith("/dundee.json")).length).toBeGreaterThan(countAfter);

    // selectSite loads the newly selected site cleanly.
    store.selectSite("mount-7");
    await store.refresh();
    expect(store.getSnapshot().selectedSite).toBe("mount-7");
    expect(store.getSnapshot().activeForecast?.site.id).toBe("mount-7");

    unsub();
    store.destroy();
  });

  it("polls on pollIntervalMs and aborts in-flight fetches on destroy()", async () => {
    vi.useFakeTimers();
    let abortedSignals = 0;
    let runsPolls = 0;

    const singleModelCatalogue = () => ({
      ...catalogue(),
      models: catalogue().models.filter((m) => m.slug === "hrdps-continental"),
      smokeModels: [],
      observationModels: [],
    });

    const fetch: TransportFetch = async (url, init) => {
      if (url === `${BASE}/runs.json`) {
        runsPolls += 1;
      }
      return new Promise<TransportResponse>((resolve, reject) => {
        const signal = init?.signal;
        if (signal?.aborted) {
          abortedSignals += 1;
          reject(new DOMException("Aborted", "AbortError"));
          return;
        }
        signal?.addEventListener(
          "abort",
          () => {
            abortedSignals += 1;
            reject(new DOMException("Aborted", "AbortError"));
          },
          { once: true },
        );
        if (url === `${BASE}/models.json`) resolve(ok(singleModelCatalogue()));
        else if (url === `${BASE}/sites.json`) resolve(ok(sitesCatalogue()));
        else if (url === `${BASE}/site-context.json`) resolve(notFound());
        else if (url === `${BASE}/runs.json` && runsPolls === 1) resolve(ok(runsIndex()));
        else if (url === `${BASE}/hrdps-continental/manifest.json`) resolve(ok(manifest()));
        else if (url === `${BASE}/hrdps-continental/sites/dundee.json`)
          resolve(ok(deterministicProfile()));
        else if (url !== `${BASE}/runs.json`) resolve(notFound());
        // Second runs.json poll stays pending until destroy() aborts it!
      });
    };

    const store = createBriefingStore({
      baseUrl: BASE,
      fetch,
      pollIntervalMs: 1000,
      retry: { delayMs: 0, sleep: async () => {} },
    });

    store.start();
    // Let the initial load settle.
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getSnapshot().status).toBe("ready");
    expect(runsPolls).toBe(1);

    // Advance timer to fire second poll (left pending).
    await vi.advanceTimersByTimeAsync(1000);
    expect(runsPolls).toBe(2);

    // Destroying aborts the pending poll and stops further timers.
    store.destroy();
    expect(abortedSignals).toBeGreaterThan(0);

    await vi.advanceTimersByTimeAsync(5000);
    expect(runsPolls).toBe(2);
  });
});

describe("pure Meteogram selection state reducer", () => {
  const profile = deterministicSceneProfile();
  const scene = buildMeteogramScene(profile, {
    timeZone: "America/Vancouver",
    launch: SCENE_LAUNCH,
  });

  it("handles hover precedence over pin, click pin/unpin toggle, and pointerLeave", () => {
    let state = createMeteogramSelectionState();
    expect(activeSelection(state)).toBeNull();

    // Hover hour 2
    const x2 = xForHour(scene, 2);
    const yMid = yForAltitude(scene, 2000);
    state = pointerMove(state, scene, x2, yMid);
    expect(activeHourIndex(state, scene)).toBe(2);
    expect(activeValidAt(state, scene)).toBe(scene.hourValidAts[2]);
    expect(state.pin).toBeNull();

    // Click pins hour 2
    state = pointerPin(state, scene, x2, yMid);
    expect(state.pin?.hourIndex).toBe(2);

    // Hovering hour 4 previews hour 4 while keeping pin at hour 2
    const x4 = xForHour(scene, 4);
    state = pointerMove(state, scene, x4, yMid);
    expect(activeHourIndex(state, scene)).toBe(4);
    expect(state.pin?.hourIndex).toBe(2);

    // Leaving pointer falls back to pinned hour 2
    state = pointerLeave(state);
    expect(activeHourIndex(state, scene)).toBe(2);

    // Clicking the same pinned hour/level unpins
    state = pointerPin(
      state,
      scene,
      x2,
      state.pin?.altitudeM !== null ? yForAltitude(scene, state.pin!.altitudeM!) : yMid,
    );
    expect(state.pin).toBeNull();
  });

  it("steps hours and barb levels cleanly with keyboard clamping and reconciles across scenes", () => {
    let state = createMeteogramSelectionState();
    state = stepHour(state, scene, 1);
    expect(activeHourIndex(state, scene)).toBe(
      Math.min(scene.hourValidAts.length - 1, scene.selectedHourIndex + 1),
    );

    // Step left repeatedly to 0 and clamp at 0
    for (let i = 0; i < scene.hourValidAts.length + 2; i += 1) state = stepHour(state, scene, -1);
    expect(activeHourIndex(state, scene)).toBe(0);

    // Step right repeatedly past end clamps to last hour
    for (let i = 0; i < scene.hourValidAts.length + 3; i += 1) state = stepHour(state, scene, 1);
    expect(activeHourIndex(state, scene)).toBe(scene.hourValidAts.length - 1);

    // Step up and down through wind barb levels
    state = stepLevel(state, scene, 1);
    const firstAlt = state.pin?.altitudeM ?? null;
    expect(firstAlt).not.toBeNull();
    state = stepLevel(state, scene, 1);
    expect(state.pin?.altitudeM).toBeGreaterThanOrEqual(firstAlt!);

    // Clear pin
    state = clearPin(state);
    expect(state.pin).toBeNull();

    // Select by validAt and reconcile onto a shorter slice
    const targetValidAt = scene.hourValidAts[3];
    state = selectValidAt(state, scene, targetValidAt);
    expect(activeHourIndex(state, scene)).toBe(3);

    const shorter = buildMeteogramScene(profile, {
      timeZone: "America/Vancouver",
      launch: SCENE_LAUNCH,
      hourIndices: [2, 3, 4],
    });
    const reconciled = reconcileSelection(state, shorter);
    expect(activeHourIndex(reconciled, shorter)).toBe(1);
    expect(activeValidAt(reconciled, shorter)).toBe(targetValidAt);
  });
});
