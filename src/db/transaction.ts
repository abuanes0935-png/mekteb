import type { PoolClient } from 'pg';
import { pool } from './index.ts';

/**
 * Run related SQL writes on one checked-out PostgreSQL connection.
 * Keep all queries inside the callback on the supplied client; do not use
 * the global Drizzle db from inside this transaction.
 */
export async function withSqlTransaction<T>(
  work: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  let transactionStarted = false;

  try {
    await client.query('BEGIN');
    transactionStarted = true;

    const result = await work(client);

    await client.query('COMMIT');
    transactionStarted = false;
    return result;
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('[database:transaction-rollback]', rollbackError);
      }
    }
    throw error;
  } finally {
    client.release();
  }
}
