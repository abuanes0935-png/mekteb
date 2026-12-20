import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectStudentAccountIdentity } from './studentAccountIdentityPreflight.ts';

function student(overrides: Record<string, unknown> = {}) {
  return { id: 'student-1', status: 'approved', enrollment_type: 'regular', user_id: 'account-1', ...overrides };
}
function account(overrides: Record<string, unknown> = {}) {
  return { id: 'account-1', student_id: 'student-1', ...overrides };
}

test('accepts exact one-to-one student/account links and unlinked students', () => {
  const result = inspectStudentAccountIdentity(
    [student(), student({ id: 'student-2', user_id: null })],
    [account(), account({ id: 'staff-1', student_id: null })],
  );
  assert.equal(result.safeToApply, true);
  assert.equal(Object.values(result.issues).reduce((a, b) => a + b, 0), 0);
});

test('fails closed for missing and mismatched links in either direction', () => {
  const result = inspectStudentAccountIdentity(
    [student(), student({ id: 'student-2', user_id: 'missing-account' })],
    [account(), account({ id: 'account-2', student_id: 'missing-student' })],
  );
  assert.equal(result.safeToApply, false);
  assert.equal(result.issues.studentLinksMissingAccount, 1);
  assert.equal(result.issues.accountLinksMissingStudent, 1);
});

test('detects duplicate student IDs, duplicate account IDs and duplicate link ownership', () => {
  const result = inspectStudentAccountIdentity(
    [student(), student(), student({ id: 'student-3', user_id: 'account-1' })],
    [account(), account(), account({ id: 'account-3', student_id: 'student-3' })],
  );
  assert.equal(result.safeToApply, false);
  assert.equal(result.issues.duplicateStudentIds, 2);
  assert.equal(result.issues.duplicateStudentUserLinks, 2);
  assert.equal(result.issues.duplicateAccountIds, 2);
  assert.equal(result.issues.duplicateAccountStudentLinks, 1);
});

test('rejects invalid lifecycle and enrollment values and malformed IDs', () => {
  const result = inspectStudentAccountIdentity(
    [student({ id: ' padded ', status: 'active', enrollment_type: 'unknown', user_id: ' ' })],
    [account({ id: '', student_id: 'bad id ' })],
  );
  assert.equal(result.safeToApply, false);
  assert.equal(result.issues.invalidStudentIds, 1);
  assert.equal(result.issues.invalidStudentStatuses, 1);
  assert.equal(result.issues.invalidEnrollmentTypes, 1);
  assert.equal(result.issues.invalidStudentUserIds, 1);
  assert.equal(result.issues.invalidAccountIds, 1);
  assert.equal(result.issues.invalidAccountStudentIds, 1);
});

test('does not infer matches from names or phone numbers and returns no personal data', () => {
  const result = inspectStudentAccountIdentity(
    [student({ user_id: null, full_name: 'Private Name', phone: '555-0100' })],
    [account({ id: 'other-account', student_id: null, full_name: 'Private Name', phone: '555-0100' })],
  );
  assert.equal(result.safeToApply, true);
  const serialized = JSON.stringify(result);
  assert.equal(serialized.includes('Private Name'), false);
  assert.equal(serialized.includes('555-0100'), false);
});


test('rejects a missing required student ID', () => {
  const result = inspectStudentAccountIdentity(
    [student({ id: null, user_id: null })],
    [account({ student_id: null })],
  );
  assert.equal(result.safeToApply, false);
  assert.equal(result.issues.invalidStudentIds, 1);
});

test('reports both sides when student and account ownership links disagree', () => {
  const result = inspectStudentAccountIdentity(
    [student({ user_id: 'account-2' })],
    [account({ id: 'account-1', student_id: 'student-1' }), account({ id: 'account-2', student_id: null })],
  );
  assert.equal(result.safeToApply, false);
  assert.equal(result.issues.studentLinksMismatchedAccount, 1);
  assert.equal(result.issues.accountLinksMismatchedStudent, 1);
});

test('detects a single account claimed by multiple student records and a student claimed by multiple accounts', () => {
  const result = inspectStudentAccountIdentity(
    [student(), student({ id: 'student-2', user_id: 'account-1' })],
    [account(), account({ id: 'account-2', student_id: 'student-1' })],
  );
  assert.equal(result.safeToApply, false);
  assert.equal(result.issues.duplicateStudentUserLinks, 1);
  assert.equal(result.issues.duplicateAccountStudentLinks, 1);
});

test('rejects whitespace-padded ownership IDs without returning identifiers', () => {
  const result = inspectStudentAccountIdentity(
    [student({ user_id: ' account-1 ' })],
    [account()],
  );
  assert.equal(result.safeToApply, false);
  assert.equal(result.issues.invalidStudentUserIds, 1);
  assert.equal(JSON.stringify(result).includes('account-1'), false);
});
