import assert from 'node:assert/strict';
import test from 'node:test';
import type { PoolClient } from 'pg';
import {
  findStaffAttendanceQrCredential,
  issueStaffAttendanceQrCredential,
  lockStaffAttendanceQrCredential,
  revokeStaffAttendanceQrCredential,
} from './staffAttendanceQrCredential.ts';

function fakeClient(handler: (sql: string, values: unknown[]) => { rows?: unknown[]; rowCount?: number }) {
  const calls: Array<{ sql: string; values: unknown[] }> = [];
  const client = {
    query: async (sql: string, values: unknown[] = []) => {
      calls.push({ sql, values });
      return handler(sql, values);
    },
  } as unknown as PoolClient;
  return { client, calls };
}

const hash = 'a'.repeat(64);

test('issues a hash-only credential and rotates on conflict', async () => {
  const { client, calls } = fakeClient(() => ({
    rows: [{ staff_user_id: 'staff-1', issued_by: 'admin-1' }],
    rowCount: 1,
  }));
  const result = await issueStaffAttendanceQrCredential(client, {
    staffUserId: 'staff-1', issuedBy: 'admin-1', tokenHash: hash,
  });
  assert.deepEqual(result, { staff_user_id: 'staff-1', issued_by: 'admin-1' });
  assert.deepEqual(calls[0].values, ['staff-1', hash, 'admin-1']);
  assert.match(calls[0].sql, /ON CONFLICT \(staff_user_id\) DO UPDATE/);
  assert.match(calls[0].sql, /token_hash = EXCLUDED\.token_hash/);
  assert.match(calls[0].sql, /revoked_at = NULL/);
  assert.doesNotMatch(calls[0].sql, /token\s*[,)]/i);
});

test('rejects invalid identity or hash before SQL', async () => {
  const { client, calls } = fakeClient(() => ({ rows: [] }));
  await assert.rejects(issueStaffAttendanceQrCredential(client, {
    staffUserId: ' ', issuedBy: 'admin', tokenHash: hash,
  }), /Staff user ID/);
  await assert.rejects(issueStaffAttendanceQrCredential(client, {
    staffUserId: ' staff ', issuedBy: 'admin', tokenHash: hash,
  }), /Staff user ID/);
  await assert.rejects(issueStaffAttendanceQrCredential(client, {
    staffUserId: 'staff', issuedBy: 'admin', tokenHash: 'bad',
  }), /SHA-256/);
  await assert.rejects(findStaffAttendanceQrCredential(client, 'bad'), /SHA-256/);
  await assert.rejects(revokeStaffAttendanceQrCredential(client, ''), /Staff user ID/);
  assert.equal(calls.length, 0);
});

test('revokes only active credentials and reports whether a row changed', async () => {
  const { client, calls } = fakeClient(() => ({ rows: [], rowCount: 1 }));
  assert.equal(await revokeStaffAttendanceQrCredential(client, 'staff-1'), true);
  assert.deepEqual(calls[0].values, ['staff-1']);
  assert.match(calls[0].sql, /revoked_at IS NULL/);
  const missing = fakeClient(() => ({ rows: [], rowCount: 0 }));
  assert.equal(await revokeStaffAttendanceQrCredential(missing.client, 'staff-2'), false);
});

test('finds active credentials without exposing the token hash', async () => {
  const { client, calls } = fakeClient(() => ({
    rows: [{ staff_user_id: 'staff-1', issued_by: 'admin-1' }],
    rowCount: 1,
  }));
  assert.deepEqual(await findStaffAttendanceQrCredential(client, hash), {
    staff_user_id: 'staff-1', issued_by: 'admin-1',
  });
  assert.deepEqual(calls[0].values, [hash]);
  assert.match(calls[0].sql, /revoked_at IS NULL/);
  assert.doesNotMatch(calls[0].sql, /FOR SHARE/);
  assert.doesNotMatch(calls[0].sql, /SELECT .*token_hash/i);
});

test('returns null when no active credential matches', async () => {
  const { client } = fakeClient(() => ({ rows: [], rowCount: 0 }));
  assert.equal(await findStaffAttendanceQrCredential(client, hash), null);
});

test('rejects an unexpected database return after issuance', async () => {
  const { client } = fakeClient(() => ({ rows: [], rowCount: 0 }));
  await assert.rejects(issueStaffAttendanceQrCredential(client, {
    staffUserId: 'staff-1', issuedBy: 'admin-1', tokenHash: hash,
  }), /could not be verified/);
});

test('revalidates and share-locks an active credential after account locking', async () => {
  const { client, calls } = fakeClient(() => ({
    rows: [{ staff_user_id: 'staff-1', issued_by: 'admin-1' }],
    rowCount: 1,
  }));
  assert.deepEqual(await lockStaffAttendanceQrCredential(client, hash), {
    staff_user_id: 'staff-1', issued_by: 'admin-1',
  });
  assert.match(calls[0].sql, /FOR SHARE/);
  assert.deepEqual(calls[0].values, [hash]);
});
