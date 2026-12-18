import assert from 'node:assert/strict';
import test from 'node:test';
import type { PoolClient } from 'pg';
import { allocateFinanceReceiptSequence } from './financeReceiptSequence.ts';

function fakeClient(sequence: string | undefined) {
  const calls: Array<{ sql: string; values: unknown[] }> = [];
  const client = {
    query: async (sql: string, values: unknown[] = []) => {
      calls.push({ sql, values });
      return { rows: sequence === undefined ? [] : [{ sequence }], rowCount: sequence === undefined ? 0 : 1 };
    },
  } as unknown as PoolClient;
  return { client, calls };
}

test('allocates and returns the database sequence as an exact string', async () => {
  const { client, calls } = fakeClient('9007199254740993');
  const sequence = await allocateFinanceReceiptSequence(client, 'ALF-TUI-2026');
  assert.equal(sequence, '9007199254740993');
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].values, ['ALF-TUI-2026']);
  assert.match(calls[0].sql, /ON CONFLICT \(scope_key\) DO UPDATE/);
  assert.match(calls[0].sql, /RETURNING last_number::text AS sequence/);
});

test('rejects an invalid scope without issuing SQL', async () => {
  const { client, calls } = fakeClient('1');
  await assert.rejects(allocateFinanceReceiptSequence(client, '   '), /scope/);
  await assert.rejects(allocateFinanceReceiptSequence(client, 'x'.repeat(129)), /scope/);
  assert.equal(calls.length, 0);
});

test('rejects a missing or malformed returned sequence', async () => {
  const missing = fakeClient(undefined);
  await assert.rejects(allocateFinanceReceiptSequence(missing.client, 'ALF-TUI-2026'), /could not be verified/);
  const malformed = fakeClient('0');
  await assert.rejects(allocateFinanceReceiptSequence(malformed.client, 'ALF-TUI-2026'), /could not be verified/);
});
