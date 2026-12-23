import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectPayrollCommissionIdentitySnapshot, inspectPayrollPayeeIdentitySnapshot, inspectPayrollRunIdentitySnapshot, inspectPayrollRunSnapshot } from './payrollRunPreflight.ts';
const paidAt = '2026-12-02T10:00:00.000Z';
const line = { user_id: 'staff-1', base: 1000, bonuses: 100, deductions: 50, net: 1050, paid: true, paid_at: paidAt };
const baseRun = { id: 'run-1', month: '2026-12', status: 'paid', prepared_by: 'admin-1',
  prepared_at: '2026-12-01T08:00:00.000Z', approved_by: 'owner-1',
  approved_at: '2026-12-01T09:00:00.000Z', paid_by: 'finance-1', paid_at: paidAt, lines: [line] };
test('accepts complete paid payroll run with reconciled line amounts', () => {
  const result = inspectPayrollRunSnapshot({ payrollRuns: [baseRun] });
  assert.equal(result.safeToApply, true); assert.equal(result.rows, 1); assert.equal(result.zeroTotalPaidRuns, 0);
});
test('accepts prepared runs with no approval or payment metadata', () => {
  const result = inspectPayrollRunSnapshot({ payrollRuns: [{ ...baseRun, status: 'prepared',
    approved_by: null, approved_at: null, paid_by: null, paid_at: null,
    lines: [{ ...line, paid: false, paid_at: null }] }] });
  assert.equal(result.safeToApply, true);
});
test('blocks inconsistent approval and payment metadata', () => {
  const result = inspectPayrollRunSnapshot({ payrollRuns: [{ ...baseRun, approved_at: null, paid_by: null, paid_at: null }] });
  assert.equal(result.safeToApply, false); assert.equal(result.inconsistentApprovalMetadata, 1);
  assert.equal(result.inconsistentPaymentMetadata, 1);
});
test('blocks invalid money values and reports invalid net separately', () => {
  const result = inspectPayrollRunSnapshot({ payrollRuns: [{ ...baseRun,
    lines: [{ ...line, base: -10, net: 999 }] }] });
  assert.equal(result.safeToApply, false); assert.equal(result.invalidMoneyValues, 1);
});
test('blocks paid runs with unpaid lines or malformed paid timestamps', () => {
  const result = inspectPayrollRunSnapshot({ payrollRuns: [{ ...baseRun,
    lines: [{ ...line, paid: false, paid_at: 'bad' }] }] });
  assert.equal(result.safeToApply, false); assert.equal(result.inconsistentLinePaymentState, 1);
});
test('reports zero-total paid runs without exposing identities or amounts', () => {
  const result = inspectPayrollRunSnapshot({ payrollRuns: [{ ...baseRun,
    lines: [{ user_id: 'private-staff-id', base: 0, bonuses: 0, deductions: 0, net: 0, paid: true, paid_at: paidAt }] }] });
  assert.equal(result.safeToApply, true); assert.equal(result.zeroTotalPaidRuns, 1);
  assert.equal(JSON.stringify(result).includes('private-staff-id'), false);
});
test('blocks malformed lines, unsupported statuses, and invalid periods', () => {
  const result = inspectPayrollRunSnapshot({ payrollRuns: [{ ...baseRun, month: '2026-13', status: 'draft', lines: 'invalid' }] });
  assert.equal(result.safeToApply, false); assert.equal(result.invalidMonths, 1);
  assert.equal(result.invalidStatuses, 1); assert.equal(result.malformedLines, 1);
});

test('blocks duplicate payroll run IDs and duplicate monthly runs', () => {
  const result = inspectPayrollRunSnapshot({ payrollRuns: [
    baseRun,
    { ...baseRun, id: 'run-2' },
    { ...baseRun, month: '2027-01' },
  ] });
  assert.equal(result.safeToApply, false);
  assert.equal(result.duplicateMonths, 1);
  assert.equal(result.duplicateRunIds, 1);
});
test('blocks duplicate staff payees within one payroll run', () => {
  const result = inspectPayrollRunSnapshot({ payrollRuns: [{
    ...baseRun,
    lines: [line, { ...line, base: 500, net: 500 }],
  }] });
  assert.equal(result.safeToApply, false);
  assert.equal(result.duplicateLinePayees, 1);
});

test('identity-only payroll mirror preflight blocks duplicate month before any SQL sync', () => {
  const result = inspectPayrollRunIdentitySnapshot({ payrollRuns: [
    { id: 'run-a', month: '2026-12' },
    { id: 'run-b', month: '2026-12' },
  ] });
  assert.equal(result.safeToApply, false);
  assert.equal(result.duplicateMonths, 1);
  assert.equal(result.invalidRunIds, 0);
});
test('identity-only payroll mirror preflight allows retries of the same run identity', () => {
  const result = inspectPayrollRunIdentitySnapshot({ payrollRuns: [
    { id: 'run-a', month: '2026-12' },
  ] });
  assert.equal(result.safeToApply, true);
  assert.equal(result.rows, 1);
});
test('identity-only payroll mirror preflight rejects malformed and duplicate run IDs', () => {
  const result = inspectPayrollRunIdentitySnapshot({ payrollRuns: [
    { id: 'run-a', month: '2026-12' },
    { id: 'run-a', month: '2027-01' },
    { id: ' ', month: '2027-02' },
  ] });
  assert.equal(result.safeToApply, false);
  assert.equal(result.duplicateRunIds, 1);
  assert.equal(result.invalidRunIds, 1);
});


test('blocks empty payroll line collections before cutover', () => {
  const result = inspectPayrollRunSnapshot({ payrollRuns: [{ ...baseRun, lines: [] }] });
  assert.equal(result.safeToApply, false);
  assert.equal(result.emptyLineCollections, 1);
});

test('reports and blocks lines where deductions exceed gross pay pending policy decision', () => {
  const result = inspectPayrollRunSnapshot({ payrollRuns: [{ ...baseRun, status: 'prepared',
    approved_by: null, approved_at: null, paid_by: null, paid_at: null,
    lines: [{ ...line, base: 100, bonuses: 0, deductions: 120, net: 0, paid: false, paid_at: null }] }] });
  assert.equal(result.safeToApply, false);
  assert.equal(result.excessDeductionLines, 1);
  assert.equal(result.inconsistentNetAmounts, 0);
});

test('blocks unsafe intermediate gross arithmetic even when component cents are individually valid', () => {
  const result = inspectPayrollRunSnapshot({ payrollRuns: [{ ...baseRun,
    lines: [{ ...line, base: 90071992547409.91, bonuses: 0.01, deductions: 0, net: 90071992547409.91 }] }] });
  assert.equal(result.safeToApply, false);
  assert.equal(result.unsafeArithmeticTotals, 1);
});

test('payee identity preflight accepts only exact canonical account IDs', () => {
  const result = inspectPayrollPayeeIdentitySnapshot({
    payrollRuns: [{ lines: [{ user_id: 'staff-1' }, { user_id: 'staff-2' }] }],
    canonicalAccountIds: ['staff-1', 'staff-2'],
  });
  assert.equal(result.safeToApply, true);
  assert.equal(result.payrollLines, 2);
  assert.equal(result.missingAccountReferences, 0);
});

test('payee identity preflight blocks missing account references without exposing IDs', () => {
  const result = inspectPayrollPayeeIdentitySnapshot({
    payrollRuns: [{ lines: [{ user_id: 'unknown-private-id' }] }],
    canonicalAccountIds: ['staff-1'],
  });
  assert.equal(result.safeToApply, false);
  assert.equal(result.missingAccountReferences, 1);
  assert.equal(JSON.stringify(result).includes('unknown-private-id'), false);
});

test('payee identity preflight blocks malformed and duplicate canonical account IDs', () => {
  const result = inspectPayrollPayeeIdentitySnapshot({
    payrollRuns: [{ lines: [{ user_id: 'staff-1' }] }],
    canonicalAccountIds: ['staff-1', 'staff-1', '  '],
  });
  assert.equal(result.safeToApply, false);
  assert.equal(result.duplicateAccountIds, 2);
  assert.equal(result.invalidAccountIds, 1);
  assert.equal(result.missingAccountReferences, 1);
});

test('payee identity preflight blocks malformed lines and duplicate payees per run', () => {
  const result = inspectPayrollPayeeIdentitySnapshot({
    payrollRuns: [{ lines: [{ user_id: 'staff-1' }, { user_id: 'staff-1' }, null, { user_id: ' ' }] }],
    canonicalAccountIds: ['staff-1'],
  });
  assert.equal(result.safeToApply, false);
  assert.equal(result.duplicatePayeesWithinRuns, 1);
  assert.equal(result.malformedLines, 1);
  assert.equal(result.invalidPayeeIds, 1);
});

test('payee identity preflight blocks runs without a valid line collection', () => {
  const result = inspectPayrollPayeeIdentitySnapshot({
    payrollRuns: [{ lines: null }, null],
    canonicalAccountIds: ['staff-1'],
  });
  assert.equal(result.safeToApply, false);
  assert.equal(result.malformedRuns, 2);
});

test('blocks payroll runs with missing or blank preparation actor metadata', () => {
  const result = inspectPayrollRunSnapshot({ payrollRuns: [
    { ...baseRun, prepared_by: '' },
  ] });
  assert.equal(result.safeToApply, false);
  assert.equal(result.inconsistentPreparationMetadata, 1);
});


test('cross-domain payroll commission identity preflight accepts exact canonical account and employment IDs', () => {
  const result = inspectPayrollCommissionIdentitySnapshot({
    canonicalAccountIds: ['staff-1', 'staff-2'],
    employmentRecords: [{ employee_id: 'staff-1' }, { employee_id: 'staff-2' }],
    payrollRuns: [{ lines: [{ user_id: 'staff-1' }] }],
    commissionEarnings: [{ employee_id: 'staff-2' }, { employee_id: 'staff-1' }],
  });
  assert.equal(result.safeToApply, true);
  assert.equal(result.payrollLines, 1);
  assert.equal(result.commissionEarnings, 2);
  assert.equal(result.missingPayrollAccountReferences, 0);
  assert.equal(result.missingCommissionAccountReferences, 0);
});

test('cross-domain identity preflight blocks payroll and commission IDs missing from canonical accounts', () => {
  const result = inspectPayrollCommissionIdentitySnapshot({
    canonicalAccountIds: ['staff-1'],
    employmentRecords: [{ employee_id: 'staff-1' }],
    payrollRuns: [{ lines: [{ user_id: 'legacy-payee' }] }],
    commissionEarnings: [{ employee_id: 'orphan-earning' }],
  });
  assert.equal(result.safeToApply, false);
  assert.equal(result.missingPayrollAccountReferences, 1);
  assert.equal(result.missingCommissionAccountReferences, 1);
  assert.equal(JSON.stringify(result).includes('legacy-payee'), false);
  assert.equal(JSON.stringify(result).includes('orphan-earning'), false);
});

test('cross-domain identity preflight blocks missing employment records and duplicate employment identities', () => {
  const result = inspectPayrollCommissionIdentitySnapshot({
    canonicalAccountIds: ['staff-1', 'staff-2'],
    employmentRecords: [{ employee_id: 'staff-1' }, { employee_id: 'staff-1' }],
    payrollRuns: [{ lines: [{ user_id: 'staff-1' }, { user_id: 'staff-2' }] }],
    commissionEarnings: [{ employee_id: 'staff-2' }],
  });
  assert.equal(result.safeToApply, false);
  assert.equal(result.duplicateEmploymentRecords, 1);
  assert.equal(result.payrollPayeesWithoutEmployment, 2);
  assert.equal(result.commissionEmployeesWithoutEmployment, 1);
});

test('cross-domain identity preflight blocks malformed records and duplicate payroll payees', () => {
  const result = inspectPayrollCommissionIdentitySnapshot({
    canonicalAccountIds: ['staff-1'],
    employmentRecords: [{ employee_id: 'staff-1' }],
    payrollRuns: [{ lines: [{ user_id: 'staff-1' }, { user_id: 'staff-1' }, null] }, { lines: null }],
    commissionEarnings: [{ employee_id: ' ' }, null],
  });
  assert.equal(result.safeToApply, false);
  assert.equal(result.duplicatePayrollPayeesWithinRuns, 1);
  assert.equal(result.malformedPayrollLines, 1);
  assert.equal(result.malformedPayrollRuns, 1);
  assert.equal(result.malformedCommissionEarnings, 2);
});
