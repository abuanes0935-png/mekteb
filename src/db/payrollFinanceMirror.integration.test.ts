import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import type { PayrollRun, FinanceTransaction } from '../shared/types.ts';
import { pool } from './index.ts';
import { upsertSqlPayrollRunAndLedgerInTransaction } from './financeStore.ts';
import { claimFinanceIdempotency, completeFinanceIdempotency } from './financeIdempotency.ts';

const hasDatabase = Boolean(
  process.env['SQL_HOST'] &&
  (process.env['SQL_ADMIN_USER'] || process.env['SQL_USER']) &&
  (process.env['SQL_ADMIN_PASSWORD'] || process.env['SQL_PASSWORD']) &&
  process.env['SQL_DB_NAME']
);

after(async () => {
  if (hasDatabase) await pool.end();
});

test('payroll run and aggregate ledger mirror commit or roll back together', { skip: !hasDatabase }, async () => {
  const client = await pool.connect();
  try {
    await client.query(`CREATE TEMP TABLE finance_payroll_runs (
      id BIGSERIAL PRIMARY KEY, external_id TEXT NOT NULL UNIQUE, month TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL, prepared_by TEXT NOT NULL, prepared_at TEXT NOT NULL,
      approved_by TEXT, approved_at TEXT, paid_by TEXT, paid_at TEXT,
      lines_json TEXT NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
    await client.query(`CREATE TEMP TABLE finance_transactions (
      id BIGSERIAL PRIMARY KEY, external_id TEXT NOT NULL UNIQUE, type TEXT NOT NULL,
      category TEXT NOT NULL, amount_etb NUMERIC(14,2) NOT NULL, description TEXT NOT NULL,
      payment_method TEXT NOT NULL, reference TEXT, occurred_at TEXT NOT NULL,
      created_by TEXT NOT NULL, created_at TEXT NOT NULL
    )`);

    const run: PayrollRun = {
      id: 'integration-run-a', month: '2026-12', status: 'paid',
      prepared_by: 'admin', prepared_at: '2026-12-01T08:00:00.000Z',
      approved_by: 'owner', approved_at: '2026-12-01T09:00:00.000Z',
      paid_by: 'finance', paid_at: '2026-12-02T10:00:00.000Z',
      lines: [{ user_id: 'staff-a', base: 1000, bonuses: 0, deductions: 0, net: 1000,
        paid: true, paid_at: '2026-12-02T10:00:00.000Z' }],
    };
    const ledger: FinanceTransaction = {
      id: 'integration-ledger-a', type: 'expense', category: 'Payroll',
      amount_etb: 1000, description: 'Payroll payment — 2026-12',
      payment_method: 'other', reference: 'PAYROLL:integration-run-a',
      occurred_at: '2026-12-02T10:00:00.000Z', created_by: 'finance',
      created_at: '2026-12-02T10:00:00.000Z',
    };

    await client.query('BEGIN');
    await assert.rejects(
      () => upsertSqlPayrollRunAndLedgerInTransaction(client, run),
      /positive total requires its aggregate ledger transaction/
    );
    await client.query('ROLLBACK');

    await client.query('BEGIN');
    await assert.rejects(
      () => upsertSqlPayrollRunAndLedgerInTransaction(client, run, { ...ledger, amount_etb: 999.99 }),
      /exactly match the paid run net total/
    );
    await client.query('ROLLBACK');

    const zeroTotalRun: PayrollRun = {
      ...run, id: 'integration-run-zero', month: '2026-11',
      lines: [{ user_id: 'staff-zero', base: 0, bonuses: 0, deductions: 0,
        net: 0, paid: true, paid_at: run.paid_at }],
    };
    await client.query('BEGIN');
    await upsertSqlPayrollRunAndLedgerInTransaction(client, zeroTotalRun);
    await client.query('COMMIT');

    await client.query('BEGIN');
    await upsertSqlPayrollRunAndLedgerInTransaction(client, run, ledger);
    await client.query('COMMIT');

    await client.query('BEGIN');
    await upsertSqlPayrollRunAndLedgerInTransaction(client, run, ledger);
    await client.query('COMMIT');

    await client.query('BEGIN');
    await assert.rejects(() => upsertSqlPayrollRunAndLedgerInTransaction(client, {
      ...run, lines: [{ ...run.lines[0]!, base: 1100, net: 1100 }],
    }, ledger), /Paid payroll runs are immutable/);
    await client.query('ROLLBACK');
    const retry = await client.query(
      'SELECT external_id, lines_json FROM finance_payroll_runs WHERE month = $1', [run.month]
    );
    assert.equal(retry.rows[0]?.external_id, run.id);
    assert.match(retry.rows[0]?.lines_json ?? '', /1000/);
    assert.doesNotMatch(retry.rows[0]?.lines_json ?? '', /1100/);
    const ledgerCount = await client.query(
      'SELECT count(*)::int AS count FROM finance_transactions WHERE external_id = $1', [ledger.id]
    );
    assert.equal(ledgerCount.rows[0]?.count, 1);

    await client.query('BEGIN');
    await assert.rejects(() => upsertSqlPayrollRunAndLedgerInTransaction(client, {
      ...run, id: 'integration-run-b',
    }, {
      ...ledger, id: 'integration-ledger-b', reference: 'PAYROLL:integration-run-b',
    }), /different run ID/);
    await client.query('ROLLBACK');
    const monthOwner = await client.query(
      'SELECT external_id FROM finance_payroll_runs WHERE month = $1', [run.month]
    );
    assert.equal(monthOwner.rows[0]?.external_id, run.id);

    const preparedRun: PayrollRun = {
      ...run, id: 'integration-run-state', month: '2027-02', status: 'prepared',
      approved_by: null, approved_at: null, paid_by: null, paid_at: null,
      lines: [{ user_id: 'staff-state', base: 500, bonuses: 0, deductions: 0, net: 500,
        paid: false, paid_at: null }],
    };
    await client.query('BEGIN');
    await upsertSqlPayrollRunAndLedgerInTransaction(client, preparedRun);
    await client.query('COMMIT');
    await client.query('BEGIN');
    await assert.rejects(() => upsertSqlPayrollRunAndLedgerInTransaction(client, {
      ...preparedRun, status: 'paid', approved_by: 'owner',
      approved_at: '2027-02-01T09:00:00.000Z', paid_by: 'finance',
      paid_at: '2027-02-02T10:00:00.000Z',
    }, {
      ...ledger, id: 'integration-ledger-state',
      reference: 'PAYROLL:integration-run-state',
      occurred_at: '2027-02-02T10:00:00.000Z',
      created_at: '2027-02-02T10:00:00.000Z',
    }), /must be approved before it can be marked paid/);
    await client.query('ROLLBACK');

    const preparedStored = await client.query(
      'SELECT status FROM finance_payroll_runs WHERE month = $1', [preparedRun.month]
    );
    assert.equal(preparedStored.rows[0]?.status, 'prepared');

    const approvedRun: PayrollRun = {
      ...preparedRun, id: 'integration-run-approved', month: '2027-03',
      status: 'approved', approved_by: 'owner',
      approved_at: '2027-03-01T09:00:00.000Z',
    };
    await client.query('BEGIN');
    await upsertSqlPayrollRunAndLedgerInTransaction(client, approvedRun);
    await client.query('COMMIT');
    await client.query('BEGIN');
    await assert.rejects(() => upsertSqlPayrollRunAndLedgerInTransaction(client, {
      ...approvedRun, lines: [{ ...approvedRun.lines[0]!, base: 600, net: 600 }],
    }), /Approved payroll amounts are immutable/);
    await client.query('ROLLBACK');

    await client.query('BEGIN');
    await upsertSqlPayrollRunAndLedgerInTransaction(client, {
      ...approvedRun, status: 'paid', paid_by: 'finance',
      paid_at: '2027-03-02T10:00:00.000Z',
      lines: [{ ...approvedRun.lines[0]!, paid: true, paid_at: '2027-03-02T10:00:00.000Z' }],
    }, {
      ...ledger, id: 'integration-ledger-approved', amount_etb: 500,
      reference: 'PAYROLL:integration-run-approved',
      occurred_at: '2027-03-02T10:00:00.000Z',
      created_at: '2027-03-02T10:00:00.000Z',
    });
    await client.query('COMMIT');
    const paidApproved = await client.query(
      'SELECT status, lines_json FROM finance_payroll_runs WHERE month = $1', [approvedRun.month]
    );
    assert.equal(paidApproved.rows[0]?.status, 'paid');
    assert.match(paidApproved.rows[0]?.lines_json ?? '', /500/);

    await client.query(
      `INSERT INTO finance_transactions
        (external_id,type,category,amount_etb,description,payment_method,reference,occurred_at,created_by,created_at)
       VALUES ('conflicting-ledger','expense','Payroll',999,'Old entry','other','PAYROLL:integration-run-c',
               '2026-12-03T10:00:00.000Z','finance','2026-12-03T10:00:00.000Z')`
    );
    const rollbackRun: PayrollRun = { ...run, id: 'integration-run-c', month: '2027-01' };
    const conflictingLedger: FinanceTransaction = {
      ...ledger, id: 'conflicting-ledger', reference: 'PAYROLL:integration-run-c',
      amount_etb: 1000,
    };
    await client.query('BEGIN');
    await assert.rejects(() =>
      upsertSqlPayrollRunAndLedgerInTransaction(client, rollbackRun, conflictingLedger),
      /identical immutable entry/
    );
    await client.query('ROLLBACK');
    const rolledBack = await client.query(
      'SELECT count(*)::int AS count FROM finance_payroll_runs WHERE external_id = $1',
      [rollbackRun.id]
    );
    assert.equal(rolledBack.rows[0]?.count, 0);
  } finally {
    client.release();
  }
});


test('finance idempotency claim, replay, mismatch, and rollback work in real PostgreSQL', { skip: !hasDatabase }, async () => {
  const client = await pool.connect();
  try {
    await client.query(`CREATE TEMP TABLE finance_idempotency_keys (
      operation_key TEXT PRIMARY KEY,
      request_hash CHAR(64) NOT NULL,
      response_json JSONB,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      completed_at TIMESTAMPTZ,
      CHECK (length(btrim(operation_key)) BETWEEN 1 AND 256),
      CHECK (request_hash ~ '^[a-f0-9]{64}$'),
      CHECK (
        (completed_at IS NULL AND response_json IS NULL)
        OR (completed_at IS NOT NULL AND response_json IS NOT NULL)
      )
    )`);

    const operationKey = 'payroll-pay:integration-run-idempotency';
    const requestHash = 'a'.repeat(64);
    const response = { run: { id: 'integration-run-idempotency', status: 'paid' } };

    await client.query('BEGIN');
    assert.deepEqual(await claimFinanceIdempotency(client, { operationKey, requestHash }), {
      status: 'claimed',
    });
    await completeFinanceIdempotency(client, operationKey, response);
    await client.query('COMMIT');

    await client.query('BEGIN');
    assert.deepEqual(await claimFinanceIdempotency<{ run: { id: string; status: string } }>(
      client, { operationKey, requestHash }
    ), { status: 'replayed', response });
    await client.query('COMMIT');

    await client.query('BEGIN');
    await assert.rejects(
      () => claimFinanceIdempotency(client, { operationKey, requestHash: 'b'.repeat(64) }),
      /different request/
    );
    await client.query('ROLLBACK');

    const rolledBackKey = 'payroll-pay:rollback-claim';
    await client.query('BEGIN');
    assert.deepEqual(await claimFinanceIdempotency(client, {
      operationKey: rolledBackKey, requestHash,
    }), { status: 'claimed' });
    await client.query('ROLLBACK');

    await client.query('BEGIN');
    assert.deepEqual(await claimFinanceIdempotency(client, {
      operationKey: rolledBackKey, requestHash,
    }), { status: 'claimed' });
    await client.query('ROLLBACK');
  } finally {
    client.release();
  }
});
