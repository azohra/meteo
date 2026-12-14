import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import h5wasm from "h5wasm/node";
import { describe, expect, it, vi } from "vitest";
import {
  PRODUCTS,
  sampleGranule,
  sampleSites,
  type GoesSite,
  type Product,
  type SiteIndices,
} from "../../src/builders/goes.js";
import {
  hasHdf5Signature,
  openGranule,
  openRangedGranule,
  type Granule,
  type RangeReader,
} from "../../src/builders/granule.js";
import { DownloadCounters, type TransportFetch } from "../../src/providers/transport.js";
import { noSleep } from "../helpers/wire.js";

// Mirrors netcdf4_reference.PIXELS — asserted against the reference's
// per-pixel DQF report below, so the two tables cannot drift apart
// silently.
const PIXELS = {
  good: [2, 2], // valid retrieval, DQF 0
  medium: [3, 3], // valid retrieval, DQF 1
  low: [4, 4], // valid retrieval, DQF 2 — AOD rejects
  worst: [5, 5], // valid retrieval, DQF 3 — AOD rejects
  night: [0, 0], // _FillValue with DQF 0 — the DSR trap
  invalid: [0, 1], // outside valid_range but not fill
} as const;

const SITES: GoesSite[] = Object.keys(PIXELS).map((slug) => ({
  slug,
  name: slug,
  latitude: 0,
  longitude: 0,
}));

const INDICES: SiteIndices = Object.fromEntries(
  Object.entries(PIXELS).map(([slug, index]) => [slug, index as readonly [number, number]]),
);

interface ProbePixel {
  masked: boolean;
  value: number | null;
  dqfMasked: boolean;
  dqf: number;
}

interface Reference {
  pixels: Record<keyof typeof PIXELS, ProbePixel>;
  x: number[];
  xDtype: string;
}

const FIXTURES = new URL("../fixtures/goes/", import.meta.url);
const GRANULE_BYTES = new Uint8Array(readFileSync(new URL("synthetic-abi.nc", FIXTURES)));
const REFERENCE = JSON.parse(
  readFileSync(new URL("probe-expectations.json", FIXTURES), "utf-8"),
) as Reference;

async function withGranule<T>(work: (granule: Granule) => T | Promise<T>): Promise<T> {
  const granule = await openGranule(GRANULE_BYTES);
  try {
    return await work(granule);
  } finally {
    granule.close();
  }
}

/* The gate applied to netCDF4's own per-pixel reading — the independently
   derived answer the h5wasm path must reproduce. */
function expectedSamples(maxQuality: number): Record<string, { value: number; quality: number }> {
  return Object.fromEntries(
    Object.entries(REFERENCE.pixels)
      .filter(([, pixel]) => !pixel.masked && !pixel.dqfMasked && pixel.dqf <= maxQuality)
      .map(([slug, pixel]) => [slug, { value: pixel.value!, quality: pixel.dqf }]),
  );
}

describe("the probe fixture", () => {
  it("mirrors the reference's pixel table, so the two cannot drift apart", () => {
    expect(Object.keys(REFERENCE.pixels).sort()).toEqual(Object.keys(PIXELS).sort());
    // The DQF ramp the gate tests ride on, as the reference measured it.
    expect(REFERENCE.pixels.good.dqf).toBe(0);
    expect(REFERENCE.pixels.medium.dqf).toBe(1);
    expect(REFERENCE.pixels.low.dqf).toBe(2);
    expect(REFERENCE.pixels.worst.dqf).toBe(3);
    // The live DSR trap, reproduced synthetically: fill value with DQF 0.
    expect(REFERENCE.pixels.night.masked).toBe(true);
    expect(REFERENCE.pixels.night.dqf).toBe(0);
    expect(REFERENCE.pixels.invalid.masked).toBe(true);
  });

  it("packs float32 — the premise the fround emulation stands on", () => {
    expect(REFERENCE.xDtype).toBe("float32");
  });
});

describe("bit identity with netCDF4", () => {
  it("whole-file extraction matches netCDF4's mask-and-scale bit for bit (AOD gate)", async () => {
    const product = PRODUCTS["goes18-aod"];
    const expected = expectedSamples(product.maxQuality);

    const { samples } = await withGranule((granule) =>
      sampleSites(granule, product, SITES, INDICES),
    );

    // Sensitivity first: the gate really gated — retrievals at DQF 0 and
    // 1 pass, DQF 2-3 and both masked pixels are absences.
    expect(Object.keys(expected).sort()).toEqual(["good", "medium"]);
    expect(Object.keys(samples).sort()).toEqual(Object.keys(expected).sort());
    for (const [slug, sample] of Object.entries(expected)) {
      // toBe is Object.is — bit identity for every non-NaN double.
      expect(samples[slug].value).toBe(sample.value);
      // The pixel's own DQF rides along, so publish can label degraded.
      expect(samples[slug].quality).toBe(sample.quality);
    }
  });

  it("the scaled coordinate axis matches netCDF4's to the bit", async () => {
    const values = await withGranule((granule) => granule.variable("x").values());
    expect(Array.from(values)).toEqual(REFERENCE.x);
    for (let index = 0; index < REFERENCE.x.length; index += 1) {
      expect(values[index]).toBe(REFERENCE.x[index]);
    }
  });

  it("the DSR gate admits the degraded state labelled, and night stays an absence", async () => {
    // The DSR product's gate (unmasked AND DQF <= 1) over the same
    // granule variable: the DQF-0 pixel passes bare and the DQF-1 pixel
    // passes carrying its quality, while the fill-with-DQF-0 night pixel
    // stays an absence — the unmasked half of the gate, not the DQF half,
    // is what keeps night out.
    const product: Product = {
      ...PRODUCTS["goes18-dsr"],
      variable: "AOD",
      valueKey: "downwardShortwaveWm2",
    };
    const expected = expectedSamples(product.maxQuality);

    const { samples } = await withGranule((granule) =>
      sampleSites(granule, product, SITES, INDICES),
    );

    expect(Object.keys(expected).sort()).toEqual(["good", "medium"]);
    expect(samples).toEqual(expected);
    expect(samples["good"].quality).toBe(0);
    expect(samples["medium"].quality).toBe(1);
    expect(samples["night"]).toBeUndefined();
  });
});

describe("the validity gate's raw pixels", () => {
  it("night is fill with DQF 0 — masked value, quality proves nothing", async () => {
    await withGranule((granule) => {
      expect(granule.variable("AOD").pixel(0, 0)).toBeNull();
      expect(granule.variable("DQF").pixel(0, 0)).toBe(0);
    });
  });

  it("a value outside valid_range is masked even though it is not fill", async () => {
    await withGranule((granule) => {
      expect(granule.variable("AOD").pixel(0, 1)).toBeNull();
      expect(granule.variable("DQF").pixel(0, 1)).toBe(0);
    });
  });
});

describe("the signature gate", () => {
  it("recognizes the HDF5 magic", () => {
    expect(hasHdf5Signature(GRANULE_BYTES)).toBe(true);
    expect(hasHdf5Signature(new TextEncoder().encode("<Error>AccessDenied</Error>"))).toBe(false);
    expect(hasHdf5Signature(new Uint8Array(0))).toBe(false);
  });

  it("routes transport garbage to a cause-naming error before h5wasm", async () => {
    await expect(openGranule(new TextEncoder().encode("not a granule"))).rejects.toThrow(
      /HDF5 signature/,
    );
  });

  it("bytes with the signature but no HDF5 structure fail loudly too", async () => {
    // A truncated download: the magic is there, the file is not. The HDF5 C
    // library prints the expected failure through console.error; silence
    // what can be silenced (one stack escapes through a channel bound at
    // WASM init).
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(openGranule(GRANULE_BYTES.subarray(0, 512))).rejects.toThrow(
        /do not parse as HDF5/,
      );
    } finally {
      error.mockRestore();
    }
  });
});

describe("granule surface errors", () => {
  it("a missing variable names itself", async () => {
    await withGranule((granule) => {
      expect(() => granule.variable("nope")).toThrow(/no variable nope/);
    });
  });

  it("a missing attribute names variable and attribute", async () => {
    await withGranule((granule) => {
      expect(() => granule.variable("AOD").attribute("nope")).toThrow(/AOD has no attribute nope/);
    });
  });
});

function rangeServingFetch(
  fileBytes: Uint8Array,
  { honorRange = true }: { honorRange?: boolean } = {},
): { fetch: TransportFetch; ranges: string[] } {
  const ranges: string[] = [];
  const fetch: TransportFetch = async (_url, init) => {
    const rangeHeader = init?.headers?.["range"];
    if (honorRange && rangeHeader !== undefined) {
      ranges.push(rangeHeader);
      const match = /^bytes=(\d+)-(\d+)$/.exec(rangeHeader);
      if (match === null) {
        throw new Error(`unexpected Range header: ${rangeHeader}`);
      }
      const start = Number.parseInt(match[1]!, 10);
      const end = Math.min(Number.parseInt(match[2]!, 10), fileBytes.byteLength - 1);
      const slice = fileBytes.slice(start, end + 1);
      return {
        status: 206,
        headers: new Headers({
          "content-range": `bytes ${start}-${end}/${fileBytes.byteLength}`,
        }),
        arrayBuffer: async () => slice.buffer as ArrayBuffer,
      };
    }
    ranges.push("FULL");
    const copy = fileBytes.slice();
    return {
      status: 200,
      headers: new Headers(),
      arrayBuffer: async () => copy.buffer as ArrayBuffer,
    };
  };
  return { fetch, ranges };
}

function bytesRangeReader(fileBytes: Uint8Array): RangeReader {
  return async (start, endInclusive) => {
    const end = Math.min(endInclusive, fileBytes.byteLength - 1);
    return {
      bytes: fileBytes.subarray(start, end + 1),
      totalSize: fileBytes.byteLength,
      fullFile: false,
    };
  };
}

describe("HTTP byte-range HDF5 chunk reader", () => {
  it("matches netCDF4 bit-for-bit on synthetic-abi.nc while transferring only touched chunks", async () => {
    const product = PRODUCTS["goes18-aod"];
    const expected = expectedSamples(product.maxQuality);
    const wire = rangeServingFetch(GRANULE_BYTES);
    const stats = new DownloadCounters();

    const { samples } = await sampleGranule(
      "https://noaa-goes18.s3.amazonaws.com/synthetic-abi.nc",
      product,
      SITES,
      INDICES,
      stats,
      { fetch: wire.fetch, sleep: noSleep },
    );

    expect(Object.keys(samples).sort()).toEqual(Object.keys(expected).sort());
    for (const [slug, sample] of Object.entries(expected)) {
      expect(samples[slug].value).toBe(sample.value);
      expect(samples[slug].quality).toBe(sample.quality);
    }
    // Only the header prefix + DQF B-tree + chunk 0 of AOD & DQF were fetched —
    // well under 25% of the 616 KB file.
    expect(wire.ranges.every((range) => range.startsWith("bytes="))).toBe(true);
    expect(stats.responseBytes).toBeLessThan(GRANULE_BYTES.byteLength * 0.25);
  });

  it("reads pixels from deep row chunks bit-identically to h5wasm", async () => {
    const deepCoords: SiteIndices = {
      row300: [300, 123],
      row450: [450, 411],
      edge: [511, 511],
    };
    const deepSites: GoesSite[] = Object.keys(deepCoords).map((slug) => ({
      slug,
      name: slug,
      latitude: 0,
      longitude: 0,
    }));
    const product = PRODUCTS["goes18-aod"];

    const h5Result = await withGranule((granule) =>
      sampleSites(granule, product, deepSites, deepCoords),
    );
    const wire = rangeServingFetch(GRANULE_BYTES);
    const stats = new DownloadCounters();
    const rangedResult = await sampleGranule(
      "https://noaa-goes18.s3.amazonaws.com/synthetic-abi.nc",
      product,
      deepSites,
      deepCoords,
      stats,
      { fetch: wire.fetch, sleep: noSleep },
    );

    expect(rangedResult.samples).toEqual(h5Result.samples);
    for (const [slug, sample] of Object.entries(h5Result.samples)) {
      expect(rangedResult.samples[slug]!.value).toBe(sample.value);
      expect(rangedResult.samples[slug]!.quality).toBe(sample.quality);
    }
    expect(stats.responseBytes).toBeLessThan(GRANULE_BYTES.byteLength * 0.45);
  });

  it("matches h5wasm when the origin ignores Range and returns 200 full-file", async () => {
    const product = PRODUCTS["goes18-aod"];
    const expected = expectedSamples(product.maxQuality);
    const wire = rangeServingFetch(GRANULE_BYTES, { honorRange: false });
    const stats = new DownloadCounters();

    const { samples } = await sampleGranule(
      "https://noaa-goes18.s3.amazonaws.com/synthetic-abi.nc",
      product,
      SITES,
      INDICES,
      stats,
      { fetch: wire.fetch, sleep: noSleep },
    );

    expect(samples).toEqual(expected);
    // Single HTTP round-trip: never re-fetches after a 200 full-file reply.
    expect(stats.requests).toBe(1);
  });

  it("reads 1-D x/y coordinate axes and projection attributes on a dense-group HDF5 granule", async () => {
    await h5wasm.ready;
    const tempDir = mkdtempSync(join(tmpdir(), "goes-dense-"));
    try {
      const path = join(tempDir, "dense.nc");
      const file = new h5wasm.File(path, "w");
      // Create > 10 datasets in the root group so libhdf5 switches root links
      // from compact OHDR messages to dense FRHP + BTHD v2 B-tree storage.
      for (let index = 0; index < 12; index += 1) {
        file.create_dataset({
          name: `pad_${index}`,
          data: new Int16Array([index]),
          shape: [1],
        });
      }
      const proj = file.create_dataset({
        name: "goes_imager_projection",
        data: new Int32Array([0]),
        shape: [1],
      });
      proj.create_attribute("perspective_point_height", 35786023.0, [], "<d");
      proj.create_attribute("semi_major_axis", 6378137.0, [], "<d");
      proj.create_attribute("semi_minor_axis", 6356752.31414, [], "<d");
      proj.create_attribute("longitude_of_projection_origin", -137.0, [], "<d");
      // Add > 10 attributes on goes_imager_projection to also exercise dense attributes.
      for (let index = 0; index < 10; index += 1) {
        proj.create_attribute(`extra_attr_${index}`, index, [], "<i");
      }

      const xAxis = new Int16Array([0, 1, 2, 3]);
      const xDs = file.create_dataset({ name: "x", data: xAxis, shape: [4] });
      xDs.create_attribute("scale_factor", 5.6e-5, [], "<f");
      xDs.create_attribute("add_offset", -0.151844, [], "<f");

      const yAxis = new Int16Array([0, 1, 2, 3]);
      const yDs = file.create_dataset({ name: "y", data: yAxis, shape: [4] });
      yDs.create_attribute("scale_factor", -5.6e-5, [], "<f");
      yDs.create_attribute("add_offset", 0.151844, [], "<f");

      file.close();
      const bytes = new Uint8Array(readFileSync(path));

      const opened = await openRangedGranule(bytesRangeReader(bytes));
      expect(opened.granule).not.toBeNull();
      expect(await opened.granule!.prepareNavigation()).toBe(true);

      const h5 = await openGranule(bytes);
      try {
        expect(
          opened.granule!.variable("goes_imager_projection").attribute("semi_major_axis"),
        ).toBe(h5.variable("goes_imager_projection").attribute("semi_major_axis"));
        expect(Array.from(opened.granule!.variable("x").values())).toEqual(
          Array.from(h5.variable("x").values()),
        );
        expect(Array.from(opened.granule!.variable("y").values())).toEqual(
          Array.from(h5.variable("y").values()),
        );
      } finally {
        h5.close();
      }
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("finds the rightmost chunk in a multi-level v1 HDF5 chunk B-tree (inclusive upper key)", async () => {
    await h5wasm.ready;
    const tempDir = mkdtempSync(join(tmpdir(), "goes-btree-rightmost-"));
    try {
      const path = join(tempDir, "multi-level.nc");
      const file = new h5wasm.File(path, "w");
      // 32 x 32 chunks (1024 chunks total) forces HDF5 v1 chunk B-tree
      // (default K=32 -> max 64 entries/node) to split into nodeLevel >= 1.
      const rows = 64;
      const cols = 64;
      const aod = new Uint16Array(rows * cols);
      const dqf = new Uint8Array(rows * cols);
      for (let i = 0; i < rows * cols; i += 1) {
        aod[i] = (i % 500) + 1;
        dqf[i] = 0;
      }
      const aodDs = file.create_dataset({
        name: "AOD",
        data: aod,
        shape: [rows, cols],
        chunks: [2, 2],
        compression: "gzip",
        compression_opts: 1,
      });
      aodDs.create_attribute("_FillValue", 65535, [], "<H");
      aodDs.create_attribute("scale_factor", 0.01, [], "<f");
      aodDs.create_attribute("add_offset", 0, [], "<f");
      const dqfDs = file.create_dataset({
        name: "DQF",
        data: dqf,
        shape: [rows, cols],
        chunks: [2, 2],
        compression: "gzip",
        compression_opts: 1,
      });
      dqfDs.create_attribute("_FillValue", 255, [], "<B");
      file.close();
      const bytes = new Uint8Array(readFileSync(path));

      const opened = await openRangedGranule(bytesRangeReader(bytes));
      expect(opened.granule).not.toBeNull();
      // Target the very last chunk [62, 62] (pixel [63, 63]), which sits on
      // the rightmost child's inclusive upper boundary key.
      const coords: Array<readonly [number, number]> = [
        [0, 0],
        [31, 31],
        [63, 63],
      ];
      expect(await opened.granule!.preparePixels(["AOD", "DQF"], coords)).toBe(true);
      const h5 = await openGranule(bytes);
      try {
        for (const [r, c] of coords) {
          expect(opened.granule!.variable("AOD").pixel(r, c)).toBe(h5.variable("AOD").pixel(r, c));
          expect(opened.granule!.variable("DQF").pixel(r, c)).toBe(h5.variable("DQF").pixel(r, c));
        }
      } finally {
        h5.close();
      }
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
