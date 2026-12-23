import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectLegacyStudentMaster } from './studentMasterPreflight.ts';

const groupIds = new Set(['g-1']);
const courseIds = new Set(['c-1']);
const validStudent = {
  id: 's-1',
  full_name: 'Test Student',
  phone: '0911000000',
  source: 'staff',
  referrer_id: null,
  registered_by: null,
  status: 'approved',
  enrollment_type: 'regular',
  group_id: 'g-1',
  course_id: 'c-1',
  created_at: '2026-01-02T03:04:05.000Z',
  start_date: '2026-01-03',
  paid_months: 2,
  fee_amount_etb: 150,
};

test('accepts a fully valid student master snapshot', () => {
  const result = inspectLegacyStudentMaster({
    students: [validStudent], groupIds, courseIds,
  });
  assert.equal(result.safeToApply, true);
  assert.equal(result.validIds, 1);
  assert.equal(result.rowCount, 1);
});

test('fails closed for missing, malformed and duplicate student IDs', () => {
  const result = inspectLegacyStudentMaster({
    students: [validStudent, { ...validStudent }, { ...validStudent, id: ' s-3' }, null],
    groupIds, courseIds,
  });
  assert.equal(result.safeToApply, false);
  assert.equal(result.duplicateIds, 1);
  assert.equal(result.invalidIds, 2);
});

test('requires explicit migration policy for missing enrollment type', () => {
  const result = inspectLegacyStudentMaster({
    students: [{ ...validStudent, enrollment_type: undefined }],
    groupIds, courseIds,
  });
  assert.equal(result.missingEnrollmentTypes, 1);
  assert.equal(result.safeToApply, false);
});

test('rejects unsupported status and enrollment values', () => {
  const result = inspectLegacyStudentMaster({
    students: [{ ...validStudent, status: 'active', enrollment_type: 'monthly' }],
    groupIds, courseIds,
  });
  assert.equal(result.invalidStatuses, 1);
  assert.equal(result.invalidEnrollmentTypes, 1);
  assert.equal(result.safeToApply, false);
});

test('rejects orphaned and malformed group/course references', () => {
  const result = inspectLegacyStudentMaster({
    students: [{
      ...validStudent, group_id: 'missing-group', course_id: ' bad ',
    }],
    groupIds, courseIds,
  });
  assert.equal(result.missingGroups, 1);
  assert.equal(result.invalidCourseReferences, 1);
  assert.equal(result.safeToApply, false);
});

test('allows nullable group/course/date workflow fields but validates supplied values', () => {
  const result = inspectLegacyStudentMaster({
    students: [{
      ...validStudent, group_id: null, course_id: null, start_date: null,
      paid_months: null, fee_amount_etb: null,
    }],
    groupIds, courseIds,
  });
  assert.equal(result.safeToApply, true);
});

test('rejects impossible calendar dates instead of accepting Date.parse normalization', () => {
  const result = inspectLegacyStudentMaster({
    students: [{
      ...validStudent,
      created_at: '2026-02-31T03:04:05.000Z',
      start_date: '2026-02-31',
    }],
    groupIds, courseIds,
  });
  assert.equal(result.invalidCreatedAt, 1);
  assert.equal(result.invalidStartDates, 1);
  assert.equal(result.safeToApply, false);
});

test('rejects invalid dates and negative or non-finite finance values', () => {
  const result = inspectLegacyStudentMaster({
    students: [{
      ...validStudent, created_at: 'not-a-date', start_date: 'not-a-date',
      paid_months: -1, fee_amount_etb: Number.NaN,
    }],
    groupIds, courseIds,
  });
  assert.equal(result.invalidCreatedAt, 1);
  assert.equal(result.invalidStartDates, 1);
  assert.equal(result.invalidPaidMonths, 1);
  assert.equal(result.invalidFeeAmounts, 1);
  assert.equal(result.safeToApply, false);
});

test('reports aggregate counts only and never returns personal data', () => {
  const result = inspectLegacyStudentMaster({
    students: [{ ...validStudent, full_name: 'Private Student', phone: '5550100' }],
    groupIds, courseIds,
  });
  const serialized = JSON.stringify(result);
  assert.equal(serialized.includes('Private Student'), false);
  assert.equal(serialized.includes('5550100'), false);
});


test('rejects missing required profile fields and malformed nullable identity references', () => {
  const result = inspectLegacyStudentMaster({
    students: [{ ...validStudent, full_name: '', phone: 42, source: null, referrer_id: ' bad ' }],
    groupIds, courseIds,
  });
  assert.equal(result.invalidProfileFields, 1);
  assert.equal(result.invalidNullableIdentityReferences, 1);
  assert.equal(result.safeToApply, false);
});

test('requires nullable identity fields while allowing omitted optional identity fields', () => {
  const { referrer_id: _referrer, registered_by: _registeredBy, ...withoutRequiredRefs } = validStudent;
  const result = inspectLegacyStudentMaster({
    students: [withoutRequiredRefs],
    groupIds, courseIds,
  });
  assert.equal(result.invalidNullableIdentityReferences, 2);
  assert.equal(result.safeToApply, false);

  const optionalFieldsOmitted = inspectLegacyStudentMaster({
    students: [{ ...validStudent, ustaz_id: undefined, user_id: undefined }],
    groupIds, courseIds,
  });
  assert.equal(optionalFieldsOmitted.invalidNullableIdentityReferences, 0);
  assert.equal(optionalFieldsOmitted.safeToApply, true);
});


test('rejects blank required profile values and malformed workflow fields', () => {
  const result = inspectLegacyStudentMaster({
    students: [{
      ...validStudent,
      phone: '   ',
      source: '',
      remaining_lessons: 3,
      website_trial_link: { url: 'https://example.test' },
    }],
    groupIds, courseIds,
  });
  assert.equal(result.invalidProfileFields, 1);
  assert.equal(result.invalidWorkflowFields, 2);
  assert.equal(result.safeToApply, false);
});

test('validates optional lifecycle timestamps and fee precision before SQL conversion', () => {
  const result = inspectLegacyStudentMaster({
    students: [{
      ...validStudent,
      approved_at: '2026-02-31T03:04:05Z',
      left_at: 'not-a-timestamp',
      website_replied_at: '2026-01-01T12:00:00Z',
      fee_amount_etb: 0.001,
    }],
    groupIds, courseIds,
  });
  assert.equal(result.invalidLifecycleTimestamps, 2);
  assert.equal(result.invalidFeeAmounts, 1);
  assert.equal(result.safeToApply, false);
});
