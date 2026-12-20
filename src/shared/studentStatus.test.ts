import assert from 'node:assert/strict';
import test from 'node:test';
import { isStudentStatus } from './studentStatus.ts';

test('accepts only supported student lifecycle statuses', () => {
  for (const status of ['pending', 'approved', 'left', 'cancelled']) {
    assert.equal(isStudentStatus(status), true);
  }
});

test('rejects unknown, malformed, and non-string student statuses', () => {
  for (const status of ['active', 'deleted', '', ' approved ', null, undefined, 1, {}, []]) {
    assert.equal(isStudentStatus(status), false);
  }
});
