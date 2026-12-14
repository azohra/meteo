const QE = new Int32Array([
  0x5601, 0x3401, 0x1801, 0x0ac1, 0x0521, 0x0221, 0x5601, 0x5401, 0x4801, 0x3801, 0x3001, 0x2401,
  0x1c01, 0x1601, 0x5601, 0x5401, 0x5101, 0x4801, 0x3801, 0x3401, 0x3001, 0x2801, 0x2401, 0x2201,
  0x1c01, 0x1801, 0x1601, 0x1401, 0x1201, 0x1101, 0x0ac1, 0x09c1, 0x08a1, 0x0521, 0x0441, 0x02a1,
  0x0221, 0x0141, 0x0111, 0x0085, 0x0049, 0x0025, 0x0015, 0x0009, 0x0005, 0x0001, 0x5601,
]);
const NMPS = new Int32Array([
  1, 2, 3, 4, 5, 38, 7, 8, 9, 10, 11, 12, 13, 29, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26,
  27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 45, 46,
]);
const NLPS = new Int32Array([
  1, 6, 9, 12, 29, 33, 6, 14, 14, 14, 17, 18, 20, 21, 14, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22,
  23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 46,
]);
const SWITCH = new Int32Array([
  1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
]);

/** 94-state MQ probability tables indexed directly by `(stateIndex << 1) | mps`. */
export const QE94 = new Int32Array(94);
export const NMPS94 = new Int8Array(94);
export const NLPS94 = new Int8Array(94);

for (let i = 0; i < 47; i++) {
  const qe = QE[i]!;
  const nmps = NMPS[i]! << 1;
  const nlps = NLPS[i]! << 1;
  const sw = SWITCH[i]!;
  QE94[i << 1] = qe;
  QE94[(i << 1) | 1] = qe;
  NMPS94[i << 1] = nmps;
  NMPS94[(i << 1) | 1] = nmps | 1;
  NLPS94[i << 1] = nlps | sw;
  NLPS94[(i << 1) | 1] = nlps | (1 ^ sw);
}

export class MqDecoder {
  private readonly data: Uint8Array;
  private readonly end: number;
  private bp: number;
  private c: number;
  private ct = 0;
  private a: number;

  constructor(data: Uint8Array, start: number, end: number) {
    this.data = data;
    this.end = end;
    this.bp = start;
    this.c = this.byteAt(start) << 16;
    this.byteIn();
    this.c <<= 7;
    this.ct -= 7;
    this.a = 0x8000;
  }

  // Bytes past the segment decode as 0xFF so renormalization stalls on the
  // marker rule instead of inventing bits.
  private byteAt(index: number): number {
    return index < this.end ? this.data[index]! : 0xff;
  }

  private byteIn(): void {
    let bp = this.bp;
    if (this.byteAt(bp) === 0xff) {
      if (this.byteAt(bp + 1) > 0x8f) {
        this.c = (this.c + 0xff00) | 0;
        this.ct = 8;
      } else {
        bp++;
        this.c = (this.c + (this.byteAt(bp) << 9)) | 0;
        this.ct = 7;
        this.bp = bp;
      }
    } else {
      bp++;
      this.c = (this.c + (this.byteAt(bp) << 8)) | 0;
      this.ct = 8;
      this.bp = bp;
    }
  }

  decode(contexts: Int8Array, cx: number): number {
    const st = contexts[cx]!;
    const qe = QE94[st]!;
    let a = this.a - qe;
    let c = this.c;
    const ch = c >>> 16;
    let d: number;

    if (ch >= qe) {
      c = (c - (qe << 16)) | 0;
      if ((a & 0x8000) !== 0) {
        this.a = a;
        this.c = c;
        return st & 1;
      }
      if (a < qe) {
        d = (st & 1) ^ 1;
        contexts[cx] = NLPS94[st]!;
      } else {
        d = st & 1;
        contexts[cx] = NMPS94[st]!;
      }
    } else {
      if (a < qe) {
        d = st & 1;
        contexts[cx] = NMPS94[st]!;
      } else {
        d = (st & 1) ^ 1;
        contexts[cx] = NLPS94[st]!;
      }
      a = qe;
    }

    let n = Math.clz32(a) - 16;
    let ct = this.ct;
    if (n <= ct) {
      this.a = a << n;
      this.c = c << n;
      this.ct = ct - n;
    } else {
      this.c = c;
      do {
        if (ct > 0) {
          a <<= ct;
          this.c <<= ct;
          n -= ct;
        }
        this.byteIn();
        ct = this.ct;
      } while (n > ct);
      this.a = a << n;
      this.c <<= n;
      this.ct = ct - n;
    }
    return d;
  }
}
