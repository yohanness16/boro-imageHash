// ============================================================
//  Boro-Shield — Discrete Cosine Transform (DCT) Engine
//
//  This is the mathematical heart of the invisible watermark.
//  We work in the FREQUENCY domain, not the pixel domain.
//
//  Why DCT?
//    Standard pixel-level (LSB) watermarks die when you:
//      - Resize the image
//      - Take a screenshot
//      - Re-compress as JPEG
//    DCT watermarks survive all of the above because the data
//    lives in the "mid-frequency" bands that JPEG preserves.
//
//  How it works (8×8 block processing):
//    1. Cut the image into 8×8 pixel blocks
//    2. Apply DCT-II to transform pixel values → frequency coefficients
//    3. Pick mid-frequency coefficients (they survive compression)
//    4. Encode bits by nudging those coefficients up or down
//    5. Apply Inverse DCT to get back to pixels
//    6. The change is visually invisible (~±1-2 pixel values)
// ============================================================

// ---------- 1-D DCT-II (N=8) — pre-computed cosine table ----------

const N = 8;

// Build a lookup table: COS_TABLE[u][x] = cos((2x+1)*u*π / 16)
const COS_TABLE: number[][] = Array.from({ length: N }, (_, u) =>
  Array.from({ length: N }, (_, x) => Math.cos(((2 * x + 1) * u * Math.PI) / (2 * N)))
);

// Normalization factors
const C = (u: number) => (u === 0 ? 1 / Math.sqrt(2) : 1);
const SCALE = 2 / N;

/**
 * Forward 2-D DCT-II on an 8×8 pixel block.
 * Input:  flat array of 64 numbers (pixel values, 0-255)
 * Output: flat array of 64 DCT coefficients
 */
export function dct2d(block: number[]): number[] {
  const out = new Array<number>(64).fill(0);

  for (let u = 0; u < N; u++) {
    for (let v = 0; v < N; v++) {
      let sum = 0;
      for (let x = 0; x < N; x++) {
        for (let y = 0; y < N; y++) {
          sum += block[x * N + y] * COS_TABLE[u][x] * COS_TABLE[v][y];
        }
      }
      out[u * N + v] = SCALE * C(u) * C(v) * sum;
    }
  }

  return out;
}

/**
 * Inverse 2-D DCT-II on an 8×8 coefficient block.
 * Input:  flat array of 64 DCT coefficients
 * Output: flat array of 64 pixel values (clamped 0-255)
 */
export function idct2d(coeffs: number[]): number[] {
  const out = new Array<number>(64).fill(0);

  for (let x = 0; x < N; x++) {
    for (let y = 0; y < N; y++) {
      let sum = 0;
      for (let u = 0; u < N; u++) {
        for (let v = 0; v < N; v++) {
          sum +=
            C(u) * C(v) * coeffs[u * N + v] * COS_TABLE[u][x] * COS_TABLE[v][y];
        }
      }
      const val = SCALE * sum;
      out[x * N + y] = Math.max(0, Math.min(255, Math.round(val)));
    }
  }

  return out;
}

// ---------- Mid-frequency coefficient positions ----------
// In an 8×8 DCT block, (0,0) = DC (overall brightness),
// and high u/v = high frequency (noise, killed by JPEG).
// Mid-frequency zone: coefficients where u+v is 3-5.
// These survive compression while remaining invisible.

const MID_FREQ_POSITIONS: [number, number][] = [
  [2, 1], [1, 2], [3, 0], [0, 3],
  [2, 2], [3, 1], [1, 3], [4, 0],
  [0, 4], [3, 2], [2, 3],
];

/**
 * Encode a single bit into a DCT coefficient.
 *
 * Strategy: Quantization Index Modulation (QIM)
 *   - Round the coefficient to the nearest even multiple of `strength`
 *     if bit = 0
 *   - Round to the nearest odd multiple of `strength` if bit = 1
 *
 * This is more robust than simple +/- nudging because it survives
 * mild coefficient perturbation (noise, slight re-encoding).
 */
export function encodeBit(
  coeffValue: number,
  bit: 0 | 1,
  strength: number
): number {
  const q = Math.round(coeffValue / strength);
  const isOdd = Math.abs(q) % 2 === 1;

  if (bit === 1 && !isOdd) {
    return (q + (coeffValue >= 0 ? 1 : -1)) * strength;
  } else if (bit === 0 && isOdd) {
    return (q + (coeffValue >= 0 ? 1 : -1)) * strength;
  }
  return q * strength;
}

/**
 * Decode a bit from a DCT coefficient.
 * Odd multiple of `strength` → 1, even → 0.
 */
export function decodeBit(coeffValue: number, strength: number): 0 | 1 {
  const q = Math.round(coeffValue / strength);
  return Math.abs(q) % 2 === 1 ? 1 : 0;
}

/**
 * Encode a bitstream into an 8×8 DCT coefficient array.
 * Uses the mid-frequency positions in round-robin fashion.
 *
 * @param coeffs  64-element DCT coefficient array (modified in-place)
 * @param bits    Array of 0/1 values to encode
 * @param strength How aggressively to modify coefficients (default 5)
 */
export function encodeBlockBits(
  coeffs: number[],
  bits: (0 | 1)[],
  strength: number
): number[] {
  const out = [...coeffs];
  for (let i = 0; i < bits.length; i++) {
    const pos = MID_FREQ_POSITIONS[i % MID_FREQ_POSITIONS.length];
    const idx = pos[0] * N + pos[1];
    out[idx] = encodeBit(out[idx], bits[i], strength);
  }
  return out;
}

/**
 * Decode bits from an 8×8 DCT coefficient array.
 * Returns up to `count` bits from the mid-frequency positions.
 */
export function decodeBlockBits(
  coeffs: number[],
  count: number,
  strength: number
): (0 | 1)[] {
  const bits: (0 | 1)[] = [];
  for (let i = 0; i < count; i++) {
    const pos = MID_FREQ_POSITIONS[i % MID_FREQ_POSITIONS.length];
    const idx = pos[0] * N + pos[1];
    bits.push(decodeBit(coeffs[idx], strength));
  }
  return bits;
}

// ---------- Bitstream utilities ----------

/**
 * Convert a UTF-8 string → array of 0/1 bits (MSB first).
 */
export function stringToBits(str: string): (0 | 1)[] {
  const bytes = Buffer.from(str, 'utf8');
  const bits: (0 | 1)[] = [];
  for (const byte of bytes) {
    for (let b = 7; b >= 0; b--) {
      bits.push(((byte >> b) & 1) as 0 | 1);
    }
  }
  return bits;
}

/**
 * Convert an array of bits → UTF-8 string.
 * Stops at the first null byte (0x00) to trim padding.
 */
export function bitsToString(bits: (0 | 1)[]): string {
  const bytes: number[] = [];
  for (let i = 0; i + 7 < bits.length; i += 8) {
    let byte = 0;
    for (let b = 0; b < 8; b++) {
      byte = (byte << 1) | bits[i + b];
    }
    if (byte === 0) break; // null terminator
    bytes.push(byte);
  }
  return Buffer.from(bytes).toString('utf8');
}
