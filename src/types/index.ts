// ============================================================
//  Boro-Shield — Type Definitions
//  All interfaces and enums used across the library
// ============================================================

export interface ShieldConfig {
  /** HMAC secret key — NEVER hard-code. Use process.env.SHIELD_SECRET */
  secretKey: string;
  /** 0.0 (light) → 1.0 (heavy). Default: 0.7 */
  watermarkDensity?: number;
  /** Max Hamming Distance for perceptual hash matching. Default: 10 */
  sensitivity?: number;
  /** DCT coefficient strength modifier. Default: 5 */
  strength?: number;
}

export interface WatermarkPayload {
  /** Unique identifier of the image owner */
  ownerId: string;
  /** Optional: GPS or address string */
  location?: string;
  /** Additional arbitrary fields to embed */
  [key: string]: string | number | boolean | undefined;
}

export interface AuditResult {
  /** true = image passed all checks and is safe to watermark */
  isSafe: boolean;
  /** Reason for rejection, if any */
  reason?: string;
  /** Detected metadata info */
  meta?: Record<string, string>;
}

export interface VerifyResult {
  /** Whether a valid Boro-Shield watermark was found */
  hasWatermark: boolean;
  /** Decoded payload from the watermark (if found) */
  payload?: WatermarkPayload;
  /** Whether the watermark signature is valid against the secret */
  isAuthentic: boolean;
  /** Whether the image appears AI-generated */
  likelyAIGenerated?: boolean;
  /** Rejection reason (if not authentic) */
  reason?: string;
}

export interface HashResult {
  /** 64-character hex HMAC-SHA256 fingerprint */
  fingerprint: string;
  /** Raw 64-bit perceptual hash (as binary string) */
  pHash: string;
}

export interface DCTBlock {
  coefficients: number[];
  x: number;
  y: number;
}

export interface PRNGState {
  seed: number;
}
