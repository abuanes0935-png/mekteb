import assert from 'node:assert/strict';
import test from 'node:test';
import type { AccountRecord } from './types.ts';
import { resolveStaffAttendanceQrAccount } from './staffAttendanceQrIdentity.ts';

function account(overrides: Partial<AccountRecord> = {}): AccountRecord {
  return {
    id: 'staff-1',
    email: 'staff@example.test',
    password: 'not-used',
    full_name: 'Staff Member',
    phone: '',
    is_active: true,
    roles: ['ustaz'],
    created_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

test('resolves by stable account ID and returns only identity fields', () => {
  assert.deepEqual(
    resolveStaffAttendanceQrAccount([account()], 'staff-1'),
    { id: 'staff-1', roles: ['ustaz'] }
  );
});

test('does not use email or display name as identity fallbacks', () => {
  assert.equal(resolveStaffAttendanceQrAccount([account()], 'staff@example.test'), null);
  assert.equal(resolveStaffAttendanceQrAccount([account()], 'Staff Member'), null);
});

test('fails closed for duplicate IDs rather than choosing an arbitrary account', () => {
  assert.equal(
    resolveStaffAttendanceQrAccount([account(), account({ full_name: 'Different Person' })], 'staff-1'),
    null
  );
});

test('rejects inactive and student-only accounts', () => {
  assert.equal(
    resolveStaffAttendanceQrAccount([account({ is_active: false })], 'staff-1'),
    null
  );
  assert.equal(
    resolveStaffAttendanceQrAccount([account({ roles: ['student'] })], 'staff-1'),
    null
  );
});

test('rejects invalid or unknown IDs', () => {
  assert.equal(resolveStaffAttendanceQrAccount([account()], ''), null);
  assert.equal(resolveStaffAttendanceQrAccount([account()], ' staff-1 '), null);
  assert.equal(resolveStaffAttendanceQrAccount([account()], 'missing'), null);
  assert.equal(resolveStaffAttendanceQrAccount([account()], 123), null);
});
