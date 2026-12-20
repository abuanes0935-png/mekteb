export type AccountPatchValidation =
  | { ok: true }
  | { ok: false; error: string };

export function validateAccountPatchPayload(input: unknown): AccountPatchValidation {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: 'INVALID_ACCOUNT_PATCH' };
  }

  const body = input as Record<string, unknown>;
  if (body.full_name !== undefined && typeof body.full_name !== 'string') {
    return { ok: false, error: 'INVALID_FULL_NAME' };
  }
  if (body.phone !== undefined && typeof body.phone !== 'string') {
    return { ok: false, error: 'INVALID_PHONE' };
  }
  if (body.is_active !== undefined && typeof body.is_active !== 'boolean') {
    return { ok: false, error: 'INVALID_ACCOUNT_STATUS' };
  }
  if (body.roles !== undefined) {
    if (!Array.isArray(body.roles) || body.roles.length === 0 ||
      body.roles.some((role) => typeof role !== 'string' || role.trim().length === 0)) {
      return { ok: false, error: 'INVALID_ACCOUNT_ROLES' };
    }
  }
  if (body.password !== undefined &&
    (typeof body.password !== 'string' || body.password.length < 8)) {
    return { ok: false, error: 'INVALID_PASSWORD' };
  }
  if (body.student_id !== undefined &&
    body.student_id !== null && typeof body.student_id !== 'string') {
    return { ok: false, error: 'INVALID_STUDENT_LINK' };
  }
  if (body.student_pin !== undefined &&
    (typeof body.student_pin !== 'string' || !/^\\d{6}$/.test(body.student_pin))) {
    return { ok: false, error: 'INVALID_STUDENT_PIN' };
  }

  return { ok: true };
}
