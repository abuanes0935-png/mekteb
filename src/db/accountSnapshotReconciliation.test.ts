import assert from 'node:assert/strict';
import test from 'node:test';
import { reconcileAccountSnapshots, type SqlAccountReconciliationRow, type SourceAccount } from './accountSnapshotReconciliation.ts';

const key = 'test-only-audit-fingerprint-key-32';
function source(overrides: Partial<SourceAccount> = {}): SourceAccount {
  return { id: 'u-1', email: ' STAFF@example.test ', is_active: true, roles: ['ustaz'], student_id: 's-1', ...overrides };
}
function sql(overrides: Partial<SqlAccountReconciliationRow> = {}): SqlAccountReconciliationRow {
  return {
    id: 'u-1', emailNormalized: 'staff@example.test', isActive: true,
    roles: ['ustaz'], studentId: 's-1', deletedAt: null, ...overrides,
  };
}

test('passes an exact account and role/link parity snapshot without returning PII', () => {
  const report = reconcileAccountSnapshots([source()], [sql()], { fingerprintKey: key, sqlActiveSessionsObserved: 0 });
  assert.equal(report.passed, true);
  assert.equal(report.matchedAccounts, 1);
  assert.equal(report.writesPerformed, 0);
  assert.equal(report.portalLinkParity, 'not_compared');
  assert.equal(report.sqlActiveSessionsObserved, 0);
  assert.equal(JSON.stringify(report).includes('staff@example.test'), false);
  assert.equal(JSON.stringify(report).includes('s-1'), false);
});

test('reports missing and unexpected SQL accounts using keyed fingerprints only', () => {
  const report = reconcileAccountSnapshots([source()], [sql({ id: 'other', emailNormalized: 'other@example.test' })], { fingerprintKey: key });
  assert.equal(report.passed, false);
  assert.equal(report.mismatches.length, 2);
  assert.ok(report.mismatches.every((item) => /^[a-f0-9]{24}$/.test(item.fingerprint)));
  assert.equal(JSON.stringify(report).includes('u-1'), false);
  assert.equal(JSON.stringify(report).includes('other@example.test'), false);
});

test('detects email, active, role, student-link and deleted-state mismatches', () => {
  const report = reconcileAccountSnapshots(
    [source()],
    [sql({ emailNormalized: 'different@example.test', isActive: false, roles: ['student'], studentId: null, deletedAt: '2026-01-01T00:00:00Z' })],
    { fingerprintKey: key },
  );
  assert.deepEqual(new Set(report.mismatches.map((item) => item.field)),
    new Set(['email', 'active', 'roles', 'student_link', 'deleted_state']));
  assert.equal(report.passed, false);
});

test('blocks duplicate IDs and normalized email collisions in either store', () => {
  const report = reconcileAccountSnapshots(
    [source(), source({ id: 'u-1', email: 'staff@example.test' }), source({ id: 'u-2', email: ' STAFF@example.test ' })],
    [sql(), sql(), sql({ id: 'u-3', emailNormalized: 'staff@example.test' })],
    { fingerprintKey: key },
  );
  assert.ok(report.duplicateSourceIds > 0);
  assert.ok(report.duplicateSqlIds > 0);
  assert.ok(report.duplicateSourceEmails > 0);
  assert.ok(report.duplicateSqlEmails > 0);
  assert.equal(report.passed, false);
});


test('rejects empty email values and duplicate role entries even when both sides otherwise match', () => {
  const emptyEmail = reconcileAccountSnapshots(
    [source({ email: '  ' })],
    [sql({ emailNormalized: '' })],
    { fingerprintKey: key },
  );
  assert.equal(emptyEmail.passed, false);
  assert.ok(emptyEmail.mismatches.some((item) => item.field === 'email'));

  const duplicateRoles = reconcileAccountSnapshots(
    [source({ roles: ['ustaz', 'ustaz'] })],
    [sql({ roles: ['ustaz', 'ustaz'] })],
    { fingerprintKey: key },
  );
  assert.equal(duplicateRoles.passed, false);
  assert.ok(duplicateRoles.mismatches.some((item) => item.field === 'roles'));
});

test('rejects invalid SQL active-session counts', () => {
  assert.throws(
    () => reconcileAccountSnapshots([], [], { fingerprintKey: key, sqlActiveSessionsObserved: -1 }),
    /non-negative safe integer/,
  );
});

test('requires a sufficiently long keyed fingerprint secret', () => {
  assert.throws(() => reconcileAccountSnapshots([], [], { fingerprintKey: 'short' }), /at least 32/);
});
