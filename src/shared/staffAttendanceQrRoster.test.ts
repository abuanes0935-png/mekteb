import assert from 'node:assert/strict';
import test from 'node:test';
import type { AccountRecord } from './types.ts';
import { buildStaffAttendanceQrRoster } from './staffAttendanceQrRoster.ts';

function account(id: string, roles: AccountRecord['roles'], active = true): AccountRecord {
  return {
    id,
    email: id + '@example.test',
    password: 'not-used',
    full_name: id,
    phone: '',
    is_active: active,
    roles,
    created_at: '2026-01-01T00:00:00.000Z',
  };
}

test('builds a privacy-minimal roster of active staff only', () => {
  const result = buildStaffAttendanceQrRoster([
    account('teacher-1', ['ustaz']),
    account('finance-1', ['finance']),
    account('student-1', ['student']),
    account('inactive-1', ['operator'], false),
  ]);
  assert.deepEqual(result.eligible, [
    { staffUserId: 'teacher-1', roles: ['ustaz'] },
    { staffUserId: 'finance-1', roles: ['finance'] },
  ]);
  assert.deepEqual(result.excluded, {
    inactive: 1,
    studentOnly: 1,
    duplicateIds: 0,
    invalidIds: 0,
  });
  assert.equal(result.safeToIssue, true);
  assert.equal(JSON.stringify(result).includes('password'), false);
  assert.equal(JSON.stringify(result).includes('email'), false);
});

test('excludes every occurrence of duplicate IDs and blocks issuance readiness', () => {
  const result = buildStaffAttendanceQrRoster([
    account('duplicate', ['ustaz']),
    account('duplicate', ['operator']),
    account('unique', ['supervisor']),
  ]);
  assert.deepEqual(result.eligible, [{ staffUserId: 'unique', roles: ['supervisor'] }]);
  assert.equal(result.excluded.duplicateIds, 2);
  assert.equal(result.safeToIssue, false);
});

test('rejects malformed IDs without exposing account data', () => {
  const result = buildStaffAttendanceQrRoster([
    account('', ['ustaz']),
    account('   ', ['operator']),
    account(' padded-id ', ['ustaz']),
    account('valid', ['admin']),
  ]);
  assert.deepEqual(result.eligible, [{ staffUserId: 'valid', roles: ['admin'] }]);
  assert.equal(result.excluded.invalidIds, 3);
  assert.equal(result.safeToIssue, false);
});
