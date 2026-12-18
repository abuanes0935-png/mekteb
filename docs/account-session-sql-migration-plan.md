# Account and session SQL migration plan

Date: 2026-12-18
Target branch: `chatgpt/al-falah-review-fixes`
Status: design only; no production migration or route cutover.

## Goal

Provide one transactional source of truth for account identity, active status, assigned roles, password hash, and session revocation so staff QR issuance and attendance scans can enforce eligibility inside the same PostgreSQL transaction that changes QR credentials or attendance records.

## Existing source model

`AccountRecord` currently contains:
- `id`, `email`, `password`, `full_name`, `phone`
- `is_active`, `roles`, optional `student_id`
- optional `student_pin_hash`, optional `sessions_revoked_before`
- `created_at`

Authentication currently supports both:
- JSON-backed session entries keyed by the raw bearer token; and
- stateless `v2` bearer tokens signed with HMAC-SHA256. The signed payload includes user ID, role, password-version tag, issued/expiry timestamps, and a random token identifier (`jti`). When a valid signed token is not in the JSON session map, the resolver verifies it and reconstructs a JSON session entry.

The signing secret is read from `SESSION_SECRET`, but the current code falls back to a newly generated random secret when the environment variable is absent. That fallback is not stable across restarts or multiple server instances. Production SQL session cutover must require a stable, sufficiently random secret from the deployment secret manager and fail startup if it is missing; do not silently generate a process-local production secret.

The JSON resolver checks that the account is active, that the password-version tag still matches, and that the issued time is not older than `sessions_revoked_before`. Middleware separately checks that the selected role remains assigned. Account state is therefore not yet SQL-authoritative.

Account lifecycle changes are distributed across initial admin setup, `POST /api/users`, `PATCH /api/users/:id`, `DELETE /api/users/:id`, and automatic student-account provisioning. Startup normalization also changes some legacy/demo account fields. All must be covered by any cutover.

## Proposed PostgreSQL model (draft migration implemented; not production-applied)

The additive draft schema is in `drizzle/0008_app_accounts_and_sessions.sql`. Its constraints are exercised by `docs/app-account-session-migration-smoke-tests.sql` in the disposable PostgreSQL CI job. This verifies the schema mechanics only; it does not migrate the JSON snapshot, wire application routes, or authorize production use.

### `app_accounts`
- `id TEXT PRIMARY KEY` (preserve existing stable IDs; never synthesize replacement IDs during migration)
- `email_normalized TEXT NOT NULL UNIQUE`
- `password_hash TEXT NOT NULL`
- `full_name TEXT NOT NULL`
- `phone TEXT NOT NULL DEFAULT ''`
- `is_active BOOLEAN NOT NULL`
- `roles TEXT[] NOT NULL` (validate every role against the application's canonical role list at the service boundary)
- `student_id TEXT NULL`
- `student_pin_hash TEXT NULL`
- `sessions_revoked_before TIMESTAMPTZ NULL`
- `created_at TIMESTAMPTZ NOT NULL`
- `updated_at TIMESTAMPTZ NOT NULL`

Add a check that roles is non-empty and contains no duplicate values. Do not add a foreign key to a student table until the student record's authoritative storage and deletion semantics have been confirmed.

### `app_sessions`
Use stateful SQL sessions after cutover, even though the current application also accepts stateless signed tokens.

- `token_id_hash BYTEA PRIMARY KEY` (SHA-256 hash of the signed token's random `jti`; never store the raw bearer token)
- `user_id TEXT NOT NULL REFERENCES app_accounts(id)`
- `active_role TEXT NOT NULL`
- `issued_at TIMESTAMPTZ NOT NULL`
- `expires_at TIMESTAMPTZ NOT NULL`
- `revoked_at TIMESTAMPTZ NULL`

On every request, verify the token signature and expiry, hash the `jti`, find a non-revoked session row, then join the current account row. Reject inactive accounts, roles no longer assigned, and sessions older than the account-wide revocation cutoff. Account-wide deactivation/password reset can update the cutoff and revoke rows in the same transaction. Role-specific revocation updates the corresponding session rows. Keep the HMAC signing key stable across all instances.

For a simpler and safer first cutover, invalidate all pre-cutover bearer sessions and require users to sign in again. Do not attempt to import stateless sessions without a reliable way to reconcile their `jti`, issue time, expiry, and revocation state.

### Account eligibility and QR credentials

QR issuance must lock the account row (`SELECT ... FOR UPDATE`) and verify `is_active = true` and at least one non-student role before inserting or rotating the credential. Scan/check-in must resolve the token hash, lock the account row, re-check eligibility, and write the attendance event in the same transaction. Deactivation, role removal, QR revocation, and scan must serialize on the same account/credential rows.

## Implemented draft foundations

- Draft SQL migrations `0008_app_accounts_and_sessions.sql` and `0009_staff_attendance_account_foreign_keys.sql` are present and pass disposable PostgreSQL smoke tests. Account soft deletion is represented by `deleted_at`; attendance history restricts hard deletion, while QR credentials and sessions are linked to accounts.
- `src/db/appAccount.ts` provides transaction-scoped account eligibility, role replacement, deactivation, and soft-delete primitives.
- `src/db/appSession.ts` provides `jti` hashing and stateful SQL session create/resolve/revoke primitives. Resolution locks account before session to match the account-mutation lock order.
- `src/db/staffAttendanceQrService.ts` provides owner/admin issue/reissue/revoke services and deterministic account lock ordering.
- `src/db/staffAttendanceQrFlow.ts` provides a transaction-scoped check-in/check-out flow that resolves the presented token hash, locks account before credential revalidation, and writes attendance.
- `scripts/preflight-account-snapshot.ts` runs a local, read-only, counts-only preflight against a copied JSON snapshot.

These are persistence/service foundations only. No current JSON-backed account/session route has been cut over and no HTTP route or UI is connected to them.

## Migration and cutover stages

1. **Inventory and freeze contract** — enumerate all account creation, update, deletion, setup, import, startup-normalization, login, portal-link login, logout, and session-revocation paths. Identify any other service writing the JSON account list. Inventory the separate student portal-link token flow as well.
2. **Read-only preflight** — report total accounts, malformed IDs, duplicate IDs, normalized-email collisions, empty/invalid roles, unsupported role values, missing password hashes, and dangling student references. Do not auto-correct or discard records.
3. **Schema and repository layer** — add tables, transaction-scoped repositories, and tests. Keep current JSON routes as source of truth until the cutover plan is approved internally by CI and staging verification.
4. **Backfill rehearsal** — load a copy of a real snapshot into a disposable database. Preserve IDs, compare counts and normalized fields, and produce a deterministic reconciliation report. Never use demo seed data as a substitute for a production snapshot.
5. **Dual-read verification (read-only)** — compare SQL results with JSON for a controlled period. Do not dual-write across independent stores and assume atomicity.
6. **Cutover** — use a controlled maintenance window or a proven transactional outbox/change-log strategy. Switch account writes and session resolution together. Invalidate all pre-cutover sessions and require fresh login unless a fully verified token migration is available.
7. **Post-cutover checks** — verify login, role switching, password changes, account deactivation, deletion, portal links, session revocation, and QR eligibility. Keep a documented rollback path that cannot resurrect revoked accounts or sessions.
8. **Enable QR** — only after the account/session cutover is stable, add owner/admin issuance and revocation routes, staff self-scan endpoints, rate limits, replay protections, audit events, and integration tests.

## Security and operational requirements

- No plaintext passwords, bearer tokens, or portal-link tokens in SQL, logs, audit metadata, or diagnostics.
- Normalize email consistently with existing login behavior.
- Validate roles using the canonical role enum/list; never trust arbitrary client-supplied role strings.
- Never let student-only accounts obtain staff QR credentials.
- Account deactivation, staff-role removal, deletion, and session revocation must revoke or invalidate QR eligibility immediately.
- Require a stable production session-signing secret; fail closed if it is absent or weak.
- Require least-privilege database credentials and encrypted transport.
- Use transactions for account changes, session revocation, QR credential changes, and attendance writes.
- Include concurrency tests for simultaneous deactivation/scan and role-removal/issuance.
- Preserve auditability without logging passwords, tokens, PINs, or sensitive proof content.

## Explicit non-goals in this change

- Draft migration `0008_app_accounts_and_sessions.sql` exists and passes disposable PostgreSQL smoke tests; it has not been applied to staging or production.
- No existing JSON account or session data is being changed.
- No new login/session routes are being switched to SQL.
- No QR issuance or scan endpoint is being enabled.
- No production database, credentials, or deployment is being touched.

## Exit criteria

This design can move to implementation only when the full account mutation inventory is complete, the preflight report is available from a safe snapshot, schema ownership and rollback are agreed, and CI covers account/session concurrency and migration reconciliation.


## Draft SQL foundation now present on the review branch

- `drizzle/0008_account_sessions.sql` creates `app_accounts`, `app_account_roles`, and `app_sessions`. It uses normalized-email uniqueness, canonical role checks, role membership as a separate table, a deferred rule requiring at least one role per account, and session-to-assigned-role foreign keys.
- Password and student PIN columns accept only the application's scrypt storage format. Legacy plaintext seed passwords must be re-hashed in the migration/backfill process before insertion; never copy them into the SQL password column.
- `src/db/accountSession.ts` provides transaction-scoped primitives for account creation, role/active-state changes, password rotation, session issue/resolution, and session revocation. It stores only SHA-256 hashes of bearer tokens.
- Session issue locks the active account row and requires the selected role to be assigned. Account access updates lock the account row; removed roles cascade-delete sessions for those roles. Deactivation and password rotation revoke all sessions and advance the account-wide cutoff.
- These are lower-level SQL primitives, not a complete authentication service. Existing HTTP routes still use the JSON store. The migration is draft and CI-only against disposable PostgreSQL; it has not been applied to any live database.
