import assert from 'node:assert/strict';
import test from 'node:test';
import { isActivePayrollTarget } from './payrollEligibility.ts';

const staffRoles = ['admin', 'finance', 'supervisor', 'operator', 'ustaz'];

test('active account with an allowed payroll role can receive new payroll entries', () => {
  assert.equal(isActivePayrollTarget({ is_active: true, roles: ['ustaz'] }, staffRoles), true);
});

test('inactive account cannot receive new payroll entries even if it retains a payroll role', () => {
  assert.equal(isActivePayrollTarget({ is_active: false, roles: ['ustaz'] }, staffRoles), false);
});

test('student-only, missing, or malformed account cannot receive new payroll entries', () => {
  assert.equal(isActivePayrollTarget({ is_active: true, roles: ['student'] }, staffRoles), false);
  assert.equal(isActivePayrollTarget(undefined, staffRoles), false);
  assert.equal(isActivePayrollTarget({ is_active: true, roles: [] }, staffRoles), false);
});
