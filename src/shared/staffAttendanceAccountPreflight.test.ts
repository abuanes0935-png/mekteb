import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectStaffAttendanceAccountSnapshot } from './staffAttendanceAccountPreflight.ts';

function account(overrides: Record<string, unknown> = {}) {
  return {
    id: 'staff-1',
    email: 'staff@example.test',
    password: 'scrypt:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    full_name: 'Private Name',
    phone: '+251900000000',
    is_active: true,
    roles: ['ustaz'],
    created_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

test('returns only eligible staff identifiers and role data', () => {
  const result = inspectStaffAttendanceAccountSnapshot([
    account(),
    account({ id: 'student-1', email: 'student@example.test', roles: ['student'] }),
    account({ id: 'inactive-1', email: 'inactive@example.test', is_active: false }),
  ]);

  assert.deepEqual(result.eligibleStaff, [{ staffUserId: 'staff-1', roles: ['ustaz'] }]);
  assert.equal(result.totalAccounts, 3);
  assert.equal(result.issues.studentOnlyAccounts, 1);
  assert.equal(result.issues.inactiveAccounts, 1);
  assert.equal(result.safeToIssueQr, true);
  assert.equal(result.safeToMigrateAccounts, true);
  const serialized = JSON.stringify(result);
  for (const privateField of ['Private Name', 'staff@example.test', 'hashed-password', '+251']) {
    assert.equal(serialized.includes(privateField), false);
  }
});

test('blocks QR readiness for duplicate or malformed account IDs', () => {
  const result = inspectStaffAttendanceAccountSnapshot([
    account({ id: 'duplicate' }),
    account({ id: 'duplicate', email: 'other@example.test' }),
    account({ id: '   ', email: 'bad-id@example.test' }),
    account({ id: ' padded-id ', email: 'padded@example.test' }),
  ]);

  assert.equal(result.issues.duplicateIds, 2);
  assert.equal(result.issues.invalidIds, 2);
  assert.deepEqual(result.eligibleStaff, []);
  assert.equal(result.safeToIssueQr, false);
  assert.equal(result.safeToMigrateAccounts, false);
});

test('detects normalized email collisions without returning email values', () => {
  const result = inspectStaffAttendanceAccountSnapshot([
    account({ id: 'one', email: ' DUPLICATE@example.test ' }),
    account({ id: 'two', email: 'duplicate@example.test' }),
  ]);

  assert.equal(result.issues.duplicateEmails, 2);
  assert.equal(result.safeToIssueQr, true);
  assert.equal(result.safeToMigrateAccounts, false);
  assert.equal(JSON.stringify(result).includes('duplicate@example.test'), false);
});

test('rejects missing hashes and malformed, empty, duplicate, or unknown role sets', () => {
  const result = inspectStaffAttendanceAccountSnapshot([
    account({ id: 'missing-hash', password: '' }),
    account({ id: 'empty-role', roles: [] }),
    account({ id: 'unknown-role', roles: ['superuser'] }),
    account({ id: 'duplicate-role', roles: ['ustaz', 'ustaz'] }),
  ]);

  assert.equal(result.issues.missingPasswordHashes, 1);
  assert.equal(result.issues.invalidRoleSets, 3);
  assert.equal(result.safeToMigrateAccounts, false);
});

test('detects legacy plaintext passwords and malformed student PIN hashes', () => {
  const result = inspectStaffAttendanceAccountSnapshot([
    account({ id: 'legacy', password: 'LegacyPlaintext!' }),
    account({ id: 'bad-pin', student_pin_hash: '123456' }),
    account({ id: 'malformed-hash', password: 'scrypt:broken' }),
  ]);
  assert.equal(result.issues.legacyPasswordValues, 1);
  assert.equal(result.issues.invalidStudentPinHashes, 1);
  assert.equal(result.issues.invalidPasswordHashes, 1);
  assert.equal(result.safeToMigrateAccounts, false);
});

test('handles non-object snapshot entries without throwing or leaking data', () => {
  const result = inspectStaffAttendanceAccountSnapshot([null, 'private', 42]);
  assert.equal(result.totalAccounts, 3);
  assert.equal(result.issues.invalidIds, 3);
  assert.equal(result.safeToIssueQr, false);
  assert.deepEqual(result.eligibleStaff, []);
});

test('blocks QR and migration readiness for malformed account fields', () => {
  const result = inspectStaffAttendanceAccountSnapshot([
    account({ id: 'bad-name', full_name: '   ' }),
    account({ id: 'bad-phone', phone: 42 }),
    account({ id: 'bad-student-link', student_id: ' padded ' }),
    account({ id: 'bad-created-at', created_at: 'not-a-date' }),
    account({ id: 'bad-active-flag', is_active: 'true' }),
  ]);

  assert.equal(result.issues.invalidAccountFields, 4);
  assert.equal(result.issues.invalidQrEligibilityFields, 1);
  assert.equal(result.safeToIssueQr, false);
  assert.equal(result.safeToMigrateAccounts, false);
  assert.equal(JSON.stringify(result).includes('not-a-date'), false);
});
