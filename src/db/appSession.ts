import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { isValidRole } from '../shared/roles.ts';
import type { Role } from '../shared/types.ts';
import { lockSqlAppAccount } from './appAccount.ts';

function requireTokenIdHash(value: unknown): Buffer {
  if (!Buffer.isBuffer(value) || value.length !== 32) {
    throw new Error('Session token identifier hash must be a 32-byte SHA-256 digest.');
  }
  return value;
}

function requireUserId(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.trim() !== value || value.length > 256) {
    throw new Error('Session user ID must be a non-empty string of at most 256 characters.');
  }
  return value;
}

/** Hash the signed token's random jti; never persist the raw bearer token or jti. */
export function hashSessionTokenId(jti: string): Buffer {
  if (typeof jti !== 'string' || !/^[a-f0-9]{16,128}$/i.test(jti)) {
    throw new Error('Session token identifier is malformed.');
  }
  return createHash('sha256').update(jti, 'utf8').digest();
}

export interface SqlAppSession {
  user_id: string;
  active_role: Role;
  issued_at: Date;
  expires_at: Date;
}

/** Create a stateful SQL session after signature verification; caller owns transaction. */
export async function createSqlAppSession(
  client: PoolClient,
  input: {
    tokenIdHash: Buffer;
    userId: string;
    activeRole: Role;
    issuedAt: Date;
    expiresAt: Date;
  }
): Promise<void> {
  const tokenIdHash = requireTokenIdHash(input?.tokenIdHash);
  const userId = requireUserId(input?.userId);
  if (!isValidRole(input?.activeRole)) throw new Error('Session active role is invalid.');
  if (!(input?.issuedAt instanceof Date) || !Number.isFinite(input.issuedAt.getTime())) {
    throw new Error('Session issue time is invalid.');
  }
  if (!(input?.expiresAt instanceof Date) || !Number.isFinite(input.expiresAt.getTime()) ||
      input.expiresAt.getTime() <= input.issuedAt.getTime()) {
    throw new Error('Session expiry must be later than its issue time.');
  }

  const account = await lockSqlAppAccount(client, userId);
  if (!account || !account.is_active || !account.roles.includes(input.activeRole)) {
    throw new Error('Cannot create a session for an inactive account or unassigned role.');
  }
  if (account.sessions_revoked_before && input.issuedAt.getTime() < account.sessions_revoked_before.getTime()) {
    throw new Error('Session issue time predates the account revocation cutoff.');
  }

  await client.query(
    `INSERT INTO app_sessions
       (token_id_hash, user_id, active_role, issued_at, expires_at, revoked_at)
     VALUES ($1, $2, $3, $4, $5, NULL)`,
    [tokenIdHash, userId, input.activeRole, input.issuedAt, input.expiresAt]
  );
}

/**
 * Resolve and lock a valid SQL session and its account row.
 * Call after validating the HMAC signature; the query re-checks active status,
 * deletion, account-wide revocation cutoff, expiry, and current role membership.
 */
export async function findSqlAppSession(
  client: PoolClient,
  tokenIdHashInput: Buffer
): Promise<SqlAppSession | null> {
  const tokenIdHash = requireTokenIdHash(tokenIdHashInput);

  // Resolve the account ID without locking, then always lock account before
  // session. Account mutations use the same order before revoking sessions.
  const lookup = await client.query<{ user_id: string }>(
    'SELECT user_id FROM app_sessions WHERE token_id_hash = $1',
    [tokenIdHash]
  );
  const userId = lookup.rows[0]?.user_id;
  if (!userId) return null;

  const account = await client.query<{
    id: string;
    is_active: boolean;
    deleted_at: Date | null;
    sessions_revoked_before: Date | null;
  }>(
    `SELECT id, is_active, deleted_at, sessions_revoked_before
       FROM app_accounts
      WHERE id = $1
      FOR SHARE`,
    [userId]
  );
  const accountRow = account.rows[0];
  if (!accountRow || accountRow.is_active !== true || accountRow.deleted_at !== null) {
    return null;
  }

  const result = await client.query<SqlAppSession>(
    `SELECT s.user_id, s.active_role, s.issued_at, s.expires_at
       FROM app_sessions s
       JOIN app_account_roles r
         ON r.user_id = s.user_id AND r.role = s.active_role
      WHERE s.token_id_hash = $1
        AND s.user_id = $2
        AND s.revoked_at IS NULL
        AND s.expires_at > NOW()
        AND ($3::timestamptz IS NULL OR s.issued_at >= $3::timestamptz)
      FOR SHARE OF s`,
    [tokenIdHash, userId, accountRow.sessions_revoked_before]
  );
  const row = result.rows[0];
  if (!row) return null;
  if (!isValidRole(row.active_role)) throw new Error('SQL session contains an unsupported role.');
  return row;
}

/** Revoke one session idempotently; caller owns transaction. */
export async function revokeSqlAppSession(
  client: PoolClient,
  tokenIdHashInput: Buffer
): Promise<boolean> {
  const tokenIdHash = requireTokenIdHash(tokenIdHashInput);
  const result = await client.query(
    `UPDATE app_sessions
        SET revoked_at = COALESCE(revoked_at, NOW())
      WHERE token_id_hash = $1 AND revoked_at IS NULL`,
    [tokenIdHash]
  );
  return (result.rowCount ?? 0) > 0;
}
