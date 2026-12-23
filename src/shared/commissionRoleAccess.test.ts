import assert from 'node:assert/strict';
import test from 'node:test';
import { perms } from './roles.ts';

const privileged = ['owner', 'admin', 'finance'] as const;
const staff = ['admin', 'finance', 'supervisor', 'operator', 'media_officer', 'qa', 'ustaz'] as const;
const restricted = ['supervisor', 'operator', 'media_officer', 'qa', 'ustaz', 'student'] as const;

test('commission rule administration is restricted to Admin and Owner', () => {
  for (const role of ['owner', 'admin'] as const) assert.equal(perms.manageCommissionRules(role), true);
  assert.equal(perms.manageCommissionRules('finance'), false);
  for (const role of restricted) assert.equal(perms.manageCommissionRules(role), false);
});

test('earning creation, review and adjustment approval remain Finance/Admin/Owner operations', () => {
  const privilegedPermissions = [
    'createCommissionEarnings',
    'reviewCommissionEarnings',
    'approveCommissionAdjustments',
    'viewAllCommissionRecords',
  ] as const;
  for (const permission of privilegedPermissions) {
    for (const role of privileged) assert.equal(perms[permission](role), true, `${role} should have ${permission}`);
    for (const role of restricted) assert.equal(perms[permission](role), false, `${role} must not have ${permission}`);
  }
});

test('staff self-service commission permission does not grant access to all commission records', () => {
  for (const role of staff) {
    assert.equal(perms.viewOwnCommissionRecords(role), true);
    assert.equal(perms.viewAllCommissionRecords(role), privileged.includes(role as typeof privileged[number]));
  }
  assert.equal(perms.viewOwnCommissionRecords('student'), false);
  assert.equal(perms.viewAllCommissionRecords('student'), false);
});
