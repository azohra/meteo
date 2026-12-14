import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  J2kFormatError,
  UnsupportedJ2kError,
  decodeJ2k,
  parseCodestream,
  planDecode,
} from "../src/index.js";
import { HeaderBitReader } from "../src/packets.js";
import { fixtureCodestream, fixturesDir } from "./helpers/fixtures.js";

interface ManifestEntry {
  name: string;
  packingType: string;
}

const manifest: { fixtures: ManifestEntry[] } = existsSync(`${fixturesDir}manifest.json`)
  ? (JSON.parse(readFileSync(`${fixturesDir}manifest.json`, "utf8")) as {
      fixtures: ManifestEntry[];
    })
  : { fixtures: [] };

const j2kFixtures = manifest.fixtures.filter((f) => f.packingType === "grid_jpeg");

if (j2kFixtures.length === 0) {
  console.error(
    "\n[j2k] grib/test/fixtures is absent or has no grid_jpeg fixtures — " +
      "the codestream parse suite DID NOT RUN.\n",
  );
}

interface ExpectSidecar {
  gridMeta: { bitsPerValue: number; numberOfValues: number };
}

describe.skipIf(j2kFixtures.length === 0)("parseCodestream against the golden corpus", () => {
  it("covers the whole JPEG 2000 corpus, and grows with it", () => {
    expect(j2kFixtures.length).toBeGreaterThanOrEqual(12);
  });

  for (const fixture of j2kFixtures) {
    it(`agrees with ecCodes' metadata and the measured feed shape for ${fixture.name}`, () => {
      const expected = JSON.parse(
        readFileSync(`${fixturesDir}${fixture.name}.expect.json`, "utf8"),
      ) as ExpectSidecar;
      const header = parseCodestream(fixtureCodestream(fixture.name));
      expect(header.bitsPerSample).toBe(expected.gridMeta.bitsPerValue);
      expect(header.width * header.height).toBe(expected.gridMeta.numberOfValues);
      expect(header.isSigned).toBe(false);
      expect(header.decompositionLevels).toBe(5);
      expect(header.codeblockWidth).toBe(64);
      expect(header.codeblockHeight).toBe(64);
      expect(header.progressionOrder).toBe(0);
      expect(header.guardBits).toBe(2);
      expect(header.exponents).toHaveLength(16);
    });
  }
});

function markerOffset(cs: Uint8Array, marker: number): number {
  let p = 2;
  for (;;) {
    const m = cs[p]! * 0x100 + cs[p + 1]!;
    if (m === marker) return p;
    if (m === 0xff90 || p >= cs.length) throw new Error(`marker ${marker.toString(16)} not found`);
    p += 2 + cs[p + 2]! * 0x100 + cs[p + 3]!;
  }
}

function mutated(cs: Uint8Array, offset: number, value: number): Uint8Array {
  const copy = cs.slice();
  copy[offset] = value;
  return copy;
}

describe.skipIf(j2kFixtures.length === 0)("subset guards", () => {
  const cs = fixtureCodestream("geps-orog-m00");
  const siz = markerOffset(cs, 0xff51);
  const cod = markerOffset(cs, 0xff52);
  const qcd = markerOffset(cs, 0xff5c);
  const sot = markerOffset(cs, 0xff90);

  const rejects = (
    bytes: Uint8Array,
    kind: typeof UnsupportedJ2kError | typeof J2kFormatError,
    fragment: string,
  ): void => {
    let thrown: unknown;
    try {
      parseCodestream(bytes);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(kind);
    expect((thrown as Error).message).toContain(fragment);
  };

  it("refuses multiple components", () => {
    rejects(mutated(cs, siz + 39, 2), UnsupportedJ2kError, "components");
  });

  it("refuses multiple tiles when XTsiz halves to two tiles across", () => {
    const copy = cs.slice();
    copy[siz + 24] = 0x01;
    copy[siz + 25] = 0x68;
    rejects(copy, UnsupportedJ2kError, "tiles");
  });

  it("refuses deep samples beyond the int32 carrier", () => {
    rejects(mutated(cs, siz + 40, 28), UnsupportedJ2kError, "29-bit");
  });

  it("refuses component subsampling", () => {
    rejects(mutated(cs, siz + 41, 2), UnsupportedJ2kError, "subsampled");
  });

  it("refuses explicit precinct partitions", () => {
    rejects(mutated(cs, cod + 4, 0x01), UnsupportedJ2kError, "precinct");
  });

  it("refuses SOP/EPH marker use", () => {
    rejects(mutated(cs, cod + 4, 0x02), UnsupportedJ2kError, "SOP");
    rejects(mutated(cs, cod + 4, 0x04), UnsupportedJ2kError, "EPH");
  });

  it("refuses progression orders outside the code table", () => {
    rejects(mutated(cs, cod + 5, 5), J2kFormatError, "progression order");
  });

  it("refuses multiple quality layers", () => {
    rejects(mutated(cs, cod + 7, 2), UnsupportedJ2kError, "2 layers");
  });

  it("refuses a multiple component transformation", () => {
    rejects(mutated(cs, cod + 8, 1), UnsupportedJ2kError, "component transform");
  });

  it("refuses every non-default codeblock coding style, by name", () => {
    rejects(mutated(cs, cod + 12, 0x01), UnsupportedJ2kError, "bypass");
    rejects(mutated(cs, cod + 12, 0x08), UnsupportedJ2kError, "causal");
    rejects(mutated(cs, cod + 12, 0x20), UnsupportedJ2kError, "segmentation");
  });

  it("refuses the 9/7 irrational wavelet", () => {
    rejects(mutated(cs, cod + 13, 0), UnsupportedJ2kError, "9/7");
  });

  it("refuses a truncated COD segment", () => {
    // Shrink Lcod from 12 to 10 and drop its last two bytes so COD ends
    // cleanly right before QCD instead of overrunning the codestream.
    const truncated = new Uint8Array(cs.length - 2);
    truncated.set(cs.subarray(0, cod + 12), 0);
    truncated[cod + 2] = 0;
    truncated[cod + 3] = 10;
    truncated.set(cs.subarray(cod + 14), cod + 12);
    rejects(truncated, J2kFormatError, "COD length");
  });

  it("refuses quantization styles other than none", () => {
    rejects(mutated(cs, qcd + 4, 0x42), UnsupportedJ2kError, "quantization");
  });

  it("refuses ROI, per-component overrides, and packed headers", () => {
    const splice = (marker: number, body: number[]): Uint8Array => {
      const segment = [marker >> 8, marker & 0xff, 0, body.length + 2, ...body];
      const out = new Uint8Array(cs.length + segment.length);
      out.set(cs.subarray(0, cod), 0);
      out.set(segment, cod);
      out.set(cs.subarray(cod), cod + segment.length);
      return out;
    };
    rejects(splice(0xff5e, [0, 0, 0]), UnsupportedJ2kError, "RGN");
    rejects(splice(0xff53, [0, 0, 0]), UnsupportedJ2kError, "COC");
    rejects(splice(0xff5d, [0, 0]), UnsupportedJ2kError, "QCC");
    rejects(splice(0xff60, [0]), UnsupportedJ2kError, "PPM");
  });

  it("refuses multiple tile-parts", () => {
    rejects(mutated(cs, sot + 11, 2), UnsupportedJ2kError, "tile-part");
  });

  it("refuses a tile index other than zero", () => {
    rejects(mutated(cs, sot + 5, 1), J2kFormatError, "tile 1");
  });

  it("refuses bytes that are not a codestream", () => {
    rejects(new Uint8Array([0, 1, 2, 3]), J2kFormatError, "SOC");
    rejects(cs.subarray(0, 40), J2kFormatError, "");
  });

  it("refuses oversized single-tile dimensions with UnsupportedJ2kError", () => {
    const writeU32 = (buf: Uint8Array, at: number, value: number): void => {
      buf[at] = (value >>> 24) & 0xff;
      buf[at + 1] = (value >>> 16) & 0xff;
      buf[at + 2] = (value >>> 8) & 0xff;
      buf[at + 3] = value & 0xff;
    };
    // Exceed MAX_TILE_DIM (1 << 24) on one axis within a single tile.
    const wide = cs.slice();
    writeU32(wide, siz + 6, 1 << 25);
    writeU32(wide, siz + 22, 1 << 25);
    rejects(wide, UnsupportedJ2kError, "oversized tile");

    // Exceed MAX_TILE_SAMPLES (1 << 26) with per-axis dims well under MAX_TILE_DIM.
    const huge = cs.slice();
    writeU32(huge, siz + 6, 10_000);
    writeU32(huge, siz + 10, 10_000);
    writeU32(huge, siz + 22, 10_000);
    writeU32(huge, siz + 26, 10_000);
    rejects(huge, UnsupportedJ2kError, "oversized tile");
  });

  it("accepts QCD before COD in the main header", () => {
    const codLen = 2 + (cs[cod + 2]! * 0x100 + cs[cod + 3]!);
    const qcdLen = 2 + (cs[qcd + 2]! * 0x100 + cs[qcd + 3]!);
    expect(cod + codLen).toBe(qcd);
    const swapped = new Uint8Array(cs.length);
    swapped.set(cs.subarray(0, cod), 0);
    swapped.set(cs.subarray(qcd, qcd + qcdLen), cod);
    swapped.set(cs.subarray(cod, cod + codLen), cod + qcdLen);
    swapped.set(cs.subarray(qcd + qcdLen), cod + codLen + qcdLen);

    expect(parseCodestream(swapped)).toEqual(parseCodestream(cs));
    expect(decodeJ2k(swapped).values).toEqual(decodeJ2k(cs).values);
  });

  it("accepts QCD in tile-part headers and honours QCC over tile-part QCD", () => {
    const qcdLen = 2 + (cs[qcd + 2]! * 0x100 + cs[qcd + 3]!);
    const tileQcd = cs.slice(qcd, qcd + qcdLen);
    // Change guard bits from 2 to 3 (high 3 bits of Sqcd) and bump first exponent by 1.
    tileQcd[4] = (3 << 5) | (tileQcd[4]! & 0x1f);
    tileQcd[5] = ((tileQcd[5]! >> 3) + 1) << 3;

    const tileHeaderAt = sot + 12;
    const withTileQcd = new Uint8Array(cs.length + tileQcd.length);
    withTileQcd.set(cs.subarray(0, tileHeaderAt), 0);
    withTileQcd.set(tileQcd, tileHeaderAt);
    withTileQcd.set(cs.subarray(tileHeaderAt), tileHeaderAt + tileQcd.length);
    // Adjust Psot when non-zero.
    const psot =
      ((cs[sot + 6]! << 24) >>> 0) + (cs[sot + 7]! << 16) + (cs[sot + 8]! << 8) + cs[sot + 9]!;
    if (psot !== 0) {
      const nextPsot = psot + tileQcd.length;
      withTileQcd[sot + 6] = (nextPsot >>> 24) & 0xff;
      withTileQcd[sot + 7] = (nextPsot >>> 16) & 0xff;
      withTileQcd[sot + 8] = (nextPsot >>> 8) & 0xff;
      withTileQcd[sot + 9] = nextPsot & 0xff;
    }

    const base = parseCodestream(cs);
    const parsed = parseCodestream(withTileQcd);
    expect(parsed.guardBits).toBe(3);
    expect(parsed.exponents[0]).toBe(base.exponents[0]! + 1);

    // Splice a tile-part QCD ahead of JasPer's tile-part QCC; QCC must still win.
    const jasper = fixtureCodestream("rdps-cape-sfc-jasper");
    const jasperBase = parseCodestream(jasper);
    const jasperSot = markerOffset(jasper, 0xff90);
    const jasperTileAt = jasperSot + 12;
    const withBoth = new Uint8Array(jasper.length + tileQcd.length);
    withBoth.set(jasper.subarray(0, jasperTileAt), 0);
    withBoth.set(tileQcd, jasperTileAt);
    withBoth.set(jasper.subarray(jasperTileAt), jasperTileAt + tileQcd.length);
    const jasperPsot =
      ((jasper[jasperSot + 6]! << 24) >>> 0) +
      (jasper[jasperSot + 7]! << 16) +
      (jasper[jasperSot + 8]! << 8) +
      jasper[jasperSot + 9]!;
    if (jasperPsot !== 0) {
      const nextPsot = jasperPsot + tileQcd.length;
      withBoth[jasperSot + 6] = (nextPsot >>> 24) & 0xff;
      withBoth[jasperSot + 7] = (nextPsot >>> 16) & 0xff;
      withBoth[jasperSot + 8] = (nextPsot >>> 8) & 0xff;
      withBoth[jasperSot + 9] = nextPsot & 0xff;
    }
    const parsedBoth = parseCodestream(withBoth);
    expect(parsedBoth.guardBits).toBe(jasperBase.guardBits);
    expect(parsedBoth.exponents).toEqual(jasperBase.exponents);
  });

  it("throws UnsupportedJ2kError (not J2kFormatError) when valid bit-depths hit Mb > 30", () => {
    const copy = cs.slice();
    // 28-bit samples (valid within SIZ ceiling), guardBits = 2, HH exponent = 30 -> Mb = 31.
    copy[siz + 40] = 27;
    copy[qcd + 4] = 2 << 5;
    copy[qcd + 5] = 30 << 3;
    rejects(copy, UnsupportedJ2kError, "Mb 31");
  });

  it("rejects multi-precinct position-major progression before walking packets", () => {
    const jasper = fixtureCodestream("rdps-cape-sfc-jasper");
    const jasperCod = markerOffset(jasper, 0xff52);
    for (const order of [3, 4]) {
      const mutatedOrder = mutated(jasper, jasperCod + 5, order);
      let thrown: unknown;
      try {
        planDecode(mutatedOrder);
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(UnsupportedJ2kError);
      expect((thrown as Error).message).toContain("position-major progression");
    }
  });
});

describe("HeaderBitReader bit-stuffing", () => {
  it("rejects bytes >= 0x80 immediately following 0xFF", () => {
    const reader = new HeaderBitReader(new Uint8Array([0xff, 0x80]), 0, 2);
    expect(() => reader.readBits(9)).toThrow(J2kFormatError);

    const alignReader = new HeaderBitReader(new Uint8Array([0xff, 0x90]), 0, 2);
    expect(alignReader.readBits(8)).toBe(0xff);
    expect(() => alignReader.alignToByte()).toThrow(J2kFormatError);

    const eofReader = new HeaderBitReader(new Uint8Array([0xff]), 0, 1);
    expect(eofReader.readBits(8)).toBe(0xff);
    expect(() => eofReader.alignToByte()).toThrow(J2kFormatError);
  });

  it("reads 7 stuffed bits when the byte after 0xFF has MSB 0", () => {
    const reader = new HeaderBitReader(new Uint8Array([0xff, 0x55]), 0, 2);
    expect(reader.readBits(8)).toBe(0xff);
    expect(reader.readBits(7)).toBe(0x55);
  });
});
