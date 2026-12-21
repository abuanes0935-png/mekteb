import assert from 'node:assert/strict';
import test from 'node:test';
import type { Student } from './types.ts';
import { resolveStudentPatchAccess } from './studentPatchAuthorization.ts';

const student = {
  id: 'student-1',
  group_id: 'group-1',
  registered_by: 'operator-1',
  referrer_id: 'operator-2',
  source: 'manual',
} as Student;

const groups = [{ id: 'group-1', supervisor_id: 'supervisor-9' }] as never;
const permissions = {
  registerStudents: (role: string) => role === 'admin' || role === 'owner',
  assignStudentSchedules: (role: string) => role === 'admin' || role === 'owner' || role === 'supervisor',
};

test('student patch access allows admin field and schedule edits', () => {
  const access = resolveStudentPatchAccess({
    role: 'admin', userId: 'admin-1', student, groups, permissions,
    fields: { full_name: 'Updated', ustaz_id: 'ustaz-1' },
  });
  assert.equal(access.allowed, true);
  assert.equal(access.canEditFields, true);
  assert.equal(access.hasNonScheduleUpdates, true);
  assert.equal(access.hasScheduleUpdates, true);
});

test('student patch access limits an operator to their own registered or referred student', () => {
  const own = resolveStudentPatchAccess({
    role: 'operator', userId: 'operator-1', student, groups, permissions,
    fields: { full_name: 'Updated' },
  });
  const unrelated = resolveStudentPatchAccess({
    role: 'operator', userId: 'operator-3', student, groups, permissions,
    fields: { full_name: 'Updated' },
  });
  const referred = resolveStudentPatchAccess({
    role: 'operator', userId: 'operator-2', student, groups, permissions,
    fields: { phone: '123' },
  });
  assert.equal(own.allowed, true);
  assert.equal(referred.allowed, true);
  assert.equal(unrelated.allowed, false);
});

test('student patch access allows a supervisor schedule-only edit but not unrelated profile edits', () => {
  const schedule = resolveStudentPatchAccess({
    role: 'supervisor', userId: 'supervisor-1', student, groups, permissions,
    fields: { preferred_start_time: '09:00' },
  });
  const profile = resolveStudentPatchAccess({
    role: 'supervisor', userId: 'supervisor-2', student, groups, permissions,
    fields: { full_name: 'Updated' },
  });
  assert.equal(schedule.allowed, true);
  assert.equal(schedule.canEditScheduleOnly, true);
  assert.equal(profile.allowed, false);
});

test('student patch access preserves registered-by supervisor ownership and schedule-only role checks', () => {
  const ownByRegistration = resolveStudentPatchAccess({
    role: 'supervisor', userId: 'operator-1', student, groups, permissions,
    fields: { phone: '123' },
  });
  const ustazCannotEdit = resolveStudentPatchAccess({
    role: 'ustaz', userId: 'ustaz-1', student, groups, permissions,
    fields: { preferred_start_time: '09:00' },
  });
  assert.equal(ownByRegistration.allowed, true);
  assert.equal(ustazCannotEdit.allowed, false);
});

test('student patch access leaves status-only requests for the dedicated status permission checks', () => {
  const statusOnly = resolveStudentPatchAccess({
    role: 'ustaz', userId: 'ustaz-1', student, groups, permissions,
    fields: {},
  });
  assert.equal(statusOnly.allowed, true);
  assert.equal(statusOnly.hasNonScheduleUpdates, false);
  assert.equal(statusOnly.hasScheduleUpdates, false);
  assert.equal(statusOnly.hasStatusUpdate, false);
});

test('student patch access rejects an empty request instead of treating it as a status-only update', () => {
  const empty = resolveStudentPatchAccess({
    role: 'admin', userId: 'admin-1', student, groups, permissions,
    fields: {},
  });
  assert.equal(empty.hasStatusUpdate, false);
  assert.equal(empty.allowed, false);
});

test('student patch access permits status-only requests for downstream status permission checks', () => {
  const statusOnly = resolveStudentPatchAccess({
    role: 'ustaz', userId: 'ustaz-1', student, groups, permissions,
    fields: { status: 'approved' },
  });
  assert.equal(statusOnly.hasStatusUpdate, true);
  assert.equal(statusOnly.allowed, true);
});
