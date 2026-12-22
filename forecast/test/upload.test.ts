import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PublisherConfigurationError } from "../src/config.js";
import {
  openMonths,
  publishModel,
  publishModels,
  publishPlan,
  UPLOAD_CONCURRENCY,
} from "../src/upload.js";
import type { TransportFetch, TransportInit } from "../src/providers/transport.js";
import { noSleep, useCleanWireEnv } from "./helpers/wire.js";

useCleanWireEnv();

const ENDPOINT = "https://account.r2.cloudflarestorage.com";
const BUCKET = "meteo-data";
const NOW = () => new Date("2026-08-16T12:00:00Z");

function s3Env(): void {
  delete process.env["METEO_DATA_BASE"];
  process.env["R2_ENDPOINT"] = ENDPOINT;
  process.env["AWS_ACCESS_KEY_ID"] = "key";
  process.env["AWS_SECRET_ACCESS_KEY"] = "secret";
  process.env["METEO_R2_BUCKET"] = BUCKET;
}

function xmlError(code: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>scripted</Message></Error>`;
}

/* A scratch tree as one build leaves it: one closed month, one open month,
   a site document, and the manifest. */
function scratchTree(model: string): string {
  const root = mkdtempSync(join(tmpdir(), "meteo-upload-test-"));
  const history = join(root, model, "history", "dundee");
  mkdirSync(history, { recursive: true });
  for (const month of ["2026-06", "2026-08"]) {
    writeFileSync(join(history, `${month}.jsonl.gz`), `gz:${month}`);
    writeFileSync(join(history, `${month}.index.json`), `{"month":"${month}"}`);
  }
  const sites = join(root, model, "sites");
  mkdirSync(sites, { recursive: true });
  writeFileSync(join(sites, "dundee.json"), `{"site":"dundee"}`);
  // Wire-valid: the read-back canary parses the uploaded manifest with the
  // reader contract's guard, so the fixture must be a real manifest.
  writeFileSync(
    join(root, model, "manifest.json"),
    JSON.stringify({
      schemaVersion: 1,
      model,
      referenceTime: "2026-08-16T06:00:00Z",
      generatedAt: "2026-08-16T09:12:00Z",
      firstForecastHour: 0,
      lastForecastHour: 12,
      forecastHours: 13,
      sites: [{ name: "Dundee", slug: "dundee" }],
      stats: { downloads: 4, downloadBytes: 1024, retries: 0, durationMs: 900 },
    }),
  );
  return root;
}

interface SeenRequest {
  method: string;
  path: string;
  headers: Record<string, string>;
}

/* URL-aware, stateful wire: PUTs are stored by path; a later GET answers
   with the stored object (the bucket's read-after-write), so the read-back
   canary exercises the real round trip. GETs of never-PUT keys answer by
   script; readBack: "garbage" corrupts stored objects on read to prove the
   canary refuses. */
function s3Wire({
  manifestGet = { status: 404, body: xmlError("NoSuchKey") },
  initialObjects = {},
  putStatus = 200,
  putBody = "",
  readBack = "stored",
  onPut,
}: {
  manifestGet?: { status: number; body: string };
  initialObjects?: Record<string, { body: string; etag: string }>;
  putStatus?: number;
  putBody?: string;
  readBack?: "stored" | "garbage";
  onPut?: (
    path: string,
    headers: Record<string, string>,
    stored: Map<string, { bytes: Uint8Array; etag: string }>,
  ) => { status: number; body?: string } | void | Promise<{ status: number; body?: string } | void>;
} = {}): {
  fetch: TransportFetch;
  seen: SeenRequest[];
  stored: Map<string, { bytes: Uint8Array; etag: string }>;
} {
  const seen: SeenRequest[] = [];
  const stored = new Map<string, { bytes: Uint8Array; etag: string }>(
    Object.entries(initialObjects).map(([path, entry]) => [
      path,
      { bytes: new TextEncoder().encode(entry.body), etag: entry.etag },
    ]),
  );
  let version = 1;
  const fetch: TransportFetch = async (url: string, init?: TransportInit) => {
    const method = init?.method ?? "GET";
    const path = decodeURIComponent(new URL(url).pathname);
    const headers = init?.headers ?? {};
    seen.push({ method, path, headers });
    if (method === "PUT") {
      const override = await onPut?.(path, headers, stored);
      if (override !== undefined) {
        const bytes = new TextEncoder().encode(override.body ?? "");
        return {
          status: override.status,
          headers: new Headers(),
          arrayBuffer: async () => bytes.slice().buffer as ArrayBuffer,
        };
      }
      const existing = stored.get(path);
      const ifMatch = headers["if-match"];
      const ifNoneMatch = headers["if-none-match"];
      if (ifMatch !== undefined && existing?.etag !== ifMatch) {
        const bytes = new TextEncoder().encode(xmlError("PreconditionFailed"));
        return {
          status: 412,
          headers: new Headers(),
          arrayBuffer: async () => bytes.slice().buffer as ArrayBuffer,
        };
      }
      if (ifNoneMatch === "*" && existing !== undefined) {
        const bytes = new TextEncoder().encode(xmlError("PreconditionFailed"));
        return {
          status: 412,
          headers: new Headers(),
          arrayBuffer: async () => bytes.slice().buffer as ArrayBuffer,
        };
      }
      let nextEtag: string | null = null;
      if (putStatus === 200 && init?.body !== undefined && typeof init.body !== "string") {
        nextEtag = `"v${version++}"`;
        stored.set(path, { bytes: new Uint8Array(init.body), etag: nextEtag });
      }
      const bytes = new TextEncoder().encode(putBody);
      return {
        status: putStatus,
        headers: new Headers(nextEtag === null ? {} : { etag: nextEtag }),
        arrayBuffer: async () => bytes.slice().buffer as ArrayBuffer,
      };
    }
    const object = stored.get(path);
    if (object !== undefined) {
      const bytes = readBack === "stored" ? object.bytes : new TextEncoder().encode("{ corrupt");
      return {
        status: 200,
        headers: new Headers({ etag: object.etag }),
        arrayBuffer: async () => bytes.slice().buffer as ArrayBuffer,
      };
    }
    const bytes = new TextEncoder().encode(manifestGet.body);
    return {
      status: manifestGet.status,
      headers: new Headers(),
      arrayBuffer: async () => bytes.slice().buffer as ArrayBuffer,
    };
  };
  return { fetch, seen, stored };
}

describe("openMonths", () => {
  it("keeps the current and previous month open — a run straddling the boundary appends backwards", () => {
    expect(openMonths(new Date("2026-08-01T00:10:00Z"))).toEqual({
      current: "2026-08",
      previous: "2026-07",
    });
    expect(openMonths(new Date("2026-01-15T00:00:00Z"))).toEqual({
      current: "2026-01",
      previous: "2025-12",
    });
  });
});

describe("publishPlan", () => {
  it("orders open archives, open indexes, closed archives, closed indexes, sites, manifest last", () => {
    const root = scratchTree("gfs");
    const plan = publishPlan("gfs", root, NOW());
    expect(plan.map((upload) => upload.key)).toEqual([
      "gfs/history/dundee/2026-08.jsonl.gz",
      "gfs/history/dundee/2026-08.index.json",
      "gfs/history/dundee/2026-06.jsonl.gz",
      "gfs/history/dundee/2026-06.index.json",
      "gfs/sites/dundee.json",
      "gfs/manifest.json",
    ]);
    const byKey = new Map(plan.map((upload) => [upload.key, upload]));
    expect(byKey.get("gfs/history/dundee/2026-08.jsonl.gz")).toMatchObject({
      cacheControl: "public, max-age=300",
      contentType: "application/gzip",
    });
    expect(byKey.get("gfs/history/dundee/2026-06.jsonl.gz")).toMatchObject({
      cacheControl: "public, max-age=31536000, immutable",
    });
    // An open month's index must not carry the immutable TTL; it changes
    // on every append.
    expect(byKey.get("gfs/history/dundee/2026-08.index.json")).toMatchObject({
      cacheControl: "public, max-age=300",
      contentType: "application/json",
    });
    expect(byKey.get("gfs/history/dundee/2026-06.index.json")).toMatchObject({
      cacheControl: "public, max-age=31536000, immutable",
    });
    expect(byKey.get("gfs/manifest.json")).toMatchObject({
      cacheControl: "public, max-age=300",
      contentType: "application/json",
    });
  });

  it("cache lifetimes are the caller's — the TRIAL defaults move without touching the plan", () => {
    const root = scratchTree("gfs");
    const plan = publishPlan("gfs", root, NOW(), {
      live: "public, max-age=60",
      closedMonths: "public, max-age=604800",
    });
    const byKey = new Map(plan.map((upload) => [upload.key, upload]));
    expect(byKey.get("gfs/manifest.json")?.cacheControl).toBe("public, max-age=60");
    expect(byKey.get("gfs/history/dundee/2026-06.jsonl.gz")?.cacheControl).toBe(
      "public, max-age=604800",
    );
  });

  it("includes corridor-slab.json before manifest.json when present and omits it cleanly when absent", () => {
    const root = scratchTree("hrrr-conus");
    expect(
      publishPlan("hrrr-conus", root, NOW()).some((upload) =>
        upload.key.endsWith("/corridor-slab.json"),
      ),
    ).toBe(false);

    writeFileSync(join(root, "hrrr-conus", "corridor-slab.json"), '{"schemaVersion":1}');
    const plan = publishPlan("hrrr-conus", root, NOW());
    expect(plan.map((upload) => upload.key)).toEqual([
      "hrrr-conus/history/dundee/2026-08.jsonl.gz",
      "hrrr-conus/history/dundee/2026-08.index.json",
      "hrrr-conus/history/dundee/2026-06.jsonl.gz",
      "hrrr-conus/history/dundee/2026-06.index.json",
      "hrrr-conus/sites/dundee.json",
      "hrrr-conus/corridor-slab.json",
      "hrrr-conus/manifest.json",
    ]);
    const slabUpload = plan.find((upload) => upload.key === "hrrr-conus/corridor-slab.json");
    expect(slabUpload).toMatchObject({
      cacheControl: "public, max-age=300",
      contentType: "application/json",
    });

    const custom = publishPlan("hrrr-conus", root, NOW(), { live: "public, max-age=60" });
    expect(
      custom.find((upload) => upload.key === "hrrr-conus/corridor-slab.json")?.cacheControl,
    ).toBe("public, max-age=60");
  });

  it("tolerates a model without history (observation trees)", () => {
    const root = mkdtempSync(join(tmpdir(), "meteo-upload-test-"));
    mkdirSync(join(root, "goes18-dsr", "sites"), { recursive: true });
    writeFileSync(join(root, "goes18-dsr", "sites", "dundee.json"), "{}");
    writeFileSync(join(root, "goes18-dsr", "manifest.json"), "{}");
    expect(publishPlan("goes18-dsr", root, NOW()).map((upload) => upload.key)).toEqual([
      "goes18-dsr/sites/dundee.json",
      "goes18-dsr/manifest.json",
    ]);
  });
});

describe("publishModel", () => {
  it("uploads the plan in order and advances runs.json last", async () => {
    s3Env();
    const root = scratchTree("gfs");
    const wire = s3Wire();
    const result = await publishModel("gfs", {
      dataRoot: root,
      now: NOW,
      fetch: wire.fetch,
      sleep: noSleep,
    });
    expect(result).toEqual({ verdict: "published", objects: 7 });
    const puts = wire.seen.filter((request) => request.method === "PUT");
    expect(puts).toHaveLength(7);
    expect(
      puts
        .slice(0, 5)
        .map((request) => request.path)
        .sort(),
    ).toEqual(
      [
        `/${BUCKET}/gfs/history/dundee/2026-08.jsonl.gz`,
        `/${BUCKET}/gfs/history/dundee/2026-08.index.json`,
        `/${BUCKET}/gfs/history/dundee/2026-06.jsonl.gz`,
        `/${BUCKET}/gfs/history/dundee/2026-06.index.json`,
        `/${BUCKET}/gfs/sites/dundee.json`,
      ].sort(),
    );
    expect(puts[5].path).toBe(`/${BUCKET}/gfs/manifest.json`);
    expect(puts[6].path).toBe(`/${BUCKET}/runs.json`);
    const putByPath = new Map(puts.map((request) => [request.path, request]));
    expect(
      putByPath.get(`/${BUCKET}/gfs/history/dundee/2026-08.jsonl.gz`)?.headers["cache-control"],
    ).toBe("public, max-age=300");
    expect(
      putByPath.get(`/${BUCKET}/gfs/history/dundee/2026-06.jsonl.gz`)?.headers["cache-control"],
    ).toBe("public, max-age=31536000, immutable");
    expect(
      putByPath.get(`/${BUCKET}/gfs/history/dundee/2026-08.jsonl.gz`)?.headers["content-type"],
    ).toBe("application/gzip");
    expect(putByPath.get(`/${BUCKET}/runs.json`)?.headers["content-type"]).toBe("application/json");
    // The freshness read precedes the first PUT.
    expect(wire.seen[0]).toMatchObject({ method: "GET", path: `/${BUCKET}/gfs/manifest.json` });
    // Cold-start runs.json PUT guards creation with If-None-Match: *.
    expect(puts[6].headers["if-none-match"]).toBe("*");
    // The read-back canary re-fetches the manifest after its PUT: the
    // publication parsed with the reader's guard the moment it landed.
    const manifestPutAt = wire.seen.findIndex(
      (request) => request.method === "PUT" && request.path === `/${BUCKET}/gfs/manifest.json`,
    );
    const canaryAt = wire.seen.findIndex(
      (request, at) =>
        at > manifestPutAt &&
        request.method === "GET" &&
        request.path === `/${BUCKET}/gfs/manifest.json`,
    );
    expect(canaryAt).toBeGreaterThan(manifestPutAt);
  });

  it("uploads non-manifest objects concurrently (bounded) and strictly before manifest.json", async () => {
    s3Env();
    const root = scratchTree("gfs");
    // Add 10 more site files so data uploads exceed UPLOAD_CONCURRENCY.
    const sitesDir = join(root, "gfs", "sites");
    for (let index = 0; index < 10; index += 1) {
      writeFileSync(join(sitesDir, `site-${index}.json`), `{"site":"site-${index}"}`);
    }
    let inFlight = 0;
    let peakInFlight = 0;
    let dataCompletedBeforeManifest = 0;
    let dataCompleted = 0;
    const wire = s3Wire({
      onPut: async (path) => {
        if (path.endsWith("/manifest.json")) {
          expect(inFlight).toBe(0);
          dataCompletedBeforeManifest = dataCompleted;
          return;
        }
        if (path.endsWith("/runs.json")) return;
        inFlight += 1;
        peakInFlight = Math.max(peakInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 10));
        inFlight -= 1;
        dataCompleted += 1;
      },
    });

    const result = await publishModel("gfs", {
      dataRoot: root,
      now: NOW,
      fetch: wire.fetch,
      sleep: noSleep,
    });

    expect(result).toEqual({ verdict: "published", objects: 17 });
    expect(peakInFlight).toBeGreaterThan(1);
    expect(peakInFlight).toBeLessThanOrEqual(UPLOAD_CONCURRENCY);
    expect(dataCompletedBeforeManifest).toBe(15);
  });

  it("merges runs.json under ETag If-Match, retrying 412 conflicts without clobbering sibling models", async () => {
    s3Env();
    const root = scratchTree("gfs");
    let runsPutAttempts = 0;
    const wire = s3Wire({
      initialObjects: {
        [`/${BUCKET}/runs.json`]: {
          etag: '"etag-1"',
          body: JSON.stringify({
            schemaVersion: 1,
            runs: {
              "hrrr-conus": {
                referenceTime: "2026-08-16T05:00:00Z",
                generatedAt: "2026-08-16T06:00:00Z",
              },
            },
          }),
        },
      },
      onPut: (path, _headers, stored) => {
        if (path !== `/${BUCKET}/runs.json`) return;
        runsPutAttempts += 1;
        if (runsPutAttempts === 1) {
          // Simulate a concurrent provider lane landing rdps right before our first PUT.
          stored.set(path, {
            etag: '"etag-2"',
            bytes: new TextEncoder().encode(
              JSON.stringify({
                schemaVersion: 1,
                runs: {
                  "hrrr-conus": {
                    referenceTime: "2026-08-16T05:00:00Z",
                    generatedAt: "2026-08-16T06:00:00Z",
                  },
                  rdps: {
                    referenceTime: "2026-08-16T06:00:00Z",
                    generatedAt: "2026-08-16T08:30:00Z",
                  },
                },
              }),
            ),
          });
        }
      },
    });

    const result = await publishModel("gfs", {
      dataRoot: root,
      now: NOW,
      fetch: wire.fetch,
      sleep: noSleep,
    });
    expect(result).toEqual({ verdict: "published", objects: 7 });

    const runsPuts = wire.seen.filter(
      (request) => request.method === "PUT" && request.path === `/${BUCKET}/runs.json`,
    );
    expect(runsPuts).toHaveLength(2);
    expect(runsPuts[0].headers["if-match"]).toBe('"etag-1"');
    expect(runsPuts[1].headers["if-match"]).toBe('"etag-2"');

    const finalRuns = JSON.parse(
      new TextDecoder().decode(wire.stored.get(`/${BUCKET}/runs.json`)!.bytes),
    ) as { runs: Record<string, { referenceTime: string; generatedAt: string }> };
    expect(finalRuns.runs).toEqual({
      "hrrr-conus": {
        referenceTime: "2026-08-16T05:00:00Z",
        generatedAt: "2026-08-16T06:00:00Z",
      },
      rdps: {
        referenceTime: "2026-08-16T06:00:00Z",
        generatedAt: "2026-08-16T08:30:00Z",
      },
      gfs: {
        referenceTime: "2026-08-16T06:00:00Z",
        generatedAt: "2026-08-16T09:12:00Z",
      },
    });
  });

  it.each(["W/", "w/"])("uses a strong If-Match when runs.json GET returns %s", async (prefix) => {
    s3Env();
    const runsPath = `/${BUCKET}/runs.json`;
    const etag = '"etag-1"';
    const wire = s3Wire({
      initialObjects: {
        [runsPath]: { etag, body: JSON.stringify({ schemaVersion: 1, runs: {} }) },
      },
    });
    const fetch: TransportFetch = async (url, init) => {
      const response = await wire.fetch(url, init);
      if (init?.method === "GET" && new URL(url).pathname === runsPath) {
        return { ...response, headers: new Headers({ etag: prefix + etag }) };
      }
      return response;
    };

    const result = await publishModel("gfs", {
      dataRoot: scratchTree("gfs"),
      now: NOW,
      fetch,
      sleep: noSleep,
    });

    expect(result.verdict).toBe("published");
    const runsPut = wire.seen.find(
      (request) => request.method === "PUT" && request.path === runsPath,
    );
    expect(runsPut?.headers["if-match"]).toBe(etag);
  });

  it("fails loudly if runs.json exhausts 3 precondition retries", async () => {
    s3Env();
    const root = scratchTree("gfs");
    const wire = s3Wire({
      initialObjects: {
        [`/${BUCKET}/runs.json`]: {
          etag: '"etag-1"',
          body: JSON.stringify({ schemaVersion: 1, runs: {} }),
        },
      },
      onPut: (path) => {
        if (path === `/${BUCKET}/runs.json`) {
          return { status: 412, body: xmlError("PreconditionFailed") };
        }
      },
    });

    await expect(
      publishModel("gfs", { dataRoot: root, now: NOW, fetch: wire.fetch, sleep: noSleep }),
    ).rejects.toThrowError(/3 precondition retries/);
    const runsPuts = wire.seen.filter(
      (request) => request.method === "PUT" && request.path === `/${BUCKET}/runs.json`,
    );
    expect(runsPuts).toHaveLength(4);
  });

  it("retries HTTP 409 ConditionalRequestConflict on runs.json with jittered backoff", async () => {
    s3Env();
    const root = scratchTree("gfs");
    let runsPuts = 0;
    const sleeps: number[] = [];
    const wire = s3Wire({
      initialObjects: {
        [`/${BUCKET}/runs.json`]: {
          etag: '"etag-1"',
          body: JSON.stringify({ schemaVersion: 1, runs: {} }),
        },
      },
      onPut: (path) => {
        if (path !== `/${BUCKET}/runs.json`) return;
        runsPuts += 1;
        if (runsPuts === 1) {
          return { status: 409, body: xmlError("ConditionalRequestConflict") };
        }
      },
    });

    const result = await publishModel("gfs", {
      dataRoot: root,
      now: NOW,
      fetch: wire.fetch,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      random: () => 0.5,
    });
    expect(result.verdict).toBe("published");
    expect(runsPuts).toBe(2);
    expect(sleeps).toEqual([100]);
  });

  it("guards advanceRunsIndex against regressing a model backwards during concurrent overlap", async () => {
    s3Env();
    const root = scratchTree("gfs");
    const runsPath = `/${BUCKET}/runs.json`;
    const newerEntry = {
      referenceTime: "2026-08-16T12:00:00Z",
      generatedAt: "2026-08-16T15:00:00Z",
    };
    const wire = s3Wire({
      initialObjects: {
        [runsPath]: {
          etag: '"etag-newer"',
          body: JSON.stringify({
            schemaVersion: 1,
            runs: { gfs: newerEntry },
          }),
        },
      },
    });

    const result = await publishModel("gfs", {
      dataRoot: root,
      now: NOW,
      fetch: wire.fetch,
      sleep: noSleep,
    });
    expect(result.verdict).toBe("published");
    // runs.json must NOT have been overwritten with the older 06Z cycle.
    expect(wire.seen.some((request) => request.method === "PUT" && request.path === runsPath)).toBe(
      false,
    );
    const storedRuns = JSON.parse(new TextDecoder().decode(wire.stored.get(runsPath)!.bytes)) as {
      runs: Record<string, { referenceTime: string; generatedAt: string }>;
    };
    expect(storedRuns.runs["gfs"]).toEqual(newerEntry);
  });

  it("uploads corridor-slab.json to R2 before manifest.json with live cache headers and JSON content-type", async () => {
    s3Env();
    const root = scratchTree("hrrr-conus");
    writeFileSync(join(root, "hrrr-conus", "corridor-slab.json"), '{"schemaVersion":1}');
    const wire = s3Wire();
    const result = await publishModel("hrrr-conus", {
      dataRoot: root,
      now: NOW,
      fetch: wire.fetch,
      sleep: noSleep,
    });
    expect(result).toEqual({ verdict: "published", objects: 8 });
    const puts = wire.seen.filter((request) => request.method === "PUT");
    const slabPutAt = puts.findIndex(
      (request) => request.path === `/${BUCKET}/hrrr-conus/corridor-slab.json`,
    );
    const manifestPutAt = puts.findIndex(
      (request) => request.path === `/${BUCKET}/hrrr-conus/manifest.json`,
    );
    expect(slabPutAt).toBeGreaterThanOrEqual(0);
    expect(slabPutAt).toBeLessThan(manifestPutAt);
    expect(puts[slabPutAt]!.headers["cache-control"]).toBe("public, max-age=300");
    expect(puts[slabPutAt]!.headers["content-type"]).toBe("application/json");
  });

  it("a publication the reader's guard refuses fails read-back loudly", async () => {
    s3Env();
    const root = scratchTree("gfs");
    const wire = s3Wire({ readBack: "garbage" });
    await expect(
      publishModel("gfs", { dataRoot: root, now: NOW, fetch: wire.fetch, sleep: noSleep }),
    ).rejects.toThrowError(/read-back/);
    // Nothing advanced past the canary: runs.json was never written.
    expect(
      wire.seen.some((request) => request.method === "PUT" && request.path.endsWith("/runs.json")),
    ).toBe(false);
  });

  it("publishModels uploads the packaged catalogue to the dataset root", async () => {
    s3Env();
    const wire = s3Wire();
    await publishModels({ fetch: wire.fetch, sleep: noSleep });
    expect(wire.seen).toHaveLength(1);
    expect(wire.seen[0]).toMatchObject({ method: "PUT", path: `/${BUCKET}/models.json` });
    expect(wire.seen[0].headers["cache-control"]).toBe("public, max-age=300");
    expect(wire.seen[0].headers["content-type"]).toBe("application/json");
  });

  it("reports nothing to do when the builder wrote no manifest", async () => {
    s3Env();
    const root = mkdtempSync(join(tmpdir(), "meteo-upload-test-"));
    const wire = s3Wire();
    expect(await publishModel("gfs", { dataRoot: root, now: NOW, fetch: wire.fetch })).toEqual({
      verdict: "nothing",
    });
    expect(wire.seen).toHaveLength(0);
  });

  it("never publishes backwards: a published manifest at least as new skips the upload", async () => {
    s3Env();
    const root = scratchTree("gfs");
    const wire = s3Wire({
      manifestGet: {
        status: 200,
        body: JSON.stringify({
          model: "gfs",
          referenceTime: "2026-08-16T06:00:00Z",
          generatedAt: "2026-08-16T09:12:00Z",
        }),
      },
    });
    expect(
      await publishModel("gfs", { dataRoot: root, now: NOW, fetch: wire.fetch, sleep: noSleep }),
    ).toEqual({ verdict: "stale" });
    expect(wire.seen.filter((request) => request.method === "PUT")).toHaveLength(0);
  });

  it("an unreachable bucket throws — it must never read as a freshness verdict", async () => {
    s3Env();
    const root = scratchTree("gfs");
    const failing: TransportFetch = async () => {
      throw new Error("connect ECONNREFUSED");
    };
    await expect(
      publishModel("gfs", { dataRoot: root, now: NOW, fetch: failing, sleep: noSleep }),
    ).rejects.toThrowError(/ECONNREFUSED/);
  });

  it("a denied PUT throws with the S3 code instead of retrying forever", async () => {
    s3Env();
    const root = scratchTree("gfs");
    const wire = s3Wire({ putStatus: 403, putBody: xmlError("AccessDenied") });
    await expect(
      publishModel("gfs", { dataRoot: root, now: NOW, fetch: wire.fetch, sleep: noSleep }),
    ).rejects.toThrowError(/AccessDenied/);
  });

  it("refuses to publish without the authenticated endpoint", async () => {
    // useCleanWireEnv leaves METEO_DATA_BASE set: read-only configuration.
    await expect(publishModel("gfs", { now: NOW })).rejects.toThrowError(
      PublisherConfigurationError,
    );
  });
});
