import assert from 'node:assert/strict';
import test from 'node:test';
import type { PoolClient } from 'pg';
import {
  issueSqlStaffAttendanceQrCredential,
  listSqlStaffAttendanceQrRoster,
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

function accountRows(id: string) {
  if (id === 'staff-1') return [{ id, is_active: true, role: 'ustaz' }];
  if (id === 'admin-1') return [{ id, is_active: true, role: 'owner' }, { id, is_active: true, role: 'admin' }];
  if (id === 'ustaz-1') return [{ id, is_active: true, role: 'ustaz' }];
  return [];
}


test('builds a privacy-minimal SQL staff QR roster and excludes inactive/student-only accounts', async () => {
  const { client, calls } = fakeClient((sql) => {
    if (sql.includes('array_agg')) {
      return { rows: [
        { id: 'ustaz-1', is_active: true, roles: ['ustaz'] },
        { id: 'finance-1', is_active: true, roles: ['finance'] },
        { id: 'student-1', is_active: true, roles: ['student'] },
        { id: 'inactive-1', is_active: false, roles: ['operator'] },
      ] };
    }
    return { rows: [] };
  });
  const result = await listSqlStaffAttendanceQrRoster(client);
  assert.deepEqual(result.eligible, [
    { staffUserId: 'finance-1', roles: ['finance'] },
    { staffUserId: 'ustaz-1', roles: ['ustaz'] },
  ]);
  assert.deepEqual(result.excluded, {
    inactive: 1, studentOnly: 1, invalidIds: 0, invalidRoleSets: 0,
  });
  assert.equal(result.safeToIssue, true);
  assert.equal(calls.length, 1);
  assert.doesNotMatch(calls[0].sql, /email|password|student_pin/);
});

test('marks the SQL roster unsafe when malformed IDs or roles are encountered', async () => {
  const { client } = fakeClient(() => ({ rows: [
    { id: ' padded-id ', is_active: true, roles: ['ustaz'] },
    { id: 'bad-role', is_active: true, roles: ['superuser'] },
  ] }));
  const result = await listSqlStaffAttendanceQrRoster(client);
  assert.deepEqual(result.eligible, []);
  assert.equal(result.excluded.invalidIds, 1);
  assert.equal(result.excluded.invalidRoleSets, 1);
  assert.equal(result.safeToIssue, false);
});

test('issues an opaque QR token only for active staff and an active owner/admin issuer', async () => {
  const { client, calls } = fakeClient((sql, values) => {
    if (sql.includes('SELECT a.id')) return { rows: accountRows(String(values?.[0] ?? '')) };
    return { rows: [{ staff_user_id: 'staff-1', issued_by: 'admin-1' }], rowCount: 1 };
  });
  const result = await issueSqlStaffAttendanceQrCredential(client, {
    staffUserId: 'staff-1', issuedBy: 'admin-1',
  });
  assert.match(result.token, /^alf-staff-v1\./);
  assert.equal(result.staffUserId, 'staff-1');
  assert.equal(result.issuedBy, 'admin-1');
  assert.equal(calls.length, 3);
  assert.deepEqual(calls[0].values, ['admin-1']);
  assert.deepEqual(calls[1].values, ['staff-1']);
  assert.deepEqual(calls[2].values?.slice(0, 1), ['staff-1']);
  assert.doesNotMatch(calls[2].sql, /token\s*[,)]/i);
});

test('refuses QR issuance for student-only, inactive, or unknown target accounts', async () => {
  const student = fakeClient((sql, values) => sql.includes('SELECT a.id')
    ? { rows: String(values?.[0]) === 'admin-1' ? accountRows('admin-1') : [{ id: 'staff-1', is_active: true, role: 'student' }] }
    : { rows: [] });
  await assert.rejects(() => issueSqlStaffAttendanceQrCredential(student.client, {
    staffUserId: 'staff-1', issuedBy: 'admin-1',
  }), /not eligible/);
  assert.equal(student.calls.length, 2);

  const inactive = fakeClient((sql, values) => sql.includes('SELECT a.id')
    ? { rows: String(values?.[0]) === 'admin-1'
        ? accountRows('admin-1')
        : [{ id: 'staff-1', is_active: false, role: 'ustaz' }] }
    : { rows: [] });
  await assert.rejects(() => issueSqlStaffAttendanceQrCredential(inactive.client, {
    staffUserId: 'staff-1', issuedBy: 'admin-1',
  }), /not eligible/);
});

test('refuses QR issuance by a non-admin issuer', async () => {
  const { client } = fakeClient((sql, values) => {
    if (!sql.includes('SELECT a.id')) return { rows: [] };
    const id = String(values?.[0] ?? '');
    return { rows: accountRows(id) };
  });
  await assert.rejects(() => issueSqlStaffAttendanceQrCredential(client, {
    staffUserId: 'staff-1', issuedBy: 'ustaz-1',
  }), /not authorized/);
});

test('revokes after locking target and owner/admin issuer', async () => {
  const { client, calls } = fakeClient((sql, values) => {
    if (sql.includes('SELECT a.id')) return { rows: accountRows(String(values?.[0] ?? '')) };
    return { rows: [], rowCount: 1 };
  });
  assert.equal(await revokeSqlStaffAttendanceQrCredential(client, {
    staffUserId: 'staff-1', revokedBy: 'admin-1',
  }), true);
  assert.deepEqual(calls[0].values, ['admin-1']);
  assert.deepEqual(calls[1].values, ['staff-1']);
  assert.match(calls[2].sql, /revoked_at IS NULL/);
});

test('returns false when target account no longer exists after validating issuer', async () => {
  const { client, calls } = fakeClient((sql, values) => {
    if (!sql.includes('SELECT a.id')) return { rows: [] };
    return { rows: String(values?.[0]) === 'admin-1' ? accountRows('admin-1') : [] };
  });
  assert.equal(await revokeSqlStaffAttendanceQrCredential(client, {
    staffUserId: 'deleted', revokedBy: 'admin-1',
  }), false);
  assert.deepEqual(calls.map((call) => call.values), [['admin-1'], ['deleted']]);
});

test('validates target and issuer IDs before database calls', async () => {
  const { client, calls } = fakeClient(() => ({ rows: [] }));
  await assert.rejects(() => issueSqlStaffAttendanceQrCredential(client, {
    staffUserId: '', issuedBy: 'admin-1',
  }), /Staff user ID/);
  await assert.rejects(() => issueSqlStaffAttendanceQrCredential(client, {
    staffUserId: ' staff-1 ', issuedBy: 'admin-1',
  }), /Staff user ID/);
  await assert.rejects(() => revokeSqlStaffAttendanceQrCredential(client, {
    staffUserId: 'staff-1', revokedBy: '',
  }), /Revoker ID/);
  assert.equal(calls.length, 0);
});
