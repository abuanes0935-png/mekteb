import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomBytes } from 'node:crypto';
import { decryptBackup, encryptBackup } from './firestore-backup-format.ts';

test('encrypted backup round-trips its payload', () => {
  const key = randomBytes(32);
  const payload = Buffer.from(JSON.stringify({ projectId: 'test-project', documents: [1, 2, 3] }));
  const encrypted = encryptBackup(payload, key);
  assert.notDeepEqual(encrypted, payload);
  assert.deepEqual(decryptBackup(encrypted, key), payload);
});

test('encrypted backup rejects a modified ciphertext', () => {
  const key = randomBytes(32);
  const encrypted = encryptBackup(Buffer.from('private data'), key);
  encrypted[encrypted.length - 1] ^= 1;
  assert.throws(() => decryptBackup(encrypted, key));
});

test('encrypted backup rejects an incorrect key', () => {
  const encrypted = encryptBackup(Buffer.from('private data'), randomBytes(32));
  assert.throws(() => decryptBackup(encrypted, randomBytes(32)));
});

test('encrypted backup rejects invalid or truncated headers', () => {
  const key = randomBytes(32);
  assert.throws(() => decryptBackup(Buffer.from('not a backup'), key), /header/i);
  assert.throws(() => decryptBackup(encryptBackup(Buffer.from('x'), key).subarray(0, 20), key), /header/i);
});
