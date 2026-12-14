import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { BitReader, float32be, i8sm, i16sm, i32sm, u8, u16, u32, u64 } from "../src/bytes.js";
import {
  codesPower,
  createPureJ2kDecoder,
  createPureJ2kSampledDecoder,
  decodeFieldValues,
  decodeSampledRegion,
  parseFields,
  sampleFieldValues,
  sampleFieldValuesAsync,
  splitMessages,
} from "../src/index.js";
import type { GribField } from "../src/index.js";
import {
  BitWriter,
  message,
  section1,
  section3LatLon,
  section4,
  section5Complex,
  section5Simple,
  section6,
  section7,
} from "./helpers/synthetic.js";

const GRID = {
  ni: 4,
  nj: 3,
  la1: 49,
  lo1: 242,
  la2: 49.2,
  lo2: 242.3,
  di: 0.1,
  dj: 0.1,
  scanningMode: 0x40,
};

function oneField(...sections: number[][]): GribField {
  return parseFields(
    message(
      0,
      section1(),
      section3LatLon(GRID),
      section4({ parameterCategory: 0, parameterNumber: 0 }),
      ...sections,
    ),
  )[0]!;
}

describe("codesPower", () => {
  it("is the iterated multiply/divide whose ulp-level drift from Math.pow the golden hashes embed", () => {
    expect(codesPower(-2, 10)).toBe(1.0 / 10 / 10);
    expect(codesPower(-12, 10)).not.toBe(Math.pow(10, -12));
    expect(codesPower(3, 10)).toBe(1000);
    expect(codesPower(0, 10)).toBe(1);
    expect(codesPower(-4, 2)).toBe(0.0625);
  });
});

describe("DRT 5.0 simple packing", () => {
  it("decodes a 4x3 grid of known values exactly", () => {
    const writer = new BitWriter();
    for (let x = 0; x < 12; x++) writer.write(x, 4);
    const field = oneField(
      section5Simple({
        numberOfValues: 12,
        referenceValue: 0,
        binaryScaleFactor: 0,
        decimalScaleFactor: 0,
        bitsPerValue: 4,
      }),
      section6(),
      section7(writer.bytes()),
    );
    const decoded = decodeFieldValues(field);
    expect([...decoded.values]).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(decoded.missingCount).toBe(0);
    expect(decoded.missingMask).toBeUndefined();
  });

  it("refuses coded values that cover fewer points than the grid without a bitmap", () => {
    const writer = new BitWriter();
    for (const x of [0, 5, 15]) writer.write(x, 4);
    const field = oneField(
      section5Simple({
        numberOfValues: 3,
        referenceValue: 1.5,
        binaryScaleFactor: 1,
        decimalScaleFactor: 1,
        bitsPerValue: 4,
      }),
      section6(),
      section7(writer.bytes()),
    );
    expect(() => decodeFieldValues(field)).toThrow(/codes 3 of 12/);
  });

  it("scales against the reference value exactly", () => {
    const writer = new BitWriter();
    for (const x of [0, 5, 15, 1, 2, 3, 4, 6, 7, 8, 9, 10]) writer.write(x, 4);
    const field = oneField(
      section5Simple({
        numberOfValues: 12,
        referenceValue: 1.5,
        binaryScaleFactor: 1,
        decimalScaleFactor: 1,
        bitsPerValue: 4,
      }),
      section6(),
      section7(writer.bytes()),
    );
    const decimalS = codesPower(-1, 10);
    const decoded = decodeFieldValues(field);
    // eslint-disable-next-line oxc/erasing-op
    expect(decoded.values[0]).toBe((0 * 2 + 1.5) * decimalS);
    expect(decoded.values[1]).toBe((5 * 2 + 1.5) * decimalS);
    expect(decoded.values[2]).toBe((15 * 2 + 1.5) * decimalS);
  });

  it("decodes a constant field (bits=0) to the bare reference value, as ecCodes does", () => {
    const field = oneField(
      section5Simple({
        numberOfValues: 12,
        referenceValue: 288.15,
        binaryScaleFactor: 2,
        decimalScaleFactor: 1,
        bitsPerValue: 0,
      }),
      section6(),
      section7([]),
    );
    const decoded = decodeFieldValues(field);
    expect([...decoded.values]).toEqual(Array(12).fill(Float32Array.of(288.15)[0]!));
  });
});

describe("section 6 bitmap expansion", () => {
  it("expands to the full grid with the missing value substituted", () => {
    const bitmap: Array<0 | 1> = [1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0];
    const writer = new BitWriter();
    for (const x of [1, 2, 3, 4, 5, 6]) writer.write(x, 8);
    const field = oneField(
      section5Simple({
        numberOfValues: 6,
        referenceValue: 0,
        binaryScaleFactor: 0,
        decimalScaleFactor: 0,
        bitsPerValue: 8,
      }),
      section6(bitmap),
      section7(writer.bytes()),
    );
    const decoded = decodeFieldValues(field);
    expect([...decoded.values]).toEqual([1, 9999, 2, 9999, 3, 9999, 4, 9999, 5, 9999, 6, 9999]);
    expect(decoded.missingCount).toBe(6);
    expect([...decoded.missingMask!]).toEqual([0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1]);
  });

  it("honours a caller-chosen missing value", () => {
    const field = oneField(
      section5Simple({
        numberOfValues: 6,
        referenceValue: 0,
        binaryScaleFactor: 0,
        decimalScaleFactor: 0,
        bitsPerValue: 8,
      }),
      section6([1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0]),
      section7(
        new BitWriter()
          .write(1, 8)
          .write(2, 8)
          .write(3, 8)
          .write(4, 8)
          .write(5, 8)
          .write(6, 8)
          .bytes(),
      ),
    );
    const decoded = decodeFieldValues(field, { missingValue: Number.NaN });
    expect(Number.isNaN(decoded.values[1]!)).toBe(true);
    expect(decoded.values[0]).toBe(1);
  });
});

describe("DRT 5.2 complex packing", () => {
  it("decodes two groups with references and widths", () => {
    // Values [5,6,7,8,  20,20,22,21,  9,9,9,9]: groups (len 4, ref 5, w 2),
    // (len 4, ref 20, w 2), (len 4, ref 9, w 0).
    const payload = new BitWriter();
    payload.write(5, 6).write(20, 6).write(9, 6).align(); // group references, 6 bits each
    payload.write(2, 3).write(2, 3).write(0, 3).align(); // group widths
    payload.write(0, 4).write(0, 4).write(0, 4).align(); // scaled lengths (ref 4, inc 1); last overridden
    payload.write(0, 2).write(1, 2).write(2, 2).write(3, 2); // group 1 deltas
    payload.write(0, 2).write(0, 2).write(2, 2).write(1, 2); // group 2 deltas
    const field = oneField(
      section5Complex({
        numberOfValues: 12,
        referenceValue: 0,
        binaryScaleFactor: 0,
        decimalScaleFactor: 0,
        bitsPerValue: 6,
        numberOfGroups: 3,
        bitsForGroupWidths: 3,
        referenceForGroupLengths: 4,
        trueLengthOfLastGroup: 4,
        bitsForScaledGroupLengths: 4,
      }),
      section6(),
      section7(payload.bytes()),
    );
    expect([...decodeFieldValues(field).values]).toEqual([5, 6, 7, 8, 20, 20, 22, 21, 9, 9, 9, 9]);
  });

  it("surfaces primary missing values (management 1) as the missing value", () => {
    // One group, ref 5, width 2: raw 3 (all ones) is the missing marker.
    const payload = new BitWriter();
    payload.write(5, 6).align(); // reference
    payload.write(2, 3).align(); // width
    payload.write(0, 4).align(); // scaled length (overridden by last-length)
    for (const raw of [0, 1, 3, 2, 0, 3, 1, 0, 2, 1, 0, 0]) payload.write(raw, 2);
    const field = oneField(
      section5Complex({
        numberOfValues: 12,
        referenceValue: 0,
        binaryScaleFactor: 0,
        decimalScaleFactor: 0,
        bitsPerValue: 6,
        missingValueManagement: 1,
        numberOfGroups: 1,
        bitsForGroupWidths: 3,
        referenceForGroupLengths: 12,
        trueLengthOfLastGroup: 12,
        bitsForScaledGroupLengths: 4,
      }),
      section6(),
      section7(payload.bytes()),
    );
    const decoded = decodeFieldValues(field);
    expect([...decoded.values]).toEqual([5, 6, 9999, 7, 5, 9999, 6, 5, 7, 6, 5, 5]);
    expect(decoded.missingCount).toBe(2);
    expect([...decoded.missingMask!]).toEqual([0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0]);
  });

  it("decodes a zero-group constant field to the bare reference value", () => {
    const field = oneField(
      section5Complex({
        numberOfValues: 12,
        referenceValue: 273.5,
        binaryScaleFactor: 0,
        decimalScaleFactor: 2,
        bitsPerValue: 0,
        numberOfGroups: 0,
        bitsForGroupWidths: 0,
        referenceForGroupLengths: 0,
        trueLengthOfLastGroup: 0,
        bitsForScaledGroupLengths: 0,
      }),
      section6(),
      section7([]),
    );
    expect([...decodeFieldValues(field).values]).toEqual(Array(12).fill(273.5));
  });
});

describe("DRT 5.3 complex packing with spatial differencing", () => {
  it("reconstructs a first-order differenced field", () => {
    // Original X: [10,12,15,19,24,30,37,45,54,64,75,87]; first differences
    // minus the bias 2 are stored: [_,0,1,2,3,4,5,6,7,8,9,10].
    const payload = new BitWriter();
    payload.write(10, 8); // extra descriptor: first value (unsigned)
    payload.write(0x02, 8); // bias +2, sign-and-magnitude
    payload.write(0, 5).align(); // group reference
    payload.write(4, 3).align(); // group width
    payload.write(0, 4).align(); // scaled length (overridden)
    for (const stored of [0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) payload.write(stored, 4);
    const field = oneField(
      section5Complex({
        numberOfValues: 12,
        referenceValue: 0,
        binaryScaleFactor: 0,
        decimalScaleFactor: 0,
        bitsPerValue: 5,
        numberOfGroups: 1,
        bitsForGroupWidths: 3,
        referenceForGroupLengths: 12,
        trueLengthOfLastGroup: 12,
        bitsForScaledGroupLengths: 4,
        spatialDifferencingOrder: 1,
        extraOctets: 1,
      }),
      section6(),
      section7(payload.bytes()),
    );
    expect([...decodeFieldValues(field).values]).toEqual([
      10, 12, 15, 19, 24, 30, 37, 45, 54, 64, 75, 87,
    ]);
  });

  it("reconstructs a second-order differenced field split into two groups", () => {
    // Original X: [3,4,7,13,20,30,41,55,70,88,107,129]; second differences
    // [2,3,1,3,1,3,1,3,1,3] minus the bias 1 are stored at positions 2-11.
    const payload = new BitWriter();
    payload.write(3, 8).write(4, 8); // first two values (unsigned)
    payload.write(0x01, 8); // bias +1
    payload.write(0, 5).write(0, 5).align(); // group references
    payload.write(2, 3).write(2, 3).align(); // group widths
    payload.write(0, 4).write(0, 4).align(); // scaled lengths
    for (const stored of [0, 0, 1, 2, 0, 2]) payload.write(stored, 2); // group 1
    for (const stored of [0, 2, 0, 2, 0, 2]) payload.write(stored, 2); // group 2
    const field = oneField(
      section5Complex({
        numberOfValues: 12,
        referenceValue: 0,
        binaryScaleFactor: 0,
        decimalScaleFactor: 0,
        bitsPerValue: 5,
        numberOfGroups: 2,
        bitsForGroupWidths: 3,
        referenceForGroupLengths: 6,
        trueLengthOfLastGroup: 6,
        bitsForScaledGroupLengths: 4,
        spatialDifferencingOrder: 2,
        extraOctets: 1,
      }),
      section6(),
      section7(payload.bytes()),
    );
    expect([...decodeFieldValues(field).values]).toEqual([
      3, 4, 7, 13, 20, 30, 41, 55, 70, 88, 107, 129,
    ]);
  });

  it("applies a negative sign-and-magnitude bias", () => {
    // X: [30,28,26,24,22,20,18,16,14,12,10,8]; d1 = -2 everywhere, so the
    // stored values are all 0 with bias -2 (0x82 in sign-and-magnitude).
    const payload = new BitWriter();
    payload.write(30, 8);
    payload.write(0x82, 8); // bias -2
    payload.write(0, 5).align();
    payload.write(0, 3).align(); // width 0: constant group
    payload.write(0, 4).align();
    const field = oneField(
      section5Complex({
        numberOfValues: 12,
        referenceValue: 0,
        binaryScaleFactor: 0,
        decimalScaleFactor: 0,
        bitsPerValue: 5,
        numberOfGroups: 1,
        bitsForGroupWidths: 3,
        referenceForGroupLengths: 12,
        trueLengthOfLastGroup: 12,
        bitsForScaledGroupLengths: 4,
        spatialDifferencingOrder: 1,
        extraOctets: 1,
      }),
      section6(),
      section7(payload.bytes()),
    );
    expect([...decodeFieldValues(field).values]).toEqual([
      30, 28, 26, 24, 22, 20, 18, 16, 14, 12, 10, 8,
    ]);
  });
});

describe("unsupported templates", () => {
  it("names an unknown data representation template", () => {
    const bad = section5Simple({
      numberOfValues: 12,
      referenceValue: 0,
      binaryScaleFactor: 0,
      decimalScaleFactor: 0,
      bitsPerValue: 0,
    });
    bad[10] = 41; // DRT 5.41 (PNG packing)
    const field = oneField(bad, section6(), section7([]));
    expect(() => decodeFieldValues(field)).toThrow(/5\.41/);
  });

  it("refuses JPEG 2000 without an injected decoder, naming the wiring", () => {
    const jpeg = section5Simple({
      numberOfValues: 12,
      referenceValue: 0,
      binaryScaleFactor: 0,
      decimalScaleFactor: 0,
      bitsPerValue: 12,
    });
    jpeg[10] = 40;
    const field = oneField(jpeg, section6(), section7([]));
    expect(() => decodeFieldValues(field)).toThrow(/j2k-node/);
    expect(() => sampleFieldValues(field, [0])).toThrow(/createPureJ2kSampledDecoder/);
  });
});

describe("bytes safety and fast BitReader", () => {
  it("throws RangeError on truncated integer reads instead of returning NaN", () => {
    const empty = new Uint8Array(0);
    const short3 = new Uint8Array([1, 2, 3]);
    expect(() => u8(empty, 0)).toThrow(RangeError);
    expect(() => u8(short3, -1)).toThrow(RangeError);
    expect(() => u16(short3, 2)).toThrow(RangeError);
    expect(() => u32(short3, 0)).toThrow(RangeError);
    expect(() => u64(short3, 0)).toThrow(RangeError);
    expect(() => i8sm(empty, 0)).toThrow(RangeError);
    expect(() => i16sm(short3, 2)).toThrow(RangeError);
    expect(() => i32sm(short3, 0)).toThrow(RangeError);
    expect(() => float32be(short3, 0)).toThrow(RangeError);
  });

  it("reads every bit width 0..32 accurately at every unaligned starting bit", () => {
    for (let startBit = 0; startBit < 8; startBit++) {
      const writer = new BitWriter();
      writer.write(0, startBit);
      const expected: Array<[number, number]> = [];
      for (let bits = 0; bits <= 32; bits++) {
        const value =
          bits === 0
            ? 0
            : bits === 32
              ? 0xdeadbeef
              : ((0x5a5a5a5a ^ (bits * 0x1010101)) >>> (32 - bits)) >>> 0;
        writer.write(value, bits);
        expected.push([bits, value]);
      }
      const reader = new BitReader(new Uint8Array(writer.bytes()), startBit);
      for (const [bits, value] of expected) {
        expect(reader.read(bits), `startBit=${startBit} bits=${bits}`).toBe(value);
      }
    }
  });

  it("supports readSigned across 1..32 bits including negative 32-bit sign-and-magnitude", () => {
    const writer = new BitWriter();
    writer.write(0x82, 8); // -2
    writer.write(0x05, 8); // +5
    writer.write(0x8000002a, 32); // -42
    writer.write(0x7fffffff, 32); // +2147483647
    const reader = new BitReader(new Uint8Array(writer.bytes()));
    expect(reader.readSigned(8)).toBe(-2);
    expect(reader.readSigned(8)).toBe(5);
    expect(reader.readSigned(32)).toBe(-42);
    expect(reader.readSigned(32)).toBe(0x7fffffff);
  });

  it("supports skip and seek cleanly and preserves EOF and bit-width errors", () => {
    const writer = new BitWriter();
    const nums = [3, 11, 29, 7, 15, 0, 31, 19, 2, 13];
    for (const n of nums) writer.write(n, 5);
    const bytes = new Uint8Array(writer.bytes());

    const reader = new BitReader(bytes);
    reader.skip(5 * 2); // skip first two
    expect(reader.read(5)).toBe(29);
    reader.skip(5 * 4); // skip 7, 15, 0, 31
    expect(reader.read(5)).toBe(19);
    reader.seek(5 * 1);
    expect(reader.read(5)).toBe(11);
    reader.seek(bytes.length * 8);
    expect(reader.read(0)).toBe(0);
    expect(() => reader.read(1)).toThrow(/past end of buffer/);
    expect(() => reader.skip(1)).toThrow(/past end of buffer/);
    expect(() => reader.read(-1)).toThrow(/0-32 bit reads/);
    expect(() => reader.read(33)).toThrow(/0-32 bit reads/);
    expect(() => reader.read(Number.NaN)).toThrow(/0-32 bit reads/);
    expect(() => reader.read(1.5)).toThrow(/0-32 bit reads/);
  });
});

describe("streaming sampled decode (sampleFieldValues and sampleFieldValuesAsync)", () => {
  it("rejects non-integer and out-of-range sample indices loudly", async () => {
    const field = oneField(
      section5Simple({
        numberOfValues: 12,
        referenceValue: 5,
        binaryScaleFactor: 0,
        decimalScaleFactor: 0,
        bitsPerValue: 0,
      }),
      section6(),
      section7([]),
    );
    for (const bad of [1.5, Number.NaN, Number.POSITIVE_INFINITY, -1, 12]) {
      expect(() => sampleFieldValues(field, [bad])).toThrow(/outside the 12-point grid/);
      await expect(sampleFieldValuesAsync(field, [bad])).rejects.toThrow(
        /outside the 12-point grid/,
      );
    }
  });

  it("samples DRT 5.0 simple packing in O(K) including bitmaps, unsorted and duplicate indices", () => {
    const bitmap: Array<0 | 1> = [1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0];
    const writer = new BitWriter();
    for (const x of [10, 20, 30, 40, 50, 60]) writer.write(x, 8);
    const field = oneField(
      section5Simple({
        numberOfValues: 6,
        referenceValue: 0,
        binaryScaleFactor: 0,
        decimalScaleFactor: 0,
        bitsPerValue: 8,
      }),
      section6(bitmap),
      section7(writer.bytes()),
    );
    const sampled = sampleFieldValues(field, [10, 1, 4, 10, 0]);
    expect([...sampled.values]).toEqual([60, 9999, 30, 60, 10]);
    expect([...sampled.missingMask!]).toEqual([0, 1, 0, 0, 0]);
  });

  it("samples DRT 5.2 with group skipping, width=0, missing management 2, and duplicates", () => {
    // 3 groups of 4:
    // group 0: ref=5, width=2, raw=[0, 1, 2 (secondary missing), 3 (primary missing)]
    // group 1: ref=62 (secondary missing for 6-bit ref, maxn=63), width=0 -> all missing
    // group 2: ref=12, width=0 -> all 12
    const payload = new BitWriter();
    payload.write(5, 6).write(62, 6).write(12, 6).align();
    payload.write(2, 3).write(0, 3).write(0, 3).align();
    payload.write(0, 4).write(0, 4).write(0, 4).align();
    payload.write(0, 2).write(1, 2).write(2, 2).write(3, 2);
    const field = oneField(
      section5Complex({
        numberOfValues: 12,
        referenceValue: 0,
        binaryScaleFactor: 0,
        decimalScaleFactor: 0,
        bitsPerValue: 6,
        missingValueManagement: 2,
        numberOfGroups: 3,
        bitsForGroupWidths: 3,
        referenceForGroupLengths: 4,
        trueLengthOfLastGroup: 4,
        bitsForScaledGroupLengths: 4,
      }),
      section6(),
      section7(payload.bytes()),
    );
    const full = decodeFieldValues(field);
    expect([...full.values]).toEqual([5, 6, 9999, 9999, 9999, 9999, 9999, 9999, 12, 12, 12, 12]);
    expect(full.missingCount).toBe(6);

    const picks = [11, 5, 2, 0, 11, 1, 3, 8];
    const sampled = sampleFieldValues(field, picks);
    for (let i = 0; i < picks.length; i++) {
      expect(sampled.values[i]).toBe(full.values[picks[i]!]);
      expect(sampled.missingMask?.[i] === 1).toBe(full.missingMask![picks[i]!] === 1);
    }
  });

  it("samples DRT 5.3 order 2 with leading missing values (management 1) identically to full decode", () => {
    // 12 coded values: [MISS, 10, MISS, 12, 16, 22, 30, 40, MISS, 52, 66, 82]
    // Non-missing sequence: 10, 12, 16, 22, 30, 40, 52, 66, 82 (d2 = +2 everywhere).
    // Bias = 2, stored non-missing diffs = 0; missing = raw 3 (width 2).
    const payload = new BitWriter();
    payload.write(10, 8).write(12, 8); // extra0, extra1
    payload.write(0x02, 8); // bias +2
    payload.write(0, 5).align(); // group ref
    payload.write(2, 3).align(); // width 2
    payload.write(0, 4).align(); // length
    for (const raw of [3, 0, 3, 0, 0, 0, 0, 0, 3, 0, 0, 0]) payload.write(raw, 2);
    const field = oneField(
      section5Complex({
        numberOfValues: 12,
        referenceValue: 0,
        binaryScaleFactor: 0,
        decimalScaleFactor: 0,
        bitsPerValue: 5,
        missingValueManagement: 1,
        numberOfGroups: 1,
        bitsForGroupWidths: 3,
        referenceForGroupLengths: 12,
        trueLengthOfLastGroup: 12,
        bitsForScaledGroupLengths: 4,
        spatialDifferencingOrder: 2,
        extraOctets: 1,
      }),
      section6(),
      section7(payload.bytes()),
    );
    const full = decodeFieldValues(field);
    expect([...full.values]).toEqual([9999, 10, 9999, 12, 16, 22, 30, 40, 9999, 52, 66, 82]);
    expect(full.missingCount).toBe(3);

    const picks = [11, 0, 3, 8, 1, 2, 5, 11];
    const sampled = sampleFieldValues(field, picks);
    for (let i = 0; i < picks.length; i++) {
      expect(sampled.values[i]).toBe(full.values[picks[i]!]);
      expect(sampled.missingMask?.[i] === 1).toBe(full.missingMask![picks[i]!] === 1);
    }
  });

  it("samples DRT 5.3 order 2 when group 0 has length 1 (extra0 and extra1 split across groups)", () => {
    // 12 coded values split into groups of lengths 1, 1, 10:
    // X = [3, 4, 7, 12, 19, 28, 39, 52, 67, 84, 103, 124] (d2 = 2, bias = 2, stored = 0).
    const payload = new BitWriter();
    payload.write(3, 8).write(4, 8).write(0x02, 8);
    payload.write(0, 5).write(0, 5).write(0, 5).align(); // refs
    payload.write(0, 3).write(0, 3).write(0, 3).align(); // widths
    payload.write(0, 4).write(0, 4).write(0, 4).align(); // lengths: ref 1 + 0 = 1, last overridden to 10
    const field = oneField(
      section5Complex({
        numberOfValues: 12,
        referenceValue: 0,
        binaryScaleFactor: 0,
        decimalScaleFactor: 0,
        bitsPerValue: 5,
        numberOfGroups: 3,
        bitsForGroupWidths: 3,
        referenceForGroupLengths: 1,
        trueLengthOfLastGroup: 10,
        bitsForScaledGroupLengths: 4,
        spatialDifferencingOrder: 2,
        extraOctets: 1,
      }),
      section6(),
      section7(payload.bytes()),
    );
    const full = decodeFieldValues(field);
    expect([...full.values]).toEqual([3, 4, 7, 12, 19, 28, 39, 52, 67, 84, 103, 124]);
    const sampled = sampleFieldValues(field, [11, 1, 0, 2, 1, 0]);
    expect([...sampled.values]).toEqual([124, 4, 3, 7, 4, 3]);
    expect(sampled.missingMask).toBeUndefined();
  });

  it("handles constant DRT 5.40 (bitsPerValue=0) without a decoder or full-grid allocation", () => {
    const jpeg = section5Simple({
      numberOfValues: 6,
      referenceValue: 275.25,
      binaryScaleFactor: 0,
      decimalScaleFactor: 0,
      bitsPerValue: 0,
    });
    jpeg[10] = 40;
    const field = oneField(jpeg, section6([1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0]), section7([]));
    const sampled = sampleFieldValues(field, [0, 1, 4]);
    expect([...sampled.values]).toEqual([275.25, 9999, 275.25]);
    expect([...sampled.missingMask!]).toEqual([0, 1, 0]);
  });

  it("rejects a truncated section 6 bitmap loudly", () => {
    const field = oneField(
      section5Simple({
        numberOfValues: 6,
        referenceValue: 0,
        binaryScaleFactor: 0,
        decimalScaleFactor: 0,
        bitsPerValue: 0,
      }),
      [0, 0, 0, 7, 6, 0, 0xff], // 1 bitmap byte (8 bits) for a 12-point grid
      section7([]),
    );
    expect(() => sampleFieldValues(field, [0])).toThrow(/bitmap is 7 bytes, expected at least 8/);
    expect(() => decodeFieldValues(field)).toThrow(/bitmap is 7 bytes, expected at least 8/);
  });

  const fixturesDir = fileURLToPath(new URL("./fixtures/", import.meta.url));
  const jasperPath = join(fixturesDir, "rdps-cape-sfc-jasper.grib2");
  const manifestPath = join(fixturesDir, "manifest.json");

  it.skipIf(!existsSync(jasperPath))(
    "region-decodes bitmapped DRT 5.40 (rdps-cape-sfc-jasper) via browser-safe createPureJ2kSampledDecoder",
    () => {
      const bytes = new Uint8Array(readFileSync(jasperPath));
      const field = parseFields(splitMessages(bytes)[0]!)[0]!;
      const full = decodeFieldValues(field, { decodeJ2k: createPureJ2kDecoder() });
      const present: number[] = [];
      const masked: number[] = [];
      for (let i = 0; i < full.values.length; i += Math.floor(full.values.length / 80)) {
        if (full.missingMask![i] === 1) {
          if (masked.length < 5) masked.push(i);
        } else if (present.length < 10) {
          present.push(i);
        }
      }
      // Unsorted mix with duplicates and both masked and present points.
      const picks = [present[3]!, masked[0]!, present[0]!, masked[1]!, present[3]!, ...present];
      const sampled = sampleFieldValues(field, picks, {
        decodeJ2kSampled: createPureJ2kSampledDecoder(),
      });
      for (let i = 0; i < picks.length; i++) {
        expect(sampled.values[i], `jasper[${picks[i]}]`).toBe(full.values[picks[i]!]);
        expect(sampled.missingMask?.[i] === 1, `jasper mask[${picks[i]}]`).toBe(
          full.missingMask![picks[i]!] === 1,
        );
      }

      // All-masked query skips calling decodeJ2kSampled completely.
      let calls = 0;
      const allMasked = sampleFieldValues(field, masked, {
        decodeJ2kSampled: (cs, scaling, idx) => {
          calls++;
          return decodeSampledRegion(cs, scaling, idx);
        },
      });
      expect(calls).toBe(0);
      expect([...allMasked.missingMask!]).toEqual(Array(masked.length).fill(1));
    },
  );

  it.skipIf(!existsSync(manifestPath))(
    "matches decodeFieldValues bit-for-bit via sync sampleFieldValues across the entire golden corpus",
    () => {
      const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
        fixtures: Array<{ name: string }>;
      };
      const decodeJ2k = createPureJ2kDecoder();
      const decodeJ2kSampled = createPureJ2kSampledDecoder();
      for (const entry of manifest.fixtures) {
        const bytes = new Uint8Array(readFileSync(join(fixturesDir, `${entry.name}.grib2`)));
        const field = parseFields(splitMessages(bytes)[0]!)[0]!;
        const full = decodeFieldValues(field, { decodeJ2k });
        const count = full.values.length;
        // Unsorted + duplicate + boundary indices.
        const picks = [count - 1, 0, count >> 1, 1, count >> 2, 0, (3 * count) >> 2, count - 1];
        const sampled = sampleFieldValues(field, picks, { decodeJ2kSampled });
        for (let i = 0; i < picks.length; i++) {
          expect(sampled.values[i], `${entry.name}[${picks[i]}]`).toBe(full.values[picks[i]!]);
          const expectMasked = full.missingMask !== undefined && full.missingMask[picks[i]!] === 1;
          expect(sampled.missingMask?.[i] === 1, `${entry.name} mask[${picks[i]}]`).toBe(
            expectMasked,
          );
        }
      }
    },
  );
});
