export interface StudentIdentityPreflightSummary {
  studentTotal: number;
  accountTotal: number;
  issues: {
    invalidStudentEntries: number;
    invalidStudentIds: number;
    duplicateStudentIds: number;
    invalidStudentStatuses: number;
    invalidEnrollmentTypes: number;
    invalidStudentUserIds: number;
    duplicateStudentUserLinks: number;
    invalidAccountEntries: number;
    invalidAccountIds: number;
    duplicateAccountIds: number;
    invalidAccountStudentIds: number;
    duplicateAccountStudentLinks: number;
    studentLinksMissingAccount: number;
    studentLinksMismatchedAccount: number;
    accountLinksMissingStudent: number;
    accountLinksMismatchedStudent: number;
  };
  safeToApply: boolean;
}

type RecordValue = Record<string, unknown>;
const STUDENT_STATUSES = new Set(['pending', 'approved', 'left', 'cancelled']);
const ENROLLMENT_TYPES = new Set(['trial', 'regular']);

function isRecord(value: unknown): value is RecordValue {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function optionalId(value: unknown): string | null | undefined {
  if (value == null) return null;
  if (typeof value !== 'string' || !value.trim() || value.trim() !== value || value.length > 256) {
    return undefined;
  }
  return value;
}

/**
 * Read-only, privacy-minimal preflight for the two legacy student/account link
 * fields. It never guesses identity from names, phones, or other attributes.
 */
export function inspectStudentAccountIdentity(
  rawStudents: readonly unknown[],
  rawAccounts: readonly unknown[],
): StudentIdentityPreflightSummary {
  const issues: StudentIdentityPreflightSummary['issues'] = {
    invalidStudentEntries: 0,
    invalidStudentIds: 0,
    duplicateStudentIds: 0,
    invalidStudentStatuses: 0,
    invalidEnrollmentTypes: 0,
    invalidStudentUserIds: 0,
    duplicateStudentUserLinks: 0,
    invalidAccountEntries: 0,
    invalidAccountIds: 0,
    duplicateAccountIds: 0,
    invalidAccountStudentIds: 0,
    duplicateAccountStudentLinks: 0,
    studentLinksMissingAccount: 0,
    studentLinksMismatchedAccount: 0,
    accountLinksMissingStudent: 0,
    accountLinksMismatchedStudent: 0,
  };

  const students = new Map<string, RecordValue[]>();
  const accounts = new Map<string, RecordValue[]>();
  const studentUserLinks = new Map<string, number>();
  const accountStudentLinks = new Map<string, number>();

  for (const raw of rawStudents) {
    if (!isRecord(raw)) {
      issues.invalidStudentEntries++;
      continue;
    }
    const id = optionalId(raw.id);
    if (id === undefined || id === null) issues.invalidStudentIds++;
    else students.set(id, [...(students.get(id) ?? []), raw]);

    if (typeof raw.status !== 'string' || !STUDENT_STATUSES.has(raw.status)) {
      issues.invalidStudentStatuses++;
    }
    if (raw.enrollment_type != null &&
        (typeof raw.enrollment_type !== 'string' || !ENROLLMENT_TYPES.has(raw.enrollment_type))) {
      issues.invalidEnrollmentTypes++;
    }

    const userId = optionalId(raw.user_id);
    if (userId === undefined) issues.invalidStudentUserIds++;
    else if (userId !== null) studentUserLinks.set(userId, (studentUserLinks.get(userId) ?? 0) + 1);
  }

  for (const rows of students.values()) {
    if (rows.length > 1) issues.duplicateStudentIds += rows.length;
  }
  for (const count of studentUserLinks.values()) {
    if (count > 1) issues.duplicateStudentUserLinks += count - 1;
  }

  for (const raw of rawAccounts) {
    if (!isRecord(raw)) {
      issues.invalidAccountEntries++;
      continue;
    }
    const id = optionalId(raw.id);
    if (id === undefined || id === null) {
      issues.invalidAccountIds++;
    } else {
      accounts.set(id, [...(accounts.get(id) ?? []), raw]);
    }
    const studentId = optionalId(raw.student_id);
    if (studentId === undefined) issues.invalidAccountStudentIds++;
    else if (studentId !== null) accountStudentLinks.set(studentId, (accountStudentLinks.get(studentId) ?? 0) + 1);
  }

  for (const rows of accounts.values()) {
    if (rows.length > 1) issues.duplicateAccountIds += rows.length;
  }
  for (const count of accountStudentLinks.values()) {
    if (count > 1) issues.duplicateAccountStudentLinks += count - 1;
  }

  for (const [studentId, rows] of students) {
    if (rows.length !== 1) continue;
    const student = rows[0]!;
    const userId = optionalId(student.user_id);
    if (userId == null || userId === undefined) continue;
    const accountRows = accounts.get(userId) ?? [];
    if (accountRows.length !== 1) {
      issues.studentLinksMissingAccount++;
      continue;
    }
    if (optionalId(accountRows[0]!.student_id) !== studentId) {
      issues.studentLinksMismatchedAccount++;
    }
  }

  for (const [accountId, rows] of accounts) {
    if (rows.length !== 1) continue;
    const studentId = optionalId(rows[0]!.student_id);
    if (studentId == null || studentId === undefined) continue;
    const studentRows = students.get(studentId) ?? [];
    if (studentRows.length !== 1) {
      issues.accountLinksMissingStudent++;
      continue;
    }
    if (optionalId(studentRows[0]!.user_id) !== accountId) {
      issues.accountLinksMismatchedStudent++;
    }
  }

  const issueTotal = Object.values(issues).reduce((sum, count) => sum + count, 0);
  return {
    studentTotal: rawStudents.length,
    accountTotal: rawAccounts.length,
    issues,
    safeToApply: issueTotal === 0,
  };
}
