import assert from 'node:assert/strict';
import test from 'node:test';
import { canCheckOutStaffAttendance } from './staffAttendanceRules.ts';

test('checkout is rejected when no attendance record exists', () => {
  assert.equal(canCheckOutStaffAttendance(null), false);
  assert.equal(canCheckOutStaffAttendance(undefined), false);
});

test('checkout is rejected when check-in time is missing', () => {
  assert.equal(canCheckOutStaffAttendance({ check_in_time: null, check_out_time: null }), false);
  assert.equal(canCheckOutStaffAttendance({ check_in_time: '', check_out_time: null }), false);
});

test('checkout is allowed only after check-in and before an earlier checkout', () => {
  assert.equal(canCheckOutStaffAttendance({ check_in_time: '08:30', check_out_time: null }), true);
  assert.equal(canCheckOutStaffAttendance({ check_in_time: '08:30', check_out_time: '' }), true);
  assert.equal(canCheckOutStaffAttendance({ check_in_time: '08:30', check_out_time: '17:00' }), false);
});
