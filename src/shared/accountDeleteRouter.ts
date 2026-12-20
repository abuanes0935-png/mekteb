import express, { type Request, type RequestHandler, type Response } from 'express';
import type { AccountRecord, Role } from './types.ts';
import { deactivateAccountRecord, type AccountDeactivationDb } from './accountDeactivation.ts';

interface AuthedRequest extends Request {
  authUser?: AccountRecord;
  activeRole?: Role;
}

type Dependencies = {
  requireAuth: RequestHandler;
  loadDb: () => Omit<AccountDeactivationDb, 'accounts'> & { accounts: AccountRecord[] };
  saveDb: () => void;
  canDeleteAccounts: (role: Role) => boolean;
  isExclusiveAdminEmail: (email: string) => boolean;
  now?: () => number;
};

export function createAccountDeleteRouter(deps: Dependencies): express.Router {
  const router = express.Router();

  router.delete('/:id', deps.requireAuth, (req: AuthedRequest, res: Response) => {
    if (!req.activeRole || !deps.canDeleteAccounts(req.activeRole)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }

    const db = deps.loadDb();
    const account = db.accounts.find((item) => item.id === req.params.id);
    if (!account) {
      res.status(404).json({ error: 'Account not found' });
      return;
    }
    if (account.id === req.authUser?.id || deps.isExclusiveAdminEmail(account.email)) {
      res.status(400).json({ error: 'CANNOT_DELETE_SELF' });
      return;
    }

    // DELETE remains a compatibility alias; offboarding is reversible.
    if (!deactivateAccountRecord(db, account.id, (deps.now ?? Date.now)())) {
      res.status(404).json({ error: 'Account not found' });
      return;
    }
    deps.saveDb();
    res.json({ ok: true, deactivated: true });
  });

  return router;
}
