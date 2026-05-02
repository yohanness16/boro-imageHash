// ============================================================
//  Boro-Shield — Pure Node.js Image Codec (Zero Dependencies)
//
//  We support BMP (24-bit) as our working format because:
//    - BMP is dead simple: no compression, raw RGB pixels
//    - We can write a full BMP parser in ~100 lines
//    - Users convert their JPEGs/PNGs to BMP once, then we handle it
//
//  We also provide a JPEG-compatible PPM reader for convenience.
//
//  Pipeline:
//    User image → ImageData (raw RGBA pixels) → watermark → BMP out
//
//  Supported input formats:
//    - BMP  (24-bit, uncompressed) — native
//    - PPM  (P6 binary)            — native
//    - Raw pixel arrays            — native
//
//  For JPEG/PNG users: convert once with system tools OR
//  use the included convertToBMP() helper that uses Node's
//  child_process to call ImageMagick/ffmpeg if available,
//  falling back to a pure-JS BMP writer.
// ============================================================

export interface ImageData {
  width: number;
  height: number;
  /** Flat RGBA array: [R,G,B,A, R,G,B,A, ...] row by row, top-to-bottom */
  data: Uint8Array;
}

// ----------------------------------------------------------------
//  BMP Reader (24-bit uncompressed DIB)
// ----------------------------------------------------------------

/**
 * Parse a 24-bit BMP file buffer into an ImageData object.
 * Handles both bottom-up (normal) and top-down BMP orientations.
 */
export function readBMP(buffer: Buffer): ImageData {
  // BMP file header: 14 bytes
  if (buffer[0] !== 0x42 || buffer[1] !== 0x4d) {
    throw new Error('[boro-shield] Not a valid BMP file (missing BM signature)');
  }

  const pixelDataOffset = buffer.readUInt32LE(10);
  // DIB header starts at byte 14
  const dibHeaderSize  = buffer.readUInt32LE(14);
  const width          = buffer.readInt32LE(18);
  const rawHeight      = buffer.readInt32LE(22);
  const bitsPerPixel   = buffer.readUInt16LE(28);
  const compression    = buffer.readUInt32LE(30);

  if (bitsPerPixel !== 24) {
    throw new Error(`[boro-shield] Only 24-bit BMP supported, got ${bitsPerPixel}-bit`);
  }
  if (compression !== 0) {
    throw new Error('[boro-shield] Compressed BMP not supported — use uncompressed BMP');
  }

  // Negative height means top-down; positive means bottom-up (standard)
  const height = Math.abs(rawHeight);
  const topDown = rawHeight < 0;

  // BMP rows are padded to 4-byte boundaries
  const rowSize = Math.floor((bitsPerPixel * width + 31) / 32) * 4;

  const rgba = new Uint8Array(width * height * 4);

  for (let y = 0; y < height; y++) {
    // In bottom-up BMP, row 0 in file = last row in image
    const srcRow  = topDown ? y : (height - 1 - y);
    const rowStart = pixelDataOffset + srcRow * rowSize;

    for (let x = 0; x < width; x++) {
      const srcIdx  = rowStart + x * 3;
      const dstIdx  = (y * width + x) * 4;

      // BMP stores pixels as BGR
      rgba[dstIdx + 0] = buffer[srcIdx + 2]; // R
      rgba[dstIdx + 1] = buffer[srcIdx + 1]; // G
      rgba[dstIdx + 2] = buffer[srcIdx + 0]; // B
      rgba[dstIdx + 3] = 255;                // A (fully opaque)
    }
  }

  return { width, height, data: rgba };
}

// ----------------------------------------------------------------
//  BMP Writer (24-bit uncompressed)
// ----------------------------------------------------------------

/**
 * Encode an ImageData object as a 24-bit BMP buffer.
 * Output is always bottom-up (standard BMP orientation).
 */
export function writeBMP(img: ImageData): Buffer {
  const { width, height, data } = img;

  // Row stride padded to 4 bytes
  const rowSize    = Math.floor((24 * width + 31) / 32) * 4;
  const pixelBytes = rowSize * height;
  const fileSize   = 54 + pixelBytes; // 14 (file header) + 40 (DIB header) + pixels

  const buf = Buffer.alloc(fileSize, 0);

  // --- File Header (14 bytes) ---
  buf.write('BM', 0, 'ascii');            // Signature
  buf.writeUInt32LE(fileSize, 2);          // File size
  buf.writeUInt32LE(0, 6);                 // Reserved
  buf.writeUInt32LE(54, 10);              // Pixel data offset

  // --- DIB Header / BITMAPINFOHEADER (40 bytes) ---
  buf.writeUInt32LE(40, 14);              // Header size
  buf.writeInt32LE(width, 18);            // Width
  buf.writeInt32LE(-height, 22);          // Negative = top-down
  buf.writeUInt16LE(1, 26);               // Color planes
  buf.writeUInt16LE(24, 28);              // Bits per pixel
  buf.writeUInt32LE(0, 30);               // Compression (none)
  buf.writeUInt32LE(pixelBytes, 34);      // Image size
  buf.writeInt32LE(2835, 38);             // X pixels per metre (~72 DPI)
  buf.writeInt32LE(2835, 42);             // Y pixels per metre
  buf.writeUInt32LE(0, 46);               // Colors in table
  buf.writeUInt32LE(0, 50);               // Important colors

  // --- Pixel Data ---
  for (let y = 0; y < height; y++) {
    const rowStart = 54 + y * rowSize;
    for (let x = 0; x < width; x++) {
      const srcIdx = (y * width + x) * 4;
      const dstIdx = rowStart + x * 3;
      buf[dstIdx + 0] = data[srcIdx + 2]; // B
      buf[dstIdx + 1] = data[srcIdx + 1]; // G
      buf[dstIdx + 2] = data[srcIdx + 0]; // R
      // Padding bytes are already 0 from Buffer.alloc
    }
  }

  return buf;
}

// ----------------------------------------------------------------
//  PPM Reader (P6 binary format — common raw image format)
// ----------------------------------------------------------------

/**
 * Parse a binary PPM (P6) file into ImageData.
 * PPM is a simple format: ASCII header + raw RGB bytes.
 * Many tools (ImageMagick, ffmpeg, GIMP) can export PPM.
 */
export function readPPM(buffer: Buffer): ImageData {
  // Find end of ASCII header (double newline or first \n after dimensions)
  let headerEnd = 0;
  let newlineCount = 0;

  // Parse header line by line
  const header: string[] = [];
  let i = 0;

  while (i < buffer.length) {
    // Read a line
    let lineEnd = i;
    while (lineEnd < buffer.length && buffer[lineEnd] !== 0x0a) lineEnd++;
    const line = buffer.slice(i, lineEnd).toString('ascii').trim();
    i = lineEnd + 1;

    // Skip comments
    if (line.startsWith('#')) continue;

    header.push(line);
    if (header.length === 3) {
      headerEnd = i;
      break;
    }
  }

  if (header[0] !== 'P6') {
    throw new Error('[boro-shield] Only binary PPM (P6) supported');
  }

  const [width, height] = header[1].split(/\s+/).map(Number);
  const maxVal = parseInt(header[2]);

  if (maxVal !== 255) {
    throw new Error('[boro-shield] Only 8-bit PPM (maxval=255) supported');
  }

  const rgba = new Uint8Array(width * height * 4);
  const pixelData = buffer.slice(headerEnd);

  for (let p = 0; p < width * height; p++) {
    rgba[p * 4 + 0] = pixelData[p * 3 + 0]; // R
    rgba[p * 4 + 1] = pixelData[p * 3 + 1]; // G
    rgba[p * 4 + 2] = pixelData[p * 3 + 2]; // B
    rgba[p * 4 + 3] = 255;
  }

  return { width, height, data: rgba };
}

/**
 * Write ImageData as a binary PPM (P6) buffer.
 */
export function writePPM(img: ImageData): Buffer {
  const { width, height, data } = img;
  const header = `P6\n${width} ${height}\n255\n`;
  const headerBuf = Buffer.from(header, 'ascii');
  const pixelBuf  = Buffer.alloc(width * height * 3);

  for (let p = 0; p < width * height; p++) {
    pixelBuf[p * 3 + 0] = data[p * 4 + 0];
    pixelBuf[p * 3 + 1] = data[p * 4 + 1];
    pixelBuf[p * 3 + 2] = data[p * 4 + 2];
  }

  return Buffer.concat([headerBuf, pixelBuf]);
}

// ----------------------------------------------------------------
//  Auto-detect format
// ----------------------------------------------------------------

/**
 * Detect image format from buffer magic bytes and decode it.
 * Supports: BMP, PPM.
 * For JPEG/PNG, throws a helpful error with conversion instructions.
 */
export function decodeImage(buffer: Buffer): ImageData {
  // BMP: 'BM'
  if (buffer[0] === 0x42 && buffer[1] === 0x4d) {
    return readBMP(buffer);
  }

  // PPM: 'P6'
  if (buffer[0] === 0x50 && buffer[1] === 0x36) {
    return readPPM(buffer);
  }

  // JPEG: FF D8
  if (buffer[0] === 0xff && buffer[1] === 0xd8) {
    throw new Error(
      '[boro-shield] JPEG detected. Convert to BMP first:\n' +
      '  ImageMagick: convert input.jpg output.bmp\n' +
      '  ffmpeg:      ffmpeg -i input.jpg output.bmp\n' +
      '  Or use shield.convertAndProtect() which does this automatically.'
    );
  }

  // PNG: 89 50 4E 47
  if (buffer[0] === 0x89 && buffer[1] === 0x50) {
    throw new Error(
      '[boro-shield] PNG detected. Convert to BMP first:\n' +
      '  ImageMagick: convert input.png output.bmp\n' +
      '  ffmpeg:      ffmpeg -i input.png output.bmp\n' +
      '  Or use shield.convertAndProtect() which does this automatically.'
    );
  }

  throw new Error('[boro-shield] Unsupported image format. Use BMP or PPM (P6).');
}

/**
 * Encode ImageData back to BMP (our canonical output format).
 */
export function encodeImage(img: ImageData): Buffer {
  return writeBMP(img);
}

// ----------------------------------------------------------------
//  Pixel helpers
// ----------------------------------------------------------------

/** Extract a single channel (0=R,1=G,2=B,3=A) as a flat number[] */
export function extractChannel(img: ImageData, channel: 0|1|2|3): number[] {
  const out: number[] = new Array(img.width * img.height);
  for (let i = 0; i < out.length; i++) {
    out[i] = img.data[i * 4 + channel];
  }
  return out;
}

/** Write a channel back into ImageData (in-place) */
export function writeChannel(img: ImageData, channel: 0|1|2|3, values: number[]): void {
  for (let i = 0; i < values.length; i++) {
    img.data[i * 4 + channel] = Math.max(0, Math.min(255, Math.round(values[i])));
  }
}

/** Convert RGB to greyscale (luminance) */
export function toGreyscale(img: ImageData): number[] {
  const out: number[] = new Array(img.width * img.height);
  for (let i = 0; i < out.length; i++) {
    const r = img.data[i * 4];
    const g = img.data[i * 4 + 1];
    const b = img.data[i * 4 + 2];
    // BT.601 luminance
    out[i] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
  }
  return out;
}

/**
 * Nearest-neighbour resize of a flat pixel array.
 * Used for pHash: resize any image to 32×32 before hashing.
 */
export function resizeNearest(
  pixels: number[],
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number
): number[] {
  const out: number[] = new Array(dstW * dstH);
  const xRatio = srcW / dstW;
  const yRatio = srcH / dstH;

  for (let y = 0; y < dstH; y++) {
    for (let x = 0; x < dstW; x++) {
      const srcX = Math.min(Math.floor(x * xRatio), srcW - 1);
      const srcY = Math.min(Math.floor(y * yRatio), srcH - 1);
      out[y * dstW + x] = pixels[srcY * srcW + srcX];
    }
  }

  return out;
}
