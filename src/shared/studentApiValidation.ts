export type StudentApiPayloadValidation =
  | { ok: true }
  | { ok: false; error: string };

const TEXT_FIELDS = [
  'full_name',
  'phone',
  'source',
  'remaining_lessons',
  'preferred_time_note',
  'leave_note',
  'start_date',
  'preferred_start_time',
  'preferred_end_time',
] as const;

const REFERENCE_FIELDS = [
  'group_id',
  'course_id',
  'referrer_id',
  'leave_reason_id',
  'ustaz_id',
] as const;

export function validateStudentApiPayload(input: unknown): StudentApiPayloadValidation {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: 'INVALID_STUDENT_PAYLOAD' };
  }

  const body = input as Record<string, unknown>;
  for (const field of TEXT_FIELDS) {
    const value = body[field];
    // PATCH handlers call .trim() on these fields; reject null rather than
    // allowing a valid-looking payload to fail with a runtime TypeError.
    if (value !== undefined && (
      (value === null && ['full_name', 'phone', 'source'].includes(field)) ||
      (value !== null && typeof value !== 'string')
    )) {
      return { ok: false, error: `INVALID_${field.toUpperCase()}` };
    }
  }

  const fullName = body.full_name;
  if (fullName === null || (typeof fullName === 'string' && fullName.trim().length === 0)) {
    return { ok: false, error: 'INVALID_FULL_NAME' };
  }

  for (const field of REFERENCE_FIELDS) {
    const value = body[field];
    if (value !== undefined && value !== null && typeof value !== 'string') {
      return { ok: false, error: `INVALID_${field.toUpperCase()}` };
    }
  }

  for (const field of ['paid_months', 'fee_amount_etb'] as const) {
    const value = body[field];
    if (value !== undefined && value !== null && typeof value !== 'number' && typeof value !== 'string') {
      return { ok: false, error: `INVALID_${field.toUpperCase()}` };
    }
  }

  return { ok: true };
}

export type StudentReferenceValidation =
  | { ok: true; groupId: string | null; courseId: string | null }
  | { ok: false; error: 'VALID_GROUP_REQUIRED' | 'VALID_COURSE_REQUIRED' };

export function validateStudentReferenceIds(
  input: { group_id?: unknown; course_id?: unknown },
  validGroupIds: ReadonlySet<string>,
  validCourseIds: ReadonlySet<string>,
): StudentReferenceValidation {
  const groupId = typeof input.group_id === 'string' ? input.group_id.trim() || null : null;
  const courseId = typeof input.course_id === 'string' ? input.course_id.trim() || null : null;

  if (groupId && !validGroupIds.has(groupId)) return { ok: false, error: 'VALID_GROUP_REQUIRED' };
  if (courseId && !validCourseIds.has(courseId)) return { ok: false, error: 'VALID_COURSE_REQUIRED' };

  return { ok: true, groupId, courseId };
}
