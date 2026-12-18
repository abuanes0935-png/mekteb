import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import type { PoolClient } from 'pg';
import { reviewTuitionPaymentProof } from './tuitionProofReviewService.ts';

const proof = {
  id: 'proof-1',
  student_id: 'student-1',
  amount: '100.00',
  currency: 'ETB',
  payment_method: 'bank' as const,
  provider: 'Example Bank',
  provider_reference: 'BANK-REF-1',
  paid_at: new Date('2026-12-18T10:00:00.000Z'),
  private_file_key: 'private/proof-1',
  status: 'pending' as const,
  review_note: null,
  reviewed_by: null,
  reviewed_at: null,
  payment_id: null,
};

class FakeClient {
  calls: Array<{ sql: string; values: unknown[] }> = [];
  ledger: Record<string, unknown> | null = null;
  proofRow = { ...proof };
  adjustmentCount = 0;
  duplicateReference = false;
  chargeStudentId = 'student-1';
  chargeAmount = '100.00';
  allocated = '0.00';
  replayResponse: Record<string, unknown> | null = null;

  async query(sql: string, values: unknown[] = []) {
    this.calls.push({ sql, values });
    if (sql.includes('SELECT a.id')) {
      return { rows: [{ id: 'finance-1', is_active: true, role: 'finance' }], rowCount: 1 };
    }
    if (sql.includes('INSERT INTO finance_idempotency_keys')) {
      return this.replayResponse
        ? { rows: [], rowCount: 0 }
        : { rows: [{ operation_key: values[0] }], rowCount: 1 };
    }
    if (sql.includes('SELECT request_hash, response_json, completed_at')) {
      return {
        rows: [{
          request_hash: values[0] === 'tuition-proof-review:proof-1' ? 'wrong' : 'wrong',
          response_json: this.replayResponse,
          completed_at: new Date(),
        }],
        rowCount: 1,
      };
    }
    if (sql.includes('FROM tuition_payment_proofs') && sql.includes('FOR UPDATE')) {
      return { rows: [this.proofRow], rowCount: 1 };
    }
    if (sql.includes('FROM tuition_charges') && sql.includes('FOR UPDATE')) {
      return {
        rows: [{
          id: 'charge-1',
          student_id: this.chargeStudentId,
          amount_due: this.chargeAmount,
          status: 'open',
        }],
        rowCount: 1,
      };
    }
    if (sql.includes('SUM(a.allocated_amount)')) {
      return { rows: [{ allocated: this.allocated }], rowCount: 1 };
    }
    if (sql.includes('SELECT EXISTS')) {
      return { rows: [{ duplicate: this.duplicateReference }], rowCount: 1 };
    }
    if (sql.includes('COUNT(*)::int AS adjustment_count')) {
      return { rows: [{ adjustment_count: this.adjustmentCount }], rowCount: 1 };
    }
    if (sql.includes('INSERT INTO finance_receipt_sequences')) {
      return { rows: [{ sequence: '1' }], rowCount: 1 };
    }
    if (sql.includes('INSERT INTO finance_transactions')) {
      this.ledger = {
        external_id: values[0],
        type: values[1],
        category: values[2],
        amount_etb: values[3],
        description: values[4],
        payment_method: values[5],
        reference: values[6],
        occurred_at: values[7],
        created_by: values[8],
        created_at: values[9],
      };
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('FROM finance_transactions')) {
      return { rows: this.ledger ? [this.ledger] : [], rowCount: this.ledger ? 1 : 0 };
    }
    if (sql.includes('UPDATE tuition_payment_proofs')) {
      return { rows: [{ id: values[0] }], rowCount: 1 };
    }
    if (sql.includes('UPDATE finance_idempotency_keys')) {
      return { rows: [{ operation_key: values[0] }], rowCount: 1 };
    }
    return { rows: [], rowCount: 1 };
  }
}

const asClient = (fake: FakeClient) => fake as unknown as PoolClient;

test('approves a pending proof atomically across payment, allocations, ledger, audit and proof link', async () => {
  const fake = new FakeClient();
  const result = await reviewTuitionPaymentProof(asClient(fake), {
    proofId: 'proof-1',
    reviewerId: 'finance-1',
    decision: 'approved',
    receiptYear: '2026',
    allocations: [{ chargeId: 'charge-1', amount: '100.00' }],
    reviewNote: 'Verified',
  });

  assert.equal(result.status, 'approved');
  if (result.status !== 'approved') return;
  assert.equal(result.amount, '100.00');
  assert.equal(result.receiptNumber, 'ALF-TUI-2026-000001');
  assert.ok(fake.calls.some((call) => call.sql.includes('FOR UPDATE')));
  assert.ok(fake.calls.some((call) => call.sql.includes('INSERT INTO tuition_payments')));
  assert.ok(fake.calls.some((call) => call.sql.includes('INSERT INTO tuition_payment_allocations')));
  assert.ok(fake.calls.some((call) => call.sql.includes('UPDATE tuition_charges')));
  assert.ok(fake.calls.some((call) => call.sql.includes('INSERT INTO finance_transactions')));
  assert.equal(fake.calls.filter((call) => call.sql.includes('INSERT INTO tuition_payment_audit_events')).length, 2);
  assert.ok(fake.calls.some((call) => call.sql.includes('UPDATE tuition_payment_proofs')));
  assert.ok(fake.calls.some((call) => call.sql.includes('UPDATE finance_idempotency_keys')));
  assert.equal(fake.calls.some((call) => /\b(COMMIT|ROLLBACK)\b/.test(call.sql)), false);
});

test('rejects a proof without creating a payment and records the rejection audit', async () => {
  const fake = new FakeClient();
  const result = await reviewTuitionPaymentProof(asClient(fake), {
    proofId: 'proof-1',
    reviewerId: 'finance-1',
    decision: 'rejected',
    reviewNote: 'Receipt is unreadable',
  });
  assert.deepEqual(result, { status: 'rejected', proofId: 'proof-1' });
  assert.equal(fake.calls.some((call) => call.sql.includes('INSERT INTO tuition_payments')), false);
  assert.equal(fake.calls.filter((call) => call.sql.includes('INSERT INTO tuition_payment_audit_events')).length, 1);
  assert.ok(fake.calls.some((call) => call.sql.includes('UPDATE tuition_payment_proofs')));
});

test('replays a completed idempotent review without locking or rewriting the proof', async () => {
  const fake = new FakeClient();
  fake.replayResponse = {
    status: 'approved',
    proofId: 'proof-1',
    paymentId: 'payment-1',
    receiptNumber: 'ALF-TUI-2026-000001',
    amount: '100.00',
  };
  const expectedHash = createHash('sha256').update(JSON.stringify({
    proofId: 'proof-1',
    reviewerId: 'finance-1',
    decision: 'approved',
    reviewNote: null,
    receiptYear: '2026',
    allocations: [{ chargeId: 'charge-1', amount: '100.00' }],
  }), 'utf8').digest('hex');
  fake.query = async (sql: string, values: unknown[] = []) => {
    fake.calls.push({ sql, values });
    if (sql.includes('SELECT a.id')) return { rows: [{ id: 'finance-1', is_active: true, role: 'finance' }], rowCount: 1 };
    if (sql.includes('INSERT INTO finance_idempotency_keys')) return { rows: [], rowCount: 0 };
    if (sql.includes('SELECT request_hash, response_json, completed_at')) {
      return { rows: [{
        request_hash: expectedHash,
        response_json: fake.replayResponse,
        completed_at: new Date(),
      }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  };

  const result = await reviewTuitionPaymentProof(asClient(fake), {
    proofId: 'proof-1',
    reviewerId: 'finance-1',
    decision: 'approved',
    receiptYear: '2026',
    allocations: [{ chargeId: 'charge-1', amount: '100.00' }],
  });
  assert.deepEqual(result, { status: 'replayed', response: fake.replayResponse });
  assert.equal(fake.calls.some((call) => call.sql.includes('FROM tuition_payment_proofs')), false);
});

test('blocks allocations to another student and charges with unresolved adjustments', async () => {
  const mismatch = new FakeClient();
  mismatch.chargeStudentId = 'student-2';
  await assert.rejects(() => reviewTuitionPaymentProof(asClient(mismatch), {
    proofId: 'proof-1', reviewerId: 'finance-1', decision: 'approved',
    receiptYear: '2026', allocations: [{ chargeId: 'charge-1', amount: '100.00' }],
  }), /TUITION_CHARGE_STUDENT_MISMATCH/);

  const adjusted = new FakeClient();
  adjusted.adjustmentCount = 1;
  await assert.rejects(() => reviewTuitionPaymentProof(asClient(adjusted), {
    proofId: 'proof-1', reviewerId: 'finance-1', decision: 'approved',
    receiptYear: '2026', allocations: [{ chargeId: 'charge-1', amount: '100.00' }],
  }), /TUITION_CHARGE_ADJUSTMENT_POLICY_REQUIRED/);
});

test('rejects invalid receipt years, malformed allocation entries and unsafe ledger amounts before writes', async () => {
  const noReceiptYear = new FakeClient();
  await assert.rejects(() => reviewTuitionPaymentProof(asClient(noReceiptYear), {
    proofId: 'proof-1', reviewerId: 'finance-1', decision: 'approved',
    allocations: [{ chargeId: 'charge-1', amount: '100.00' }],
  }), /receipt year/);
  assert.equal(noReceiptYear.calls.length, 0);

  const malformed = new FakeClient();
  await assert.rejects(() => reviewTuitionPaymentProof(asClient(malformed), {
    proofId: 'proof-1', reviewerId: 'finance-1', decision: 'approved',
    receiptYear: '2026', allocations: [null as unknown as { chargeId: string; amount: string }],
  }), /allocation/);
  assert.equal(malformed.calls.length, 0);

  const unsafe = new FakeClient();
  const huge = '9999999999999999.99';
  unsafe.proofRow.amount = huge;
  unsafe.chargeAmount = huge;
  await assert.rejects(() => reviewTuitionPaymentProof(asClient(unsafe), {
    proofId: 'proof-1', reviewerId: 'finance-1', decision: 'approved',
    receiptYear: '2026', allocations: [{ chargeId: 'charge-1', amount: huge }],
  }), /TUITION_AMOUNT_EXCEEDS_SAFE_LEDGER_PRECISION/);
  assert.equal(unsafe.calls.some((call) => call.sql.includes('INSERT INTO tuition_payments')), false);
});

test('requires an active SQL Finance/Admin/Owner reviewer before claiming an operation', async () => {
  const fake = new FakeClient();
  fake.query = async (sql: string, values: unknown[] = []) => {
    fake.calls.push({ sql, values });
    if (sql.includes('SELECT a.id')) return { rows: [{ id: 'finance-1', is_active: false, role: 'finance' }], rowCount: 1 };
    return { rows: [], rowCount: 1 };
  };
  await assert.rejects(() => reviewTuitionPaymentProof(asClient(fake), {
    proofId: 'proof-1', reviewerId: 'finance-1', decision: 'rejected',
  }), /TUITION_PROOF_REVIEW_FORBIDDEN/);
  assert.equal(fake.calls.some((call) => call.sql.includes('INSERT INTO finance_idempotency_keys')), false);
});

test('preserves one full monthly charge per proof and blocks partial or multi-charge allocations', async () => {
  const multiple = new FakeClient();
  await assert.rejects(() => reviewTuitionPaymentProof(asClient(multiple), {
    proofId: 'proof-1', reviewerId: 'finance-1', decision: 'approved',
    receiptYear: '2026',
    allocations: [
      { chargeId: 'charge-1', amount: '50.00' },
      { chargeId: 'charge-2', amount: '50.00' },
    ],
  }), /CURRENT_TUITION_POLICY_REQUIRES_ONE_MONTHLY_CHARGE/);
  assert.equal(multiple.calls.length, 1); // Only the reviewer row lock occurs.

  const partial = new FakeClient();
  partial.allocated = '50.00';
  await assert.rejects(() => reviewTuitionPaymentProof(asClient(partial), {
    proofId: 'proof-1', reviewerId: 'finance-1', decision: 'approved',
    receiptYear: '2026',
    allocations: [{ chargeId: 'charge-1', amount: '100.00' }],
  }), /CURRENT_TUITION_POLICY_REQUIRES_FULL_MONTHLY_CHARGE/);
  assert.equal(partial.calls.some((call) => call.sql.includes('INSERT INTO tuition_payments')), false);
});

test('serializes and rejects duplicate normalized transfer references', async () => {
  const fake = new FakeClient();
  fake.duplicateReference = true;
  await assert.rejects(() => reviewTuitionPaymentProof(asClient(fake), {
    proofId: 'proof-1', reviewerId: 'finance-1', decision: 'approved',
    receiptYear: '2026', allocations: [{ chargeId: 'charge-1', amount: '100.00' }],
  }), /DUPLICATE_PAYMENT_REFERENCE/);
  assert.ok(fake.calls.some((call) => call.sql.includes('pg_advisory_xact_lock')));
  assert.equal(fake.calls.some((call) => call.sql.includes('INSERT INTO tuition_payments')), false);
});
