import assert from 'node:assert/strict';
import test from 'node:test';
import { isEnrollmentType } from './enrollmentType.ts';

test('accepts the supported enrollment types', () => {
  assert.equal(isEnrollmentType('trial'), true);
  assert.equal(isEnrollmentType('regular'), true);
});

test('rejects unsupported and malformed enrollment types', () => {
  for (const value of ['free', 'paid', '', 'TRIAL', ' regular ', null, undefined, 1, {}, []]) {
    assert.equal(isEnrollmentType(value), false);
  }
});
