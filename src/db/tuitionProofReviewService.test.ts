import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import type { PoolClient } from 'pg';
import { reviewTuitionPaymentProof } from './tuitionProofReviewService.ts';

const proof = {
  id: 'proof-1',
  student_id: 'student-1',
  billing_period: '2026-12',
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
  chargeStudentId = 'student-1';
  chargeBillingPeriod = '2026-12';
  chargeAmount = '100.00';
  chargeStatus = 'open';
  allocated = '0.00';
  duplicateReference = false;
  chargeRows: Array<{ id: string; student_id: string; billing_period: string; amount_due: string; status: string }> | null = null;
  replayResponse: Record<string, unknown> | null = null;
  replayRequestHash: string | null = null;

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
          request_hash: this.replayRequestHash,
          response_json: this.replayResponse,
          completed_at: new Date(),
        }],
        rowCount: 1,
      };
    }
    if (sql.includes('FROM tuition_payment_proofs') && sql.includes('FOR UPDATE')) {
      return { rows: [this.proofRow], rowCount: 1 };
    }
    if (sql.includes('SELECT pg_advisory_xact_lock')) {
      return { rows: [{ pg_advisory_xact_lock: null }], rowCount: 1 };
    }
    if (sql.includes('SELECT EXISTS')) {
      return { rows: [{ duplicate: this.duplicateReference }], rowCount: 1 };
    }
    if (sql.includes('FROM tuition_charges') && sql.includes('FOR UPDATE')) {
      const rows = this.chargeRows ?? [{
        id: 'charge-1',
        student_id: this.chargeStudentId,
        billing_period: this.chargeBillingPeriod,
        amount_due: this.chargeAmount,
        status: this.chargeStatus,
      }];
      return { rows, rowCount: rows.length };
    }
    if (sql.includes('SUM(a.allocated_amount)')) {
      return { rows: [{ allocated: this.allocated }], rowCount: 1 };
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

test('approves a pending proof atomically against its one monthly charge', async () => {
  const fake = new FakeClient();
  const result = await reviewTuitionPaymentProof(asClient(fake), {
    proofId: 'proof-1',
    reviewerId: 'finance-1',
    decision: 'approved',
    receiptYear: '2026',
    reviewNote: 'Verified',
  });

  assert.equal(result.status, 'approved');
  if (result.status !== 'approved') return;
  assert.equal(result.amount, '100.00');
  assert.equal(result.receiptNumber, 'ALF-TUI-2026-000001');
  assert.ok(fake.calls.some((call) => call.sql.includes('FOR UPDATE')));
  assert.ok(fake.calls.some((call) => call.sql.includes('billing_period = $2')));
  assert.ok(fake.calls.some((call) => call.sql.includes('INSERT INTO tuition_payments')));
  assert.ok(fake.calls.some((call) => call.sql.includes('INSERT INTO tuition_payment_allocations')));
  assert.ok(fake.calls.some((call) => call.sql.includes("SET status = 'paid'")));
  assert.ok(fake.calls.some((call) => call.sql.includes('INSERT INTO finance_transactions')));
  const ledgerInsert = fake.calls.find((call) => call.sql.includes('INSERT INTO finance_transactions'));
  assert.equal(ledgerInsert?.values[6], `TUITION:${result.paymentId}`);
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
  fake.replayRequestHash = createHash('sha256').update(JSON.stringify({
    proofId: 'proof-1',
    reviewerId: 'finance-1',
    decision: 'approved',
    reviewNote: null,
    receiptYear: '2026',
  }), 'utf8').digest('hex');

  const result = await reviewTuitionPaymentProof(asClient(fake), {
    proofId: 'proof-1',
    reviewerId: 'finance-1',
    decision: 'approved',
    receiptYear: '2026',
  });
  assert.deepEqual(result, { status: 'replayed', response: fake.replayResponse });
  assert.equal(fake.calls.some((call) => call.sql.includes('FROM tuition_payment_proofs')), false);
});

test('serializes and rejects duplicate normalized transfer references', async () => {
  const fake = new FakeClient();
  fake.duplicateReference = true;
  await assert.rejects(() => reviewTuitionPaymentProof(asClient(fake), {
    proofId: 'proof-1', reviewerId: 'finance-1', decision: 'approved', receiptYear: '2026',
  }), /DUPLICATE_PAYMENT_REFERENCE/);
  assert.ok(fake.calls.some((call) => call.sql.includes('pg_advisory_xact_lock')));
  assert.equal(fake.calls.some((call) => call.sql.includes('INSERT INTO tuition_payments')), false);
});

test('blocks cross-student charges and charges with unresolved adjustments', async () => {
  const mismatch = new FakeClient();
  mismatch.chargeStudentId = 'student-2';
  await assert.rejects(() => reviewTuitionPaymentProof(asClient(mismatch), {
    proofId: 'proof-1', reviewerId: 'finance-1', decision: 'approved', receiptYear: '2026',
  }), /TUITION_CHARGE_STUDENT_MONTH_MISMATCH/);

  const adjusted = new FakeClient();
  adjusted.adjustmentCount = 1;
  await assert.rejects(() => reviewTuitionPaymentProof(asClient(adjusted), {
    proofId: 'proof-1', reviewerId: 'finance-1', decision: 'approved', receiptYear: '2026',
  }), /TUITION_CHARGE_ADJUSTMENT_POLICY_REQUIRED/);
});

test('requires the exact full monthly charge and blocks previously paid charges', async () => {
  const partial = new FakeClient();
  partial.proofRow.amount = '50.00';
  await assert.rejects(() => reviewTuitionPaymentProof(asClient(partial), {
    proofId: 'proof-1', reviewerId: 'finance-1', decision: 'approved', receiptYear: '2026',
  }), /CURRENT_TUITION_POLICY_REQUIRES_FULL_MONTHLY_CHARGE/);

  const alreadyPaid = new FakeClient();
  alreadyPaid.allocated = '50.00';
  await assert.rejects(() => reviewTuitionPaymentProof(asClient(alreadyPaid), {
    proofId: 'proof-1', reviewerId: 'finance-1', decision: 'approved', receiptYear: '2026',
  }), /CURRENT_TUITION_POLICY_REQUIRES_FULL_MONTHLY_CHARGE/);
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

test('requires receipt year to match the proof payment timestamp in UTC', async () => {
  const fake = new FakeClient();
  await assert.rejects(() => reviewTuitionPaymentProof(asClient(fake), {
    proofId: 'proof-1', reviewerId: 'finance-1', decision: 'approved', receiptYear: '2025',
  }), /TUITION_RECEIPT_YEAR_MISMATCH/);
  assert.equal(fake.calls.some((call) => call.sql.includes('INSERT INTO tuition_payments')), false);
});

test('rejects invalid receipt year and unsafe ledger amounts before posting', async () => {
  const noReceiptYear = new FakeClient();
  await assert.rejects(() => reviewTuitionPaymentProof(asClient(noReceiptYear), {
    proofId: 'proof-1', reviewerId: 'finance-1', decision: 'approved',
  }), /receipt year/);
  assert.equal(noReceiptYear.calls.length, 0);

  const unsafe = new FakeClient();
  const huge = '9999999999999999.99';
  unsafe.proofRow.amount = huge;
  unsafe.chargeAmount = huge;
  await assert.rejects(() => reviewTuitionPaymentProof(asClient(unsafe), {
    proofId: 'proof-1', reviewerId: 'finance-1', decision: 'approved', receiptYear: '2026',
  }), /TUITION_AMOUNT_EXCEEDS_SAFE_LEDGER_PRECISION/);
  assert.equal(unsafe.calls.some((call) => call.sql.includes('INSERT INTO tuition_payments')), false);

  const centLoss = new FakeClient();
  centLoss.proofRow.amount = '90071992547409.90';
  centLoss.chargeAmount = '90071992547409.90';
  await assert.rejects(() => reviewTuitionPaymentProof(asClient(centLoss), {
    proofId: 'proof-1', reviewerId: 'finance-1', decision: 'approved', receiptYear: '2026',
  }), /TUITION_AMOUNT_EXCEEDS_SAFE_LEDGER_PRECISION/);
  assert.equal(centLoss.calls.some((call) => call.sql.includes('INSERT INTO tuition_payments')), false);
});
