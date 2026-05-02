// ============================================================
//  Boro-Shield — Perceptual Hash (pHash) + HMAC Fingerprint
//
//  A perceptual hash (pHash) is different from a cryptographic hash.
//    - Crypto hash (SHA256): 1 flipped bit → completely different hash
//    - Perceptual hash:       resize/compress → same (or near-same) hash
//
//  This lets us detect duplicate images even when they've been:
//    - Resized            - Re-compressed as JPEG
//    - Slightly cropped   - Colour-adjusted
//
//  After computing pHash, we sign it with HMAC-SHA256 to create
//  a "fingerprint" that can only be verified with the secret key.
// ============================================================

import { hmacSHA256 } from '../crypto/hmac.js';

// ---------- Hamming Distance ----------

/**
 * Compute the Hamming distance between two binary strings.
 * (Count of bit positions where they differ)
 * Used to decide "are these two images the same?" — a distance
 * of 0-10 out of 64 typically means "duplicate".
 */
export function hammingDistance(a: string, b: string): number {
  if (a.length !== b.length) return Infinity;
  let dist = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) dist++;
  }
  return dist;
}

/**
 * Compute the pHash of a raw grayscale 32×32 pixel buffer.
 *
 * Why 32×32?
 *   Small enough to be fast, large enough to capture structure.
 *   The DCT of a 32×32 image gives us a stable, content-aware hash.
 *
 * Algorithm:
 *   1. We expect a 32×32 grayscale image as input (1024 values)
 *   2. Apply DCT to the whole image
 *   3. Extract top-left 8×8 DCT block (lowest-frequency component)
 *   4. Compute mean of those 64 values
 *   5. Each bit = (value > mean ? '1' : '0')
 *   6. Result is a 64-char binary string
 *
 * @param pixels  Float32Array or number[] of 1024 grayscale values (0-255)
 */
export function computePHash(pixels: number[]): string {
  if (pixels.length !== 1024) {
    throw new Error(`pHash expects 1024 pixels (32×32), got ${pixels.length}`);
  }

  // --- Step 1: Apply a simplified 1D DCT row-by-row, then column-by-column
  // We use a 32-point DCT. For performance we use a direct formula.
  const SIZE = 32;
  const dct = new Array<number>(SIZE * SIZE).fill(0);

  // Row DCTs
  for (let row = 0; row < SIZE; row++) {
    for (let u = 0; u < SIZE; u++) {
      let sum = 0;
      for (let x = 0; x < SIZE; x++) {
        sum += pixels[row * SIZE + x] * Math.cos(((2 * x + 1) * u * Math.PI) / (2 * SIZE));
      }
      const cu = u === 0 ? 1 / Math.sqrt(2) : 1;
      dct[row * SIZE + u] = cu * Math.sqrt(2 / SIZE) * sum;
    }
  }

  // Column DCTs (on the row-DCT result)
  const dct2: number[] = new Array<number>(SIZE * SIZE).fill(0);
  for (let col = 0; col < SIZE; col++) {
    for (let v = 0; v < SIZE; v++) {
      let sum = 0;
      for (let y = 0; y < SIZE; y++) {
        sum += dct[y * SIZE + col] * Math.cos(((2 * y + 1) * v * Math.PI) / (2 * SIZE));
      }
      const cv = v === 0 ? 1 / Math.sqrt(2) : 1;
      dct2[v * SIZE + col] = cv * Math.sqrt(2 / SIZE) * sum;
    }
  }

  // --- Step 2: Extract top-left 8×8 (64 lowest-frequency coefficients)
  const topLeft: number[] = [];
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      topLeft.push(dct2[row * SIZE + col]);
    }
  }

  // Exclude DC component (index 0) from mean — it's just avg brightness
  const values = topLeft.slice(1);
  const mean = values.reduce((s, v) => s + v, 0) / values.length;

  // --- Step 3: Build hash bits
  return topLeft.map(v => (v > mean ? '1' : '0')).join('');
}

/**
 * Convert a 64-bit binary hash string to a hex string (16 chars).
 */
export function pHashToHex(binaryHash: string): string {
  let hex = '';
  for (let i = 0; i < binaryHash.length; i += 4) {
    hex += parseInt(binaryHash.slice(i, i + 4), 2).toString(16);
  }
  return hex;
}

/**
 * Create a secure, HMAC-signed fingerprint.
 *
 * The raw pHash is just a visual fingerprint — anyone with the
 * algorithm can compute it. By signing it with the secret, we
 * bind the fingerprint to the secret holder, preventing forgery.
 *
 * @returns object with pHash (visual, binary string) and
 *          fingerprint (HMAC-signed, 64-char hex)
 */
export function generateFingerprint(
  pixels: number[],
  secret: string
): { pHash: string; fingerprint: string } {
  const pHash = computePHash(pixels);
  const fingerprint = hmacSHA256(pHash, secret);
  return { pHash, fingerprint };
}

/**
 * Decide if two images are duplicates based on their pHash strings.
 * Threshold: Hamming distance ≤ maxDistance (default 10 out of 64 bits).
 */
export function areDuplicates(
  hashA: string,
  hashB: string,
  maxDistance: number = 10
): boolean {
  return hammingDistance(hashA, hashB) <= maxDistance;
}
