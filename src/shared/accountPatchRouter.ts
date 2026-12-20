import express, { type Request, type RequestHandler, type Response } from 'express';
import type { AccountRecord, Role, StudentLoginLinkRecord } from './types.ts';
import { validateAccountPatchPayload } from './accountPatchValidation.ts';

type AccountPatchDb = {
  accounts: AccountRecord[];
  students: Array<{ id: string; user_id?: string | null }>;
  studentLoginLinks: StudentLoginLinkRecord[];
  sessions: Record<string, { userId: string; role?: Role; createdAt: string }>;
};

interface AuthedRequest extends Request {
  authUser?: AccountRecord;
  activeRole?: Role;
}

type Dependencies = {
  requireAuth: RequestHandler;
  loadDb: () => AccountPatchDb;
  saveDb: () => void;
  canManageAccounts: (role: Role) => boolean;
  isValidRole: (role: unknown) => role is Role;
  isAdminOrOwnerRole: (role: Role) => boolean;
  isExclusiveAdminEmail: (email: string) => boolean;
  hashPassword: (value: string) => string;
  sanitizeAccount: (account: AccountRecord, options?: { maskExclusiveEmail?: boolean }) => unknown;
};

function revokeUserLinksAndSessions(
  db: AccountPatchDb,
  userId: string
): void {
  for (const link of db.studentLoginLinks) {
    if (link.user_id === userId) link.revoked = true;
  }
  const account = db.accounts.find((item) => item.id === userId);
  if (account) account.sessions_revoked_before = Date.now();
  for (const [token, session] of Object.entries(db.sessions)) {
    if (session.userId === userId) delete db.sessions[token];
  }
}

export function createAccountPatchRouter(deps: Dependencies): express.Router {
  const router = express.Router();

  router.patch('/:id', deps.requireAuth, (req: AuthedRequest, res: Response) => {
    if (!req.activeRole || !deps.canManageAccounts(req.activeRole)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }

    const patchValidation = validateAccountPatchPayload(req.body);
    if (!patchValidation.ok) {
      res.status(400).json({ error: patchValidation.error });
      return;
    }

    const db = deps.loadDb();
    const account = db.accounts.find((item) => item.id === req.params.id);
    if (!account) {
      res.status(404).json({ error: 'Account not found' });
      return;
    }

    const { full_name, phone, is_active, roles, password, student_id, student_pin } =
      req.body as Partial<AccountRecord> & { student_pin?: string };

    // Enforce protected-account safeguards at the API boundary, not only in the UI.
    if (
      is_active === false &&
      (account.id === req.authUser?.id || deps.isExclusiveAdminEmail(account.email))
    ) {
      res.status(400).json({ error: 'CANNOT_DEACTIVATE_PROTECTED_ACCOUNT' });
      return;
    }
    const validRoles = roles?.filter((role): role is Role => deps.isValidRole(role));
    const effectiveRoles = roles ? validRoles! : account.roles;

    if (roles && (validRoles!.length !== roles.length || new Set(validRoles).size !== validRoles!.length)) {
      res.status(400).json({ error: 'INVALID_ACCOUNT_ROLES' });
      return;
    }

    const effectiveStudentId = student_id !== undefined ? student_id : account.student_id;
    if (effectiveRoles.some((role) => deps.isAdminOrOwnerRole(role)) && !deps.isExclusiveAdminEmail(account.email)) {
      res.status(403).json({ error: 'ADMIN_EMAIL_RESTRICTED' });
      return;
    }
    if (effectiveStudentId && db.accounts.some(
      (item) => item.id !== account.id && item.student_id === effectiveStudentId && item.roles.includes('student')
    )) {
      res.status(400).json({ error: 'This student record already has a login account' });
      return;
    }
    if (
      student_id !== undefined &&
      student_id !== account.student_id &&
      student_id &&
      (account.roles.includes('student') || effectiveRoles.includes('student')) &&
      student_pin === undefined
    ) {
      res.status(400).json({ error: 'Set a new six-digit PIN when changing the linked student record' });
      return;
    }
    if (student_pin !== undefined && (!effectiveRoles.includes('student') || !effectiveStudentId || !/^\d{6}$/.test(student_pin))) {
      res.status(400).json({ error: 'A six-digit PIN requires a linked student account' });
      return;
    }
    if (student_id && !db.students.some((student) => student.id === student_id)) {
      res.status(400).json({ error: 'Linked student record not found' });
      return;
    }
    if (student_id && db.students.some(
      (student) => student.id === student_id && student.user_id && student.user_id !== account.id
    )) {
      res.status(400).json({ error: 'This student record is already linked to another account' });
      return;
    }

    if (full_name !== undefined) account.full_name = full_name.trim();
    if (phone !== undefined) account.phone = phone.trim();
    if (is_active !== undefined) account.is_active = is_active;
    if (roles) account.roles = validRoles!;
    if (password) {
      account.password = deps.hashPassword(password);
      account.sessions_revoked_before = Date.now();
    }
    if (student_id !== undefined) {
      if (account.student_id && account.student_id !== student_id) {
        const previousStudent = db.students.find((student) => student.id === account.student_id);
        if (previousStudent?.user_id === account.id) previousStudent.user_id = null;
      }
      account.student_id = student_id || null;
      if (!account.student_id) account.student_pin_hash = null;
      if (student_id) {
        const student = db.students.find((item) => item.id === student_id);
        if (student) student.user_id = account.id;
      }
    }
    if (student_pin !== undefined) {
      account.student_pin_hash = deps.hashPassword(student_pin);
      account.sessions_revoked_before = Date.now();
    }
    if (account.is_active === false) revokeUserLinksAndSessions(db, account.id);

    deps.saveDb();
    res.json({ user: deps.sanitizeAccount(account, { maskExclusiveEmail: true }) });
  });

  return router;
}
