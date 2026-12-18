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

The JSON `DatabaseState` also stores sessions as a record keyed by token, with user ID, optional role, and creation time. Authentication middleware currently resolves a session to an `AccountRecord` before checking active role membership. Account state is therefore not yet SQL-authoritative.

Account lifecycle changes are distributed across initial admin setup, `POST /api/users`, `PATCH /api/users/:id`, `DELETE /api/users/:id`, and automatic student-account provisioning. Startup normalization also changes some legacy/demo account fields. All must be covered by any cutover.

## Proposed PostgreSQL model (design, not migration)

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
- `token_hash BYTEA PRIMARY KEY` (store only a cryptographic hash of the bearer token; never persist the raw token)
- `user_id TEXT NOT NULL REFERENCES app_accounts(id)`
- `active_role TEXT NULL`
- `created_at TIMESTAMPTZ NOT NULL`
- `revoked_at TIMESTAMPTZ NULL`

Resolve sessions by token hash and join the current account row. Reject revoked sessions, inactive accounts, roles no longer assigned, and sessions older than `sessions_revoked_before`. This makes role removal and deactivation effective immediately on the next request.

### Account eligibility and QR credentials

QR issuance must lock the account row (`SELECT ... FOR UPDATE`) and verify `is_active = true` and at least one non-student role before inserting or rotating the credential. Scan/check-in must resolve the token hash, lock the account row, re-check eligibility, and write the attendance event in the same transaction. Deactivation, role removal, QR revocation, and scan must serialize on the same account/credential rows.

## Migration and cutover stages

1. **Inventory and freeze contract** — enumerate all account creation, update, deletion, setup, import, startup-normalization, login, portal-link login, logout, and session-revocation paths. Identify any other service writing the JSON account list.
2. **Read-only preflight** — report total accounts, malformed IDs, duplicate IDs, normalized-email collisions, empty/invalid roles, unsupported role values, missing password hashes, and dangling student references. Do not auto-correct or discard records.
3. **Schema and repository layer** — add tables, transaction-scoped repositories, and tests. Keep current JSON routes as source of truth until the cutover plan is approved internally by CI and staging verification.
4. **Backfill rehearsal** — load a copy of a real snapshot into a disposable database. Preserve IDs, compare counts and normalized fields, and produce a deterministic reconciliation report. Never use demo seed data as a substitute for a production snapshot.
5. **Dual-read verification (read-only)** — compare SQL results with JSON for a controlled period. Do not dual-write across independent stores and assume atomicity.
6. **Cutover** — use a controlled maintenance window or a proven transactional outbox/change-log strategy. Switch account writes and session resolution together; do not leave account writes in JSON while SQL is treated as authoritative.
7. **Post-cutover checks** — verify login, role switching, password changes, account deactivation, deletion, portal links, session revocation, and QR eligibility. Keep a documented rollback path that cannot resurrect revoked accounts or sessions.
8. **Enable QR** — only after the account/session cutover is stable, add owner/admin issuance and revocation routes, staff self-scan endpoints, rate limits, replay protections, audit events, and integration tests.

## Security and operational requirements

- No plaintext passwords or bearer tokens in SQL, logs, audit metadata, or diagnostics.
- Normalize email consistently with existing login behavior.
- Validate roles using the canonical role enum/list; never trust arbitrary client-supplied role strings.
- Never let student-only accounts obtain staff QR credentials.
- Account deactivation, staff-role removal, deletion, and session revocation must revoke or invalidate QR eligibility immediately.
- Require least-privilege database credentials and encrypted transport.
- Use transactions for account changes, session revocation, QR credential changes, and attendance writes.
- Include concurrency tests for simultaneous deactivation/scan and role-removal/issuance.
- Preserve auditability without logging passwords, tokens, PINs, or sensitive proof content.

## Explicit non-goals in this change

- No account schema migration is being applied.
- No existing JSON account or session data is being changed.
- No new login/session routes are being switched to SQL.
- No QR issuance or scan endpoint is being enabled.
- No production database, credentials, or deployment is being touched.

## Exit criteria

This design can move to implementation only when the full account mutation inventory is complete, the preflight report is available from a safe snapshot, schema ownership and rollback are agreed, and CI covers account/session concurrency and migration reconciliation.
