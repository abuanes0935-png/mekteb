import assert from 'node:assert/strict';
import test from 'node:test';
import type { PoolClient } from 'pg';
import {
  recordStaffAttendanceQrCheckIn,
  recordStaffAttendanceQrCheckOut,
} from './staffAttendanceQrFlow.ts';

function fakeClient(handler: (sql: string, values?: unknown[]) => { rows?: unknown[]; rowCount?: number }) {
  const calls: Array<{ sql: string; values?: unknown[] }> = [];
  const client = {
    query: async (sql: string, values?: unknown[]) => {
      calls.push({ sql, values });
      return handler(sql, values);
    },
  } as unknown as PoolClient;
  return { client, calls };
}

const checkInAt = new Date('2026-12-18T08:00:00.000Z');
const checkOutAt = new Date('2026-12-18T16:00:00.000Z');

test('check-in locks and rechecks staff eligibility before inserting once per local date', async () => {
  const { client, calls } = fakeClient((sql) => {
    if (sql.includes('FROM staff_attendance_qr_credentials')) return { rows: [{ staff_user_id: 'staff-1', issued_by: 'admin-1' }] };
    if (sql.includes('SELECT a.id')) return { rows: [{ id: 'staff-1', is_active: true, role: 'ustaz' }] };
    return { rows: [{
      id: 'record-1',
      staff_user_id: 'staff-1',
      attendance_date: '2026-12-18',
      status: 'present',
      check_in_at: checkInAt,
      check_out_at: null,
    }] };
  });
  const result = await recordStaffAttendanceQrCheckIn(client, {
    tokenHash: 'a'.repeat(64), attendanceDate: '2026-12-18', checkedAt: checkInAt,
  });
  assert.equal(result.status, 'recorded');
  assert.equal(calls.length, 4);
  assert.doesNotMatch(calls[0].sql, /FOR SHARE/);
  assert.match(calls[1].sql, /FOR UPDATE OF a/);
  assert.match(calls[2].sql, /FOR SHARE/);
  assert.match(calls[3].sql, /ON CONFLICT \(staff_user_id, attendance_date\) DO NOTHING/);
  assert.deepEqual(calls[3].values?.slice(1), ['staff-1', '2026-12-18', checkInAt]);
});

test('check-in does not write for inactive or student-only accounts', async () => {
  const { client, calls } = fakeClient((sql) => sql.includes('FROM staff_attendance_qr_credentials')
    ? { rows: [{ staff_user_id: 'student-1', issued_by: 'admin-1' }] }
    : { rows: [{ id: 'student-1', is_active: true, role: 'student' }] });
  const result = await recordStaffAttendanceQrCheckIn(client, {
    tokenHash: 'a'.repeat(64), attendanceDate: '2026-12-18', checkedAt: checkInAt,
  });
  assert.deepEqual(result, { status: 'invalid' });
  assert.equal(calls.length, 2);
});

test('duplicate check-in is rejected without overwriting the existing record', async () => {
  const { client } = fakeClient((sql) => sql.includes('FROM staff_attendance_qr_credentials')
    ? { rows: [{ staff_user_id: 'staff-1', issued_by: 'admin-1' }] }
    : sql.includes('SELECT a.id')
      ? { rows: [{ id: 'staff-1', is_active: true, role: 'finance' }] }
      : { rows: [] });
  const result = await recordStaffAttendanceQrCheckIn(client, {
    tokenHash: 'a'.repeat(64), attendanceDate: '2026-12-18', checkedAt: checkInAt,
  });
  assert.deepEqual(result, { status: 'already_recorded' });
});

test('check-out requires an open check-in and updates it only once', async () => {
  const { client, calls } = fakeClient((sql) => sql.includes('FROM staff_attendance_qr_credentials')
    ? { rows: [{ staff_user_id: 'staff-1', issued_by: 'admin-1' }] }
    : sql.includes('SELECT a.id')
      ? { rows: [{ id: 'staff-1', is_active: true, role: 'operator' }] }
      : { rows: [{
        id: 'record-1',
        staff_user_id: 'staff-1',
        attendance_date: '2026-12-18',
        status: 'present',
        check_in_at: checkInAt,
        check_out_at: checkOutAt,
      }] });
  const result = await recordStaffAttendanceQrCheckOut(client, {
    tokenHash: 'a'.repeat(64), attendanceDate: '2026-12-18', checkedOutAt: checkOutAt,
  });
  assert.equal(result.status, 'recorded');
  assert.match(calls[3].sql, /check_out_at IS NULL/);
  assert.match(calls[3].sql, /check_in_at <= \$3/);
  assert.deepEqual(calls[3].values, ['staff-1', '2026-12-18', checkOutAt]);
});

test('check-out without check-in or after a previous check-out is rejected', async () => {
  const { client } = fakeClient((sql) => sql.includes('FROM staff_attendance_qr_credentials')
    ? { rows: [{ staff_user_id: 'staff-1', issued_by: 'admin-1' }] }
    : sql.includes('SELECT a.id')
      ? { rows: [{ id: 'staff-1', is_active: true, role: 'ustaz' }] }
      : { rows: [] });
  const result = await recordStaffAttendanceQrCheckOut(client, {
    tokenHash: 'a'.repeat(64), attendanceDate: '2026-12-18', checkedOutAt: checkOutAt,
  });
  assert.deepEqual(result, { status: 'not_checked_in' });
});

test('validates IDs, local date format, and timestamps before SQL', async () => {
  const { client, calls } = fakeClient(() => ({ rows: [] }));
  await assert.rejects(() => recordStaffAttendanceQrCheckIn(client, {
    tokenHash: 'bad', attendanceDate: '2026-12-18', checkedAt: checkInAt,
  }), /SHA-256/);
  await assert.rejects(() => recordStaffAttendanceQrCheckIn(client, {
    tokenHash: 'a'.repeat(64), attendanceDate: '2026-02-30', checkedAt: checkInAt,
  }), /valid calendar date/);
  await assert.rejects(() => recordStaffAttendanceQrCheckOut(client, {
    tokenHash: 'a'.repeat(64), attendanceDate: '18-12-2026', checkedOutAt: checkOutAt,
  }), /YYYY-MM-DD/);
  await assert.rejects(() => recordStaffAttendanceQrCheckOut(client, {
    tokenHash: 'a'.repeat(64), attendanceDate: '2026-12-18', checkedOutAt: new Date('invalid'),
  }), /valid Date/);
  assert.equal(calls.length, 0);
});

test('rejects a whitespace-padded staff account ID from a stored QR credential', async () => {
  const { client, calls } = fakeClient((sql) => sql.includes('FROM staff_attendance_qr_credentials')
    ? { rows: [{ staff_user_id: ' staff-1 ', issued_by: 'admin-1' }] }
    : { rows: [] });
  await assert.rejects(() => recordStaffAttendanceQrCheckIn(client, {
    tokenHash: 'a'.repeat(64), attendanceDate: '2026-12-18', checkedAt: checkInAt,
  }), /Staff user ID/);
  assert.equal(calls.length, 1);
});

test('rejects an unknown or revoked QR credential before account lookup', async () => {
  const { client, calls } = fakeClient(() => ({ rows: [] }));
  const result = await recordStaffAttendanceQrCheckIn(client, {
    tokenHash: 'b'.repeat(64), attendanceDate: '2026-12-18', checkedAt: checkInAt,
  });
  assert.deepEqual(result, { status: 'invalid' });
  assert.equal(calls.length, 1);
});
