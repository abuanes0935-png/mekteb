import type { AccountRecord } from './types.ts';
import { canUseStaffAttendanceQr } from './staffAttendanceQrAccess.ts';

export type StaffAttendanceQrAccountIdentity = Pick<AccountRecord, 'id' | 'roles'>;

/**
 * Resolve the JSON-backed account identity for a QR credential operation.
 * IDs are the stable bridge key; email and display name are deliberately not
 * used. Ambiguous duplicate IDs fail closed. This is a read-only lookup, not
 * an atomic account/credential transaction.
 */
export function resolveStaffAttendanceQrAccount(
  accounts: readonly AccountRecord[],
  staffUserId: unknown
): StaffAttendanceQrAccountIdentity | null {
  if (typeof staffUserId !== 'string' || !staffUserId.trim() || staffUserId.trim() !== staffUserId || staffUserId.length > 256) {
    return null;
  }

  let match: AccountRecord | undefined;
  for (const account of accounts) {
    if (account.id !== staffUserId) continue;
    if (match) return null;
    match = account;
  }

  if (!match || !canUseStaffAttendanceQr(match)) return null;
  return { id: match.id, roles: [...match.roles] };
}
