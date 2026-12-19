import assert from 'node:assert/strict';
import test from 'node:test';
import { canUseStaffAttendanceQr } from './staffAttendanceQrAccess.ts';

test('allows active staff accounts with a non-student role', () => {
  assert.equal(canUseStaffAttendanceQr({ is_active: true, roles: ['ustaz'] }), true);
  assert.equal(canUseStaffAttendanceQr({ is_active: true, roles: ['operator', 'student'] }), true);
  assert.equal(canUseStaffAttendanceQr({ is_active: true, roles: ['owner'] }), true);
});

test('rejects inactive, student-only, and missing accounts', () => {
  assert.equal(canUseStaffAttendanceQr({ is_active: false, roles: ['ustaz'] }), false);
  assert.equal(canUseStaffAttendanceQr({ is_active: true, roles: ['student'] }), false);
  assert.equal(canUseStaffAttendanceQr(null), false);
  assert.equal(canUseStaffAttendanceQr(undefined), false);
});
