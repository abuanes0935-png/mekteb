import type { StaffAttendanceRecord } from './types.ts';

/** A staff member may check out only after a check-in exists and before a checkout is recorded. */
export function canCheckOutStaffAttendance(
  record: Pick<StaffAttendanceRecord, 'check_in_time' | 'check_out_time'> | null | undefined
): boolean {
  return Boolean(record?.check_in_time && !record.check_out_time);
}
