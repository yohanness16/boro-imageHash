// ============================================================
//  Boro-Shield — Main Public API  (ZERO external dependencies)
//
//  All image processing is done with our own pure-JS codec.
//  The only modules used are Node.js built-ins:
//    - crypto  (HMAC-SHA256, timingSafeEqual)
//    - child_process (optional: JPEG/PNG auto-conversion)
//    - fs, os, path  (optional: temp files for conversion)
//
//  Supported input formats (native, no tools needed):
//    - BMP  (24-bit uncompressed)
//    - PPM  (P6 binary)
//
//  Supported input formats (needs ImageMagick or ffmpeg):
//    - JPEG, PNG, WebP, TIFF etc.
//    -> use shield.convertAndProtect() or shield.convertAndVerify()
// ============================================================

import {
  decodeImage, encodeImage,
  extractChannel, writeChannel,
  toGreyscale, resizeNearest,
} from './core/image.js';
import type { ImageData } from './core/image.js';
import { convertToBMP, detectExtension, isNativeFormat } from './core/converter.js';
import { dct2d, idct2d, encodeBlockBits, decodeBlockBits, stringToBits, bitsToString } from './core/dct.js';
import { generateFingerprint, areDuplicates } from './core/hash.js';
import { metadataGatekeeper } from './core/metadata.js';
import { detectAIGenerated } from './detectors/ai-check.js';
import { getScatterIndices } from './crypto/prng.js';
import { signPayload, verifyPayload } from './crypto/hmac.js';
import type { ShieldConfig, WatermarkPayload, AuditResult, VerifyResult, HashResult } from './types/index.js';

const BLOCK_SIZE     = 8;
const BITS_PER_BLOCK = 11;
const DEFAULT_REDUNDANCY = 5;

export class BoroShield {
  private config: Required<ShieldConfig>;

  constructor(config: ShieldConfig) {
    if (!config.secretKey || config.secretKey.length < 16) {
      throw new Error(
        '[BoroShield] secretKey must be at least 16 characters.\n' +
        'Generate one: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"'
      );
    }
    this.config = {
      secretKey:        config.secretKey,
      watermarkDensity: config.watermarkDensity ?? 0.7,
      sensitivity:      config.sensitivity      ?? 10,
      strength:         config.strength         ?? 5,
    };
  }

  async audit(
    imageBuffer: Buffer,
    options: { strict?: boolean; skipAICheck?: boolean } = {}
  ): Promise<AuditResult> {
    const metaResult = metadataGatekeeper(imageBuffer, options.strict ?? false);
    if (!metaResult.safe) {
      return { isSafe: false, reason: metaResult.reason, meta: metaResult.report.rawTags };
    }

    if (!options.skipAICheck) {
      let img: ImageData | null = null;
      try {
        const buf = isNativeFormat(imageBuffer)
          ? imageBuffer
          : await convertToBMP(imageBuffer, detectExtension(imageBuffer));
        img = decodeImage(buf);
      } catch { /* skip AI check if we can't decode */ }

      if (img) {
        const grey = toGreyscale(img);
        const aiResult = detectAIGenerated(grey, img.width, img.height);
        if (aiResult.likelyAI) {
          return {
            isSafe: false,
            reason: `AI-generated image detected (confidence: ${(aiResult.confidence * 100).toFixed(1)}%). ${aiResult.reason}`,
            meta: metaResult.report.rawTags,
          };
        }
      }
    }

    return { isSafe: true, meta: metaResult.report.rawTags };
  }

  async protect(
    imageBuffer: Buffer,
    payload: WatermarkPayload,
    redundancy: number = DEFAULT_REDUNDANCY
  ): Promise<{ protectedBuffer: Buffer; fingerprint: HashResult }> {
    const img = decodeImage(imageBuffer);
    return this._protectImageData(img, payload, redundancy);
  }

  async convertAndProtect(
    imageBuffer: Buffer,
    payload: WatermarkPayload,
    redundancy: number = DEFAULT_REDUNDANCY
  ): Promise<{ protectedBuffer: Buffer; fingerprint: HashResult }> {
    let buf = imageBuffer;
    if (!isNativeFormat(imageBuffer)) {
      buf = await convertToBMP(imageBuffer, detectExtension(imageBuffer));
    }
    return this.protect(buf, payload, redundancy);
  }

  async verify(imageBuffer: Buffer): Promise<VerifyResult> {
    let buf = imageBuffer;
    if (!isNativeFormat(imageBuffer)) {
      try {
        buf = await convertToBMP(imageBuffer, detectExtension(imageBuffer));
      } catch {
        return { hasWatermark: false, isAuthentic: false,
          reason: 'Cannot decode image. Install ImageMagick or use BMP/PPM.' };
      }
    }
    const img = decodeImage(buf);
    return this._verifyImageData(img);
  }

  async convertAndVerify(imageBuffer: Buffer): Promise<VerifyResult> {
    return this.verify(imageBuffer);
  }

  async fingerprint(imageBuffer: Buffer): Promise<HashResult> {
    let buf = imageBuffer;
    if (!isNativeFormat(imageBuffer)) {
      buf = await convertToBMP(imageBuffer, detectExtension(imageBuffer));
    }
    const img   = decodeImage(buf);
    const grey  = toGreyscale(img);
    const small = resizeNearest(grey, img.width, img.height, 32, 32);
    return generateFingerprint(small, this.config.secretKey);
  }

  async compare(bufA: Buffer, bufB: Buffer): Promise<{
    isDuplicate: boolean; hammingDistance: number; similarity: number;
  }> {
    const [fpA, fpB] = await Promise.all([this.fingerprint(bufA), this.fingerprint(bufB)]);
    let dist = 0;
    for (let i = 0; i < fpA.pHash.length; i++) {
      if (fpA.pHash[i] !== fpB.pHash[i]) dist++;
    }
    return {
      isDuplicate:     areDuplicates(fpA.pHash, fpB.pHash, this.config.sensitivity),
      hammingDistance: dist,
      similarity:      1 - dist / fpA.pHash.length,
    };
  }

  private async _protectImageData(
    img: ImageData, payload: WatermarkPayload, redundancy: number
  ): Promise<{ protectedBuffer: Buffer; fingerprint: HashResult }> {
    const { width, height } = img;
    const fullPayload = { ...payload, _ts: Date.now(), _v: '1' };
    const token       = signPayload(fullPayload, this.config.secretKey);
    const tokenBits   = stringToBits(token);

    const blocksX       = Math.floor(width  / BLOCK_SIZE);
    const blocksY       = Math.floor(height / BLOCK_SIZE);
    const totalBlocks   = blocksX * blocksY;
    const blocksPerCopy = Math.ceil(tokenBits.length / BITS_PER_BLOCK);
    const blocksNeeded  = blocksPerCopy * redundancy;

    if (totalBlocks < blocksNeeded) {
      throw new Error(
        `[BoroShield] Image too small (${width}x${height}). ` +
        `Need ${blocksNeeded} blocks, have ${totalBlocks}. Use a larger image.`
      );
    }

    const selectedIndices = getScatterIndices(
      this.config.secretKey, 'watermark-scatter-v1', blocksNeeded, totalBlocks
    );

    const greenChannel = extractChannel(img, 1);

    for (let copyIdx = 0; copyIdx < redundancy; copyIdx++) {
      const copyBlocks = selectedIndices.slice(copyIdx * blocksPerCopy, (copyIdx + 1) * blocksPerCopy);
      for (let bIdx = 0; bIdx < copyBlocks.length; bIdx++) {
        const flatIdx = copyBlocks[bIdx];
        const blockX  = (flatIdx % blocksX) * BLOCK_SIZE;
        const blockY  = Math.floor(flatIdx / blocksX) * BLOCK_SIZE;
        const block   = this._extractBlock(greenChannel, width, blockX, blockY);
        const coeffs  = dct2d(block);
        const slice   = tokenBits.slice(bIdx * BITS_PER_BLOCK, (bIdx + 1) * BITS_PER_BLOCK) as (0|1)[];
        const mod     = encodeBlockBits(coeffs, slice, this.config.strength);
        this._writeBlock(greenChannel, width, blockX, blockY, idct2d(mod));
      }
    }

    writeChannel(img, 1, greenChannel);
    const protectedBuffer = encodeImage(img);
    const grey   = toGreyscale(img);
    const small  = resizeNearest(grey, width, height, 32, 32);
    const fingerprint = generateFingerprint(small, this.config.secretKey);
    return { protectedBuffer, fingerprint };
  }

  private _verifyImageData(img: ImageData): VerifyResult {
    const { width, height } = img;
    const blocksX     = Math.floor(width  / BLOCK_SIZE);
    const blocksY     = Math.floor(height / BLOCK_SIZE);
    const totalBlocks = blocksX * blocksY;
    const maxProbe    = Math.min(totalBlocks, 500);
    const candidates  = getScatterIndices(
      this.config.secretKey, 'watermark-scatter-v1', maxProbe, totalBlocks
    );

    const greenChannel    = extractChannel(img, 1);
    const collectedBits: (0|1)[] = [];

    for (const flatIdx of candidates) {
      const blockX = (flatIdx % blocksX) * BLOCK_SIZE;
      const blockY = Math.floor(flatIdx / blocksX) * BLOCK_SIZE;
      if (blockX + BLOCK_SIZE > width || blockY + BLOCK_SIZE > height) continue;
      const block  = this._extractBlock(greenChannel, width, blockX, blockY);
      const coeffs = dct2d(block);
      collectedBits.push(...decodeBlockBits(coeffs, BITS_PER_BLOCK, this.config.strength));
    }

    const rawStr = bitsToString(collectedBits);
    if (!rawStr || rawStr.length < 20) {
      return { hasWatermark: false, isAuthentic: false, reason: 'No watermark data found' };
    }

    for (let end = rawStr.length; end > 20; end--) {
      const decoded = verifyPayload(rawStr.slice(0, end), this.config.secretKey);
      if (decoded) {
        return { hasWatermark: true, isAuthentic: true, payload: decoded as WatermarkPayload };
      }
    }

    return {
      hasWatermark: true, isAuthentic: false,
      reason: 'Watermark found but HMAC signature invalid — wrong key or tampered image',
    };
  }

  private _extractBlock(channel: number[], imageWidth: number, bx: number, by: number): number[] {
    const block: number[] = [];
    for (let y = 0; y < BLOCK_SIZE; y++)
      for (let x = 0; x < BLOCK_SIZE; x++)
        block.push(channel[(by + y) * imageWidth + (bx + x)]);
    return block;
  }

  private _writeBlock(channel: number[], imageWidth: number, bx: number, by: number, block: number[]): void {
    for (let y = 0; y < BLOCK_SIZE; y++)
      for (let x = 0; x < BLOCK_SIZE; x++)
        channel[(by + y) * imageWidth + (bx + x)] =
          Math.max(0, Math.min(255, Math.round(block[y * BLOCK_SIZE + x])));
  }
}

export type { ShieldConfig, WatermarkPayload, AuditResult, VerifyResult, HashResult };
export { hammingDistance }   from './core/hash.js';
export { auditMetadata }     from './core/metadata.js';
export { detectAIGenerated } from './detectors/ai-check.js';
export { readBMP, writeBMP, readPPM, writePPM, decodeImage, encodeImage } from './core/image.js';
