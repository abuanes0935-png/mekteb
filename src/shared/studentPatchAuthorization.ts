import type { Role, Student, StudentGroup } from './types.ts';

export interface StudentPatchFieldPresence {
  full_name?: unknown;
  phone?: unknown;
  group_id?: unknown;
  course_id?: unknown;
  referrer_id?: unknown;
  source?: unknown;
  start_date?: unknown;
  paid_months?: unknown;
  enrollment_type?: unknown;
  fee_amount_etb?: unknown;
  remaining_lessons?: unknown;
  ustaz_id?: unknown;
  preferred_start_time?: unknown;
  preferred_end_time?: unknown;
  preferred_time_note?: unknown;
  status?: unknown;
}

export interface StudentPatchPermissions {
  registerStudents(role: Role): boolean;
  assignStudentSchedules(role: Role): boolean;
}

export interface StudentPatchAccess {
  canEditFields: boolean;
  canEditScheduleOnly: boolean;
  hasNonScheduleUpdates: boolean;
  hasScheduleUpdates: boolean;
  hasStatusUpdate: boolean;
  allowed: boolean;
}

export function resolveStudentPatchAccess(input: {
  role: Role;
  userId: string;
  student: Student;
  groups: readonly StudentGroup[];
  fields: StudentPatchFieldPresence;
  permissions: StudentPatchPermissions;
}): StudentPatchAccess {
  const { role, userId, student, groups, fields, permissions } = input;
  const ownSupervisorGroup =
    role === 'supervisor' &&
    ((student.group_id && groups.some((group) =>
      group.id === student.group_id && group.supervisor_id === userId
    )) || student.registered_by === userId);
  const ownOperatorStudent =
    role === 'operator' &&
    (student.registered_by === userId ||
      student.referrer_id === userId ||
      student.source === 'website');
  const canEditFields =
    permissions.registerStudents(role) || Boolean(ownSupervisorGroup) || Boolean(ownOperatorStudent);
  const canEditScheduleOnly = permissions.assignStudentSchedules(role);

  const hasNonScheduleUpdates =
    fields.full_name !== undefined ||
    fields.phone !== undefined ||
    fields.group_id !== undefined ||
    fields.course_id !== undefined ||
    fields.referrer_id !== undefined ||
    fields.source !== undefined ||
    fields.start_date !== undefined ||
    fields.paid_months !== undefined ||
    fields.enrollment_type !== undefined ||
    fields.fee_amount_etb !== undefined ||
    fields.remaining_lessons !== undefined;

  const hasScheduleUpdates =
    fields.ustaz_id !== undefined ||
    fields.preferred_start_time !== undefined ||
    fields.preferred_end_time !== undefined ||
    fields.preferred_time_note !== undefined;
  const hasStatusUpdate = fields.status !== undefined;
  const hasAnyUpdates = hasNonScheduleUpdates || hasScheduleUpdates || hasStatusUpdate;

  return {
    canEditFields,
    canEditScheduleOnly,
    hasNonScheduleUpdates,
    hasScheduleUpdates,
    hasStatusUpdate,
    allowed: hasAnyUpdates &&
      !(hasNonScheduleUpdates && !canEditFields) &&
      !(hasScheduleUpdates && !canEditFields && !canEditScheduleOnly),
  };
}
