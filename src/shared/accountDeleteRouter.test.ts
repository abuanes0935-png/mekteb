import assert from 'node:assert/strict';
import express, { type RequestHandler } from 'express';
import http from 'node:http';
import test from 'node:test';
import type { AccountRecord, Role } from './types.ts';
import { createAccountDeleteRouter } from './accountDeleteRouter.ts';

function account(id: string, email = id + '@example.test'): AccountRecord {
  return {
    id, email, password: 'hashed-password', full_name: 'Staff ' + id, phone: '',
    is_active: true, roles: ['ustaz'], created_at: '2026-01-01T00:00:00.000Z',
  };
}

async function withServer(router: express.Router, run: (url: string) => Promise<void>) {
  const app = express();
  app.use('/api/users', router);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Test server did not bind a TCP port.');
  try {
    await run('http://127.0.0.1:' + address.port + '/api/users');
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => error ? reject(error) : resolve())
    );
  }
}

function fixture(role: Role = 'owner') {
  const staff = account('staff-1');
  const db = {
    accounts: [staff],
    studentLoginLinks: [
      { user_id: 'staff-1', revoked: false },
      { user_id: 'other-1', revoked: false },
    ],
    sessions: {
      staff: { userId: 'staff-1' },
      other: { userId: 'other-1' },
    },
    attendance: [{ id: 'att-1', user_id: 'staff-1' }],
    payroll: [{ id: 'pay-1', user_id: 'staff-1' }],
    meetingAssignments: [{ id: 'meet-1', ustaz_id: 'staff-1' }],
    ustazSlots: [{ id: 'slot-1', ustaz_id: 'staff-1' }],
  };
  const auth: RequestHandler = (req, _res, next) => {
    const request = req as typeof req & { activeRole?: Role; authUser?: AccountRecord };
    request.activeRole = role;
    request.authUser = account('owner-1');
    next();
  };
  let saves = 0;
  const router = createAccountDeleteRouter({
    requireAuth: auth,
    loadDb: () => db,
    saveDb: () => { saves += 1; },
    canDeleteAccounts: (activeRole) => activeRole === 'owner' || activeRole === 'admin',
    isExclusiveAdminEmail: (email) => email === 'exclusive@example.test',
    now: () => 123456,
  });
  return { db, router, staff, saves: () => saves };
}

test('DELETE compatibility route deactivates account, revokes access, and preserves history', async () => {
  const { db, router, staff, saves } = fixture();
  const history = structuredClone({
    attendance: db.attendance, payroll: db.payroll,
    meetingAssignments: db.meetingAssignments, ustazSlots: db.ustazSlots,
  });
  await withServer(router, async (url) => {
    const response = await fetch(url + '/staff-1', { method: 'DELETE' });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, deactivated: true });
  });
  assert.equal(staff.is_active, false);
  assert.equal(staff.sessions_revoked_before, 123456);
  assert.deepEqual(db.studentLoginLinks, [
    { user_id: 'staff-1', revoked: true },
    { user_id: 'other-1', revoked: false },
  ]);
  assert.deepEqual(db.sessions, { other: { userId: 'other-1' } });
  assert.deepEqual({
    attendance: db.attendance, payroll: db.payroll,
    meetingAssignments: db.meetingAssignments, ustazSlots: db.ustazSlots,
  }, history);
  assert.equal(saves(), 1);
});

test('DELETE rejects unauthorized roles without changing or saving anything', async () => {
  const { db, router, staff, saves } = fixture('ustaz');
  await withServer(router, async (url) => {
    const response = await fetch(url + '/staff-1', { method: 'DELETE' });
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { error: 'Forbidden' });
  });
  assert.equal(staff.is_active, true);
  assert.equal(db.studentLoginLinks[0].revoked, false);
  assert.equal(Object.keys(db.sessions).length, 2);
  assert.equal(saves(), 0);
});

test('DELETE rejects self-deactivation and the exclusive admin without side effects', async () => {
  const { db, router, saves } = fixture();
  const owner = account('owner-1');
  const exclusive = account('exclusive-1', 'exclusive@example.test');
  db.accounts.push(owner, exclusive);
  await withServer(router, async (url) => {
    const self = await fetch(url + '/owner-1', { method: 'DELETE' });
    assert.equal(self.status, 400);
    assert.deepEqual(await self.json(), { error: 'CANNOT_DELETE_SELF' });
    const protectedAdmin = await fetch(url + '/exclusive-1', { method: 'DELETE' });
    assert.equal(protectedAdmin.status, 400);
  });
  assert.equal(owner.is_active, true);
  assert.equal(exclusive.is_active, true);
  assert.equal(saves(), 0);
});

test('DELETE returns 404 for a missing account without saving', async () => {
  const { router, saves } = fixture();
  await withServer(router, async (url) => {
    const response = await fetch(url + '/missing', { method: 'DELETE' });
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: 'Account not found' });
  });
  assert.equal(saves(), 0);
});
