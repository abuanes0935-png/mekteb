import assert from 'node:assert/strict';
import test from 'node:test';
import { deactivateAccountRecord } from './accountDeactivation.ts';

test('deactivation revokes access while preserving account identity and operational history', () => {
  const db = {
    accounts: [{ id: 'staff-1', is_active: true }],
    studentLoginLinks: [
      { user_id: 'staff-1', revoked: false },
      { user_id: 'other-1', revoked: false },
    ],
    sessions: {
      staff: { userId: 'staff-1' },
      other: { userId: 'other-1' },
    },
    attendance: [{ id: 'att-1', user_id: 'staff-1' }],
    payroll: [{ id: 'pay-1', user_id: 'staff-1' }],
    meetingAssignments: [{ id: 'meet-1', ustaz_id: 'staff-1' }],
    ustazSlots: [{ id: 'slot-1', ustaz_id: 'staff-1' }],
    groups: [{ id: 'group-1', ustaz_id: 'staff-1' }],
    students: [{ id: 'student-1', ustaz_id: 'staff-1' }],
  };
  const historyBefore = structuredClone({
    attendance: db.attendance,
    payroll: db.payroll,
    meetingAssignments: db.meetingAssignments,
    ustazSlots: db.ustazSlots,
    groups: db.groups,
    students: db.students,
  });

  assert.equal(deactivateAccountRecord(db, 'staff-1', 123456), true);
  assert.deepEqual(db.accounts, [{
    id: 'staff-1',
    is_active: false,
    sessions_revoked_before: 123456,
  }]);
  assert.deepEqual(db.studentLoginLinks, [
    { user_id: 'staff-1', revoked: true },
    { user_id: 'other-1', revoked: false },
  ]);
  assert.deepEqual(db.sessions, { other: { userId: 'other-1' } });
  assert.deepEqual({
    attendance: db.attendance,
    payroll: db.payroll,
    meetingAssignments: db.meetingAssignments,
    ustazSlots: db.ustazSlots,
    groups: db.groups,
    students: db.students,
  }, historyBefore);
});

test('deactivation returns false and makes no changes for a missing account', () => {
  const db = {
    accounts: [],
    studentLoginLinks: [{ user_id: 'staff-1', revoked: false }],
    sessions: { staff: { userId: 'staff-1' } },
  };
  assert.equal(deactivateAccountRecord(db, 'missing', 123), false);
  assert.deepEqual(db.studentLoginLinks, [{ user_id: 'staff-1', revoked: false }]);
  assert.deepEqual(db.sessions, { staff: { userId: 'staff-1' } });
});
