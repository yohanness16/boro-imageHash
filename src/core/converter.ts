// ============================================================
//  Boro-Shield — Optional Format Converter
//
//  This module tries to convert JPEG/PNG → BMP using whatever
//  tool is available on the system (ImageMagick, ffmpeg, or
//  GraphicsMagick). All are free and commonly installed.
//
//  Zero NPM dependencies — uses only Node.js child_process.
//
//  If NONE of these tools are available, it throws a clear
//  error explaining exactly how to install one.
// ============================================================

import { execFile, execFileSync } from 'child_process';
import { writeFileSync, readFileSync, unlinkSync, existsSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { randomBytes } from 'crypto';

type ConverterTool = 'convert' | 'ffmpeg' | 'gm' | 'magick';

/** Check if a CLI tool exists on PATH */
function toolExists(name: string): boolean {
  try {
    execFileSync(name, ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    try {
      execFileSync('which', [name], { stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  }
}

/** Find the first available conversion tool */
function findTool(): ConverterTool | null {
  // 'magick' = ImageMagick v7+, 'convert' = ImageMagick v6
  if (toolExists('magick'))   return 'magick';
  if (toolExists('convert'))  return 'convert';
  if (toolExists('ffmpeg'))   return 'ffmpeg';
  if (toolExists('gm'))       return 'gm';
  return null;
}

/**
 * Build the shell command to convert an image file to BMP.
 */
function buildCommand(
  tool: ConverterTool,
  inputPath: string,
  outputPath: string
): { cmd: string; args: string[] } {
  switch (tool) {
    case 'magick':
      return { cmd: 'magick', args: [inputPath, '-type', 'TrueColor', outputPath] };
    case 'convert':
      return { cmd: 'convert', args: [inputPath, '-type', 'TrueColor', outputPath] };
    case 'ffmpeg':
      return { cmd: 'ffmpeg', args: ['-y', '-i', inputPath, outputPath] };
    case 'gm':
      return { cmd: 'gm', args: ['convert', inputPath, outputPath] };
  }
}

/**
 * Convert any image buffer (JPEG, PNG, WebP, TIFF, etc.)
 * to a 24-bit BMP buffer using a system tool.
 *
 * Uses temp files — cleaned up automatically.
 *
 * @throws If no conversion tool is found on the system.
 */
export async function convertToBMP(inputBuffer: Buffer, inputExt: string = 'jpg'): Promise<Buffer> {
  const tool = findTool();

  if (!tool) {
    throw new Error(
      '[boro-shield] No image conversion tool found on this system.\n\n' +
      'Boro-Shield needs one of these to convert JPEG/PNG to BMP:\n\n' +
      '  Ubuntu/Debian:  sudo apt install imagemagick\n' +
      '  macOS:          brew install imagemagick\n' +
      '  Windows:        https://imagemagick.org/script/download.php\n' +
      '  Alternative:    sudo apt install ffmpeg\n\n' +
      'Or pre-convert your image to BMP manually:\n' +
      '  convert input.jpg output.bmp\n'
    );
  }

  // Write input to a temp file
  const id       = randomBytes(8).toString('hex');
  const inPath   = join(tmpdir(), `bshield_in_${id}.${inputExt}`);
  const outPath  = join(tmpdir(), `bshield_out_${id}.bmp`);

  writeFileSync(inPath, inputBuffer);

  try {
    await new Promise<void>((resolve, reject) => {
      const { cmd, args } = buildCommand(tool, inPath, outPath);
      execFile(cmd, args, (err) => {
        if (err) reject(new Error(`[boro-shield] Conversion failed: ${err.message}`));
        else resolve();
      });
    });

    if (!existsSync(outPath)) {
      throw new Error('[boro-shield] Conversion produced no output file.');
    }

    return readFileSync(outPath);
  } finally {
    // Always clean up temp files
    try { unlinkSync(inPath); }  catch {}
    try { unlinkSync(outPath); } catch {}
  }
}

/**
 * Detect the file extension from magic bytes.
 * Used to write the correct temp file extension for converters.
 */
export function detectExtension(buffer: Buffer): string {
  if (buffer[0] === 0xff && buffer[1] === 0xd8) return 'jpg';
  if (buffer[0] === 0x89 && buffer[1] === 0x50) return 'png';
  if (buffer[0] === 0x42 && buffer[1] === 0x4d) return 'bmp';
  if (buffer[0] === 0x52 && buffer[1] === 0x49) return 'webp'; // RIFF
  if (buffer[0] === 0x47 && buffer[1] === 0x49) return 'gif';
  return 'bin';
}

/** Returns true if the buffer is already a BMP or PPM (natively supported) */
export function isNativeFormat(buffer: Buffer): boolean {
  if (buffer[0] === 0x42 && buffer[1] === 0x4d) return true; // BMP
  if (buffer[0] === 0x50 && buffer[1] === 0x36) return true; // PPM P6
  return false;
}
