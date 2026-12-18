import assert from 'node:assert/strict';
import test from 'node:test';
import type { PoolClient } from 'pg';
import {
  createSqlAccount,
  hashAppSessionToken,
  issueSqlAccountSession,
  resolveSqlAccountSession,
  revokeAllSqlAccountSessions,
  revokeSqlAccountSession,
  updateSqlAccountAccess,
  updateSqlAccountPassword,
} from './accountSession.ts';

class FakeClient {
  calls: Array<{ sql: string; values: unknown[] }> = [];
  responses: Array<{ rows?: unknown[]; rowCount?: number }> = [];
  async query(sql: string, values: unknown[] = []) {
    this.calls.push({ sql, values });
    return this.responses.shift() ?? { rows: [], rowCount: 1 };
  }
}

const asClient = (fake: FakeClient) => fake as unknown as PoolClient;
const now = new Date('2026-12-18T12:00:00.000Z');

test('hashes raw bearer tokens and never returns the raw token', () => {
  const token = 'a-long-random-session-token-value';
  const hash = hashAppSessionToken(token);
  assert.match(hash, /^[a-f0-9]{64}$/);
  assert.notEqual(hash, token);
  assert.equal(hashAppSessionToken(token), hash);
  assert.throws(() => hashAppSessionToken('short'));
});

test('creates an account and its roles using the caller transaction', async () => {
  const fake = new FakeClient();
  await createSqlAccount(asClient(fake), {
    id: 'account-1', email: 'one@example.test', passwordHash: 'scrypt:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    fullName: 'One User', createdAt: now, roles: ['ustaz', 'finance'],
  });
  assert.equal(fake.calls.length, 3);
  assert.match(fake.calls[0].sql, /INSERT INTO app_accounts/);
  assert.deepEqual(fake.calls.slice(1).map((call) => call.values[1]), ['ustaz', 'finance']);
  assert.equal(fake.calls.some((call) => call.values.includes('one@example.test')), true);
});

test('rejects invalid account data and duplicate roles before SQL writes', async () => {
  const fake = new FakeClient();
  await assert.rejects(() => createSqlAccount(asClient(fake), {
    id: 'x', email: 'x@example.test', passwordHash: 'hash', fullName: 'X',
    createdAt: now, roles: ['ustaz', 'ustaz'],
  }));
  assert.equal(fake.calls.length, 0);
});

test('locks account and replaces roles transactionally on access update', async () => {
  const fake = new FakeClient();
  fake.responses.push({ rows: [{ id: 'account-1' }], rowCount: 1 });
  const ok = await updateSqlAccountAccess(asClient(fake), {
    accountId: 'account-1', isActive: true, roles: ['finance'], now,
  });
  assert.equal(ok, true);
  assert.match(fake.calls[0].sql, /FOR UPDATE/);
  assert.match(fake.calls[1].sql, /UPDATE app_accounts/);
  assert.match(fake.calls[2].sql, /DELETE FROM app_account_roles/);
  assert.match(fake.calls[3].sql, /INSERT INTO app_account_roles/);
});

test('deactivation revokes all sessions in the same transaction', async () => {
  const fake = new FakeClient();
  fake.responses.push({ rows: [{ id: 'account-1' }], rowCount: 1 });
  await updateSqlAccountAccess(asClient(fake), {
    accountId: 'account-1', isActive: false, roles: ['finance'], now,
  });
  assert.match(fake.calls.at(-1)!.sql, /UPDATE app_sessions SET revoked_at/);
});

test('issues sessions only for active accounts with the selected assigned role', async () => {
  const fake = new FakeClient();
  fake.responses.push({ rows: [{ token_hash: 'a'.repeat(64) }], rowCount: 1 });
  const ok = await issueSqlAccountSession(asClient(fake), {
    tokenHash: 'a'.repeat(64), userId: 'account-1', activeRole: 'ustaz',
    createdAt: now, expiresAt: new Date(now.getTime() + 60_000),
  });
  assert.equal(ok, true);
  assert.match(fake.calls[0].sql, /a\.is_active = TRUE/);
  assert.match(fake.calls[0].sql, /JOIN app_account_roles/);
  assert.equal(fake.calls[0].values.includes('raw-session-token'), false);
});

test('resolves only non-revoked, unexpired sessions for active current roles', async () => {
  const fake = new FakeClient();
  fake.responses.push({
    rows: [{
      id: 'account-1', email: 'one@example.test', password_hash: 'scrypt:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      full_name: 'One', phone: '', is_active: true, student_id: null,
      student_pin_hash: null, sessions_revoked_before: null,
      created_at: now, updated_at: now, active_role: 'ustaz',
    }],
    rowCount: 1,
  });
  fake.responses.push({ rows: [{ role: 'finance' }, { role: 'ustaz' }], rowCount: 2 });
  const result = await resolveSqlAccountSession(asClient(fake), 'a'.repeat(64), now);
  assert.equal(result?.activeRole, 'ustaz');
  assert.deepEqual(result?.account.roles, ['finance', 'ustaz']);
  assert.match(fake.calls[0].sql, /s\.revoked_at IS NULL/);
  assert.match(fake.calls[0].sql, /a\.is_active = TRUE/);
  assert.match(fake.calls[0].sql, /sessions_revoked_before/);
});

test('rejects unresolved and malformed session hashes', async () => {
  const fake = new FakeClient();
  assert.equal(await resolveSqlAccountSession(asClient(fake), 'bad', now), null);
  fake.responses.push({ rows: [], rowCount: 0 });
  assert.equal(await resolveSqlAccountSession(asClient(fake), 'b'.repeat(64), now), null);
  assert.equal(fake.calls.length, 1);
});

test('revokes one session idempotently', async () => {
  const fake = new FakeClient();
  fake.responses.push({ rows: [], rowCount: 1 });
  assert.equal(await revokeSqlAccountSession(asClient(fake), 'a'.repeat(64), now), true);
  assert.match(fake.calls[0].sql, /COALESCE\(revoked_at/);
});

test('revokes all account sessions after locking the account row', async () => {
  const fake = new FakeClient();
  fake.responses.push({ rows: [{ id: 'account-1' }], rowCount: 1 });
  assert.equal(await revokeAllSqlAccountSessions(asClient(fake), 'account-1', now), true);
  assert.match(fake.calls[0].sql, /FOR UPDATE/);
  assert.match(fake.calls[1].sql, /sessions_revoked_before/);
  assert.match(fake.calls[2].sql, /UPDATE app_sessions/);
});

test('password rotation locks the account and revokes every session', async () => {
  const fake = new FakeClient();
  fake.responses.push({ rows: [{ id: 'account-1' }], rowCount: 1 });
  const ok = await updateSqlAccountPassword(asClient(fake), {
    accountId: 'account-1', passwordHash: 'scrypt:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', now,
  });
  assert.equal(ok, true);
  assert.match(fake.calls[0].sql, /FOR UPDATE/);
  assert.match(fake.calls[1].sql, /password_hash =/);
  assert.match(fake.calls[1].sql, /sessions_revoked_before/);
  assert.match(fake.calls[2].sql, /UPDATE app_sessions/);
});

test('refuses plaintext password material at the SQL boundary', async () => {
  const fake = new FakeClient();
  await assert.rejects(() => createSqlAccount(asClient(fake), {
    id: 'account-2', email: 'two@example.test', passwordHash: 'plain-text-password',
    fullName: 'Two', createdAt: now, roles: ['student'],
  }));
  assert.equal(fake.calls.length, 0);
});
