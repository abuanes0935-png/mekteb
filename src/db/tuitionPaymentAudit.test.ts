import assert from 'node:assert/strict';
import test from 'node:test';
import type { PoolClient } from 'pg';
import { appendTuitionPaymentAuditEvent } from './tuitionPaymentAudit.ts';

function fakeClient() {
  const calls: Array<{ sql: string; values: unknown[] }> = [];
  const client = {
    query: async (sql: string, values: unknown[] = []) => {
      calls.push({ sql, values });
      return { rows: [], rowCount: 1 };
    },
  } as unknown as PoolClient;
  return { client, calls };
}

test('appends audit event using caller transaction client', async () => {
  const { client, calls } = fakeClient();
  await appendTuitionPaymentAuditEvent(client, {
    id: 'audit-1',
    actorId: 'finance-1',
    action: 'proof_approved',
    entityType: 'proof',
    entityId: 'proof-1',
    relatedPaymentId: 'payment-1',
    relatedProofId: 'proof-1',
    metadata: { source: 'manual_review', amountEtb: '250.00' },
  });
  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /INSERT INTO tuition_payment_audit_events/);
  assert.deepEqual(calls[0].values, [
    'audit-1', 'finance-1', 'proof_approved', 'proof', 'proof-1',
    'payment-1', 'proof-1',
    JSON.stringify({ source: 'manual_review', amountEtb: '250.00' }),
  ]);
});

test('normalizes optional related IDs to null and metadata to empty object', async () => {
  const { client, calls } = fakeClient();
  await appendTuitionPaymentAuditEvent(client, {
    id: 'audit-2',
    actorId: 'finance-1',
    action: 'proof_rejected',
    entityType: 'proof',
    entityId: 'proof-2',
  });
  assert.equal(calls[0].values[5], null);
  assert.equal(calls[0].values[6], null);
  assert.equal(calls[0].values[7], '{}');
});

test('rejects invalid IDs and non-object metadata before querying', async () => {
  const { client, calls } = fakeClient();
  await assert.rejects(appendTuitionPaymentAuditEvent(client, {
    id: ' ', actorId: 'finance-1', action: 'proof_rejected',
    entityType: 'proof', entityId: 'proof-1',
  }), /event ID/);
  await assert.rejects(appendTuitionPaymentAuditEvent(client, {
    id: 'audit-3', actorId: 'finance-1', action: 'proof_rejected',
    entityType: 'proof', entityId: 'proof-1', metadata: [] as unknown as Record<string, unknown>,
  }), /JSON object/);
  assert.equal(calls.length, 0);
});
