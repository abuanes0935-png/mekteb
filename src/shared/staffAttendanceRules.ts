import type { StaffAttendanceRecord } from './types.ts';

/** A staff member may check out only after a check-in exists and before a checkout is recorded. */
export function canCheckOutStaffAttendance<
  T extends Pick<StaffAttendanceRecord, 'check_in_time' | 'check_out_time'>
>(record: T | null | undefined): record is T {
  return Boolean(record?.check_in_time && !record.check_out_time);
}
