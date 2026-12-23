import assert from 'node:assert/strict';
import test from 'node:test';
import type { PoolClient } from 'pg';
import { resolveSqlSessionFromToken } from './sqlSessionAuth.ts';
import { signSignedSessionToken, passwordVersionTag } from '../shared/signedSessionToken.ts';

const secret = 'this-is-a-long-enough-integration-session-secret';
const issuedAt = Date.parse('2026-12-18T12:00:00.000Z');
const expiresAt = Date.parse('2026-12-18T13:00:00.000Z');
const password = 'scrypt:0123456789abcdef0123456789abcdef:'.concat('a'.repeat(128));
const basePayload = {
  uid: 'staff-1',
  role: 'ustaz' as const,
  pv: passwordVersionTag(password),
  iat: issuedAt,
  exp: expiresAt,
  jti: '0123456789abcdef',
};

function token(overrides: Partial<typeof basePayload> = {}) {
  return signSignedSessionToken({ ...basePayload, ...overrides }, secret);
}

function fakeClient(options: {
  session?: Record<string, unknown> | null;
  account?: Record<string, unknown> | null;
} = {}) {
  const calls: Array<{ sql: string; values?: unknown[] }> = [];
  const session = options.session === undefined
    ? { user_id: 'staff-1', active_role: 'ustaz', issued_at: new Date(issuedAt), expires_at: new Date(expiresAt) }
    : options.session;
  const account = options.account === undefined
    ? {
        id: 'staff-1',
        email_normalized: 'staff@example.com',
        password_hash: password,
        full_name: 'Staff Member',
        phone: '0900000000',
        is_active: true,
        student_id: null,
        student_pin_hash: null,
        created_at: new Date('2025-01-01T00:00:00.000Z'),
        sessions_revoked_before: null,
        role: 'ustaz',
      }
    : options.account;
  const client = {
    query: async (sql: string, values?: unknown[]) => {
      calls.push({ sql, values });
      if (sql.includes('SELECT user_id FROM app_sessions')) {
        return { rows: session ? [{ user_id: 'staff-1' }] : [] };
      }
      if (sql.includes('SELECT id, is_active')) {
        return { rows: [{
          id: 'staff-1',
          is_active: true,
          deleted_at: null,
          sessions_revoked_before: account?.sessions_revoked_before ?? null,
        }] };
      }
      if (sql.includes('SELECT s.user_id')) {
        const cutoff = values?.[2];
        const isBeforeCutoff = cutoff instanceof Date && session?.issued_at instanceof Date &&
          session.issued_at.getTime() < cutoff.getTime();
        return { rows: session && !isBeforeCutoff ? [session] : [] };
      }
      if (sql.includes('FROM app_accounts a LEFT JOIN app_account_roles')) {
        // findSqlAccountForAuth filters inactive accounts in SQL; model that WHERE clause.
        return { rows: account && account.is_active === true ? [account] : [] };
      }
      throw new Error('Unexpected SQL in SQL session resolver test.');
    },
  } as unknown as PoolClient;
  return { client, calls };
}

test('requires a stable high-entropy SQL session signing secret before database access', async () => {
  let calls = 0;
  const client = { query: async () => { calls++; return { rows: [], rowCount: 0 }; } } as never;
  await assert.rejects(
    () => resolveSqlSessionFromToken(client, 'v2.invalid.invalid', 'short-secret'),
    /stable secret of at least 32 characters/
  );
  assert.equal(calls, 0);
});

test('rejects malformed signed tokens without querying PostgreSQL', async () => {
  let calls = 0;
  const client = { query: async () => { calls++; return { rows: [], rowCount: 0 }; } } as never;
  const result = await resolveSqlSessionFromToken(client, 'v2.invalid.invalid', secret);
  assert.equal(result, null);
  assert.equal(calls, 0);
});

test('resolves a valid signed token only when SQL session and account state match', async () => {
  const { client, calls } = fakeClient();
  const result = await resolveSqlSessionFromToken(client, token(), secret, issuedAt + 1);
  assert.equal(result?.user.id, 'staff-1');
  assert.equal(result?.role, 'ustaz');
  assert.equal(result?.issuedAtMs, issuedAt);
  assert.equal(calls.length, 4);
});

test('rejects tokens when the SQL session is absent, revoked, or has mismatched identity/times', async () => {
  for (const session of [
    null,
    { user_id: 'other-user', active_role: 'ustaz', issued_at: new Date(issuedAt), expires_at: new Date(expiresAt) },
    { user_id: 'staff-1', active_role: 'operator', issued_at: new Date(issuedAt), expires_at: new Date(expiresAt) },
    { user_id: 'staff-1', active_role: 'ustaz', issued_at: new Date(issuedAt + 1), expires_at: new Date(expiresAt) },
    { user_id: 'staff-1', active_role: 'ustaz', issued_at: new Date(issuedAt), expires_at: new Date(expiresAt + 1) },
  ]) {
    const { client } = fakeClient({ session });
    assert.equal(await resolveSqlSessionFromToken(client, token(), secret, issuedAt + 1), null);
  }
});

test('rejects inactive accounts and accounts that no longer hold the signed role', async () => {
  const inactive = fakeClient({ account: {
    id: 'staff-1', email_normalized: 'staff@example.com', password_hash: password,
    full_name: 'Staff Member', phone: '0900000000', is_active: false,
    student_id: null, student_pin_hash: null, created_at: new Date(),
    sessions_revoked_before: null, role: 'ustaz',
  } });
  assert.equal(await resolveSqlSessionFromToken(inactive.client, token(), secret, issuedAt + 1), null);

  const roleRemoved = fakeClient({ account: {
    id: 'staff-1', email_normalized: 'staff@example.com', password_hash: password,
    full_name: 'Staff Member', phone: '0900000000', is_active: true,
    student_id: null, student_pin_hash: null, created_at: new Date(),
    sessions_revoked_before: null, role: 'operator',
  } });
  assert.equal(await resolveSqlSessionFromToken(roleRemoved.client, token(), secret, issuedAt + 1), null);
});

test('rejects sessions after password change or account-wide revocation cutoff', async () => {
  const changedPassword = 'scrypt:fedcba9876543210fedcba9876543210:'.concat('b'.repeat(128));
  const passwordChanged = fakeClient({ account: {
    id: 'staff-1', email_normalized: 'staff@example.com', password_hash: changedPassword,
    full_name: 'Staff Member', phone: '0900000000', is_active: true,
    student_id: null, student_pin_hash: null, created_at: new Date(),
    sessions_revoked_before: null, role: 'ustaz',
  } });
  assert.equal(await resolveSqlSessionFromToken(passwordChanged.client, token(), secret, issuedAt + 1), null);

  const revokedByCutoff = fakeClient({ account: {
    id: 'staff-1', email_normalized: 'staff@example.com', password_hash: password,
    full_name: 'Staff Member', phone: '0900000000', is_active: true,
    student_id: null, student_pin_hash: null, created_at: new Date(),
    sessions_revoked_before: new Date(issuedAt + 1), role: 'ustaz',
  } });
  assert.equal(await resolveSqlSessionFromToken(revokedByCutoff.client, token(), secret, issuedAt + 1), null);
});

test('rejects a token after its signed expiry', async () => {
  const { client, calls } = fakeClient();
  assert.equal(await resolveSqlSessionFromToken(client, token(), secret, expiresAt + 1), null);
  assert.equal(calls.length, 0);
});

test('accepts a replacement token issued exactly at the account revocation cutoff', async () => {
  const atCutoff = fakeClient({ account: {
    id: 'staff-1', email_normalized: 'staff@example.com', password_hash: password,
    full_name: 'Staff Member', phone: '0900000000', is_active: true,
    student_id: null, student_pin_hash: null, created_at: new Date(),
    sessions_revoked_before: new Date(issuedAt), role: 'ustaz',
  } });
  const result = await resolveSqlSessionFromToken(atCutoff.client, token(), secret, issuedAt + 1);
  assert.equal(result?.user.id, 'staff-1');
  assert.equal(result?.issuedAtMs, issuedAt);
});

test('rejects future-issued signed tokens before querying PostgreSQL', async () => {
  const { client, calls } = fakeClient();
  const futureIssuedToken = token({ iat: issuedAt + 10_000, exp: expiresAt + 10_000 });
  const result = await resolveSqlSessionFromToken(client, futureIssuedToken, secret, issuedAt + 9_999);
  assert.equal(result, null);
  assert.equal(calls.length, 0);
});
