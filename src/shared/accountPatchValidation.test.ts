import assert from 'node:assert/strict';
import test from 'node:test';
import { validateAccountPatchPayload } from './accountPatchValidation.ts';

test('accepts valid account status, role, and profile updates', () => {
  assert.deepEqual(validateAccountPatchPayload({
    full_name: 'Staff Member',
    phone: '+251900000000',
    is_active: false,
    roles: ['ustaz', 'supervisor'],
  }), { ok: true });
});

test('rejects truthy non-boolean account status instead of coercing it to active', () => {
  assert.deepEqual(validateAccountPatchPayload({ is_active: 'false' }), {
    ok: false,
    error: 'INVALID_ACCOUNT_STATUS',
  });
  assert.deepEqual(validateAccountPatchPayload({ is_active: 0 }), {
    ok: false,
    error: 'INVALID_ACCOUNT_STATUS',
  });
});

test('rejects malformed roles instead of silently filtering invalid values', () => {
  assert.deepEqual(validateAccountPatchPayload({ roles: ['ustaz', 7] }), {
    ok: false,
    error: 'INVALID_ACCOUNT_ROLES',
  });
  assert.deepEqual(validateAccountPatchPayload({ roles: [] }), {
    ok: false,
    error: 'INVALID_ACCOUNT_ROLES',
  });
});

test('rejects weak or malformed password and student PIN values', () => {
  assert.deepEqual(validateAccountPatchPayload({ student_pin: '123456' }), { ok: true });
  assert.deepEqual(validateAccountPatchPayload({ password: 'short' }), {
    ok: false,
    error: 'INVALID_PASSWORD',
  });
  assert.deepEqual(validateAccountPatchPayload({ student_pin: '12345x' }), {
    ok: false,
    error: 'INVALID_STUDENT_PIN',
  });
});

test('rejects wrong data types and non-object payloads', () => {
  assert.deepEqual(validateAccountPatchPayload(null), { ok: false, error: 'INVALID_ACCOUNT_PATCH' });
  assert.deepEqual(validateAccountPatchPayload([]), { ok: false, error: 'INVALID_ACCOUNT_PATCH' });
  assert.deepEqual(validateAccountPatchPayload({ full_name: 42 }), { ok: false, error: 'INVALID_FULL_NAME' });
  assert.deepEqual(validateAccountPatchPayload({ student_id: 42 }), { ok: false, error: 'INVALID_STUDENT_LINK' });
});
