import { J2kFormatError } from "./errors.js";
import { MqDecoder, NLPS94, NMPS94, QE94 } from "./mq.js";
import type { BandKind } from "./packets.js";

const RUNLENGTH_CX = 17;
const UNIFORM_CX = 18;

// 16-bit per-sample state in a stripe-packed, 1-stripe / 1-column zero-padded
// grid: sample (row, col) lives at `(((row >> 2) + 1) * (width + 2) + col + 1) * 4 + (row & 3)`.
// The 4 vertical samples of a coding stripe column sit contiguously in 8 bytes,
// so all three passes stream sequentially and test 4-sample columns via Uint32Array.
//
// Bits 0..3: diagonal neighbor significance (NW, NE, SW, SE).
// Bits 4..7: cardinal neighbor significance (W, E, N, S).
//   -> bits 0..7 index the 256-entry ZC table directly.
// Bits 8..11: cardinal neighbor signs (W, E, N, S).
//   -> bits 4..11 index the 256-entry sign-coding table directly.
// Bit 12: sample is significant (SIG).
// Bit 13: sample has been refined at least once (REFINED).
// Bit 14: sample was visited in this bitplane's significance pass (VISIT).
// Bit 15: sample sign (SIGN, 1 = negative).
const SIG_NW = 0x0001;
const SIG_NE = 0x0002;
const SIG_SW = 0x0004;
const SIG_SE = 0x0008;
const SIG_W = 0x0010;
const SIG_E = 0x0020;
const SIG_N = 0x0040;
const SIG_S = 0x0080;

const SIGN_W_SHIFT = 8;
const SIGN_E_SHIFT = 9;
const SIGN_N_SHIFT = 10;
const SIGN_S_SHIFT = 11;

const SIG = 0x1000;
const REFINED = 0x2000;
const VISIT = 0x4000;
const SIGN = 0x8000;
const SIG_OR_VISIT = SIG | VISIT;
const SIG_VISIT_REFINED = SIG | VISIT | REFINED;
const SIG_REFINED = SIG | REFINED;
const SIG_PAIR = (SIG << 16) | SIG;
const VISIT_PAIR = (VISIT << 16) | VISIT;

// Packed 94-state MQ table:
//   bits 0..15  = qe
//   bits 16..23 = nmps (0..93)
//   bits 24..30 = nlps (0..93)
// Branchless next state: `(entry >>> (16 + (isLps << 3))) & 0xff`.
const MQ94 = new Int32Array(94);
for (let i = 0; i < 94; i++) {
  MQ94[i] = QE94[i]! | (NMPS94[i]! << 16) | (NLPS94[i]! << 24);
}

// Zero-coding LUTs (ITU-T T.800 Table D.1), indexed by state & 0xff.
const ZC_LL_LH = new Uint8Array(256);
const ZC_HL = new Uint8Array(256);
const ZC_HH = new Uint8Array(256);

for (let mask = 0; mask < 256; mask++) {
  const d = (mask & 1) + ((mask >> 1) & 1) + ((mask >> 2) & 1) + ((mask >> 3) & 1);
  const h = ((mask >> 4) & 1) + ((mask >> 5) & 1);
  const v = ((mask >> 6) & 1) + ((mask >> 7) & 1);

  if (h === 2) ZC_LL_LH[mask] = 8;
  else if (h === 1) ZC_LL_LH[mask] = v >= 1 ? 7 : d >= 1 ? 6 : 5;
  else if (v === 2) ZC_LL_LH[mask] = 4;
  else if (v === 1) ZC_LL_LH[mask] = 3;
  else ZC_LL_LH[mask] = d >= 2 ? 2 : d;

  if (v === 2) ZC_HL[mask] = 8;
  else if (v === 1) ZC_HL[mask] = h >= 1 ? 7 : d >= 1 ? 6 : 5;
  else if (h === 2) ZC_HL[mask] = 4;
  else if (h === 1) ZC_HL[mask] = 3;
  else ZC_HL[mask] = d >= 2 ? 2 : d;

  const hv = h + v;
  if (d >= 3) ZC_HH[mask] = 8;
  else if (d === 2) ZC_HH[mask] = hv >= 1 ? 7 : 6;
  else if (d === 1) ZC_HH[mask] = hv >= 2 ? 5 : hv === 1 ? 4 : 3;
  else ZC_HH[mask] = hv >= 2 ? 2 : hv;
}

// Sign-coding LUT (ITU-T T.800 Tables D.2-D.3), indexed by (state >> 4) & 0xff.
// Low nibble: context (9..13); bit 4: XOR prediction bit (0 or 1).
const SC_LUT = new Uint8Array(256);

for (let k = 0; k < 256; k++) {
  const sigW = (k & 0x01) !== 0;
  const sigE = (k & 0x02) !== 0;
  const sigN = (k & 0x04) !== 0;
  const sigS = (k & 0x08) !== 0;
  const signW = (k >> 4) & 1;
  const signE = (k >> 5) & 1;
  const signN = (k >> 6) & 1;
  const signS = (k >> 7) & 1;

  let h = 0;
  if (sigW) h += signW === 0 ? 1 : -1;
  if (sigE) h += signE === 0 ? 1 : -1;
  if (h > 1) h = 1;
  else if (h < -1) h = -1;

  let v = 0;
  if (sigN) v += signN === 0 ? 1 : -1;
  if (sigS) v += signS === 0 ? 1 : -1;
  if (v > 1) v = 1;
  else if (v < -1) v = -1;

  const contrib = h * 3 + v;
  SC_LUT[k] = contrib >= 0 ? 9 + contrib : 0x10 | (9 - contrib);
}

// Module-level reusable Tier-1 scratch workspace (one per JS thread/worker).
// Worst-case T.800 stripe-packed size is 1024x4 -> (1 + 2) * (1024 + 2) * 4 = 12312.
const MAX_PACKED = 12312;
const MAX_BYTES = 65536;
const STATE = new Uint16Array(MAX_PACKED);
const STATE32 = new Uint32Array(STATE.buffer);
const VALUES = new Int32Array(MAX_PACKED);
const BYTE_BUF = new Uint8Array(MAX_BYTES);
// Sized > 64 bytes so V8 places every scratch TypedArray off-heap.
const CONTEXTS = new Int8Array(128);
const MQ_STATE = new Int32Array(32);

function markSignificant(
  idx: number,
  dy: number,
  stripeStride: number,
  sign: number,
  selfFlags: number,
): void {
  const north = dy === 0 ? idx - stripeStride + 3 : idx - 1;
  const south = dy === 3 ? idx + stripeStride - 3 : idx + 1;
  STATE[north - 4]! |= SIG_SE;
  STATE[north]! |= SIG_S | (sign << SIGN_S_SHIFT);
  STATE[north + 4]! |= SIG_SW;
  STATE[idx - 4]! |= SIG_E | (sign << SIGN_E_SHIFT);
  STATE[idx + 4]! |= SIG_W | (sign << SIGN_W_SHIFT);
  STATE[south - 4]! |= SIG_NE;
  STATE[south]! |= SIG_N | (sign << SIGN_N_SHIFT);
  STATE[south + 4]! |= SIG_NW;
  STATE[idx]! |= selfFlags | (sign << 15);
}

/** Cold MQ renormalization byte-refill path (runs once per ~8 renorm shifts). */
function mqRefill(a: number, c: number, ct: number, bp: number, n: number): void {
  const buf = BYTE_BUF;
  do {
    if (ct > 0) {
      a <<= ct;
      c <<= ct;
      n -= ct;
    }
    if (buf[bp] !== 0xff) {
      c = (c + (buf[++bp]! << 8)) | 0;
      ct = 8;
    } else if (buf[bp + 1]! <= 0x8f) {
      c = (c + (buf[++bp]! << 9)) | 0;
      ct = 7;
    } else {
      c = (c + 0xff00) | 0;
      ct = 8;
    }
  } while (n > ct);
  MQ_STATE[0] = a << n;
  MQ_STATE[1] = c << n;
  MQ_STATE[2] = ct - n;
  MQ_STATE[3] = bp;
}

function significancePass(
  zc: Uint8Array,
  width: number,
  height: number,
  stripeStride: number,
  oneplushalf: number,
): void {
  width |= 0;
  height |= 0;
  stripeStride |= 0;
  oneplushalf |= 0;
  const mq = MQ94;
  const ctx = CONTEXTS;
  const state = STATE;
  const state32 = STATE32;
  const values = VALUES;
  const scLut = SC_LUT;
  const mqState = MQ_STATE;
  let a = mqState[0]!;
  let c = mqState[1]!;
  let ct = mqState[2]!;
  let bp = mqState[3]!;
  const selfSigVisit = SIG | VISIT;

  for (
    let stripe = 0, stripeBase = stripeStride + 4;
    stripe < height;
    stripe += 4, stripeBase += stripeStride
  ) {
    const stripeHeight = height - stripe < 4 ? height - stripe : 4;
    const fullStripe = stripeHeight === 4;
    const endCol = stripeBase + (width << 2);
    for (let base = stripeBase; base < endCol; base += 4) {
      if (fullStripe) {
        const w0 = state32[base >> 1]!;
        const w1 = state32[(base >> 1) + 1]!;
        if ((w0 | w1) === 0 || (w0 & w1 & SIG_PAIR) === SIG_PAIR) {
          continue;
        }
      }
      for (let dy = 0, idx = base; dy < stripeHeight; dy++, idx++) {
        const f = state[idx]!;
        if (f === 0 || f >= SIG) continue;
        const cx = zc[f & 0xff]!;
        const st = ctx[cx]!;
        const entry = mq[st]!;
        const qe = entry & 0xffff;
        a -= qe;
        let d: number;
        decodeZc: {
          let isLps: number;
          if (c >>> 16 < qe) {
            isLps = (qe - 1 - a) >>> 31;
            a = qe;
          } else {
            c = (c - (qe << 16)) | 0;
            if ((a & 0x8000) !== 0) {
              if ((st & 1) === 0) {
                state[idx] = f | VISIT;
                continue;
              }
              d = 1;
              break decodeZc;
            }
            isLps = (a - qe) >>> 31;
          }
          d = (st ^ isLps) & 1;
          ctx[cx] = (entry >>> (16 + (isLps << 3))) & 0xff;
          const n = Math.clz32(a) - 16;
          if (n <= ct) {
            a <<= n;
            c <<= n;
            ct -= n;
          } else {
            mqRefill(a, c, ct, bp, n);
            a = mqState[0]!;
            c = mqState[1]!;
            ct = mqState[2]!;
            bp = mqState[3]!;
          }
        }

        if (d === 0) {
          state[idx] = f | VISIT;
          continue;
        }

        const sc = scLut[(f >> 4) & 0xff]!;
        const scx = sc & 0x0f;
        const sst = ctx[scx]!;
        const sentry = mq[sst]!;
        const sqe = sentry & 0xffff;
        a -= sqe;
        let sd: number;
        decodeSign: {
          let isLps: number;
          if (c >>> 16 < sqe) {
            isLps = (sqe - 1 - a) >>> 31;
            a = sqe;
          } else {
            c = (c - (sqe << 16)) | 0;
            if ((a & 0x8000) !== 0) {
              sd = sst & 1;
              break decodeSign;
            }
            isLps = (a - sqe) >>> 31;
          }
          sd = (sst ^ isLps) & 1;
          ctx[scx] = (sentry >>> (16 + (isLps << 3))) & 0xff;
          const n = Math.clz32(a) - 16;
          if (n <= ct) {
            a <<= n;
            c <<= n;
            ct -= n;
          } else {
            mqRefill(a, c, ct, bp, n);
            a = mqState[0]!;
            c = mqState[1]!;
            ct = mqState[2]!;
            bp = mqState[3]!;
          }
        }
        const sign = sd ^ (sc >> 4);
        values[idx] = oneplushalf;
        markSignificant(idx, dy, stripeStride, sign, selfSigVisit);
      }
    }
  }

  mqState[0] = a;
  mqState[1] = c;
  mqState[2] = ct;
  mqState[3] = bp;
}

function refinementPass(width: number, height: number, stripeStride: number, half: number): void {
  width |= 0;
  height |= 0;
  stripeStride |= 0;
  const posHalf = half | 0;
  const mq = MQ94;
  const ctx = CONTEXTS;
  const state = STATE;
  const state32 = STATE32;
  const values = VALUES;
  const mqState = MQ_STATE;
  let a = mqState[0]!;
  let c = mqState[1]!;
  let ct = mqState[2]!;
  let bp = mqState[3]!;
  let st16 = ctx[16]!;
  let entry16 = mq[st16]!;

  for (
    let stripe = 0, stripeBase = stripeStride + 4;
    stripe < height;
    stripe += 4, stripeBase += stripeStride
  ) {
    const stripeHeight = height - stripe < 4 ? height - stripe : 4;
    const endCol = stripeBase + (width << 2);
    for (let base = stripeBase; base < endCol; base += 4) {
      if (((state32[base >> 1]! | state32[(base >> 1) + 1]!) & SIG_PAIR) === 0) {
        continue;
      }
      const end = base + stripeHeight;
      for (let idx = base; idx < end; idx++) {
        const f = state[idx]!;
        const flags = f & SIG_VISIT_REFINED;
        if (flags === SIG_REFINED) {
          const qe = entry16 & 0xffff;
          a -= qe;
          let isLps: number;
          if (c >>> 16 < qe) {
            isLps = (qe - 1 - a) >>> 31;
            a = qe;
          } else {
            c = (c - (qe << 16)) | 0;
            if ((a & 0x8000) !== 0) {
              const m = (st16 & 1) - 1;
              values[idx] = (values[idx]! + ((posHalf ^ m) - m)) | 0;
              continue;
            }
            isLps = (a - qe) >>> 31;
          }
          const m = ((st16 ^ isLps) & 1) - 1;
          st16 = (entry16 >>> (16 + (isLps << 3))) & 0xff;
          entry16 = mq[st16]!;
          const n = Math.clz32(a) - 16;
          if (n <= ct) {
            a <<= n;
            c <<= n;
            ct -= n;
          } else {
            mqRefill(a, c, ct, bp, n);
            a = mqState[0]!;
            c = mqState[1]!;
            ct = mqState[2]!;
            bp = mqState[3]!;
          }
          values[idx] = (values[idx]! + ((posHalf ^ m) - m)) | 0;
        } else if (flags === SIG) {
          state[idx] = f | REFINED;
          const cx = (f & 0xff) === 0 ? 14 : 15;
          const st = ctx[cx]!;
          const entry = mq[st]!;
          const qe = entry & 0xffff;
          a -= qe;
          let isLps: number;
          if (c >>> 16 < qe) {
            isLps = (qe - 1 - a) >>> 31;
            a = qe;
          } else {
            c = (c - (qe << 16)) | 0;
            if ((a & 0x8000) !== 0) {
              const m = (st & 1) - 1;
              values[idx] = (values[idx]! + ((posHalf ^ m) - m)) | 0;
              continue;
            }
            isLps = (a - qe) >>> 31;
          }
          const m = ((st ^ isLps) & 1) - 1;
          ctx[cx] = (entry >>> (16 + (isLps << 3))) & 0xff;
          const n = Math.clz32(a) - 16;
          if (n <= ct) {
            a <<= n;
            c <<= n;
            ct -= n;
          } else {
            mqRefill(a, c, ct, bp, n);
            a = mqState[0]!;
            c = mqState[1]!;
            ct = mqState[2]!;
            bp = mqState[3]!;
          }
          values[idx] = (values[idx]! + ((posHalf ^ m) - m)) | 0;
        }
      }
    }
  }

  ctx[16] = st16;
  mqState[0] = a;
  mqState[1] = c;
  mqState[2] = ct;
  mqState[3] = bp;
}

function cleanupPass(
  zc: Uint8Array,
  width: number,
  height: number,
  stripeStride: number,
  oneplushalf: number,
): void {
  width |= 0;
  height |= 0;
  stripeStride |= 0;
  oneplushalf |= 0;
  const mq = MQ94;
  const ctx = CONTEXTS;
  const state = STATE;
  const state32 = STATE32;
  const values = VALUES;
  const scLut = SC_LUT;
  const mqState = MQ_STATE;
  let a = mqState[0]!;
  let c = mqState[1]!;
  let ct = mqState[2]!;
  let bp = mqState[3]!;

  for (
    let stripe = 0, stripeBase = stripeStride + 4;
    stripe < height;
    stripe += 4, stripeBase += stripeStride
  ) {
    const stripeHeight = height - stripe < 4 ? height - stripe : 4;
    const fullStripe = stripeHeight === 4;
    const endCol = stripeBase + (width << 2);
    for (let top = stripeBase; top < endCol; top += 4) {
      let skip = 0;
      if (fullStripe) {
        const w0 = state32[top >> 1]!;
        const w1 = state32[(top >> 1) + 1]!;
        const wOr = w0 | w1;
        if (wOr === 0) {
          const rst = ctx[RUNLENGTH_CX]!;
          const rentry = mq[rst]!;
          const rqe = rentry & 0xffff;
          a -= rqe;
          let rd: number;
          decodeRl: {
            let isLps: number;
            if (c >>> 16 < rqe) {
              isLps = (rqe - 1 - a) >>> 31;
              a = rqe;
            } else {
              c = (c - (rqe << 16)) | 0;
              if ((a & 0x8000) !== 0) {
                if ((rst & 1) === 0) continue;
                rd = 1;
                break decodeRl;
              }
              isLps = (a - rqe) >>> 31;
            }
            rd = (rst ^ isLps) & 1;
            ctx[RUNLENGTH_CX] = (rentry >>> (16 + (isLps << 3))) & 0xff;
            const n = Math.clz32(a) - 16;
            if (n <= ct) {
              a <<= n;
              c <<= n;
              ct -= n;
            } else {
              mqRefill(a, c, ct, bp, n);
              a = mqState[0]!;
              c = mqState[1]!;
              ct = mqState[2]!;
              bp = mqState[3]!;
            }
          }
          if (rd === 0) continue;

          // Decode 2 uniform bits (UNIFORM_CX = state 46, qe = 0x5601, mps = 0).
          let run = 0;
          for (let b = 0; b < 2; b++) {
            const uqe = 0x5601;
            a -= uqe;
            let ud: number;
            if (c >>> 16 < uqe) {
              ud = (uqe - 1 - a) >>> 31;
              a = uqe;
            } else {
              c = (c - (uqe << 16)) | 0;
              if ((a & 0x8000) !== 0) {
                run <<= 1;
                continue;
              }
              ud = (a - uqe) >>> 31;
            }
            const n = Math.clz32(a) - 16;
            if (n <= ct) {
              a <<= n;
              c <<= n;
              ct -= n;
            } else {
              mqRefill(a, c, ct, bp, n);
              a = mqState[0]!;
              c = mqState[1]!;
              ct = mqState[2]!;
              bp = mqState[3]!;
            }
            run = (run << 1) | ud;
          }

          // The breaking sample has zero neighborhood -> sign context 9, pred 0.
          const sst = ctx[9]!;
          const sentry = mq[sst]!;
          const sqe = sentry & 0xffff;
          a -= sqe;
          let sign: number;
          decodeRlSign: {
            let isLps: number;
            if (c >>> 16 < sqe) {
              isLps = (sqe - 1 - a) >>> 31;
              a = sqe;
            } else {
              c = (c - (sqe << 16)) | 0;
              if ((a & 0x8000) !== 0) {
                sign = sst & 1;
                break decodeRlSign;
              }
              isLps = (a - sqe) >>> 31;
            }
            sign = (sst ^ isLps) & 1;
            ctx[9] = (sentry >>> (16 + (isLps << 3))) & 0xff;
            const n = Math.clz32(a) - 16;
            if (n <= ct) {
              a <<= n;
              c <<= n;
              ct -= n;
            } else {
              mqRefill(a, c, ct, bp, n);
              a = mqState[0]!;
              c = mqState[1]!;
              ct = mqState[2]!;
              bp = mqState[3]!;
            }
          }
          const idx = top + run;
          values[idx] = oneplushalf;
          markSignificant(idx, run, stripeStride, sign, SIG);
          skip = run + 1;
        } else if (((w0 & w1 & SIG_PAIR) | (wOr & VISIT_PAIR)) === SIG_PAIR) {
          continue;
        }
      }

      for (let dy = skip, idx = top + skip; dy < stripeHeight; dy++, idx++) {
        const f = state[idx]!;
        if ((f & SIG_OR_VISIT) !== 0) {
          if ((f & VISIT) !== 0) state[idx] = f & ~VISIT;
          continue;
        }
        const cx = zc[f & 0xff]!;
        const st = ctx[cx]!;
        const entry = mq[st]!;
        const qe = entry & 0xffff;
        a -= qe;
        let d: number;
        decodeCpZc: {
          let isLps: number;
          if (c >>> 16 < qe) {
            isLps = (qe - 1 - a) >>> 31;
            a = qe;
          } else {
            c = (c - (qe << 16)) | 0;
            if ((a & 0x8000) !== 0) {
              if ((st & 1) === 0) continue;
              d = 1;
              break decodeCpZc;
            }
            isLps = (a - qe) >>> 31;
          }
          d = (st ^ isLps) & 1;
          ctx[cx] = (entry >>> (16 + (isLps << 3))) & 0xff;
          const n = Math.clz32(a) - 16;
          if (n <= ct) {
            a <<= n;
            c <<= n;
            ct -= n;
          } else {
            mqRefill(a, c, ct, bp, n);
            a = mqState[0]!;
            c = mqState[1]!;
            ct = mqState[2]!;
            bp = mqState[3]!;
          }
        }

        if (d === 0) continue;

        const sc = scLut[(f >> 4) & 0xff]!;
        const scx = sc & 0x0f;
        const sst = ctx[scx]!;
        const sentry = mq[sst]!;
        const sqe = sentry & 0xffff;
        a -= sqe;
        let sd: number;
        decodeCpSign: {
          let isLps: number;
          if (c >>> 16 < sqe) {
            isLps = (sqe - 1 - a) >>> 31;
            a = sqe;
          } else {
            c = (c - (sqe << 16)) | 0;
            if ((a & 0x8000) !== 0) {
              sd = sst & 1;
              break decodeCpSign;
            }
            isLps = (a - sqe) >>> 31;
          }
          sd = (sst ^ isLps) & 1;
          ctx[scx] = (sentry >>> (16 + (isLps << 3))) & 0xff;
          const n = Math.clz32(a) - 16;
          if (n <= ct) {
            a <<= n;
            c <<= n;
            ct -= n;
          } else {
            mqRefill(a, c, ct, bp, n);
            a = mqState[0]!;
            c = mqState[1]!;
            ct = mqState[2]!;
            bp = mqState[3]!;
          }
        }
        const sign = sd ^ (sc >> 4);
        values[idx] = oneplushalf;
        markSignificant(idx, dy, stripeStride, sign, SIG);
      }
    }
  }

  mqState[0] = a;
  mqState[1] = c;
  mqState[2] = ct;
  mqState[3] = bp;
}

/** Cold fallback for codeblocks larger than the fixed off-heap scratch buffers. */
function decodeCodeblockLarge(
  data: Uint8Array,
  start: number,
  length: number,
  width: number,
  height: number,
  band: BandKind,
  numbps: number,
  passes: number,
): { state: Uint16Array; values: Int32Array; stripeStride: number } {
  const numStripes = (height + 3) >> 2;
  const stripeStride = (width + 2) << 2;
  const state = new Uint16Array((numStripes + 2) * stripeStride);
  const values = new Int32Array((numStripes + 2) * stripeStride);
  const ctx = new Int8Array(19);
  ctx[0] = 4 << 1;
  ctx[RUNLENGTH_CX] = 3 << 1;
  ctx[UNIFORM_CX] = 46 << 1;
  const decoder = new MqDecoder(data, start, start + length);
  const zc = band === 3 ? ZC_HH : band === 1 ? ZC_HL : ZC_LL_LH;

  const mark = (idx: number, dy: number, sign: number, selfFlags: number): void => {
    const north = dy === 0 ? idx - stripeStride + 3 : idx - 1;
    const south = dy === 3 ? idx + stripeStride - 3 : idx + 1;
    state[north - 4]! |= SIG_SE;
    state[north]! |= SIG_S | (sign << SIGN_S_SHIFT);
    state[north + 4]! |= SIG_SW;
    state[idx - 4]! |= SIG_E | (sign << SIGN_E_SHIFT);
    state[idx + 4]! |= SIG_W | (sign << SIGN_W_SHIFT);
    state[south - 4]! |= SIG_NE;
    state[south]! |= SIG_N | (sign << SIGN_N_SHIFT);
    state[south + 4]! |= SIG_NW;
    state[idx]! |= selfFlags | (sign << 15);
  };

  let planePlusOne = numbps;
  let passType = 2;
  for (let pass = 0; pass < passes && planePlusOne >= 1; pass++) {
    const one = 1 << planePlusOne;
    const half = one >> 1;
    const oneplushalf = one | half;
    for (
      let stripe = 0, stripeBase = stripeStride + 4;
      stripe < height;
      stripe += 4, stripeBase += stripeStride
    ) {
      const stripeHeight = height - stripe < 4 ? height - stripe : 4;
      const endCol = stripeBase + (width << 2);
      for (let top = stripeBase; top < endCol; top += 4) {
        if (passType === 0) {
          for (let dy = 0, idx = top; dy < stripeHeight; dy++, idx++) {
            const f = state[idx]!;
            if (f === 0 || f >= SIG) continue;
            if (decoder.decode(ctx, zc[f & 0xff]!) !== 0) {
              const sc = SC_LUT[(f >> 4) & 0xff]!;
              const sign = decoder.decode(ctx, sc & 0x0f) ^ (sc >> 4);
              values[idx] = oneplushalf;
              mark(idx, dy, sign, SIG | VISIT);
            } else {
              state[idx] = f | VISIT;
            }
          }
        } else if (passType === 1) {
          for (let dy = 0, idx = top; dy < stripeHeight; dy++, idx++) {
            const f = state[idx]!;
            if ((f & SIG_OR_VISIT) !== SIG) continue;
            let cx = 16;
            if ((f & REFINED) === 0) {
              state[idx] = f | REFINED;
              cx = (f & 0xff) === 0 ? 14 : 15;
            }
            values[idx]! += decoder.decode(ctx, cx) !== 0 ? half : -half;
          }
        } else {
          let skip = 0;
          if (
            stripeHeight === 4 &&
            (state[top]! | state[top + 1]! | state[top + 2]! | state[top + 3]!) === 0
          ) {
            if (decoder.decode(ctx, RUNLENGTH_CX) === 0) continue;
            const run = (decoder.decode(ctx, UNIFORM_CX) << 1) | decoder.decode(ctx, UNIFORM_CX);
            const idx = top + run;
            const sign = decoder.decode(ctx, 9);
            values[idx] = oneplushalf;
            mark(idx, run, sign, SIG);
            skip = run + 1;
          }
          for (let dy = skip, idx = top + skip; dy < stripeHeight; dy++, idx++) {
            const f = state[idx]!;
            if ((f & SIG_OR_VISIT) !== 0) {
              if ((f & VISIT) !== 0) state[idx] = f & ~VISIT;
              continue;
            }
            if (decoder.decode(ctx, zc[f & 0xff]!) !== 0) {
              const sc = SC_LUT[(f >> 4) & 0xff]!;
              const sign = decoder.decode(ctx, sc & 0x0f) ^ (sc >> 4);
              values[idx] = oneplushalf;
              mark(idx, dy, sign, SIG);
            }
          }
        }
      }
    }
    if (++passType === 3) {
      passType = 0;
      planePlusOne--;
    }
  }
  return { state, values, stripeStride };
}

let activeState: Uint16Array = STATE;
let activeValues: Int32Array = VALUES;

function decodeCodeblockCore(
  data: Uint8Array,
  start: number,
  length: number,
  width: number,
  height: number,
  band: BandKind,
  numbps: number,
  passes: number,
): number {
  if (start < 0 || length < 0 || start + length > data.length) {
    throw new J2kFormatError(
      `codeblock slice [${start}, ${start + length}) exceeds buffer length ${data.length}`,
    );
  }
  if (passes <= 0 || numbps <= 0) return 0;

  const numStripes = (height + 3) >> 2;
  const stripeStride = (width + 2) << 2;
  const packedSize = (numStripes + 2) * stripeStride;
  if (packedSize > MAX_PACKED || length + 2 > MAX_BYTES) {
    const res = decodeCodeblockLarge(data, start, length, width, height, band, numbps, passes);
    activeState = res.state;
    activeValues = res.values;
    return res.stripeStride;
  }

  activeState = STATE;
  activeValues = VALUES;
  STATE.fill(0, 0, packedSize);

  if (length > 0) {
    if (start === 0 && length === data.length) {
      BYTE_BUF.set(data);
    } else {
      for (let i = 0; i < length; i++) BYTE_BUF[i] = data[start + i]!;
    }
  }
  BYTE_BUF[length] = 0xff;
  BYTE_BUF[length + 1] = 0xff;

  let bp = 0;
  let c = BYTE_BUF[0]! << 16;
  let ct: number;
  if (BYTE_BUF[0] !== 0xff) {
    bp = 1;
    c = (c + (BYTE_BUF[1]! << 8)) | 0;
    ct = 8;
  } else if (BYTE_BUF[1]! <= 0x8f) {
    bp = 1;
    c = (c + (BYTE_BUF[1]! << 9)) | 0;
    ct = 7;
  } else {
    c = (c + 0xff00) | 0;
    ct = 8;
  }
  MQ_STATE[0] = 0x8000;
  MQ_STATE[1] = c << 7;
  MQ_STATE[2] = ct - 7;
  MQ_STATE[3] = bp;

  CONTEXTS.fill(0, 0, 19);
  CONTEXTS[0] = 4 << 1;
  CONTEXTS[RUNLENGTH_CX] = 3 << 1;
  CONTEXTS[UNIFORM_CX] = 46 << 1;

  const zc = band === 3 ? ZC_HH : band === 1 ? ZC_HL : ZC_LL_LH;

  let planePlusOne = numbps;
  let passType = 2;
  for (let pass = 0; pass < passes && planePlusOne >= 1; pass++) {
    const one = 1 << planePlusOne;
    const half = one >> 1;
    const oneplushalf = one | half;
    if (passType === 0) {
      significancePass(zc, width, height, stripeStride, oneplushalf);
    } else if (passType === 1) {
      refinementPass(width, height, stripeStride, half);
    } else {
      cleanupPass(zc, width, height, stripeStride, oneplushalf);
    }
    if (++passType === 3) {
      passType = 0;
      planePlusOne--;
    }
  }

  return stripeStride;
}

export function releaseScratch(): void {
  activeState = STATE;
  activeValues = VALUES;
}

export function decodeCodeblock(
  data: Uint8Array,
  start: number,
  length: number,
  width: number,
  height: number,
  band: BandKind,
  numbps: number,
  passes: number,
): Int32Array {
  const out = new Int32Array(width * height);
  try {
    const stripeStride = decodeCodeblockCore(
      data,
      start,
      length,
      width,
      height,
      band,
      numbps,
      passes,
    );
    if (stripeStride === 0) return out;
    const state = activeState;
    const values = activeValues;
    for (
      let stripe = 0, stripeBase = stripeStride + 4;
      stripe < height;
      stripe += 4, stripeBase += stripeStride
    ) {
      const stripeHeight = height - stripe < 4 ? height - stripe : 4;
      for (let dy = 0; dy < stripeHeight; dy++) {
        const dstRow = (stripe + dy) * width;
        for (let x = 0, idx = stripeBase + dy; x < width; x++, idx += 4) {
          const f = state[idx]!;
          if ((f & SIG) !== 0) {
            const v = values[idx]! >> 1;
            out[dstRow + x] = (f & SIGN) !== 0 ? -v : v;
          }
        }
      }
    }
    return out;
  } finally {
    releaseScratch();
  }
}

export function decodeCodeblockInto(
  data: Uint8Array,
  start: number,
  length: number,
  width: number,
  height: number,
  band: BandKind,
  numbps: number,
  passes: number,
  dest: Int32Array,
  destStride: number,
  destX: number,
  destY: number,
): void {
  try {
    const stripeStride = decodeCodeblockCore(
      data,
      start,
      length,
      width,
      height,
      band,
      numbps,
      passes,
    );
    if (stripeStride === 0) return;
    const state = activeState;
    const values = activeValues;
    for (
      let stripe = 0, stripeBase = stripeStride + 4;
      stripe < height;
      stripe += 4, stripeBase += stripeStride
    ) {
      const stripeHeight = height - stripe < 4 ? height - stripe : 4;
      for (let dy = 0; dy < stripeHeight; dy++) {
        const dstRow = (destY + stripe + dy) * destStride + destX;
        for (let x = 0, idx = stripeBase + dy; x < width; x++, idx += 4) {
          const f = state[idx]!;
          if ((f & SIG) !== 0) {
            const v = values[idx]! >> 1;
            dest[dstRow + x] = (f & SIGN) !== 0 ? -v : v;
          }
        }
      }
    }
  } finally {
    releaseScratch();
  }
}

export function decodeCodeblockScratch(
  data: Uint8Array,
  start: number,
  length: number,
  width: number,
  height: number,
  band: BandKind,
  numbps: number,
  passes: number,
): number {
  return decodeCodeblockCore(data, start, length, width, height, band, numbps, passes);
}

export function copyScratchRect(
  stripeStride: number,
  rx0: number,
  ry0: number,
  rx1: number,
  ry1: number,
  dest: Int32Array,
  destStride: number,
  destX0: number,
  destY0: number,
): void {
  if (stripeStride === 0) return;
  const state = activeState;
  const values = activeValues;
  for (let y = ry0; y <= ry1; y++) {
    const stripeBase = ((y >> 2) + 1) * stripeStride + 4 + (y & 3);
    const dstRow = (destY0 + (y - ry0)) * destStride + (destX0 - rx0);
    for (let x = rx0; x <= rx1; x++) {
      const idx = stripeBase + (x << 2);
      const f = state[idx]!;
      if ((f & SIG) !== 0) {
        const v = values[idx]! >> 1;
        dest[dstRow + x] = (f & SIGN) !== 0 ? -v : v;
      }
    }
  }
}
