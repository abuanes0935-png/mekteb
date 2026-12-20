export interface PayrollRunPreflightSnapshot {
  payrollRuns: readonly unknown[];
}
export interface PayrollRunPreflightResult {
  rows: number;
  invalidRunIds: number;
  invalidMonths: number;
  invalidStatuses: number;
  malformedTimestamps: number;
  inconsistentApprovalMetadata: number;
  inconsistentPaymentMetadata: number;
  malformedLines: number;
  invalidMoneyValues: number;
  inconsistentNetAmounts: number;
  inconsistentLinePaymentState: number;
  zeroTotalPaidRuns: number;
  safeToApply: boolean;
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
/** Aggregate-only validation of payroll state and amount fields before migration. */
export function inspectPayrollRunSnapshot(snapshot: PayrollRunPreflightSnapshot): PayrollRunPreflightResult {
  const result: PayrollRunPreflightResult = {
    rows: snapshot.payrollRuns.length, invalidRunIds: 0, invalidMonths: 0, invalidStatuses: 0,
    malformedTimestamps: 0, inconsistentApprovalMetadata: 0, inconsistentPaymentMetadata: 0,
    malformedLines: 0, invalidMoneyValues: 0, inconsistentNetAmounts: 0,
    inconsistentLinePaymentState: 0, zeroTotalPaidRuns: 0, safeToApply: false,
  };
  for (const value of snapshot.payrollRuns) {
    if (!isRecord(value)) {
      result.invalidRunIds++; result.invalidStatuses++; result.malformedLines++;
      continue;
    }
    if (typeof value.id !== 'string' || !value.id.trim() || value.id.trim() !== value.id || value.id.length > 256) result.invalidRunIds++;
    if (typeof value.month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value.month)) result.invalidMonths++;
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
    let runTotalCents = 0;
    for (const line of value.lines) {
      if (!isRecord(line) || typeof line.user_id !== 'string' || !line.user_id.trim() ||
          line.user_id.trim() !== line.user_id || typeof line.paid !== 'boolean') {
        result.malformedLines++;
        continue;
      }
      const base = moneyInCents(line.base), bonuses = moneyInCents(line.bonuses);
      const deductions = moneyInCents(line.deductions), net = moneyInCents(line.net);
      if (base === null || bonuses === null || deductions === null || net === null) result.invalidMoneyValues++;
      else {
        if (net !== Math.max(0, base + bonuses - deductions)) result.inconsistentNetAmounts++;
        runTotalCents += net;
      }
      if (paid) {
        if (line.paid !== true || !validTimestamp(line.paid_at)) result.inconsistentLinePaymentState++;
      } else if (line.paid !== false || line.paid_at != null) result.inconsistentLinePaymentState++;
    }
    if (paid && runTotalCents === 0) result.zeroTotalPaidRuns++;
  }
  result.safeToApply = result.invalidRunIds === 0 && result.invalidMonths === 0 &&
    result.invalidStatuses === 0 && result.malformedTimestamps === 0 &&
    result.inconsistentApprovalMetadata === 0 && result.inconsistentPaymentMetadata === 0 &&
    result.malformedLines === 0 && result.invalidMoneyValues === 0 &&
    result.inconsistentNetAmounts === 0 && result.inconsistentLinePaymentState === 0;
  return result;
}
