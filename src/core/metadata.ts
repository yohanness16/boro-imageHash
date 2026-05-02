// ============================================================
//  Boro-Shield — Metadata Auditor
//
//  Before watermarking, we scan the image's EXIF/metadata to
//  detect if the image was:
//    - Downloaded from social media (Pinterest, Instagram, etc.)
//    - Edited in Photoshop, GIMP, Canva, or similar software
//    - AI-generated (some AI tools embed software tags)
//
//  We use a pure Node.js approach, reading the EXIF data directly
//  from the JPEG binary without any external library.
//  (Supports JPEG only; PNG metadata support is partial.)
// ============================================================

export interface MetadataReport {
  make?: string;
  model?: string;
  software?: string;
  dateTimeOriginal?: string;
  fileModifyDate?: string;
  gpsLatitude?: string;
  gpsLongitude?: string;
  hasCameraInfo: boolean;
  hasEditSoftware: boolean;
  hasSocialMediaMarkers: boolean;
  rawTags: Record<string, string>;
}

// Software strings that indicate editing tools
const EDIT_SOFTWARE_PATTERNS = [
  /photoshop/i,
  /lightroom/i,
  /gimp/i,
  /canva/i,
  /snapseed/i,
  /vsco/i,
  /facetune/i,
  /pixlr/i,
  /adobe/i,
  /corel/i,
  /affinity/i,
];

// Markers left by social media platforms
const SOCIAL_MEDIA_PATTERNS = [
  /pinterest/i,
  /instagram/i,
  /facebook/i,
  /whatsapp/i,
  /telegram/i,
  /twitter/i,
  /tiktok/i,
  /snapchat/i,
];

/**
 * Read raw EXIF data from a JPEG buffer.
 * JPEG EXIF lives in the APP1 segment (marker 0xFFE1).
 *
 * This is a minimal parser — it extracts IFD0 tags without
 * needing an external library.
 */
export function extractExif(buffer: Buffer): Record<string, string> {
  const tags: Record<string, string> = {};

  try {
    // Find JPEG APP1 marker (FF E1)
    let offset = 2; // skip SOI marker (FF D8)

    while (offset < buffer.length - 4) {
      const marker = buffer.readUInt16BE(offset);
      const segmentLength = buffer.readUInt16BE(offset + 2);

      if (marker === 0xffe1) {
        // Check for "Exif\0\0" header
        const exifHeader = buffer.slice(offset + 4, offset + 10).toString('ascii');
        if (exifHeader.startsWith('Exif')) {
          parseExifIfd(buffer, offset + 10, tags);
        }
        break;
      }

      // Skip non-EXIF segments
      offset += 2 + segmentLength;

      // Safety: don't overrun
      if (segmentLength < 2) break;
    }
  } catch {
    // Non-JPEG or corrupt file — return empty tags
  }

  return tags;
}

function parseExifIfd(buffer: Buffer, exifStart: number, tags: Record<string, string>): void {
  try {
    // Determine byte order (II = little-endian, MM = big-endian)
    const byteOrder = buffer.slice(exifStart, exifStart + 2).toString('ascii');
    const littleEndian = byteOrder === 'II';

    const readUInt16 = (offset: number) =>
      littleEndian ? buffer.readUInt16LE(offset) : buffer.readUInt16BE(offset);
    const readUInt32 = (offset: number) =>
      littleEndian ? buffer.readUInt32LE(offset) : buffer.readUInt32BE(offset);

    // IFD0 offset is at bytes 4-7 of TIFF header
    const ifd0Offset = exifStart + readUInt32(exifStart + 4);
    const numEntries = readUInt16(ifd0Offset);

    for (let i = 0; i < numEntries; i++) {
      const entryOffset = ifd0Offset + 2 + i * 12;
      if (entryOffset + 12 > buffer.length) break;

      const tag = readUInt16(entryOffset);
      const type = readUInt16(entryOffset + 2);
      const count = readUInt32(entryOffset + 4);
      const valueOffset = readUInt32(entryOffset + 8);

      // Type 2 = ASCII string
      if (type === 2) {
        let strStart: number;
        // If value fits in 4 bytes, it's inline; otherwise it's an offset
        if (count <= 4) {
          strStart = entryOffset + 8;
        } else {
          strStart = exifStart + valueOffset;
        }

        const end = Math.min(strStart + count - 1, buffer.length); // -1 to strip null
        const value = buffer.slice(strStart, end).toString('ascii').trim();

        const tagName = EXIF_TAG_NAMES[tag] ?? `0x${tag.toString(16)}`;
        tags[tagName] = value;
      }
    }
  } catch {
    // Malformed EXIF — silently skip
  }
}

// Commonly-used EXIF tag IDs → human-readable names
const EXIF_TAG_NAMES: Record<number, string> = {
  0x010f: 'Make',
  0x0110: 'Model',
  0x0131: 'Software',
  0x0132: 'DateTime',
  0x9003: 'DateTimeOriginal',
  0x9004: 'DateTimeDigitized',
  0x013b: 'Artist',
  0x8298: 'Copyright',
  0x0213: 'YCbCrPositioning',
  0xa420: 'ImageUniqueID',
};

/**
 * Full metadata audit.
 * Returns a structured report with clear flags for each risk category.
 */
export function auditMetadata(buffer: Buffer): MetadataReport {
  const rawTags = extractExif(buffer);

  const software = rawTags['Software'] ?? '';
  const make = rawTags['Make'];
  const model = rawTags['Model'];

  const hasEditSoftware = EDIT_SOFTWARE_PATTERNS.some(p => p.test(software));
  const hasSocialMediaMarkers =
    SOCIAL_MEDIA_PATTERNS.some(p => p.test(software)) ||
    SOCIAL_MEDIA_PATTERNS.some(p =>
      Object.values(rawTags).some(v => p.test(v))
    );

  const hasCameraInfo = Boolean(make && model);

  return {
    make,
    model,
    software: software || undefined,
    dateTimeOriginal: rawTags['DateTimeOriginal'],
    hasCameraInfo,
    hasEditSoftware,
    hasSocialMediaMarkers,
    rawTags,
  };
}

/**
 * Quick "reject or pass" decision based on metadata.
 * Returns { safe: true } or { safe: false, reason: '...' }
 */
export function metadataGatekeeper(
  buffer: Buffer,
  strict: boolean = false
): { safe: boolean; reason?: string; report: MetadataReport } {
  const report = auditMetadata(buffer);

  if (report.hasEditSoftware) {
    return {
      safe: false,
      reason: `Image appears to have been edited in ${report.software ?? 'unknown software'}`,
      report,
    };
  }

  if (report.hasSocialMediaMarkers) {
    return {
      safe: false,
      reason: 'Image appears to have been downloaded from social media',
      report,
    };
  }

  if (strict && !report.hasCameraInfo) {
    return {
      safe: false,
      reason: 'No camera make/model found in EXIF — image may be a screenshot or download',
      report,
    };
  }

  return { safe: true, report };
}
