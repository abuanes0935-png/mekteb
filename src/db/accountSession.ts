import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { ROLES, type Role } from '../shared/roles.ts';

export interface SqlAccountRecord {
  id: string;
  email: string;
  password_hash: string;
  full_name: string;
  phone: string;
  is_active: boolean;
  student_id: string | null;
  student_pin_hash: string | null;
  sessions_revoked_before: Date | null;
  created_at: Date;
  updated_at: Date;
  roles: Role[];
}

export interface CreateSqlAccountInput {
  id: string;
  email: string;
  passwordHash: string;
  fullName: string;
  phone?: string;
  isActive?: boolean;
  studentId?: string | null;
  studentPinHash?: string | null;
  createdAt: Date;
  roles: Role[];
}

function requiredText(value: unknown, label: string, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new Error(`Invalid ${label}`);
  }
  return value.trim();
}

function validateRoles(roles: readonly Role[]): Role[] {
  if (!Array.isArray(roles) || roles.length === 0) throw new Error('At least one role is required');
  const unique = [...new Set(roles)];
  if (unique.length !== roles.length || unique.some((role) => !(ROLES as string[]).includes(role))) {
    throw new Error('Invalid or duplicate account role');
  }
  return unique;
}

export function hashAppSessionToken(token: string): string {
  const raw = requiredText(token, 'session token', 2048);
  if (raw.length < 20) throw new Error('Invalid session token');
  return createHash('sha256').update(raw, 'utf8').digest('hex');
}

export async function createSqlAccount(
  client: PoolClient,
  input: CreateSqlAccountInput
): Promise<void> {
  const id = requiredText(input.id, 'account ID', 256);
  const email = requiredText(input.email, 'email', 320);
  const passwordHash = requiredText(input.passwordHash, 'password hash', 1024);
  if (!/^scrypt:[a-f0-9]{32}:[a-f0-9]{128}$/.test(passwordHash)) {
    throw new Error('Password must be stored as a scrypt hash');
  }
  if (input.studentPinHash != null && !/^scrypt:[a-f0-9]{32}:[a-f0-9]{128}$/.test(input.studentPinHash)) {
    throw new Error('Student PIN must be stored as a scrypt hash');
  }
  const fullName = requiredText(input.fullName, 'full name', 256);
  const roles = validateRoles(input.roles);
  await client.query(
    `INSERT INTO app_accounts
      (id, email, password_hash, full_name, phone, is_active, student_id,
       student_pin_hash, created_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,now())`,
    [id, email, passwordHash, fullName, input.phone ?? '', input.isActive ?? true,
      input.studentId ?? null, input.studentPinHash ?? null, input.createdAt]
  );
  for (const role of roles) {
    await client.query(
      'INSERT INTO app_account_roles (account_id, role) VALUES ($1,$2)',
      [id, role]
    );
  }
}

export async function updateSqlAccountAccess(
  client: PoolClient,
  input: { accountId: string; isActive: boolean; roles: Role[]; now: Date }
): Promise<boolean> {
  const accountId = requiredText(input.accountId, 'account ID', 256);
  const roles = validateRoles(input.roles);
  const locked = await client.query(
    'SELECT id FROM app_accounts WHERE id = $1 FOR UPDATE',
    [accountId]
  );
  if (locked.rowCount !== 1) return false;

  await client.query(
    'UPDATE app_accounts SET is_active = $2, updated_at = $3, ' +
      'sessions_revoked_before = CASE WHEN $2 THEN sessions_revoked_before ELSE $3 END WHERE id = $1',
    [accountId, input.isActive, input.now]
  );
  await client.query(
    'DELETE FROM app_account_roles WHERE account_id = $1 AND role <> ALL($2::text[])',
    [accountId, roles]
  );
  for (const role of roles) {
    await client.query(
      'INSERT INTO app_account_roles (account_id, role) VALUES ($1,$2) ON CONFLICT DO NOTHING',
      [accountId, role]
    );
  }
  if (!input.isActive) {
    await client.query(
      'UPDATE app_sessions SET revoked_at = COALESCE(revoked_at, $2) WHERE user_id = $1',
      [accountId, input.now]
    );
  }
  return true;
}

export async function issueSqlAccountSession(
  client: PoolClient,
  input: { tokenHash: string; userId: string; activeRole: Role; createdAt: Date; expiresAt: Date }
): Promise<boolean> {
  if (!/^[a-f0-9]{64}$/.test(input.tokenHash)) throw new Error('Invalid session token hash');
  const userId = requiredText(input.userId, 'account ID', 256);
  if (!(ROLES as string[]).includes(input.activeRole)) throw new Error('Invalid session role');
  if (!(input.expiresAt > input.createdAt)) throw new Error('Invalid session expiry');
  const result = await client.query(
    `WITH eligible_account AS (
       SELECT a.id FROM app_accounts a
       JOIN app_account_roles r ON r.account_id = a.id AND r.role = $3
       WHERE a.id = $2 AND a.is_active = TRUE
       FOR UPDATE OF a
     )
     INSERT INTO app_sessions (token_hash,user_id,active_role,created_at,expires_at)
     SELECT $1,id,$3,$4,$5 FROM eligible_account
     RETURNING token_hash`,
    [input.tokenHash, userId, input.activeRole, input.createdAt, input.expiresAt]
  );
  return result.rowCount === 1;
}

export async function resolveSqlAccountSession(
  client: PoolClient,
  tokenHash: string,
  now: Date
): Promise<{ account: SqlAccountRecord; activeRole: Role } | null> {
  if (!/^[a-f0-9]{64}$/.test(tokenHash)) return null;
  const result = await client.query(
    `SELECT a.id,a.email,a.password_hash,a.full_name,a.phone,a.is_active,
            a.student_id,a.student_pin_hash,a.sessions_revoked_before,
            a.created_at,a.updated_at,s.active_role
     FROM app_sessions s
     JOIN app_accounts a ON a.id = s.user_id
     JOIN app_account_roles r ON r.account_id = a.id AND r.role = s.active_role
     WHERE s.token_hash = $1
       AND s.revoked_at IS NULL
       AND s.expires_at > $2
       AND a.is_active = TRUE
       AND (a.sessions_revoked_before IS NULL OR s.created_at >= a.sessions_revoked_before)
     LIMIT 1`,
    [tokenHash, now]
  );
  const row = result.rows[0] as (Omit<SqlAccountRecord, 'roles'> & { active_role: Role }) | undefined;
  if (!row) return null;
  const roleResult = await client.query(
    'SELECT role FROM app_account_roles WHERE account_id = $1 ORDER BY role',
    [row.id]
  );
  const roles = roleResult.rows.map((item) => item.role).filter((role): role is Role =>
    typeof role === 'string' && (ROLES as string[]).includes(role)
  );
  if (!roles.includes(row.active_role)) return null;
  const { active_role: activeRole, ...accountFields } = row;
  return { account: { ...accountFields, roles }, activeRole };
}

export async function revokeSqlAccountSession(
  client: PoolClient,
  tokenHash: string,
  now: Date
): Promise<boolean> {
  if (!/^[a-f0-9]{64}$/.test(tokenHash)) return false;
  const result = await client.query(
    'UPDATE app_sessions SET revoked_at = COALESCE(revoked_at, $2) WHERE token_hash = $1 AND revoked_at IS NULL',
    [tokenHash, now]
  );
  return result.rowCount === 1;
}

export async function revokeAllSqlAccountSessions(
  client: PoolClient,
  accountId: string,
  now: Date
): Promise<boolean> {
  const id = requiredText(accountId, 'account ID', 256);
  const locked = await client.query(
    'SELECT id FROM app_accounts WHERE id = $1 FOR UPDATE',
    [id]
  );
  if (locked.rowCount !== 1) return false;
  await client.query(
    'UPDATE app_accounts SET sessions_revoked_before = $2, updated_at = $2 WHERE id = $1',
    [id, now]
  );
  await client.query(
    'UPDATE app_sessions SET revoked_at = COALESCE(revoked_at, $2) WHERE user_id = $1',
    [id, now]
  );
  return true;
}

export async function updateSqlAccountPassword(
  client: PoolClient,
  input: { accountId: string; passwordHash: string; now: Date }
): Promise<boolean> {
  const accountId = requiredText(input.accountId, 'account ID', 256);
  const passwordHash = requiredText(input.passwordHash, 'password hash', 1024);
  if (!/^scrypt:[a-f0-9]{32}:[a-f0-9]{128}$/.test(passwordHash)) {
    throw new Error('Password must be stored as a scrypt hash');
  }
  const locked = await client.query(
    'SELECT id FROM app_accounts WHERE id = $1 FOR UPDATE',
    [accountId]
  );
  if (locked.rowCount !== 1) return false;
  await client.query(
    'UPDATE app_accounts SET password_hash = $2, sessions_revoked_before = $3, updated_at = $3 WHERE id = $1',
    [accountId, passwordHash, input.now]
  );
  await client.query(
    'UPDATE app_sessions SET revoked_at = COALESCE(revoked_at, $2) WHERE user_id = $1',
    [accountId, input.now]
  );
  return true;
}
