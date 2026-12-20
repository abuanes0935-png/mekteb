import type { PoolClient } from 'pg';

/**
 * Atomically reserve the next receipt sequence for a caller-defined scope.
 * The caller must invoke this on the same PoolClient and transaction that
 * creates the payment. The scope policy (for example year or branch/year)
 * must be decided by Finance; this helper deliberately chooses no default.
 *
 * Returns a decimal string so PostgreSQL BIGINT values are never rounded by
 * JavaScript number conversion.
 */
export async function allocateFinanceReceiptSequence(
  client: PoolClient,
  scopeKey: string
): Promise<string> {
  if (typeof scopeKey !== 'string' || !scopeKey.trim() || scopeKey.length > 128) {
    throw new Error('Receipt sequence scope must be a non-empty string of at most 128 characters.');
  }

  const result = await client.query<{ sequence: string }>(
    `INSERT INTO finance_receipt_sequences (scope_key, last_number, updated_at)
     VALUES ($1, 1, now())
     ON CONFLICT (scope_key) DO UPDATE
       SET last_number = finance_receipt_sequences.last_number + 1,
           updated_at = now()
     RETURNING last_number::text AS sequence`,
    [scopeKey]
  );

  const sequence = result.rows[0]?.sequence;
  if (!sequence || !/^[1-9][0-9]*$/.test(sequence)) {
    throw new Error('Receipt sequence could not be verified after allocation.');
  }

  return sequence;
}
