// ============================================================
//  Boro-Shield — HMAC & Cryptographic Utilities
//  Uses Node.js native `crypto` module. Zero external deps.
// ============================================================

import { createHmac, createHash, timingSafeEqual } from 'crypto';

/**
 * Generate an HMAC-SHA256 of `data` using `secret`.
 * Returns a lowercase hex string (64 chars).
 *
 * Why HMAC and not SHA256?
 *   Plain SHA256 is reversible in the sense that an attacker can
 *   brute-force known inputs. HMAC requires the secret key, so
 *   even if an attacker knows the algorithm, they cannot forge
 *   or verify hashes without the secret.
 */
export function hmacSHA256(data: string, secret: string): string {
  return createHmac('sha256', secret).update(data).digest('hex');
}

/**
 * Perform a constant-time comparison of two HMAC strings.
 * Prevents timing-attack leakage (an attacker cannot guess
 * characters one-by-one based on response time).
 */
export function verifyHmac(data: string, secret: string, expected: string): boolean {
  const actual = hmacSHA256(data, secret);
  try {
    return timingSafeEqual(Buffer.from(actual, 'hex'), Buffer.from(expected, 'hex'));
  } catch {
    return false; // length mismatch = definitely wrong
  }
}

/**
 * SHA256 of a buffer. Used for raw image integrity checks.
 */
export function sha256Buffer(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

/**
 * Serialize a WatermarkPayload to a compact, signed string.
 * Format: base64(JSON) + '.' + hmac(base64(JSON), secret)
 *
 * This is a lightweight JWT-style token that lives inside
 * the image's DCT coefficients.
 */
export function signPayload(payload: Record<string, unknown>, secret: string): string {
  const base = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = hmacSHA256(base, secret);
  return `${base}.${sig}`;
}

/**
 * Verify and decode a signed payload string.
 * Returns the parsed object or null if the signature is invalid.
 */
export function verifyPayload(
  token: string,
  secret: string
): Record<string, unknown> | null {
  const dotIndex = token.lastIndexOf('.');
  if (dotIndex === -1) return null;

  const base = token.slice(0, dotIndex);
  const sig = token.slice(dotIndex + 1);

  if (!verifyHmac(base, secret, sig)) return null;

  try {
    return JSON.parse(Buffer.from(base, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}
