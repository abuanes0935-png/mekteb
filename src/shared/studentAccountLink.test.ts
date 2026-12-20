import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveStudentAccountLink } from './studentAccountLink.ts';

const accounts = [
  { id: 'account-1', student_id: 'student-1' },
  { id: 'account-2', student_id: null },
];

test('accepts matching bidirectional ownership', () => {
  assert.deepEqual(resolveStudentAccountLink('student-1', 'account-1', accounts), {
    ok: true, accountId: 'account-1',
  });
});

test('accepts a single student-side link when the account mirror is empty', () => {
  assert.deepEqual(resolveStudentAccountLink('student-2', 'account-2', accounts), {
    ok: true, accountId: 'account-2',
  });
});

test('accepts a single account-side link when student user_id is empty', () => {
  assert.deepEqual(resolveStudentAccountLink('student-1', null, accounts), {
    ok: true, accountId: 'account-1',
  });
});

test('rejects when the two directions point to different accounts', () => {
  assert.deepEqual(resolveStudentAccountLink('student-1', 'account-2', accounts), {
    ok: false, reason: 'conflicting_student_account_links',
  });
});

test('rejects duplicate reverse links and dangling student-side links', () => {
  assert.deepEqual(resolveStudentAccountLink('student-1', null, [
    ...accounts, { id: 'account-3', student_id: 'student-1' },
  ]), { ok: false, reason: 'conflicting_student_account_links' });
  assert.deepEqual(resolveStudentAccountLink('student-1', 'missing-account', accounts), {
    ok: false, reason: 'missing_student_account',
  });
});
