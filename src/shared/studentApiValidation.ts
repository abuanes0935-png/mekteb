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
    if (value !== undefined && value !== null && typeof value !== 'string') {
      return { ok: false, error: `INVALID_${field.toUpperCase()}` };
    }
  }

  if (body.full_name === null ||
    (body.full_name !== undefined && body.full_name.trim().length === 0)) {
    return { ok: false, error: 'INVALID_FULL_NAME' };
  }

  for (const field of REFERENCE_FIELDS) {
    const value = body[field];
    if (value !== undefined && value !== null && typeof value !== 'string') {
      return { ok: false, error: `INVALID_${field.toUpperCase()}` };
    }
  }

  return { ok: true };
}
