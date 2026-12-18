import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import test, { after } from 'node:test';
import { pool } from './index.ts';
import { withSqlTransaction } from './transaction.ts';
import {
  replaceSqlAppAccountRoles,
  setSqlAppAccountActive,
  softDeleteSqlAppAccount,
} from './appAccount.ts';
import {
  createSqlAppSession,
  findSqlAppSession,
  revokeSqlAppSession,
} from './appSession.ts';

const hasDatabase = Boolean(
  process.env['SQL_HOST'] &&
  (process.env['SQL_ADMIN_USER'] || process.env['SQL_USER']) &&
  (process.env['SQL_ADMIN_PASSWORD'] || process.env['SQL_PASSWORD']) &&
  process.env['SQL_DB_NAME']
);

after(async () => {
  if (hasDatabase) await pool.end();
});

test('real PostgreSQL account roles and sessions revoke safely on role changes and deactivation', { skip: !hasDatabase }, async () => {
  const suffix = randomUUID();
  const userId = 'integration-session-user-' + suffix;
  const passwordHash = 'scrypt:' + 'c'.repeat(32) + ':' + 'd'.repeat(128);
  const now = new Date();
  const later = new Date(now.getTime() + 60 * 60 * 1000);
  const firstTokenHash = randomBytes(32);
  const secondTokenHash = randomBytes(32);
  const thirdTokenHash = randomBytes(32);

  await withSqlTransaction(async (client) => {
    await client.query(
      'INSERT INTO app_accounts (id,email_normalized,password_hash,full_name,is_active,created_at) ' +
        'VALUES ($1,$2,$3,$4,TRUE,now())',
      [userId, userId + '@example.test', passwordHash, 'Integration Staff User']
    );
    await client.query(
      'INSERT INTO app_account_roles (user_id,role) VALUES ($1,\'ustaz\')',
      [userId]
    );
  });

  await withSqlTransaction((client) => createSqlAppSession(client, {
    tokenIdHash: firstTokenHash,
    userId,
    activeRole: 'ustaz',
    issuedAt: now,
    expiresAt: later,
  }));
  const first = await withSqlTransaction((client) => findSqlAppSession(client, firstTokenHash));
  assert.equal(first?.user_id, userId);
  assert.equal(first?.active_role, 'ustaz');

  await withSqlTransaction((client) => replaceSqlAppAccountRoles(client, userId, ['student']));
  assert.equal(await withSqlTransaction((client) => findSqlAppSession(client, firstTokenHash)), null);

  await withSqlTransaction((client) => createSqlAppSession(client, {
    tokenIdHash: secondTokenHash,
    userId,
    activeRole: 'student',
    issuedAt: new Date(now.getTime() + 1),
    expiresAt: later,
  }));
  assert.equal((await withSqlTransaction((client) => findSqlAppSession(client, secondTokenHash)))?.active_role, 'student');

  await withSqlTransaction((client) => setSqlAppAccountActive(client, userId, false));
  assert.equal(await withSqlTransaction((client) => findSqlAppSession(client, secondTokenHash)), null);
  await assert.rejects(() => withSqlTransaction((client) => createSqlAppSession(client, {
    tokenIdHash: thirdTokenHash,
    userId,
    activeRole: 'student',
    issuedAt: now,
    expiresAt: later,
  })), /active account/);

  await withSqlTransaction((client) => setSqlAppAccountActive(client, userId, true));
  assert.equal(await withSqlTransaction((client) => findSqlAppSession(client, secondTokenHash)), null);

  const reactivatedAt = new Date();
  const reactivatedExpiresAt = new Date(reactivatedAt.getTime() + 60 * 60 * 1000);
  await withSqlTransaction((client) => createSqlAppSession(client, {
    tokenIdHash: thirdTokenHash,
    userId,
    activeRole: 'student',
    issuedAt: reactivatedAt,
    expiresAt: reactivatedExpiresAt,
  }));
  assert.equal(await withSqlTransaction((client) => revokeSqlAppSession(client, thirdTokenHash)), true);
  assert.equal(await withSqlTransaction((client) => revokeSqlAppSession(client, thirdTokenHash)), false);
  assert.equal(await withSqlTransaction((client) => findSqlAppSession(client, thirdTokenHash)), null);

  await withSqlTransaction((client) => softDeleteSqlAppAccount(client, userId));
  assert.equal(await withSqlTransaction((client) => findSqlAppSession(client, thirdTokenHash)), null);
  const account = await pool.query('SELECT deleted_at FROM app_accounts WHERE id = $1', [userId]);
  assert.ok(account.rows[0]?.deleted_at);
  await assert.rejects(() => withSqlTransaction((client) => createSqlAppSession(client, {
    tokenIdHash: randomBytes(32), userId, activeRole: 'student',
    issuedAt: new Date(), expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  })), /inactive account or unassigned role/);
});
