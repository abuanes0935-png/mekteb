import { ROLES } from './roles.ts';
import type { Role } from './types.ts';

export interface StaffAttendanceAccountPreflight {
  totalAccounts: number;
  eligibleStaff: Array<{ staffUserId: string; roles: Role[] }>;
  issues: {
    invalidIds: number;
    duplicateIds: number;
    invalidEmails: number;
    duplicateEmails: number;
    missingPasswordHashes: number;
    invalidPasswordHashes: number;
    legacyPasswordValues: number;
    invalidStudentPinHashes: number;
    invalidRoleSets: number;
    inactiveAccounts: number;
    studentOnlyAccounts: number;
    invalidAccountFields: number;
  };
  safeToIssueQr: boolean;
  safeToMigrateAccounts: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Read-only, privacy-minimal preflight for a copied account snapshot.
 * Never returns email, name, password, PIN, or session values.
 */
export function inspectStaffAttendanceAccountSnapshot(
  input: readonly unknown[]
): StaffAttendanceAccountPreflight {
  const issues = {
    invalidIds: 0,
    duplicateIds: 0,
    invalidEmails: 0,
    duplicateEmails: 0,
    missingPasswordHashes: 0,
    invalidPasswordHashes: 0,
    legacyPasswordValues: 0,
    invalidStudentPinHashes: 0,
    invalidRoleSets: 0,
    inactiveAccounts: 0,
    studentOnlyAccounts: 0,
    invalidAccountFields: 0,
  };

  const validIdCounts = new Map<string, number>();
  const validEmailCounts = new Map<string, number>();
  for (const raw of input) {
    if (!isRecord(raw)) continue;
    const id = raw.id;
    if (typeof id === 'string' && id.trim().length > 0 && id === id.trim() && id.length <= 256) {
      validIdCounts.set(id, (validIdCounts.get(id) ?? 0) + 1);
    }
    const email = raw.email;
    if (typeof email === 'string' && email.trim().length > 0 && email.length <= 320) {
      const normalized = email.trim().toLowerCase();
      validEmailCounts.set(normalized, (validEmailCounts.get(normalized) ?? 0) + 1);
    }
  }

  const eligibleStaff: Array<{ staffUserId: string; roles: Role[] }> = [];
  for (const raw of input) {
    if (!isRecord(raw)) {
      issues.invalidIds++;
      issues.invalidRoleSets++;
      issues.invalidEmails++;
      issues.missingPasswordHashes++;
      issues.invalidAccountFields++;
      continue;
    }

    const id = raw.id;
    const validId = typeof id === 'string' && id.trim().length > 0 && id === id.trim() && id.length <= 256;
    if (!validId) issues.invalidIds++;
    else if ((validIdCounts.get(id) ?? 0) > 1) issues.duplicateIds++;

    const email = raw.email;
    if (typeof email !== 'string' || !email.trim() || email.length > 320) {
      issues.invalidEmails++;
    } else if ((validEmailCounts.get(email.trim().toLowerCase()) ?? 0) > 1) {
      issues.duplicateEmails++;
    }

    if (typeof raw.password !== 'string' || !raw.password.trim()) {
      issues.missingPasswordHashes++;
    } else if (!/^scrypt:[a-f0-9]{32}:[a-f0-9]{128}$/.test(raw.password)) {
      if (raw.password.startsWith('scrypt:')) issues.invalidPasswordHashes++;
      else issues.legacyPasswordValues++;
    }
    if (raw.student_pin_hash != null &&
        (typeof raw.student_pin_hash !== 'string' ||
         !/^scrypt:[a-f0-9]{32}:[a-f0-9]{128}$/.test(raw.student_pin_hash))) {
      issues.invalidStudentPinHashes++;
    }

    const createdAt = typeof raw.created_at === 'string' ? new Date(raw.created_at) : new Date(Number.NaN);
    if (
      typeof raw.is_active !== 'boolean' ||
      typeof raw.full_name !== 'string' || !raw.full_name.trim() || raw.full_name.length > 256 ||
      (raw.phone != null && (typeof raw.phone !== 'string' || raw.phone.length > 128)) ||
      (raw.student_id != null && (
        typeof raw.student_id !== 'string' || !raw.student_id.trim() ||
        raw.student_id.trim() !== raw.student_id || raw.student_id.length > 256
      )) ||
      !Number.isFinite(createdAt.getTime())
    ) {
      issues.invalidAccountFields++;
    }

    const rawRoles = raw.roles;
    const rolesAreValid =
      Array.isArray(rawRoles) &&
      rawRoles.length > 0 &&
      rawRoles.every((role): role is Role => typeof role === 'string' && (ROLES as string[]).includes(role)) &&
      new Set(rawRoles).size === rawRoles.length;
    if (!rolesAreValid) {
      issues.invalidRoleSets++;
      continue;
    }

    if (raw.is_active !== true) {
      issues.inactiveAccounts++;
      continue;
    }

    const roles = rawRoles as Role[];
    const staffRoles = roles.filter((role) => role !== 'student');
    if (staffRoles.length === 0) {
      issues.studentOnlyAccounts++;
      continue;
    }

    if (validId && (validIdCounts.get(id) ?? 0) === 1) {
      eligibleStaff.push({ staffUserId: id, roles: [...staffRoles] });
    }
  }

  return {
    totalAccounts: input.length,
    eligibleStaff,
    issues,
    safeToIssueQr: (
      issues.invalidIds === 0 &&
      issues.duplicateIds === 0 &&
      issues.invalidEmails === 0 &&
      issues.duplicateEmails === 0 &&
      issues.missingPasswordHashes === 0 &&
      issues.legacyPasswordValues === 0 &&
      issues.invalidPasswordHashes === 0 &&
      issues.invalidStudentPinHashes === 0 &&
      issues.invalidRoleSets === 0 &&
      issues.invalidAccountFields === 0
    ),
    safeToMigrateAccounts:
      issues.invalidIds === 0 &&
      issues.duplicateIds === 0 &&
      issues.invalidEmails === 0 &&
      issues.duplicateEmails === 0 &&
      issues.missingPasswordHashes === 0 &&
      issues.legacyPasswordValues === 0 &&
      issues.invalidPasswordHashes === 0 &&
      issues.invalidStudentPinHashes === 0 &&
      issues.invalidRoleSets === 0 &&
      issues.invalidAccountFields === 0,
  };
}
