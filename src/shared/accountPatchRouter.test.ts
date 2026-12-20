import assert from 'node:assert/strict';
import express, { type RequestHandler } from 'express';
import http from 'node:http';
import test from 'node:test';
import type { AccountRecord, Role, StudentLoginLinkRecord } from './types.ts';
import { createAccountPatchRouter } from './accountPatchRouter.ts';

type FixtureDb = {
  accounts: AccountRecord[];
  students: Array<{ id: string; user_id?: string | null }>;
  studentLoginLinks: StudentLoginLinkRecord[];
  sessions: Record<string, { userId: string; role: Role; createdAt: string }>;
  attendanceHistory: Array<{ id: string; user_id: string }>;
  payrollHistory: Array<{ id: string; user_id: string }>;
  meetingHistory: Array<{ id: string; ustaz_id: string }>;
};

function account(id: string, active = true): AccountRecord {
  return {
    id,
    email: id + '@example.test',
    password: 'hashed-password',
    full_name: 'Staff ' + id,
    phone: '',
    is_active: active,
    roles: ['ustaz'],
    created_at: '2026-01-01T00:00:00.000Z',
  };
}

async function withRouter(
  router: express.Router,
  role: Role,
  run: (baseUrl: string) => Promise<void>
) {
  const app = express();
  app.use(express.json());
  app.use('/api/users', router);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Test server did not bind a TCP port.');
  try {
    await run(`http://127.0.0.1:${address.port}/api/users`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => error ? reject(error) : resolve())
    );
  }
  void role;
}

function makeFixture(role: Role = 'owner') {
  const db: FixtureDb = {
    accounts: [account('staff-1')],
    students: [],
    studentLoginLinks: [{
      id: 'link-1',
      token_hash: 'a'.repeat(64),
      student_id: null,
      user_id: 'staff-1',
      target_role: 'ustaz',
      created_by: 'owner-1',
      created_at: '2026-01-01T00:00:00.000Z',
      expires_at: '2030-01-01T00:00:00.000Z',
      use_count: 0,
      revoked: false,
    }],
    sessions: {
      'session-1': { userId: 'staff-1', role: 'ustaz', createdAt: '2026-12-01T00:00:00.000Z' },
    },
    attendanceHistory: [{ id: 'att-1', user_id: 'staff-1' }],
    payrollHistory: [{ id: 'pay-1', user_id: 'staff-1' }],
    meetingHistory: [{ id: 'meet-1', ustaz_id: 'staff-1' }],
  };

  const requireAuth: RequestHandler = (req, _res, next) => {
    (req as typeof req & { activeRole?: Role; authUser?: AccountRecord }).activeRole = role;
    (req as typeof req & { activeRole?: Role; authUser?: AccountRecord }).authUser = account('owner-1');
    next();
  };

  const router = createAccountPatchRouter({
    requireAuth,
    loadDb: () => db,
    saveDb: () => undefined,
    canManageAccounts: (activeRole) => activeRole === 'owner' || activeRole === 'admin',
    isValidRole: (value): value is Role =>
      typeof value === 'string' &&
      ['owner', 'admin', 'finance', 'supervisor', 'operator', 'media_officer', 'qa', 'ustaz', 'student'].includes(value),
    isAdminOrOwnerRole: (value) => value === 'owner' || value === 'admin',
    isExclusiveAdminEmail: (email) => email === 'exclusive@example.test',
    hashPassword: (value) => 'hashed:' + value,
    sanitizeAccount: (value) => ({ id: value.id, is_active: value.is_active, roles: value.roles }),
  });
  return { db, router };
}

test('HTTP deactivation revokes portal links and sessions but preserves operational history', async () => {
  const { db, router } = makeFixture();
  await withRouter(router, 'owner', async (baseUrl) => {
    const response = await fetch(baseUrl + '/staff-1', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ is_active: false }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      user: { id: 'staff-1', is_active: false, roles: ['ustaz'] },
    });
  });

  assert.equal(db.accounts[0].is_active, false);
  assert.equal(db.accounts[0].sessions_revoked_before !== undefined, true);
  assert.equal(db.studentLoginLinks[0].revoked, true);
  assert.deepEqual(db.sessions, {});
  assert.deepEqual(db.attendanceHistory, [{ id: 'att-1', user_id: 'staff-1' }]);
  assert.deepEqual(db.payrollHistory, [{ id: 'pay-1', user_id: 'staff-1' }]);
  assert.deepEqual(db.meetingHistory, [{ id: 'meet-1', ustaz_id: 'staff-1' }]);
});

test('HTTP reactivation restores the same account without restoring revoked sessions or links', async () => {
  const { db, router } = makeFixture();
  db.accounts[0].is_active = false;
  db.accounts[0].sessions_revoked_before = Date.now();
  db.studentLoginLinks[0].revoked = true;
  db.sessions = {};

  await withRouter(router, 'owner', async (baseUrl) => {
    const response = await fetch(baseUrl + '/staff-1', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ is_active: true }),
    });
    assert.equal(response.status, 200);
  });

  assert.equal(db.accounts[0].id, 'staff-1');
  assert.equal(db.accounts[0].is_active, true);
  assert.equal(db.studentLoginLinks[0].revoked, true);
  assert.deepEqual(db.sessions, {});
});

test('HTTP account patch denies unauthorized roles without mutating data', async () => {
  const { db, router } = makeFixture('ustaz');
  await withRouter(router, 'ustaz', async (baseUrl) => {
    const response = await fetch(baseUrl + '/staff-1', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ is_active: false }),
    });
    assert.equal(response.status, 403);
  });
  assert.equal(db.accounts[0].is_active, true);
  assert.equal(db.studentLoginLinks[0].revoked, false);
  assert.equal(Object.keys(db.sessions).length, 1);
});

test('HTTP account patch rejects malformed status before any mutation', async () => {
  const { db, router } = makeFixture();
  await withRouter(router, 'owner', async (baseUrl) => {
    const response = await fetch(baseUrl + '/staff-1', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ is_active: 'false' }),
    });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: 'INVALID_ACCOUNT_STATUS' });
  });
  assert.equal(db.accounts[0].is_active, true);
  assert.equal(db.studentLoginLinks[0].revoked, false);
  assert.equal(Object.keys(db.sessions).length, 1);
});

test('HTTP account patch rejects duplicate roles without mutating the account', async () => {
  const { db, router } = makeFixture();
  await withRouter(router, 'owner', async (baseUrl) => {
    const response = await fetch(baseUrl + '/staff-1', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ roles: ['ustaz', 'ustaz'] }),
    });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: 'INVALID_ACCOUNT_ROLES' });
  });
  assert.deepEqual(db.accounts[0].roles, ['ustaz']);
});

test('HTTP account patch rejects a student PIN without a linked student account', async () => {
  const { db, router } = makeFixture();
  await withRouter(router, 'owner', async (baseUrl) => {
    const response = await fetch(baseUrl + '/staff-1', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ roles: ['student'], student_pin: '12345' }),
    });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: 'INVALID_STUDENT_PIN' });
  });
  assert.deepEqual(db.accounts[0].roles, ['ustaz']);
  assert.equal(db.accounts[0].student_pin_hash, undefined);
});

test('HTTP account patch returns 404 for a missing account without saving', async () => {
  const { router } = makeFixture();
  await withRouter(router, 'owner', async (baseUrl) => {
    const response = await fetch(baseUrl + '/missing-account', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ full_name: 'Changed Name' }),
    });
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: 'Account not found' });
  });
});


test('HTTP account patch prevents a manager from deactivating their own account', async () => {
  const { db, router } = makeFixture();
  const self = account('owner-1');
  db.accounts.push(self);
  await withRouter(router, 'owner', async (baseUrl) => {
    const response = await fetch(baseUrl + '/owner-1', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ is_active: false }),
    });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: 'CANNOT_DEACTIVATE_PROTECTED_ACCOUNT' });
  });
  assert.equal(self.is_active, true);
  assert.equal(Object.keys(db.sessions).length, 1);
});

test('HTTP account patch prevents deactivation of the exclusive admin account', async () => {
  const { db, router } = makeFixture();
  const exclusiveAdmin = account('exclusive-admin');
  exclusiveAdmin.email = 'exclusive@example.test';
  exclusiveAdmin.roles = ['admin'];
  db.accounts.push(exclusiveAdmin);
  await withRouter(router, 'owner', async (baseUrl) => {
    const response = await fetch(baseUrl + '/exclusive-admin', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ is_active: false }),
    });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: 'CANNOT_DEACTIVATE_PROTECTED_ACCOUNT' });
  });
  assert.equal(exclusiveAdmin.is_active, true);
  assert.equal(Object.keys(db.sessions).length, 1);
});
