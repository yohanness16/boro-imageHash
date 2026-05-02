// Boro-Shield — Test Suite (Zero Dependencies)
// Run: node tests/test.js  (after npm run build)
import assert from 'assert';

async function testDCTRoundTrip() {
  const { dct2d, idct2d } = await import('../dist/core/dct.js');
  const original = Array.from({ length: 64 }, (_, i) => (i * 3 + 50) % 256);
  const recovered = idct2d(dct2d(original));
  let maxError = 0;
  for (let i = 0; i < 64; i++) maxError = Math.max(maxError, Math.abs(original[i] - recovered[i]));
  assert(maxError <= 2, `DCT error too large: ${maxError}`);
  console.log(`  ✅ DCT round-trip: max error = ${maxError}`);
}

async function testBitEncoding() {
  const { stringToBits, bitsToString, dct2d, encodeBlockBits, decodeBlockBits } =
    await import('../dist/core/dct.js');
  const bits = stringToBits('Hello!');
  const coeffs = dct2d(Array.from({ length: 64 }, () => 128));
  const modified = encodeBlockBits(coeffs, bits.slice(0, 11), 5);
  const decoded = decodeBlockBits(modified, 11, 5);
  for (let i = 0; i < Math.min(11, bits.length); i++)
    assert.strictEqual(decoded[i], bits[i], `Bit ${i} mismatch`);
  console.log('  ✅ Bit encoding: all 11 bits match');
}

async function testHMAC() {
  const { signPayload, verifyPayload } = await import('../dist/crypto/hmac.js');
  const secret = 'test-secret-key-min-16-chars!!';
  const token = signPayload({ ownerId: 'u1' }, secret);
  assert(verifyPayload(token, secret)?.ownerId === 'u1', 'Payload mismatch');
  assert(verifyPayload(token, 'wrong-secret-1234567') === null, 'Wrong secret should fail');
  console.log('  ✅ HMAC sign/verify works');
}

async function testPRNG() {
  const { getScatterIndices } = await import('../dist/crypto/prng.js');
  const a = getScatterIndices('secret', 'salt', 20, 100);
  const b = getScatterIndices('secret', 'salt', 20, 100);
  assert.deepStrictEqual(a, b, 'Same seed must produce same output');
  assert.strictEqual(new Set(a).size, a.length, 'Indices must be unique');
  console.log('  ✅ PRNG: deterministic + unique');
}

async function testBMPCodec() {
  const { writeBMP, readBMP } = await import('../dist/core/image.js');
  const img = {
    width: 16, height: 16,
    data: new Uint8Array(16 * 16 * 4).fill(128),
  };
  // Set alpha to 255
  for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255;
  const bmpBuf = writeBMP(img);
  const decoded = readBMP(bmpBuf);
  assert.strictEqual(decoded.width, 16);
  assert.strictEqual(decoded.height, 16);
  assert.strictEqual(decoded.data[0], 128, 'R channel should be 128');
  console.log('  ✅ BMP codec: write→read round-trip correct');
}

async function testPHash() {
  const { computePHash, hammingDistance } = await import('../dist/core/hash.js');
  const pixels = Array.from({ length: 1024 }, (_, i) => (i * 7 + 100) % 256);
  const h1 = computePHash(pixels);
  const h2 = computePHash(pixels);
  assert.strictEqual(hammingDistance(h1, h2), 0, 'Same pixels → distance 0');
  console.log('  ✅ pHash: identical images have distance 0');
}

async function runAll() {
  console.log('\n🛡️  Boro-Shield Test Suite\n');
  const tests = [
    ['DCT Round-Trip', testDCTRoundTrip],
    ['Bit Encoding', testBitEncoding],
    ['HMAC Sign/Verify', testHMAC],
    ['PRNG Determinism', testPRNG],
    ['BMP Codec', testBMPCodec],
    ['Perceptual Hash', testPHash],
  ];
  let passed = 0, failed = 0;
  for (const [name, fn] of tests) {
    try {
      console.log(`[${name}]`);
      await fn();
      passed++;
    } catch (err) {
      console.error(`  ❌ FAILED: ${err.message}`);
      failed++;
    }
  }
  console.log(`\n──────────────────────────────`);
  console.log(`${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}
runAll();
