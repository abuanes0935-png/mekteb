import assert from 'node:assert/strict';
import test from 'node:test';
import { getStaffAttendanceDate } from './staffAttendanceDate.ts';

test('uses the Africa/Addis_Ababa calendar date rather than UTC date', () => {
  assert.equal(getStaffAttendanceDate('2026-12-18T20:59:59.000Z'), '2026-12-18');
  assert.equal(getStaffAttendanceDate('2026-12-18T21:00:00.000Z'), '2026-12-19');
});

test('accepts Date and epoch inputs', () => {
  assert.equal(getStaffAttendanceDate(new Date('2026-01-01T00:00:00.000Z')), '2026-01-01');
  assert.equal(getStaffAttendanceDate(1767225600000), '2026-01-01');
});

test('rejects invalid instants', () => {
  assert.equal(getStaffAttendanceDate('not-a-date'), null);
  assert.equal(getStaffAttendanceDate(Number.NaN), null);
});

test('handles Addis Ababa month and year boundaries', () => {
  assert.equal(getStaffAttendanceDate('2026-12-31T20:59:59.000Z'), '2026-12-31');
  assert.equal(getStaffAttendanceDate('2026-12-31T21:00:00.000Z'), '2027-01-01');
  assert.equal(getStaffAttendanceDate('2027-01-31T20:59:59.000Z'), '2027-01-31');
  assert.equal(getStaffAttendanceDate('2027-01-31T21:00:00.000Z'), '2027-02-01');
});
