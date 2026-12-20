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
