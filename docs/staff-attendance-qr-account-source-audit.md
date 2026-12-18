# Staff attendance QR account-source audit

Date: 2026-12-18
Branch: `chatgpt/al-falah-review-fixes`

## Finding

The authoritative application account collection is `DatabaseState.accounts` in `server/store.ts`. It is loaded from and saved to a JSON snapshot by `loadDb()` / `saveDb()`. The QR credential and attendance persistence primitives are PostgreSQL-backed. These two stores do not currently share an atomic transaction boundary.

The current QR identity resolver and roster builder are deliberately read-only helpers. They do not make JSON account data transactionally consistent with PostgreSQL credentials.

## Account lifecycle paths confirmed in `server.ts`

- Initial owner/admin setup: `POST /api/auth/initial-admin` creates or activates the exclusive owner/admin account and calls `saveDb()`.
- Staff and general account creation: `POST /api/users` validates roles, creates an active account, appends it to `db.accounts`, and calls `saveDb()`.
- Account edits: `PATCH /api/users/:id` can change `is_active` and `roles` (as well as profile and credentials), revokes sessions when deactivated, and calls `saveDb()`.
- Account deletion: `DELETE /api/users/:id` revokes login links/sessions, removes account references from related records, removes the account, and calls `saveDb()`.
- Student-account provisioning: `ensureStudentAccount()` can append a student-only account. This path must never make a student eligible for staff QR attendance.

Startup normalization in `ensureStudyCollections()` also changes account active status and roles for demo/legacy-account cleanup. Any future account-source migration must account for startup normalization, not only HTTP routes.

## Why generic JSON-save synchronization is unsafe

A generic `saveDb()` persists the entire application snapshot, not just account changes. It is called from many unrelated routes. Synchronizing a SQL eligibility projection on every save would create broad coupling, unnecessary writes, and ambiguous failure/rollback behavior. More importantly, a JSON file write and a PostgreSQL transaction cannot commit atomically together. A crash or partial failure could leave account eligibility and QR credentials disagreeing.

## Required safe direction

Do not enable QR issuance or scan/check-in endpoints against the current split source of truth.

Preferred direction: make account identity, active status, and roles authoritative in PostgreSQL, then migrate account creation/edit/deactivation/deletion and session resolution through transaction-scoped SQL services. QR credential changes and attendance writes can then verify eligibility and persist in the same SQL transaction.

Before implementation:
1. Inventory all account mutation and session-resolution paths, including initial setup and startup normalization.
2. Design a backward-compatible account migration and reconciliation report; do not infer missing IDs or silently merge duplicates.
3. Define cutover, rollback, and session invalidation behavior.
4. Add integration tests covering concurrent deactivation versus QR issuance/scan, role removal, deletion, duplicate IDs, and transaction rollback.
5. Only after those pass, add owner/admin QR issuance/revocation and atomic staff scan/check-in routes.

## Current implementation boundary

Already present on this branch:
- Opaque random QR token generation and SHA-256-only credential persistence.
- QR credential SQL primitives (issue/rotate, revoke, active lookup).
- Stable-ID-only account resolver and privacy-minimal staff roster builder.
- Unit tests and CI steps for those helpers.

Not implemented:
- SQL-authoritative account/session storage or safe synchronization.
- QR issuance/revocation HTTP APIs or admin UI.
- QR scan/check-in HTTP APIs.
- Production database migration, live database verification, or deployment.

No production database was changed and no migration was applied as part of this audit.


## Subsequent SQL groundwork

- Draft migrations `0008_app_accounts_and_sessions.sql` and `0009_staff_attendance_account_foreign_keys.sql` now define SQL account/role/session tables, soft deletion, and referential integrity between staff attendance and accounts.
- A local read-only preflight command (`npm run preflight:accounts -- /path/to/db.json`) reports counts only and does not write or expose account data.
- Transaction-scoped account/session repositories, owner/admin QR management services, and credential-bound QR check-in/check-out primitives have been added and are covered by CI.
- QR scans follow a deliberate lock order: resolve token hash without locking, lock the account row, then revalidate/share-lock the QR credential. Account changes use account-first locking before session/QR revocation. Session resolution likewise locks account before session. This avoids reverse-order deadlocks.
- GitHub Actions run 50343803012 passed both `verify` and disposable PostgreSQL migration smoke jobs.

Still not implemented: real-snapshot backfill/reconciliation, SQL account/session route cutover, QR HTTP endpoints, rate-limited scan API, employee QR management UI, live database verification, production migration, or deployment.
