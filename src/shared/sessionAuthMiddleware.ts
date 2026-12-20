import type { NextFunction, Request, Response } from 'express';
import { isAdminOrOwnerRole, isValidRole } from './roles.ts';
import { isExclusiveAdminEmail } from '../../server/adminConfig.ts';
import type { AccountRecord, Role } from './types.ts';

export interface SessionAuthedRequest extends Request {
  authUser?: AccountRecord;
  activeRole?: Role;
}

export interface ResolvedSession {
  user: AccountRecord;
  role?: Role;
  issuedAtMs: number;
}

export interface SessionAuthDependencies<Db> {
  getDb: () => Db;
  resolveSession: (db: Db, token: string) => ResolvedSession | null | Promise<ResolvedSession | null>;
}

export function createSessionAuthMiddleware<Db>(
  dependencies: SessionAuthDependencies<Db>
) {
  return async (req: SessionAuthedRequest, res: Response, next: NextFunction): Promise<void> => {
    const auth = req.headers.authorization;
    const token = auth?.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    if (!token) {
      res.status(401).json({ error: 'Not signed in' });
      return;
    }

    let resolved: ResolvedSession | null;
    try {
      resolved = await dependencies.resolveSession(dependencies.getDb(), token);
    } catch {
      res.status(503).json({ error: 'AUTH_UNAVAILABLE' });
      return;
    }
    if (!resolved) {
      res.status(401).json({ error: 'Session expired' });
      return;
    }

    const user = resolved.user;
    const requestedRole =
      (req.headers['x-active-role'] as string | undefined) ||
      (req.query.role as string | undefined);

    if (isValidRole(requestedRole)) {
      if (!user.roles.includes(requestedRole)) {
        res.status(403).json({ error: 'Role access denied' });
        return;
      }
      if (isAdminOrOwnerRole(requestedRole) && !isExclusiveAdminEmail(user.email)) {
        res.status(403).json({ error: 'ADMIN_EMAIL_RESTRICTED' });
        return;
      }
      req.activeRole = requestedRole;
    } else {
      const fallbackRole =
        (resolved.role && user.roles.includes(resolved.role) ? resolved.role : undefined) ??
        user.roles.find((role) => !isAdminOrOwnerRole(role) || isExclusiveAdminEmail(user.email)) ??
        user.roles[0];
      if (isAdminOrOwnerRole(fallbackRole) && !isExclusiveAdminEmail(user.email)) {
        res.status(403).json({ error: 'ADMIN_EMAIL_RESTRICTED' });
        return;
      }
      req.activeRole = fallbackRole;
    }

    req.authUser = user;
    next();
  };
}
