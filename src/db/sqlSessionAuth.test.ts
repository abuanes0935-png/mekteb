import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveSqlSessionFromToken } from './sqlSessionAuth.ts';

test('requires a stable high-entropy SQL session signing secret before database access', async () => {
  let calls = 0;
  const client = {
    query: async () => {
      calls++;
      return { rows: [], rowCount: 0 };
    },
  } as never;
  await assert.rejects(
    () => resolveSqlSessionFromToken(client, 'v2.invalid.invalid', 'short-secret'),
    /stable secret of at least 32 characters/
  );
  assert.equal(calls, 0);
});

test('rejects malformed signed tokens without querying PostgreSQL', async () => {
  let calls = 0;
  const client = {
    query: async () => {
      calls++;
      return { rows: [], rowCount: 0 };
    },
  } as never;
  const result = await resolveSqlSessionFromToken(
    client,
    'v2.invalid.invalid',
    'this-is-a-long-enough-integration-session-secret'
  );
  assert.equal(result, null);
  assert.equal(calls, 0);
});
