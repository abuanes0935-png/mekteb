export type AccountDeactivationDb = {
  accounts: Array<{ id: string; is_active: boolean; sessions_revoked_before?: number }>;
  studentLoginLinks: Array<{ user_id?: string | null; revoked: boolean }>;
  sessions: Record<string, { userId: string }>;
};

/**
 * Disable an account without deleting its identity or historical references.
 * Operational history (attendance, payroll, assignments, schedules, groups)
 * deliberately remains untouched.
 */
export function deactivateAccountRecord(
  db: AccountDeactivationDb,
  userId: string,
  revokedBefore = Date.now(),
): boolean {
  const account = db.accounts.find((item) => item.id === userId);
  if (!account) return false;

  account.is_active = false;
  account.sessions_revoked_before = revokedBefore;

  for (const link of db.studentLoginLinks) {
    if (link.user_id === userId) link.revoked = true;
  }
  for (const [token, session] of Object.entries(db.sessions)) {
    if (session.userId === userId) delete db.sessions[token];
  }
  return true;
}
