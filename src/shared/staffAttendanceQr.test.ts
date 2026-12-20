import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createStaffAttendanceQrCredential,
  hashStaffAttendanceQrToken,
  matchesStaffAttendanceQrToken,
} from './staffAttendanceQr.ts';

test('creates a unique opaque 256-bit credential and a SHA-256 hash', () => {
  const first = createStaffAttendanceQrCredential();
  const second = createStaffAttendanceQrCredential();

  assert.match(first.token, /^alf-staff-v1\.[A-Za-z0-9_-]{43}$/);
  assert.match(first.token_hash, /^[a-f0-9]{64}$/);
  assert.notEqual(first.token, second.token);
  assert.notEqual(first.token_hash, second.token_hash);
  assert.equal(first.token_hash, hashStaffAttendanceQrToken(first.token));
});

test('matches only the original token and rejects malformed credentials', () => {
  const credential = createStaffAttendanceQrCredential();

  assert.equal(matchesStaffAttendanceQrToken(credential.token, credential.token_hash), true);
  assert.equal(matchesStaffAttendanceQrToken('alf-staff-v1.invalid', credential.token_hash), false);
  assert.equal(matchesStaffAttendanceQrToken(credential.token, 'not-a-hash'), false);
  assert.equal(matchesStaffAttendanceQrToken(null, credential.token_hash), false);
  assert.equal(matchesStaffAttendanceQrToken(credential.token, null), false);
  assert.equal(hashStaffAttendanceQrToken(''), null);
  assert.equal(hashStaffAttendanceQrToken(123), null);
});
