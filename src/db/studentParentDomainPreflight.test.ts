import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectStudentParentDomains } from './studentParentDomainPreflight.ts';

const base = {
  accounts: [
    { id: 'sup-1', roles: ['supervisor'], is_active: true },
    { id: 'ust-1', roles: ['ustaz'], is_active: true },
    { id: 'ust-old', roles: ['ustaz'], is_active: false },
    { id: 'admin-1', roles: ['admin'], is_active: true },
    { id: 'student-user-1', roles: ['student'], is_active: true },
  ],
  groups: [{ id: 'g-1', supervisor_id: 'sup-1', ustaz_id: 'ust-1' }],
  courses: [{ id: 'c-1' }],
  leaveReasons: [{ id: 'lr-1', counts_penalty: false }],
  students: [{
    id: 's-1', group_id: 'g-1', course_id: 'c-1',
    ustaz_id: 'ust-1', leave_reason_id: 'lr-1',
  }],
  ustazSlots: [{ id: 'slot-1', ustaz_id: 'ust-1' }],
  exams: [{
    id: 'exam-1', course_id: 'c-1', created_by: 'admin-1',
    assigned_group_ids: ['g-1'], assigned_course_ids: ['c-1'],
  }],
  meetingAssignments: [{ id: 'ma-1', student_user_id: 'student-user-1', ustaz_id: 'ust-1', slot_id: 'slot-1' }],
};

test('accepts verified parent IDs and role-correct account references', () => {
  const result = inspectStudentParentDomains(base);
  assert.equal(result.safeToApply, true);
  assert.equal(result.checks.length, 14);
});

test('allows nullable student/group relations', () => {
  const result = inspectStudentParentDomains({
    ...base,
    students: [{ ...base.students[0], group_id: null, course_id: null, ustaz_id: null, leave_reason_id: null }],
    groups: [{ id: 'g-1', supervisor_id: null, ustaz_id: null }],
  });
  assert.equal(result.safeToApply, true);
});

test('blocks missing group, course and leave-reason parents', () => {
  const result = inspectStudentParentDomains({
    ...base,
    students: [{ ...base.students[0], group_id: 'missing', course_id: 'missing', leave_reason_id: 'missing' }],
  });
  assert.equal(result.safeToApply, false);
  assert.equal(result.checks.find((c) => c.name === 'student.group_id')?.missingParent, 1);
  assert.equal(result.checks.find((c) => c.name === 'student.course_id')?.missingParent, 1);
  assert.equal(result.checks.find((c) => c.name === 'student.leave_reason_id')?.missingParent, 1);
});

test('blocks wrong-role and missing account references', () => {
  const result = inspectStudentParentDomains({
    ...base,
    groups: [{ id: 'g-1', supervisor_id: 'admin-1', ustaz_id: 'missing' }],
    students: [{ ...base.students[0], ustaz_id: 'admin-1' }],
  });
  assert.equal(result.safeToApply, false);
  assert.equal(result.checks.find((c) => c.name === 'group.supervisor_id')?.wrongRole, 1);
  assert.equal(result.checks.find((c) => c.name === 'group.ustaz_id')?.missingParent, 1);
  assert.equal(result.checks.find((c) => c.name === 'student.ustaz_id')?.wrongRole, 1);
});

test('blocks malformed and duplicate parent IDs', () => {
  const result = inspectStudentParentDomains({
    ...base,
    courses: [{ id: 'c-1' }, { id: 'c-1' }, { id: ' bad ' }],
  });
  assert.equal(result.safeToApply, false);
  assert.equal(result.parentDomains.courses.duplicateIds, 1);
  assert.equal(result.parentDomains.courses.invalidIds, 1);
});

test('keeps inactive historical Ustaz links visible without treating them as missing', () => {
  const result = inspectStudentParentDomains({
    ...base,
    students: [{ ...base.students[0], ustaz_id: 'ust-old' }],
  });
  assert.equal(result.safeToApply, true);
  assert.equal(result.inactiveAccountReferences, 1);
});

test('reports aggregate diagnostics only', () => {
  const result = inspectStudentParentDomains(base);
  const serialized = JSON.stringify(result);
  assert.equal(serialized.includes('s-1'), false);
  assert.equal(serialized.includes('ust-1'), false);
});

test('blocks missing or non-array required exam assignment fields', () => {
  const result = inspectStudentParentDomains({
    ...base,
    exams: [
      { id: 'exam-missing-groups', course_id: 'c-1', created_by: 'admin-1', assigned_course_ids: ['c-1'] },
      { id: 'exam-invalid-courses', course_id: 'c-1', created_by: 'admin-1', assigned_group_ids: ['g-1'], assigned_course_ids: null },
    ],
  });
  assert.equal(result.safeToApply, false);
  assert.equal(result.checks.find((c) => c.name === 'exam.assigned_group_ids[]')?.malformed, 1);
  assert.equal(result.checks.find((c) => c.name === 'exam.assigned_course_ids[]')?.malformed, 1);
});

test('accepts explicitly empty exam assignment arrays', () => {
  const result = inspectStudentParentDomains({
    ...base,
    exams: [{ id: 'exam-1', course_id: 'c-1', created_by: 'admin-1', assigned_group_ids: [], assigned_course_ids: [] }],
  });
  assert.equal(result.safeToApply, true);
});

test('blocks meeting assignments with wrong-role accounts or missing slots', () => {
  const result = inspectStudentParentDomains({
    ...base,
    meetingAssignments: [{
      id: 'ma-1', student_user_id: 'admin-1', ustaz_id: 'missing-ustaz', slot_id: 'missing-slot',
    }],
  });
  assert.equal(result.safeToApply, false);
  assert.equal(result.checks.find((c) => c.name === 'meetingAssignment.student_user_id')?.wrongRole, 1);
  assert.equal(result.checks.find((c) => c.name === 'meetingAssignment.ustaz_id')?.missingParent, 1);
  assert.equal(result.checks.find((c) => c.name === 'meetingAssignment.slot_id')?.missingParent, 1);
});
