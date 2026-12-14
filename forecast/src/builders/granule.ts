import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import h5wasm from "h5wasm/node";
import type { Attribute, Dataset } from "h5wasm/node";

/** The HDF5 file signature, at offset 0 on every GOES granule. */
export const HDF5_SIGNATURE = Uint8Array.of(0x89, 0x48, 0x44, 0x46, 0x0d, 0x0a, 0x1a, 0x0a);

export function hasHdf5Signature(payload: Uint8Array): boolean {
  return (
    payload.length >= HDF5_SIGNATURE.length &&
    HDF5_SIGNATURE.every((byte, index) => payload[index] === byte)
  );
}

export interface GranuleVariable {
  attribute(name: string): number;
  values(): Float64Array;
  pixel(row: number, column: number): number | null;
}

export interface GranuleReader {
  variable(name: string): GranuleVariable;
}

/** One HTTP byte-range read returned to the ranged HDF5 reader. */
export interface RangeFetchResult {
  bytes: Uint8Array;
  /** Total file length in bytes when known (from Content-Range or a full 200 body). */
  totalSize: number | null;
  /** True when the origin ignored Range and served the full 200 file from offset 0. */
  fullFile: boolean;
}

export type RangeReader = (start: number, endInclusive: number) => Promise<RangeFetchResult>;

export interface RangedGranuleOpenResult {
  granule: RangedGranule | null;
  /** Populated when the origin served the complete file, avoiding a second download on fallback. */
  fullBytes: Uint8Array | null;
}

let granuleSequence = 0;

// h5wasm's /node build is compiled with NODERAWFS — an in-memory
// FS.writeFile hits the real OS root and fails EROFS — so the bytes go
// through a per-granule temp file the reader owns and removes on close.
export async function openGranule(payload: Uint8Array): Promise<Granule> {
  if (!hasHdf5Signature(payload)) {
    throw new Error(
      "granule bytes do not start with the HDF5 signature — the transport " +
        "served something that is not an HDF5 file",
    );
  }
  await h5wasm.ready;
  const directory = mkdtempSync(join(tmpdir(), `goes-granule-${granuleSequence++}-`));
  const path = join(directory, "granule.nc");
  writeFileSync(path, payload);
  let file: InstanceType<typeof h5wasm.File> | null = null;
  try {
    file = new h5wasm.File(path, "r");
    if (file.file_id <= 0n) {
      throw new Error("h5wasm could not open the granule");
    }
    return new Granule(file, directory);
  } catch (error) {
    if (file !== null && file.file_id > 0n) {
      file.close();
    }
    rmSync(directory, { recursive: true, force: true });
    throw new Error(
      "granule bytes carry the HDF5 signature but do not parse as HDF5" +
        ` (${error instanceof Error ? error.message : String(error)})`,
    );
  }
}

export class Granule implements GranuleReader {
  private readonly file: InstanceType<typeof h5wasm.File>;
  private readonly directory: string;

  constructor(file: InstanceType<typeof h5wasm.File>, directory: string) {
    this.file = file;
    this.directory = directory;
  }

  variable(name: string): GranuleVariable {
    const entity = this.file.get(name);
    if (!(entity instanceof h5wasm.Dataset)) {
      throw new Error(`granule has no variable ${name}`);
    }
    return new H5Variable(entity, name);
  }

  close(): void {
    this.file.close();
    rmSync(this.directory, { recursive: true, force: true });
  }
}

interface Packing {
  fillValue: number | null;
  validRange: readonly [number, number] | null;
  scale: PackedFactor | null;
  offset: PackedFactor | null;
}

interface PackedFactor {
  value: number;
  /** A float32 attribute's arithmetic step must round through fround. */
  float32: boolean;
}

// netCDF4's auto mask-and-scale: _FillValue and valid_range on the raw
// integer, then data*scale_factor + add_offset in the attributes' own
// dtypes — each float32 step rounds through fround, which is exact.
function maskAndScale(raw: number, packing: Packing): number | null {
  const { fillValue, validRange, scale, offset } = packing;
  if (fillValue !== null && raw === fillValue) {
    return null;
  }
  if (validRange !== null && (raw < validRange[0] || raw > validRange[1])) {
    return null;
  }
  if (scale !== null) {
    const scaled = scale.float32 ? Math.fround(raw * scale.value) : raw * scale.value;
    if (offset === null) {
      return scaled;
    }
    return scale.float32 && offset.float32
      ? Math.fround(scaled + offset.value)
      : scaled + offset.value;
  }
  if (offset !== null) {
    return offset.float32 ? Math.fround(raw + offset.value) : raw + offset.value;
  }
  return raw;
}

class H5Variable implements GranuleVariable {
  private readonly dataset: Dataset;
  private readonly name: string;
  private readonly attributes: Record<string, Attribute>;
  private readonly packing: Packing;

  constructor(dataset: Dataset, name: string) {
    this.dataset = dataset;
    this.name = name;
    this.attributes = dataset.attrs;
    this.packing = {
      fillValue: this.scalarOrNull("_FillValue"),
      validRange: this.rangeOrNull("valid_range"),
      scale: this.factorOrNull("scale_factor"),
      offset: this.factorOrNull("add_offset"),
    };
  }

  attribute(name: string): number {
    const attribute = this.attributes[name];
    if (attribute === undefined) {
      throw new Error(`granule variable ${this.name} has no attribute ${name}`);
    }
    return attributeScalar(attribute, `${this.name}.${name}`);
  }

  values(): Float64Array {
    const raw = this.dataset.value;
    if (raw === null || typeof raw === "string" || !isNumericArray(raw)) {
      throw new Error(`granule variable ${this.name} is not a numeric array`);
    }
    const scaled = new Float64Array(raw.length);
    for (let index = 0; index < raw.length; index += 1) {
      const value = maskAndScale(Number(raw[index]), this.packing);
      scaled[index] = value === null ? Number.NaN : value;
    }
    return scaled;
  }

  pixel(row: number, column: number): number | null {
    const slice = this.dataset.slice([
      [row, row + 1],
      [column, column + 1],
    ]);
    if (slice === null || typeof slice === "string" || !isNumericArray(slice)) {
      throw new Error(`granule variable ${this.name} is not a numeric 2-D array`);
    }
    return maskAndScale(Number(slice[0]), this.packing);
  }

  private scalarOrNull(name: string): number | null {
    const attribute = this.attributes[name];
    return attribute === undefined ? null : attributeScalar(attribute, `${this.name}.${name}`);
  }

  private rangeOrNull(name: string): readonly [number, number] | null {
    const attribute = this.attributes[name];
    if (attribute === undefined) {
      return null;
    }
    const values = attributeNumbers(attribute, `${this.name}.${name}`);
    if (values.length !== 2) {
      throw new Error(`granule attribute ${this.name}.${name} is not a two-value range`);
    }
    return [values[0], values[1]];
  }

  private factorOrNull(name: string): PackedFactor | null {
    const attribute = this.attributes[name];
    if (attribute === undefined) {
      return null;
    }
    return {
      value: attributeScalar(attribute, `${this.name}.${name}`),
      // H5T_FLOAT is type 1; a 4-byte float attribute is float32.
      float32: attribute.metadata.type === 1 && attribute.metadata.size === 4,
    };
  }
}

// netCDF stores scalar attributes as 1-element arrays; h5wasm hands back a
// typed array for those and a bare number for true scalars.
function attributeScalar(attribute: Attribute, label: string): number {
  const values = attributeNumbers(attribute, label);
  if (values.length !== 1) {
    throw new Error(`granule attribute ${label} is not single-valued`);
  }
  return values[0];
}

function attributeNumbers(attribute: Attribute, label: string): number[] {
  const value = attribute.value;
  if (typeof value === "number") {
    return [value];
  }
  if (typeof value === "bigint") {
    return [Number(value)];
  }
  if (value !== null && isNumericArray(value)) {
    const values: number[] = [];
    for (let index = 0; index < value.length; index += 1) {
      values.push(Number(value[index]));
    }
    return values;
  }
  throw new Error(`granule attribute ${label} is not numeric`);
}

function isNumericArray(value: unknown): value is ArrayLike<number | bigint> {
  return (
    ArrayBuffer.isView(value) ||
    (Array.isArray(value) && value.every((element) => typeof element === "number"))
  );
}

// ---------------------------------------------------------------------------
// Lightweight HTTP byte-range HDF5 (NetCDF-4) chunk reader.
//
// Reads only the superblock, object headers, chunk index nodes, and the
// specific compressed chunks intersecting target site pixels. Supports
// HDF5 superblock v2/v3, OHDR v2 + OCHK continuations, compact & dense
// (FRHP + BTHD v2 B-tree) links and attributes, contiguous/compact/chunked
// layouts (v1 B-tree TREE, v4 single-chunk/implicit/fixed-array/v2 B-tree),
// and shuffle + deflate + fletcher32 filter pipelines. Any unsupported
// structure returns null/false so the caller falls back transparently to
// full-file h5wasm.
// ---------------------------------------------------------------------------

const INITIAL_PREFIX_BYTES = 32 * 1024;
const METADATA_PREFETCH_BYTES = 16 * 1024;
const CHUNK_COALESCE_GAP_BYTES = 32 * 1024;
const CHUNK_COALESCE_MAX_SPAN_BYTES = 4 * 1024 * 1024;

interface CachedSpan {
  start: number;
  bytes: Uint8Array;
}

class RangeBuffer {
  private readonly reader: RangeReader;
  private spans: CachedSpan[] = [];
  totalSize: number | null = null;
  fullBytes: Uint8Array | null = null;

  constructor(reader: RangeReader) {
    this.reader = reader;
  }

  async ensure(
    offset: number,
    length: number,
    prefetchBytes = METADATA_PREFETCH_BYTES,
  ): Promise<Uint8Array | null> {
    if (length === 0) return new Uint8Array(0);
    if (offset < 0) return null;
    if (this.fullBytes !== null) {
      if (offset + length > this.fullBytes.byteLength) return null;
      return this.fullBytes.subarray(offset, offset + length);
    }
    const existing = this.sliceCached(offset, length);
    if (existing !== null) return existing;

    const desiredEnd = offset + Math.max(length, prefetchBytes) - 1;
    const endInclusive =
      this.totalSize !== null ? Math.min(desiredEnd, this.totalSize - 1) : desiredEnd;
    if (endInclusive < offset) return null;
    await this.fetchSpan(offset, endInclusive);
    return this.sliceCached(offset, length);
  }

  async prefetchRanges(requests: readonly { offset: number; length: number }[]): Promise<void> {
    if (this.fullBytes !== null) return;
    const missing = requests
      .filter((req) => req.length > 0 && this.sliceCached(req.offset, req.length) === null)
      .sort((a, b) => a.offset - b.offset);
    if (missing.length === 0) return;

    const merged: Array<{ start: number; endInclusive: number }> = [];
    for (const req of missing) {
      const start = req.offset;
      const endInclusive = req.offset + req.length - 1;
      const previous = merged[merged.length - 1];
      if (
        previous !== undefined &&
        start - (previous.endInclusive + 1) <= CHUNK_COALESCE_GAP_BYTES &&
        Math.max(previous.endInclusive, endInclusive) - previous.start + 1 <=
          CHUNK_COALESCE_MAX_SPAN_BYTES
      ) {
        previous.endInclusive = Math.max(previous.endInclusive, endInclusive);
      } else {
        merged.push({ start, endInclusive });
      }
    }

    await Promise.all(
      merged.map((span) => {
        const clampedEnd =
          this.totalSize !== null
            ? Math.min(span.endInclusive, this.totalSize - 1)
            : span.endInclusive;
        return this.fetchSpan(span.start, clampedEnd);
      }),
    );
  }

  private async fetchSpan(start: number, endInclusive: number): Promise<void> {
    const result = await this.reader(start, endInclusive);
    if (result.totalSize !== null) {
      this.totalSize = result.totalSize;
    }
    if (result.fullFile) {
      this.fullBytes = result.bytes;
      this.totalSize = result.bytes.byteLength;
      this.spans = [{ start: 0, bytes: result.bytes }];
      return;
    }
    if (start === 0 && this.totalSize !== null && result.bytes.byteLength >= this.totalSize) {
      this.fullBytes = result.bytes.subarray(0, this.totalSize);
      this.spans = [{ start: 0, bytes: this.fullBytes }];
      return;
    }
    this.insertSpan(start, result.bytes);
  }

  private insertSpan(start: number, bytes: Uint8Array): void {
    const next: CachedSpan[] = [];
    let mergedStart = start;
    let mergedBytes = bytes;
    let inserted = false;

    for (const span of this.spans) {
      const spanEnd = span.start + span.bytes.byteLength;
      if (spanEnd < mergedStart) {
        next.push(span);
      } else if (span.start > mergedStart + mergedBytes.byteLength) {
        if (!inserted) {
          next.push({ start: mergedStart, bytes: mergedBytes });
          inserted = true;
        }
        next.push(span);
      } else {
        const newStart = Math.min(span.start, mergedStart);
        const newEnd = Math.max(spanEnd, mergedStart + mergedBytes.byteLength);
        const combined = new Uint8Array(newEnd - newStart);
        combined.set(span.bytes, span.start - newStart);
        combined.set(mergedBytes, mergedStart - newStart);
        mergedStart = newStart;
        mergedBytes = combined;
      }
    }
    if (!inserted) {
      next.push({ start: mergedStart, bytes: mergedBytes });
    }
    this.spans = next;
  }

  private sliceCached(offset: number, length: number): Uint8Array | null {
    if (this.fullBytes !== null) {
      return offset + length <= this.fullBytes.byteLength
        ? this.fullBytes.subarray(offset, offset + length)
        : null;
    }
    const end = offset + length;
    for (const span of this.spans) {
      if (span.start <= offset && span.start + span.bytes.byteLength >= end) {
        return span.bytes.subarray(offset - span.start, end - span.start);
      }
    }
    return null;
  }
}

interface Hdf5NumericType {
  kind: "int" | "float";
  size: number;
  signed: boolean;
  littleEndian: boolean;
}

interface Hdf5Attribute {
  name: string;
  dtype: Hdf5NumericType;
  values: number[];
}

interface Hdf5Filter {
  id: number;
  optional: boolean;
  clientData: number[];
}

type Hdf5Layout =
  | { kind: "compact"; data: Uint8Array }
  | { kind: "contiguous"; address: number | null; size: number }
  | { kind: "chunked-v1"; btreeAddress: number | null; chunkDims: number[] }
  | {
      kind: "chunked-single";
      address: number | null;
      chunkDims: number[];
      filteredSize: number | null;
      filterMask: number;
    }
  | { kind: "chunked-implicit"; address: number | null; chunkDims: number[] }
  | { kind: "chunked-v2"; btreeAddress: number | null; chunkDims: number[] }
  | { kind: "chunked-fixed-array"; address: number | null; chunkDims: number[]; pageBits: number };

interface Hdf5DatasetHeader {
  name: string;
  shape: number[];
  dtype: Hdf5NumericType;
  layout: Hdf5Layout;
  filters: Hdf5Filter[];
  attributes: Map<string, Hdf5Attribute>;
  packing: Packing;
}

interface ChunkLocation {
  offset: number;
  length: number;
  filterMask: number;
}

interface ParsedFrhp {
  heapIdLen: number;
  checksumDirectBlocks: boolean;
  maxDirectBlockSize: number;
  maxManagedSize: number;
  maxHeapSizeBits: number;
  tableWidth: number;
  startingBlockSize: number;
  rootBlockAddr: number | null;
  currentNumRowsRootIndirect: number;
  offsetBytes: number;
  lengthBytes: number;
}

interface ParsedBthd {
  type: number;
  nodeSize: number;
  recordSize: number;
  depth: number;
  rootNodeAddr: number | null;
  numRecordsInRoot: number;
  totalRecords: number;
}

const textDecoder = new TextDecoder();

function ascii4(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset]!,
    bytes[offset + 1]!,
    bytes[offset + 2]!,
    bytes[offset + 3]!,
  );
}

function readUIntLE(bytes: Uint8Array, offset: number, width: number): number {
  let value = 0;
  for (let i = width - 1; i >= 0; i -= 1) {
    value = value * 256 + bytes[offset + i]!;
  }
  return value;
}

function readAddress(bytes: Uint8Array, offset: number, width: number): number | null {
  let allOnes = true;
  for (let i = 0; i < width; i += 1) {
    if (bytes[offset + i] !== 0xff) {
      allOnes = false;
      break;
    }
  }
  if (allOnes) return null;
  return readUIntLE(bytes, offset, width);
}

function readNumberAt(view: DataView, byteOffset: number, dtype: Hdf5NumericType): number {
  const le = dtype.littleEndian;
  if (dtype.kind === "float") {
    return dtype.size === 4 ? view.getFloat32(byteOffset, le) : view.getFloat64(byteOffset, le);
  }
  switch (dtype.size) {
    case 1:
      return dtype.signed ? view.getInt8(byteOffset) : view.getUint8(byteOffset);
    case 2:
      return dtype.signed ? view.getInt16(byteOffset, le) : view.getUint16(byteOffset, le);
    case 4:
      return dtype.signed ? view.getInt32(byteOffset, le) : view.getUint32(byteOffset, le);
    case 8:
      return Number(
        dtype.signed ? view.getBigInt64(byteOffset, le) : view.getBigUint64(byteOffset, le),
      );
    default:
      throw new Error(`unsupported integer width ${dtype.size}`);
  }
}

function parseNumericDatatype(bytes: Uint8Array, offset: number): Hdf5NumericType | null {
  if (offset + 8 > bytes.byteLength) return null;
  const typeClass = bytes[offset]! & 0x0f;
  const bf0 = bytes[offset + 1]!;
  const size = readUIntLE(bytes, offset + 4, 4);
  if (typeClass === 0) {
    if (size !== 1 && size !== 2 && size !== 4 && size !== 8) return null;
    return {
      kind: "int",
      size,
      signed: (bf0 & 0x08) !== 0,
      littleEndian: (bf0 & 0x01) === 0,
    };
  }
  if (typeClass === 1) {
    if ((bf0 & 0x40) !== 0) return null; // VAX float
    if (size !== 4 && size !== 8) return null;
    return {
      kind: "float",
      size,
      signed: true,
      littleEndian: (bf0 & 0x01) === 0,
    };
  }
  return null;
}

function parseDataspace(bytes: Uint8Array, offset: number, lenSize: number): number[] | null {
  if (offset + 4 > bytes.byteLength) return null;
  const version = bytes[offset]!;
  const rank = bytes[offset + 1]!;
  let pos: number;
  if (version === 1) {
    pos = offset + 8;
  } else if (version === 2) {
    const dsType = bytes[offset + 3]!;
    if (dsType === 2) return null; // null dataspace
    pos = offset + 4;
  } else {
    return null;
  }
  const dims: number[] = [];
  for (let i = 0; i < rank; i += 1) {
    if (pos + lenSize > bytes.byteLength) return null;
    dims.push(readUIntLE(bytes, pos, lenSize));
    pos += lenSize;
  }
  return dims;
}

function parseAttributeMessage(body: Uint8Array, lenSize: number): Hdf5Attribute | null {
  if (body.byteLength < 8) return null;
  const version = body[0]!;
  const nameSize = readUIntLE(body, 2, 2);
  const dtSize = readUIntLE(body, 4, 2);
  const dsSize = readUIntLE(body, 6, 2);
  let pos: number;
  let pad8 = false;
  if (version === 1) {
    pos = 8;
    pad8 = true;
  } else if (version === 2) {
    pos = 8;
  } else if (version === 3) {
    pos = 9;
  } else {
    return null;
  }
  const align = (n: number) => (pad8 ? Math.ceil(n / 8) * 8 : n);
  if (pos + align(nameSize) + align(dtSize) + align(dsSize) > body.byteLength) return null;

  let trimmedNameLen = nameSize;
  while (trimmedNameLen > 0 && body[pos + trimmedNameLen - 1] === 0) {
    trimmedNameLen -= 1;
  }
  const name = textDecoder.decode(body.subarray(pos, pos + trimmedNameLen));
  pos += align(nameSize);

  const dtype = parseNumericDatatype(body, pos);
  pos += align(dtSize);
  if (dtype === null) return null;

  const shape = parseDataspace(body, pos, lenSize);
  pos += align(dsSize);
  if (shape === null) return null;

  const count = shape.reduce((acc, dim) => acc * dim, 1);
  if (pos + count * dtype.size > body.byteLength) return null;
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
  const values: number[] = [];
  for (let i = 0; i < count; i += 1) {
    values.push(readNumberAt(view, pos + i * dtype.size, dtype));
  }
  return { name, dtype, values };
}

function parseLinkMessage(
  body: Uint8Array,
  offSize: number,
): { name: string; address: number } | null {
  if (body.byteLength < 3 || body[0] !== 1) return null;
  const flags = body[1]!;
  let pos = 2;
  const linkType = (flags & 0x08) !== 0 ? body[pos++]! : 0;
  if (linkType !== 0) return null; // hard links only
  if ((flags & 0x04) !== 0) pos += 8; // creation order
  if ((flags & 0x10) !== 0) pos += 1; // name charset
  const nameLenWidth = 1 << (flags & 0x03);
  if (pos + nameLenWidth > body.byteLength) return null;
  const nameLen = readUIntLE(body, pos, nameLenWidth);
  pos += nameLenWidth;
  if (pos + nameLen + offSize > body.byteLength) return null;
  const name = textDecoder.decode(body.subarray(pos, pos + nameLen));
  pos += nameLen;
  const address = readAddress(body, pos, offSize);
  return address === null ? null : { name, address };
}

function parseFilterPipeline(body: Uint8Array): Hdf5Filter[] | null {
  if (body.byteLength < 2) return null;
  const version = body[0]!;
  const count = body[1]!;
  let pos = version === 1 ? 8 : version === 2 ? 2 : -1;
  if (pos < 0) return null;

  const filters: Hdf5Filter[] = [];
  for (let i = 0; i < count; i += 1) {
    if (pos + 2 > body.byteLength) return null;
    const id = readUIntLE(body, pos, 2);
    pos += 2;
    let nameLen = 0;
    if (version === 1 || id >= 256) {
      if (pos + 2 > body.byteLength) return null;
      nameLen = readUIntLE(body, pos, 2);
      pos += 2;
    }
    if (pos + 4 > body.byteLength) return null;
    const flags = readUIntLE(body, pos, 2);
    const numClientData = readUIntLE(body, pos + 2, 2);
    pos += 4;
    if (nameLen > 0) {
      pos += version === 1 ? Math.ceil(nameLen / 8) * 8 : nameLen;
    }
    if (pos + numClientData * 4 > body.byteLength) return null;
    const clientData: number[] = [];
    for (let j = 0; j < numClientData; j += 1) {
      clientData.push(readUIntLE(body, pos, 4));
      pos += 4;
    }
    if (version === 1 && numClientData % 2 === 1) {
      pos += 4;
    }
    filters.push({ id, optional: (flags & 0x01) !== 0, clientData });
  }
  return filters;
}

function parseDataLayout(body: Uint8Array, offSize: number, lenSize: number): Hdf5Layout | null {
  if (body.byteLength < 2) return null;
  const version = body[0]!;
  const layoutClass = body[1]!;
  if (version !== 3 && version !== 4) return null;

  if (layoutClass === 0) {
    if (body.byteLength < 4) return null;
    const size = readUIntLE(body, 2, 2);
    if (4 + size > body.byteLength) return null;
    return { kind: "compact", data: body.slice(4, 4 + size) };
  }
  if (layoutClass === 1) {
    if (2 + offSize + lenSize > body.byteLength) return null;
    const address = readAddress(body, 2, offSize);
    const size = readUIntLE(body, 2 + offSize, lenSize);
    return { kind: "contiguous", address, size };
  }
  if (layoutClass !== 2) return null;

  if (version === 3) {
    const dimensionality = body[2]!;
    let pos = 3;
    if (pos + offSize + dimensionality * 4 > body.byteLength) return null;
    const btreeAddress = readAddress(body, pos, offSize);
    pos += offSize;
    const chunkDims: number[] = [];
    for (let i = 0; i < dimensionality - 1; i += 1) {
      chunkDims.push(readUIntLE(body, pos, 4));
      pos += 4;
    }
    return { kind: "chunked-v1", btreeAddress, chunkDims };
  }

  // Layout v4 chunked
  const flags = body[2]!;
  const dimensionality = body[3]!;
  const dimSizeEncodedLen = body[4]!;
  let pos = 5;
  if (pos + dimensionality * dimSizeEncodedLen + 1 > body.byteLength) return null;
  const chunkDims: number[] = [];
  for (let i = 0; i < dimensionality; i += 1) {
    chunkDims.push(readUIntLE(body, pos, dimSizeEncodedLen));
    pos += dimSizeEncodedLen;
  }
  const indexType = body[pos++]!;
  if (indexType === 1) {
    let filteredSize: number | null = null;
    let filterMask = 0;
    if ((flags & 0x02) !== 0) {
      filteredSize = readUIntLE(body, pos, lenSize);
      pos += lenSize;
      filterMask = readUIntLE(body, pos, 4);
      pos += 4;
    }
    const address = readAddress(body, pos, offSize);
    return { kind: "chunked-single", address, chunkDims, filteredSize, filterMask };
  }
  if (indexType === 2) {
    const address = readAddress(body, pos, offSize);
    return { kind: "chunked-implicit", address, chunkDims };
  }
  if (indexType === 3) {
    const pageBits = body[pos++]!;
    const address = readAddress(body, pos, offSize);
    return { kind: "chunked-fixed-array", address, chunkDims, pageBits };
  }
  if (indexType === 5) {
    pos += 6; // nodeSize (4) + splitPct (1) + mergePct (1)
    const btreeAddress = readAddress(body, pos, offSize);
    return { kind: "chunked-v2", btreeAddress, chunkDims };
  }
  return null;
}

function unshuffleBytes(src: Uint8Array, elementSize: number): Uint8Array {
  if (elementSize <= 1) return src;
  const count = Math.floor(src.byteLength / elementSize);
  const out = new Uint8Array(src.byteLength);
  for (let byteIndex = 0; byteIndex < elementSize; byteIndex += 1) {
    const laneOffset = byteIndex * count;
    for (let element = 0; element < count; element += 1) {
      out[element * elementSize + byteIndex] = src[laneOffset + element]!;
    }
  }
  const tail = count * elementSize;
  if (tail < src.byteLength) {
    out.set(src.subarray(tail), tail);
  }
  return out;
}

function decodeFilteredChunk(
  raw: Uint8Array,
  filters: readonly Hdf5Filter[],
  filterMask: number,
  elementSize: number,
): Uint8Array | null {
  let data = raw;
  for (let index = filters.length - 1; index >= 0; index -= 1) {
    if ((filterMask & (1 << index)) !== 0) continue;
    const filter = filters[index]!;
    if (filter.id === 3) {
      // Fletcher32 appends a 4-byte checksum.
      if (data.byteLength < 4) return null;
      data = data.subarray(0, data.byteLength - 4);
    } else if (filter.id === 1) {
      data = new Uint8Array(inflateSync(data));
    } else if (filter.id === 2) {
      const width = filter.clientData[0] ?? elementSize;
      data = unshuffleBytes(data, width);
    } else if (!filter.optional) {
      return null;
    }
  }
  return data;
}

function packingFromAttributes(attributes: Map<string, Hdf5Attribute>): Packing {
  const fill = attributes.get("_FillValue");
  const validRange = attributes.get("valid_range");
  const scale = attributes.get("scale_factor");
  const offset = attributes.get("add_offset");
  return {
    fillValue: fill !== undefined && fill.values.length === 1 ? fill.values[0]! : null,
    validRange:
      validRange !== undefined && validRange.values.length === 2
        ? [validRange.values[0]!, validRange.values[1]!]
        : null,
    scale:
      scale !== undefined && scale.values.length === 1
        ? {
            value: scale.values[0]!,
            float32: scale.dtype.kind === "float" && scale.dtype.size === 4,
          }
        : null,
    offset:
      offset !== undefined && offset.values.length === 1
        ? {
            value: offset.values[0]!,
            float32: offset.dtype.kind === "float" && offset.dtype.size === 4,
          }
        : null,
  };
}

function byteWidthForMax(maxValue: number): number {
  let width = 1;
  let limit = 256;
  while (limit <= maxValue && width < 8) {
    width += 1;
    limit *= 256;
  }
  return width;
}

function btreeV2RecordCountWidth(
  nodeSize: number,
  recordSize: number,
  offSize: number,
  depth: number,
): { numRecsWidth: number; totalRecsWidth: number } {
  // Compute the maximum number of records that can fit at each depth, matching
  // H5B2_hdr_init so child-pointer byte widths match libhdf5 exactly.
  const leafMax = Math.floor((nodeSize - 10) / recordSize);
  let maxTotal = leafMax;
  let currentWidth = byteWidthForMax(leafMax);
  for (let level = 1; level <= depth; level += 1) {
    const childPtrSize = offSize + currentWidth + (level > 1 ? byteWidthForMax(maxTotal) : 0);
    const maxInternalRecs = Math.floor(
      (nodeSize - 10 - childPtrSize) / (recordSize + childPtrSize),
    );
    if (level === depth) {
      return {
        numRecsWidth: currentWidth,
        totalRecsWidth: level > 1 ? byteWidthForMax(maxTotal) : 0,
      };
    }
    maxTotal = maxInternalRecs + (maxInternalRecs + 1) * maxTotal;
    currentWidth = byteWidthForMax(maxInternalRecs);
  }
  return { numRecsWidth: currentWidth, totalRecsWidth: 0 };
}

class RangedVariable implements GranuleVariable {
  private readonly header: Hdf5DatasetHeader;
  private readonly flatValues: Float64Array | null;
  private readonly decodedChunks: Map<string, Uint8Array>;
  private readonly contiguousPixels: Map<string, number | null>;

  constructor(
    header: Hdf5DatasetHeader,
    flatValues: Float64Array | null,
    decodedChunks: Map<string, Uint8Array>,
    contiguousPixels: Map<string, number | null>,
  ) {
    this.header = header;
    this.flatValues = flatValues;
    this.decodedChunks = decodedChunks;
    this.contiguousPixels = contiguousPixels;
  }

  attribute(name: string): number {
    const attribute = this.header.attributes.get(name);
    if (attribute === undefined) {
      throw new Error(`granule variable ${this.header.name} has no attribute ${name}`);
    }
    if (attribute.values.length !== 1) {
      throw new Error(`granule attribute ${this.header.name}.${name} is not single-valued`);
    }
    return attribute.values[0]!;
  }

  values(): Float64Array {
    if (this.flatValues === null) {
      throw new Error(`granule variable ${this.header.name} values were not prefetched`);
    }
    return this.flatValues;
  }

  pixel(row: number, column: number): number | null {
    const key = `${row},${column}`;
    if (this.contiguousPixels.has(key)) {
      return this.contiguousPixels.get(key)!;
    }
    if (this.header.layout.kind === "contiguous" || this.header.layout.kind === "compact") {
      throw new Error(
        `granule variable ${this.header.name} pixel (${row}, ${column}) was not prefetched`,
      );
    }
    const [chunkRows, chunkCols] = this.header.layout.chunkDims;
    const chunkRow = Math.floor(row / chunkRows!) * chunkRows!;
    const chunkCol = Math.floor(column / chunkCols!) * chunkCols!;
    const chunk = this.decodedChunks.get(`${chunkRow},${chunkCol}`);
    if (chunk === undefined) {
      // Unallocated chunk in HDF5 reads as fill value (null when _FillValue matches).
      return maskAndScale(this.header.packing.fillValue ?? 0, this.header.packing);
    }
    const localRow = row - chunkRow;
    const localCol = column - chunkCol;
    const elemIndex = localRow * chunkCols! + localCol;
    const view = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    const raw = readNumberAt(view, elemIndex * this.header.dtype.size, this.header.dtype);
    return maskAndScale(raw, this.header.packing);
  }
}

export class RangedGranule implements GranuleReader {
  private readonly buffer: RangeBuffer;
  private readonly offSize: number;
  private readonly lenSize: number;
  private readonly links: Map<string, number>;
  private readonly headers = new Map<string, Hdf5DatasetHeader>();
  private readonly variables = new Map<string, RangedVariable>();

  constructor(buffer: RangeBuffer, offSize: number, lenSize: number, links: Map<string, number>) {
    this.buffer = buffer;
    this.offSize = offSize;
    this.lenSize = lenSize;
    this.links = links;
  }

  get fullBytes(): Uint8Array | null {
    return this.buffer.fullBytes;
  }

  variable(name: string): GranuleVariable {
    const variable = this.variables.get(name);
    if (variable === undefined) {
      throw new Error(`granule has no variable ${name}`);
    }
    return variable;
  }

  /** Prefetches goes_imager_projection attributes plus the 1-D x and y scan-angle axes. */
  async prepareNavigation(): Promise<boolean> {
    const proj = await this.loadDatasetHeader("goes_imager_projection");
    const xHeader = await this.loadDatasetHeader("x");
    const yHeader = await this.loadDatasetHeader("y");
    if (proj === null || xHeader === null || yHeader === null) return false;

    const xValues = await this.read1DValues(xHeader);
    const yValues = await this.read1DValues(yHeader);
    if (xValues === null || yValues === null) return false;

    this.variables.set(
      "goes_imager_projection",
      new RangedVariable(proj, null, new Map(), new Map()),
    );
    this.variables.set("x", new RangedVariable(xHeader, xValues, new Map(), new Map()));
    this.variables.set("y", new RangedVariable(yHeader, yValues, new Map(), new Map()));
    return true;
  }

  /** Prefetches only the compressed chunks (or pixel spans) needed to sample `coords` across `variableNames`. */
  async preparePixels(
    variableNames: readonly string[],
    coords: readonly (readonly [number, number])[],
  ): Promise<boolean> {
    const headers: Hdf5DatasetHeader[] = [];
    for (const name of variableNames) {
      const header = await this.loadDatasetHeader(name);
      if (header === null || header.shape.length !== 2) return false;
      for (const filter of header.filters) {
        if (!filter.optional && filter.id !== 1 && filter.id !== 2 && filter.id !== 3) {
          return false;
        }
      }
      headers.push(header);
    }

    interface PlannedChunkVar {
      header: Hdf5DatasetHeader;
      chunkLocations: Map<string, ChunkLocation>;
      contiguousRanges: Array<{ row: number; col: number; offset: number; length: number }>;
    }

    const planned: PlannedChunkVar[] = [];
    const fetchQueue: Array<{ offset: number; length: number }> = [];

    for (const header of headers) {
      const chunkLocations = new Map<string, ChunkLocation>();
      const contiguousRanges: Array<{ row: number; col: number; offset: number; length: number }> =
        [];
      if (header.layout.kind === "contiguous") {
        if (header.layout.address !== null) {
          const cols = header.shape[1]!;
          for (const [row, col] of coords) {
            const offset = header.layout.address + (row * cols + col) * header.dtype.size;
            contiguousRanges.push({ row, col, offset, length: header.dtype.size });
            fetchQueue.push({ offset, length: header.dtype.size });
          }
        }
      } else if (header.layout.kind === "compact") {
        // Already inline.
      } else {
        const [chunkRows, chunkCols] = header.layout.chunkDims;
        const neededChunks = new Map<string, readonly [number, number]>();
        for (const [row, col] of coords) {
          if (row < 0 || row >= header.shape[0]! || col < 0 || col >= header.shape[1]!) {
            return false;
          }
          const cy = Math.floor(row / chunkRows!) * chunkRows!;
          const cx = Math.floor(col / chunkCols!) * chunkCols!;
          neededChunks.set(`${cy},${cx}`, [cy, cx]);
        }
        const located = await this.locateChunks2D(header, [...neededChunks.values()]);
        if (located === null || located.size < neededChunks.size) return false;
        for (const [key, location] of located) {
          chunkLocations.set(key, location);
          fetchQueue.push({ offset: location.offset, length: location.length });
        }
      }
      planned.push({ header, chunkLocations, contiguousRanges });
    }

    await this.buffer.prefetchRanges(fetchQueue);

    for (const plan of planned) {
      const { header, chunkLocations, contiguousRanges } = plan;
      const decodedChunks = new Map<string, Uint8Array>();
      const contiguousPixels = new Map<string, number | null>();

      if (header.layout.kind === "compact") {
        const cols = header.shape[1]!;
        const view = new DataView(
          header.layout.data.buffer,
          header.layout.data.byteOffset,
          header.layout.data.byteLength,
        );
        for (const [row, col] of coords) {
          const raw = readNumberAt(view, (row * cols + col) * header.dtype.size, header.dtype);
          contiguousPixels.set(`${row},${col}`, maskAndScale(raw, header.packing));
        }
      } else if (header.layout.kind === "contiguous") {
        if (header.layout.address === null) {
          for (const [row, col] of coords) {
            contiguousPixels.set(
              `${row},${col}`,
              maskAndScale(header.packing.fillValue ?? 0, header.packing),
            );
          }
        } else {
          for (const item of contiguousRanges) {
            const bytes = await this.buffer.ensure(item.offset, item.length, item.length);
            if (bytes === null) return false;
            const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
            const raw = readNumberAt(view, 0, header.dtype);
            contiguousPixels.set(`${item.row},${item.col}`, maskAndScale(raw, header.packing));
          }
        }
      } else {
        const [chunkRows, chunkCols] = header.layout.chunkDims;
        const expectedBytes = chunkRows! * chunkCols! * header.dtype.size;
        for (const [key, location] of chunkLocations) {
          const compressed = await this.buffer.ensure(
            location.offset,
            location.length,
            location.length,
          );
          if (compressed === null) return false;
          const decoded = decodeFilteredChunk(
            compressed,
            header.filters,
            location.filterMask,
            header.dtype.size,
          );
          if (decoded === null || decoded.byteLength < expectedBytes) return false;
          decodedChunks.set(key, decoded);
        }
      }
      this.variables.set(
        header.name,
        new RangedVariable(header, null, decodedChunks, contiguousPixels),
      );
    }

    return true;
  }

  private async read1DValues(header: Hdf5DatasetHeader): Promise<Float64Array | null> {
    if (header.shape.length !== 1) return null;
    const count = header.shape[0]!;
    const byteLength = count * header.dtype.size;
    let rawBytes: Uint8Array | null = null;
    if (header.layout.kind === "compact") {
      rawBytes = header.layout.data;
    } else if (header.layout.kind === "contiguous") {
      if (header.layout.address === null) return null;
      rawBytes = await this.buffer.ensure(header.layout.address, byteLength, byteLength);
    } else {
      return null;
    }
    if (rawBytes === null || rawBytes.byteLength < byteLength) return null;
    const view = new DataView(rawBytes.buffer, rawBytes.byteOffset, rawBytes.byteLength);
    const scaled = new Float64Array(count);
    for (let index = 0; index < count; index += 1) {
      const value = maskAndScale(
        readNumberAt(view, index * header.dtype.size, header.dtype),
        header.packing,
      );
      scaled[index] = value === null ? Number.NaN : value;
    }
    return scaled;
  }

  private async loadDatasetHeader(name: string): Promise<Hdf5DatasetHeader | null> {
    const cached = this.headers.get(name);
    if (cached !== undefined) return cached;
    const address = this.links.get(name);
    if (address === undefined) return null;

    const messages = await collectObjectHeaderMessages(
      this.buffer,
      address,
      this.offSize,
      this.lenSize,
    );
    if (messages === null) return null;

    let shape: number[] | null = null;
    let dtype: Hdf5NumericType | null = null;
    let layout: Hdf5Layout | null = null;
    let filters: Hdf5Filter[] = [];
    const attributes = new Map<string, Hdf5Attribute>();
    let denseAttrInfo: { frhpAddr: number | null; bthdAddr: number | null } | null = null;

    for (const msg of messages) {
      if (msg.type === 0x01) {
        shape = parseDataspace(msg.body, 0, this.lenSize);
      } else if (msg.type === 0x03) {
        dtype = parseNumericDatatype(msg.body, 0);
      } else if (msg.type === 0x08) {
        layout = parseDataLayout(msg.body, this.offSize, this.lenSize);
      } else if (msg.type === 0x0b) {
        const parsed = parseFilterPipeline(msg.body);
        if (parsed === null) return null;
        filters = parsed;
      } else if (msg.type === 0x0c) {
        const attr = parseAttributeMessage(msg.body, this.lenSize);
        if (attr !== null) attributes.set(attr.name, attr);
      } else if (msg.type === 0x15) {
        denseAttrInfo = parseDenseInfoMessage(msg.body, this.offSize, 2);
      }
    }

    if (
      denseAttrInfo !== null &&
      denseAttrInfo.frhpAddr !== null &&
      denseAttrInfo.bthdAddr !== null
    ) {
      const denseBodies = await readDenseHeapObjects(
        this.buffer,
        denseAttrInfo.frhpAddr,
        denseAttrInfo.bthdAddr,
        this.offSize,
        this.lenSize,
      );
      if (denseBodies === null) return null;
      for (const body of denseBodies) {
        const attr = parseAttributeMessage(body, this.lenSize);
        if (attr !== null) attributes.set(attr.name, attr);
      }
    }

    if (shape === null || dtype === null || layout === null) return null;
    const header: Hdf5DatasetHeader = {
      name,
      shape,
      dtype,
      layout,
      filters,
      attributes,
      packing: packingFromAttributes(attributes),
    };
    this.headers.set(name, header);
    return header;
  }

  private async locateChunks2D(
    header: Hdf5DatasetHeader,
    targets: ReadonlyArray<readonly [number, number]>,
  ): Promise<Map<string, ChunkLocation> | null> {
    const layout = header.layout;
    const found = new Map<string, ChunkLocation>();

    if (layout.kind === "chunked-v1") {
      if (layout.btreeAddress === null) return found;
      const ok = await searchV1ChunkBtree2D(
        this.buffer,
        layout.btreeAddress,
        this.offSize,
        targets,
        found,
      );
      return ok ? found : null;
    }

    if (layout.kind === "chunked-single") {
      if (layout.address === null) return found;
      const [chunkRows, chunkCols] = layout.chunkDims;
      const rawSize = chunkRows! * chunkCols! * header.dtype.size;
      const length = layout.filteredSize ?? rawSize;
      for (const [cy, cx] of targets) {
        if (cy === 0 && cx === 0) {
          found.set("0,0", { offset: layout.address, length, filterMask: layout.filterMask });
        }
      }
      return found;
    }

    if (layout.kind === "chunked-implicit") {
      if (layout.address === null) return found;
      const [chunkRows, chunkCols] = layout.chunkDims;
      const chunksAcross = Math.ceil(header.shape[1]! / chunkCols!);
      const chunkBytes = chunkRows! * chunkCols! * header.dtype.size;
      for (const [cy, cx] of targets) {
        const linearIndex = (cy / chunkRows!) * chunksAcross + cx / chunkCols!;
        found.set(`${cy},${cx}`, {
          offset: layout.address + linearIndex * chunkBytes,
          length: chunkBytes,
          filterMask: 0,
        });
      }
      return found;
    }

    if (layout.kind === "chunked-v2") {
      if (layout.btreeAddress === null) return found;
      const ok = await searchV2ChunkBtree2D(
        this.buffer,
        layout.btreeAddress,
        this.offSize,
        this.lenSize,
        header.filters.length > 0,
        header.shape,
        layout.chunkDims,
        header.dtype.size,
        targets,
        found,
      );
      return ok ? found : null;
    }

    if (layout.kind === "chunked-fixed-array") {
      if (layout.address === null) return found;
      const ok = await searchFixedArray2D(
        this.buffer,
        layout.address,
        this.offSize,
        this.lenSize,
        header.filters.length > 0,
        header.shape,
        layout.chunkDims,
        header.dtype.size,
        targets,
        found,
      );
      return ok ? found : null;
    }

    return null;
  }
}

/**
 * Opens an HDF5 (NetCDF-4) granule for HTTP byte-range chunk reading.
 * Returns `{ granule: null, fullBytes }` when the file uses an unsupported
 * HDF5 structure so callers can fall back transparently to `openGranule`.
 */
export async function openRangedGranule(readRange: RangeReader): Promise<RangedGranuleOpenResult> {
  const buffer = new RangeBuffer(readRange);
  const prefix = await buffer.ensure(0, HDF5_SIGNATURE.length, INITIAL_PREFIX_BYTES);
  if (prefix === null || !hasHdf5Signature(prefix)) {
    throw new Error(
      "granule bytes do not start with the HDF5 signature — the transport " +
        "served something that is not an HDF5 file",
    );
  }
  const sbHead = await buffer.ensure(0, 12, INITIAL_PREFIX_BYTES);
  if (sbHead === null) return { granule: null, fullBytes: buffer.fullBytes };
  const version = sbHead[8]!;
  if (version !== 2 && version !== 3) {
    return { granule: null, fullBytes: buffer.fullBytes };
  }
  const offSize = sbHead[9]!;
  const lenSize = sbHead[10]!;
  if ((offSize !== 4 && offSize !== 8) || (lenSize !== 4 && lenSize !== 8)) {
    return { granule: null, fullBytes: buffer.fullBytes };
  }
  const sbBytes = await buffer.ensure(0, 12 + 4 * offSize + 4, INITIAL_PREFIX_BYTES);
  if (sbBytes === null) return { granule: null, fullBytes: buffer.fullBytes };
  const baseAddr = readAddress(sbBytes, 12, offSize);
  const rootOhdrAddr = readAddress(sbBytes, 12 + 3 * offSize, offSize);
  if (baseAddr !== 0 || rootOhdrAddr === null) {
    return { granule: null, fullBytes: buffer.fullBytes };
  }

  const rootMessages = await collectObjectHeaderMessages(buffer, rootOhdrAddr, offSize, lenSize);
  if (rootMessages === null) return { granule: null, fullBytes: buffer.fullBytes };

  const links = new Map<string, number>();
  let denseLinkInfo: { frhpAddr: number | null; bthdAddr: number | null } | null = null;
  for (const msg of rootMessages) {
    if (msg.type === 0x06) {
      const link = parseLinkMessage(msg.body, offSize);
      if (link !== null) links.set(link.name, link.address);
    } else if (msg.type === 0x02) {
      denseLinkInfo = parseDenseInfoMessage(msg.body, offSize, 8);
    }
  }
  if (
    denseLinkInfo !== null &&
    denseLinkInfo.frhpAddr !== null &&
    denseLinkInfo.bthdAddr !== null
  ) {
    const denseBodies = await readDenseHeapObjects(
      buffer,
      denseLinkInfo.frhpAddr,
      denseLinkInfo.bthdAddr,
      offSize,
      lenSize,
    );
    if (denseBodies === null) return { granule: null, fullBytes: buffer.fullBytes };
    for (const body of denseBodies) {
      const link = parseLinkMessage(body, offSize);
      if (link !== null) links.set(link.name, link.address);
    }
  }

  return {
    granule: new RangedGranule(buffer, offSize, lenSize, links),
    fullBytes: buffer.fullBytes,
  };
}

function parseDenseInfoMessage(
  body: Uint8Array,
  offSize: number,
  creationIndexBytes: number,
): { frhpAddr: number | null; bthdAddr: number | null } | null {
  if (body.byteLength < 2 || body[0] !== 0) return null;
  const flags = body[1]!;
  let pos = 2;
  if ((flags & 0x01) !== 0) pos += creationIndexBytes;
  if (pos + 2 * offSize > body.byteLength) return null;
  const frhpAddr = readAddress(body, pos, offSize);
  const bthdAddr = readAddress(body, pos + offSize, offSize);
  return { frhpAddr, bthdAddr };
}

async function collectObjectHeaderMessages(
  buffer: RangeBuffer,
  address: number,
  offSize: number,
  lenSize: number,
): Promise<Array<{ type: number; body: Uint8Array }> | null> {
  const head = await buffer.ensure(address, 34);
  if (head === null || ascii4(head, 0) !== "OHDR" || head[4] !== 2) return null;
  const flags = head[5]!;
  let pos = 6;
  if ((flags & 0x20) !== 0) pos += 16;
  if ((flags & 0x10) !== 0) pos += 4;
  const chunk0SizeWidth = 1 << (flags & 0x03);
  if (chunk0SizeWidth > 4) return null;
  const chunk0Size = readUIntLE(head, pos, chunk0SizeWidth);
  pos += chunk0SizeWidth;
  const fullChunk = await buffer.ensure(address, pos + chunk0Size);
  if (fullChunk === null) return null;

  const orderTracked = (flags & 0x04) !== 0;
  const messages: Array<{ type: number; body: Uint8Array }> = [];
  const continuations: Array<{ addr: number; len: number }> = [];

  const scanChunk = (bytes: Uint8Array, start: number, stop: number): boolean => {
    let cursor = start;
    while (cursor + 4 <= stop) {
      const mtype = bytes[cursor]!;
      const msize = readUIntLE(bytes, cursor + 1, 2);
      const mflags = bytes[cursor + 3]!;
      cursor += 4;
      if (orderTracked) cursor += 2;
      if (cursor + msize > stop) break;
      if ((mflags & 0x02) !== 0) {
        // Shared object header message (SOHM) — fall back to h5wasm.
        return false;
      }
      const body = bytes.subarray(cursor, cursor + msize);
      if (mtype === 0x10) {
        if (msize < offSize + lenSize) return false;
        const contAddr = readAddress(body, 0, offSize);
        const contLen = readUIntLE(body, offSize, lenSize);
        if (contAddr !== null && contLen >= 8) {
          continuations.push({ addr: contAddr, len: contLen });
        }
      } else if (mtype !== 0x00) {
        messages.push({ type: mtype, body });
      }
      cursor += msize;
    }
    return true;
  };

  if (!scanChunk(fullChunk, pos, pos + chunk0Size)) return null;

  for (let index = 0; index < continuations.length; index += 1) {
    const cont = continuations[index]!;
    const contBytes = await buffer.ensure(cont.addr, cont.len);
    if (contBytes === null || ascii4(contBytes, 0) !== "OCHK") return null;
    if (!scanChunk(contBytes, 4, cont.len - 4)) return null;
  }

  return messages;
}

async function parseFrhp(
  buffer: RangeBuffer,
  address: number,
  offSize: number,
  lenSize: number,
): Promise<ParsedFrhp | null> {
  const size = 24 + 12 * lenSize + 3 * offSize + 8;
  const bytes = await buffer.ensure(address, size);
  if (bytes === null || ascii4(bytes, 0) !== "FRHP" || bytes[4] !== 0) return null;
  const heapIdLen = readUIntLE(bytes, 5, 2);
  const ioFilterLen = readUIntLE(bytes, 7, 2);
  if (ioFilterLen !== 0) return null;
  const flags = bytes[9]!;
  const maxManagedSize = readUIntLE(bytes, 10, 4);
  let pos = 14;
  // nextHugeId (len), hugeBtree (off), freeSpace (len), freeMgr (off),
  // managedSpace (len), allocManaged (len), iterOffset (len), numManaged (len),
  // sizeHuge (len), numHuge (len), sizeTiny (len), numTiny (len)
  pos += 10 * lenSize + 2 * offSize;
  const tableWidth = readUIntLE(bytes, pos, 2);
  pos += 2;
  const startingBlockSize = readUIntLE(bytes, pos, lenSize);
  pos += lenSize;
  const maxDirectBlockSize = readUIntLE(bytes, pos, lenSize);
  pos += lenSize;
  const maxHeapSizeBits = readUIntLE(bytes, pos, 2);
  pos += 4; // maxHeapSizeBits + startingNumRowsRootIndirect
  const rootBlockAddr = readAddress(bytes, pos, offSize);
  pos += offSize;
  const currentNumRowsRootIndirect = readUIntLE(bytes, pos, 2);

  const offsetBytes = Math.ceil(maxHeapSizeBits / 8);
  const lengthBytes = Math.min(
    byteWidthForMax(maxDirectBlockSize),
    byteWidthForMax(maxManagedSize),
  );
  return {
    heapIdLen,
    checksumDirectBlocks: (flags & 0x02) !== 0,
    maxDirectBlockSize,
    maxManagedSize,
    maxHeapSizeBits,
    tableWidth,
    startingBlockSize,
    rootBlockAddr,
    currentNumRowsRootIndirect,
    offsetBytes,
    lengthBytes,
  };
}

async function resolveFrhpManagedObject(
  buffer: RangeBuffer,
  frhp: ParsedFrhp,
  heapId: Uint8Array,
  offSize: number,
): Promise<Uint8Array | null> {
  if (frhp.rootBlockAddr === null || heapId.byteLength < 1 + frhp.offsetBytes + frhp.lengthBytes) {
    return null;
  }
  const idType = (heapId[0]! >> 4) & 0x03;
  if (idType !== 0) return null; // managed objects only
  const heapOffset = readUIntLE(heapId, 1, frhp.offsetBytes);
  const objLen = readUIntLE(heapId, 1 + frhp.offsetBytes, frhp.lengthBytes);

  if (frhp.currentNumRowsRootIndirect === 0) {
    return buffer.ensure(frhp.rootBlockAddr + heapOffset, objLen);
  }

  // Locate (row, col) in the doubling table of the root indirect block (FHIB).
  const maxDirectRows = Math.floor(Math.log2(frhp.maxDirectBlockSize / frhp.startingBlockSize)) + 2;
  let row = 0;
  let rowStart = 0;
  let blockSize = frhp.startingBlockSize;
  while (row < frhp.currentNumRowsRootIndirect) {
    blockSize = row < 2 ? frhp.startingBlockSize : frhp.startingBlockSize * 2 ** (row - 1);
    const rowSpan = blockSize * frhp.tableWidth;
    if (heapOffset < rowStart + rowSpan) break;
    rowStart += rowSpan;
    row += 1;
  }
  if (row >= maxDirectRows || row >= frhp.currentNumRowsRootIndirect) {
    // Nested indirect block — uncommon for root links/attrs; fall back to h5wasm.
    return null;
  }
  const col = Math.floor((heapOffset - rowStart) / blockSize);
  const offsetInBlock = heapOffset - rowStart - col * blockSize;

  // FHIB header: "FHIB" (4) + ver (1) + heapAddr (offSize) + blockOffset (offsetBytes)
  const fhibHeaderSize = 5 + offSize + frhp.offsetBytes;
  const entryIndex = row * frhp.tableWidth + col;
  const entryBytes = await buffer.ensure(
    frhp.rootBlockAddr + fhibHeaderSize + entryIndex * offSize,
    offSize,
  );
  if (entryBytes === null) return null;
  const directBlockAddr = readAddress(entryBytes, 0, offSize);
  if (directBlockAddr === null) return null;
  return buffer.ensure(directBlockAddr + offsetInBlock, objLen);
}

async function parseBthd(
  buffer: RangeBuffer,
  address: number,
  offSize: number,
  lenSize: number,
): Promise<ParsedBthd | null> {
  const bytes = await buffer.ensure(address, 18 + offSize + lenSize + 4);
  if (bytes === null || ascii4(bytes, 0) !== "BTHD" || bytes[4] !== 0) return null;
  const type = bytes[5]!;
  const nodeSize = readUIntLE(bytes, 6, 4);
  const recordSize = readUIntLE(bytes, 10, 2);
  const depth = readUIntLE(bytes, 12, 2);
  const rootNodeAddr = readAddress(bytes, 16, offSize);
  const numRecordsInRoot = readUIntLE(bytes, 16 + offSize, 2);
  const totalRecords = readUIntLE(bytes, 18 + offSize, lenSize);
  return { type, nodeSize, recordSize, depth, rootNodeAddr, numRecordsInRoot, totalRecords };
}

async function collectV2BtreeRecords(
  buffer: RangeBuffer,
  bthd: ParsedBthd,
  offSize: number,
  nodeAddr: number,
  numRecords: number,
  depth: number,
  out: Uint8Array[],
): Promise<boolean> {
  const nodeBytes = await buffer.ensure(nodeAddr, bthd.nodeSize);
  if (nodeBytes === null) return false;
  const expectedSig = depth === 0 ? "BTLF" : "BTIN";
  if (ascii4(nodeBytes, 0) !== expectedSig || nodeBytes[4] !== 0 || nodeBytes[5] !== bthd.type) {
    return false;
  }
  let pos = 6;
  for (let i = 0; i < numRecords; i += 1) {
    out.push(nodeBytes.subarray(pos, pos + bthd.recordSize));
    pos += bthd.recordSize;
  }
  if (depth === 0) return true;

  const { numRecsWidth, totalRecsWidth } = btreeV2RecordCountWidth(
    bthd.nodeSize,
    bthd.recordSize,
    offSize,
    depth,
  );
  for (let i = 0; i <= numRecords; i += 1) {
    const childAddr = readAddress(nodeBytes, pos, offSize);
    pos += offSize;
    const childNumRecs = readUIntLE(nodeBytes, pos, numRecsWidth);
    pos += numRecsWidth + totalRecsWidth;
    if (childAddr !== null && childNumRecs > 0) {
      const ok = await collectV2BtreeRecords(
        buffer,
        bthd,
        offSize,
        childAddr,
        childNumRecs,
        depth - 1,
        out,
      );
      if (!ok) return false;
    }
  }
  return true;
}

async function readDenseHeapObjects(
  buffer: RangeBuffer,
  frhpAddr: number,
  bthdAddr: number,
  offSize: number,
  lenSize: number,
): Promise<Uint8Array[] | null> {
  const frhp = await parseFrhp(buffer, frhpAddr, offSize, lenSize);
  const bthd = await parseBthd(buffer, bthdAddr, offSize, lenSize);
  if (frhp === null || bthd === null) return null;
  if (bthd.rootNodeAddr === null || bthd.totalRecords === 0) return [];
  // Type 5 (link name index): [hash (4), heapId (heapIdLen)]
  // Type 8 (attribute name index): [heapId (heapIdLen), msgFlags (1), creationOrder (4), hash (4)]
  const heapIdOffset = bthd.type === 5 ? 4 : bthd.type === 8 ? 0 : -1;
  const expectedRecordSize =
    bthd.type === 5 ? 4 + frhp.heapIdLen : bthd.type === 8 ? frhp.heapIdLen + 9 : -1;
  if (heapIdOffset === -1 || bthd.recordSize !== expectedRecordSize) {
    return null;
  }
  const records: Uint8Array[] = [];
  const ok = await collectV2BtreeRecords(
    buffer,
    bthd,
    offSize,
    bthd.rootNodeAddr,
    bthd.numRecordsInRoot,
    bthd.depth,
    records,
  );
  if (!ok) return null;
  const bodies: Uint8Array[] = [];
  for (const record of records) {
    const heapId = record.subarray(heapIdOffset, heapIdOffset + frhp.heapIdLen);
    const body = await resolveFrhpManagedObject(buffer, frhp, heapId, offSize);
    if (body === null) return null;
    bodies.push(body);
  }
  return bodies;
}

function compareCoords2D(a: readonly [number, number], b: readonly [number, number]): number {
  return a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1];
}

async function searchV1ChunkBtree2D(
  buffer: RangeBuffer,
  nodeAddr: number,
  offSize: number,
  targets: ReadonlyArray<readonly [number, number]>,
  out: Map<string, ChunkLocation>,
): Promise<boolean> {
  // Header: "TREE" (4) + nodeType (1) + nodeLevel (1) + entriesUsed (2) + left (off) + right (off)
  const headerSize = 8 + 2 * offSize;
  const head = await buffer.ensure(nodeAddr, headerSize);
  if (head === null || ascii4(head, 0) !== "TREE" || head[4] !== 1) return false;
  const nodeLevel = head[5]!;
  const entriesUsed = readUIntLE(head, 6, 2);
  // Key for 2D chunked dataset (dimensionality = 3): chunkSize (4) + filterMask (4) + 3 × u64 (24) = 32 bytes.
  const keySize = 32;
  const nodeSize = headerSize + entriesUsed * (keySize + offSize) + keySize;
  const node = await buffer.ensure(nodeAddr, nodeSize);
  if (node === null) return false;

  const keys: Array<{
    size: number;
    filterMask: number;
    coords: readonly [number, number];
  }> = [];
  const children: Array<number | null> = [];
  let pos = headerSize;
  for (let i = 0; i <= entriesUsed; i += 1) {
    const size = readUIntLE(node, pos, 4);
    const filterMask = readUIntLE(node, pos + 4, 4);
    const cy = readUIntLE(node, pos + 8, 8);
    const cx = readUIntLE(node, pos + 16, 8);
    keys.push({ size, filterMask, coords: [cy, cx] });
    pos += keySize;
    if (i < entriesUsed) {
      children.push(readAddress(node, pos, offSize));
      pos += offSize;
    }
  }

  if (nodeLevel === 0) {
    for (let i = 0; i < entriesUsed; i += 1) {
      const key = keys[i]!;
      const childAddr = children[i]!;
      if (childAddr === null) continue;
      for (const target of targets) {
        if (target[0] === key.coords[0] && target[1] === key.coords[1]) {
          out.set(`${target[0]},${target[1]}`, {
            offset: childAddr,
            length: key.size,
            filterMask: key.filterMask,
          });
        }
      }
    }
    return true;
  }

  for (let i = 0; i < entriesUsed; i += 1) {
    const childAddr = children[i]!;
    if (childAddr === null) continue;
    const low = keys[i]!.coords;
    const high = keys[i + 1]!.coords;
    const isLast = i === entriesUsed - 1;
    const matching = targets.filter((target) => {
      if (compareCoords2D(target, low) < 0) return false;
      const cmpHigh = compareCoords2D(target, high);
      return isLast ? cmpHigh <= 0 : cmpHigh < 0;
    });
    if (matching.length > 0) {
      const ok = await searchV1ChunkBtree2D(buffer, childAddr, offSize, matching, out);
      if (!ok) return false;
    }
  }
  return true;
}

async function searchV2ChunkBtree2D(
  buffer: RangeBuffer,
  bthdAddr: number,
  offSize: number,
  lenSize: number,
  filtered: boolean,
  shape: readonly number[],
  chunkDims: readonly number[],
  elementSize: number,
  targets: ReadonlyArray<readonly [number, number]>,
  out: Map<string, ChunkLocation>,
): Promise<boolean> {
  const bthd = await parseBthd(buffer, bthdAddr, offSize, lenSize);
  if (bthd === null) return false;
  if (bthd.rootNodeAddr === null || bthd.totalRecords === 0) return true;
  if (bthd.type !== (filtered ? 11 : 10)) return false;

  const records: Uint8Array[] = [];
  const ok = await collectV2BtreeRecords(
    buffer,
    bthd,
    offSize,
    bthd.rootNodeAddr,
    bthd.numRecordsInRoot,
    bthd.depth,
    records,
  );
  if (!ok) return false;

  const targetKeys = new Set(targets.map(([cy, cx]) => `${cy},${cx}`));
  const chunkBytes = chunkDims[0]! * chunkDims[1]! * elementSize;
  const chunkSizeWidth = filtered ? bthd.recordSize - offSize - 4 - 16 : 0;
  if (filtered && (chunkSizeWidth < 1 || chunkSizeWidth > 8)) return false;

  for (const record of records) {
    let pos = 0;
    const address = readAddress(record, pos, offSize);
    pos += offSize;
    let length = chunkBytes;
    let filterMask = 0;
    if (filtered) {
      length = readUIntLE(record, pos, chunkSizeWidth);
      pos += chunkSizeWidth;
      filterMask = readUIntLE(record, pos, 4);
      pos += 4;
    }
    const scaledY = readUIntLE(record, pos, 8);
    const scaledX = readUIntLE(record, pos + 8, 8);
    // HDF5 v2 chunk B-tree stores scaled chunk indices (chunk coord / chunkDim).
    const cy = scaledY * chunkDims[0]!;
    const cx = scaledX * chunkDims[1]!;
    if (address !== null && cy < shape[0]! && cx < shape[1]! && targetKeys.has(`${cy},${cx}`)) {
      out.set(`${cy},${cx}`, { offset: address, length, filterMask });
    }
  }
  return true;
}

async function searchFixedArray2D(
  buffer: RangeBuffer,
  fahdAddr: number,
  offSize: number,
  lenSize: number,
  filtered: boolean,
  shape: readonly number[],
  chunkDims: readonly number[],
  elementSize: number,
  targets: ReadonlyArray<readonly [number, number]>,
  out: Map<string, ChunkLocation>,
): Promise<boolean> {
  // FAHD: "FAHD" (4) + ver (1) + clientId (1) + entrySize (1) + pageBits (1) + maxEntries (len) + dataBlockAddr (off)
  const fahdSize = 8 + lenSize + offSize + 4;
  const fahd = await buffer.ensure(fahdAddr, fahdSize);
  if (fahd === null || ascii4(fahd, 0) !== "FAHD" || fahd[4] !== 0) return false;
  const clientId = fahd[5]!;
  if (clientId !== (filtered ? 1 : 0)) return false;
  const entrySize = fahd[6]!;
  const pageBits = fahd[7]!;
  const maxEntries = readUIntLE(fahd, 8, lenSize);
  const dataBlockAddr = readAddress(fahd, 8 + lenSize, offSize);
  if (dataBlockAddr === null) return true;

  const entriesPerPage = 1 << pageBits;
  // Paged FADB adds a page-init bitmap and per-page checksums; fall back for paged arrays.
  if (maxEntries > entriesPerPage) return false;

  const headerSize = 6 + offSize;
  const fadb = await buffer.ensure(dataBlockAddr, headerSize + maxEntries * entrySize + 4);
  if (fadb === null || ascii4(fadb, 0) !== "FADB" || fadb[4] !== 0) return false;

  const chunksAcross = Math.ceil(shape[1]! / chunkDims[1]!);
  const chunkBytes = chunkDims[0]! * chunkDims[1]! * elementSize;
  const chunkSizeWidth = filtered ? entrySize - offSize - 4 : 0;

  for (const [cy, cx] of targets) {
    const linearIndex = (cy / chunkDims[0]!) * chunksAcross + cx / chunkDims[1]!;
    if (linearIndex >= maxEntries) continue;
    const pos = headerSize + linearIndex * entrySize;
    const address = readAddress(fadb, pos, offSize);
    if (address === null) continue;
    const length = filtered ? readUIntLE(fadb, pos + offSize, chunkSizeWidth) : chunkBytes;
    const filterMask = filtered ? readUIntLE(fadb, pos + offSize + chunkSizeWidth, 4) : 0;
    out.set(`${cy},${cx}`, { offset: address, length, filterMask });
  }
  return true;
}
