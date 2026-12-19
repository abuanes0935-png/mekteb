import assert from 'node:assert/strict';
import { scryptSync } from 'node:crypto';
import test from 'node:test';
import { prepareSqlAccountBackfill } from './accountBackfill.ts';

function scryptHash(password: string) {
  const salt = 'a'.repeat(32);
  const derived = scryptSync(password, salt, 64).toString('hex');
  return 'scrypt:' + salt + ':' + derived;
}

function account(overrides: Record<string, unknown> = {}) {
  return {
    id: 'staff-1',
    email: 'Staff@Example.test',
    password: scryptHash('correct horse'),
    full_name: 'Staff One',
    phone: '',
    is_active: true,
    roles: ['finance'],
    student_id: null,
    student_pin_hash: null,
    created_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

test('prepares canonical SQL account rows without changing valid password hashes', () => {
  const originalHash = scryptHash('correct horse');
  const result = prepareSqlAccountBackfill([account({ password: originalHash })], {
    rehashLegacyPasswords: false,
  });
  assert.equal(result.safeToApply, true);
  assert.equal(result.preparedAccounts.length, 1);
  assert.equal(result.preparedAccounts[0]?.id, 'staff-1');
  assert.equal(result.preparedAccounts[0]?.emailNormalized, 'staff@example.test');
  assert.equal(result.preparedAccounts[0]?.passwordHash, originalHash);
  assert.deepEqual(result.preparedAccounts[0]?.roles, ['finance']);
  assert.equal(result.issues.legacyPasswords, 0);
});

test('rehashes legacy plaintext passwords only when explicitly enabled', () => {
  const legacy = 'legacy-password-value';
  const blocked = prepareSqlAccountBackfill([account({ password: legacy })], {
    rehashLegacyPasswords: false,
  });
  assert.equal(blocked.safeToApply, false);
  assert.equal(blocked.issues.legacyPasswords, 1);

  const allowed = prepareSqlAccountBackfill([account({ password: legacy })], {
    rehashLegacyPasswords: true,
  });
  assert.equal(allowed.safeToApply, true);
  assert.equal(allowed.rehashedLegacyPasswords, 1);
  const stored = allowed.preparedAccounts[0]?.passwordHash ?? '';
  assert.match(stored, /^scrypt:[a-f0-9]{32}:[a-f0-9]{128}$/);
  const [, salt, digest] = stored.split(':');
  assert.equal(scryptSync(legacy, salt, 64).toString('hex'), digest);
});

test('rejects duplicate IDs, normalized email collisions and whitespace-padded IDs', () => {
  const result = prepareSqlAccountBackfill([
    account({ id: 'duplicate', email: ' DUPLICATE@example.test ' }),
    account({ id: 'duplicate', email: 'duplicate@example.test' }),
    account({ id: ' padded ', email: 'padded@example.test' }),
  ], { rehashLegacyPasswords: false });

  assert.equal(result.safeToApply, false);
  assert.equal(result.issues.duplicateIds, 2);
  assert.equal(result.issues.duplicateEmails, 2);
  assert.equal(result.issues.invalidIds, 1);
  assert.equal(result.preparedAccounts.length, 0);
});

test('rejects malformed scrypt values, invalid PIN hashes, unknown roles and invalid account fields', () => {
  const result = prepareSqlAccountBackfill([
    account({ id: 'bad-hash', password: 'scrypt:not-a-valid-hash', student_pin_hash: 'plain-pin' }),
    account({ id: 'bad-role', roles: ['superuser'] }),
    account({ id: 'empty-roles', roles: [] }),
    account({ id: 'bad-created', created_at: 'not-a-date' }),
  ], { rehashLegacyPasswords: true });

  assert.equal(result.safeToApply, false);
  assert.equal(result.issues.invalidPasswordHashes, 1);
  assert.equal(result.issues.invalidStudentPinHashes, 1);
  assert.equal(result.issues.invalidRoleSets, 2);
  assert.equal(result.issues.invalidAccountFields, 1);
  assert.equal(result.preparedAccounts.length, 0);
});

test('never includes source names, emails or credentials in issue summaries', () => {
  const result = prepareSqlAccountBackfill([
    account({ id: 'private-id', email: 'private@example.test', full_name: 'Private Person', password: 'plaintext' }),
  ], { rehashLegacyPasswords: false });
  const summary = {
    sourceTotal: result.sourceTotal,
    issues: result.issues,
    safeToApply: result.safeToApply,
  };
  const serialized = JSON.stringify(summary);
  for (const privateValue of ['private-id', 'private@example.test', 'Private Person', 'plaintext']) {
    assert.equal(serialized.includes(privateValue), false);
  }
});
