import type { AccountRecord, Role } from './types.ts';
import { canUseStaffAttendanceQr } from './staffAttendanceQrAccess.ts';

export interface StaffAttendanceQrRosterEntry {
  staffUserId: string;
  roles: Role[];
}

export interface StaffAttendanceQrRoster {
  eligible: StaffAttendanceQrRosterEntry[];
  excluded: {
    inactive: number;
    studentOnly: number;
    duplicateIds: number;
    invalidIds: number;
  };
  safeToIssue: boolean;
}

/**
 * Build a privacy-minimal, read-only staff roster for pre-migration
 * reconciliation. Duplicate IDs are excluded completely and make the roster
 * unsafe for credential issuance until corrected in the authoritative store.
 */
export function buildStaffAttendanceQrRoster(
  accounts: readonly AccountRecord[]
): StaffAttendanceQrRoster {
  const idCounts = new Map<string, number>();
  for (const account of accounts) {
    if (typeof account.id === 'string' && account.id.trim() && account.id.trim() === account.id && account.id.length <= 256) {
      idCounts.set(account.id, (idCounts.get(account.id) ?? 0) + 1);
    }
  }

  const eligible: StaffAttendanceQrRosterEntry[] = [];
  const excluded = { inactive: 0, studentOnly: 0, duplicateIds: 0, invalidIds: 0 };

  for (const account of accounts) {
    if (typeof account.id !== 'string' || !account.id.trim() || account.id.trim() !== account.id || account.id.length > 256) {
      excluded.invalidIds++;
      continue;
    }
    if ((idCounts.get(account.id) ?? 0) > 1) {
      excluded.duplicateIds++;
      continue;
    }
    if (!account.is_active) {
      excluded.inactive++;
      continue;
    }
    if (!canUseStaffAttendanceQr(account)) {
      excluded.studentOnly++;
      continue;
    }
    eligible.push({ staffUserId: account.id, roles: [...account.roles] });
  }

  return {
    eligible,
    excluded,
    safeToIssue: excluded.duplicateIds === 0 && excluded.invalidIds === 0,
  };
}
