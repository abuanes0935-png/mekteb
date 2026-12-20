import assert from 'node:assert/strict';
import test from 'node:test';
import { buildFinanceReconciliation } from './financeReconciliation.ts';
import type { FinanceTransaction, PayrollRun, StudentTuitionPayment, StudyExamPayment } from './types.ts';

const tuition = (id = 'tu1'): StudentTuitionPayment => ({
  id, student_id: 'st1', student_name: 'Student', student_phone: '000',
  amount_etb: 100, covered_month: '2026-12', payment_method: 'cash',
  reference: null, receipt_no: 'R-1', paid_at: '2026-12-18T08:00:00.000Z',
  received_by: 'staff1', created_at: '2026-12-18T08:00:00.000Z',
});

const exam = (id: string, status: StudyExamPayment['status']): StudyExamPayment => ({
  id, user_id: 'u1', full_name: 'Learner', phone: '000', transaction_ref: 'X-1',
  amount: 50, status, reviewer_note: null, reviewed_by: status === 'pending' ? null : 'staff1',
  reviewed_at: status === 'approved' ? '2026-12-18T08:00:00.000Z' : null,
  created_at: '2026-12-18T08:00:00.000Z',
});

const ledger = (reference: string, overrides: Partial<FinanceTransaction> = {}): FinanceTransaction => ({
  id: 'fin1', type: 'income',
  category: reference.startsWith('TUITION:') ? 'Student tuition'
    : reference.startsWith('EXAM:') ? 'Safinat exam'
    : reference.startsWith('PAYROLL:') ? 'Payroll' : 'Test',
  amount_etb: 100, description: 'Test',
  payment_method: 'cash', reference, occurred_at: '2026-12-18T08:00:00.000Z',
  created_by: 'staff1', created_at: '2026-12-18T08:00:00.000Z', ...overrides,
});

const empty = {
  tuitionPayments: [] as StudentTuitionPayment[],
  examPayments: [] as StudyExamPayment[],
  payrollRuns: [] as PayrollRun[],
  transactions: [] as FinanceTransaction[],
};

test('marks exact tuition reference and amount/type/date as matched', () => {
  const report = buildFinanceReconciliation({
    ...empty,
    tuitionPayments: [tuition()],
    transactions: [ledger('TUITION:tu1')],
  });
  assert.deepEqual(report.rows[0].flags, ['matched']);
  assert.equal(report.matched, 1);
});

test('accepts the normalized SQL tuition payment projection and reconciles its canonical ledger reference', () => {
  const report = buildFinanceReconciliation({
    ...empty,
    tuitionPayments: [{
      id: 'sql-tuition-1',
      amount_etb: 275,
      paid_at: '2026-12-18T08:00:00.000Z',
    }],
    transactions: [ledger('TUITION:sql-tuition-1', { amount_etb: 275 })],
    snapshotScope: 'postgresql_snapshot',
    sourceAvailability: { tuition: true, exam: true, payroll: true, ledger: true },
  });
  assert.deepEqual(report.rows[0].flags, ['matched']);
  assert.equal(report.source_counts.tuition, 1);
  assert.equal(report.source_availability.tuition, true);
  assert.equal(report.snapshot_scope, 'postgresql_snapshot');
});

test('does not call source payments missing-ledger when the ledger collection is unavailable', () => {
  const report = buildFinanceReconciliation({
    ...empty,
    tuitionPayments: [tuition('ledger-unavailable')],
    sourceAvailability: { tuition: true, exam: true, payroll: true, ledger: false },
  });
  assert.equal(report.rows.length, 1);
  assert.ok(report.rows[0].flags.includes('review_required'));
  assert.ok(!report.rows[0].flags.includes('missing_ledger'));
});

test('does not call ledger rows orphan when their source collection is unavailable', () => {
  const report = buildFinanceReconciliation({
    ...empty,
    transactions: [
      ledger('TUITION:legacy-1'),
      ledger('EXAM:legacy-2', { amount_etb: 50 }),
      ledger('PAYROLL:legacy-3', { type: 'expense', amount_etb: 75 }),
    ],
    sourceAvailability: { tuition: false, exam: false, payroll: false, ledger: true },
  });
  assert.equal(report.rows.length, 3);
  assert.ok(report.rows.every((row) => row.flags.includes('review_required')));
  assert.ok(report.rows.every((row) => !row.flags.includes('orphan_ledger')));
});

test('flags missing, duplicate, amount, type, date and orphan ledger records', () => {
  const report = buildFinanceReconciliation({
    ...empty,
    tuitionPayments: [tuition('missing'), tuition('duplicate'), tuition('mismatch')],
    transactions: [
      ledger('TUITION:duplicate'),
      ledger('TUITION:duplicate', { id: 'fin2' }),
      ledger('TUITION:mismatch', { amount_etb: 101, type: 'expense', occurred_at: '2026-12-20T08:00:00.000Z' }),
      ledger('TUITION:unknown'),
    ],
  });
  assert.ok(report.rows.find((row) => row.reference === 'TUITION:missing')?.flags.includes('missing_ledger'));
  assert.ok(report.rows.find((row) => row.reference === 'TUITION:duplicate')?.flags.includes('duplicate'));
  const duplicateLedgerRows = report.rows.filter((row) =>
    row.reference === 'TUITION:duplicate' && row.source_type === 'ledger'
  );
  assert.equal(duplicateLedgerRows.length, 1);
  assert.ok(duplicateLedgerRows[0].flags.includes('duplicate'));
  const mismatch = report.rows.find((row) => row.reference === 'TUITION:mismatch');
  assert.ok(mismatch?.flags.includes('amount_mismatch'));
  assert.ok(mismatch?.flags.includes('type_mismatch'));
  assert.ok(mismatch?.flags.includes('date_mismatch'));
  assert.ok(report.rows.find((row) => row.reference === 'TUITION:unknown')?.flags.includes('orphan_ledger'));
});

test('exam source only expects approved payments and flags ledger for pending or rejected source', () => {
  const report = buildFinanceReconciliation({
    ...empty,
    examPayments: [exam('approved', 'approved'), exam('pending', 'pending'), exam('rejected', 'rejected')],
    transactions: [
      ledger('EXAM:approved', { amount_etb: 50 }),
      ledger('EXAM:pending', { amount_etb: 50 }),
      ledger('EXAM:rejected', { amount_etb: 50 }),
    ],
  });
  assert.deepEqual(report.rows.find((row) => row.reference === 'EXAM:approved')?.flags, ['matched']);
  assert.ok(report.rows.find((row) => row.reference === 'EXAM:pending')?.flags.includes('review_required'));
  assert.ok(report.rows.find((row) => row.reference === 'EXAM:rejected')?.flags.includes('review_required'));
});

test('payroll is reconciled as one aggregate; zero aggregate is excluded but linked ledger requires review', () => {
  const run = (id: string, net: number): PayrollRun => ({
    id, month: '2026-12', status: 'paid', prepared_by: 'a', prepared_at: '2026-12-01T00:00:00.000Z',
    approved_by: 'a', approved_at: '2026-12-02T00:00:00.000Z', paid_by: 'a',
    paid_at: '2026-12-18T08:00:00.000Z',
    lines: [{ user_id: 'staff1', base: net, bonuses: 0, deductions: 0, net, paid: true }],
  });
  const report = buildFinanceReconciliation({
    ...empty,
    payrollRuns: [run('positive', 125.50), run('zero', 0)],
    transactions: [
      ledger('PAYROLL:positive', { type: 'expense', amount_etb: 125.50 }),
      ledger('PAYROLL:zero', { type: 'expense', amount_etb: 1 }),
    ],
  });
  assert.deepEqual(report.rows.find((row) => row.reference === 'PAYROLL:positive')?.flags, ['matched']);
  assert.ok(report.rows.find((row) => row.reference === 'PAYROLL:zero')?.flags.includes('review_required'));
  assert.equal(report.source_counts.zero_value_payroll_excluded, 1);
  assert.equal(report.source_counts.payroll, 1);
});

test('payroll reconciliation flags missing, duplicate, mismatched and orphan ledger references', () => {
  const run: PayrollRun = {
    id: 'payroll-2026-12', month: '2026-12', status: 'paid',
    prepared_by: 'a', prepared_at: '2026-12-01T00:00:00.000Z',
    approved_by: 'a', approved_at: '2026-12-02T00:00:00.000Z',
    paid_by: 'a', paid_at: '2026-12-18T08:00:00.000Z',
    lines: [{ user_id: 'staff1', base: 100, bonuses: 25, deductions: 0, net: 125, paid: true, paid_at: '2026-12-18T08:00:00.000Z' }],
  };
  const report = buildFinanceReconciliation({
    ...empty,
    payrollRuns: [run],
    transactions: [
      ledger('PAYROLL:payroll-2026-12', { type: 'expense', amount_etb: 124, occurred_at: '2026-12-20T08:00:00.000Z' }),
      ledger('PAYROLL:payroll-2026-12', { id: 'fin2', type: 'expense', amount_etb: 124, occurred_at: '2026-12-20T08:00:00.000Z' }),
      ledger('PAYROLL:orphan', { type: 'expense', amount_etb: 20 }),
    ],
  });
  const payroll = report.rows.find((row) => row.reference === 'PAYROLL:payroll-2026-12');
  assert.ok(payroll?.flags.includes('duplicate'));
  assert.ok(payroll?.flags.includes('amount_mismatch'));
  assert.ok(payroll?.flags.includes('date_mismatch'));
  assert.ok(report.rows.find((row) => row.reference === 'PAYROLL:orphan')?.flags.includes('orphan_ledger'));
});

test('paid payroll with no ledger entry is reported as missing', () => {
  const run: PayrollRun = {
    id: 'missing-payroll', month: '2026-12', status: 'paid',
    prepared_by: 'a', prepared_at: '2026-12-01T00:00:00.000Z',
    approved_by: 'a', approved_at: '2026-12-02T00:00:00.000Z',
    paid_by: 'a', paid_at: '2026-12-18T08:00:00.000Z',
    lines: [{ user_id: 'staff1', base: 80, bonuses: 0, deductions: 0, net: 80, paid: true, paid_at: '2026-12-18T08:00:00.000Z' }],
  };
  const report = buildFinanceReconciliation({ ...empty, payrollRuns: [run] });
  assert.ok(report.rows[0].flags.includes('missing_ledger'));
});


test('duplicate source records sharing one exact reference are both flagged', () => {
  const report = buildFinanceReconciliation({
    ...empty,
    tuitionPayments: [tuition('same-id'), tuition('same-id')],
    transactions: [ledger('TUITION:same-id')],
  });
  const duplicates = report.rows.filter((row) => row.reference === 'TUITION:same-id');
  assert.equal(duplicates.length, 2);
  assert.ok(duplicates.every((row) => row.flags.includes('duplicate')));
  assert.equal(report.matched, 0);
});

test('unsafe payroll aggregate cents are review-required, not silently rounded or marked missing', () => {
  const run: PayrollRun = {
    id: 'unsafe-payroll', month: '2026-12', status: 'paid',
    prepared_by: 'a', prepared_at: '2026-12-01T00:00:00.000Z',
    approved_by: 'a', approved_at: '2026-12-02T00:00:00.000Z',
    paid_by: 'a', paid_at: '2026-12-18T08:00:00.000Z',
    lines: [{
      user_id: 'staff1', base: 90071992547409.92, bonuses: 0, deductions: 0,
      net: 90071992547409.92, paid: true,
    }],
  };
  const report = buildFinanceReconciliation({ ...empty, payrollRuns: [run] });
  assert.ok(report.rows[0].flags.includes('review_required'));
  assert.ok(!report.rows[0].flags.includes('missing_ledger'));
  assert.equal(report.rows[0].expected_amount_etb, null);
});


test('paid payroll with an empty line collection requires review', () => {
  const run: PayrollRun = {
    id: 'empty-payroll', month: '2026-12', status: 'paid',
    prepared_by: 'a', prepared_at: '2026-12-01T00:00:00.000Z',
    approved_by: 'a', approved_at: '2026-12-02T00:00:00.000Z',
    paid_by: 'a', paid_at: '2026-12-18T08:00:00.000Z',
    lines: [],
  };
  const report = buildFinanceReconciliation({ ...empty, payrollRuns: [run] });
  assert.ok(report.rows[0].flags.includes('review_required'));
  assert.equal(report.source_counts.zero_value_payroll_excluded, 0);
});

test('tuition reconciliation rejects negative and sub-cent source amounts for review', () => {
  const report = buildFinanceReconciliation({
    ...empty,
    tuitionPayments: [
      { id: 'fractional', amount_etb: 10.001, paid_at: '2026-12-18T08:00:00.000Z' },
      { id: 'negative', amount_etb: -5, paid_at: '2026-12-18T08:00:00.000Z' },
    ],
    transactions: [
      ledger('TUITION:fractional', { amount_etb: 10 }),
      ledger('TUITION:negative', { amount_etb: -5 }),
    ],
  });
  for (const id of ['fractional', 'negative']) {
    const row = report.rows.find((item) => item.source_id === id);
    assert.ok(row?.flags.includes('review_required'));
    assert.ok(!row?.flags.includes('matched'));
    assert.ok(!row?.flags.includes('missing_ledger'));
  }
});


test('approved exam payment requires a positive exact-cent amount and recorded reviewer evidence', () => {
  const report = buildFinanceReconciliation({
    ...empty,
    examPayments: [
      { ...exam('zero-fee', 'approved'), amount: 0 },
      { ...exam('missing-reviewer', 'approved'), reviewed_by: null },
      { ...exam('missing-review-time', 'approved'), reviewed_at: null },
      { ...exam('sub-cent', 'approved'), amount: 50.001 },
      { ...exam('negative', 'approved'), amount: -1 },
    ],
    transactions: [
      ledger('EXAM:zero-fee', { amount_etb: 0 }),
      ledger('EXAM:missing-reviewer', { amount_etb: 50 }),
      ledger('EXAM:missing-review-time', { amount_etb: 50 }),
      ledger('EXAM:sub-cent', { amount_etb: 50 }),
      ledger('EXAM:negative', { amount_etb: -1 }),
    ],
  });

  for (const id of ['zero-fee', 'missing-reviewer', 'missing-review-time', 'sub-cent', 'negative']) {
    const row = report.rows.find((item) => item.reference === `EXAM:${id}`);
    assert.ok(row?.flags.includes('review_required'), id);
    assert.ok(!row?.flags.includes('matched'), id);
  }
  assert.equal(report.rows.find((item) => item.reference === 'EXAM:missing-review-time')?.expected_date, null);
});

test('approved exam payment date comes from review timestamp, never submission timestamp', () => {
  const report = buildFinanceReconciliation({
    ...empty,
    examPayments: [{
      ...exam('review-date', 'approved'),
      created_at: '2026-12-17T08:00:00.000Z',
      reviewed_at: '2026-12-18T08:00:00.000Z',
    }],
    transactions: [ledger('EXAM:review-date', {
      amount_etb: 50,
      occurred_at: '2026-12-18T08:00:00.000Z',
    })],
  });
  assert.deepEqual(report.rows[0].flags, ['matched']);
  assert.equal(report.rows[0].expected_date, '2026-12-18');
});


test('tuition sources require a positive exact-cent amount', () => {
  const report = buildFinanceReconciliation({
    ...empty,
    tuitionPayments: [
      { id: 'zero', amount_etb: 0, paid_at: '2026-12-18T08:00:00.000Z' },
      { id: 'sub-cent', amount_etb: 12.001, paid_at: '2026-12-18T08:00:00.000Z' },
    ],
    transactions: [
      ledger('TUITION:zero', { amount_etb: 0 }),
      ledger('TUITION:sub-cent', { amount_etb: 12 }),
    ],
  });
  for (const id of ['zero', 'sub-cent']) {
    const row = report.rows.find((item) => item.reference === `TUITION:${id}`);
    assert.ok(row?.flags.includes('review_required'), id);
    assert.ok(!row?.flags.includes('matched'), id);
  }
});

test('invalid source date is review-required rather than missing-ledger', () => {
  const report = buildFinanceReconciliation({
    ...empty,
    tuitionPayments: [{ id: 'bad-date', amount_etb: 25, paid_at: 'not-a-date' }],
  });
  assert.ok(report.rows[0].flags.includes('review_required'));
  assert.ok(!report.rows[0].flags.includes('missing_ledger'));
});

test('duplicate source reference without a ledger is ambiguous, not missing-ledger', () => {
  const report = buildFinanceReconciliation({
    ...empty,
    tuitionPayments: [tuition('same'), tuition('same')],
  });
  assert.equal(report.rows.length, 2);
  assert.ok(report.rows.every((row) => row.flags.includes('duplicate')));
  assert.ok(report.rows.every((row) => !row.flags.includes('missing_ledger')));
  assert.equal(report.matched, 0);
});


test('requires the canonical ledger category for tuition, exam and payroll sources', () => {
  const run: PayrollRun = {
    id: 'category-payroll', month: '2026-12', status: 'paid',
    prepared_by: 'a', prepared_at: '2026-12-01T00:00:00.000Z',
    approved_by: 'a', approved_at: '2026-12-02T00:00:00.000Z',
    paid_by: 'a', paid_at: '2026-12-18T08:00:00.000Z',
    lines: [{ user_id: 'staff1', base: 80, bonuses: 0, deductions: 0, net: 80, paid: true }],
  };
  const report = buildFinanceReconciliation({
    ...empty,
    tuitionPayments: [tuition('category-tuition')],
    examPayments: [exam('category-exam', 'approved')],
    payrollRuns: [run],
    transactions: [
      ledger('TUITION:category-tuition', { category: 'Payroll' }),
      ledger('EXAM:category-exam', { category: 'Student tuition', amount_etb: 50 }),
      ledger('PAYROLL:category-payroll', { category: 'Safinat exam', type: 'expense', amount_etb: 80 }),
    ],
  });
  for (const id of ['category-tuition', 'category-exam', 'category-payroll']) {
    const row = report.rows.find((item) => item.reference.endsWith(id));
    assert.ok(row?.flags.includes('category_mismatch'), id);
    assert.ok(!row?.flags.includes('matched'), id);
  }
});


test('duplicate orphan ledger references expose every duplicate row', () => {
  const report = buildFinanceReconciliation({
    ...empty,
    transactions: [
      ledger('EXAM:orphan-duplicate', { id: 'fin-a', amount_etb: 50 }),
      ledger('EXAM:orphan-duplicate', { id: 'fin-b', amount_etb: 50 }),
    ],
  });
  const duplicates = report.rows.filter((row) => row.reference === 'EXAM:orphan-duplicate');
  assert.equal(duplicates.length, 2);
  assert.ok(duplicates.every((row) => row.flags.includes('duplicate')));
  assert.ok(duplicates.every((row) => row.flags.includes('orphan_ledger')));
});
