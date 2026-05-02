// ============================================================
//  Boro-Shield — Usage Example (Zero Dependencies)
//  Run: SHIELD_SECRET=my-secret node examples/usage.js photo.bmp
// ============================================================

import { BoroShield } from '../dist/index.js';
import { readFileSync, writeFileSync } from 'fs';

const SECRET = process.env.SHIELD_SECRET ?? 'dev-secret-change-in-production-!!';
const shield = new BoroShield({ secretKey: SECRET, watermarkDensity: 0.8 });

async function run(imagePath) {
  console.log('\n🛡️  Boro-Shield Demo\n');

  const buffer = readFileSync(imagePath);

  // ---- 1. Audit ----
  console.log('[1] Auditing image...');
  const audit = await shield.audit(buffer);
  if (!audit.isSafe) {
    console.log('❌ Rejected:', audit.reason);
    return;
  }
  console.log('✅ Audit passed\n');

  // ---- 2. Protect ----
  console.log('[2] Watermarking...');
  const { protectedBuffer, fingerprint } = await shield.protect(buffer, {
    ownerId:  'user_yohannes_001',
    location: '9.0320,38.7469',
    app:      'boro-real-estate',
  });

  const outPath = imagePath.replace(/(\.\w+)$/, '_protected$1');
  writeFileSync(outPath, protectedBuffer);
  console.log('✅ Protected image saved to:', outPath);
  console.log('   Fingerprint (store in DB):', fingerprint.fingerprint, '\n');

  // ---- 3. Verify ----
  console.log('[3] Verifying watermark...');
  const verify = await shield.verify(protectedBuffer);
  if (verify.isAuthentic) {
    console.log('✅ Authentic watermark found!');
    console.log('   Owner:    ', verify.payload?.ownerId);
    console.log('   Location: ', verify.payload?.location);
    console.log('   Timestamp:', new Date(verify.payload?._ts).toISOString());
  } else {
    console.log('⚠️  Verification failed:', verify.reason);
  }

  // ---- 4. Compare ----
  console.log('\n[4] Duplicate check (original vs protected)...');
  const cmp = await shield.compare(buffer, protectedBuffer);
  console.log(`   Hamming distance: ${cmp.hammingDistance}/64`);
  console.log(`   Similarity:       ${(cmp.similarity * 100).toFixed(1)}%`);
  console.log(`   Duplicate?        ${cmp.isDuplicate ? 'YES' : 'NO'}`);
  console.log('   (Same image with tiny watermark changes = still a duplicate)');
}

const imagePath = process.argv[2];
if (!imagePath) {
  console.log('Usage: SHIELD_SECRET=my-secret node examples/usage.js path/to/image.bmp');
  console.log('');
  console.log('For JPEG/PNG, convert first:');
  console.log('  convert photo.jpg photo.bmp');
  console.log('  SHIELD_SECRET=my-secret node examples/usage.js photo.bmp');
} else {
  run(imagePath).catch(err => console.error('Error:', err.message));
}
