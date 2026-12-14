import { allOnes, BitReader, float32be, i16sm, u8, u16, u32 } from "./bytes.js";
import type { GribField } from "./message.js";

/** Default in-band missing value for decoded arrays. */
export const ECCODES_MISSING_VALUE = 9999;

/** What a JPEG 2000 codestream decodes to: the raw integer samples of the
 * single component, in codestream order; the caller applies GRIB scaling. */
export interface J2kSamples {
  values: Int32Array | Uint16Array | Int16Array;
  bitsPerSample: number;
  isSigned: boolean;
  componentCount: number;
}

/** An injected JPEG 2000 codestream decoder. */
export type DecodeJ2k = (codestream: Uint8Array) => J2kSamples;

/** A DecodeJ2k that may return a promise (e.g. a worker pool's decode). */
export type DecodeJ2kAsync = (codestream: Uint8Array) => J2kSamples | Promise<J2kSamples>;

/**
 * The GRIB scaling of a DRT 5.40 field, precomputed as exact-double
 * coefficients so a remote decoder applies exactly
 * `(sample * binaryScale + referenceValue) * decimalScale`.
 */
export interface J2kScaling {
  referenceValue: number;
  binaryScale: number;
  decimalScale: number;
  /** Section 5's coded-value count; any other decode length is corrupt. */
  expectedCount: number;
}

/**
 * Synchronous sampled JPEG 2000 decode: decodes the codestream and returns
 * the GRIB-scaled values at `indices` (coded-value indexes) only.
 */
export type DecodeJ2kSampledSync = (
  codestream: Uint8Array,
  scaling: J2kScaling,
  indices: Uint32Array,
) => Float64Array;

/**
 * An injected sampled JPEG 2000 decode: decodes the codestream and returns
 * the GRIB-scaled values at `indices` (coded-value indexes) only, never
 * materializing the full grid on this side of the seam.
 */
export type DecodeJ2kSampled = (
  codestream: Uint8Array,
  scaling: J2kScaling,
  indices: Uint32Array,
) => Float64Array | Promise<Float64Array>;

interface DecodeOptionsFor<Decoder> {
  /** Required for DRT 5.40 fields; unused otherwise. */
  decodeJ2k?: Decoder;
  /** In-band substitute for missing points (default 9999). */
  missingValue?: number;
}

export type DecodeOptions = DecodeOptionsFor<DecodeJ2k>;

export type DecodeOptionsAsync = DecodeOptionsFor<DecodeJ2kAsync>;

export interface DecodedField {
  /** Full-grid values in storage order, missing points substituted. */
  values: Float64Array;
  missingCount: number;
  missingValue: number;
  /** Per-point missing mask (1 = missing), present only when any point is. */
  missingMask: Uint8Array | undefined;
}

/** Iterated multiply/divide power — deliberately not Math.pow; decoded
 * values depend on its exact rounding. */
export function codesPower(s: number, n: number): number {
  let divisor = 1.0;
  if (s === 0) return 1.0;
  if (s === 1) return n;
  while (s < 0) {
    divisor /= n;
    s++;
  }
  while (s > 0) {
    divisor *= n;
    s--;
  }
  return divisor;
}

interface PackingHeader {
  referenceValue: number;
  binaryScaleFactor: number;
  decimalScaleFactor: number;
  bitsPerValue: number;
}

function packingHeader(section5: Uint8Array): PackingHeader {
  return {
    referenceValue: float32be(section5, 11),
    binaryScaleFactor: i16sm(section5, 15),
    decimalScaleFactor: i16sm(section5, 17),
    bitsPerValue: u8(section5, 19),
  };
}

/** The packing header's scale factors as the exact-double coefficients
 * every decode loop applies:
 * `(X * binaryScale + referenceValue) * decimalScale`. */
function scalingFromHeader(header: PackingHeader): {
  referenceValue: number;
  binaryScale: number;
  decimalScale: number;
} {
  return {
    referenceValue: header.referenceValue,
    binaryScale: codesPower(header.binaryScaleFactor, 2),
    decimalScale: codesPower(-header.decimalScaleFactor, 10),
  };
}

function unpackSimple(section5: Uint8Array, section7: Uint8Array, count: number): Float64Array {
  const header = packingHeader(section5);
  const { referenceValue, binaryScale, decimalScale } = scalingFromHeader(header);
  const bitsPerValue = header.bitsPerValue;
  const values = new Float64Array(count);
  if (bitsPerValue === 0) {
    values.fill(referenceValue);
    return values;
  }
  const reader = new BitReader(section7, 5 * 8);
  for (let i = 0; i < count; i++) {
    values[i] = (reader.read(bitsPerValue) * binaryScale + referenceValue) * decimalScale;
  }
  return values;
}

interface ComplexHeader {
  packing: PackingHeader;
  drt: number;
  groupSplitting: number;
  missingManagement: number;
  numberOfGroups: number;
  referenceForGroupWidths: number;
  bitsForGroupWidths: number;
  referenceForGroupLengths: number;
  lengthIncrement: number;
  trueLengthOfLastGroup: number;
  bitsForScaledGroupLengths: number;
  order: number;
  extraOctets: number;
}

function parseComplexHeader(section5: Uint8Array): ComplexHeader {
  const packing = packingHeader(section5);
  const drt = u16(section5, 9);
  const groupSplitting = u8(section5, 21);
  const missingManagement = u8(section5, 22);
  const numberOfGroups = u32(section5, 31);
  const referenceForGroupWidths = u8(section5, 35);
  const bitsForGroupWidths = u8(section5, 36);
  const referenceForGroupLengths = u32(section5, 37);
  const lengthIncrement = u8(section5, 41);
  const trueLengthOfLastGroup = u32(section5, 42);
  const bitsForScaledGroupLengths = u8(section5, 46);
  const order = drt === 3 ? u8(section5, 47) : 0;
  const extraOctets = drt === 3 ? u8(section5, 48) : 0;

  if (numberOfGroups > 0) {
    if (groupSplitting !== 1) {
      throw new Error(
        `GRIB complex packing group-splitting method ${groupSplitting} is not supported (general splitting only)`,
      );
    }
    if (missingManagement > 2) {
      throw new Error(
        `GRIB complex packing missing-value management ${missingManagement} is not supported`,
      );
    }
    if (drt === 3 && order !== 1 && order !== 2) {
      throw new Error(`GRIB spatial differencing order ${order} is not supported (1 or 2)`);
    }
  }

  return {
    packing,
    drt,
    groupSplitting,
    missingManagement,
    numberOfGroups,
    referenceForGroupWidths,
    bitsForGroupWidths,
    referenceForGroupLengths,
    lengthIncrement,
    trueLengthOfLastGroup,
    bitsForScaledGroupLengths,
    order,
    extraOctets,
  };
}

interface ComplexReaders {
  refReader: BitReader;
  widthReader: BitReader;
  lengthReader: BitReader;
  valueReader: BitReader;
  extra0: number;
  extra1: number;
  bias: number;
}

function openComplexReaders(h: ComplexHeader, section7: Uint8Array): ComplexReaders {
  const payload = section7.subarray(5);
  const extrasBits = h.drt === 3 ? (h.order + 1) * h.extraOctets * 8 : 0;
  const refsEndBits = extrasBits + h.numberOfGroups * h.packing.bitsPerValue;
  const widthsStart = Math.ceil(refsEndBits / 8) * 8;
  const lengthsStart = widthsStart + Math.ceil((h.numberOfGroups * h.bitsForGroupWidths) / 8) * 8;
  const valuesStart =
    lengthsStart + Math.ceil((h.numberOfGroups * h.bitsForScaledGroupLengths) / 8) * 8;

  let extra0 = 0;
  let extra1 = 0;
  let bias = 0;
  if (h.drt === 3) {
    const descriptorReader = new BitReader(payload, 0);
    extra0 = descriptorReader.read(h.extraOctets * 8);
    if (h.order === 2) extra1 = descriptorReader.read(h.extraOctets * 8);
    bias = descriptorReader.readSigned(h.extraOctets * 8);
  }

  return {
    refReader: new BitReader(payload, extrasBits),
    widthReader: new BitReader(payload, widthsStart),
    lengthReader: new BitReader(payload, lengthsStart),
    valueReader: new BitReader(payload, valuesStart),
    extra0,
    extra1,
    bias,
  };
}

function unpackComplex(
  section5: Uint8Array,
  section7: Uint8Array,
  count: number,
  missingValue: number,
): { values: Float64Array; codedMissing: Uint8Array | undefined; missingCount: number } {
  const h = parseComplexHeader(section5);
  const { referenceValue, binaryScale, decimalScale } = scalingFromHeader(h.packing);
  const values = new Float64Array(count);

  if (h.numberOfGroups === 0) {
    values.fill(referenceValue);
    return { values, codedMissing: undefined, missingCount: 0 };
  }

  const { refReader, widthReader, lengthReader, valueReader, extra0, extra1, bias } =
    openComplexReaders(h, section7);
  const bitsPerValue = h.packing.bitsPerValue;
  const numberOfGroups = h.numberOfGroups;

  let vcount = 0;

  if (h.missingManagement === 0) {
    if (h.drt === 2) {
      for (let group = 0; group < numberOfGroups; group++) {
        const groupRef = refReader.read(bitsPerValue);
        const width = widthReader.read(h.bitsForGroupWidths) + h.referenceForGroupWidths;
        let length =
          lengthReader.read(h.bitsForScaledGroupLengths) * h.lengthIncrement +
          h.referenceForGroupLengths;
        if (group === numberOfGroups - 1) length = h.trueLengthOfLastGroup;
        const groupEnd = vcount + length;
        if (groupEnd > count) {
          throw new Error(
            `GRIB complex packing groups cover ${groupEnd}+ points but section 5 declares ${count}`,
          );
        }
        if (width === 0) {
          values.fill((groupRef * binaryScale + referenceValue) * decimalScale, vcount, groupEnd);
        } else {
          for (let i = vcount; i < groupEnd; i++) {
            values[i] =
              ((groupRef + valueReader.read(width)) * binaryScale + referenceValue) * decimalScale;
          }
        }
        vcount = groupEnd;
      }
    } else if (h.order === 1) {
      let last = extra0;
      for (let group = 0; group < numberOfGroups; group++) {
        const groupRef = refReader.read(bitsPerValue);
        const width = widthReader.read(h.bitsForGroupWidths) + h.referenceForGroupWidths;
        let length =
          lengthReader.read(h.bitsForScaledGroupLengths) * h.lengthIncrement +
          h.referenceForGroupLengths;
        if (group === numberOfGroups - 1) length = h.trueLengthOfLastGroup;
        const groupEnd = vcount + length;
        if (groupEnd > count) {
          throw new Error(
            `GRIB complex packing groups cover ${groupEnd}+ points but section 5 declares ${count}`,
          );
        }
        let i = vcount;
        if (i === 0 && i < groupEnd) {
          if (width > 0) valueReader.read(width);
          last = extra0;
          values[0] = (last * binaryScale + referenceValue) * decimalScale;
          i = 1;
        }
        const base = groupRef + bias;
        if (width === 0) {
          for (; i < groupEnd; i++) {
            last += base;
            values[i] = (last * binaryScale + referenceValue) * decimalScale;
          }
        } else {
          for (; i < groupEnd; i++) {
            last += base + valueReader.read(width);
            values[i] = (last * binaryScale + referenceValue) * decimalScale;
          }
        }
        vcount = groupEnd;
      }
    } else {
      let penultimate = extra0;
      let last = extra1;
      for (let group = 0; group < numberOfGroups; group++) {
        const groupRef = refReader.read(bitsPerValue);
        const width = widthReader.read(h.bitsForGroupWidths) + h.referenceForGroupWidths;
        let length =
          lengthReader.read(h.bitsForScaledGroupLengths) * h.lengthIncrement +
          h.referenceForGroupLengths;
        if (group === numberOfGroups - 1) length = h.trueLengthOfLastGroup;
        const groupEnd = vcount + length;
        if (groupEnd > count) {
          throw new Error(
            `GRIB complex packing groups cover ${groupEnd}+ points but section 5 declares ${count}`,
          );
        }
        let i = vcount;
        if (i === 0 && i < groupEnd) {
          if (width > 0) valueReader.read(width);
          penultimate = extra0;
          values[0] = (penultimate * binaryScale + referenceValue) * decimalScale;
          i = 1;
        }
        if (i === 1 && i < groupEnd) {
          if (width > 0) valueReader.read(width);
          last = extra1;
          values[1] = (last * binaryScale + referenceValue) * decimalScale;
          i = 2;
        }
        const base = groupRef + bias;
        if (width === 0) {
          for (; i < groupEnd; i++) {
            const cur = base + last + last - penultimate;
            penultimate = last;
            last = cur;
            values[i] = (cur * binaryScale + referenceValue) * decimalScale;
          }
        } else {
          for (; i < groupEnd; i++) {
            const cur = base + valueReader.read(width) + last + last - penultimate;
            penultimate = last;
            last = cur;
            values[i] = (cur * binaryScale + referenceValue) * decimalScale;
          }
        }
        vcount = groupEnd;
      }
    }

    if (vcount !== count) {
      throw new Error(
        `GRIB complex packing groups cover ${vcount} points but section 5 declares ${count}`,
      );
    }
    return { values, codedMissing: undefined, missingCount: 0 };
  }

  // missingManagement === 1 (primary) or 2 (primary + secondary).
  const isSecondary = h.missingManagement === 2;
  const groupRefMaxn = allOnes(bitsPerValue);
  let codedMissing: Uint8Array | undefined;
  let missingCount = 0;
  let seenNonMissing = 0;
  let penultimate = extra0;
  let last = h.order === 1 ? extra0 : extra1;

  const emitPresent = (idx: number, stored: number): void => {
    let cur: number;
    if (h.drt === 2) {
      cur = stored;
    } else if (seenNonMissing === 0) {
      cur = extra0;
      if (h.order === 1) last = cur;
      else penultimate = cur;
      seenNonMissing = 1;
    } else if (h.order === 2 && seenNonMissing === 1) {
      cur = extra1;
      last = cur;
      seenNonMissing = 2;
    } else if (h.order === 1) {
      cur = stored + last + bias;
      last = cur;
    } else {
      cur = stored + bias + last + last - penultimate;
      penultimate = last;
      last = cur;
    }
    values[idx] = (cur * binaryScale + referenceValue) * decimalScale;
  };

  for (let group = 0; group < numberOfGroups; group++) {
    const groupRef = refReader.read(bitsPerValue);
    const width = widthReader.read(h.bitsForGroupWidths) + h.referenceForGroupWidths;
    let length =
      lengthReader.read(h.bitsForScaledGroupLengths) * h.lengthIncrement +
      h.referenceForGroupLengths;
    if (group === numberOfGroups - 1) length = h.trueLengthOfLastGroup;
    const groupEnd = vcount + length;
    if (groupEnd > count) {
      throw new Error(
        `GRIB complex packing groups cover ${groupEnd}+ points but section 5 declares ${count}`,
      );
    }

    if (width === 0) {
      const missing = groupRef === groupRefMaxn || (isSecondary && groupRef === groupRefMaxn - 1);
      if (missing) {
        codedMissing ??= new Uint8Array(count);
        values.fill(missingValue, vcount, groupEnd);
        codedMissing.fill(1, vcount, groupEnd);
        missingCount += length;
      } else {
        for (let i = vcount; i < groupEnd; i++) emitPresent(i, groupRef);
      }
    } else {
      const maxn = allOnes(width);
      for (let i = vcount; i < groupEnd; i++) {
        const raw = valueReader.read(width);
        if (raw === maxn || (isSecondary && raw === maxn - 1)) {
          codedMissing ??= new Uint8Array(count);
          values[i] = missingValue;
          codedMissing[i] = 1;
          missingCount += 1;
        } else {
          emitPresent(i, groupRef + raw);
        }
      }
    }
    vcount = groupEnd;
  }

  if (vcount !== count) {
    throw new Error(
      `GRIB complex packing groups cover ${vcount} points but section 5 declares ${count}`,
    );
  }
  return { values, codedMissing, missingCount };
}

function jpeg2000Payload(
  header: PackingHeader,
  section7: Uint8Array,
):
  | { constantValue: number; codestream?: undefined }
  | { constantValue?: undefined; codestream: Uint8Array } {
  if (header.bitsPerValue === 0) {
    return { constantValue: header.referenceValue };
  }
  return { codestream: section7.subarray(5) };
}

function validateJ2kSamples(scaling: J2kScaling, decoded: J2kSamples): void {
  if (decoded.componentCount !== 1) {
    throw new Error(
      `GRIB JPEG 2000 codestream decoded to ${decoded.componentCount} components, expected 1`,
    );
  }
  if (decoded.values.length !== scaling.expectedCount) {
    throw new Error(
      `GRIB JPEG 2000 codestream decoded to ${decoded.values.length} samples but section 5 declares ${scaling.expectedCount}`,
    );
  }
}

function scaleJpeg2000(scaling: J2kScaling, decoded: J2kSamples): Float64Array {
  validateJ2kSamples(scaling, decoded);
  const values = new Float64Array(scaling.expectedCount);
  for (let i = 0; i < values.length; i++) {
    values[i] =
      (decoded.values[i]! * scaling.binaryScale + scaling.referenceValue) * scaling.decimalScale;
  }
  return values;
}

const NO_DECODER_MESSAGE =
  "GRIB field is JPEG 2000 packed (DRT 5.40) and no DecodeJ2k was injected; " +
  "wire createPureJ2kDecoder() / createPureJ2kSampledDecoder() from @azohra/meteo.grib, " +
  "or in Node, createNodeJ2kDecoder() / createNodeJ2kDecoderPool() from @azohra/meteo.grib/j2k-node";

function requireDecoder<Decoder>(decodeJ2k: Decoder | undefined): Decoder {
  if (decodeJ2k === undefined) throw new Error(NO_DECODER_MESSAGE);
  return decodeJ2k;
}

/** GRIB2 bitmap indicator (section 6, octet 6); 255 means no bitmap. */
function bitmapIndicatorOf(field: GribField): number {
  return field.section6 === undefined ? 255 : u8(field.section6, 5);
}

function requireFullCoverage(codedCount: number, gridPoints: number): void {
  if (codedCount !== gridPoints) {
    throw new Error(
      `GRIB field has no bitmap but codes ${codedCount} of ${gridPoints} grid points`,
    );
  }
}

function fieldLayout(field: GribField): { codedCount: number; drt: number; gridPoints: number } {
  const section5 = field.section5;
  if (u8(section5, 4) !== 5) {
    throw new Error(`expected GRIB section 5, got section ${u8(section5, 4)}`);
  }
  return {
    codedCount: u32(section5, 5),
    drt: u16(section5, 9),
    gridPoints: u32(field.section3, 6),
  };
}

function unsupportedTemplate(drt: number): Error {
  return new Error(
    `GRIB data representation template 5.${drt} is not supported (5.0, 5.2, 5.3, 5.40)`,
  );
}

/** A DRT 5.40 field waiting on a codestream decoder: hand `codestream` to
 * one, then resolve the coded values via scaleJpeg2000 with `scaling`. */
interface J2kJob {
  codestream: Uint8Array;
  scaling: J2kScaling;
}

type UnpackedField =
  | {
      gridPoints: number;
      coded: Float64Array;
      codedMissing: Uint8Array | undefined;
      codedMissingCount: number;
      j2k?: undefined;
    }
  | {
      gridPoints: number;
      j2k: J2kJob;
      coded?: undefined;
      codedMissing?: undefined;
      codedMissingCount?: undefined;
    };

/**
 * The one decode core: unpacks every template in place except a DRT 5.40
 * codestream, which comes back as a J2kJob so the sync and async entry
 * points differ only in how they run the injected decoder.
 */
function unpackField(field: GribField, missingValue: number): UnpackedField {
  const { codedCount, drt, gridPoints } = fieldLayout(field);
  const section5 = field.section5;
  switch (drt) {
    case 0:
      return {
        gridPoints,
        coded: unpackSimple(section5, field.section7, codedCount),
        codedMissing: undefined,
        codedMissingCount: 0,
      };
    case 2:
    case 3: {
      const { values, codedMissing, missingCount } = unpackComplex(
        section5,
        field.section7,
        codedCount,
        missingValue,
      );
      return { gridPoints, coded: values, codedMissing, codedMissingCount: missingCount };
    }
    case 40: {
      const header = packingHeader(section5);
      const payload = jpeg2000Payload(header, field.section7);
      if (payload.constantValue !== undefined) {
        const coded = new Float64Array(codedCount);
        coded.fill(payload.constantValue);
        return { gridPoints, coded, codedMissing: undefined, codedMissingCount: 0 };
      }
      return {
        gridPoints,
        j2k: {
          codestream: payload.codestream,
          scaling: { ...scalingFromHeader(header), expectedCount: codedCount },
        },
      };
    }
    default:
      throw unsupportedTemplate(drt);
  }
}

/**
 * Decodes one field's values to the full grid, expanding any section 6
 * bitmap with `missingValue` substituted.
 */
export function decodeFieldValues(field: GribField, options: DecodeOptions = {}): DecodedField {
  const missingValue = options.missingValue ?? ECCODES_MISSING_VALUE;
  const unpacked = unpackField(field, missingValue);
  const coded =
    unpacked.j2k === undefined
      ? unpacked.coded
      : scaleJpeg2000(
          unpacked.j2k.scaling,
          requireDecoder(options.decodeJ2k)(unpacked.j2k.codestream),
        );
  return assembleField(
    field,
    unpacked.gridPoints,
    coded,
    unpacked.codedMissing,
    unpacked.codedMissingCount ?? 0,
    missingValue,
  );
}

/**
 * decodeFieldValues with an async-friendly JPEG 2000 seam: identical
 * arithmetic and results, but DRT 5.40 codestreams may be decoded by a
 * promise-returning DecodeJ2kAsync.
 */
export async function decodeFieldValuesAsync(
  field: GribField,
  options: DecodeOptionsAsync = {},
): Promise<DecodedField> {
  const missingValue = options.missingValue ?? ECCODES_MISSING_VALUE;
  const unpacked = unpackField(field, missingValue);
  const coded =
    unpacked.j2k === undefined
      ? unpacked.coded
      : scaleJpeg2000(
          unpacked.j2k.scaling,
          await requireDecoder(options.decodeJ2k)(unpacked.j2k.codestream),
        );
  return assembleField(
    field,
    unpacked.gridPoints,
    coded,
    unpacked.codedMissing,
    unpacked.codedMissingCount ?? 0,
    missingValue,
  );
}

/** What sampleFieldValues / sampleFieldValuesAsync return: the decoded
 * values at the requested full-grid indexes. */
export interface SampledFieldValues {
  /** One value per requested index, in request order. */
  values: Float64Array;
  /** 1 where the sampled point is missing; present only when any is. */
  missingMask: Uint8Array | undefined;
}

export interface SampleOptions extends DecodeOptions {
  /** Sampled fast path for DRT 5.40 fields (with or without a bitmap): only
   * the requested present coded points are decoded. */
  decodeJ2kSampled?: DecodeJ2kSampledSync;
}

export interface SampleOptionsAsync extends DecodeOptionsAsync {
  /** Sampled fast path for DRT 5.40 fields (with or without a bitmap): only
   * the requested present coded points come back across the seam. Absent,
   * the field decodes via decodeJ2k and gathers here — identical values
   * either way. */
  decodeJ2kSampled?: DecodeJ2kSampled;
}

const POP8 = new Uint8Array(256);
for (let i = 1; i < 256; i++) {
  POP8[i] = POP8[i >> 1]! + (i & 1);
}

function requireBitmapLength(bitmap: Uint8Array, gridPoints: number): void {
  const required = 6 + Math.ceil(gridPoints / 8);
  if (bitmap.length < required) {
    throw new Error(
      `GRIB section 6 bitmap is ${bitmap.length} bytes, expected at least ${required} for ${gridPoints} points`,
    );
  }
}

interface BitmapMapping {
  /** Coded-value indexes for the present requested points, sorted ascending. */
  codedIndices: Uint32Array;
  /** Output slot (in 0..indices.length - 1) for each entry in codedIndices. */
  outputSlots: Uint32Array;
  /** 1 where the requested point is bitmap-masked; undefined when none are. */
  missingMask: Uint8Array | undefined;
}

/**
 * Maps full-grid requested indexes through a section 6 bitmap in a single
 * 4-byte-unrolled popcount scan while verifying that the bitmap's total
 * present bit count equals `codedCount`.
 */
function bitmapMapIndices(
  bitmap: Uint8Array,
  gridPoints: number,
  codedCount: number,
  indices: ArrayLike<number>,
): BitmapMapping {
  requireBitmapLength(bitmap, gridPoints);

  const presentSlots: number[] = [];
  let missingMask: Uint8Array | undefined;
  let alreadySorted = true;
  let prevGrid = -1;

  for (let i = 0; i < indices.length; i++) {
    const g = indices[i]!;
    const present = (bitmap[6 + (g >>> 3)]! >>> (7 - (g & 7))) & 1;
    if (present === 0) {
      missingMask ??= new Uint8Array(indices.length);
      missingMask[i] = 1;
    } else {
      if (g < prevGrid) alreadySorted = false;
      prevGrid = g;
      presentSlots.push(i);
    }
  }

  if (!alreadySorted && presentSlots.length > 1) {
    presentSlots.sort((a, b) => indices[a]! - indices[b]!);
  }

  const presentCount = presentSlots.length;
  const codedIndices = new Uint32Array(presentCount);
  const outputSlots = new Uint32Array(presentCount);

  let rank = 0;
  let byteIdx = 0;
  let p = 0;

  while (p < presentCount) {
    const targetByte = indices[presentSlots[p]!]! >>> 3;
    const end4 = targetByte - 3;
    while (byteIdx < end4) {
      rank +=
        POP8[bitmap[6 + byteIdx]!]! +
        POP8[bitmap[7 + byteIdx]!]! +
        POP8[bitmap[8 + byteIdx]!]! +
        POP8[bitmap[9 + byteIdx]!]!;
      byteIdx += 4;
    }
    while (byteIdx < targetByte) {
      rank += POP8[bitmap[6 + byteIdx++]!]!;
    }
    const byteVal = bitmap[6 + targetByte]!;
    do {
      const slot = presentSlots[p]!;
      const bitOffset = indices[slot]! & 7;
      codedIndices[p] = rank + POP8[byteVal >>> (8 - bitOffset)]!;
      outputSlots[p] = slot;
      p++;
    } while (p < presentCount && indices[presentSlots[p]!]! >>> 3 === targetByte);
  }

  const fullBytes = gridPoints >>> 3;
  const end4 = fullBytes - 3;
  while (byteIdx < end4) {
    rank +=
      POP8[bitmap[6 + byteIdx]!]! +
      POP8[bitmap[7 + byteIdx]!]! +
      POP8[bitmap[8 + byteIdx]!]! +
      POP8[bitmap[9 + byteIdx]!]!;
    byteIdx += 4;
  }
  while (byteIdx < fullBytes) {
    rank += POP8[bitmap[6 + byteIdx++]!]!;
  }
  const remBits = gridPoints & 7;
  if (remBits > 0) {
    rank += POP8[bitmap[6 + fullBytes]! >>> (8 - remBits)]!;
  }

  if (rank > codedCount) {
    throw new Error(`GRIB bitmap marks more points present than the ${codedCount} coded values`);
  }
  if (rank < codedCount) {
    throw new Error(`GRIB bitmap marks ${rank} points present but ${codedCount} values are coded`);
  }

  return { codedIndices, outputSlots, missingMask };
}

function sortTargets(indices: ArrayLike<number>): {
  codedIndices: Uint32Array;
  outputSlots: Uint32Array | undefined;
} {
  const n = indices.length;
  let sorted = true;
  for (let i = 1; i < n; i++) {
    if (indices[i]! < indices[i - 1]!) {
      sorted = false;
      break;
    }
  }
  if (sorted) {
    return {
      codedIndices: indices instanceof Uint32Array ? indices : Uint32Array.from(indices),
      outputSlots: undefined,
    };
  }
  const order = Array.from({ length: n }, (_, i) => i);
  order.sort((a, b) => indices[a]! - indices[b]!);
  const codedIndices = new Uint32Array(n);
  const outputSlots = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    const slot = order[i]!;
    codedIndices[i] = indices[slot]!;
    outputSlots[i] = slot;
  }
  return { codedIndices, outputSlots };
}

function sampleSimple(
  section5: Uint8Array,
  section7: Uint8Array,
  codedCount: number,
  codedIndices: ArrayLike<number>,
  outputSlots: ArrayLike<number> | undefined,
  outValues: Float64Array,
): void {
  const header = packingHeader(section5);
  const { referenceValue, binaryScale, decimalScale } = scalingFromHeader(header);
  const bitsPerValue = header.bitsPerValue;

  if (bitsPerValue === 0) {
    if (outputSlots === undefined) {
      outValues.fill(referenceValue);
    } else {
      for (let i = 0; i < outputSlots.length; i++) {
        outValues[outputSlots[i]!] = referenceValue;
      }
    }
    return;
  }

  const dataStartBit = 5 * 8;
  const neededBits = dataStartBit + codedCount * bitsPerValue;
  if (neededBits > section7.length * 8) {
    throw new Error(
      `bit read past end of buffer (at bit ${dataStartBit}, want ${codedCount * bitsPerValue}, have ${section7.length * 8})`,
    );
  }
  if (codedIndices.length === 0) return;

  const reader = new BitReader(section7, dataStartBit);
  for (let i = 0; i < codedIndices.length; i++) {
    const codedIdx = codedIndices[i]!;
    reader.seek(dataStartBit + codedIdx * bitsPerValue);
    const val = (reader.read(bitsPerValue) * binaryScale + referenceValue) * decimalScale;
    outValues[outputSlots === undefined ? i : outputSlots[i]!] = val;
  }
}

/**
 * O(1)-memory streaming sampled decode for DRT 5.2 (no spatial differencing).
 * Expects `codedIndices` sorted ascending (duplicates allowed).
 */
function sampleComplexDrt2(
  h: ComplexHeader,
  section7: Uint8Array,
  count: number,
  codedIndices: Uint32Array,
  outputSlots: Uint32Array | undefined,
  outValues: Float64Array,
  missingValue: number,
  missingMask: Uint8Array | undefined,
): Uint8Array | undefined {
  const { referenceValue, binaryScale, decimalScale } = scalingFromHeader(h.packing);
  const { refReader, widthReader, lengthReader, valueReader } = openComplexReaders(h, section7);
  const bitsPerValue = h.packing.bitsPerValue;
  const numberOfGroups = h.numberOfGroups;
  const targetCount = codedIndices.length;
  const isSecondary = h.missingManagement === 2;
  const groupRefMaxn = allOnes(bitsPerValue);

  let nextTarget = 0;
  let targetCoded = codedIndices[0]!;
  let vcount = 0;

  for (let group = 0; group < numberOfGroups; group++) {
    const groupRef = refReader.read(bitsPerValue);
    const width = widthReader.read(h.bitsForGroupWidths) + h.referenceForGroupWidths;
    let length =
      lengthReader.read(h.bitsForScaledGroupLengths) * h.lengthIncrement +
      h.referenceForGroupLengths;
    if (group === numberOfGroups - 1) length = h.trueLengthOfLastGroup;
    const groupEnd = vcount + length;
    if (groupEnd > count) {
      throw new Error(
        `GRIB complex packing groups cover ${groupEnd}+ points but section 5 declares ${count}`,
      );
    }

    if (targetCoded >= groupEnd) {
      if (width > 0) valueReader.skip(length * width);
      vcount = groupEnd;
      continue;
    }

    if (width === 0) {
      const missing =
        h.missingManagement > 0 &&
        (groupRef === groupRefMaxn || (isSecondary && groupRef === groupRefMaxn - 1));
      const scaled = missing
        ? missingValue
        : (groupRef * binaryScale + referenceValue) * decimalScale;
      while (nextTarget < targetCount && codedIndices[nextTarget]! < groupEnd) {
        const slot = outputSlots === undefined ? nextTarget : outputSlots[nextTarget]!;
        outValues[slot] = scaled;
        if (missing) {
          missingMask ??= new Uint8Array(outValues.length);
          missingMask[slot] = 1;
        }
        nextTarget++;
      }
      targetCoded = nextTarget < targetCount ? codedIndices[nextTarget]! : count;
    } else {
      const maxn = allOnes(width);
      let cursor = vcount;
      while (nextTarget < targetCount && codedIndices[nextTarget]! < groupEnd) {
        const want = codedIndices[nextTarget]!;
        if (want > cursor) valueReader.skip((want - cursor) * width);
        const raw = valueReader.read(width);
        cursor = want + 1;
        const missing =
          h.missingManagement > 0 && (raw === maxn || (isSecondary && raw === maxn - 1));
        const scaled = missing
          ? missingValue
          : ((groupRef + raw) * binaryScale + referenceValue) * decimalScale;
        do {
          const slot = outputSlots === undefined ? nextTarget : outputSlots[nextTarget]!;
          outValues[slot] = scaled;
          if (missing) {
            missingMask ??= new Uint8Array(outValues.length);
            missingMask[slot] = 1;
          }
          nextTarget++;
        } while (nextTarget < targetCount && codedIndices[nextTarget] === want);
      }
      targetCoded = nextTarget < targetCount ? codedIndices[nextTarget]! : count;
      if (nextTarget === targetCount) {
        vcount = groupEnd;
        if (group === numberOfGroups - 1 && vcount !== count) {
          throw new Error(
            `GRIB complex packing groups cover ${vcount} points but section 5 declares ${count}`,
          );
        }
        return missingMask;
      }
      if (cursor < groupEnd) valueReader.skip((groupEnd - cursor) * width);
    }

    vcount = groupEnd;
    if (nextTarget === targetCount) {
      if (group === numberOfGroups - 1 && vcount !== count) {
        throw new Error(
          `GRIB complex packing groups cover ${vcount} points but section 5 declares ${count}`,
        );
      }
      return missingMask;
    }
  }

  if (vcount !== count) {
    throw new Error(
      `GRIB complex packing groups cover ${vcount} points but section 5 declares ${count}`,
    );
  }
  return missingMask;
}

/**
 * O(1)-memory streaming sampled decode for DRT 5.3 order-1 (missingManagement === 0).
 * Writes scaled values sequentially into `sortedOut[0..codedIndices.length - 1]`.
 */
function sampleDrt3Order1NoMissing(
  h: ComplexHeader,
  section7: Uint8Array,
  count: number,
  codedIndices: Uint32Array,
  sortedOut: Float64Array,
): void {
  const { referenceValue, binaryScale, decimalScale } = scalingFromHeader(h.packing);
  const { refReader, widthReader, lengthReader, valueReader, extra0, bias } = openComplexReaders(
    h,
    section7,
  );
  const bitsPerValue = h.packing.bitsPerValue;
  const numberOfGroups = h.numberOfGroups;
  const bitsForGroupWidths = h.bitsForGroupWidths;
  const referenceForGroupWidths = h.referenceForGroupWidths;
  const bitsForScaledGroupLengths = h.bitsForScaledGroupLengths;
  const lengthIncrement = h.lengthIncrement;
  const referenceForGroupLengths = h.referenceForGroupLengths;
  const trueLengthOfLastGroup = h.trueLengthOfLastGroup;
  const targetCount = codedIndices.length;
  const maxCodedIndex = codedIndices[targetCount - 1]!;

  let nextTarget = 0;
  let targetCoded = codedIndices[0]!;
  let vcount = 0;
  let last = extra0;

  for (let group = 0; group < numberOfGroups; group++) {
    const groupRef = refReader.read(bitsPerValue);
    const width = widthReader.read(bitsForGroupWidths) + referenceForGroupWidths;
    let length =
      lengthReader.read(bitsForScaledGroupLengths) * lengthIncrement + referenceForGroupLengths;
    if (group === numberOfGroups - 1) length = trueLengthOfLastGroup;
    const groupEnd = vcount + length;
    if (groupEnd > count) {
      throw new Error(
        `GRIB complex packing groups cover ${groupEnd}+ points but section 5 declares ${count}`,
      );
    }

    const limit = groupEnd <= maxCodedIndex + 1 ? groupEnd : maxCodedIndex + 1;
    const base = groupRef + bias;
    let i = vcount;

    if (i === 0 && i < limit) {
      if (width > 0) valueReader.read(width);
      last = extra0;
      if (targetCoded === 0) {
        const scaled = (last * binaryScale + referenceValue) * decimalScale;
        do {
          sortedOut[nextTarget++] = scaled;
        } while (nextTarget < targetCount && codedIndices[nextTarget] === 0);
        targetCoded = nextTarget < targetCount ? codedIndices[nextTarget]! : count;
      }
      i = 1;
    }

    if (targetCoded >= limit) {
      if (width === 0) {
        last += (limit - i) * base;
      } else {
        for (; i < limit; i++) {
          last += base + valueReader.read(width);
        }
      }
    } else {
      for (; i < limit; i++) {
        last += base + (width === 0 ? 0 : valueReader.read(width));
        if (i === targetCoded) {
          const scaled = (last * binaryScale + referenceValue) * decimalScale;
          do {
            sortedOut[nextTarget++] = scaled;
          } while (nextTarget < targetCount && codedIndices[nextTarget] === i);
          targetCoded = nextTarget < targetCount ? codedIndices[nextTarget]! : count;
        }
      }
    }

    vcount = groupEnd;
    if (nextTarget === targetCount) {
      if (group === numberOfGroups - 1 && vcount !== count) {
        throw new Error(
          `GRIB complex packing groups cover ${vcount} points but section 5 declares ${count}`,
        );
      }
      return;
    }
  }

  if (vcount !== count) {
    throw new Error(
      `GRIB complex packing groups cover ${vcount} points but section 5 declares ${count}`,
    );
  }
}

/**
 * O(1)-memory streaming sampled decode for DRT 5.3 order-2 (missingManagement === 0).
 * Writes scaled values sequentially into `sortedOut[0..codedIndices.length - 1]`.
 */
function sampleDrt3Order2NoMissing(
  h: ComplexHeader,
  section7: Uint8Array,
  count: number,
  codedIndices: Uint32Array,
  sortedOut: Float64Array,
): void {
  const { referenceValue, binaryScale, decimalScale } = scalingFromHeader(h.packing);
  const { refReader, widthReader, lengthReader, valueReader, extra0, extra1, bias } =
    openComplexReaders(h, section7);
  const bitsPerValue = h.packing.bitsPerValue;
  const numberOfGroups = h.numberOfGroups;
  const bitsForGroupWidths = h.bitsForGroupWidths;
  const referenceForGroupWidths = h.referenceForGroupWidths;
  const bitsForScaledGroupLengths = h.bitsForScaledGroupLengths;
  const lengthIncrement = h.lengthIncrement;
  const referenceForGroupLengths = h.referenceForGroupLengths;
  const trueLengthOfLastGroup = h.trueLengthOfLastGroup;
  const targetCount = codedIndices.length;
  const maxCodedIndex = codedIndices[targetCount - 1]!;

  let nextTarget = 0;
  let targetCoded = codedIndices[0]!;
  let vcount = 0;
  let penultimate = extra0;
  let last = extra1;

  for (let group = 0; group < numberOfGroups; group++) {
    const groupRef = refReader.read(bitsPerValue);
    const width = widthReader.read(bitsForGroupWidths) + referenceForGroupWidths;
    let length =
      lengthReader.read(bitsForScaledGroupLengths) * lengthIncrement + referenceForGroupLengths;
    if (group === numberOfGroups - 1) length = trueLengthOfLastGroup;
    const groupEnd = vcount + length;
    if (groupEnd > count) {
      throw new Error(
        `GRIB complex packing groups cover ${groupEnd}+ points but section 5 declares ${count}`,
      );
    }

    const limit = groupEnd <= maxCodedIndex + 1 ? groupEnd : maxCodedIndex + 1;
    const base = groupRef + bias;
    let i = vcount;

    if (i < 2) {
      if (i === 0 && i < limit) {
        if (width > 0) valueReader.read(width);
        penultimate = extra0;
        if (targetCoded === 0) {
          const scaled = (penultimate * binaryScale + referenceValue) * decimalScale;
          do {
            sortedOut[nextTarget++] = scaled;
          } while (nextTarget < targetCount && codedIndices[nextTarget] === 0);
          targetCoded = nextTarget < targetCount ? codedIndices[nextTarget]! : count;
        }
        i = 1;
      }
      if (i === 1 && i < limit) {
        if (width > 0) valueReader.read(width);
        last = extra1;
        if (targetCoded === 1) {
          const scaled = (last * binaryScale + referenceValue) * decimalScale;
          do {
            sortedOut[nextTarget++] = scaled;
          } while (nextTarget < targetCount && codedIndices[nextTarget] === 1);
          targetCoded = nextTarget < targetCount ? codedIndices[nextTarget]! : count;
        }
        i = 2;
      }
    }

    if (targetCoded >= limit) {
      if (width === 0) {
        for (; i < limit; i++) {
          const cur = base + last + last - penultimate;
          penultimate = last;
          last = cur;
        }
      } else {
        for (; i < limit; i++) {
          const cur = base + valueReader.read(width) + last + last - penultimate;
          penultimate = last;
          last = cur;
        }
      }
    } else {
      for (; i < limit; i++) {
        const cur = base + (width === 0 ? 0 : valueReader.read(width)) + last + last - penultimate;
        penultimate = last;
        last = cur;
        if (i === targetCoded) {
          const scaled = (cur * binaryScale + referenceValue) * decimalScale;
          do {
            sortedOut[nextTarget++] = scaled;
          } while (nextTarget < targetCount && codedIndices[nextTarget] === i);
          targetCoded = nextTarget < targetCount ? codedIndices[nextTarget]! : count;
        }
      }
    }

    vcount = groupEnd;
    if (nextTarget === targetCount) {
      if (group === numberOfGroups - 1 && vcount !== count) {
        throw new Error(
          `GRIB complex packing groups cover ${vcount} points but section 5 declares ${count}`,
        );
      }
      return;
    }
  }

  if (vcount !== count) {
    throw new Error(
      `GRIB complex packing groups cover ${vcount} points but section 5 declares ${count}`,
    );
  }
}

/**
 * O(1)-memory streaming sampled decode for DRT 5.3 with missingManagement 1 or 2.
 */
function sampleComplexDrt3WithMissing(
  h: ComplexHeader,
  section7: Uint8Array,
  count: number,
  codedIndices: Uint32Array,
  outputSlots: Uint32Array | undefined,
  outValues: Float64Array,
  missingValue: number,
  missingMask: Uint8Array | undefined,
): Uint8Array | undefined {
  const { referenceValue, binaryScale, decimalScale } = scalingFromHeader(h.packing);
  const { refReader, widthReader, lengthReader, valueReader, extra0, extra1, bias } =
    openComplexReaders(h, section7);
  const bitsPerValue = h.packing.bitsPerValue;
  const numberOfGroups = h.numberOfGroups;
  const order = h.order;
  const targetCount = codedIndices.length;
  const maxCodedIndex = codedIndices[targetCount - 1]!;
  const isSecondary = h.missingManagement === 2;
  const groupRefMaxn = allOnes(bitsPerValue);

  let nextTarget = 0;
  let targetCoded = codedIndices[0]!;
  let vcount = 0;
  let seenNonMissing = 0;
  let penultimate = extra0;
  let last = order === 1 ? extra0 : extra1;

  for (let group = 0; group < numberOfGroups; group++) {
    const groupRef = refReader.read(bitsPerValue);
    const width = widthReader.read(h.bitsForGroupWidths) + h.referenceForGroupWidths;
    let length =
      lengthReader.read(h.bitsForScaledGroupLengths) * h.lengthIncrement +
      h.referenceForGroupLengths;
    if (group === numberOfGroups - 1) length = h.trueLengthOfLastGroup;
    const groupEnd = vcount + length;
    if (groupEnd > count) {
      throw new Error(
        `GRIB complex packing groups cover ${groupEnd}+ points but section 5 declares ${count}`,
      );
    }
    const limit = groupEnd <= maxCodedIndex + 1 ? groupEnd : maxCodedIndex + 1;

    if (width === 0) {
      const missing = groupRef === groupRefMaxn || (isSecondary && groupRef === groupRefMaxn - 1);
      if (missing) {
        while (nextTarget < targetCount && codedIndices[nextTarget]! < limit) {
          const idx = codedIndices[nextTarget]!;
          missingMask ??= new Uint8Array(outValues.length);
          do {
            const slot = outputSlots === undefined ? nextTarget : outputSlots[nextTarget]!;
            outValues[slot] = missingValue;
            missingMask[slot] = 1;
            nextTarget++;
          } while (nextTarget < targetCount && codedIndices[nextTarget] === idx);
          targetCoded = nextTarget < targetCount ? codedIndices[nextTarget]! : count;
        }
      } else {
        for (let idx = vcount; idx < limit; idx++) {
          let cur: number;
          if (seenNonMissing === 0) {
            cur = extra0;
            if (order === 1) last = cur;
            else penultimate = cur;
            seenNonMissing = 1;
          } else if (order === 2 && seenNonMissing === 1) {
            cur = extra1;
            last = cur;
            seenNonMissing = 2;
          } else if (order === 1) {
            cur = groupRef + last + bias;
            last = cur;
          } else {
            cur = groupRef + bias + last + last - penultimate;
            penultimate = last;
            last = cur;
          }
          if (idx === targetCoded) {
            const scaled = (cur * binaryScale + referenceValue) * decimalScale;
            do {
              const slot = outputSlots === undefined ? nextTarget : outputSlots[nextTarget]!;
              outValues[slot] = scaled;
              nextTarget++;
            } while (nextTarget < targetCount && codedIndices[nextTarget] === idx);
            targetCoded = nextTarget < targetCount ? codedIndices[nextTarget]! : count;
          }
        }
      }
    } else {
      const maxn = allOnes(width);
      for (let idx = vcount; idx < limit; idx++) {
        const raw = valueReader.read(width);
        if (raw === maxn || (isSecondary && raw === maxn - 1)) {
          if (idx === targetCoded) {
            missingMask ??= new Uint8Array(outValues.length);
            do {
              const slot = outputSlots === undefined ? nextTarget : outputSlots[nextTarget]!;
              outValues[slot] = missingValue;
              missingMask[slot] = 1;
              nextTarget++;
            } while (nextTarget < targetCount && codedIndices[nextTarget] === idx);
            targetCoded = nextTarget < targetCount ? codedIndices[nextTarget]! : count;
          }
        } else {
          let cur: number;
          const stored = groupRef + raw;
          if (seenNonMissing === 0) {
            cur = extra0;
            if (order === 1) last = cur;
            else penultimate = cur;
            seenNonMissing = 1;
          } else if (order === 2 && seenNonMissing === 1) {
            cur = extra1;
            last = cur;
            seenNonMissing = 2;
          } else if (order === 1) {
            cur = stored + last + bias;
            last = cur;
          } else {
            cur = stored + bias + last + last - penultimate;
            penultimate = last;
            last = cur;
          }
          if (idx === targetCoded) {
            const scaled = (cur * binaryScale + referenceValue) * decimalScale;
            do {
              const slot = outputSlots === undefined ? nextTarget : outputSlots[nextTarget]!;
              outValues[slot] = scaled;
              nextTarget++;
            } while (nextTarget < targetCount && codedIndices[nextTarget] === idx);
            targetCoded = nextTarget < targetCount ? codedIndices[nextTarget]! : count;
          }
        }
      }
    }

    vcount = groupEnd;
    if (nextTarget === targetCount) {
      if (group === numberOfGroups - 1 && vcount !== count) {
        throw new Error(
          `GRIB complex packing groups cover ${vcount} points but section 5 declares ${count}`,
        );
      }
      return missingMask;
    }
  }

  if (vcount !== count) {
    throw new Error(
      `GRIB complex packing groups cover ${vcount} points but section 5 declares ${count}`,
    );
  }
  return missingMask;
}

/**
 * O(1)-memory streaming sampled decode for DRT 5.2 and 5.3.
 * Expects `codedIndices` sorted ascending (duplicates allowed).
 */
function sampleComplex(
  section5: Uint8Array,
  section7: Uint8Array,
  count: number,
  codedIndices: Uint32Array,
  outputSlots: Uint32Array | undefined,
  outValues: Float64Array,
  missingValue: number,
  missingMask: Uint8Array | undefined,
): Uint8Array | undefined {
  const h = parseComplexHeader(section5);
  const targetCount = codedIndices.length;
  if (targetCount === 0) return missingMask;

  if (h.numberOfGroups === 0) {
    const { referenceValue } = h.packing;
    if (outputSlots === undefined) {
      outValues.fill(referenceValue);
    } else {
      for (let i = 0; i < targetCount; i++) {
        outValues[outputSlots[i]!] = referenceValue;
      }
    }
    return missingMask;
  }

  if (h.drt === 2) {
    return sampleComplexDrt2(
      h,
      section7,
      count,
      codedIndices,
      outputSlots,
      outValues,
      missingValue,
      missingMask,
    );
  }
  if (h.missingManagement === 0) {
    const sortedOut = outputSlots === undefined ? outValues : new Float64Array(targetCount);
    if (h.order === 1) {
      sampleDrt3Order1NoMissing(h, section7, count, codedIndices, sortedOut);
    } else {
      sampleDrt3Order2NoMissing(h, section7, count, codedIndices, sortedOut);
    }
    if (outputSlots !== undefined) {
      for (let i = 0; i < targetCount; i++) {
        outValues[outputSlots[i]!] = sortedOut[i]!;
      }
    }
    return missingMask;
  }
  return sampleComplexDrt3WithMissing(
    h,
    section7,
    count,
    codedIndices,
    outputSlots,
    outValues,
    missingValue,
    missingMask,
  );
}

interface PreparedJ2kSample {
  done: false;
  codestream: Uint8Array;
  scaling: J2kScaling;
  codedIndices: Uint32Array;
  outputSlots: Uint32Array | undefined;
  outValues: Float64Array;
  missingMask: Uint8Array | undefined;
}

type PreparedSample = { done: true; result: SampledFieldValues } | PreparedJ2kSample;

function prepareSample(
  field: GribField,
  indices: Uint32Array | readonly number[],
  missingValue: number,
): PreparedSample {
  const { codedCount, drt, gridPoints } = fieldLayout(field);
  for (let i = 0; i < indices.length; i++) {
    const index = indices[i]!;
    if (!Number.isInteger(index) || index < 0 || index >= gridPoints) {
      throw new Error(`sample index ${index} is outside the ${gridPoints}-point grid`);
    }
  }
  if (drt !== 0 && drt !== 2 && drt !== 3 && drt !== 40) {
    throw unsupportedTemplate(drt);
  }

  const outValues = new Float64Array(indices.length);
  const indicator = bitmapIndicatorOf(field);
  let codedIndices: Uint32Array | undefined;
  let outputSlots: Uint32Array | undefined;
  let missingMask: Uint8Array | undefined;

  if (indicator === 255) {
    requireFullCoverage(codedCount, gridPoints);
  } else {
    const mapped = bitmapMapIndices(field.section6!, gridPoints, codedCount, indices);
    codedIndices = mapped.codedIndices;
    outputSlots = mapped.outputSlots;
    missingMask = mapped.missingMask;
    if (missingMask !== undefined) outValues.fill(missingValue);
  }

  if (drt === 0) {
    sampleSimple(
      field.section5,
      field.section7,
      codedCount,
      codedIndices ?? indices,
      outputSlots,
      outValues,
    );
    return { done: true, result: { values: outValues, missingMask } };
  }

  if (drt === 2 || drt === 3) {
    let sortedCoded: Uint32Array;
    let sortedSlots: Uint32Array | undefined;
    if (codedIndices !== undefined) {
      sortedCoded = codedIndices;
      sortedSlots = outputSlots;
    } else {
      const sorted = sortTargets(indices);
      sortedCoded = sorted.codedIndices;
      sortedSlots = sorted.outputSlots;
    }
    const finalMask = sampleComplex(
      field.section5,
      field.section7,
      codedCount,
      sortedCoded,
      sortedSlots,
      outValues,
      missingValue,
      missingMask,
    );
    return { done: true, result: { values: outValues, missingMask: finalMask } };
  }

  // DRT 5.40 (JPEG 2000)
  const header = packingHeader(field.section5);
  const payload = jpeg2000Payload(header, field.section7);
  if (payload.constantValue !== undefined) {
    if (outputSlots === undefined) {
      outValues.fill(payload.constantValue);
    } else {
      for (let i = 0; i < outputSlots.length; i++) {
        outValues[outputSlots[i]!] = payload.constantValue;
      }
    }
    return { done: true, result: { values: outValues, missingMask } };
  }

  return {
    done: false,
    codestream: payload.codestream,
    scaling: { ...scalingFromHeader(header), expectedCount: codedCount },
    codedIndices:
      codedIndices ?? (indices instanceof Uint32Array ? indices : Uint32Array.from(indices)),
    outputSlots,
    outValues,
    missingMask,
  };
}

function finalizeJ2kSample(prepared: PreparedJ2kSample, sampled: Float64Array): SampledFieldValues {
  if (sampled.length !== prepared.codedIndices.length) {
    throw new Error(
      `GRIB sampled JPEG 2000 decoder returned ${sampled.length} values, expected ${prepared.codedIndices.length}`,
    );
  }
  if (prepared.outputSlots === undefined) {
    return { values: sampled, missingMask: undefined };
  }
  for (let i = 0; i < prepared.outputSlots.length; i++) {
    prepared.outValues[prepared.outputSlots[i]!] = sampled[i]!;
  }
  return { values: prepared.outValues, missingMask: prepared.missingMask };
}

function finalizeJ2kFullGather(
  prepared: PreparedJ2kSample,
  decoded: J2kSamples,
): SampledFieldValues {
  validateJ2kSamples(prepared.scaling, decoded);
  const { binaryScale, referenceValue, decimalScale } = prepared.scaling;
  const { codedIndices, outputSlots, outValues } = prepared;
  for (let i = 0; i < codedIndices.length; i++) {
    const raw = decoded.values[codedIndices[i]!]!;
    outValues[outputSlots === undefined ? i : outputSlots[i]!] =
      (raw * binaryScale + referenceValue) * decimalScale;
  }
  return { values: outValues, missingMask: prepared.missingMask };
}

/**
 * Decodes one field at the given full-grid indexes only (synchronous); a
 * bitmap-masked or in-band-missing point surfaces through missingMask.
 */
export function sampleFieldValues(
  field: GribField,
  indices: Uint32Array | readonly number[],
  options: SampleOptions = {},
): SampledFieldValues {
  const missingValue = options.missingValue ?? ECCODES_MISSING_VALUE;
  const prepared = prepareSample(field, indices, missingValue);
  if (prepared.done) return prepared.result;

  if (options.decodeJ2kSampled !== undefined) {
    if (prepared.codedIndices.length === 0) {
      return { values: prepared.outValues, missingMask: prepared.missingMask };
    }
    return finalizeJ2kSample(
      prepared,
      options.decodeJ2kSampled(prepared.codestream, prepared.scaling, prepared.codedIndices),
    );
  }

  const decodeJ2k = requireDecoder(options.decodeJ2k);
  if (prepared.codedIndices.length === 0) {
    return { values: prepared.outValues, missingMask: prepared.missingMask };
  }
  return finalizeJ2kFullGather(prepared, decodeJ2k(prepared.codestream));
}

/**
 * Decodes one field at the given full-grid indexes only; a bitmap-masked
 * or in-band-missing point surfaces through missingMask, never as a
 * number.
 */
export async function sampleFieldValuesAsync(
  field: GribField,
  indices: Uint32Array | readonly number[],
  options: SampleOptionsAsync = {},
): Promise<SampledFieldValues> {
  const missingValue = options.missingValue ?? ECCODES_MISSING_VALUE;
  const prepared = prepareSample(field, indices, missingValue);
  if (prepared.done) return prepared.result;

  if (options.decodeJ2kSampled !== undefined) {
    if (prepared.codedIndices.length === 0) {
      return { values: prepared.outValues, missingMask: prepared.missingMask };
    }
    const sampled = await options.decodeJ2kSampled(
      prepared.codestream,
      prepared.scaling,
      prepared.codedIndices,
    );
    return finalizeJ2kSample(prepared, sampled);
  }

  const decodeJ2k = requireDecoder(options.decodeJ2k);
  if (prepared.codedIndices.length === 0) {
    return { values: prepared.outValues, missingMask: prepared.missingMask };
  }
  return finalizeJ2kFullGather(prepared, await decodeJ2k(prepared.codestream));
}

function assembleField(
  field: GribField,
  gridPoints: number,
  coded: Float64Array,
  codedMissing: Uint8Array | undefined,
  codedMissingCount: number,
  missingValue: number,
): DecodedField {
  if (bitmapIndicatorOf(field) === 255) {
    requireFullCoverage(coded.length, gridPoints);
    return {
      values: coded,
      missingCount: codedMissingCount,
      missingValue,
      missingMask: codedMissingCount > 0 ? codedMissing : undefined,
    };
  }

  const bitmap = field.section6!;
  requireBitmapLength(bitmap, gridPoints);
  const values = new Float64Array(gridPoints);
  const mask = new Uint8Array(gridPoints);
  let missingCount = 0;
  let next = 0;
  for (let i = 0; i < gridPoints; i++) {
    const present = (bitmap[6 + (i >>> 3)]! >>> (7 - (i & 7))) & 1;
    if (present) {
      if (next >= coded.length) {
        throw new Error(
          `GRIB bitmap marks more points present than the ${coded.length} coded values`,
        );
      }
      if (codedMissing !== undefined && codedMissing[next] === 1) {
        missingCount += 1;
        mask[i] = 1;
      }
      values[i] = coded[next]!;
      next += 1;
    } else {
      values[i] = missingValue;
      mask[i] = 1;
      missingCount += 1;
    }
  }
  if (next !== coded.length) {
    throw new Error(
      `GRIB bitmap marks ${next} points present but ${coded.length} values are coded`,
    );
  }
  return { values, missingCount, missingValue, missingMask: mask };
}
