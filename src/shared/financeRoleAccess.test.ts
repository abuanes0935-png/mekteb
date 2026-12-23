import assert from 'node:assert/strict';
import test from 'node:test';
import { perms, ROLE_TABS, STAFF_ROLES, hasTab } from './roles.ts';

test('Finance role is a staff role with the complete finance workspace navigation', () => {
  assert.ok(STAFF_ROLES.includes('finance'));
  for (const tab of ['dashboard', 'attendance', 'payroll', 'financeReconciliation', 'studyAdmin', 'reports', 'notifications'] as const) {
    assert.ok(ROLE_TABS.finance.includes(tab), `Finance role is missing the ${tab} tab`);
    assert.equal(hasTab('finance', tab), true);
  }
});

test('Finance role can perform the established finance and payroll operations', () => {
  for (const permission of [
    'setSalariesBonusesPenalties',
    'preparePayroll',
    'approvePayroll',
    'markPayrollPaid',
    'viewAllSalaries',
    'waivePenalty',
    'viewBonusPenaltyReports',
    'manageStudyPayments',
  ] as const) {
    assert.equal(perms[permission]('finance'), true, `Finance role is missing ${permission}`);
  }
});

test('Finance role does not inherit restricted account and student administration powers', () => {
  for (const permission of [
    'createAccounts',
    'deleteAccounts',
    'registerStudents',
    'approveStudentRegistration',
    'deleteStudents',
  ] as const) {
    assert.equal(perms[permission]('finance'), false, `Finance role must not have ${permission}`);
  }
});

test('Payroll write and approval permissions are limited to owner, admin, and finance', () => {
  const privilegedRoles = ['owner', 'admin', 'finance'] as const;
  const nonPrivilegedRoles = ['supervisor', 'operator', 'media_officer', 'qa', 'ustaz', 'student'] as const;
  const payrollPermissions = [
    'setSalariesBonusesPenalties',
    'preparePayroll',
    'approvePayroll',
    'markPayrollPaid',
    'waivePenalty',
  ] as const;

  for (const permission of payrollPermissions) {
    for (const role of privilegedRoles) {
      assert.equal(perms[permission](role), true, `${role} should have ${permission}`);
    }
    for (const role of nonPrivilegedRoles) {
      assert.equal(perms[permission](role), false, `${role} must not have ${permission}`);
    }
  }
});

test('Staff can view their own salary without gaining access to all salary records', () => {
  for (const role of ['finance', 'supervisor', 'operator', 'media_officer', 'qa', 'ustaz'] as const) {
    assert.equal(perms.viewOwnSalary(role), true, `${role} should view own salary`);
    assert.equal(perms.viewAllSalaries(role), role === 'finance');
  }
  assert.equal(perms.viewOwnSalary('student'), false);
  assert.equal(perms.viewAllSalaries('student'), false);
});
