import assert from 'node:assert/strict';
import test from 'node:test';
import type { PoolClient } from 'pg';
import {
  issueSqlStaffAttendanceQrCredential,
  revokeSqlStaffAttendanceQrCredential,
} from './staffAttendanceQrService.ts';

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

test('issues an opaque QR token only for active staff and an active owner/admin issuer', async () => {
  const { client, calls } = fakeClient((sql) => {
    if (sql.includes('SELECT a.id') && callsCountForAccountLock(calls) === 1) {
      return { rows: [{ id: 'staff-1', is_active: true, role: 'ustaz' }] };
    }
    if (sql.includes('SELECT a.id')) {
      return { rows: [
        { id: 'admin-1', is_active: true, role: 'owner' },
        { id: 'admin-1', is_active: true, role: 'admin' },
      ] };
    }
    return { rows: [{ staff_user_id: 'staff-1', issued_by: 'admin-1' }], rowCount: 1 };
  });
  const result = await issueSqlStaffAttendanceQrCredential(client, {
    staffUserId: 'staff-1', issuedBy: 'admin-1',
  });
  assert.match(result.token, /^alf-staff-v1\./);
  assert.equal(result.staffUserId, 'staff-1');
  assert.equal(result.issuedBy, 'admin-1');
  assert.equal(calls.length, 3);
  assert.deepEqual(calls[2].values?.slice(0, 1), ['staff-1']);
  assert.doesNotMatch(calls[2].sql, /token\s*[,)]/i);
});

function callsCountForAccountLock(calls: Array<{ sql: string }>): number {
  return calls.filter((call) => call.sql.includes('SELECT a.id')).length;
}

test('refuses QR issuance for student-only, inactive, or unknown target accounts', async () => {
  const student = fakeClient(() => ({
    rows: [{ id: 'student-1', is_active: true, role: 'student' }],
  }));
  await assert.rejects(() => issueSqlStaffAttendanceQrCredential(student.client, {
    staffUserId: 'student-1', issuedBy: 'admin-1',
  }), /not eligible/);
  assert.equal(student.calls.length, 1);

  const inactive = fakeClient(() => ({
    rows: [{ id: 'staff-1', is_active: false, role: 'ustaz' }],
  }));
  await assert.rejects(() => issueSqlStaffAttendanceQrCredential(inactive.client, {
    staffUserId: 'staff-1', issuedBy: 'admin-1',
  }), /not eligible/);
});

test('refuses QR issuance by a non-admin issuer', async () => {
  const { client } = fakeClient((sql) => sql.includes('SELECT a.id')
    ? { rows: [{ id: 'account', is_active: true, role: 'ustaz' }] }
    : { rows: [] });
  await assert.rejects(() => issueSqlStaffAttendanceQrCredential(client, {
    staffUserId: 'staff-1', issuedBy: 'ustaz-1',
  }), /not authorized/);
});

test('revokes after locking target and owner/admin issuer', async () => {
  const { client, calls } = fakeClient((sql) => {
    if (sql.includes('SELECT a.id') && callsCountForAccountLock(calls) === 1) {
      return { rows: [{ id: 'staff-1', is_active: false, role: 'ustaz' }] };
    }
    if (sql.includes('SELECT a.id')) {
      return { rows: [{ id: 'admin-1', is_active: true, role: 'admin' }] };
    }
    return { rows: [], rowCount: 1 };
  });
  assert.equal(await revokeSqlStaffAttendanceQrCredential(client, {
    staffUserId: 'staff-1', revokedBy: 'admin-1',
  }), true);
  assert.match(calls[2].sql, /revoked_at IS NULL/);
});

test('returns false when target account no longer exists', async () => {
  const { client, calls } = fakeClient(() => ({ rows: [] }));
  assert.equal(await revokeSqlStaffAttendanceQrCredential(client, {
    staffUserId: 'deleted', revokedBy: 'admin-1',
  }), false);
  assert.equal(calls.length, 1);
});

test('validates target and issuer IDs before database calls', async () => {
  const { client, calls } = fakeClient(() => ({ rows: [] }));
  await assert.rejects(() => issueSqlStaffAttendanceQrCredential(client, {
    staffUserId: '', issuedBy: 'admin-1',
  }), /Staff user ID/);
  await assert.rejects(() => revokeSqlStaffAttendanceQrCredential(client, {
    staffUserId: 'staff-1', revokedBy: '',
  }), /Revoker ID/);
  assert.equal(calls.length, 0);
});
