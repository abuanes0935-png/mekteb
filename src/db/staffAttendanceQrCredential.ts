import type { PoolClient } from 'pg';

const HASH_PATTERN = /^[a-f0-9]{64}$/;

function requireId(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim() || value.trim() !== value || value.length > 256) {
    throw new Error(`${field} must be a non-empty string of at most 256 characters.`);
  }
  return value;
}

/**
 * Persist only the SHA-256 hash of a staff QR token.
 * The caller owns the transaction and must verify the account is active and
 * eligible before calling this function. Re-issuing rotates the credential.
 */
export async function issueStaffAttendanceQrCredential(
  client: PoolClient,
  input: { staffUserId: string; issuedBy: string; tokenHash: string }
): Promise<{ staff_user_id: string; issued_by: string }> {
  const staffUserId = requireId(input?.staffUserId, 'Staff user ID');
  const issuedBy = requireId(input?.issuedBy, 'Issuer ID');
  if (typeof input?.tokenHash !== 'string' || !HASH_PATTERN.test(input.tokenHash)) {
    throw new Error('QR token hash must be a lowercase SHA-256 hexadecimal digest.');
  }

  const result = await client.query<{ staff_user_id: string; issued_by: string }>(
    `INSERT INTO staff_attendance_qr_credentials
       (staff_user_id, token_hash, issued_by, created_at, revoked_at)
     VALUES ($1, $2, $3, now(), NULL)
     ON CONFLICT (staff_user_id) DO UPDATE
       SET token_hash = EXCLUDED.token_hash,
           issued_by = EXCLUDED.issued_by,
           created_at = now(),
           revoked_at = NULL
     RETURNING staff_user_id, issued_by`,
    [staffUserId, input.tokenHash, issuedBy]
  );

  const row = result.rows[0];
  if (!row || row.staff_user_id !== staffUserId || row.issued_by !== issuedBy) {
    throw new Error('QR credential issue could not be verified.');
  }
  return row;
}

/** Revoke the active credential; repeated revocation is safely idempotent. */
export async function revokeStaffAttendanceQrCredential(
  client: PoolClient,
  staffUserIdInput: string
): Promise<boolean> {
  const staffUserId = requireId(staffUserIdInput, 'Staff user ID');
  const result = await client.query(
    `UPDATE staff_attendance_qr_credentials
       SET revoked_at = COALESCE(revoked_at, now())
     WHERE staff_user_id = $1 AND revoked_at IS NULL`,
    [staffUserId]
  );
  return (result.rowCount ?? 0) > 0;
}

/**
 * Resolve an active QR credential without taking a row lock. A scan must then
 * lock the account first and call lockStaffAttendanceQrCredential to revalidate
 * and share-lock the credential, preserving the global account-then-credential
 * lock order used by deactivation and reissue.
 */
export async function findStaffAttendanceQrCredential(
  client: PoolClient,
  tokenHash: string
): Promise<{ staff_user_id: string; issued_by: string } | null> {
  if (typeof tokenHash !== 'string' || !HASH_PATTERN.test(tokenHash)) {
    throw new Error('QR token hash must be a lowercase SHA-256 hexadecimal digest.');
  }
  const result = await client.query<{ staff_user_id: string; issued_by: string }>(
    `SELECT staff_user_id, issued_by
       FROM staff_attendance_qr_credentials
     WHERE token_hash = $1 AND revoked_at IS NULL
     LIMIT 1`,
    [tokenHash]
  );
  return result.rows[0] ?? null;
}

/**
 * Revalidate and share-lock an active QR credential after its account row has
 * been locked. This lock order avoids deadlocks with account deactivation and
 * role changes, which lock the account before revoking the credential.
 */
export async function lockStaffAttendanceQrCredential(
  client: PoolClient,
  tokenHash: string
): Promise<{ staff_user_id: string; issued_by: string } | null> {
  if (typeof tokenHash !== 'string' || !HASH_PATTERN.test(tokenHash)) {
    throw new Error('QR token hash must be a lowercase SHA-256 hexadecimal digest.');
  }
  const result = await client.query<{ staff_user_id: string; issued_by: string }>(
    `SELECT staff_user_id, issued_by
       FROM staff_attendance_qr_credentials
     WHERE token_hash = $1 AND revoked_at IS NULL
     LIMIT 1
     FOR SHARE`,
    [tokenHash]
  );
  return result.rows[0] ?? null;
}
