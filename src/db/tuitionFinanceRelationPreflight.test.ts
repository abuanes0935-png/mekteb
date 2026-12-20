import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectTuitionFinanceRelations } from './tuitionFinanceRelationPreflight.ts';

const valid = {
  studentIds: new Set(['stu-1', 'stu-2']),
  charges: [{ id: 'ch-1', student_id: 'stu-1' }],
  payments: [{ id: 'pay-1', student_id: 'stu-1' }],
  allocations: [{ id: 'al-1', payment_id: 'pay-1', charge_id: 'ch-1', student_id: 'stu-1' }],
  proofs: [{ id: 'proof-1', student_id: 'stu-1', payment_id: 'pay-1', status: 'approved', reviewed_by: 'finance-1', reviewed_at: '2026-01-01T00:00:00Z' }],
  adjustments: [{ id: 'adj-1', student_id: 'stu-1', charge_id: 'ch-1' }],
};

test('accepts consistent tuition charge, payment, allocation, proof and adjustment graph', () => {
  const result = inspectTuitionFinanceRelations(valid);
  assert.equal(result.safeToApply, true);
  assert.equal(result.totals.rows, 5);
});

test('detects missing students, orphan payment/charge references and cross-student allocations', () => {
  const result = inspectTuitionFinanceRelations({
    ...valid,
    charges: [{ id: 'ch-1', student_id: 'stu-2' }],
    payments: [{ id: 'pay-1', student_id: 'stu-1' }],
    allocations: [{ id: 'al-1', payment_id: 'missing-payment', charge_id: 'ch-1', student_id: 'stu-1' }],
    proofs: [{ id: 'proof-1', student_id: 'missing-student', payment_id: 'pay-1' }],
    adjustments: [{ id: 'adj-1', student_id: 'stu-1', charge_id: 'missing-charge' }],
  });
  assert.equal(result.safeToApply, false);
  assert.equal(result.totals.missingStudentLinks, 1);
  assert.equal(result.totals.missingPaymentLinks, 1);
  assert.equal(result.totals.missingChargeLinks, 1);
  // One mismatch is the allocation vs charge; another is the proof vs payment.
  assert.equal(result.totals.crossStudentMismatches, 2);
});

test('detects duplicate primary IDs and malformed rows', () => {
  const result = inspectTuitionFinanceRelations({
    ...valid,
    payments: [{ id: 'pay-1', student_id: 'stu-1' }, { id: 'pay-1', student_id: 'stu-1' }, null],
  });
  assert.equal(result.safeToApply, false);
  assert.equal(result.totals.duplicateIds, 1);
  assert.equal(result.totals.invalidRows, 1);
});

test('allows pending proof with null payment but rejects broken non-null proof payment links', () => {
  const pending = inspectTuitionFinanceRelations({
    ...valid,
    proofs: [{ id: 'proof-1', student_id: 'stu-1', payment_id: null, status: 'pending', reviewed_by: null, reviewed_at: null }],
  });
  assert.equal(pending.safeToApply, true);
  const broken = inspectTuitionFinanceRelations({
    ...valid,
    proofs: [{ id: 'proof-1', student_id: 'stu-1', payment_id: 'missing', status: 'approved', reviewed_by: 'finance-1', reviewed_at: '2026-01-01T00:00:00Z' }],
  });
  assert.equal(broken.safeToApply, false);
  assert.equal(broken.totals.missingPaymentLinks, 1);
});

test('does not leak student identifiers, names, phones or provider references', () => {
  const result = inspectTuitionFinanceRelations({
    ...valid,
    studentIds: new Set(['secret-student-id']),
    charges: [{ id: 'private-charge', student_id: 'secret-student-id', student_name: 'Private Name', phone: '555-0100' }],
    payments: [{ id: 'private-payment', student_id: 'secret-student-id', provider_reference: 'private-ref' }],
  });
  const serialized = JSON.stringify(result);
  for (const secret of ['secret-student-id', 'private-charge', 'Private Name', '555-0100', 'private-ref']) {
    assert.equal(serialized.includes(secret), false);
  }
});

test('is deterministic for identical input snapshots', () => {
  assert.deepEqual(inspectTuitionFinanceRelations(valid), inspectTuitionFinanceRelations(valid));
});


test('detects duplicate allocation IDs as primary-key collisions', () => {
  const allocation = { id: 'same-allocation', payment_id: 'pay-1', charge_id: 'ch-1', student_id: 'stu-1' };
  const result = inspectTuitionFinanceRelations({
    ...valid,
    allocations: [allocation, allocation],
  });
  assert.equal(result.safeToApply, false);
  assert.equal(result.totals.duplicateIds, 1);
});


test('rejects approved or rejected proof rows with inconsistent review metadata', () => {
  const result = inspectTuitionFinanceRelations({
    ...valid,
    proofs: [{ id: 'proof-1', student_id: 'stu-1', payment_id: null, status: 'approved', reviewed_by: null, reviewed_at: null }],
  });
  assert.equal(result.safeToApply, false);
  assert.equal(result.checks.find((item) => item.name === 'proofs')?.invalidRows, 1);
});
