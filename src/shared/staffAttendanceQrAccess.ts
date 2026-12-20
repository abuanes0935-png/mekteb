import type { AccountRecord, Role } from './types.ts';

type StaffQrAccount = Pick<AccountRecord, 'is_active' | 'roles'> | null | undefined;

/** QR attendance is limited to active accounts with at least one non-student role. */
export function canUseStaffAttendanceQr(account: StaffQrAccount): boolean {
  return Boolean(
    account?.is_active &&
    Array.isArray(account.roles) &&
    account.roles.some((role: Role) => role !== 'student')
  );
}
