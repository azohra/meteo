function checkBounds(bytes: Uint8Array, offset: number, size: number): void {
  if (offset < 0 || offset + size > bytes.length) {
    throw new RangeError(
      `byte read past end of buffer (offset ${offset}, size ${size}, length ${bytes.length})`,
    );
  }
}

export function u8(bytes: Uint8Array, offset: number): number {
  checkBounds(bytes, offset, 1);
  return bytes[offset]!;
}

export function u16(bytes: Uint8Array, offset: number): number {
  checkBounds(bytes, offset, 2);
  return (bytes[offset]! << 8) | bytes[offset + 1]!;
}

export function u32(bytes: Uint8Array, offset: number): number {
  checkBounds(bytes, offset, 4);
  return (
    ((bytes[offset]! << 24) |
      (bytes[offset + 1]! << 16) |
      (bytes[offset + 2]! << 8) |
      bytes[offset + 3]!) >>>
    0
  );
}

export function u64(bytes: Uint8Array, offset: number): number {
  const high = u32(bytes, offset);
  const low = u32(bytes, offset + 4);
  const value = high * 0x100000000 + low;
  if (value > Number.MAX_SAFE_INTEGER) {
    throw new Error(`64-bit value at byte ${offset} exceeds 2^53 - 1`);
  }
  return value;
}

// GRIB2 signed fields are sign-and-magnitude (top bit is a sign), not
// two's complement.
export function i8sm(bytes: Uint8Array, offset: number): number {
  const raw = u8(bytes, offset);
  return raw & 0x80 ? -(raw & 0x7f) : raw;
}

export function i16sm(bytes: Uint8Array, offset: number): number {
  const raw = u16(bytes, offset);
  return raw & 0x8000 ? -(raw & 0x7fff) : raw;
}

export function i32sm(bytes: Uint8Array, offset: number): number {
  const raw = u32(bytes, offset);
  return raw & 0x80000000 ? -(raw & 0x7fffffff) : raw;
}

export function float32be(bytes: Uint8Array, offset: number): number {
  checkBounds(bytes, offset, 4);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return view.getFloat32(offset, false);
}

/** All bits set in an n-bit unsigned field — GRIB2's "value is missing"
 * encoding for optional numeric octets. */
export function allOnes(bits: number): number {
  if (bits === 0) return 0;
  if (bits <= 31) return (-1 >>> (32 - bits)) >>> 0;
  if (bits === 32) return 0xffffffff;
  return 2 ** bits - 1;
}

export class BitReader {
  private readonly bytes: Uint8Array;
  private readonly totalBits: number;
  private bytePos: number;
  // Valid unread bits sit in the lowest `bitsLeft` bits of `buf`; upper bits
  // may hold previously read data and are masked off on extract.
  private buf: number;
  private bitsLeft: number;

  constructor(bytes: Uint8Array, startBit = 0) {
    if (startBit < 0 || !Number.isInteger(startBit)) {
      throw new RangeError(`BitReader startBit must be a non-negative integer, got ${startBit}`);
    }
    this.bytes = bytes;
    this.totalBits = bytes.length * 8;
    if (startBit >= this.totalBits) {
      this.bytePos = bytes.length;
      this.buf = 0;
      this.bitsLeft = this.totalBits - startBit;
    } else {
      const bytePos = Math.floor(startBit / 8);
      const rem = startBit - bytePos * 8;
      if (rem > 0) {
        this.buf = bytes[bytePos]!;
        this.bytePos = bytePos + 1;
        this.bitsLeft = 8 - rem;
      } else {
        this.buf = 0;
        this.bytePos = bytePos;
        this.bitsLeft = 0;
      }
    }
  }

  get bitPosition(): number {
    return this.bytePos * 8 - this.bitsLeft;
  }

  read(bits: number): number {
    if (bits === 0) return 0;
    let bitsLeft = this.bitsLeft;
    if (bits > 0 && bits <= 24 && (bits | 0) === bits) {
      let buf = this.buf;
      if (bits > bitsLeft) {
        const bytes = this.bytes;
        const len = bytes.length;
        let bytePos = this.bytePos;
        while (bitsLeft <= 24 && bytePos < len) {
          buf = (buf << 8) | bytes[bytePos++]!;
          bitsLeft += 8;
        }
        this.buf = buf;
        this.bytePos = bytePos;
        if (bitsLeft < bits) {
          this.bitsLeft = bitsLeft;
          return this.throwEof(bits);
        }
      }
      bitsLeft -= bits;
      this.bitsLeft = bitsLeft;
      return (buf >>> bitsLeft) & (-1 >>> (32 - bits));
    }
    return this.readWideOrThrow(bits);
  }

  private throwEof(bits: number): never {
    throw new Error(
      `bit read past end of buffer (at bit ${this.bitPosition}, want ${bits}, have ${this.totalBits})`,
    );
  }

  private readWideOrThrow(bits: number): number {
    if (!Number.isInteger(bits) || bits < 0 || bits > 32) {
      throw new Error(`BitReader supports 0-32 bit reads, got ${bits}`);
    }
    if (bits <= this.bitsLeft) {
      const bitsLeft = this.bitsLeft - bits;
      this.bitsLeft = bitsLeft;
      return bits === 32 ? this.buf >>> 0 : (this.buf >>> bitsLeft) & (-1 >>> (32 - bits));
    }
    const pos = this.bitPosition;
    if (pos + bits > this.totalBits) {
      this.throwEof(bits);
    }
    const hiBits = bits - 16;
    const hi = this.read(hiBits);
    const lo = this.read(16);
    return ((hi << 16) | lo) >>> 0;
  }

  /** Advances by `bits` without decoding the skipped values. */
  skip(bits: number): void {
    if (bits === 0) return;
    if (bits < 0 || !Number.isInteger(bits)) {
      throw new RangeError(`BitReader.skip expects a non-negative integer, got ${bits}`);
    }
    if (bits <= this.bitsLeft) {
      this.bitsLeft -= bits;
      return;
    }
    const newPos = this.bitPosition + bits;
    if (newPos > this.totalBits) {
      throw new Error(
        `bit skip past end of buffer (at bit ${this.bitPosition}, want ${bits}, have ${this.totalBits})`,
      );
    }
    this.seekUnchecked(newPos);
  }

  /** Moves the bit cursor directly to `bitPos` (0..totalBits). */
  seek(bitPos: number): void {
    if (bitPos < 0 || !Number.isInteger(bitPos) || bitPos > this.totalBits) {
      throw new Error(`bit seek past end of buffer (want bit ${bitPos}, have ${this.totalBits})`);
    }
    this.seekUnchecked(bitPos);
  }

  private seekUnchecked(bitPos: number): void {
    const bytePos = Math.floor(bitPos / 8);
    const rem = bitPos - bytePos * 8;
    if (rem > 0) {
      this.buf = this.bytes[bytePos]!;
      this.bytePos = bytePos + 1;
      this.bitsLeft = 8 - rem;
    } else {
      this.buf = 0;
      this.bytePos = bytePos;
      this.bitsLeft = 0;
    }
  }

  /** One sign bit, then `bits - 1` of magnitude. */
  readSigned(bits: number): number {
    if (bits === 0) return 0;
    if (bits < 0 || bits > 32) {
      throw new Error(`BitReader supports 0-32 bit reads, got ${bits}`);
    }
    const raw = this.read(bits);
    if (bits === 32) {
      return raw & 0x80000000 ? -(raw & 0x7fffffff) : raw;
    }
    const signBit = 1 << (bits - 1);
    return raw & signBit ? -(raw & (signBit - 1)) : raw;
  }
}
