import assert from 'node:assert/strict';
import express, { type RequestHandler } from 'express';
import http from 'node:http';
import test from 'node:test';
import { createIpRateLimiter, createStaffAttendanceQrRouter } from './staffAttendanceQrRouter.ts';

async function withServer(
  router: express.Router,
  run: (baseUrl: string) => Promise<void>
) {
  const app = express();
  app.use(express.json());
  app.use('/api/staff-attendance/qr', router);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Test server did not bind a TCP port.');
  try {
    await run(`http://127.0.0.1:${address.port}/api/staff-attendance/qr`);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

function fakeAuth(role = 'owner'): RequestHandler {
  return (req, _res, next) => {
    (req as typeof req & { activeRole?: string; authUser?: { id: string } }).activeRole = role;
    (req as typeof req & { activeRole?: string; authUser?: { id: string } }).authUser = { id: 'admin-1' };
    next();
  };
}

test('feature gate keeps every SQL-backed QR route disabled by default', async () => {
  const router = createStaffAttendanceQrRouter({
    enabled: false,
    requireAuth: fakeAuth(),
    issue: async () => ({ token: 'secret-token' }),
    revoke: async () => true,
    checkIn: async () => ({ status: 'invalid' }),
    checkOut: async () => ({ status: 'invalid' }),
  });
  await withServer(router, async (baseUrl) => {
    for (const path of ['/issue', '/revoke', '/check-in', '/check-out']) {
      const response = await fetch(baseUrl + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
      assert.equal(response.status, 503);
      assert.deepEqual(await response.json(), { error: 'STAFF_ATTENDANCE_QR_NOT_ENABLED' });
    }
  });
});

test('QR management requires owner/admin role and returns the raw token only to the issuer', async () => {
  let issueCalls = 0;
  const router = createStaffAttendanceQrRouter({
    enabled: true,
    requireAuth: fakeAuth('ustaz'),
    issue: async () => { issueCalls += 1; return { token: 'one-time-secret' }; },
    revoke: async () => true,
    checkIn: async () => ({ status: 'invalid' }),
    checkOut: async () => ({ status: 'invalid' }),
  });
  await withServer(router, async (baseUrl) => {
    const response = await fetch(baseUrl + '/issue', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ staffUserId: 'staff-1' }),
    });
    assert.equal(response.status, 403);
    assert.equal(issueCalls, 0);
  });

  const adminRouter = createStaffAttendanceQrRouter({
    enabled: true,
    requireAuth: fakeAuth('admin'),
    issue: async ({ staffUserId, issuedBy }) => {
      assert.equal(staffUserId, 'staff-1');
      assert.equal(issuedBy, 'admin-1');
      return { token: 'one-time-secret' };
    },
    revoke: async () => true,
    checkIn: async () => ({ status: 'invalid' }),
    checkOut: async () => ({ status: 'invalid' }),
  });
  await withServer(adminRouter, async (baseUrl) => {
    const response = await fetch(baseUrl + '/issue', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ staffUserId: 'staff-1' }),
    });
    assert.equal(response.status, 201);
    assert.deepEqual(await response.json(), { ok: true, token: 'one-time-secret' });
  });
});

test('scan endpoints hash the token, use Addis date, and map generic errors', async () => {
  const seen: Array<{ tokenHash: string; attendanceDate: string }> = [];
  const router = createStaffAttendanceQrRouter({
    enabled: true,
    requireAuth: fakeAuth(),
    issue: async () => ({ token: 'secret' }),
    revoke: async () => true,
    hashToken: (token) => token === 'presented-token' ? 'a'.repeat(64) : null,
    now: () => new Date('2026-12-18T21:15:00.000Z'),
    getAttendanceDate: () => '2026-12-19',
    checkIn: async (input) => {
      seen.push({ tokenHash: input.tokenHash, attendanceDate: input.attendanceDate });
      return { status: 'already_recorded' };
    },
    checkOut: async (input) => {
      seen.push({ tokenHash: input.tokenHash, attendanceDate: input.attendanceDate });
      return { status: 'invalid' };
    },
  });
  await withServer(router, async (baseUrl) => {
    const checkIn = await fetch(baseUrl + '/check-in', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: 'presented-token' }),
    });
    assert.equal(checkIn.status, 409);
    assert.deepEqual(await checkIn.json(), { error: 'ATTENDANCE_ALREADY_RECORDED' });

    const invalid = await fetch(baseUrl + '/check-out', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: 'not-a-token' }),
    });
    assert.equal(invalid.status, 401);
    assert.deepEqual(await invalid.json(), { error: 'INVALID_QR' });
  });
  assert.deepEqual(seen, [{ tokenHash: 'a'.repeat(64), attendanceDate: '2026-12-19' }]);
});

test('scan endpoints apply an IP-based per-process attempt limit', async () => {
  let scanCalls = 0;
  const router = createStaffAttendanceQrRouter({
    enabled: true,
    requireAuth: fakeAuth(),
    issue: async () => ({ token: 'secret' }),
    revoke: async () => true,
    hashToken: () => 'b'.repeat(64),
    getAttendanceDate: () => '2026-12-18',
    checkIn: async () => { scanCalls += 1; return { status: 'invalid' }; },
    checkOut: async () => ({ status: 'invalid' }),
    maxScanAttemptsPerMinute: 2,
  });
  await withServer(router, async (baseUrl) => {
    for (let i = 0; i < 3; i += 1) {
      const response = await fetch(baseUrl + '/check-in', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: 'token' }),
      });
      assert.equal(response.status, i < 2 ? 401 : 429);
    }
  });
  assert.equal(scanCalls, 2);
});

test('bounds rate limiter memory when source addresses rotate', () => {
  const allow = createIpRateLimiter(2, 2);
  const request = (ip: string) => ({ ip, socket: { remoteAddress: ip } }) as unknown as import('express').Request;
  assert.equal(allow(request('192.0.2.1')), true);
  assert.equal(allow(request('192.0.2.2')), true);
  assert.equal(allow(request('192.0.2.3')), false);
  assert.equal(allow(request('192.0.2.1')), true);
  assert.equal(allow(request('192.0.2.1')), false);
});
