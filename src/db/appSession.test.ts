import assert from 'node:assert/strict';
import test from 'node:test';
import type { PoolClient } from 'pg';
import {
  createSqlAppSession,
  findSqlAppSession,
  hashSessionTokenId,
  revokeSqlAppSession,
} from './appSession.ts';

function fakeClient(handler: (sql: string, values?: unknown[]) => { rows?: unknown[]; rowCount?: number }) {
  const calls: Array<{ sql: string; values?: unknown[] }> = [];
  const client = {
    query: async (sql: string, values?: unknown[]) => {
      calls.push({ sql, values });
      return handler(sql, values);
    },
  } as unknown as PoolClient;
  return { client, calls };
}

const now = new Date('2026-12-18T12:00:00.000Z');
const later = new Date('2026-12-18T13:00:00.000Z');
const tokenIdHash = hashSessionTokenId('0123456789abcdef');

test('hashes only a well-formed signed-token jti', () => {
  assert.equal(tokenIdHash.length, 32);
  assert.notEqual(tokenIdHash.toString('hex'), '0123456789abcdef');
  assert.throws(() => hashSessionTokenId('short'), /malformed/);
});

test('creates SQL session only for an active account with the selected role', async () => {
  const { client, calls } = fakeClient((sql) => {
    if (sql.includes('SELECT a.id')) {
      return { rows: [{ id: 'staff-1', is_active: true, role: 'ustaz' }] };
    }
    return { rows: [], rowCount: 1 };
  });
  await createSqlAppSession(client, {
    tokenIdHash, userId: 'staff-1', activeRole: 'ustaz', issuedAt: now, expiresAt: later,
  });
  assert.equal(calls.length, 2);
  assert.match(calls[1].sql, /INSERT INTO app_sessions/);
  assert.deepEqual(calls[1].values, [tokenIdHash, 'staff-1', 'ustaz', now, later]);
});

test('rejects session creation for inactive accounts or unassigned roles', async () => {
  const { client, calls } = fakeClient((sql) => {
    if (sql.includes('SELECT a.id')) {
      return { rows: [{ id: 'staff-1', is_active: false, role: 'ustaz' }] };
    }
    return { rows: [] };
  });
  await assert.rejects(() => createSqlAppSession(client, {
    tokenIdHash, userId: 'staff-1', activeRole: 'ustaz', issuedAt: now, expiresAt: later,
  }), /inactive account or unassigned role/);
  assert.equal(calls.length, 1);
});

test('rejects session issue times older than the account revocation cutoff', async () => {
  const cutoff = new Date('2026-12-18T12:30:00.000Z');
  const { client, calls } = fakeClient((sql) => {
    if (sql.includes('SELECT a.id')) {
      return { rows: [{
        id: 'staff-1', is_active: true, role: 'ustaz',
        sessions_revoked_before: cutoff,
      }] };
    }
    return { rows: [], rowCount: 1 };
  });
  await assert.rejects(() => createSqlAppSession(client, {
    tokenIdHash, userId: 'staff-1', activeRole: 'ustaz', issuedAt: now, expiresAt: later,
  }), /revocation cutoff/);
  assert.equal(calls.length, 1);
});

test('rejects invalid token hashes and session times before SQL', async () => {
  const { client, calls } = fakeClient(() => ({ rows: [] }));
  await assert.rejects(() => createSqlAppSession(client, {
    tokenIdHash: Buffer.alloc(31), userId: 'staff-1', activeRole: 'ustaz', issuedAt: now, expiresAt: later,
  }), /32-byte/);
  await assert.rejects(() => createSqlAppSession(client, {
    tokenIdHash, userId: 'staff-1', activeRole: 'ustaz', issuedAt: later, expiresAt: now,
  }), /expiry/);
  await assert.rejects(() => findSqlAppSession(client, Buffer.alloc(31)), /32-byte/);
  await assert.rejects(() => createSqlAppSession(client, {
    tokenIdHash, userId: ' staff-1 ', activeRole: 'ustaz', issuedAt: now, expiresAt: later,
  }), /Session user ID/);
  assert.equal(calls.length, 0);
});

test('resolves and locks a session only while account, role, and expiry remain valid', async () => {
  const { client, calls } = fakeClient((sql) => {
    if (sql.includes('SELECT user_id FROM app_sessions')) return { rows: [{ user_id: 'staff-1' }] };
    if (sql.includes('SELECT id, is_active')) {
      assert.match(sql, /FOR SHARE/);
      return { rows: [{ id: 'staff-1', is_active: true, deleted_at: null, sessions_revoked_before: null }] };
    }
    assert.match(sql, /s\.revoked_at IS NULL/);
    assert.match(sql, /s\.expires_at > NOW\(\)/);
    assert.match(sql, /FOR SHARE OF s/);
    return { rows: [{ user_id: 'staff-1', active_role: 'ustaz', issued_at: now, expires_at: later }] };
  });
  assert.deepEqual(await findSqlAppSession(client, tokenIdHash), {
    user_id: 'staff-1', active_role: 'ustaz', issued_at: now, expires_at: later,
  });
  assert.equal(calls.length, 3);
  assert.deepEqual(calls[0].values, [tokenIdHash]);
  assert.deepEqual(calls[1].values, ['staff-1']);
  assert.deepEqual(calls[2].values, [tokenIdHash, 'staff-1', null]);
});

test('returns null for a revoked, expired, inactive, or removed-role session', async () => {
  const { client } = fakeClient(() => ({ rows: [] }));
  assert.equal(await findSqlAppSession(client, tokenIdHash), null);
});

test('revokes a session idempotently', async () => {
  const { client, calls } = fakeClient(() => ({ rows: [], rowCount: 1 }));
  assert.equal(await revokeSqlAppSession(client, tokenIdHash), true);
  assert.deepEqual(calls[0].values, [tokenIdHash]);
  assert.match(calls[0].sql, /revoked_at IS NULL/);
  const missing = fakeClient(() => ({ rows: [], rowCount: 0 }));
  assert.equal(await revokeSqlAppSession(missing.client, tokenIdHash), false);
});
