import assert from 'node:assert/strict';
import test from 'node:test';
import { buildFinanceLedgerParityReport } from './financeLedgerParity.ts';
import type { FinanceTransaction } from './types.ts';

function transaction(id: string, overrides: Partial<FinanceTransaction> = {}): FinanceTransaction {
  return {
    id,
    type: 'income',
    category: 'Student tuition',
    amount_etb: 125,
    description: 'Tuition payment',
    payment_method: 'cash',
    reference: `TUITION:${id}`,
    occurred_at: '2026-12-20T08:00:00.000Z',
    created_by: 'finance-user',
    created_at: '2026-12-20T08:01:00.000Z',
    ...overrides,
  };
}

test('matches identical ledger transactions by immutable ID', () => {
  const report = buildFinanceLedgerParityReport({
    jsonTransactions: [transaction('tx-1')],
    sqlTransactions: [transaction('tx-1')],
  });
  assert.equal(report.matched, 1);
  assert.deepEqual(report.rows[0].flags, ['matched']);
});

test('normalizes equivalent timestamp representations', () => {
  const report = buildFinanceLedgerParityReport({
    jsonTransactions: [transaction('tx-1')],
    sqlTransactions: [transaction('tx-1', {
      occurred_at: '2026-12-20 08:00:00+00',
      created_at: '2026-12-20 08:01:00+00',
    })],
  });
  assert.deepEqual(report.rows[0].flags, ['matched']);
});

test('reports JSON-only and SQL-only rows without guessing a match', () => {
  const report = buildFinanceLedgerParityReport({
    jsonTransactions: [transaction('json-only')],
    sqlTransactions: [transaction('sql-only')],
  });
  assert.deepEqual(report.rows.map((row) => row.flags), [['json_only'], ['sql_only']]);
  assert.equal(report.discrepancies, 2);
});

test('reports each immutable field mismatch independently', () => {
  const report = buildFinanceLedgerParityReport({
    jsonTransactions: [transaction('tx-1')],
    sqlTransactions: [transaction('tx-1', {
      type: 'expense',
      category: 'Payroll',
      amount_etb: 126,
      description: 'Changed description',
      payment_method: 'bank',
      reference: 'PAYROLL:other',
      occurred_at: '2026-12-21T08:00:00.000Z',
      created_by: 'other-user',
      created_at: '2026-12-21T08:01:00.000Z',
    })],
  });
  assert.deepEqual(report.rows[0].flags, [
    'type_mismatch', 'category_mismatch', 'amount_mismatch',
    'description_mismatch', 'payment_method_mismatch', 'reference_mismatch',
    'occurred_at_mismatch', 'created_by_mismatch', 'created_at_mismatch',
  ]);
});

test('flags duplicate IDs on either side and does not call them matched', () => {
  const row = transaction('tx-1');
  const report = buildFinanceLedgerParityReport({
    jsonTransactions: [row, { ...row, description: 'duplicate' }],
    sqlTransactions: [row],
  });
  // Duplicate IDs make row-level field comparison ambiguous; report the duplicate only.
  assert.deepEqual(report.rows[0].flags, ['duplicate_id']);
  assert.equal(report.rows[0].json_count, 2);
  assert.equal(report.rows[0].sql_count, 1);
  assert.equal(report.matched, 0);
});

test('rejects unsafe or sub-cent amounts as a mismatch', () => {
  const report = buildFinanceLedgerParityReport({
    jsonTransactions: [transaction('tx-1', { amount_etb: 1.001 })],
    sqlTransactions: [transaction('tx-1', { amount_etb: 1.001 })],
  });
  assert.deepEqual(report.rows[0].flags, ['amount_mismatch']);
});
