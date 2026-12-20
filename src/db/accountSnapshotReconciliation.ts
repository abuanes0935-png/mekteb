import { createHmac } from 'node:crypto';
import type { Role } from '../shared/types.ts';

export type SourceAccount = {
  id: string;
  email: string;
  is_active: boolean;
  roles: readonly Role[];
  student_id?: string | null;
};
export type SqlAccountReconciliationRow = {
  id: string;
  emailNormalized: string;
  isActive: boolean;
  roles: readonly string[];
  studentId: string | null;
  deletedAt: Date | string | null;
};

export interface AccountReconciliationMismatch {
  field: 'account' | 'email' | 'active' | 'roles' | 'student_link' | 'deleted_state';
  fingerprint: string;
}
export interface AccountReconciliationReport {
  sourceAccounts: number;
  sqlAccounts: number;
  matchedAccounts: number;
  mismatches: AccountReconciliationMismatch[];
  duplicateSourceIds: number;
  duplicateSqlIds: number;
  duplicateSourceEmails: number;
  duplicateSqlEmails: number;
  sqlActiveSessionsObserved: number | null;
  portalLinkParity: 'not_compared';
  writesPerformed: 0;
  passed: boolean;
}

function normalizedEmail(value: string): string {
  return value.trim().toLowerCase();
}
function counts(values: readonly string[]): Map<string, number> {
  const result = new Map<string, number>();
  for (const value of values) result.set(value, (result.get(value) ?? 0) + 1);
  return result;
}
function fingerprint(key: string, field: string, value: string): string {
  return createHmac('sha256', key).update(field).update('\0').update(value).digest('hex').slice(0, 24);
}

/**
 * Pure, read-only JSON-to-SQL account comparator. The caller supplies an
 * approved immutable source snapshot and rows obtained through a read-only
 * SQL query. Never pass raw credentials or session tokens.
 */
export function reconcileAccountSnapshots(
  source: readonly SourceAccount[],
  sql: readonly SqlAccountReconciliationRow[],
  options: { fingerprintKey: string; sqlActiveSessionsObserved?: number },
): AccountReconciliationReport {
  if (options.fingerprintKey.length < 32) throw new Error('A fingerprint key of at least 32 characters is required.');
  if (options.sqlActiveSessionsObserved !== undefined &&
      (!Number.isSafeInteger(options.sqlActiveSessionsObserved) || options.sqlActiveSessionsObserved < 0)) {
    throw new Error('The observed SQL active-session count must be a non-negative safe integer.');
  }
  const sourceIds = counts(source.map((row) => row.id));
  const sqlIds = counts(sql.map((row) => row.id));
  const sourceEmails = counts(source.map((row) => normalizedEmail(row.email)));
  const sqlEmails = counts(sql.map((row) => normalizedEmail(row.emailNormalized)));
  const sqlById = new Map<string, SqlAccountReconciliationRow>();
  for (const row of sql) if ((sqlIds.get(row.id) ?? 0) === 1) sqlById.set(row.id, row);

  const mismatches: AccountReconciliationMismatch[] = [];
  const add = (field: AccountReconciliationMismatch['field'], value: string) => {
    mismatches.push({ field, fingerprint: fingerprint(options.fingerprintKey, field, value) });
  };
  let matchedAccounts = 0;

  for (const row of source) {
    if ((sourceIds.get(row.id) ?? 0) !== 1) {
      add('account', row.id + ':duplicate-or-ambiguous-source');
      continue;
    }
    const target = sqlById.get(row.id);
    if (!target) {
      add('account', row.id + ':missing-sql');
      continue;
    }
    let matched = true;
    const sourceEmail = normalizedEmail(row.email);
    const targetEmail = normalizedEmail(target.emailNormalized);
    if (!sourceEmail || !targetEmail || sourceEmail !== targetEmail) {
      add('email', row.id + ':' + (sourceEmail || '<empty-source>') + ':' + (targetEmail || '<empty-sql>'));
      matched = false;
    }
    if (row.is_active !== target.isActive) {
      add('active', row.id + ':' + row.is_active + ':' + target.isActive);
      matched = false;
    }
    const sourceRoles = [...row.roles].sort().join('|');
    const sqlRoles = [...target.roles].sort().join('|');
    if (new Set(row.roles).size !== row.roles.length || new Set(target.roles).size !== target.roles.length || sourceRoles !== sqlRoles) {
      add('roles', row.id + ':' + sourceRoles + ':' + sqlRoles);
      matched = false;
    }
    const sourceStudent = row.student_id ?? null;
    if (sourceStudent !== target.studentId) {
      add('student_link', row.id + ':' + (sourceStudent ?? '<null>') + ':' + (target.studentId ?? '<null>'));
      matched = false;
    }
    const sqlDeleted = target.deletedAt !== null;
    if (sqlDeleted) {
      add('deleted_state', row.id + ':sql-soft-deleted');
      matched = false;
    }
    if (matched) matchedAccounts++;
  }

  for (const row of sql) {
    if ((sqlIds.get(row.id) ?? 0) > 1) add('account', row.id + ':duplicate-sql');
    else if (!sourceIds.has(row.id)) add('account', row.id + ':unexpected-sql');
    if (!normalizedEmail(row.emailNormalized)) add('email', row.id + ':empty-sql-email');
  }
  for (const row of source) {
    if (!row.id.trim()) add('account', ':empty-source-id');
    if (!normalizedEmail(row.email)) add('email', row.id + ':empty-source-email');
    if (new Set(row.roles).size !== row.roles.length) add('roles', row.id + ':duplicate-source-role');
  }

  const duplicateCount = (map: Map<string, number>) =>
    [...map.values()].filter((count) => count > 1).reduce((sum, count) => sum + count, 0);
  const duplicateSourceIds = duplicateCount(sourceIds);
  const duplicateSqlIds = duplicateCount(sqlIds);
  const duplicateSourceEmails = duplicateCount(sourceEmails);
  const duplicateSqlEmails = duplicateCount(sqlEmails);
  // Email duplicates are blocking even if the corresponding account rows otherwise match.
  for (const [email, count] of sourceEmails) if (count > 1) add('email', 'duplicate-source:' + email);
  for (const [email, count] of sqlEmails) if (count > 1) add('email', 'duplicate-sql:' + email);

  return {
    sourceAccounts: source.length,
    sqlAccounts: sql.length,
    matchedAccounts,
    mismatches,
    duplicateSourceIds,
    duplicateSqlIds,
    duplicateSourceEmails,
    duplicateSqlEmails,
    sqlActiveSessionsObserved: options.sqlActiveSessionsObserved ?? null,
    portalLinkParity: 'not_compared',
    writesPerformed: 0,
    passed: mismatches.length === 0 && source.length === sql.length,
  };
}
