import type { ResolutionInfo } from "./packets.js";

const STRIP_W = 8;

let lineScratch = new Int32Array(4096);
let stripScratch = new Int32Array(4096 * STRIP_W);

function ensureLineScratch(minLen: number): Int32Array {
  if (lineScratch.length < minLen) {
    let cap = lineScratch.length;
    while (cap < minLen) cap *= 2;
    lineScratch = new Int32Array(cap);
  }
  return lineScratch;
}

function ensureStripScratch(minLen: number): Int32Array {
  if (stripScratch.length < minLen) {
    let cap = stripScratch.length;
    while (cap < minLen) cap *= 2;
    stripScratch = new Int32Array(cap);
  }
  return stripScratch;
}

/**
 * In-place 1-D inverse 5/3 lift over `buf[0, lowCount + highCount)` where
 * low samples already occupy `startParity + 2*i` and high samples occupy
 * `1 - startParity + 2*i`. Boundary indices are peeled out so interior loops
 * have zero index clamps. Package-internal.
 */
export function liftInterleaved(
  buf: Int32Array,
  lowCount: number,
  highCount: number,
  startParity: number,
): void {
  const len = lowCount + highCount;
  if (len === 0) return;
  if (len === 1) {
    if (startParity === 1) {
      const v = buf[0]!;
      buf[0] = v >= 0 ? v >> 1 : -(-v >> 1);
    }
    return;
  }

  if (startParity === 0) {
    // Update lows at even indices 0, 2, ..., 2*(lowCount - 1).
    buf[0] = (buf[0]! - ((buf[1]! + 1) >> 1)) | 0;
    const uEnd = highCount << 1;
    for (let p = 2; p < uEnd; p += 2) {
      buf[p] = (buf[p]! - ((buf[p - 1]! + buf[p + 1]! + 2) >> 2)) | 0;
    }
    if (lowCount > highCount) {
      buf[uEnd] = (buf[uEnd]! - ((buf[uEnd - 1]! + 1) >> 1)) | 0;
    }

    // Predict highs at odd indices 1, 3, ..., 2*(highCount - 1) + 1.
    const pEnd = (lowCount - 1) << 1;
    for (let p = 1; p < pEnd; p += 2) {
      buf[p] = (buf[p]! + ((buf[p - 1]! + buf[p + 1]!) >> 1)) | 0;
    }
    if (highCount === lowCount) {
      const last = (highCount << 1) - 1;
      buf[last] = (buf[last]! + buf[last - 1]!) | 0;
    }
  } else {
    // Update lows at odd indices 1, 3, ..., 2*(lowCount - 1) + 1.
    const uEnd = (highCount - 1) << 1;
    for (let p = 1; p < uEnd; p += 2) {
      buf[p] = (buf[p]! - ((buf[p - 1]! + buf[p + 1]! + 2) >> 2)) | 0;
    }
    if (lowCount === highCount) {
      const last = (lowCount << 1) - 1;
      buf[last] = (buf[last]! - ((buf[last - 1]! + 1) >> 1)) | 0;
    }

    // Predict highs at even indices 0, 2, ..., 2*(highCount - 1).
    buf[0] = (buf[0]! + buf[1]!) | 0;
    const pEnd = lowCount << 1;
    for (let p = 2; p < pEnd; p += 2) {
      buf[p] = (buf[p]! + ((buf[p - 1]! + buf[p + 1]!) >> 1)) | 0;
    }
    if (highCount > lowCount) {
      buf[pEnd] = (buf[pEnd]! + buf[pEnd - 1]!) | 0;
    }
  }
}

/** Vertical 5/3 inverse lift across an 8-column interleaved strip (`rh x 8`). */
function liftStrip8(strip: Int32Array, vsn: number, vdn: number, vcas: number): void {
  if (vcas === 0) {
    // Update row 0
    for (let k = 0; k < 8; k++) {
      strip[k] = (strip[k]! - ((strip[8 + k]! + 1) >> 1)) | 0;
    }
    // Interior update rows: even rows 2 .. 2*(vdn - 1)
    const uEnd = vdn << 4;
    for (let row = 16; row < uEnd; row += 16) {
      const prev = row - 8;
      const next = row + 8;
      for (let k = 0; k < 8; k++) {
        strip[row + k] = (strip[row + k]! - ((strip[prev + k]! + strip[next + k]! + 2) >> 2)) | 0;
      }
    }
    if (vsn > vdn) {
      const prev = uEnd - 8;
      for (let k = 0; k < 8; k++) {
        strip[uEnd + k] = (strip[uEnd + k]! - ((strip[prev + k]! + 1) >> 1)) | 0;
      }
    }

    // Interior predict rows: odd rows 1 .. 2*(vsn - 2) + 1
    const pEnd = (vsn - 1) << 4;
    for (let row = 8; row < pEnd; row += 16) {
      const prev = row - 8;
      const next = row + 8;
      for (let k = 0; k < 8; k++) {
        strip[row + k] = (strip[row + k]! + ((strip[prev + k]! + strip[next + k]!) >> 1)) | 0;
      }
    }
    if (vdn === vsn) {
      const last = ((vdn << 1) - 1) << 3;
      const prev = last - 8;
      for (let k = 0; k < 8; k++) {
        strip[last + k] = (strip[last + k]! + strip[prev + k]!) | 0;
      }
    }
  } else {
    // Update odd rows 1 .. 2*(vdn - 2) + 1
    const uEnd = (vdn - 1) << 4;
    for (let row = 8; row < uEnd; row += 16) {
      const prev = row - 8;
      const next = row + 8;
      for (let k = 0; k < 8; k++) {
        strip[row + k] = (strip[row + k]! - ((strip[prev + k]! + strip[next + k]! + 2) >> 2)) | 0;
      }
    }
    if (vsn === vdn) {
      const last = ((vsn << 1) - 1) << 3;
      const prev = last - 8;
      for (let k = 0; k < 8; k++) {
        strip[last + k] = (strip[last + k]! - ((strip[prev + k]! + 1) >> 1)) | 0;
      }
    }

    // Predict row 0
    for (let k = 0; k < 8; k++) {
      strip[k] = (strip[k]! + strip[8 + k]!) | 0;
    }
    // Interior predict rows: even rows 2 .. 2*(vsn - 1)
    const pEnd = vsn << 4;
    for (let row = 16; row < pEnd; row += 16) {
      const prev = row - 8;
      const next = row + 8;
      for (let k = 0; k < 8; k++) {
        strip[row + k] = (strip[row + k]! + ((strip[prev + k]! + strip[next + k]!) >> 1)) | 0;
      }
    }
    if (vdn > vsn) {
      const prev = pEnd - 8;
      for (let k = 0; k < 8; k++) {
        strip[pEnd + k] = (strip[pEnd + k]! + strip[prev + k]!) | 0;
      }
    }
  }
}

export function inverseDwt53(tile: Int32Array, resolutions: ResolutionInfo[]): void {
  const final = resolutions[resolutions.length - 1]!;
  const stride = final.width;
  const maxLen = Math.max(final.width, final.height);
  const scratch = ensureLineScratch(maxLen + 1);
  const strip = final.width >= STRIP_W ? ensureStripScratch(final.height * STRIP_W) : stripScratch;

  for (let r = 1; r < resolutions.length; r++) {
    const prev = resolutions[r - 1]!;
    const res = resolutions[r]!;
    const rw = res.width;
    const rh = res.height;

    const hsn = prev.width;
    const hdn = rw - hsn;
    const hcas = res.x0 & 1;
    if (rw === 1) {
      if (hcas === 1) {
        for (let y = 0; y < rh; y++) {
          const at = y * stride;
          const v = tile[at]!;
          tile[at] = v >= 0 ? v >> 1 : -(-v >> 1);
        }
      }
    } else if (rw > 1) {
      for (let y = 0; y < rh; y++) {
        const rowStart = y * stride;
        const hiStart = rowStart + hsn;
        if (hcas === 0) {
          for (let i = 0; i < hsn; i++) scratch[i << 1] = tile[rowStart + i]!;
          for (let i = 0; i < hdn; i++) scratch[(i << 1) + 1] = tile[hiStart + i]!;
        } else {
          for (let i = 0; i < hsn; i++) scratch[(i << 1) + 1] = tile[rowStart + i]!;
          for (let i = 0; i < hdn; i++) scratch[i << 1] = tile[hiStart + i]!;
        }
        liftInterleaved(scratch, hsn, hdn, hcas);
        for (let x = 0; x < rw; x++) tile[rowStart + x] = scratch[x]!;
      }
    }

    const vsn = prev.height;
    const vdn = rh - vsn;
    const vcas = res.y0 & 1;
    if (rh === 1) {
      if (vcas === 1) {
        for (let x = 0; x < rw; x++) {
          const v = tile[x]!;
          tile[x] = v >= 0 ? v >> 1 : -(-v >> 1);
        }
      }
    } else if (rh > 1) {
      let x = 0;
      const xLimit = rw - (rw & 7);
      for (; x < xLimit; x += 8) {
        if (vcas === 0) {
          for (let y = 0; y < vsn; y++) {
            const src = y * stride + x;
            const dst = y << 4;
            strip[dst] = tile[src]!;
            strip[dst + 1] = tile[src + 1]!;
            strip[dst + 2] = tile[src + 2]!;
            strip[dst + 3] = tile[src + 3]!;
            strip[dst + 4] = tile[src + 4]!;
            strip[dst + 5] = tile[src + 5]!;
            strip[dst + 6] = tile[src + 6]!;
            strip[dst + 7] = tile[src + 7]!;
          }
          for (let y = 0; y < vdn; y++) {
            const src = (vsn + y) * stride + x;
            const dst = (y << 4) + 8;
            strip[dst] = tile[src]!;
            strip[dst + 1] = tile[src + 1]!;
            strip[dst + 2] = tile[src + 2]!;
            strip[dst + 3] = tile[src + 3]!;
            strip[dst + 4] = tile[src + 4]!;
            strip[dst + 5] = tile[src + 5]!;
            strip[dst + 6] = tile[src + 6]!;
            strip[dst + 7] = tile[src + 7]!;
          }
        } else {
          for (let y = 0; y < vsn; y++) {
            const src = y * stride + x;
            const dst = (y << 4) + 8;
            strip[dst] = tile[src]!;
            strip[dst + 1] = tile[src + 1]!;
            strip[dst + 2] = tile[src + 2]!;
            strip[dst + 3] = tile[src + 3]!;
            strip[dst + 4] = tile[src + 4]!;
            strip[dst + 5] = tile[src + 5]!;
            strip[dst + 6] = tile[src + 6]!;
            strip[dst + 7] = tile[src + 7]!;
          }
          for (let y = 0; y < vdn; y++) {
            const src = (vsn + y) * stride + x;
            const dst = y << 4;
            strip[dst] = tile[src]!;
            strip[dst + 1] = tile[src + 1]!;
            strip[dst + 2] = tile[src + 2]!;
            strip[dst + 3] = tile[src + 3]!;
            strip[dst + 4] = tile[src + 4]!;
            strip[dst + 5] = tile[src + 5]!;
            strip[dst + 6] = tile[src + 6]!;
            strip[dst + 7] = tile[src + 7]!;
          }
        }

        liftStrip8(strip, vsn, vdn, vcas);

        for (let y = 0; y < rh; y++) {
          const dst = y * stride + x;
          const src = y << 3;
          tile[dst] = strip[src]!;
          tile[dst + 1] = strip[src + 1]!;
          tile[dst + 2] = strip[src + 2]!;
          tile[dst + 3] = strip[src + 3]!;
          tile[dst + 4] = strip[src + 4]!;
          tile[dst + 5] = strip[src + 5]!;
          tile[dst + 6] = strip[src + 6]!;
          tile[dst + 7] = strip[src + 7]!;
        }
      }

      for (; x < rw; x++) {
        if (vcas === 0) {
          for (let y = 0; y < vsn; y++) scratch[y << 1] = tile[y * stride + x]!;
          for (let y = 0; y < vdn; y++) scratch[(y << 1) + 1] = tile[(vsn + y) * stride + x]!;
        } else {
          for (let y = 0; y < vsn; y++) scratch[(y << 1) + 1] = tile[y * stride + x]!;
          for (let y = 0; y < vdn; y++) scratch[y << 1] = tile[(vsn + y) * stride + x]!;
        }
        liftInterleaved(scratch, vsn, vdn, vcas);
        for (let y = 0; y < rh; y++) tile[y * stride + x] = scratch[y]!;
      }
    }
  }
}
