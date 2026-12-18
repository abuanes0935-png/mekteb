import type { PoolClient } from 'pg';
import type { FinanceTransaction } from '../shared/types.ts';

interface StoredLedgerRow {
  external_id: string;
  type: string;
  category: string;
  amount_etb: string | number;
  description: string;
  payment_method: string;
  reference: string | null;
  occurred_at: string;
  created_by: string;
  created_at: string;
}

function toCents(value: string | number): bigint | null {
  const normalized = typeof value === 'number'
    ? (Number.isFinite(value) ? value.toFixed(2) : '')
    : value;
  if (!/^(?:0|[1-9][0-9]{0,15})(?:\\.[0-9]{1,2})?$/.test(normalized)) return null;
  const [whole, fraction = ''] = normalized.split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
}

/**
 * Insert or verify an immutable finance ledger row using the caller's
 * transaction connection. This function never commits or opens a connection.
 */
export async function insertOrVerifyFinanceTransaction(
  client: PoolClient,
  transaction: FinanceTransaction
): Promise<void> {
  const amount = transaction.amount_etb;
  if (!Number.isFinite(amount) || amount < 0 || Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-7) {
    throw new Error('Finance transaction amount must be a non-negative ETB amount with at most two decimal places.');
  }

  const values = [
    transaction.id,
    transaction.type,
    transaction.category,
    amount.toFixed(2),
    transaction.description,
    transaction.payment_method,
    transaction.reference ?? null,
    transaction.occurred_at,
    transaction.created_by,
    transaction.created_at,
  ];

  await client.query(
    `INSERT INTO finance_transactions
      (external_id, type, category, amount_etb, description, payment_method,
       reference, occurred_at, created_by, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     ON CONFLICT (external_id) DO NOTHING`,
    values
  );

  const result = await client.query<StoredLedgerRow>(
    `SELECT external_id, type, category, amount_etb, description, payment_method,
            reference, occurred_at, created_by, created_at
       FROM finance_transactions
      WHERE external_id = $1
      LIMIT 1`,
    [transaction.id]
  );

  const stored = result.rows[0];
  if (!stored) {
    throw new Error('Finance transaction could not be verified after insert.');
  }

  const storedCents = toCents(stored.amount_etb);
  const requestedCents = toCents(amount.toFixed(2));
  const matches = stored.external_id === transaction.id
    && stored.type === transaction.type
    && stored.category === transaction.category
    && storedCents !== null
    && storedCents === requestedCents
    && stored.description === transaction.description
    && stored.payment_method === transaction.payment_method
    && (stored.reference ?? null) === (transaction.reference ?? null)
    && stored.occurred_at === transaction.occurred_at
    && stored.created_by === transaction.created_by
    && stored.created_at === transaction.created_at;

  if (!matches) {
    throw new Error('Finance transaction ID already exists with different immutable data.');
  }
}
