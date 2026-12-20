import assert from 'node:assert/strict';
import test from 'node:test';
import { buildTuitionBackfillPreflight } from './tuitionBackfillPreflight.ts';
import type { StudentTuitionPayment } from './types.ts';

const payment = (overrides: Partial<StudentTuitionPayment> = {}): StudentTuitionPayment => ({
  id: 'pay-1', student_id: 'student-1', student_name: 'Learner', student_phone: '0900',
  amount_etb: 125.5, covered_month: '2026-12', payment_method: 'telebirr',
  reference: 'provider-ref-1', receipt_no: 'R-2026-001', paid_at: '2026-12-18T08:00:00.000Z',
  received_by: 'finance-1', created_at: '2026-12-18T08:01:00.000Z', ...overrides,
});

test('maps a valid legacy payment deterministically without writes', () => {
  const report = buildTuitionBackfillPreflight([payment()], 2);
  assert.equal(report.eligible_count, 1);
  assert.equal(report.blocked_count, 0);
  assert.equal(report.eligible_total_etb, '125.50');
  assert.deepEqual(report.candidates[0], {
    id: 'pay-1', student_id: 'student-1', amount_etb: 125.5, currency: 'ETB',
    payment_method: 'telebirr', provider: null, provider_reference: 'provider-ref-1',
    receipt_number: 'R-2026-001', paid_at: '2026-12-18T08:00:00.000Z',
    status: 'posted', idempotency_key: 'legacy-tuition:pay-1',
    received_by: 'finance-1', created_at: '2026-12-18T08:01:00.000Z',
  });
  assert.equal(report.proof_count_not_mapped, 2);
  assert.equal(report.writes_performed, 0);
});

test('quarantines duplicate IDs, receipts, student-months and provider references', () => {
  const report = buildTuitionBackfillPreflight([
    payment(),
    payment({ id: 'pay-1', receipt_no: 'R-2026-001' }),
  ]);
  assert.equal(report.eligible_count, 0);
  assert.equal(report.blocked_count, 2);
  for (const code of ['duplicate_id', 'duplicate_receipt', 'duplicate_student_period', 'duplicate_provider_reference']) {
    assert.equal(report.issues.filter((issue) => issue.code === code).length, 2);
  }
});

test('rejects malformed values and never infers student identity from name or phone', () => {
  const report = buildTuitionBackfillPreflight([payment({
    student_id: '', amount_etb: 10.001, payment_method: 'crypto' as StudentTuitionPayment['payment_method'],
    receipt_no: '', paid_at: 'not-a-date', received_by: '',
  })]);
  assert.equal(report.eligible_count, 0);
  const codes = report.issues.map((issue) => issue.code);
  assert.ok(codes.includes('missing_student_id'));
  assert.ok(codes.includes('invalid_amount'));
  assert.ok(codes.includes('invalid_payment_method'));
  assert.ok(codes.includes('invalid_receipt'));
  assert.ok(codes.includes('invalid_paid_at'));
  assert.ok(codes.includes('missing_received_by'));
});

test('uses integer cents for exact totals and blocks duplicate external references', () => {
  const report = buildTuitionBackfillPreflight([
    payment({ id: 'a', amount_etb: 0.1, reference: 'REF-X', receipt_no: 'R-A', covered_month: '2026-11' }),
    payment({ id: 'b', amount_etb: 0.2, reference: 'ref-x', receipt_no: 'R-B', covered_month: '2026-10' }),
  ]);
  assert.equal(report.eligible_count, 0);
  assert.equal(report.eligible_total_etb, '0.00');
  assert.equal(report.issues.filter((issue) => issue.code === 'duplicate_provider_reference').length, 2);
});

test('validates covered-month format independently from payment timestamps', () => {
  const valid = buildTuitionBackfillPreflight([payment({ covered_month: '2027-01' })]);
  assert.equal(valid.eligible_count, 1);
  for (const month of ['2027-00', '2027-13', '27-01', '2027-1', '2027-02-extra']) {
    const report = buildTuitionBackfillPreflight([payment({ covered_month: month })]);
    assert.equal(report.eligible_count, 0, month);
    assert.ok(report.issues.some((issue) => issue.code === 'invalid_covered_month'), month);
  }
});
