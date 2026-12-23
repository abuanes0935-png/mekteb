import assert from 'node:assert/strict';
import test from 'node:test';
import {
  passwordVersionTag,
  signSignedSessionToken,
  verifySignedSessionToken,
  type SignedSessionPayload,
} from './signedSessionToken.ts';

const secret = 'integration-secret-value-with-at-least-32-bytes';
const payload: SignedSessionPayload = {
  uid: 'staff-1',
  role: 'finance',
  pv: passwordVersionTag('scrypt:example-hash'),
  iat: 1_800_000_000_000,
  exp: 1_800_002_592_000,
  jti: '0123456789abcdef',
};

test('signs and verifies a v2 session token with the expected payload', () => {
  const token = signSignedSessionToken(payload, secret);
  assert.match(token, /^v2\./);
  assert.deepEqual(verifySignedSessionToken(token, secret, payload.iat + 1), payload);
});

test('rejects expired tokens, wrong secrets and modified signatures', () => {
  const token = signSignedSessionToken(payload, secret);
  assert.equal(verifySignedSessionToken(token, secret, payload.exp), null);
  assert.equal(verifySignedSessionToken(token, secret, payload.exp + 1), null);
  assert.equal(verifySignedSessionToken(token, 'different-secret', payload.iat + 1), null);
  const tampered = token.slice(0, -1) + (token.endsWith('a') ? 'b' : 'a');
  assert.equal(verifySignedSessionToken(tampered, secret, payload.iat + 1), null);
});

test('rejects tokens whose issue time is in the future', () => {
  const futureToken = signSignedSessionToken({ ...payload, iat: payload.iat + 10_000, exp: payload.exp + 10_000 }, secret);
  assert.equal(verifySignedSessionToken(futureToken, secret, payload.iat + 9_999), null);
});

test('rejects malformed identity, role, password version, timestamps and token IDs', () => {
  const invalidPayloads: Array<Record<string, unknown>> = [
    { ...payload, uid: ' staff-1 ' },
    { ...payload, role: 'superuser' },
    { ...payload, pv: 'not-a-hash' },
    { ...payload, iat: -1 },
    { ...payload, exp: payload.iat },
    { ...payload, jti: 'short' },
  ];
  for (const invalid of invalidPayloads) {
    const token = signSignedSessionToken(invalid as unknown as SignedSessionPayload, secret);
    assert.equal(verifySignedSessionToken(token, secret, payload.iat + 1), null);
  }
});

test('password version tags are stable and change when the stored password hash changes', () => {
  assert.equal(passwordVersionTag('same-hash'), passwordVersionTag('same-hash'));
  assert.notEqual(passwordVersionTag('same-hash'), passwordVersionTag('new-hash'));
});
