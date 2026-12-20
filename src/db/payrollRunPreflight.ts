export interface PayrollRunPreflightSnapshot { payrollRuns: readonly unknown[]; }
export interface PayrollRunPreflightResult {
  rows: number; invalidRunIds: number; duplicateRunIds: number; invalidMonths: number;
  duplicateMonths: number; invalidStatuses: number; malformedTimestamps: number;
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
    inconsistentApprovalMetadata: 0, inconsistentPaymentMetadata: 0, malformedLines: 0,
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
    result.malformedTimestamps === 0 && result.inconsistentApprovalMetadata === 0 &&
    result.inconsistentPaymentMetadata === 0 && result.malformedLines === 0 &&
    result.duplicateLinePayees === 0 && result.invalidMoneyValues === 0 &&
    result.inconsistentNetAmounts === 0 && result.inconsistentLinePaymentState === 0 &&
    result.emptyLineCollections === 0 && result.excessDeductionLines === 0 &&
    result.unsafeArithmeticTotals === 0;
  return result;
}
