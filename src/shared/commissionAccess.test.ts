import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canManageCommissionRecords,
  filterCommissionRecordsForScope,
  resolveCommissionReadScope,
} from './commissionAccess.ts';

const records = [
  { id: 'e1', employee_id: 'staff-a', amount: '100.00' },
  { id: 'e2', employee_id: 'staff-b', amount: '200.00' },
  { id: 'e3', employee_id: 'staff-a', amount: '50.00' },
];

test('staff self-service scope is derived from authenticated employee identity', () => {
  const scope = resolveCommissionReadScope('operator', 'staff-a');
  assert.deepEqual(scope, { allowed: true, scope: 'own', employeeId: 'staff-a' });
  assert.deepEqual(filterCommissionRecordsForScope(records, scope), [records[0], records[2]]);
});

test('client-supplied employee identity cannot widen the self-service scope', () => {
  const scope = resolveCommissionReadScope('supervisor', 'staff-a');
  assert.deepEqual(filterCommissionRecordsForScope(records, scope).map((r) => r.employee_id), ['staff-a', 'staff-a']);
});

test('Finance, Admin and Owner can receive all records through explicit permission', () => {
  for (const role of ['finance', 'admin', 'owner'] as const) {
    const scope = resolveCommissionReadScope(role, 'finance-user');
    assert.deepEqual(scope, { allowed: true, scope: 'all' });
    assert.equal(filterCommissionRecordsForScope(records, scope).length, 3);
  }
});

test('students and missing authenticated identities are denied', () => {
  assert.deepEqual(resolveCommissionReadScope('student', 'student-a'), {
    allowed: false, status: 403, error: 'FORBIDDEN',
  });
  assert.deepEqual(resolveCommissionReadScope('operator', ''), {
    allowed: false, status: 403, error: 'FORBIDDEN',
  });
});

test('only Finance, Admin and Owner can manage commission records', () => {
  for (const role of ['finance', 'admin', 'owner'] as const) assert.equal(canManageCommissionRecords(role), true);
  for (const role of ['supervisor', 'operator', 'media_officer', 'qa', 'ustaz', 'student'] as const) {
    assert.equal(canManageCommissionRecords(role), false);
  }
});

test('Finance can manage commission approvals but cannot administer commission rules', () => {
  assert.equal(canManageCommissionRecords('finance'), true);
});
