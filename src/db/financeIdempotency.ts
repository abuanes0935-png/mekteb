import type { PoolClient } from 'pg';

export type IdempotencyClaimResult<T = unknown> =
  | { status: 'claimed' }
  | { status: 'replayed'; response: T };

export interface ClaimFinanceIdempotencyInput {
  operationKey: string;
  requestHash: string;
}

/**
 * Claim or replay one operation inside the caller's SQL transaction.
 * The request hash is the canonical SHA-256 hash prepared by the service.
 * An incomplete committed claim is treated as an invariant violation; normal
 * callers must create the claim and complete the operation in one transaction.
 */
export async function claimFinanceIdempotency<T = unknown>(
  client: PoolClient,
  input: ClaimFinanceIdempotencyInput
): Promise<IdempotencyClaimResult<T>> {
  const operationKey = input.operationKey?.trim();
  const requestHash = input.requestHash?.trim().toLowerCase();

  if (!operationKey || operationKey.length > 256) {
    throw new Error('A valid idempotency operation key is required.');
  }
  if (!requestHash || !/^[a-f0-9]{64}$/.test(requestHash)) {
    throw new Error('A valid SHA-256 request hash is required.');
  }

  const inserted = await client.query<{ operation_key: string }>(
    `INSERT INTO finance_idempotency_keys (operation_key, request_hash)
     VALUES ($1, $2)
     ON CONFLICT (operation_key) DO NOTHING
     RETURNING operation_key`,
    [operationKey, requestHash]
  );

  if (inserted.rowCount === 1 && inserted.rows[0]?.operation_key === operationKey) {
    return { status: 'claimed' };
  }

  const existing = await client.query<{
    request_hash: string;
    response_json: T | null;
    completed_at: Date | string | null;
  }>(
    `SELECT request_hash, response_json, completed_at
       FROM finance_idempotency_keys
      WHERE operation_key = $1
      FOR UPDATE`,
    [operationKey]
  );

  const row = existing.rows[0];
  if (!row) throw new Error('Idempotency claim disappeared before it could be verified.');
  if (row.request_hash !== requestHash) {
    throw new Error('Idempotency key was already used for a different request.');
  }
  if (row.completed_at !== null) {
    if (row.response_json === null) {
      throw new Error('Completed idempotency record is missing its response.');
    }
    return { status: 'replayed', response: row.response_json };
  }

  throw new Error('An incomplete idempotency claim already exists; operation must be retried safely.');
}

/**
 * Store the exact response for a claimed operation before the surrounding
 * transaction commits. Only an uncompleted matching claim can be completed.
 */
export async function completeFinanceIdempotency<T>(
  client: PoolClient,
  operationKey: string,
  response: T
): Promise<void> {
  const key = operationKey?.trim();
  if (!key || key.length > 256) throw new Error('A valid idempotency operation key is required.');

  const result = await client.query<{ operation_key: string }>(
    `UPDATE finance_idempotency_keys
        SET response_json = $2::jsonb,
            completed_at = now()
      WHERE operation_key = $1
        AND completed_at IS NULL
        AND response_json IS NULL
      RETURNING operation_key`,
    [key, JSON.stringify(response)]
  );

  if (result.rowCount !== 1 || result.rows[0]?.operation_key !== key) {
    throw new Error('Idempotency claim could not be completed exactly once.');
  }
}
