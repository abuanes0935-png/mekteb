import assert from 'node:assert/strict';
import test from 'node:test';
import { validateStudentApiPayload } from './studentApiValidation.ts';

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

test('allows nullable optional text fields but rejects null or blank student names', () => {
  assert.deepEqual(validateStudentApiPayload({ phone: null, source: null }), { ok: true });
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
