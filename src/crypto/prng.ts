// ============================================================
//  Boro-Shield — Seeded Pseudo-Random Number Generator (PRNG)
//  Uses a deterministic Mulberry32 algorithm so that the same
//  secret always produces the same scatter pattern.
// ============================================================

import { PRNGState } from '../types/index.js';

/**
 * Convert a string (e.g. secretKey) into a 32-bit integer seed.
 * Uses the djb2 hash algorithm — fast and well-distributed.
 */
export function seedFromString(str: string): number {
  let hash = 5381;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = ((hash << 5) + hash) ^ char; // hash * 33 XOR char
    hash = hash >>> 0; // keep it unsigned 32-bit
  }
  return hash;
}

/**
 * Create a stateful PRNG seeded from a string.
 * Returns a `next()` function that produces numbers in [0, 1).
 *
 * Algorithm: Mulberry32 — extremely fast, passes BigCrush tests.
 */
export function createPRNG(seed: string): { next: () => number; state: PRNGState } {
  const state: PRNGState = { seed: seedFromString(seed) };

  function next(): number {
    let t = (state.seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    state.seed = t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  return { next, state };
}

/**
 * Generate a list of N unique block indices in [0, max),
 * deterministically from a secret key and a salt.
 *
 * The salt (e.g. "watermark-scatter") ensures different PRNG
 * streams for different purposes even with the same secret.
 */
export function getScatterIndices(
  secret: string,
  salt: string,
  count: number,
  max: number
): number[] {
  const prng = createPRNG(secret + ':' + salt);
  const indices = new Set<number>();

  // Safety: if count > max, clamp
  const needed = Math.min(count, max);

  while (indices.size < needed) {
    const idx = Math.floor(prng.next() * max);
    indices.add(idx);
  }

  return Array.from(indices).sort((a, b) => a - b);
}
