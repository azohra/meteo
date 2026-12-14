import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  decodeFieldValues,
  decodeFieldValuesAsync,
  parseFields,
  sampleFieldValuesAsync,
  splitMessages,
} from "../src/index.js";
import { createJ2kPoolCore } from "../src/j2k-pool-core.js";
import type { PoolWorkerLike } from "../src/j2k-pool-core.js";
import { createNodeJ2kDecoder, createNodeJ2kDecoderPool } from "../src/j2k-node.js";
import type { J2kDecoderPool } from "../src/j2k-node.js";
import type { J2kWorkerRequest, J2kWorkerResponse } from "../src/j2k-worker.js";

interface ManifestEntry {
  name: string;
  dataRepresentationTemplateNumber: number;
}

const fixturesDir = fileURLToPath(new URL("./fixtures/", import.meta.url));
const manifestPath = join(fixturesDir, "manifest.json");
const manifest: { fixtures: ManifestEntry[] } = existsSync(manifestPath)
  ? (JSON.parse(readFileSync(manifestPath, "utf8")) as { fixtures: ManifestEntry[] })
  : { fixtures: [] };

const j2kEntries = manifest.fixtures.filter((f) => f.dataRepresentationTemplateNumber === 40);
if (j2kEntries.length === 0) {
  console.error("\n[j2k-pool] no JPEG 2000 fixtures found — the pool parity suite DID NOT RUN.\n");
}

function sha256OfFloat64Le(values: Float64Array): string {
  const bytes = new Uint8Array(values.length * 8);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < values.length; i++) view.setFloat64(i * 8, values[i]!, true);
  return createHash("sha256").update(bytes).digest("hex");
}

function firstField(name: string) {
  const bytes = new Uint8Array(readFileSync(join(fixturesDir, `${name}.grib2`)));
  const fields = parseFields(splitMessages(bytes)[0]!);
  return fields[0]!;
}

function expectedSha(name: string): string {
  const expectation = JSON.parse(
    readFileSync(join(fixturesDir, `${name}.expect.json`), "utf8"),
  ) as {
    multiField: boolean;
    values?: { sha256: string };
    fields?: Array<{ values: { sha256: string } }>;
  };
  return expectation.multiField
    ? expectation.fields![0]!.values.sha256
    : expectation.values!.sha256;
}

const describePool = j2kEntries.length > 0 ? describe : describe.skip;

describePool("J2K worker pool", () => {
  let pool: J2kDecoderPool;

  beforeAll(async () => {
    pool = await createNodeJ2kDecoderPool({ size: 4 });
  });
  afterAll(async () => {
    await pool.close();
  });

  it("decodes every JPEG 2000 golden fixture bit-for-bit, all in flight at once (more jobs than workers)", async () => {
    const decoded = await Promise.all(
      j2kEntries.map((entry) =>
        decodeFieldValuesAsync(firstField(entry.name), { decodeJ2k: pool.decode }),
      ),
    );
    decoded.forEach((result, index) => {
      const entry = j2kEntries[index]!;
      expect(sha256OfFloat64Le(result.values), `${entry.name} sha256`).toBe(
        expectedSha(entry.name),
      );
    });
  });

  it("matches the sync decoder exactly (raqdps 20-bit deep path included)", async () => {
    const decodeJ2k = await createNodeJ2kDecoder();
    for (const name of ["hrdps-west-tmp-2m", "raqdps-pm25-sfc"]) {
      const field = firstField(name);
      const sync = decodeFieldValues(field, { decodeJ2k });
      const pooled = await decodeFieldValuesAsync(field, { decodeJ2k: pool.decode });
      expect(pooled.values, `${name} pooled vs sync`).toEqual(sync.values);
      expect(pooled.missingCount).toBe(sync.missingCount);
    }
  });

  it("decodes non-JPEG-2000 templates without a decoder, same as sync", async () => {
    const complex = manifest.fixtures.find((f) => f.dataRepresentationTemplateNumber !== 40);
    expect(complex).toBeDefined();
    const field = firstField(complex!.name);
    const sync = decodeFieldValues(field);
    const viaAsync = await decodeFieldValuesAsync(field);
    expect(viaAsync.values).toEqual(sync.values);
  });

  it("leaves the caller's codestream view intact (transfer copies)", async () => {
    const field = firstField(j2kEntries[0]!.name);
    const codestream = field.section7.subarray(5);
    const head = Array.from(codestream.subarray(0, 8));
    await pool.decode(codestream);
    expect(codestream.byteLength).toBeGreaterThan(0);
    expect(Array.from(codestream.subarray(0, 8))).toEqual(head);
  });

  it("rejects a broken codestream loudly and keeps decoding afterwards", async () => {
    await expect(pool.decode(new Uint8Array([1, 2, 3, 4]))).rejects.toThrow(/SOC marker/);
    const entry = j2kEntries[0]!;
    const after = await decodeFieldValuesAsync(firstField(entry.name), {
      decodeJ2k: pool.decode,
    });
    expect(sha256OfFloat64Le(after.values)).toBe(expectedSha(entry.name));
  });

  it("refuses work after close, and close is idempotent", async () => {
    const small = await createNodeJ2kDecoderPool({ size: 1 });
    await small.close();
    await expect(small.decode(new Uint8Array([0xff, 0x4f]))).rejects.toThrow(/closed/);
    await small.close();
  });

  it("samples every JPEG 2000 fixture bit-for-bit via the worker fast path — no decodeJ2k is wired, so a fallback would throw", async () => {
    const decodeJ2k = await createNodeJ2kDecoder();
    for (const entry of j2kEntries) {
      const field = firstField(entry.name);
      const full = decodeFieldValues(field, { decodeJ2k });
      const count = full.values.length;
      const picks = new Set([0, 1, count >> 2, count >> 1, (3 * count) >> 2, count - 1]);
      for (let i = 0; i < count; i += Math.max(1, Math.floor(count / 97))) picks.add(i);
      const indices = Uint32Array.from(picks);
      const sampled = await sampleFieldValuesAsync(field, indices, {
        decodeJ2kSampled: pool.decodeSampled,
      });
      expect(sampled.missingMask, `${entry.name} mask`).toBeUndefined();
      for (let i = 0; i < indices.length; i++) {
        expect(sampled.values[i], `${entry.name}[${indices[i]}]`).toBe(full.values[indices[i]!]);
      }
    }
  });

  it("the full-decode fallback gathers identically (every fixture, bitmaps included)", async () => {
    const decodeJ2k = await createNodeJ2kDecoder();
    for (const entry of manifest.fixtures) {
      const field = firstField(entry.name);
      const full = decodeFieldValues(field, { decodeJ2k });
      const count = full.values.length;
      const indices: number[] = [];
      for (let i = 0; i < count; i += Math.max(1, Math.floor(count / 53))) indices.push(i);
      const sampled = await sampleFieldValuesAsync(field, indices, { decodeJ2k });
      for (let i = 0; i < indices.length; i++) {
        expect(sampled.values[i], `${entry.name}[${indices[i]}]`).toBe(full.values[indices[i]!]);
        const expectMasked = full.missingMask !== undefined && full.missingMask[indices[i]!] === 1;
        expect(sampled.missingMask?.[i] === 1, `${entry.name} mask[${indices[i]}]`).toBe(
          expectMasked,
        );
      }
    }
  });

  it("a bitmap-masked point surfaces through the sampled mask", async () => {
    const field = firstField("nam-nest-tmp-bitmap");
    const full = decodeFieldValues(field);
    expect(full.missingMask).toBeDefined();
    const maskedIndex = full.missingMask!.indexOf(1);
    const codedIndex = full.missingMask!.indexOf(0);
    expect(maskedIndex).toBeGreaterThanOrEqual(0);
    const sampled = await sampleFieldValuesAsync(field, [maskedIndex, codedIndex], {});
    expect(sampled.missingMask).toEqual(new Uint8Array([1, 0]));
    expect(sampled.values[0]).toBe(full.missingValue);
    expect(sampled.values[1]).toBe(full.values[codedIndex]);
  });

  it("rejects out-of-grid sample indexes loudly", async () => {
    const field = firstField(j2kEntries[0]!.name);
    await expect(
      sampleFieldValuesAsync(field, [4_000_000_000], { decodeJ2kSampled: pool.decodeSampled }),
    ).rejects.toThrow(/outside the .*-point grid/);
  });

  it("leaves the caller's codestream and index views intact (transfer copies)", async () => {
    const field = firstField(j2kEntries[0]!.name);
    const codestream = field.section7.subarray(5);
    const head = Array.from(codestream.subarray(0, 8));
    const indices = Uint32Array.from([0, 5, 9]);
    await sampleFieldValuesAsync(field, indices, { decodeJ2kSampled: pool.decodeSampled });
    expect(codestream.byteLength).toBeGreaterThan(0);
    expect(Array.from(codestream.subarray(0, 8))).toEqual(head);
    expect(Array.from(indices)).toEqual([0, 5, 9]);
  });

  it("supports opt-in zero-copy transfer on standalone buffers and safely copies subarrays", async () => {
    const entry = j2kEntries[0]!;
    const field = firstField(entry.name);
    const decodeJ2k = await createNodeJ2kDecoder();
    const expected = decodeFieldValues(field, { decodeJ2k });

    // Standalone buffer with transfer: true detaches the caller's ArrayBuffer.
    const standalone = new Uint8Array(field.section7.subarray(5));
    const decoded = await pool.decode(standalone, { transfer: true });
    expect(standalone.byteLength).toBe(0);
    expect(decoded.values.length).toBe(expected.values.length);

    // Same for decodeSampled with transfer: true on standalone buffer.
    const standalone2 = new Uint8Array(field.section7.subarray(5));
    const indices = Uint32Array.from([0, 5, 9]);
    const scaling = {
      referenceValue: 0,
      binaryScale: 1,
      decimalScale: 1,
      expectedCount: expected.values.length,
    };
    const sampled = await pool.decodeSampled(standalone2, scaling, indices, { transfer: true });
    expect(standalone2.byteLength).toBe(0);
    expect(indices.byteLength).toBe(12); // caller index view stays intact
    expect(sampled[0]).toBe(decoded.values[0]);
    expect(sampled[1]).toBe(decoded.values[5]);
    expect(sampled[2]).toBe(decoded.values[9]);

    // Subarray with transfer: true falls back to copying so parent buffer is never detached.
    const view = field.section7.subarray(5);
    await pool.decode(view, { transfer: true });
    expect(view.byteLength).toBeGreaterThan(0);
  });

  it("region-decodes bitmapped DRT 5.40 (rdps-cape-sfc-jasper) via pool.decodeSampled without decodeJ2k", async () => {
    const field = firstField("rdps-cape-sfc-jasper");
    const decodeJ2k = await createNodeJ2kDecoder();
    const full = decodeFieldValues(field, { decodeJ2k });
    const maskedIndex = full.missingMask!.indexOf(1);
    const presentIndex = full.missingMask!.indexOf(0);
    const picks = Uint32Array.from([maskedIndex, presentIndex, full.values.length - 1]);
    const sampled = await sampleFieldValuesAsync(field, picks, {
      decodeJ2kSampled: pool.decodeSampled,
    });
    for (let i = 0; i < picks.length; i++) {
      expect(sampled.values[i]).toBe(full.values[picks[i]!]);
      expect(sampled.missingMask?.[i] === 1).toBe(full.missingMask![picks[i]!] === 1);
    }
  });
});

class MockWorker implements PoolWorkerLike {
  private readonly messageListeners: Array<(res: J2kWorkerResponse) => void> = [];
  private readonly errorListeners: Array<(err: Error) => void> = [];
  private readonly exitListeners: Array<(code: number) => void> = [];
  readonly received: J2kWorkerRequest[] = [];
  terminated = false;
  throwOnPost: ((message: J2kWorkerRequest) => Error | undefined) | undefined;

  postMessage(message: J2kWorkerRequest): void {
    const err = this.throwOnPost?.(message);
    if (err !== undefined) throw err;
    this.received.push(message);
  }
  on(event: "message", listener: (response: J2kWorkerResponse) => void): this;
  on(event: "error", listener: (error: Error) => void): this;
  on(event: "exit", listener: (code: number) => void): this;
  on(
    event: "message" | "error" | "exit",
    listener:
      | ((response: J2kWorkerResponse) => void)
      | ((error: Error) => void)
      | ((code: number) => void),
  ): this {
    if (event === "message") {
      this.messageListeners.push(listener as (response: J2kWorkerResponse) => void);
    } else if (event === "error") {
      this.errorListeners.push(listener as (error: Error) => void);
    } else {
      this.exitListeners.push(listener as (code: number) => void);
    }
    return this;
  }
  emitMessage(response: J2kWorkerResponse): void {
    for (const listener of this.messageListeners) listener(response);
  }
  emitError(error: Error): void {
    for (const listener of this.errorListeners) listener(error);
  }
  emitExit(code: number): void {
    for (const listener of this.exitListeners) listener(code);
  }
  async terminate(): Promise<number> {
    this.terminated = true;
    return 0;
  }
}

describe("J2K pool core failure isolation and O(1) queue", () => {
  it("error followed by exit removes only the crashed worker and marks the pool dead once zero remain", async () => {
    const mocks: MockWorker[] = [];
    const poolPromise = createJ2kPoolCore(2, () => {
      const worker = new MockWorker();
      mocks.push(worker);
      queueMicrotask(() => worker.emitMessage({ type: "ready" }));
      return worker;
    });
    const core = await poolPromise;
    expect(core.liveWorkers()).toBe(2);

    // idle.pop() dispatches to mocks[1] first, then mocks[0].
    const jobA = core.runJob({ kind: "field", codestream: new ArrayBuffer(0) });
    const jobB = core.runJob({ kind: "field", codestream: new ArrayBuffer(0) });
    const crashing = mocks[1]!;
    const healthy = mocks[0]!;
    expect(crashing.received).toHaveLength(1);
    expect(healthy.received).toHaveLength(1);

    // Emit error THEN exit on the crashing worker — must NOT splice out `healthy`.
    crashing.emitError(new Error("worker boom"));
    crashing.emitExit(1);
    await expect(jobA).rejects.toThrow(/worker boom/);
    expect(core.liveWorkers()).toBe(1);
    expect(healthy.terminated).toBe(false);

    // Finish jobB on healthy worker, then run a fresh job on it.
    healthy.emitMessage({ type: "done", id: healthy.received[0]!.id });
    await expect(jobB).resolves.toEqual({ type: "done", id: healthy.received[0]!.id });

    const jobC = core.runJob({ kind: "field", codestream: new ArrayBuffer(0) });
    expect(healthy.received).toHaveLength(2);
    healthy.emitMessage({ type: "done", id: healthy.received[1]!.id });
    await expect(jobC).resolves.toEqual({ type: "done", id: healthy.received[1]!.id });

    // Now crash the last surviving worker with an in-flight job and a queued job.
    const jobD = core.runJob({ kind: "field", codestream: new ArrayBuffer(0) });
    const jobE = core.runJob({ kind: "field", codestream: new ArrayBuffer(0) });
    healthy.emitError(new Error("last worker died"));
    healthy.emitExit(1);
    await expect(jobD).rejects.toThrow(/last worker died/);
    await expect(jobE).rejects.toThrow(/last worker died/);
    expect(core.liveWorkers()).toBe(0);

    // Subsequent submissions reject immediately instead of hanging forever.
    await expect(core.runJob({ kind: "field", codestream: new ArrayBuffer(0) })).rejects.toThrow(
      /last worker died/,
    );
    await core.close();
  });

  it("drains a deep FIFO queue in order across compaction boundaries", async () => {
    let worker!: MockWorker;
    const core = await createJ2kPoolCore(1, () => {
      worker = new MockWorker();
      queueMicrotask(() => worker.emitMessage({ type: "ready" }));
      return worker;
    });

    const completed: number[] = [];
    const promises = Array.from({ length: 160 }, (_, idx) =>
      core.runJob({ kind: "field", codestream: new ArrayBuffer(0) }).then((res) => {
        if (res.type === "done") completed.push(idx);
      }),
    );

    for (let i = 0; i < 160; i++) {
      const req = worker.received[i]!;
      worker.emitMessage({ type: "done", id: req.id });
    }
    await Promise.all(promises);
    expect(completed).toEqual(Array.from({ length: 160 }, (_, idx) => idx));
    await core.close();
  });

  it("recovers cleanly when postMessage throws on direct dispatch or queue drain", async () => {
    let worker!: MockWorker;
    const core = await createJ2kPoolCore(1, () => {
      worker = new MockWorker();
      queueMicrotask(() => worker.emitMessage({ type: "ready" }));
      return worker;
    });

    // Direct dispatch throw: job rejects, worker returns to idle unwedged.
    worker.throwOnPost = () => new Error("detached buffer");
    await expect(core.runJob({ kind: "field", codestream: new ArrayBuffer(0) })).rejects.toThrow(
      /detached buffer/,
    );
    expect(core.liveWorkers()).toBe(1);

    // Queue drain inside on("message"): job1 runs, job2 throws on postMessage,
    // job3 must still be dispatched immediately without throwing inside on("message").
    worker.throwOnPost = (req) => (req.id === 3 ? new Error("bad transfer") : undefined);
    const job1 = core.runJob({ kind: "field", codestream: new ArrayBuffer(0) }); // id 2
    const job2 = core.runJob({ kind: "field", codestream: new ArrayBuffer(0) }); // id 3 (throws)
    const job3 = core.runJob({ kind: "field", codestream: new ArrayBuffer(0) }); // id 4

    expect(worker.received).toHaveLength(1);
    expect(() => worker.emitMessage({ type: "done", id: worker.received[0]!.id })).not.toThrow();
    await expect(job1).resolves.toEqual({ type: "done", id: 2 });
    await expect(job2).rejects.toThrow(/bad transfer/);

    expect(worker.received).toHaveLength(2);
    expect(worker.received[1]!.id).toBe(4);
    worker.emitMessage({ type: "done", id: 4 });
    await expect(job3).resolves.toEqual({ type: "done", id: 4 });
    await core.close();
  });

  it("rejects pool boot if a worker exits before sending ready", async () => {
    const mocks: MockWorker[] = [];
    const boot = createJ2kPoolCore(2, () => {
      const w = new MockWorker();
      mocks.push(w);
      if (mocks.length === 1) {
        queueMicrotask(() => w.emitMessage({ type: "ready" }));
      } else {
        queueMicrotask(() => w.emitExit(1));
      }
      return w;
    });

    await expect(boot).rejects.toThrow(/exited with code 1 before becoming ready/);
    expect(mocks[0]!.terminated).toBe(true);
  });
});

const packageRoot = fileURLToPath(new URL("..", import.meta.url));
const distEntry = join(packageRoot, "dist", "j2k-node.js");
const itWithDist = existsSync(distEntry) ? it : it.skip;

// Workers inherit the host's execArgv, and Node rejects --input-type for
// file-entry workers, so a host started via `node --input-type=module -e`
// (the doc-fence runner's shape) must still be able to spawn the pool.
itWithDist("boots from a host started via node --input-type=module -e", () => {
  const script = [
    'const { createNodeJ2kDecoderPool } = await import("./dist/j2k-node.js");',
    "const pool = await createNodeJ2kDecoderPool({ size: 1 });",
    "await pool.close();",
    'console.log("pool booted");',
  ].join("\n");
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    cwd: packageRoot,
    encoding: "utf-8",
    timeout: 60_000,
  });
  expect(child.stderr, "child stderr").not.toMatch(/ERR_INPUT_TYPE_NOT_ALLOWED/);
  expect(child.status, child.stderr).toBe(0);
  expect(child.stdout.trim()).toBe("pool booted");
});
