import assert from 'node:assert/strict';
import express, { type RequestHandler, type Router } from 'express';
import type { PoolClient } from 'pg';
import test from 'node:test';
import type { AccountRecord } from './types.ts';
import { createStaffAttendanceQrCredential } from './staffAttendanceQr.ts';
import { createStaffAttendanceQrRouter, StaffAttendanceQrRateLimiter } from './staffAttendanceQrRouter.ts';
import type { SessionAuthedRequest } from './sessionAuthMiddleware.ts';

function account(id: string, roles: AccountRecord['roles']): AccountRecord {
  return {
    id,
    email: id + '@example.test',
    password: 'scrypt:' + 'a'.repeat(32) + ':' + 'b'.repeat(128),
    full_name: id,
    phone: '',
    is_active: true,
    roles,
    created_at: '2026-01-01T00:00:00.000Z',
  };
}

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

async function withServer(
  router: Router,
  run: (baseUrl: string) => Promise<void>
) {
  const app = express();
  app.use(express.json(), router);
  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Test server did not bind a TCP port.');
    await run('http://127.0.0.1:' + address.port);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

function authMiddleware(role: 'owner' | 'admin' | 'finance' = 'owner'): RequestHandler {
  return (req, _res, next) => {
    const auth = req as SessionAuthedRequest;
    auth.authUser = account('admin-1', [role]);
    auth.activeRole = role;
    next();
  };
}

function transaction(client: PoolClient) {
  return async <T>(work: (client: PoolClient) => Promise<T>): Promise<T> => work(client);
}

test('rate limiter enforces a window and keeps its key store bounded', () => {
  let now = 0;
  const limiter = new StaffAttendanceQrRateLimiter({
    limit: 2,
    windowMs: 1_000,
    maxEntries: 2,
    now: () => now,
  });
  assert.equal(limiter.allow('ip-1'), true);
  assert.equal(limiter.allow('ip-1'), true);
  assert.equal(limiter.allow('ip-1'), false);
  now = 1_000;
  assert.equal(limiter.allow('ip-1'), true);
  for (let i = 0; i < 20; i++) limiter.allow('ip-' + i);
  assert.ok(limiter.size <= 2);
});

test('admin QR routes issue once, return a privacy-minimal roster, and revoke credentials', async () => {
  const { client, calls } = fakeClient((sql, values) => {
    if (sql.includes('array_agg')) {
      return { rows: [{ id: 'staff-1', is_active: true, roles: ['ustaz'] }] };
    }
    if (sql.includes('SELECT a.id')) {
      const id = String(values?.[0] ?? '');
      if (id === 'admin-1') return { rows: [{ id, is_active: true, role: 'owner' }] };
      if (id === 'staff-1') return { rows: [{ id, is_active: true, role: 'ustaz' }] };
    }
    if (sql.includes('INSERT INTO staff_attendance_qr_credentials')) {
      return { rows: [{ staff_user_id: 'staff-1', issued_by: 'admin-1' }], rowCount: 1 };
    }
    if (sql.includes('UPDATE staff_attendance_qr_credentials')) return { rows: [], rowCount: 1 };
    return { rows: [] };
  });
  const router = createStaffAttendanceQrRouter({
    requireAuth: authMiddleware('owner'),
    withTransaction: transaction(client),
  });

  await withServer(router, async (baseUrl) => {
    const issued = await fetch(baseUrl + '/staff-attendance/qr/credentials', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ staffUserId: 'staff-1' }),
    });
    assert.equal(issued.status, 201);
    const issuedBody = await issued.json() as { token: string; staffUserId: string };
    assert.match(issuedBody.token, /^alf-staff-v1\./);
    assert.equal(issuedBody.staffUserId, 'staff-1');

    const roster = await fetch(baseUrl + '/staff-attendance/qr/roster');
    assert.equal(roster.status, 200);
    const rosterBody = await roster.json() as { eligible: Array<{ staffUserId: string }> };
    assert.deepEqual(rosterBody.eligible, [{ staffUserId: 'staff-1', roles: ['ustaz'] }]);
    assert.equal(JSON.stringify(rosterBody).includes('password'), false);

    const revoked = await fetch(baseUrl + '/staff-attendance/qr/credentials/staff-1', { method: 'DELETE' });
    assert.equal(revoked.status, 200);
    assert.deepEqual(await revoked.json(), { revoked: true });
  });

  assert.ok(calls.some((call) => call.sql.includes('INSERT INTO staff_attendance_qr_credentials')));
  assert.ok(calls.some((call) => call.sql.includes('UPDATE staff_attendance_qr_credentials')));
});

test('admin QR routes reject non-manager roles before database access', async () => {
  const { client, calls } = fakeClient(() => ({ rows: [] }));
  const router = createStaffAttendanceQrRouter({
    requireAuth: authMiddleware('finance'),
    withTransaction: transaction(client),
  });
  await withServer(router, async (baseUrl) => {
    const response = await fetch(baseUrl + '/staff-attendance/qr/roster');
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { error: 'FORBIDDEN' });
  });
  assert.equal(calls.length, 0);
});

test('scan routes record check-in and check-out without returning staff identity', async () => {
  const credential = createStaffAttendanceQrCredential();
  const checkedAt = new Date('2026-12-18T18:00:00.000Z');
  const checkedOutAt = new Date('2026-12-18T20:30:00.000Z');
  const { client, calls } = fakeClient((sql) => {
    if (sql.includes('FROM staff_attendance_qr_credentials')) {
      return { rows: [{ staff_user_id: 'staff-1', issued_by: 'admin-1' }] };
    }
    if (sql.includes('SELECT a.id')) {
      return { rows: [{ id: 'staff-1', is_active: true, role: 'ustaz' }] };
    }
    if (sql.includes('INSERT INTO staff_attendance_records')) {
      return { rows: [{
        id: 'record-1', staff_user_id: 'staff-1', attendance_date: '2026-12-18',
        status: 'present', check_in_at: checkedAt, check_out_at: null,
      }] };
    }
    if (sql.includes('UPDATE staff_attendance_records')) {
      return { rows: [{
        id: 'record-1', staff_user_id: 'staff-1', attendance_date: '2026-12-18',
        status: 'present', check_in_at: checkedAt, check_out_at: checkedOutAt,
      }] };
    }
    return { rows: [] };
  });
  const router = createStaffAttendanceQrRouter({
    requireAuth: authMiddleware(),
    withTransaction: transaction(client),
    now: (() => {
      let index = 0;
      return () => index++ === 0 ? checkedAt : checkedOutAt;
    })(),
  });

  await withServer(router, async (baseUrl) => {
    const checkIn = await fetch(baseUrl + '/staff-attendance/qr/check-in', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: credential.token }),
    });
    assert.equal(checkIn.status, 200);
    const checkInBody = await checkIn.json() as Record<string, unknown>;
    assert.equal(checkInBody.status, 'recorded');
    assert.equal(checkInBody.attendanceDate, '2026-12-18');
    assert.equal('staffUserId' in checkInBody, false);
    assert.equal('staff_user_id' in checkInBody, false);

    const checkOut = await fetch(baseUrl + '/staff-attendance/qr/check-out', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: credential.token }),
    });
    assert.equal(checkOut.status, 200);
    const checkOutBody = await checkOut.json() as Record<string, unknown>;
    assert.equal(checkOutBody.status, 'recorded');
    assert.equal(checkOutBody.attendanceDate, '2026-12-18');
    assert.equal('staffUserId' in checkOutBody, false);
    assert.equal('staff_user_id' in checkOutBody, false);
  });

  assert.ok(calls.some((call) => call.sql.includes('INSERT INTO staff_attendance_records')));
  assert.ok(calls.some((call) => call.sql.includes('UPDATE staff_attendance_records')));
});

test('scan routes return generic invalid responses and enforce per-token rate limits', async () => {
  const credential = createStaffAttendanceQrCredential();
  const { client, calls } = fakeClient(() => ({ rows: [] }));
  const router = createStaffAttendanceQrRouter({
    requireAuth: authMiddleware(),
    withTransaction: transaction(client),
    rateLimiter: new StaffAttendanceQrRateLimiter({ limit: 1, windowMs: 60_000 }),
  });
  await withServer(router, async (baseUrl) => {
    const invalid = await fetch(baseUrl + '/staff-attendance/qr/check-in', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: credential.token }),
    });
    assert.equal(invalid.status, 401);
    assert.deepEqual(await invalid.json(), { status: 'invalid' });

    const limited = await fetch(baseUrl + '/staff-attendance/qr/check-in', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: credential.token }),
    });
    assert.equal(limited.status, 429);
    assert.deepEqual(await limited.json(), { error: 'RATE_LIMITED' });
  });
  assert.equal(calls.length, 1);
});

test('malformed QR tokens are rejected without a database lookup', async () => {
  const { client, calls } = fakeClient(() => ({ rows: [] }));
  const router = createStaffAttendanceQrRouter({
    requireAuth: authMiddleware(),
    withTransaction: transaction(client),
  });
  await withServer(router, async (baseUrl) => {
    const response = await fetch(baseUrl + '/staff-attendance/qr/check-in', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: 'not-a-qr-token' }),
    });
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { status: 'invalid' });
  });
  assert.equal(calls.length, 0);
});

test('scan routes fail closed when the SQL transaction is unavailable', async () => {
  const credential = createStaffAttendanceQrCredential();
  const router = createStaffAttendanceQrRouter({
    requireAuth: authMiddleware(),
    withTransaction: async () => { throw new Error('private SQL error'); },
    now: () => new Date('2026-12-18T08:00:00.000Z'),
  });
  await withServer(router, async (baseUrl) => {
    const response = await fetch(baseUrl + '/staff-attendance/qr/check-in', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: credential.token }),
    });
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: 'SERVICE_UNAVAILABLE' });
  });
});
