import assert from 'node:assert/strict';
import test from 'node:test';
import type { PoolClient } from 'pg';
import {
  findSqlAccountByEmailForAuth,
  lockEligibleSqlStaffAccount,
  lockSqlAppAccount,
  replaceSqlAppAccountRoles,
  setSqlAppAccountActive,
  softDeleteSqlAppAccount,
  updateSqlAppAccountPassword,
} from './appAccount.ts';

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

test('locks account row and returns only validated current roles', async () => {
  const { client, calls } = fakeClient((sql) => {
    assert.match(sql, /FOR UPDATE OF a/);
    assert.match(sql, /sessions_revoked_before/);
    return {
      rows: [
        { id: 'staff-1', is_active: true, role: 'finance' },
        { id: 'staff-1', is_active: true, role: 'ustaz' },
      ],
    };
  });
  assert.deepEqual(await lockSqlAppAccount(client, 'staff-1'), {
    id: 'staff-1',
    is_active: true,
    roles: ['finance', 'ustaz'],
    sessions_revoked_before: null,
  });
  assert.equal(calls.length, 1);
});

test('returns null for unknown accounts and rejects malformed database roles', async () => {
  const missing = fakeClient(() => ({ rows: [] }));
  assert.equal(await lockSqlAppAccount(missing.client, 'missing'), null);

  const malformed = fakeClient(() => ({
    rows: [{ id: 'staff-1', is_active: true, role: 'superuser' }],
  }));
  await assert.rejects(() => lockSqlAppAccount(malformed.client, 'staff-1'), /unsupported role/);

  const malformedCutoff = fakeClient(() => ({
    rows: [{ id: 'staff-1', is_active: true, role: 'finance', sessions_revoked_before: 'not-a-date' }],
  }));
  await assert.rejects(() => lockSqlAppAccount(malformedCutoff.client, 'staff-1'), /revocation cutoff is malformed/);
});

test('staff eligibility rejects inactive and student-only accounts', async () => {
  const inactive = fakeClient(() => ({
    rows: [{ id: 'staff-1', is_active: false, role: 'ustaz' }],
  }));
  assert.equal(await lockEligibleSqlStaffAccount(inactive.client, 'staff-1'), null);

  const student = fakeClient(() => ({
    rows: [{ id: 'student-1', is_active: true, role: 'student' }],
  }));
  assert.equal(await lockEligibleSqlStaffAccount(student.client, 'student-1'), null);
});

test('replacing roles revokes sessions for removed roles', async () => {
  const { client, calls } = fakeClient((sql) => {
    if (sql.includes('SELECT a.id')) {
      return { rows: [{ id: 'staff-1', is_active: true, role: 'ustaz' }] };
    }
    return { rows: [], rowCount: 1 };
  });
  assert.equal(await replaceSqlAppAccountRoles(client, 'staff-1', ['finance']), true);
  assert.equal(calls.some((call) => call.sql.includes('DELETE FROM app_account_roles')), true);
  assert.equal(calls.some((call) => call.sql.includes('UPDATE app_sessions')), true);
  assert.equal(calls.some((call) => call.sql.includes('UPDATE staff_attendance_qr_credentials')), false);
});

test('changing an account to student-only also revokes its staff QR credential', async () => {
  const { client, calls } = fakeClient((sql) => {
    if (sql.includes('SELECT a.id')) {
      return { rows: [{ id: 'staff-1', is_active: true, role: 'ustaz' }] };
    }
    return { rows: [], rowCount: 1 };
  });
  assert.equal(await replaceSqlAppAccountRoles(client, 'staff-1', ['student']), true);
  assert.equal(calls.some((call) => call.sql.includes('UPDATE staff_attendance_qr_credentials')), true);
});


test('password rotation updates the hash and revokes all SQL sessions atomically', async () => {
  const nextHash = 'scrypt:' + 'c'.repeat(32) + ':' + 'd'.repeat(128);
  const { client, calls } = fakeClient((sql) => {
    if (sql.includes('SELECT a.id')) {
      return { rows: [{ id: 'staff-1', is_active: true, role: 'ustaz' }] };
    }
    return { rows: [], rowCount: 1 };
  });
  assert.equal(await updateSqlAppAccountPassword(client, 'staff-1', nextHash), true);
  const passwordUpdate = calls.find((call) => call.sql.includes('UPDATE app_accounts'));
  assert.match(passwordUpdate?.sql ?? '', /password_hash = \$2/);
  assert.match(passwordUpdate?.sql ?? '', /sessions_revoked_before = clock_timestamp\(\)/);
  assert.deepEqual(passwordUpdate?.values, ['staff-1', nextHash]);
  const sessionRevoke = calls.find((call) => call.sql.includes('UPDATE app_sessions'));
  assert.match(sessionRevoke?.sql ?? '', /revoked_at = COALESCE/);
  assert.deepEqual(sessionRevoke?.values, ['staff-1']);
  assert.equal(calls.length, 3);
});

test('password rotation rejects malformed hashes and does not mutate inactive or missing accounts', async () => {
  const invalid = fakeClient(() => ({ rows: [] }));
  await assert.rejects(
    () => updateSqlAppAccountPassword(invalid.client, 'staff-1', 'plaintext'),
    /password hash is malformed/
  );
  assert.equal(invalid.calls.length, 0);

  const inactive = fakeClient((sql) => sql.includes('SELECT a.id')
    ? { rows: [{ id: 'staff-1', is_active: false, role: 'ustaz' }] }
    : { rows: [], rowCount: 1 });
  assert.equal(
    await updateSqlAppAccountPassword(inactive.client, 'staff-1', 'scrypt:' + 'c'.repeat(32) + ':' + 'd'.repeat(128)),
    false
  );
  assert.equal(inactive.calls.length, 1);

  const missing = fakeClient(() => ({ rows: [] }));
  assert.equal(
    await updateSqlAppAccountPassword(missing.client, 'missing', 'scrypt:' + 'c'.repeat(32) + ':' + 'd'.repeat(128)),
    false
  );
  assert.equal(missing.calls.length, 1);
});

test('deactivating an account revokes sessions and QR credentials', async () => {
  const { client, calls } = fakeClient((sql) => {
    if (sql.includes('SELECT a.id')) {
      return { rows: [{ id: 'staff-1', is_active: true, role: 'operator' }] };
    }
    return { rows: [], rowCount: 1 };
  });
  assert.equal(await setSqlAppAccountActive(client, 'staff-1', false), true);
  assert.equal(calls.some((call) => call.sql.includes('sessions_revoked_before')), true);
  assert.equal(calls.some((call) => call.sql.includes('UPDATE app_sessions')), true);
  assert.equal(calls.some((call) => call.sql.includes('UPDATE staff_attendance_qr_credentials')), true);
});

test('validates roles and identifiers before any database call', async () => {
  const { client, calls } = fakeClient(() => ({ rows: [] }));
  await assert.rejects(() => replaceSqlAppAccountRoles(client, 'staff-1', []), /At least one/);
  await assert.rejects(() => replaceSqlAppAccountRoles(client, 'staff-1', ['superuser']), /unsupported/);
  await assert.rejects(() => replaceSqlAppAccountRoles(client, 'staff-1', ['ustaz', 'ustaz']), /duplicates/);
  await assert.rejects(() => setSqlAppAccountActive(client, '', false), /User ID/);
  await assert.rejects(() => setSqlAppAccountActive(client, ' staff-1 ', false), /User ID/);
  assert.equal(calls.length, 0);
});

test('soft deletion preserves account history while revoking sessions and QR credentials', async () => {
  const { client, calls } = fakeClient((sql) => {
    if (sql.includes('SELECT a.id')) {
      return { rows: [{ id: 'staff-1', is_active: true, role: 'operator' }] };
    }
    return { rows: [], rowCount: 1 };
  });
  assert.equal(await softDeleteSqlAppAccount(client, 'staff-1'), true);
  const accountUpdate = calls.find((call) => call.sql.includes('UPDATE app_accounts'));
  assert.match(accountUpdate?.sql ?? '', /deleted_at = COALESCE/);
  assert.equal(calls.some((call) => call.sql.includes('UPDATE app_sessions')), true);
  assert.equal(calls.some((call) => call.sql.includes('UPDATE staff_attendance_qr_credentials')), true);
  assert.equal(calls.some((call) => call.sql.trimStart().startsWith('DELETE FROM app_accounts')), false);
});

test('finds an active SQL account by normalized email for password sign-in', async () => {
  const createdAt = new Date('2026-01-01T00:00:00.000Z');
  const { client, calls } = fakeClient((sql, values) => {
    assert.match(sql, /email_normalized = \$1/);
    assert.match(sql, /is_active = TRUE/);
    assert.match(sql, /deleted_at IS NULL/);
    return { rows: [
      {
        id: 'staff-1',
        email_normalized: 'staff@example.test',
        password_hash: 'scrypt:' + 'a'.repeat(32) + ':' + 'b'.repeat(128),
        full_name: 'Staff One',
        phone: '',
        is_active: true,
        student_id: null,
        student_pin_hash: null,
        created_at: createdAt,
        sessions_revoked_before: null,
        role: 'finance',
      },
    ] };
  });
  const account = await findSqlAccountByEmailForAuth(client, ' Staff@Example.Test ');
  assert.equal(calls[0]?.values?.[0], 'staff@example.test');
  assert.deepEqual(account, {
    id: 'staff-1',
    email: 'staff@example.test',
    password: 'scrypt:' + 'a'.repeat(32) + ':' + 'b'.repeat(128),
    full_name: 'Staff One',
    phone: '',
    is_active: true,
    roles: ['finance'],
    student_id: null,
    student_pin_hash: null,
    sessions_revoked_before: undefined,
    created_at: createdAt.toISOString(),
  });
});

test('email sign-in lookup rejects malformed password hash records', async () => {
  const malformed = fakeClient(() => ({ rows: [{
    id: 'staff-1',
    email_normalized: 'staff@example.test',
    password_hash: 'not-a-scrypt-hash',
    full_name: 'Staff One',
    phone: '',
    is_active: true,
    student_id: null,
    student_pin_hash: null,
    created_at: new Date('2026-01-01T00:00:00.000Z'),
    sessions_revoked_before: null,
    role: 'finance',
  }] }));
  await assert.rejects(
    () => findSqlAccountByEmailForAuth(malformed.client, 'staff@example.test'),
    /auth record is malformed/
  );
});

test('email sign-in lookup rejects malformed input, missing accounts and invalid role rows', async () => {
  const missing = fakeClient(() => ({ rows: [] }));
  await assert.rejects(() => findSqlAccountByEmailForAuth(missing.client, '  '), /Email/);
  assert.equal(await findSqlAccountByEmailForAuth(missing.client, 'missing@example.test'), null);

  const malformed = fakeClient(() => ({ rows: [{
    id: 'staff-1',
    email_normalized: 'staff@example.test',
    password_hash: 'scrypt:' + 'a'.repeat(32) + ':' + 'b'.repeat(128),
    full_name: 'Staff One',
    phone: '',
    is_active: true,
    student_id: null,
    student_pin_hash: null,
    created_at: new Date('2026-01-01T00:00:00.000Z'),
    sessions_revoked_before: null,
    role: 'superuser',
  }] }));
  await assert.rejects(() => findSqlAccountByEmailForAuth(malformed.client, 'staff@example.test'), /roles are malformed/);
});
