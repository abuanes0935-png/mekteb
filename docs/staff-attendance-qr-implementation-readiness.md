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

- GitHub Actions run [50352764541](https://github.com/abuanes0935-png/mekteb/actions/runs/50352764541) completed successfully on commit `908c474638b6a3f2e9493bf01425333bb540ed2a`.
- Both `verify` and `postgres-migration-smoke` passed, including QR router/service/flow tests, SQL account/session unit and integration tests, account-preflight and guarded backfill tests, atomic tuition proof service tests, real PostgreSQL tuition integration tests, TypeScript check, production build, and disposable migrations `0001`, `0004`, `0005`, `0007`, `0008`, and `0009`.
- The QR router memory-bound rate limiter test passed as part of the verification run.
- This validates the tested branch commit only. It does not establish a live/staging database connection, production migration, production route mount, or live-site behavior.

## Account source-of-truth blocker

The application's authoritative account/session state is still JSON-backed through `server/store.ts` (`loadDb` / `saveDb`). QR credential records are PostgreSQL-backed. The account lifecycle audit confirmed these paths:
- initial owner/admin setup;
- `POST /api/users` account creation;
- `PATCH /api/users/:id` role and active-status changes;
- `DELETE /api/users/:id` account deletion;
- automatic student-account provisioning;
- startup normalization of legacy/demo account state.

A generic `saveDb()` synchronization hook is unsafe: it writes the entire application snapshot, is called by unrelated features, and cannot atomically commit a JSON file write with a PostgreSQL transaction. The current identity resolver and roster builder are intentionally read-only; they do not solve this race.

Detailed account lifecycle audit: `docs/staff-attendance-qr-account-source-audit.md`.
Account read-dependency inventory: `docs/account-read-dependency-inventory.md` (approximately 70 direct account collection references remain in `server.ts`).
Account/session migration design: `docs/account-session-sql-migration-plan.md`. The migration design also records that current `v2` sessions are HMAC-signed/stateless and that production must use a stable `SESSION_SECRET`; the current random fallback is not suitable for multi-instance/restart-safe production sessions.

## Required implementation sequence

1. Complete the account/session mutation inventory and convert all approximately 70 account read dependencies, including login, portal-link login, logout, password changes, session revocation, teaching, student links, payroll, finance, attendance, and startup normalization.
2. Run a read-only preflight against a safe copy of the real account snapshot. Report duplicate/malformed IDs, normalized-email collisions, unsupported roles, missing hashes, and dangling references. Never silently merge or repair accounts.
3. SQL account/session repositories, account eligibility services, QR credential services, QR check-in/out flow, and an HTTP router have been implemented and have unit/HTTP-router tests. The router is not yet mounted in `server.ts`; the existing account/login routes remain JSON-backed.
4. Rehearse backfill and reconciliation using a disposable database and a safe account snapshot. Preserve stable IDs and prove rollback without resurrecting revoked accounts or sessions.
5. Cut account writes, session resolution, portal-link flows, and session revocation over together. Do not dual-write independent stores and assume atomicity.
6. Apply migrations `0008` and `0009` only after staging backup/restore rehearsal, orphan reconciliation, and operational approval.
7. Keep the already-mounted QR router disabled until SQL account/session cutover and production feature-gate configuration are verified.
8. Connect the employee QR administration and scan UI only after the route, permissions, rate limits, and transaction services pass end-to-end tests.
9. Add shared/distributed rate limiting for multi-instance deployments; the current router limiter is process-local.
10. Test concurrent deactivation versus scan, role removal versus issuance, reissue/revoke versus scan, duplicate scans, and rollback against disposable PostgreSQL.

## Explicit non-goals at this stage

- No production migration has been run.
- No production database or account data has been changed.
- The QR HTTP router and SQL services exist in the review branch. The router is mounted in `server.ts` behind a disabled-by-default feature gate; no production QR endpoint is enabled.
- No deployment or live-site verification is claimed.


## Account/session preflight and mutation inventory

- Added `src/shared/staffAttendanceAccountPreflight.ts` with tests. It inspects an explicitly supplied snapshot without returning names, emails, passwords, PINs, or sessions; reports malformed/duplicate IDs, invalid/duplicate normalized emails, missing password fields, invalid role sets, inactive accounts, and student-only accounts.
- It separates QR roster readiness from account migration readiness. Inactive and student-only records are valid account records and do not by themselves block migration; duplicate/malformed IDs and invalid identity/credential/role fields do.
- CI script: `test:staff-attendance-account-preflight`.
- Added `docs/account-session-mutation-inventory.md`, covering initial admin creation, password/Firebase/portal-link sign-in, logout, password resets, admin session revocation, account CRUD, student account provisioning, startup normalization, and signed-session resolution.
- Important detail from the source audit: ordinary logout deletes the session-map entry, but portable signed tokens can be reconstructed if otherwise valid. The SQL session migration must deliberately preserve or improve logout semantics and test it.
- The preflight helper has only been tested against synthetic fixtures. It has not read a real account snapshot and must not be treated as a completed data reconciliation.



## QR router integration boundary

- `server/staffAttendanceQrRouter.ts` implements `POST /issue`, `POST /revoke`, `POST /check-in`, and `POST /check-out`, with owner/admin checks for management, generic invalid-token responses, Addis Ababa date derivation, and a process-local scan attempt limiter.
- `server/staffAttendanceQrRouter.test.ts` exercises the HTTP router, including the disabled feature gate, authorization, token hashing, date handling, and rate limiting. The in-process limiter is bounded to prevent unbounded memory growth from rotating source addresses, but a shared limiter is still required for multi-instance deployments.
- Source inspection confirms the router is imported and mounted by `server.ts` only when `STAFF_ATTENDANCE_QR_SQL_ENABLED=true`. The gate also requires explicit stable session-secret and SQL account/session cutover flags; the routes remain disabled by default.
- The QR router's dependencies are designed to call the SQL transaction services. Do not mount or enable it until the JSON account/session cutover, database configuration, distributed rate limiter, and end-to-end route tests are ready.

