import type { PoolClient } from 'pg';
import { findSqlAccountForAuth } from './appAccount.ts';
import { findSqlAppSession, hashSessionTokenId } from './appSession.ts';
import { passwordVersionTag, verifySignedSessionToken } from '../shared/signedSessionToken.ts';
import type { ResolvedSession } from '../shared/sessionAuthMiddleware.ts';

/**
 * Resolve a signed v2 bearer token against PostgreSQL account and session
 * state. The caller owns the transaction and must commit/rollback it.
 */
export async function resolveSqlSessionFromToken(
  client: PoolClient,
  token: string | null | undefined,
  secret: string,
  nowMs = Date.now()
): Promise<ResolvedSession | null> {
  if (typeof secret !== 'string' || secret.length < 32) {
    throw new Error('SQL session authentication requires a stable secret of at least 32 characters.');
  }
  const payload = verifySignedSessionToken(token, secret, nowMs);
  if (!payload) return null;

  const tokenHash = hashSessionTokenId(payload.jti);
  const session = await findSqlAppSession(client, tokenHash);
  if (!session) return null;
  if (
    session.user_id !== payload.uid ||
    session.active_role !== payload.role ||
    !(session.issued_at instanceof Date) ||
    !(session.expires_at instanceof Date) ||
    session.issued_at.getTime() !== payload.iat ||
    session.expires_at.getTime() !== payload.exp
  ) {
    return null;
  }

  const user = await findSqlAccountForAuth(client, payload.uid);
  if (!user || !user.is_active || !user.roles.includes(payload.role)) return null;
  if (passwordVersionTag(user.password) !== payload.pv) return null;
  if (user.sessions_revoked_before && payload.iat < user.sessions_revoked_before) return null;

  return { user, role: payload.role, issuedAtMs: payload.iat };
}
