import type { Role } from './types.ts';
import { perms } from './roles.ts';

export type CommissionOwnedRecord = { employee_id: string };

export type CommissionAccessDecision =
  | { allowed: true; scope: 'all' | 'own'; employeeId?: string }
  | { allowed: false; status: 403; error: 'FORBIDDEN' };

/**
 * Resolve commission record scope exclusively from the authenticated identity.
 * Callers must never accept an employeeId supplied by an unprivileged client
 * as the source of the self-service scope.
 */
export function resolveCommissionReadScope(
  role: Role,
  authenticatedEmployeeId: string
): CommissionAccessDecision {
  if (!authenticatedEmployeeId.trim()) {
    return { allowed: false, status: 403, error: 'FORBIDDEN' };
  }
  if (perms.viewAllCommissionRecords(role)) return { allowed: true, scope: 'all' };
  if (perms.viewOwnCommissionRecords(role)) {
    return { allowed: true, scope: 'own', employeeId: authenticatedEmployeeId };
  }
  return { allowed: false, status: 403, error: 'FORBIDDEN' };
}

export function filterCommissionRecordsForScope<T extends CommissionOwnedRecord>(
  records: readonly T[],
  decision: CommissionAccessDecision
): T[] {
  if (!decision.allowed) return [];
  if (decision.scope === 'all') return [...records];
  return records.filter((record) => record.employee_id === decision.employeeId);
}

export function canManageCommissionRecords(role: Role): boolean {
  return (
    perms.manageCommissionRules(role) &&
    perms.createCommissionEarnings(role) &&
    perms.reviewCommissionEarnings(role) &&
    perms.approveCommissionAdjustments(role)
  );
}
