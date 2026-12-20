import type { PoolClient } from 'pg';
import { ROLES, isValidRole } from '../shared/roles.ts';
import type { AccountRecord, Role } from '../shared/types.ts';

const ROLE_SET = new Set<string>(ROLES);

function requireId(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim() || value.trim() !== value || value.length > 256) {
    throw new Error(`${field} must be a non-empty string of at most 256 characters.`);
  }
  return value;
}

function validateRoles(value: unknown): Role[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error('At least one account role is required.');
  }
  if (!value.every((role) => typeof role === 'string' && ROLE_SET.has(role))) {
    throw new Error('Account roles contain an unsupported role.');
  }
  if (new Set(value).size !== value.length) {
    throw new Error('Account roles must not contain duplicates.');
  }
  return [...value] as Role[];
}

export interface SqlAppAccountEligibility {
  id: string;
  is_active: boolean;
  roles: Role[];
  sessions_revoked_before: Date | null;
}

/**
 * Lock the account row and read its canonical role rows.
 * Caller owns the transaction; do not use outside a transaction when making
 * a decision that must serialize with account activation or role changes.
 */
export async function lockSqlAppAccount(
  client: PoolClient,
  userIdInput: string
): Promise<SqlAppAccountEligibility | null> {
  const userId = requireId(userIdInput, 'User ID');
  const result = await client.query<{ id: string; is_active: boolean; role: string | null; sessions_revoked_before: Date | null }>(
    `SELECT a.id, a.is_active, a.sessions_revoked_before, r.role
       FROM app_accounts a
       LEFT JOIN app_account_roles r ON r.user_id = a.id
      WHERE a.id = $1 AND a.deleted_at IS NULL
      ORDER BY r.role
      FOR UPDATE OF a`,
    [userId]
  );
  if (result.rows.length === 0) return null;

  const first = result.rows[0];
  if (first.id !== userId || typeof first.is_active !== 'boolean') {
    throw new Error('SQL account row is malformed.');
  }
  const roles: Role[] = [];
  for (const row of result.rows) {
    if (row.id !== userId || row.is_active !== first.is_active) {
      throw new Error('SQL account eligibility rows are inconsistent.');
    }
    if (row.role === null) continue;
    if (!isValidRole(row.role)) throw new Error('SQL account contains an unsupported role.');
    roles.push(row.role);
  }
  if (new Set(roles).size !== roles.length) {
    throw new Error('SQL account contains duplicate roles.');
  }
  const revokedBefore = first.sessions_revoked_before ?? null;
  if (revokedBefore !== null && (!(revokedBefore instanceof Date) || !Number.isFinite(revokedBefore.getTime()))) {
    throw new Error('SQL account session revocation cutoff is malformed.');
  }
  return { id: userId, is_active: first.is_active, roles, sessions_revoked_before: revokedBefore };
}

/** Lock and return only active accounts with at least one non-student role. */
export async function findSqlAccountForAuth(
  client: PoolClient,
  userIdInput: unknown
): Promise<AccountRecord | null> {
  const userId = requireId(userIdInput, 'User ID');
  const result = await client.query<{
    id: string;
    email_normalized: string;
    password_hash: string;
    full_name: string;
    phone: string;
    is_active: boolean;
    student_id: string | null;
    student_pin_hash: string | null;
    created_at: Date;
    sessions_revoked_before: Date | null;
    role: string | null;
  }>(
    'SELECT a.id, a.email_normalized, a.password_hash, a.full_name, a.phone, a.is_active, ' +
      'a.student_id, a.student_pin_hash, a.created_at, a.sessions_revoked_before, r.role ' +
      'FROM app_accounts a LEFT JOIN app_account_roles r ON r.user_id = a.id ' +
      'WHERE a.id = $1 AND a.deleted_at IS NULL AND a.is_active = TRUE ' +
      'ORDER BY r.role FOR SHARE OF a',
    [userId]
  );
  if (!result.rows.length) return null;
  const first = result.rows[0];
  if (
    first.id !== userId ||
    typeof first.email_normalized !== 'string' ||
    typeof first.password_hash !== 'string' ||
    !/^scrypt:[a-f0-9]{32}:[a-f0-9]{128}$/.test(first.password_hash) ||
    typeof first.full_name !== 'string' ||
    typeof first.phone !== 'string' ||
    first.is_active !== true ||
    !(first.created_at instanceof Date) ||
    !Number.isFinite(first.created_at.getTime())
  ) {
    throw new Error('SQL account auth record is malformed.');
  }
  const roles = [...new Set(result.rows.map((row) => row.role).filter((role): role is string => Boolean(role)))];
  if (!roles.length || roles.some((role) => !isValidRole(role))) return null;
  const revokedBefore = first.sessions_revoked_before ?? null;
  if (revokedBefore !== null && (!(revokedBefore instanceof Date) || !Number.isFinite(revokedBefore.getTime()))) {
    throw new Error('SQL account session revocation cutoff is malformed.');
  }

  return {
    id: first.id,
    email: first.email_normalized,
    password: first.password_hash,
    full_name: first.full_name,
    phone: first.phone,
    is_active: true,
    roles: roles as Role[],
    student_id: first.student_id,
    student_pin_hash: first.student_pin_hash,
    sessions_revoked_before: revokedBefore?.getTime(),
    created_at: first.created_at.toISOString(),
  };
}

/** Resolve an active account for email/password sign-in using normalized email. */
export async function findSqlAccountByEmailForAuth(
  client: PoolClient,
  emailInput: unknown
): Promise<AccountRecord | null> {
  if (typeof emailInput !== 'string' || !emailInput.trim() || emailInput.length > 320) {
    throw new Error('Email must be a non-empty string of at most 320 characters.');
  }
  const email = emailInput.trim().toLowerCase();
  const result = await client.query<{
    id: string;
    email_normalized: string;
    password_hash: string;
    full_name: string;
    phone: string;
    is_active: boolean;
    student_id: string | null;
    student_pin_hash: string | null;
    created_at: Date;
    sessions_revoked_before: Date | null;
    role: string | null;
  }>(
    'SELECT a.id, a.email_normalized, a.password_hash, a.full_name, a.phone, a.is_active, ' +
      'a.student_id, a.student_pin_hash, a.created_at, a.sessions_revoked_before, r.role ' +
      'FROM app_accounts a LEFT JOIN app_account_roles r ON r.user_id = a.id ' +
      'WHERE a.email_normalized = $1 AND a.deleted_at IS NULL AND a.is_active = TRUE ' +
      'ORDER BY r.role FOR SHARE OF a',
    [email]
  );
  if (!result.rows.length) return null;
  const first = result.rows[0];
  if (
    typeof first.id !== 'string' || !first.id.trim() || first.id.trim() !== first.id ||
    first.email_normalized !== email ||
    typeof first.password_hash !== 'string' ||
    !/^scrypt:[a-f0-9]{32}:[a-f0-9]{128}$/.test(first.password_hash) ||
    typeof first.full_name !== 'string' ||
    typeof first.phone !== 'string' ||
    first.is_active !== true ||
    !(first.created_at instanceof Date) ||
    !Number.isFinite(first.created_at.getTime())
  ) {
    throw new Error('SQL account auth record is malformed.');
  }
  const rawRoles = result.rows.map((row) => row.role).filter((role): role is string => role !== null);
  if (!rawRoles.length || rawRoles.some((role) => !isValidRole(role)) || new Set(rawRoles).size !== rawRoles.length) {
    throw new Error('SQL account auth roles are malformed.');
  }
  const revokedBefore = first.sessions_revoked_before ?? null;
  if (revokedBefore !== null && (!(revokedBefore instanceof Date) || !Number.isFinite(revokedBefore.getTime()))) {
    throw new Error('SQL account session revocation cutoff is malformed.');
  }
  return {
    id: first.id,
    email: first.email_normalized,
    password: first.password_hash,
    full_name: first.full_name,
    phone: first.phone,
    is_active: true,
    roles: rawRoles as Role[],
    student_id: first.student_id,
    student_pin_hash: first.student_pin_hash,
    sessions_revoked_before: revokedBefore?.getTime(),
    created_at: first.created_at.toISOString(),
  };
}

export async function lockEligibleSqlStaffAccount(
  client: PoolClient,
  userId: string
): Promise<SqlAppAccountEligibility | null> {
  const account = await lockSqlAppAccount(client, userId);
  if (!account || !account.is_active || !account.roles.some((role) => role !== 'student')) {
    return null;
  }
  return account;
}

/**
 * Replace roles under the caller's transaction. Sessions for removed roles are
 * revoked; a staff QR credential is revoked if the account becomes student-only.
 */
export async function replaceSqlAppAccountRoles(
  client: PoolClient,
  userIdInput: string,
  rolesInput: unknown
): Promise<boolean> {
  const userId = requireId(userIdInput, 'User ID');
  const roles = validateRoles(rolesInput);
  const account = await lockSqlAppAccount(client, userId);
  if (!account) return false;

  await client.query('DELETE FROM app_account_roles WHERE user_id = $1', [userId]);
  for (const role of roles) {
    await client.query(
      'INSERT INTO app_account_roles (user_id, role) VALUES ($1, $2)',
      [userId, role]
    );
  }
  await client.query(
    `UPDATE app_sessions
        SET revoked_at = COALESCE(revoked_at, NOW())
      WHERE user_id = $1
        AND revoked_at IS NULL
        AND NOT (active_role = ANY($2::text[]))`,
    [userId, roles]
  );
  if (!roles.some((role) => role !== 'student')) {
    await client.query(
      `UPDATE staff_attendance_qr_credentials
          SET revoked_at = COALESCE(revoked_at, NOW())
        WHERE staff_user_id = $1 AND revoked_at IS NULL`,
      [userId]
    );
  }
  await client.query(
    'UPDATE app_accounts SET updated_at = NOW() WHERE id = $1',
    [userId]
  );
  return true;
}

/**
 * Replace an account password and invalidate every previously issued SQL
 * session atomically. The caller must run this inside a transaction and may
 * create a replacement session only after this function returns.
 */
export async function updateSqlAppAccountPassword(
  client: PoolClient,
  userIdInput: string,
  passwordHashInput: unknown
): Promise<boolean> {
  const userId = requireId(userIdInput, 'User ID');
  if (
    typeof passwordHashInput !== 'string' ||
    !/^scrypt:[a-f0-9]{32}:[a-f0-9]{128}$/.test(passwordHashInput)
  ) {
    throw new Error('Account password hash is malformed.');
  }
  const account = await lockSqlAppAccount(client, userId);
  if (!account || !account.is_active) return false;

  await client.query(
    `UPDATE app_accounts
        SET password_hash = $2,
            sessions_revoked_before = clock_timestamp(),
            updated_at = clock_timestamp()
      WHERE id = $1 AND is_active = TRUE AND deleted_at IS NULL`,
    [userId, passwordHashInput]
  );
  await client.query(
    `UPDATE app_sessions
        SET revoked_at = COALESCE(revoked_at, clock_timestamp())
      WHERE user_id = $1 AND revoked_at IS NULL`,
    [userId]
  );
  return true;
}

/**
 * Activate/deactivate an account under the caller's transaction. Deactivation
 * revokes every SQL session and any active staff QR credential atomically.
 */
export async function setSqlAppAccountActive(
  client: PoolClient,
  userIdInput: string,
  isActive: boolean
): Promise<boolean> {
  const userId = requireId(userIdInput, 'User ID');
  if (typeof isActive !== 'boolean') throw new Error('Account active status must be boolean.');
  const account = await lockSqlAppAccount(client, userId);
  if (!account) return false;

  await client.query(
    `UPDATE app_accounts
        SET is_active = $2,
            sessions_revoked_before = CASE WHEN $2 THEN sessions_revoked_before ELSE NOW() END,
            updated_at = NOW()
      WHERE id = $1`,
    [userId, isActive]
  );
  if (!isActive) {
    await client.query(
      `UPDATE app_sessions
          SET revoked_at = COALESCE(revoked_at, NOW())
        WHERE user_id = $1 AND revoked_at IS NULL`,
      [userId]
    );
    await client.query(
      `UPDATE staff_attendance_qr_credentials
          SET revoked_at = COALESCE(revoked_at, NOW())
        WHERE staff_user_id = $1 AND revoked_at IS NULL`,
      [userId]
    );
  }
  return true;
}

/**
 * Soft-delete an account so historical attendance and finance audit references
 * remain attributable. Caller owns the transaction.
 */
export async function softDeleteSqlAppAccount(
  client: PoolClient,
  userIdInput: string
): Promise<boolean> {
  const userId = requireId(userIdInput, 'User ID');
  const account = await lockSqlAppAccount(client, userId);
  if (!account) return false;

  await client.query(
    `UPDATE app_accounts
        SET is_active = FALSE,
            deleted_at = COALESCE(deleted_at, NOW()),
            sessions_revoked_before = NOW(),
            updated_at = NOW()
      WHERE id = $1 AND deleted_at IS NULL`,
    [userId]
  );
  await client.query(
    `UPDATE app_sessions
        SET revoked_at = COALESCE(revoked_at, NOW())
      WHERE user_id = $1 AND revoked_at IS NULL`,
    [userId]
  );
  await client.query(
    `UPDATE staff_attendance_qr_credentials
        SET revoked_at = COALESCE(revoked_at, NOW())
      WHERE staff_user_id = $1 AND revoked_at IS NULL`,
    [userId]
  );
  return true;
}
