import assert from 'node:assert/strict';
import test from 'node:test';
import type { PoolClient } from 'pg';
import type { FinanceTransaction } from '../shared/types.ts';
import { insertOrVerifyFinanceTransaction } from './financeTransactionPosting.ts';

const transaction: FinanceTransaction = {
  id: 'tuition-payment-1',
  type: 'income',
  category: 'Tuition',
  amount_etb: 125.5,
  description: 'Tuition payment',
  payment_method: 'cash',
  reference: 'TUITION:tuition-payment-1',
  occurred_at: '2026-12-18T10:00:00.000Z',
  created_by: 'finance-user',
  created_at: '2026-12-18T10:00:00.000Z',
};

function fakeClient(storedOverrides: Record<string, unknown> = {}) {
  const calls: Array<{ sql: string; values: unknown[] }> = [];
  const stored = {
    external_id: transaction.id,
    type: transaction.type,
    category: transaction.category,
    amount_etb: '125.50',
    description: transaction.description,
    payment_method: transaction.payment_method,
    reference: transaction.reference,
    occurred_at: transaction.occurred_at,
    created_by: transaction.created_by,
    created_at: transaction.created_at,
    ...storedOverrides,
  };
  const client = {
    query: async (sql: string, values: unknown[] = []) => {
      calls.push({ sql, values });
      return sql.trimStart().startsWith('SELECT')
        ? { rows: [stored], rowCount: 1 }
        : { rows: [], rowCount: 0 };
    },
  } as unknown as PoolClient;
  return { client, calls };
}

test('inserts and verifies an identical ledger row on the supplied connection', async () => {
  const { client, calls } = fakeClient();
  await insertOrVerifyFinanceTransaction(client, transaction);
  assert.equal(calls.length, 2);
  assert.match(calls[0].sql, /ON CONFLICT \(external_id\) DO NOTHING/);
  assert.deepEqual(calls[0].values, [
    transaction.id, transaction.type, transaction.category, '125.50',
    transaction.description, transaction.payment_method, transaction.reference,
    transaction.occurred_at, transaction.created_by, transaction.created_at,
  ]);
  assert.match(calls[1].sql, /WHERE external_id = \$1/);
});

test('accepts an identical retry without changing the immutable ledger row', async () => {
  const { client } = fakeClient({ amount_etb: '125.5' });
  await insertOrVerifyFinanceTransaction(client, transaction);
});

test('rejects an existing external ID whose immutable data differs', async () => {
  const { client } = fakeClient({ description: 'Different payment' });
  await assert.rejects(
    insertOrVerifyFinanceTransaction(client, transaction),
    /different immutable data/
  );
});

test('rejects an amount that cannot be represented exactly in cents', async () => {
  const { client, calls } = fakeClient();
  await assert.rejects(
    insertOrVerifyFinanceTransaction(client, { ...transaction, amount_etb: 1.001 }),
    /at most two decimal places/
  );
  assert.equal(calls.length, 0);
});

test('rejects a missing row after insert attempt', async () => {
  const client = {
    query: async (sql: string) => sql.trimStart().startsWith('SELECT')
      ? { rows: [], rowCount: 0 }
      : { rows: [], rowCount: 0 },
  } as unknown as PoolClient;
  await assert.rejects(
    insertOrVerifyFinanceTransaction(client, transaction),
    /could not be verified/
  );
});
