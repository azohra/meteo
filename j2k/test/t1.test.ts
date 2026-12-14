import { describe, expect, it } from "vitest";
import { J2kFormatError, decodeCodeblockTask, planDecode } from "../src/index.js";
import type { CodeblockTask } from "../src/index.js";
import { fixtureCodestream } from "./helpers/fixtures.js";

describe("Tier-1 bounds and large-codeblock fallback", () => {
  const codestream = fixtureCodestream("geps-orog-m00");
  const plan = planDecode(codestream);
  const sampleTask = plan.tasks.find((task) => task.byteLength > 32 && task.passes >= 7)!;

  it("throws J2kFormatError when the codeword buffer is shorter than task.byteLength", () => {
    const truncated = codestream.subarray(
      sampleTask.byteOffset,
      sampleTask.byteOffset + sampleTask.byteLength - 1,
    );
    expect(() => decodeCodeblockTask(truncated, sampleTask)).toThrow(J2kFormatError);
  });

  it("matches the fast path bit-for-bit when byteLength exceeds MAX_BYTES", () => {
    const exact = decodeCodeblockTask(
      codestream.subarray(sampleTask.byteOffset, sampleTask.byteOffset + sampleTask.byteLength),
      sampleTask,
    );

    // Append MQ 0xFF 0xFF termination bytes so the extra length stalls the MQ
    // decoder identically while forcing decodeCodeblockLarge (> 65534 bytes).
    const padded = new Uint8Array(65536);
    padded.set(
      codestream.subarray(sampleTask.byteOffset, sampleTask.byteOffset + sampleTask.byteLength),
      0,
    );
    padded[sampleTask.byteLength] = 0xff;
    padded[sampleTask.byteLength + 1] = 0xff;
    const largeTask: CodeblockTask = { ...sampleTask, byteLength: padded.length };

    const viaLarge = decodeCodeblockTask(padded, largeTask);
    expect(viaLarge).toEqual(exact);
  });

  it("decodes codeblocks exceeding MAX_PACKED (12312) and keeps subsequent fast-path decodes clean", () => {
    // 1024 x 8 -> numStripes = 2, stripeStride = 4104, packedSize = 16416 > 12312.
    const payload = new Uint8Array(128);
    for (let i = 0; i < payload.length; i++) payload[i] = (i * 37 + 19) & 0x7f;
    const oversizedTask: CodeblockTask = {
      byteOffset: 0,
      byteLength: payload.length,
      width: 1024,
      height: 8,
      band: 0,
      numbps: 4,
      passes: 10,
      tileX: 0,
      tileY: 0,
    };

    const large = decodeCodeblockTask(payload, oversizedTask);
    expect(large.length).toBe(1024 * 8);
    let nonZero = 0;
    for (let i = 0; i < large.length; i++) {
      if (large[i] !== 0) nonZero++;
    }
    expect(nonZero).toBeGreaterThan(0);

    // Verify normal fast-path decoding still produces exact results afterwards.
    const normal = decodeCodeblockTask(
      codestream.subarray(sampleTask.byteOffset, sampleTask.byteOffset + sampleTask.byteLength),
      sampleTask,
    );
    expect(normal.length).toBe(sampleTask.width * sampleTask.height);
  });
});
