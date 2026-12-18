import assert from 'node:assert/strict';
import testCase from 'node:test';
import {
  canReadTuitionProofImage,
  decodeTuitionProofImageDataUrl,
} from './tuitionProofImage.ts';

function dataUrl(type: 'jpeg' | 'png' | 'webp', signature: number[]): string {
  const bytes = Buffer.alloc(128, 0);
  Buffer.from(signature).copy(bytes);
  if (type === 'webp') Buffer.from('WEBP').copy(bytes, 8);
  return `data:image/${type};base64,${bytes.toString('base64')}`;
}

testCase('allows image retrieval only for finance roles and pending proofs', () => {
  for (const role of ['finance', 'admin', 'owner']) {
    assert.equal(canReadTuitionProofImage(role, 'pending'), true);
  }
  for (const role of ['student', 'ustaz', 'supervisor', 'operator', 'qa', 'media_officer', null, undefined]) {
    assert.equal(canReadTuitionProofImage(role, 'pending'), false);
  }
  for (const status of ['approved', 'rejected', 'deleted', null, undefined]) {
    assert.equal(canReadTuitionProofImage('finance', status), false);
  }
});

testCase('decodes verified JPEG, PNG and WebP proof images', () => {
  for (const [type, signature, expected] of [
    ['jpeg', [0xff, 0xd8, 0xff], 'image/jpeg'],
    ['png', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'image/png'],
    ['webp', [0x52, 0x49, 0x46, 0x46], 'image/webp'],
  ] as const) {
    const decoded = decodeTuitionProofImageDataUrl(dataUrl(type, [...signature]));
    assert.equal(decoded?.contentType, expected);
    assert.equal(decoded?.bytes.length, 128);
  }
});

testCase('rejects malformed, mismatched, non-canonical and oversized data URLs', () => {
  assert.equal(decodeTuitionProofImageDataUrl(null), null);
  assert.equal(decodeTuitionProofImageDataUrl('data:image/svg+xml;base64,PHN2Zz4='), null);
  assert.equal(decodeTuitionProofImageDataUrl(dataUrl('png', [0, 1, 2, 3])), null);
  const short = Buffer.from([0xff, 0xd8, 0xff]).toString('base64');
  assert.equal(decodeTuitionProofImageDataUrl(`data:image/jpeg;base64,${short}`), null);
  const huge = Buffer.alloc(2 * 1024 * 1024 + 1, 1);
  Buffer.from([0xff, 0xd8, 0xff]).copy(huge);
  assert.equal(decodeTuitionProofImageDataUrl(`data:image/jpeg;base64,${huge.toString('base64')}`), null);
  assert.equal(decodeTuitionProofImageDataUrl('data:image/jpeg;base64,' + 'A'.repeat(8 * 1024 * 1024)), null);
});
