import assert from 'node:assert/strict';
import test from 'node:test';
import type { PoolClient } from 'pg';
import {
  claimFinanceIdempotency,
  completeFinanceIdempotency,
} from './financeIdempotency.ts';

const hash = 'a'.repeat(64);

function fakeClient(responses: Array<{ rows?: unknown[]; rowCount?: number }>) {
  const calls: Array<{ sql: string; values: unknown[] }> = [];
  const client = {
    query: async (sql: string, values: unknown[] = []) => {
      calls.push({ sql, values });
      const next = responses.shift() ?? { rows: [], rowCount: 0 };
      return { rows: next.rows ?? [], rowCount: next.rowCount ?? 0 };
    },
  } as unknown as PoolClient;
  return { client, calls };
}

test('claims a new operation key on the caller connection', async () => {
  const { client, calls } = fakeClient([{ rows: [{ operation_key: 'tuition:student-1:token-1' }], rowCount: 1 }]);
  assert.deepEqual(await claimFinanceIdempotency(client, {
    operationKey: ' tuition:student-1:token-1 ',
    requestHash: hash,
  }), { status: 'claimed' });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].values, ['tuition:student-1:token-1', hash]);
  assert.match(calls[0].sql, /ON CONFLICT \(operation_key\) DO NOTHING/);
});

test('replays exact stored response for matching completed request', async () => {
  const response = { paymentId: 'payment-1', receiptNumber: 'ALF-TUI-2026-000001' };
  const { client, calls } = fakeClient([
    { rows: [], rowCount: 0 },
    { rows: [{ request_hash: hash, response_json: response, completed_at: '2026-12-18T12:00:00Z' }], rowCount: 1 },
  ]);
  assert.deepEqual(await claimFinanceIdempotency(client, {
    operationKey: 'op-1', requestHash: hash,
  }), { status: 'replayed', response });
  assert.equal(calls.length, 2);
  assert.match(calls[1].sql, /FOR UPDATE/);
});

test('rejects reuse of operation key with different request hash', async () => {
  const { client } = fakeClient([
    { rows: [], rowCount: 0 },
    { rows: [{ request_hash: 'b'.repeat(64), response_json: null, completed_at: null }], rowCount: 1 },
  ]);
  await assert.rejects(claimFinanceIdempotency(client, {
    operationKey: 'op-1', requestHash: hash,
  }), /different request/);
});

test('rejects committed incomplete claims rather than duplicating an operation', async () => {
  const { client } = fakeClient([
    { rows: [], rowCount: 0 },
    { rows: [{ request_hash: hash, response_json: null, completed_at: null }], rowCount: 1 },
  ]);
  await assert.rejects(claimFinanceIdempotency(client, {
    operationKey: 'op-1', requestHash: hash,
  }), /incomplete idempotency claim/);
});

test('validates operation key and SHA-256 hash before querying', async () => {
  const { client, calls } = fakeClient([]);
  await assert.rejects(claimFinanceIdempotency(client, {
    operationKey: ' ', requestHash: hash,
  }), /operation key/);
  await assert.rejects(claimFinanceIdempotency(client, {
    operationKey: 'op-1', requestHash: 'not-a-hash',
  }), /SHA-256/);
  assert.equal(calls.length, 0);
});

test('completes only an uncompleted claim and stores response JSON', async () => {
  const { client, calls } = fakeClient([{ rows: [{ operation_key: 'op-1' }], rowCount: 1 }]);
  await completeFinanceIdempotency(client, ' op-1 ', { paymentId: 'payment-1' });
  assert.deepEqual(calls[0].values, ['op-1', JSON.stringify({ paymentId: 'payment-1' })]);
  assert.match(calls[0].sql, /completed_at IS NULL/);
  assert.match(calls[0].sql, /response_json IS NULL/);
});

test('fails if operation response cannot be stored exactly once', async () => {
  const { client } = fakeClient([{ rows: [], rowCount: 0 }]);
  await assert.rejects(completeFinanceIdempotency(client, 'op-1', { ok: true }), /exactly once/);
});
