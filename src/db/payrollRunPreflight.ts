export interface PayrollRunPreflightSnapshot { payrollRuns: readonly unknown[]; }
export interface PayrollRunPreflightResult {
  rows: number; invalidRunIds: number; duplicateRunIds: number; invalidMonths: number;
  duplicateMonths: number; invalidStatuses: number; malformedTimestamps: number; inconsistentPreparationMetadata: number;
  inconsistentApprovalMetadata: number; inconsistentPaymentMetadata: number;
  malformedLines: number; duplicateLinePayees: number; invalidMoneyValues: number;
  inconsistentNetAmounts: number; inconsistentLinePaymentState: number;
  zeroTotalPaidRuns: number; emptyLineCollections: number; excessDeductionLines: number;
  unsafeArithmeticTotals: number; safeToApply: boolean;
}
type RecordValue = Record<string, unknown>;
function isRecord(value: unknown): value is RecordValue {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function validTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)) return false;
  return Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
}
function moneyInCents(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  const cents = Math.round(value * 100);
  if (!Number.isSafeInteger(cents) || Math.abs(value * 100 - cents) > 1e-7) return null;
  return cents;
}
/** Identity-only guard for the SQL mirror; intentionally independent of other legacy payroll metadata. */
export interface PayrollRunIdentityPreflightResult {
  rows: number;
  invalidRunIds: number;
  duplicateRunIds: number;
  invalidMonths: number;
  duplicateMonths: number;
  safeToApply: boolean;
}
export function inspectPayrollRunIdentitySnapshot(
  snapshot: PayrollRunPreflightSnapshot
): PayrollRunIdentityPreflightResult {
  const result: PayrollRunIdentityPreflightResult = {
    rows: snapshot.payrollRuns.length,
    invalidRunIds: 0,
    duplicateRunIds: 0,
    invalidMonths: 0,
    duplicateMonths: 0,
    safeToApply: false,
  };
  const runIds = new Set<string>();
  const months = new Set<string>();
  for (const value of snapshot.payrollRuns) {
    if (!isRecord(value)) {
      result.invalidRunIds++;
      result.invalidMonths++;
      continue;
    }
    if (typeof value.id !== 'string' || !value.id.trim() || value.id.trim() !== value.id || value.id.length > 256) {
      result.invalidRunIds++;
    } else if (runIds.has(value.id)) {
      result.duplicateRunIds++;
    } else {
      runIds.add(value.id);
    }
    if (typeof value.month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value.month)) {
      result.invalidMonths++;
    } else if (months.has(value.month)) {
      result.duplicateMonths++;
    } else {
      months.add(value.month);
    }
  }
  result.safeToApply = result.invalidRunIds === 0 && result.duplicateRunIds === 0 &&
    result.invalidMonths === 0 && result.duplicateMonths === 0;
  return result;
}

/** Aggregate-only validation of legacy payroll runs; no identities or amounts are returned. */
export function inspectPayrollRunSnapshot(snapshot: PayrollRunPreflightSnapshot): PayrollRunPreflightResult {
  const result: PayrollRunPreflightResult = {
    rows: snapshot.payrollRuns.length, invalidRunIds: 0, duplicateRunIds: 0,
    invalidMonths: 0, duplicateMonths: 0, invalidStatuses: 0, malformedTimestamps: 0,
    inconsistentPreparationMetadata: 0, inconsistentApprovalMetadata: 0, inconsistentPaymentMetadata: 0, malformedLines: 0,
    duplicateLinePayees: 0, invalidMoneyValues: 0, inconsistentNetAmounts: 0,
    inconsistentLinePaymentState: 0, zeroTotalPaidRuns: 0, emptyLineCollections: 0,
    excessDeductionLines: 0, unsafeArithmeticTotals: 0, safeToApply: false,
  };
  const runIds = new Set<string>();
  const months = new Set<string>();
  for (const value of snapshot.payrollRuns) {
    if (!isRecord(value)) {
      result.invalidRunIds++; result.invalidStatuses++; result.malformedLines++;
      continue;
    }
    if (typeof value.id !== 'string' || !value.id.trim() || value.id.trim() !== value.id || value.id.length > 256) {
      result.invalidRunIds++;
    } else if (runIds.has(value.id)) result.duplicateRunIds++;
    else runIds.add(value.id);
    if (typeof value.month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value.month)) {
      result.invalidMonths++;
    } else if (months.has(value.month)) result.duplicateMonths++;
    else months.add(value.month);
    const status = value.status;
    if (!['prepared', 'approved', 'paid'].includes(String(status))) result.invalidStatuses++;
    if (!validTimestamp(value.prepared_at)) result.malformedTimestamps++;
    if (typeof value.prepared_by !== 'string' || !value.prepared_by.trim()) result.inconsistentPreparationMetadata++;
    const approved = status === 'approved' || status === 'paid';
    const paid = status === 'paid';
    if (approved) {
      if (typeof value.approved_by !== 'string' || !value.approved_by.trim() || !validTimestamp(value.approved_at)) result.inconsistentApprovalMetadata++;
    } else if (value.approved_by != null || value.approved_at != null) result.inconsistentApprovalMetadata++;
    if (paid) {
      if (typeof value.paid_by !== 'string' || !value.paid_by.trim() || !validTimestamp(value.paid_at)) result.inconsistentPaymentMetadata++;
    } else if (value.paid_by != null || value.paid_at != null) result.inconsistentPaymentMetadata++;
    if (!Array.isArray(value.lines)) { result.malformedLines++; continue; }
    if (value.lines.length === 0) result.emptyLineCollections++;
    const payees = new Set<string>();
    let runTotalCents = 0;
    for (const line of value.lines) {
      if (!isRecord(line) || typeof line.user_id !== 'string' || !line.user_id.trim() ||
          line.user_id.trim() !== line.user_id || typeof line.paid !== 'boolean') {
        result.malformedLines++;
        continue;
      }
      if (payees.has(line.user_id)) result.duplicateLinePayees++;
      else payees.add(line.user_id);
      const base = moneyInCents(line.base), bonuses = moneyInCents(line.bonuses);
      const deductions = moneyInCents(line.deductions), net = moneyInCents(line.net);
      if (base === null || bonuses === null || deductions === null || net === null) result.invalidMoneyValues++;
      else {
        const grossCents = base + bonuses;
        const expectedNetCents = Math.max(0, grossCents - deductions);
        if (deductions > grossCents) result.excessDeductionLines++;
        if (!Number.isSafeInteger(grossCents) || !Number.isSafeInteger(expectedNetCents)) {
          result.unsafeArithmeticTotals++;
        } else if (net !== expectedNetCents) {
          result.inconsistentNetAmounts++;
        }
        runTotalCents += net;
        if (!Number.isSafeInteger(runTotalCents)) result.unsafeArithmeticTotals++;
      }
      if (paid) {
        if (line.paid !== true || !validTimestamp(line.paid_at)) result.inconsistentLinePaymentState++;
      } else if (line.paid !== false || line.paid_at != null) result.inconsistentLinePaymentState++;
    }
    if (paid && runTotalCents === 0) result.zeroTotalPaidRuns++;
  }
  result.safeToApply = result.invalidRunIds === 0 && result.duplicateRunIds === 0 &&
    result.invalidMonths === 0 && result.duplicateMonths === 0 && result.invalidStatuses === 0 &&
    result.malformedTimestamps === 0 && result.inconsistentPreparationMetadata === 0 &&
    result.inconsistentApprovalMetadata === 0 &&
    result.inconsistentPaymentMetadata === 0 && result.malformedLines === 0 &&
    result.duplicateLinePayees === 0 && result.invalidMoneyValues === 0 &&
    result.inconsistentNetAmounts === 0 && result.inconsistentLinePaymentState === 0 &&
    result.emptyLineCollections === 0 && result.excessDeductionLines === 0 &&
    result.unsafeArithmeticTotals === 0;
  return result;
}

/**
 * Cross-check legacy payroll payees against the exact IDs from a validated
 * app-account backfill plan. This is a pure snapshot check: it emits counts
 * only and never maps by mutable personal attributes or writes to SQL.
 */
export interface PayrollPayeeIdentityPreflightResult {
  payrollRuns: number;
  payrollLines: number;
  invalidAccountIds: number;
  duplicateAccountIds: number;
  malformedRuns: number;
  malformedLines: number;
  invalidPayeeIds: number;
  duplicatePayeesWithinRuns: number;
  missingAccountReferences: number;
  safeToApply: boolean;
}
export function inspectPayrollPayeeIdentitySnapshot(input: {
  payrollRuns: readonly unknown[];
  canonicalAccountIds: readonly unknown[];
}): PayrollPayeeIdentityPreflightResult {
  const result: PayrollPayeeIdentityPreflightResult = {
    payrollRuns: input.payrollRuns.length, payrollLines: 0,
    invalidAccountIds: 0, duplicateAccountIds: 0, malformedRuns: 0,
    malformedLines: 0, invalidPayeeIds: 0, duplicatePayeesWithinRuns: 0,
    missingAccountReferences: 0, safeToApply: false,
  };
  const accountCounts = new Map<string, number>();
  for (const rawId of input.canonicalAccountIds) {
    if (typeof rawId !== 'string' || !rawId.trim() || rawId.trim() !== rawId || rawId.length > 256) {
      result.invalidAccountIds++;
      continue;
    }
    accountCounts.set(rawId, (accountCounts.get(rawId) ?? 0) + 1);
  }
  const validAccounts = new Set<string>();
  for (const [id, count] of accountCounts) {
    if (count === 1) validAccounts.add(id);
    else result.duplicateAccountIds += count;
  }
  for (const rawRun of input.payrollRuns) {
    if (!isRecord(rawRun) || !Array.isArray(rawRun.lines)) {
      result.malformedRuns++;
      continue;
    }
    const payeesInRun = new Set<string>();
    for (const rawLine of rawRun.lines) {
      result.payrollLines++;
      if (!isRecord(rawLine)) {
        result.malformedLines++;
        continue;
      }
      const payeeId = rawLine.user_id;
      if (typeof payeeId !== 'string' || !payeeId.trim() || payeeId.trim() !== payeeId || payeeId.length > 256) {
        result.invalidPayeeIds++;
        continue;
      }
      if (payeesInRun.has(payeeId)) result.duplicatePayeesWithinRuns++;
      else payeesInRun.add(payeeId);
      if (!validAccounts.has(payeeId)) result.missingAccountReferences++;
    }
  }
  result.safeToApply = result.invalidAccountIds === 0 && result.duplicateAccountIds === 0 &&
    result.malformedRuns === 0 && result.malformedLines === 0 && result.invalidPayeeIds === 0 &&
    result.duplicatePayeesWithinRuns === 0 && result.missingAccountReferences === 0;
  return result;
}

/**
 * Full cross-domain identity parity gate for a future SQL-authoritative payroll
 * settlement. IDs are compared exactly; no mutable personal attributes are
 * accepted as aliases. Counts only are returned to keep the report aggregate.
 */
export interface PayrollCommissionIdentityPreflightResult {
  payrollRuns: number;
  payrollLines: number;
  commissionEarnings: number;
  employmentRecords: number;
  invalidCanonicalAccountIds: number;
  duplicateCanonicalAccountIds: number;
  malformedPayrollRuns: number;
  malformedPayrollLines: number;
  malformedCommissionEarnings: number;
  malformedEmploymentRecords: number;
  duplicateEmploymentRecords: number;
  duplicatePayrollPayeesWithinRuns: number;
  missingPayrollAccountReferences: number;
  missingCommissionAccountReferences: number;
  missingEmploymentAccountReferences: number;
  payrollPayeesWithoutEmployment: number;
  commissionEmployeesWithoutEmployment: number;
  safeToApply: boolean;
}

export function inspectPayrollCommissionIdentitySnapshot(input: {
  payrollRuns: readonly unknown[];
  commissionEarnings: readonly unknown[];
  employmentRecords: readonly unknown[];
  canonicalAccountIds: readonly unknown[];
}): PayrollCommissionIdentityPreflightResult {
  const result: PayrollCommissionIdentityPreflightResult = {
    payrollRuns: input.payrollRuns.length,
    payrollLines: 0,
    commissionEarnings: input.commissionEarnings.length,
    employmentRecords: input.employmentRecords.length,
    invalidCanonicalAccountIds: 0,
    duplicateCanonicalAccountIds: 0,
    malformedPayrollRuns: 0,
    malformedPayrollLines: 0,
    malformedCommissionEarnings: 0,
    malformedEmploymentRecords: 0,
    duplicateEmploymentRecords: 0,
    duplicatePayrollPayeesWithinRuns: 0,
    missingPayrollAccountReferences: 0,
    missingCommissionAccountReferences: 0,
    missingEmploymentAccountReferences: 0,
    payrollPayeesWithoutEmployment: 0,
    commissionEmployeesWithoutEmployment: 0,
    safeToApply: false,
  };

  const canonicalCounts = new Map<string, number>();
  for (const id of input.canonicalAccountIds) {
    if (typeof id !== 'string' || !id.trim() || id.trim() !== id || id.length > 256) {
      result.invalidCanonicalAccountIds++;
      continue;
    }
    canonicalCounts.set(id, (canonicalCounts.get(id) ?? 0) + 1);
  }
  const canonicalIds = new Set<string>();
  for (const [id, count] of canonicalCounts) {
    if (count === 1) canonicalIds.add(id);
    else result.duplicateCanonicalAccountIds += count;
  }

  const employmentCounts = new Map<string, number>();
  for (const record of input.employmentRecords) {
    if (!isRecord(record) || typeof record.employee_id !== 'string' ||
        !record.employee_id.trim() || record.employee_id.trim() !== record.employee_id ||
        record.employee_id.length > 256) {
      result.malformedEmploymentRecords++;
      continue;
    }
    employmentCounts.set(record.employee_id, (employmentCounts.get(record.employee_id) ?? 0) + 1);
  }
  const employedIds = new Set<string>();
  for (const [id, count] of employmentCounts) {
    if (count > 1) result.duplicateEmploymentRecords += count - 1;
    else employedIds.add(id);
    if (!canonicalIds.has(id)) result.missingEmploymentAccountReferences++;
  }

  for (const run of input.payrollRuns) {
    if (!isRecord(run) || !Array.isArray(run.lines)) {
      result.malformedPayrollRuns++;
      continue;
    }
    const seenPayees = new Set<string>();
    for (const line of run.lines) {
      result.payrollLines++;
      if (!isRecord(line) || typeof line.user_id !== 'string' ||
          !line.user_id.trim() || line.user_id.trim() !== line.user_id ||
          line.user_id.length > 256) {
        result.malformedPayrollLines++;
        continue;
      }
      const id = line.user_id;
      if (seenPayees.has(id)) result.duplicatePayrollPayeesWithinRuns++;
      else seenPayees.add(id);
      if (!canonicalIds.has(id)) result.missingPayrollAccountReferences++;
      if (!employedIds.has(id)) result.payrollPayeesWithoutEmployment++;
    }
  }

  for (const earning of input.commissionEarnings) {
    if (!isRecord(earning) || typeof earning.employee_id !== 'string' ||
        !earning.employee_id.trim() || earning.employee_id.trim() !== earning.employee_id ||
        earning.employee_id.length > 256) {
      result.malformedCommissionEarnings++;
      continue;
    }
    const id = earning.employee_id;
    if (!canonicalIds.has(id)) result.missingCommissionAccountReferences++;
    if (!employedIds.has(id)) result.commissionEmployeesWithoutEmployment++;
  }

  result.safeToApply =
    result.invalidCanonicalAccountIds === 0 &&
    result.duplicateCanonicalAccountIds === 0 &&
    result.malformedPayrollRuns === 0 &&
    result.malformedPayrollLines === 0 &&
    result.malformedCommissionEarnings === 0 &&
    result.malformedEmploymentRecords === 0 &&
    result.duplicateEmploymentRecords === 0 &&
    result.duplicatePayrollPayeesWithinRuns === 0 &&
    result.missingPayrollAccountReferences === 0 &&
    result.missingCommissionAccountReferences === 0 &&
    result.missingEmploymentAccountReferences === 0 &&
    result.payrollPayeesWithoutEmployment === 0 &&
    result.commissionEmployeesWithoutEmployment === 0;
  return result;
}
