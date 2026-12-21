import assert from 'node:assert/strict';
import test from 'node:test';
import { validateStudentApiPayload, validateStudentReferenceIds } from './studentApiValidation.ts';

test('accepts a valid student payload and omitted optional fields', () => {
  assert.deepEqual(validateStudentApiPayload({ full_name: 'Amina', group_id: 'g1' }), { ok: true });
});

test('rejects non-object payloads', () => {
  for (const value of [null, undefined, [], 'student']) {
    assert.equal(validateStudentApiPayload(value).ok, false);
  }
});

test('rejects non-string text fields before route trim operations', () => {
  for (const field of ['full_name', 'phone', 'source', 'remaining_lessons', 'preferred_time_note', 'leave_note']) {
    assert.deepEqual(validateStudentApiPayload({ [field]: 42 }), {
      ok: false,
      error: `INVALID_${field.toUpperCase()}`,
    });
  }
});

test('rejects null text fields used with trim but preserves explicit clears for nullable fields', () => {
  for (const field of ['full_name', 'phone', 'source']) {
    assert.deepEqual(validateStudentApiPayload({ [field]: null }), {
      ok: false,
      error: `INVALID_${field.toUpperCase()}`,
    });
  }
  assert.deepEqual(validateStudentApiPayload({ remaining_lessons: null, preferred_time_note: null, leave_note: null }), { ok: true });
  for (const full_name of [null, '', '   ']) {
    assert.deepEqual(validateStudentApiPayload({ full_name }), {
      ok: false,
      error: 'INVALID_FULL_NAME',
    });
  }
});

test('rejects non-string reference identifiers instead of coercing them', () => {
  for (const field of ['group_id', 'course_id', 'referrer_id', 'leave_reason_id', 'ustaz_id']) {
    assert.deepEqual(validateStudentApiPayload({ [field]: 123 }), {
      ok: false,
      error: `INVALID_${field.toUpperCase()}`,
    });
  }
});

test('allows null reference identifiers to explicitly clear optional links', () => {
  assert.deepEqual(validateStudentApiPayload({ group_id: null, course_id: null }), { ok: true });
});

test('normalizes valid group and course IDs and preserves explicit clears', () => {
  const groups = new Set(['group-1']);
  const courses = new Set(['course-1']);
  assert.deepEqual(
    validateStudentReferenceIds({ group_id: ' group-1 ', course_id: 'course-1' }, groups, courses),
    { ok: true, groupId: 'group-1', courseId: 'course-1' },
  );
  assert.deepEqual(
    validateStudentReferenceIds({ group_id: null, course_id: '' }, groups, courses),
    { ok: true, groupId: null, courseId: null },
  );
});

test('rejects unknown group and course IDs independently', () => {
  const groups = new Set(['group-1']);
  const courses = new Set(['course-1']);
  assert.deepEqual(
    validateStudentReferenceIds({ group_id: 'missing' }, groups, courses),
    { ok: false, error: 'VALID_GROUP_REQUIRED' },
  );
  assert.deepEqual(
    validateStudentReferenceIds({ course_id: 'missing' }, groups, courses),
    { ok: false, error: 'VALID_COURSE_REQUIRED' },
  );
});

test('rejects non-string date and preferred-time fields before coercion', () => {
  for (const field of ['start_date', 'preferred_start_time', 'preferred_end_time']) {
    assert.deepEqual(validateStudentApiPayload({ [field]: { unexpected: true } }), {
      ok: false,
      error: `INVALID_${field.toUpperCase()}`,
    });
  }
});

test('rejects object and boolean fee/month values but allows numeric form values', () => {
  for (const field of ['paid_months', 'fee_amount_etb']) {
    for (const value of [true, false, {}, []]) {
      assert.deepEqual(validateStudentApiPayload({ [field]: value }), {
        ok: false,
        error: `INVALID_${field.toUpperCase()}`,
      });
    }
    assert.deepEqual(validateStudentApiPayload({ [field]: 2 }), { ok: true });
    assert.deepEqual(validateStudentApiPayload({ [field]: '2' }), { ok: true });
  }
});
