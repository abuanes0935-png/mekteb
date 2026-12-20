import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { passwordVersionTag, signSignedSessionToken } from '../shared/signedSessionToken.ts';
import test, { after } from 'node:test';
import { pool } from './index.ts';
import { withSqlTransaction } from './transaction.ts';
import {
  replaceSqlAppAccountRoles,
  setSqlAppAccountActive,
  softDeleteSqlAppAccount,
  updateSqlAppAccountPassword,
} from './appAccount.ts';
import {
  createSqlAppSession,
  findSqlAppSession,
  hashSessionTokenId,
  revokeSqlAppSession,
} from './appSession.ts';
import { resolveSqlSessionFromToken } from './sqlSessionAuth.ts';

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
  const secret = 'integration-session-secret-with-more-than-32-bytes';
  const firstJti = randomBytes(8).toString('hex');
  const secondJti = randomBytes(8).toString('hex');
  const thirdJti = randomBytes(8).toString('hex');
  const firstTokenHash = hashSessionTokenId(firstJti);
  const secondTokenHash = hashSessionTokenId(secondJti);
  const thirdTokenHash = hashSessionTokenId(thirdJti);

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
  const firstToken = signSignedSessionToken({
    uid: userId, role: 'ustaz', pv: passwordVersionTag(passwordHash),
    iat: now.getTime(), exp: later.getTime(), jti: firstJti,
  }, secret);
  const resolvedFirst = await withSqlTransaction((client) => resolveSqlSessionFromToken(client, firstToken, secret));
  assert.equal(resolvedFirst?.user.id, userId);
  assert.equal(resolvedFirst?.role, 'ustaz');
  const changedPasswordHash = 'scrypt:' + 'e'.repeat(32) + ':' + 'f'.repeat(128);
  await withSqlTransaction((client) => client.query(
    'UPDATE app_accounts SET password_hash = $2, sessions_revoked_before = NULL WHERE id = $1',
    [userId, changedPasswordHash]
  ));
  assert.equal(await withSqlTransaction((client) => resolveSqlSessionFromToken(client, firstToken, secret)), null);
  await withSqlTransaction((client) => client.query(
    'UPDATE app_accounts SET password_hash = $2, sessions_revoked_before = NULL WHERE id = $1',
    [userId, passwordHash]
  ));
  assert.equal((await withSqlTransaction((client) => resolveSqlSessionFromToken(client, firstToken, secret)))?.role, 'ustaz');
  assert.equal(await withSqlTransaction((client) => resolveSqlSessionFromToken(client, firstToken + 'x', secret)), null);

  const passwordRotationJti = randomBytes(8).toString('hex');
  const passwordRotationHash = hashSessionTokenId(passwordRotationJti);
  const passwordRotationIssuedAt = new Date(now.getTime() + 2);
  const passwordRotationExpiresAt = later;
  await withSqlTransaction((client) => createSqlAppSession(client, {
    tokenIdHash: passwordRotationHash,
    userId,
    activeRole: 'ustaz',
    issuedAt: passwordRotationIssuedAt,
    expiresAt: passwordRotationExpiresAt,
  }));
  const passwordRotationToken = signSignedSessionToken({
    uid: userId, role: 'ustaz', pv: passwordVersionTag(passwordHash),
    iat: passwordRotationIssuedAt.getTime(), exp: passwordRotationExpiresAt.getTime(),
    jti: passwordRotationJti,
  }, secret);
  assert.equal((await withSqlTransaction((client) =>
    resolveSqlSessionFromToken(client, passwordRotationToken, secret)))?.role, 'ustaz');
  await withSqlTransaction((client) =>
    updateSqlAppAccountPassword(client, userId, changedPasswordHash));
  assert.equal(await withSqlTransaction((client) =>
    findSqlAppSession(client, passwordRotationHash)), null);
  assert.equal(await withSqlTransaction((client) =>
    resolveSqlSessionFromToken(client, passwordRotationToken, secret)), null);
  await withSqlTransaction((client) => client.query(
    'UPDATE app_accounts SET password_hash = $2, sessions_revoked_before = NULL WHERE id = $1',
    [userId, passwordHash]
  ));

  // A failed password-rotation transaction must preserve both the old hash
  // and the previously valid SQL session.
  const rollbackJti = randomBytes(8).toString('hex');
  const rollbackHash = hashSessionTokenId(rollbackJti);
  const rollbackIssuedAt = new Date();
  const rollbackExpiresAt = new Date(rollbackIssuedAt.getTime() + 60 * 60 * 1000);
  await withSqlTransaction((client) => createSqlAppSession(client, {
    tokenIdHash: rollbackHash,
    userId,
    activeRole: 'ustaz',
    issuedAt: rollbackIssuedAt,
    expiresAt: rollbackExpiresAt,
  }));
  const rollbackToken = signSignedSessionToken({
    uid: userId, role: 'ustaz', pv: passwordVersionTag(passwordHash),
    iat: rollbackIssuedAt.getTime(), exp: rollbackExpiresAt.getTime(), jti: rollbackJti,
  }, secret);
  await assert.rejects(() => withSqlTransaction(async (client) => {
    await updateSqlAppAccountPassword(client, userId, changedPasswordHash);
    throw new Error('simulated failure after password rotation');
  }), /simulated failure/);
  assert.equal((await withSqlTransaction((client) =>
    findSqlAppSession(client, rollbackHash)))?.user_id, userId);
  assert.equal((await withSqlTransaction((client) =>
    resolveSqlSessionFromToken(client, rollbackToken, secret)))?.role, 'ustaz');
  const rollbackAccount = await pool.query(
    'SELECT password_hash, sessions_revoked_before FROM app_accounts WHERE id = $1',
    [userId]
  );
  assert.equal(rollbackAccount.rows[0]?.password_hash, passwordHash);
  assert.equal(rollbackAccount.rows[0]?.sessions_revoked_before, null);

  await withSqlTransaction((client) => replaceSqlAppAccountRoles(client, userId, ['student']));
  assert.equal(await withSqlTransaction((client) => findSqlAppSession(client, firstTokenHash)), null);
  assert.equal(await withSqlTransaction((client) => resolveSqlSessionFromToken(client, firstToken, secret)), null);

  await withSqlTransaction((client) => createSqlAppSession(client, {
    tokenIdHash: secondTokenHash,
    userId,
    activeRole: 'student',
    issuedAt: new Date(now.getTime() + 1),
    expiresAt: later,
  }));
  assert.equal((await withSqlTransaction((client) => findSqlAppSession(client, secondTokenHash)))?.active_role, 'student');
  const secondIssuedAt = new Date(now.getTime() + 1);
  const secondToken = signSignedSessionToken({
    uid: userId, role: 'student', pv: passwordVersionTag(passwordHash),
    iat: secondIssuedAt.getTime(), exp: later.getTime(), jti: secondJti,
  }, secret);
  assert.equal((await withSqlTransaction((client) => resolveSqlSessionFromToken(client, secondToken, secret)))?.role, 'student');

  await withSqlTransaction((client) => setSqlAppAccountActive(client, userId, false));
  assert.equal(await withSqlTransaction((client) => findSqlAppSession(client, secondTokenHash)), null);
  assert.equal(await withSqlTransaction((client) => resolveSqlSessionFromToken(client, secondToken, secret)), null);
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
  const thirdToken = signSignedSessionToken({
    uid: userId, role: 'student', pv: passwordVersionTag(passwordHash),
    iat: reactivatedAt.getTime(), exp: reactivatedExpiresAt.getTime(), jti: thirdJti,
  }, secret);
  assert.equal((await withSqlTransaction((client) => resolveSqlSessionFromToken(client, thirdToken, secret)))?.role, 'student');
  assert.equal(await withSqlTransaction((client) => revokeSqlAppSession(client, thirdTokenHash)), true);
  assert.equal(await withSqlTransaction((client) => revokeSqlAppSession(client, thirdTokenHash)), false);
  assert.equal(await withSqlTransaction((client) => findSqlAppSession(client, thirdTokenHash)), null);
  assert.equal(await withSqlTransaction((client) => resolveSqlSessionFromToken(client, thirdToken, secret)), null);

  await withSqlTransaction((client) => softDeleteSqlAppAccount(client, userId));
  assert.equal(await withSqlTransaction((client) => findSqlAppSession(client, thirdTokenHash)), null);
  const account = await pool.query('SELECT deleted_at FROM app_accounts WHERE id = $1', [userId]);
  assert.ok(account.rows[0]?.deleted_at);
  await assert.rejects(() => withSqlTransaction((client) => createSqlAppSession(client, {
    tokenIdHash: randomBytes(32), userId, activeRole: 'student',
    issuedAt: new Date(), expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  })), /inactive account or unassigned role/);
});
