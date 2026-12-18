import type { PoolClient } from 'pg';
import { perms } from '../shared/roles.ts';
import type { Role } from '../shared/types.ts';
import { createStaffAttendanceQrCredential } from '../shared/staffAttendanceQr.ts';
import { lockSqlAppAccount } from './appAccount.ts';
import {
  issueStaffAttendanceQrCredential,
  revokeStaffAttendanceQrCredential,
} from './staffAttendanceQrCredential.ts';

function requireId(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 256) {
    throw new Error(`${field} must be a non-empty string of at most 256 characters.`);
  }
  return value;
}

function canManageStaffAttendance(roles: readonly Role[]): boolean {
  return roles.some((role) => perms.manageStaffAttendance(role));
}

async function lockTargetAndActorAccounts(
  client: PoolClient,
  targetUserId: string,
  actorUserId: string
): Promise<Map<string, Awaited<ReturnType<typeof lockSqlAppAccount>>>> {
  const accounts = new Map<string, Awaited<ReturnType<typeof lockSqlAppAccount>>>();
  for (const userId of [...new Set([targetUserId, actorUserId])].sort()) {
    accounts.set(userId, await lockSqlAppAccount(client, userId));
  }
  return accounts;
}

/**
 * Issue or rotate a staff QR credential. The caller must provide a transaction
 * client. Target account is locked first, then issuer; credential upsert follows
 * those account locks. Raw token is returned once and must never be logged.
 */
export async function issueSqlStaffAttendanceQrCredential(
  client: PoolClient,
  input: { staffUserId: string; issuedBy: string }
): Promise<{ token: string; staffUserId: string; issuedBy: string }> {
  const staffUserId = requireId(input?.staffUserId, 'Staff user ID');
  const issuedBy = requireId(input?.issuedBy, 'Issuer ID');

  const accounts = await lockTargetAndActorAccounts(client, staffUserId, issuedBy);
  const target = accounts.get(staffUserId);
  if (!target || !target.is_active || !target.roles.some((role) => role !== 'student')) {
    throw new Error('Target account is not eligible for staff attendance QR.');
  }

  const issuer = accounts.get(issuedBy);
  if (!issuer || !issuer.is_active || !canManageStaffAttendance(issuer.roles)) {
    throw new Error('Issuer is not authorized to manage staff attendance QR.');
  }

  const credential = createStaffAttendanceQrCredential();
  await issueStaffAttendanceQrCredential(client, {
    staffUserId,
    issuedBy,
    tokenHash: credential.token_hash,
  });
  return { token: credential.token, staffUserId, issuedBy };
}

/** Revoke a credential after locking the target and authorized issuer accounts. */
export async function revokeSqlStaffAttendanceQrCredential(
  client: PoolClient,
  input: { staffUserId: string; revokedBy: string }
): Promise<boolean> {
  const staffUserId = requireId(input?.staffUserId, 'Staff user ID');
  const revokedBy = requireId(input?.revokedBy, 'Revoker ID');

  const accounts = await lockTargetAndActorAccounts(client, staffUserId, revokedBy);
  const target = accounts.get(staffUserId);
  if (!target) return false;

  const issuer = accounts.get(revokedBy);
  if (!issuer || !issuer.is_active || !canManageStaffAttendance(issuer.roles)) {
    throw new Error('Revoker is not authorized to manage staff attendance QR.');
  }
  return revokeStaffAttendanceQrCredential(client, staffUserId);
}
