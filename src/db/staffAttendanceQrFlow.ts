import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { lockEligibleSqlStaffAccount } from './appAccount.ts';
import { findStaffAttendanceQrCredential, lockStaffAttendanceQrCredential } from './staffAttendanceQrCredential.ts';

export interface StaffAttendanceQrRecord {
  id: string;
  staff_user_id: string;
  attendance_date: string;
  status: 'present' | 'late' | 'absent' | 'excused' | 'remote';
  check_in_at: Date | null;
  check_out_at: Date | null;
}

export type StaffAttendanceQrCheckInResult =
  | { status: 'recorded'; record: StaffAttendanceQrRecord }
  | { status: 'already_recorded' }
  | { status: 'invalid' };

export type StaffAttendanceQrCheckOutResult =
  | { status: 'recorded'; record: StaffAttendanceQrRecord }
  | { status: 'not_checked_in' }
  | { status: 'invalid' };

function requireId(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.trim() !== value || value.length > 256) {
    throw new Error('Staff user ID must be a non-empty string of at most 256 characters.');
  }
  return value;
}

function requireDate(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error('Attendance date must use YYYY-MM-DD format.');
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new Error('Attendance date is not a valid calendar date.');
  }
  return value;
}

function requireTimestamp(value: unknown, field: string): Date {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
    throw new Error(`${field} must be a valid Date.`);
  }
  return value;
}

/**
 * Record a staff QR check-in using the caller's transaction.
 * The account row is locked and eligibility is re-checked before the unique
 * staff/date insert. Duplicate scans never overwrite an existing record.
 */
export async function recordStaffAttendanceQrCheckIn(
  client: PoolClient,
  input: { tokenHash: string; attendanceDate: string; checkedAt: Date }
): Promise<StaffAttendanceQrCheckInResult> {
  const attendanceDate = requireDate(input?.attendanceDate);
  const checkedAt = requireTimestamp(input?.checkedAt, 'Check-in timestamp');
  const credential = await findStaffAttendanceQrCredential(client, input?.tokenHash);
  if (!credential) return { status: 'invalid' };
  const staffUserId = requireId(credential.staff_user_id);

  const account = await lockEligibleSqlStaffAccount(client, staffUserId);
  if (!account) return { status: 'invalid' };
  const lockedCredential = await lockStaffAttendanceQrCredential(client, input.tokenHash);
  if (!lockedCredential || lockedCredential.staff_user_id !== staffUserId) return { status: 'invalid' };

  const result = await client.query<StaffAttendanceQrRecord>(
    `INSERT INTO staff_attendance_records
       (id, staff_user_id, attendance_date, status, check_in_at, check_out_at,
        source, created_by, created_at, updated_at)
     VALUES ($1, $2, $3, 'present', $4, NULL, 'qr', $2, NOW(), NOW())
     ON CONFLICT (staff_user_id, attendance_date) DO NOTHING
     RETURNING id, staff_user_id, attendance_date, status, check_in_at, check_out_at`,
    [randomUUID(), staffUserId, attendanceDate, checkedAt]
  );
  const record = result.rows[0];
  return record ? { status: 'recorded', record } : { status: 'already_recorded' };
}

/**
 * Record a staff QR check-out only after a check-in on the same Addis Ababa
 * attendance date. Account eligibility and record update share one transaction.
 */
export async function recordStaffAttendanceQrCheckOut(
  client: PoolClient,
  input: { tokenHash: string; attendanceDate: string; checkedOutAt: Date }
): Promise<StaffAttendanceQrCheckOutResult> {
  const attendanceDate = requireDate(input?.attendanceDate);
  const checkedOutAt = requireTimestamp(input?.checkedOutAt, 'Check-out timestamp');
  const credential = await findStaffAttendanceQrCredential(client, input?.tokenHash);
  if (!credential) return { status: 'invalid' };
  const staffUserId = requireId(credential.staff_user_id);

  const account = await lockEligibleSqlStaffAccount(client, staffUserId);
  if (!account) return { status: 'invalid' };
  const lockedCredential = await lockStaffAttendanceQrCredential(client, input.tokenHash);
  if (!lockedCredential || lockedCredential.staff_user_id !== staffUserId) return { status: 'invalid' };

  const result = await client.query<StaffAttendanceQrRecord>(
    `UPDATE staff_attendance_records
        SET check_out_at = $3,
            updated_at = NOW()
      WHERE staff_user_id = $1
        AND attendance_date = $2
        AND check_in_at IS NOT NULL
        AND check_out_at IS NULL
        AND check_in_at <= $3
      RETURNING id, staff_user_id, attendance_date, status, check_in_at, check_out_at`,
    [staffUserId, attendanceDate, checkedOutAt]
  );
  const record = result.rows[0];
  return record ? { status: 'recorded', record } : { status: 'not_checked_in' };
}
