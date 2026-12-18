import assert from 'node:assert/strict';
import test from 'node:test';
import type { PoolClient } from 'pg';
import {
  finalizeTuitionProofReview,
  lockTuitionPaymentProof,
} from './tuitionPaymentProofReview.ts';

function fakeClient(rows: unknown[] = [], rowCount = rows.length) {
  const calls: Array<{ sql: string; values: unknown[] }> = [];
  const client = {
    query: async (sql: string, values: unknown[] = []) => {
      calls.push({ sql, values });
      return { rows, rowCount };
    },
  } as unknown as PoolClient;
  return { client, calls };
}

test('locks proof row on the caller transaction connection', async () => {
  const proof = {
    id: 'proof-1',
    student_id: 'student-1',
    billing_period: '2026-12',
    amount: '250.00',
    currency: 'ETB',
    payment_method: 'telebirr',
    provider: 'Telebirr',
    provider_reference: 'ref-1',
    paid_at: '2026-12-18T10:00:00Z',
    private_file_key: 'private/proof-1',
    status: 'pending',
    review_note: null,
    reviewed_by: null,
    reviewed_at: null,
    payment_id: null,
  };
  const { client, calls } = fakeClient([proof]);
  assert.deepEqual(await lockTuitionPaymentProof(client, ' proof-1 '), proof);
  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /billing_period/);
  assert.deepEqual(calls[0].values, ['proof-1']);
  assert.match(calls[0].sql, /WHERE id = \$1\s+FOR UPDATE/);
});

test('returns null when proof does not exist', async () => {
  const { client } = fakeClient([]);
  assert.equal(await lockTuitionPaymentProof(client, 'missing'), null);
});

test('rejects invalid proof IDs before querying', async () => {
  const { client, calls } = fakeClient([]);
  await assert.rejects(lockTuitionPaymentProof(client, '  '), /proof ID/);
  await assert.rejects(lockTuitionPaymentProof(client, 'x'.repeat(129)), /proof ID/);
  assert.equal(calls.length, 0);
});

test('conditionally approves only a still-pending proof and links payment', async () => {
  const { client, calls } = fakeClient([{ id: 'proof-1' }], 1);
  assert.equal(await finalizeTuitionProofReview(client, {
    proofId: 'proof-1',
    reviewerId: 'finance-1',
    decision: 'approved',
    paymentId: 'payment-1',
    reviewNote: 'Verified',
  }), true);
  assert.deepEqual(calls[0].values, ['proof-1', 'approved', 'finance-1', 'Verified', 'payment-1']);
  assert.match(calls[0].sql, /status = 'pending'/);
  assert.match(calls[0].sql, /payment_id IS NULL/);
  assert.match(calls[0].sql, /RETURNING id/);
});

test('rejection never links a payment', async () => {
  const { client, calls } = fakeClient([{ id: 'proof-1' }], 1);
  assert.equal(await finalizeTuitionProofReview(client, {
    proofId: 'proof-1',
    reviewerId: 'finance-1',
    decision: 'rejected',
  }), true);
  assert.equal(calls[0].values[1], 'rejected');
  assert.equal(calls[0].values[4], null);
});

test('reports stale or concurrently finalized proof without a second update', async () => {
  const { client } = fakeClient([], 0);
  assert.equal(await finalizeTuitionProofReview(client, {
    proofId: 'proof-1',
    reviewerId: 'finance-2',
    decision: 'approved',
    paymentId: 'payment-2',
  }), false);
});

test('enforces approval and rejection linkage invariants', async () => {
  const { client, calls } = fakeClient([]);
  await assert.rejects(finalizeTuitionProofReview(client, {
    proofId: 'proof-1',
    reviewerId: 'finance-1',
    decision: 'approved',
  }), /must be linked/);
  await assert.rejects(finalizeTuitionProofReview(client, {
    proofId: 'proof-1',
    reviewerId: 'finance-1',
    decision: 'rejected',
    paymentId: 'payment-1',
  }), /cannot be linked/);
  assert.equal(calls.length, 0);
});
