import { randomBytes, scryptSync } from 'node:crypto';
import { ROLES } from '../shared/roles.ts';
import type { Role } from '../shared/types.ts';

const SCRYPT_HASH = /^scrypt:[a-f0-9]{32}:[a-f0-9]{128}$/;
const ROLE_SET = new Set<string>(ROLES);

export interface SqlAccountBackfillRecord {
  id: string;
  emailNormalized: string;
  passwordHash: string;
  fullName: string;
  phone: string;
  isActive: boolean;
  roles: Role[];
  studentId: string | null;
  studentPinHash: string | null;
  createdAt: Date;
}

export interface SqlAccountBackfillResult {
  sourceTotal: number;
  preparedAccounts: SqlAccountBackfillRecord[];
  rehashedLegacyPasswords: number;
  issues: {
    invalidEntries: number;
    invalidIds: number;
    duplicateIds: number;
    invalidEmails: number;
    duplicateEmails: number;
    missingPasswords: number;
    invalidPasswordHashes: number;
    legacyPasswords: number;
    invalidStudentPinHashes: number;
    invalidRoleSets: number;
    invalidAccountFields: number;
  };
  safeToApply: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hashLegacyPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64).toString('hex');
  return 'scrypt:' + salt + ':' + derived;
}

/**
 * Prepare a privacy-minimal SQL account backfill plan from a copied JSON
 * snapshot. No database writes occur here. Legacy plaintext passwords are
 * re-hashed only when the caller explicitly enables that option.
 */
export function prepareSqlAccountBackfill(
  input: readonly unknown[],
  options: { rehashLegacyPasswords: boolean }
): SqlAccountBackfillResult {
  const issues = {
    invalidEntries: 0,
    invalidIds: 0,
    duplicateIds: 0,
    invalidEmails: 0,
    duplicateEmails: 0,
    missingPasswords: 0,
    invalidPasswordHashes: 0,
    legacyPasswords: 0,
    invalidStudentPinHashes: 0,
    invalidRoleSets: 0,
    invalidAccountFields: 0,
  };

  const idCounts = new Map<string, number>();
  const emailCounts = new Map<string, number>();
  for (const raw of input) {
    if (!isRecord(raw)) continue;
    if (typeof raw.id === 'string' && raw.id.trim() === raw.id && raw.id.trim() && raw.id.length <= 256) {
      idCounts.set(raw.id, (idCounts.get(raw.id) ?? 0) + 1);
    }
    if (typeof raw.email === 'string' && raw.email.trim() && raw.email.length <= 320) {
      const email = raw.email.trim().toLowerCase();
      emailCounts.set(email, (emailCounts.get(email) ?? 0) + 1);
    }
  }

  const preparedAccounts: SqlAccountBackfillRecord[] = [];
  let rehashedLegacyPasswords = 0;

  for (const raw of input) {
    if (!isRecord(raw)) {
      issues.invalidEntries++;
      continue;
    }

    const id = raw.id;
    if (typeof id !== 'string' || !id.trim() || id.trim() !== id || id.length > 256) {
      issues.invalidIds++;
    } else if ((idCounts.get(id) ?? 0) > 1) {
      issues.duplicateIds++;
    }

    let emailNormalized: string | null = null;
    if (typeof raw.email !== 'string' || !raw.email.trim() || raw.email.length > 320) {
      issues.invalidEmails++;
    } else {
      emailNormalized = raw.email.trim().toLowerCase();
      if ((emailCounts.get(emailNormalized) ?? 0) > 1) issues.duplicateEmails++;
    }

    let passwordHash: string | null = null;
    if (typeof raw.password !== 'string' || !raw.password) {
      issues.missingPasswords++;
    } else if (SCRYPT_HASH.test(raw.password)) {
      passwordHash = raw.password;
    } else if (raw.password.startsWith('scrypt:')) {
      issues.invalidPasswordHashes++;
    } else {
      issues.legacyPasswords++;
      if (options.rehashLegacyPasswords) {
        passwordHash = hashLegacyPassword(raw.password);
        rehashedLegacyPasswords++;
      }
    }

    let studentPinHash: string | null = null;
    if (raw.student_pin_hash != null) {
      if (typeof raw.student_pin_hash !== 'string' || !SCRYPT_HASH.test(raw.student_pin_hash)) {
        issues.invalidStudentPinHashes++;
      } else {
        studentPinHash = raw.student_pin_hash;
      }
    }

    const rawRoles = raw.roles;
    let roles: Role[] = [];
    if (
      !Array.isArray(rawRoles) ||
      rawRoles.length === 0 ||
      !rawRoles.every((role) => typeof role === 'string' && ROLE_SET.has(role)) ||
      new Set(rawRoles).size !== rawRoles.length
    ) {
      issues.invalidRoleSets++;
    } else {
      roles = [...rawRoles] as Role[];
    }

    if (typeof raw.is_active !== 'boolean') issues.invalidAccountFields++;
    if (typeof raw.full_name !== 'string' || !raw.full_name.trim() || raw.full_name.length > 256) {
      issues.invalidAccountFields++;
    }
    if (raw.phone != null && (typeof raw.phone !== 'string' || raw.phone.length > 128)) {
      issues.invalidAccountFields++;
    }

    let studentId: string | null = null;
    if (raw.student_id != null) {
      if (typeof raw.student_id !== 'string' || !raw.student_id.trim() ||
          raw.student_id.trim() !== raw.student_id || raw.student_id.length > 256) {
        issues.invalidAccountFields++;
      } else {
        studentId = raw.student_id;
      }
    }

    const createdAt = typeof raw.created_at === 'string' ? new Date(raw.created_at) : new Date(Number.NaN);
    if (!Number.isFinite(createdAt.getTime())) issues.invalidAccountFields++;

    const validId = typeof id === 'string' && id.trim() === id && Boolean(id.trim()) && id.length <= 256 &&
      (idCounts.get(id) ?? 0) === 1;
    const validEmail = emailNormalized !== null && (emailCounts.get(emailNormalized) ?? 0) === 1;
    const validPassword = passwordHash !== null;
    const validPin = raw.student_pin_hash == null || studentPinHash !== null;
    const validRoles = roles.length > 0 && roles.length === (Array.isArray(rawRoles) ? rawRoles.length : 0);
    const validFields =
      typeof raw.is_active === 'boolean' &&
      typeof raw.full_name === 'string' && Boolean(raw.full_name.trim()) && raw.full_name.length <= 256 &&
      (raw.phone == null || (typeof raw.phone === 'string' && raw.phone.length <= 128)) &&
      (raw.student_id == null || studentId !== null) &&
      Number.isFinite(createdAt.getTime());

    if (
      validId && validEmail && validPassword && validPin && validRoles && validFields &&
      typeof id === 'string' && emailNormalized !== null && passwordHash !== null
    ) {
      preparedAccounts.push({
        id,
        emailNormalized,
        passwordHash,
        fullName: (raw.full_name as string).trim(),
        phone: typeof raw.phone === 'string' ? raw.phone : '',
        isActive: raw.is_active as boolean,
        roles,
        studentId,
        studentPinHash,
        createdAt,
      });
    }
  }

  const blockingIssues =
    issues.invalidEntries + issues.invalidIds + issues.duplicateIds +
    issues.invalidEmails + issues.duplicateEmails + issues.missingPasswords + issues.invalidPasswordHashes +
    issues.invalidStudentPinHashes + issues.invalidRoleSets + issues.invalidAccountFields;
  const legacyBlocked = issues.legacyPasswords > 0 && !options.rehashLegacyPasswords;

  return {
    sourceTotal: input.length,
    preparedAccounts,
    rehashedLegacyPasswords,
    issues,
    safeToApply: blockingIssues === 0 && !legacyBlocked && preparedAccounts.length === input.length,
  };
}
