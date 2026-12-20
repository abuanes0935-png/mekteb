import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { scryptSync } from 'node:crypto';
import test from 'node:test';

const scriptPath = resolve(process.cwd(), 'scripts/backfill-sql-accounts.ts');

function passwordHash(password: string) {
  const salt = 'a'.repeat(32);
  return 'scrypt:' + salt + ':' + scryptSync(password, salt, 64).toString('hex');
}

function run(snapshotPath: string, args: string[] = [], extraEnv: Record<string, string> = {}) {
  try {
    const stdout = execFileSync(process.execPath, [
      '--import', 'tsx', scriptPath, '--snapshot=' + snapshotPath, ...args,
    ], {
      cwd: process.cwd(),
      encoding: 'utf8',
      env: {
        ...process.env,
        SQL_HOST: '',
        SQL_ADMIN_USER: '',
        SQL_ADMIN_PASSWORD: '',
        SQL_DB_NAME: '',
        ACCOUNT_BACKFILL_CONFIRM: '',
        ...extraEnv,
      },
    });
    return { code: 0, stdout, stderr: '' };
  } catch (error) {
    const failure = error as { status?: number; stdout?: Buffer | string; stderr?: Buffer | string };
    return {
      code: failure.status ?? 1,
      stdout: failure.stdout?.toString() ?? '',
      stderr: failure.stderr?.toString() ?? '',
    };
  }
}

test('account backfill CLI performs a PII-minimal dry run without connecting to SQL', () => {
  const dir = mkdtempSync(join(tmpdir(), 'al-falah-account-backfill-'));
  try {
    const path = join(dir, 'snapshot.json');
    writeFileSync(path, JSON.stringify({
      accounts: [{
        id: 'staff-private-id',
        email: 'private@example.test',
        password: passwordHash('private-password'),
        full_name: 'Private Person',
        phone: '',
        is_active: true,
        roles: ['finance'],
        student_id: null,
        student_pin_hash: null,
        created_at: '2026-01-01T00:00:00.000Z',
      }],
    }));
    const result = run(path);
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /"safeToApply": true/);
    for (const privateValue of ['staff-private-id', 'private@example.test', 'Private Person', 'private-password']) {
      assert.equal(result.stdout.includes(privateValue), false);
    }
    assert.match(result.stdout, /Dry run only/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('account backfill CLI requires explicit confirmation before apply mode', () => {
  const dir = mkdtempSync(join(tmpdir(), 'al-falah-account-backfill-'));
  try {
    const path = join(dir, 'snapshot.json');
    writeFileSync(path, JSON.stringify({ accounts: [] }));
    const result = run(path, ['--apply']);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /ACCOUNT_BACKFILL_CONFIRM/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('account backfill CLI requires explicit legacy password re-hashing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'al-falah-account-backfill-'));
  try {
    const path = join(dir, 'snapshot.json');
    writeFileSync(path, JSON.stringify({
      accounts: [{
        id: 'staff-legacy',
        email: 'legacy@example.test',
        password: 'legacy-password-value',
        full_name: 'Legacy Person',
        phone: '',
        is_active: true,
        roles: ['ustaz'],
        student_id: null,
        student_pin_hash: null,
        created_at: '2026-01-01T00:00:00.000Z',
      }],
    }));
    const blocked = run(path);
    assert.equal(blocked.code, 1);
    assert.match(blocked.stderr, /preflight failed/);

    const allowed = run(path, ['--rehash-legacy-passwords']);
    assert.equal(allowed.code, 0, allowed.stderr);
    assert.match(allowed.stdout, /"rehashedLegacyPasswords": 1/);
    assert.equal(allowed.stdout.includes('legacy-password-value'), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
