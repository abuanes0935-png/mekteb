import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { once } from 'node:events';
import type { AccountRecord } from './types.ts';
import { createSessionAuthMiddleware, type ResolvedSession, type SessionAuthedRequest } from './sessionAuthMiddleware.ts';
import { handleTuitionProofImageRequest } from './tuitionProofImageHandler.ts';

const imageBytes = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff]),
  Buffer.alloc(100, 0x01),
  Buffer.from([0xff, 0xd9]),
]);
const dataUrl = `data:image/jpeg;base64,${imageBytes.toString('base64')}`;
const account = {
  id: 'test-user',
  email: 'staff@example.test',
  roles: ['finance', 'student'],
  is_active: true,
  password: 'test-hash',
} as unknown as AccountRecord;

function makeApp(resolveSession: (_db: { test: true }, token: string) => ResolvedSession | null | Promise<ResolvedSession | null> = (_db, token) =>
  token === 'valid-token' ? { user: account, role: 'finance', issuedAtMs: Date.now() } : null
) {
  const app = express();
  const auth = createSessionAuthMiddleware({
    getDb: () => ({ test: true as const }),
    resolveSession,
  });
  app.get('/api/finance/tuition-proofs/:id/image', auth, (req, res) => {
    handleTuitionProofImageRequest(
      { proofId: req.params.id, role: (req as SessionAuthedRequest).activeRole },
      (id) => id === 'proof-1'
        ? { id, status: 'pending', image_data_url: dataUrl }
        : undefined,
      res
    );
  });
  return app;
}

async function withServer(
  run: (baseUrl: string) => Promise<void>,
  resolveSession?: (_db: { test: true }, token: string) => ResolvedSession | null | Promise<ResolvedSession | null>
) {
  const server = makeApp(resolveSession).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address() as AddressInfo;
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    if (server.listening) {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => error ? reject(error) : resolve())
      );
    }
  }
}

test('HTTP endpoint rejects anonymous and invalid bearer tokens', async () => {
  await withServer(async (baseUrl) => {
    const anonymous = await fetch(`${baseUrl}/api/finance/tuition-proofs/proof-1/image`);
    assert.equal(anonymous.status, 401);
    const invalid = await fetch(`${baseUrl}/api/finance/tuition-proofs/proof-1/image`, {
      headers: { Authorization: 'Bearer invalid-token' },
    });
    assert.equal(invalid.status, 401);
  });
});

test('HTTP endpoint authenticates first and only returns proof image to Finance role', async () => {
  await withServer(async (baseUrl) => {
    const denied = await fetch(`${baseUrl}/api/finance/tuition-proofs/proof-1/image`, {
      headers: { Authorization: 'Bearer valid-token', 'x-active-role': 'student' },
    });
    assert.equal(denied.status, 404);

    const allowed = await fetch(`${baseUrl}/api/finance/tuition-proofs/proof-1/image`, {
      headers: { Authorization: 'Bearer valid-token', 'x-active-role': 'finance' },
    });
    assert.equal(allowed.status, 200);
    assert.equal(allowed.headers.get('content-type'), 'image/jpeg');
    assert.deepEqual(Buffer.from(await allowed.arrayBuffer()), imageBytes);
    assert.equal(allowed.headers.get('cache-control'), 'private, no-store, max-age=0');
  });
});

test('HTTP endpoint denies a requested role not assigned to the authenticated account', async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/finance/tuition-proofs/proof-1/image`, {
      headers: { Authorization: 'Bearer valid-token', 'x-active-role': 'admin' },
    });
    assert.equal(response.status, 403);
  });
});

test('HTTP middleware awaits asynchronous SQL session resolution', async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/finance/tuition-proofs/proof-1/image`, {
      headers: { Authorization: 'Bearer valid-token', 'x-active-role': 'finance' },
    });
    assert.equal(response.status, 200);
  }, async (_db, token) => {
    await Promise.resolve();
    return token === 'valid-token'
      ? { user: account, role: 'finance', issuedAtMs: Date.now() }
      : null;
  });
});

test('HTTP middleware fails closed when asynchronous SQL session storage is unavailable', async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/finance/tuition-proofs/proof-1/image`, {
      headers: { Authorization: 'Bearer valid-token' },
    });
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: 'AUTH_UNAVAILABLE' });
  }, async () => {
    throw new Error('database connection details must not reach the client');
  });
});

test('HTTP middleware accepts the query-string role when no active-role header is supplied', async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/finance/tuition-proofs/proof-1/image?role=finance`, {
      headers: { Authorization: 'Bearer valid-token' },
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'image/jpeg');
  });
});

test('HTTP middleware gives the explicit active-role header precedence over the query role', async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/finance/tuition-proofs/proof-1/image?role=finance`, {
      headers: { Authorization: 'Bearer valid-token', 'x-active-role': 'student' },
    });
    assert.equal(response.status, 404);
  });
});

test('HTTP middleware fails closed when obtaining the auth database handle throws', async () => {
  const app = express();
  const auth = createSessionAuthMiddleware({
    getDb: () => { throw new Error('private database details'); },
    resolveSession: () => ({ user: account, role: 'finance', issuedAtMs: Date.now() }),
  });
  app.get('/protected', auth, (_req, res) => res.json({ ok: true }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address() as AddressInfo;
    const response = await fetch(`http://127.0.0.1:${address.port}/protected`, {
      headers: { Authorization: 'Bearer valid-token' },
    });
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: 'AUTH_UNAVAILABLE' });
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => error ? reject(error) : resolve())
    );
  }
});

