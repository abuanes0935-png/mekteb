import assert from 'node:assert/strict';
import testCase from 'node:test';
import { resolveSupportCallStudentLink } from './supportCallStudentLink.ts';

const students = [
  { id: 'STU-1001', phone: '+251 911 123 456' },
  { id: 'STU-1002', phone: '+251 922 654 321' },
];
const exactPhoneMatch = (stored: string, provided: string) =>
  stored.replace(/\D+/g, '') === provided.replace(/\D+/g, '');

testCase('links a support request only when reference and phone both match', () => {
  assert.deepEqual(
    resolveSupportCallStudentLink(students, ' stu-1001 ', '+251 911 123 456', exactPhoneMatch),
    { studentId: 'STU-1001', referenceCode: 'STU-1001' }
  );
});

testCase('does not retain a caller-supplied reference when the phone mismatches', () => {
  assert.deepEqual(
    resolveSupportCallStudentLink(students, 'STU-1001', '+251 922 654 321', exactPhoneMatch),
    { studentId: null, referenceCode: null }
  );
});

testCase('does not link unknown references or insufficient phone numbers', () => {
  assert.deepEqual(
    resolveSupportCallStudentLink(students, 'STU-9999', '+251 911 123 456', exactPhoneMatch),
    { studentId: null, referenceCode: null }
  );
  assert.deepEqual(
    resolveSupportCallStudentLink(students, 'STU-1001', '12345', exactPhoneMatch),
    { studentId: null, referenceCode: null }
  );
});

testCase('only the caller or assigned staff member may end a call', async () => {
  const { canEndSupportCall } = await import('./supportCallStudentLink.ts');
  assert.equal(canEndSupportCall(true, false), true);
  assert.equal(canEndSupportCall(false, true), true);
  assert.equal(canEndSupportCall(false, false), false);
});
