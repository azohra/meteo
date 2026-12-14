import { decodeJ2k, decodeJ2kRegion, parseCodestream } from "@azohra/meteo.j2k";
import type { J2kRegionDecodeResult } from "@azohra/meteo.j2k";
import type { DecodeJ2k, DecodeJ2kSampledSync, J2kScaling } from "./decode.js";

/**
 * Region-decodes a JPEG 2000 codestream at the requested coded indexes only
 * and applies GRIB scaling. Pure TypeScript (browser-safe) and carries every
 * bit depth, including 20-bit RAQDPS and 24-bit JasPer fields.
 */
export function decodeSampledRegion(
  codestream: Uint8Array,
  scaling: J2kScaling,
  indices: ArrayLike<number>,
): Float64Array {
  let region: J2kRegionDecodeResult;
  try {
    region = decodeJ2kRegion(codestream, indices);
  } catch (error) {
    if (error instanceof RangeError) {
      const header = parseCodestream(codestream);
      const samples = header.width * header.height;
      if (samples !== scaling.expectedCount) {
        throw new Error(
          `GRIB JPEG 2000 codestream decodes to ${samples} samples but section 5 declares ${scaling.expectedCount}`,
        );
      }
    }
    throw error;
  }
  const samples = region.width * region.height;
  if (samples !== scaling.expectedCount) {
    throw new Error(
      `GRIB JPEG 2000 codestream decodes to ${samples} samples but section 5 declares ${scaling.expectedCount}`,
    );
  }
  const out = new Float64Array(indices.length);
  for (let i = 0; i < indices.length; i++) {
    out[i] =
      (region.values[i]! * scaling.binaryScale + scaling.referenceValue) * scaling.decimalScale;
  }
  return out;
}

/** Browser-safe, pure-TypeScript DecodeJ2k backed by @azohra/meteo.j2k. */
export function createPureJ2kDecoder(): DecodeJ2k {
  return (codestream) => decodeJ2k(codestream);
}

/** Browser-safe, pure-TypeScript sampled JPEG 2000 decoder backed by
 * @azohra/meteo.j2k's region decoder. Drop into sampleFieldValues or
 * sampleFieldValuesAsync. */
export function createPureJ2kSampledDecoder(): DecodeJ2kSampledSync {
  return (codestream, scaling, indices) => decodeSampledRegion(codestream, scaling, indices);
}
