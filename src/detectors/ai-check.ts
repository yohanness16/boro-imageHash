// ============================================================
//  Boro-Shield — AI-Generation Detector
//
//  AI-generated images (Stable Diffusion, Midjourney, DALL-E, etc.)
//  leave subtle patterns in the image's frequency spectrum that
//  are invisible to the human eye but detectable with signal analysis.
//
//  Primary detection method: High-Frequency Checkerboard Analysis
//    - AI upsampling (nearest-neighbour / bilinear) creates
//      periodic aliasing patterns in the high-frequency DCT zone.
//    - We call this the "checkerboard artifact".
//
//  Secondary method: Gradient Uniformity Score
//    - Real photographs have a specific distribution of local
//      gradient magnitudes (edges, textures, noise).
//    - Pure AI images often have unnaturally smooth gradients in
//      skin/sky areas and unnaturally sharp ones at object edges.
//
//  Note: This is a heuristic detector, not a certified model.
//  For production use, integrate your own trained classifier
//  via the `externalCheck` option in BoroShield config.
// ============================================================

export interface AICheckResult {
  likelyAI: boolean;
  confidence: number; // 0.0 – 1.0
  checkerboardScore: number;
  gradientScore: number;
  reason: string;
}

/**
 * Analyse a raw pixel channel (width × height grayscale values)
 * for the checkerboard artifact typical of AI-upsampled images.
 *
 * Algorithm:
 *   1. Compute horizontal and vertical finite differences (gradients)
 *   2. Measure the "alternating pattern score" — in AI images,
 *      gradients alternate sign at regular (1-pixel) intervals
 *      far more often than in real photographs.
 *   3. Return a score in [0, 1] — higher = more AI-like.
 */
function computeCheckerboardScore(
  pixels: number[],
  width: number,
  height: number
): number {
  let alternations = 0;
  let total = 0;

  // Horizontal pass
  for (let y = 0; y < height; y++) {
    for (let x = 1; x < width - 1; x++) {
      const prev = pixels[y * width + x - 1];
      const curr = pixels[y * width + x];
      const next = pixels[y * width + x + 1];
      const d1 = curr - prev;
      const d2 = next - curr;
      if (Math.sign(d1) !== 0 && Math.sign(d2) !== 0 && Math.sign(d1) !== Math.sign(d2)) {
        alternations++;
      }
      total++;
    }
  }

  // Vertical pass
  for (let y = 1; y < height - 1; y++) {
    for (let x = 0; x < width; x++) {
      const prev = pixels[(y - 1) * width + x];
      const curr = pixels[y * width + x];
      const next = pixels[(y + 1) * width + x];
      const d1 = curr - prev;
      const d2 = next - curr;
      if (Math.sign(d1) !== 0 && Math.sign(d2) !== 0 && Math.sign(d1) !== Math.sign(d2)) {
        alternations++;
      }
      total++;
    }
  }

  return total > 0 ? alternations / total : 0;
}

/**
 * Compute gradient uniformity score.
 * Real photographs have a heavy-tailed distribution of gradient magnitudes.
 * AI images tend to have many near-zero gradients (smooth areas) and
 * unusually sharp edges — a bimodal distribution.
 *
 * We measure the ratio of "near-zero" to "mid-range" gradient magnitudes.
 * A high ratio (lots of smooth + sharp, little mid-range) → AI-like.
 */
function computeGradientScore(
  pixels: number[],
  width: number,
  height: number
): number {
  let nearZero = 0;
  let midRange = 0;
  let sharp = 0;

  for (let y = 0; y < height - 1; y++) {
    for (let x = 0; x < width - 1; x++) {
      const dx = Math.abs(pixels[y * width + x + 1] - pixels[y * width + x]);
      const dy = Math.abs(pixels[(y + 1) * width + x] - pixels[y * width + x]);
      const mag = Math.sqrt(dx * dx + dy * dy);

      if (mag < 5) nearZero++;
      else if (mag < 30) midRange++;
      else sharp++;
    }
  }

  const total = nearZero + midRange + sharp;
  if (total === 0) return 0;

  // Bimodality ratio — higher means more AI-like distribution
  const bimodality = (nearZero + sharp) / total;
  const smoothness = nearZero / total;

  // Combine: very smooth images with many sharp edges score high
  return (bimodality * 0.6 + smoothness * 0.4);
}

/**
 * Run AI-generation heuristics on a raw pixel array.
 *
 * @param pixels    Flat array of grayscale pixel values (0-255)
 * @param width     Image width in pixels
 * @param height    Image height in pixels
 * @param threshold Confidence threshold to flag as AI (default 0.55)
 */
export function detectAIGenerated(
  pixels: number[],
  width: number,
  height: number,
  threshold: number = 0.55
): AICheckResult {
  const checkerboardScore = computeCheckerboardScore(pixels, width, height);
  const gradientScore = computeGradientScore(pixels, width, height);

  // Weighted combination
  // Checkerboard is the stronger signal, gradient is supporting evidence
  const confidence = checkerboardScore * 0.65 + gradientScore * 0.35;
  const likelyAI = confidence >= threshold;

  let reason = 'Image appears authentic';
  if (likelyAI) {
    if (checkerboardScore > 0.45) {
      reason = 'High-frequency checkerboard pattern detected (common in AI-upsampled images)';
    } else {
      reason = 'Unnatural gradient distribution detected (bimodal — smooth + sharp with little mid-range)';
    }
  }

  return {
    likelyAI,
    confidence,
    checkerboardScore,
    gradientScore,
    reason,
  };
}
