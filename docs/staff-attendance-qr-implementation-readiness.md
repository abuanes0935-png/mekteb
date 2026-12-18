# Staff attendance QR implementation readiness

## Verified foundations

- QR credentials are opaque 256-bit random values with the `alf-staff-v1.` prefix.
- Only SHA-256 token hashes are intended for persistence; raw QR values are returned once for rendering.
- Credential comparison validates token/hash formats and uses a timing-safe comparison.
- QR eligibility requires an active account with at least one non-student role.
- `src/shared/staffAttendanceQrIdentity.ts` resolves the current JSON account by its stable text ID only, fails closed for duplicate IDs, inactive accounts, and student-only accounts, and returns only ID/roles.
- `src/shared/staffAttendanceQrRoster.ts` builds a privacy-minimal pre-migration roster, excludes every duplicate/malformed ID, counts exclusion categories without exposing names/emails/passwords, and marks the roster unsafe if IDs are ambiguous. Both utilities have automated tests. These are read-only reconciliation aids, not an atomic cross-store identity bridge.
- `perms.manageStaffAttendance` restricts credential administration to owner/admin.
- `perms.recordOwnAttendance` permits active staff roles to record their own attendance; student-only accounts are excluded.
- `src/shared/staffAttendanceDate.ts` derives the attendance calendar date from `Africa/Addis_Ababa`, independent of the browser or server default timezone.
- Draft migration `drizzle/0007_staff_attendance_qr.sql` provides one active credential row per staff account, revocation timestamp, and one attendance record per staff member per local date.
- Draft migration `drizzle/0008_app_accounts_and_sessions.sql` adds SQL account identity, normalized unique email, hashed password storage, normalized role rows, and stateful session revocation rows keyed by a SHA-256 hash of the signed token identifier (not the bearer token).
- `src/db/staffAttendanceQrCredential.ts` provides transaction-scoped SQL primitives to issue/rotate a hash-only credential, revoke an active credential idempotently, look up a credential, and revalidate/share-lock it. Scan flow uses account-first then credential lock order to avoid deadlocks with deactivation/reissue.
- `src/db/appAccount.ts` provides transaction-scoped account row locking, staff eligibility checks, role replacement with removed-role session revocation, account deactivation, and soft deletion that revokes sessions and QR credentials while preserving attendance history.
- `src/db/appSession.ts` hashes the signed token `jti`, creates SQL sessions only for active assigned roles, resolves sessions using account-first shared locks and current role/revocation checks, and supports idempotent session revocation.
- `src/db/staffAttendanceQrService.ts` enforces active owner/admin management and active staff eligibility for QR issue/reissue/revoke, using deterministic account lock ordering.
- `src/db/staffAttendanceQrFlow.ts` resolves a QR token hash, locks/rechecks the account, revalidates the credential under a shared lock, then records one check-in per staff/local date or one valid check-out. Invalid credentials and ineligible accounts return the same generic result.
- `scripts/preflight-account-snapshot.ts` exposes a local read-only command: `npm run preflight:accounts -- /path/to/db.json`. It prints counts only, never account names/emails/passwords/PINs/session values.
- Disposable PostgreSQL migration smoke tests cover the draft schema constraints.

## Latest automated verification

- GitHub Actions run [50343803012](https://github.com/abuanes0935-png/mekteb/actions/runs/50343803012) completed successfully.
- Both `verify` and `postgres-migration-smoke` passed, including QR service/flow tests, SQL session/account tests, account-preflight tests, TypeScript check, production build, migrations `0008`/`0009`, and disposable PostgreSQL integrity/lock smoke tests.
- The run included QR credential, identity, roster, permission, timezone, finance regression, TypeScript, production build, and disposable PostgreSQL migration checks.
- This validates the commit tested by that run. It does not establish a live/staging database connection, production migration, or runtime API behavior.

## Account source-of-truth blocker

The application's authoritative account/session state is still JSON-backed through `server/store.ts` (`loadDb` / `saveDb`). QR credential records are PostgreSQL-backed. The account lifecycle audit confirmed these paths:
- initial owner/admin setup;
- `POST /api/users` account creation;
- `PATCH /api/users/:id` role and active-status changes;
- `DELETE /api/users/:id` account deletion;
- automatic student-account provisioning;
- startup normalization of legacy/demo account state.

A generic `saveDb()` synchronization hook is unsafe: it writes the entire application snapshot, is called by unrelated features, and cannot atomically commit a JSON file write with a PostgreSQL transaction. The current identity resolver and roster builder are intentionally read-only; they do not solve this race.

Detailed audit: `docs/staff-attendance-qr-account-source-audit.md`.
Account/session migration design: `docs/account-session-sql-migration-plan.md`. The migration design also records that current `v2` sessions are HMAC-signed/stateless and that production must use a stable `SESSION_SECRET`; the current random fallback is not suitable for multi-instance/restart-safe production sessions.

## Required implementation sequence

1. Complete the account/session mutation inventory, including login, portal-link login, logout, password changes, session revocation, and startup normalization.
2. Run a read-only preflight against a safe copy of the real account snapshot. Report duplicate/malformed IDs, normalized-email collisions, unsupported roles, missing hashes, and dangling references. Never silently merge or repair accounts.
3. Implement SQL account/session repositories and migration with stable IDs, hashed session tokens, and transactional role/active-state changes.
4. Rehearse backfill and reconciliation using a disposable database and a safe snapshot; verify rollback without resurrecting revoked accounts or sessions.
5. Cut account writes and session resolution over together. Do not dual-write independent stores and assume atomicity.
6. Apply the QR migration only after staging backup/restore rehearsal and operational approval.
7. Add owner/admin-only credential issue/reissue/revoke endpoints. Verify active staff eligibility under a row lock in the same transaction.
8. Add scan/check-in/out endpoints. Resolve the credential, re-check account eligibility, and write attendance in one SQL transaction. Enforce uniqueness, replay protection, Addis Ababa date boundary, rate limits, and generic invalid-token errors.
9. Test concurrent deactivation versus scan, role removal versus issuance, reissue/revoke versus scan, duplicate scans, and transaction rollback against disposable PostgreSQL.
10. Connect the employee QR administration and scan UI only after these checks pass.

## Explicit non-goals at this stage

- No production migration has been run.
- No production database or account data has been changed.
- No QR issuance/revocation API endpoint or scan endpoint is implemented.
- No deployment or live-site verification is claimed.


## Account/session preflight and mutation inventory

- Added `src/shared/staffAttendanceAccountPreflight.ts` with tests. It inspects an explicitly supplied snapshot without returning names, emails, passwords, PINs, or sessions; reports malformed/duplicate IDs, invalid/duplicate normalized emails, missing password fields, invalid role sets, inactive accounts, and student-only accounts.
- It separates QR roster readiness from account migration readiness. Inactive and student-only records are valid account records and do not by themselves block migration; duplicate/malformed IDs and invalid identity/credential/role fields do.
- CI script: `test:staff-attendance-account-preflight`.
- Added `docs/account-session-mutation-inventory.md`, covering initial admin creation, password/Firebase/portal-link sign-in, logout, password resets, admin session revocation, account CRUD, student account provisioning, startup normalization, and signed-session resolution.
- Important detail from the source audit: ordinary logout deletes the session-map entry, but portable signed tokens can be reconstructed if otherwise valid. The SQL session migration must deliberately preserve or improve logout semantics and test it.
- The preflight helper has only been tested against synthetic fixtures. It has not read a real account snapshot and must not be treated as a completed data reconciliation.



## SQL account/session foundation (draft, CI-only)

- Added draft migration `drizzle/0008_account_sessions.sql` and disposable smoke checks in `docs/account-session-migration-smoke-tests.sql`.
- The schema separates accounts, assigned roles, and hashed-token sessions. It enforces normalized email uniqueness, canonical role values, at least one role per committed account, session role membership, scrypt-only password/PIN hashes, and session expiry.
- Added `src/db/accountSession.ts` transaction-scoped primitives and unit tests for account creation, access/role updates, password rotation, session issue/resolution, and revocation.
- Session creation locks the active account row and requires the requested role to exist. Removing a role removes sessions bound to that role; deactivation and password rotation revoke all sessions.
- CI has been extended to apply migration 0008 and run its smoke tests on disposable PostgreSQL, and to run the account/session repository unit tests.
- The existing login, Firebase, portal-link, logout, password-reset, user CRUD, and startup account paths still use JSON. No route has been switched to SQL. This is not yet a functioning production account service.

