# Account and session SQL migration plan

Date: 2026-12-18
Target branch: `chatgpt/al-falah-review-fixes`
Status: draft implementation on the review branch; no production migration or route cutover.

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

The current draft schema in `drizzle/0008_app_accounts_and_sessions.sql` contains:
- `id TEXT PRIMARY KEY` (preserve stable account IDs)
- `email_normalized TEXT NOT NULL UNIQUE`
- `password_hash TEXT NOT NULL` constrained to the application's exact scrypt storage format (`scrypt:` + 32 lowercase hex salt + 128 lowercase hex derived key); legacy plaintext seed values must be re-hashed before SQL insertion
- `full_name TEXT NOT NULL`
- `phone TEXT NOT NULL DEFAULT ''`
- `is_active BOOLEAN NOT NULL DEFAULT TRUE`
- optional `student_id` and `student_pin_hash`
- optional `sessions_revoked_before` and `deleted_at`
- `created_at` and `updated_at`

### `app_account_roles`

Roles are normalized into a separate table:
- `user_id TEXT REFERENCES app_accounts(id) ON DELETE CASCADE`
- `role TEXT` constrained to the canonical application roles
- primary key `(user_id, role)`

This is not a `roles TEXT[]` column. Application services validate non-empty role sets and canonical role names before writing. A deferred SQL constraint trigger also rejects any committed account with no role rows, while allowing account and role rows to be inserted/replaced in one caller-owned transaction.

### `app_sessions`

- `token_id_hash BYTEA PRIMARY KEY` (SHA-256 hash of the signed token's random `jti`; 32 bytes; never store the raw bearer token or raw `jti`)
- `user_id TEXT REFERENCES app_accounts(id) ON DELETE CASCADE`
- `active_role TEXT` constrained to canonical roles
- `issued_at TIMESTAMPTZ NOT NULL`
- `expires_at TIMESTAMPTZ NOT NULL`
- `revoked_at TIMESTAMPTZ NULL`

After verifying the HMAC signature, hash the token's `jti`, resolve a non-revoked SQL session, and check the current account state, account-wide revocation cutoff, and current role membership. Account/session services use account-first locking to serialize session resolution and account mutations. The separate student portal-link token lifecycle still needs its own cutover design.

### Account eligibility and QR credentials

QR issuance must lock the account row (`SELECT ... FOR UPDATE`) and verify `is_active = true` and at least one non-student role before inserting or rotating the credential. Scan/check-in must resolve the token hash, lock the account row, re-check eligibility, and write the attendance event in the same transaction. Deactivation, role removal, QR revocation, and scan must serialize on the same account/credential rows.

## Implemented draft foundations

- Draft SQL migrations `0008_app_accounts_and_sessions.sql` and `0009_staff_attendance_account_foreign_keys.sql` are present and pass disposable PostgreSQL smoke tests. Account soft deletion is represented by `deleted_at`; attendance history restricts hard deletion, while QR credentials and sessions are linked to accounts.
- `src/db/appAccount.ts` provides transaction-scoped account eligibility, role replacement, deactivation, and soft-delete primitives.
- `src/db/appSession.ts` provides `jti` hashing and stateful SQL session create/resolve/revoke primitives. Resolution locks account before session to match the account-mutation lock order.
- `src/db/staffAttendanceQrService.ts` provides owner/admin issue/reissue/revoke services and deterministic account lock ordering.
- `src/db/staffAttendanceQrFlow.ts` provides a transaction-scoped check-in/check-out flow that resolves the presented token hash, locks account before credential revalidation, and writes attendance.
- `scripts/preflight-account-snapshot.ts` runs a local, read-only, counts-only preflight against a copied JSON snapshot.

These are persistence/service foundations only. No current JSON-backed account/session route or the approximately 70 account read dependencies have been cut over. The QR router is mounted in `server.ts` behind `STAFF_ATTENDANCE_QR_SQL_ENABLED=true`; it remains disabled by default and startup also requires an explicit stable `SESSION_SECRET` and `SQL_ACCOUNT_SESSION_CUTOVER_COMPLETE=true`. These flags are safety gates, not evidence that a real environment has completed cutover. A current source scan of `server.ts` finds 72 direct `db.accounts` references; those remain JSON-backed and must be migrated before the SQL account/session cutover can be truthfully declared complete.

## Migration and cutover stages

1. **Inventory and freeze contract** — enumerate all account creation, update, deletion, setup, import, startup-normalization, login, portal-link login, logout, and session-revocation paths. Also migrate every account read dependency: a source scan found approximately 70 direct `db.accounts` / `loadDb().accounts` references across teaching, students, payroll, finance, attendance, reports, and dashboards. See `docs/account-read-dependency-inventory.md`. Identify any other service writing the JSON account list and inventory the separate student portal-link token flow.
2. **Read-only preflight** — report total accounts, malformed IDs, duplicate IDs, normalized-email collisions, empty/invalid roles, unsupported role values, missing passwords, legacy non-scrypt password values, malformed student PIN hashes, and dangling student references. Do not auto-correct or discard records.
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





## Signed SQL session resolver

`src/shared/signedSessionToken.ts` now owns the v2 HMAC token format and password-version tag used by the existing JSON resolver. `src/db/sqlSessionAuth.ts` verifies the signature, hashes the token's 16-hex-character `jti`, resolves the matching SQL session, compares user/role/issue/expiry fields, loads the current SQL account and roles, and verifies the password-version tag. The resolver requires a stable secret of at least 32 characters and is covered by the real PostgreSQL account/session integration test. The shared authentication middleware now accepts asynchronous resolvers and returns a generic 503 when the session store is unavailable; HTTP tests cover async success and fail-closed behavior. The SQL resolver is still not wired into the application's global authentication middleware or login route.

## Guarded backfill utility

`scripts/backfill-sql-accounts.ts` and `src/db/accountBackfill.ts` now provide a dry-run-first account backfill path:
- accepts a copied JSON snapshot path and reports counts only, never account PII;
- validates stable IDs, normalized-email uniqueness, canonical roles, timestamps, and scrypt password/PIN formats;
- can re-hash legacy plaintext passwords only with the explicit `--rehash-legacy-passwords` option, using the same scrypt format as the current server;
- refuses malformed scrypt values rather than treating them as plaintext;
- on `--apply`, requires `ACCOUNT_BACKFILL_CONFIRM=I_HAVE_A_VERIFIED_BACKUP_AND_MAINTENANCE_WINDOW`, an empty SQL account/session/QR attendance target, and one transaction for all account and role inserts;
- imports no old sessions; it sets `sessions_revoked_before` so users must authenticate again after SQL auth cutover.

The utility has not been run against a real snapshot or any staging/production database. Its apply mode must remain unused until a verified backup, maintenance window, migration rehearsal, and rollback plan exist.

## Session signing secret gate

The current server falls back to a newly generated random signing secret when `SESSION_SECRET` is absent. That is acceptable only for local development; it makes existing signed tokens unverifiable after a restart and inconsistent across multiple instances. Before SQL session cutover, production startup must require a stable, high-entropy `SESSION_SECRET` (at least 32 random bytes), shared securely by all instances and never committed to the repository. This environment requirement has not been verified in staging or production.

## SQL service integration coverage

`src/db/appAccountSession.integration.test.ts` runs against disposable PostgreSQL and verifies session creation/resolution, role-removal revocation, account deactivation, reactivation without reviving old sessions, explicit session revocation, soft deletion, and refusal to create sessions for deleted accounts. It uses hashed 32-byte session identifiers only.


GitHub Actions run [50351762895](https://github.com/abuanes0935-png/mekteb/actions/runs/50351762895) passed the TypeScript/build verification and both disposable PostgreSQL service integration suites on commit `7ad73637c121c609ce7fb8a57ce356b53ce98f9d`.

The guarded backfill preparation and CLI safety tests also passed in GitHub Actions run [50352764541](https://github.com/abuanes0935-png/mekteb/actions/runs/50352764541), which passed both the full verification and disposable PostgreSQL integration jobs on commit `908c474638b6a3f2e9493bf01425333bb540ed2a`.


## Additional blocker: startup account normalization is mutating

A recheck of `server/store.ts` found that the current JSON startup-normalization path is not read-only:

- In production it marks accounts with the legacy demo password `Demo1234!` inactive.
- It promotes/repairs the exclusive owner/admin record and strips owner/admin roles from non-exclusive accounts.
- It filters account rows out when their roles become empty or their email matches legacy admin aliases; the associated IDs are then used to remove JSON sessions.
- It also creates default salary rows for active Ustaz accounts during normalization.

This behavior must be explicitly accounted for before SQL account/session cutover. A SQL backfill must not run alongside this JSON normalizer as if the source snapshot were immutable, and a new SQL-backed startup path must not silently re-run JSON mutations or discard account identities. Before cutover, define a one-time, reviewed reconciliation policy for each legacy account condition (including role-less accounts and legacy admin aliases), preserve a before/after report, and retain account IDs and operational-history references. Do not automatically translate the JSON filter into SQL DELETEs. The existing production behavior was not changed in this review because changing startup normalization without a verified snapshot and regression plan could affect live authentication.

The existing account-reference scan only counts `server.ts` direct reads; it does not detect all account mutations in `server/store.ts`. Add a separate mutation scan/test for startup normalization and account/session lifecycle writers before declaring the migration inventory complete.

## Read-only JSON ↔ SQL reconciliation audit — 2026-12-21

### What the current tools prove (and what they do not)

- `src/shared/staffAttendanceAccountPreflight.ts` inspects one copied JSON accounts array. It counts malformed/duplicate IDs, normalized email collisions, missing/legacy/invalid password values, malformed PIN hashes, invalid roles, inactive and student-only accounts, and selected malformed fields. Its output intentionally omits account PII. It does not connect to PostgreSQL and cannot compare JSON rows with SQL rows.
- `scripts/backfill-sql-accounts.ts` prepares a source-only backfill plan. Dry-run mode does not connect to the database. Apply mode requires an empty SQL target and inserts accounts plus roles in one transaction; it is a one-time import path, not a parity/reconciliation report.
- The backfill intentionally imports zero existing sessions and sets the account revocation cutoff. Therefore every user must sign in again after any approved SQL auth cutover. Existing session continuity is not supported by this importer.
- The SQL schema in `drizzle/0008_app_accounts_and_sessions.sql` has unique normalized email and stable account ID, but `student_id` is nullable text without a foreign key or uniqueness constraint. Student/account linkage cannot be certified by account-table counts alone.
- The inspected schema has no SQL table for the JSON student portal login-link collection. Portal-link tokens, expiry, revocation, usage and replay state are outside this account backfill and need a separate lifecycle migration.

### Reconciliation gaps to close before cutover

1. **No cross-store comparator:** no verified command currently reads the same immutable snapshot and SQL target and compares every account by stable ID, normalized email, password/PIN hash format, full name, phone, active flag, student ID, creation time and canonical role set.
2. **No orphan/duplicate student-link check:** `student_id` must be checked against the authoritative student collection; report missing student IDs, multiple accounts linked to one student, students linked to multiple accounts, and disagreement with each student's `user_id`. Do not silently null or repair any relationship.
3. **No session parity is expected:** current JSON sessions are deliberately not imported. Report source session counts only as a migration impact metric, never export raw bearer tokens or session identifiers. The cutover plan must require fresh authentication and confirm old signed tokens cannot resolve after the SQL switch.
4. **Portal links are not represented:** count active, expired, revoked and consumed/used JSON portal links in a separate privacy-safe report. Do not print or persist raw link tokens. Define SQL token hashing, one-time use/replay behavior, expiry, revocation and account/student binding before route cutover.
5. **Normalization changes the source:** production startup normalization can deactivate, promote, strip roles or filter account rows. Capture a stable snapshot only after a reviewed normalization policy is agreed; retain a before/after count and identity-level diff so normalization cannot silently change the migration population.
6. **Empty-target assumption:** the current apply script refuses any non-empty accounts, roles, sessions, QR credentials or attendance target. This is safe for a first import but is not a repeatable reconciliation or incremental sync mechanism. Never clear a non-empty target to make the script pass.

### Required report contract

A future read-only comparator should accept an immutable copied JSON snapshot and a read-only SQL connection. It must not mutate either store. Output only aggregate counts and opaque, non-reversible row fingerprints for mismatch grouping; never emit names, emails, phone numbers, password/PIN hashes, bearer tokens or raw portal-link tokens. At minimum report:

- source/target account totals and counts by active/inactive/deleted state;
- missing-in-SQL and unexpected-in-SQL account IDs represented only by keyed fingerprints;
- duplicate IDs and normalized-email collisions on both sides;
- per-account field mismatch categories (not raw field values), including canonical role-set mismatch;
- malformed or legacy password/PIN hash counts;
- student-link mismatch categories and duplicate/missing student references;
- source JSON session count and SQL session count, with an explicit expected-zero imported-session result;
- portal-link lifecycle counts and unresolved link/account/student references;
- a deterministic overall result: PASS only when every required category is zero or explicitly approved as a documented exception.

### Safe execution sequence

1. Obtain an approved, access-controlled, immutable copy of the JSON store; do not ask the comparator to read production files directly.
2. Run existing source-only preflight and preserve its aggregate output.
3. Rehearse schema plus guarded backfill in a disposable PostgreSQL database using that copied snapshot; do not run apply mode against staging or production as part of this review.
4. Build and test the read-only comparator against deliberately mismatched fixtures (missing row, extra row, duplicate email, role mismatch, inactive mismatch, bad hash, student-link mismatch and unexpected SQL rows).
5. Run comparator only after backfill rehearsal and compare source snapshot with the disposable SQL target. Require zero unexplained mismatches and a reviewed exception register.
6. Separately test that old JSON session tokens are rejected after cutover and that portal-link login/revocation behavior is preserved by its own SQL lifecycle.
7. Archive report metadata, snapshot checksum, code commit, schema version and aggregate results under restricted access. Never archive raw account data in CI artifacts.

**Decision:** the current branch has source preflight and guarded initial backfill, but does not yet have JSON-to-SQL parity verification. No live snapshot was supplied or inspected in this review, and no database was queried. Account/session cutover remains blocked; do not infer parity from successful unit tests or disposable migration smoke tests.

## Read-only comparator implementation — 2026-12-21

Added `src/db/accountSnapshotReconciliation.ts` as a pure comparator. It accepts an explicitly supplied source-account snapshot and SQL account/role rows; it does not create a database connection or execute SQL. The report compares stable account IDs, normalized email, active state, role sets, student links, and SQL soft-deletion state. It reports duplicate IDs/emails and unexpected/missing account rows.

Mismatch identifiers are HMAC-SHA-256 fingerprints keyed by a caller-supplied audit secret (minimum 32 characters); raw email, student ID, and account ID values are not returned. The key must be generated and held outside the report, must not be committed or logged, and must be protected as an audit credential. The comparator does not export password hashes, PIN hashes, bearer tokens, or session contents. An optional SQL active-session count is context only: no source-session parity is claimed because the legacy signed-session reconstruction behavior and post-cutover re-login policy require a separate reviewed session assessment.

Portal-link parity is explicitly marked `not_compared`; the JSON portal-link lifecycle has no corresponding SQL table in the current draft schema. A report can pass only for the account fields compared by this module and only when there are no mismatches and account counts agree. It is not a cutover approval or proof of complete account/session parity.

Tests cover exact parity, missing/unexpected rows, email/status/role/student-link/deletion mismatches, duplicate IDs/emails, and keyed fingerprint privacy. The test command is included in the PR verification workflow. Tests use synthetic fixtures only. No live snapshot, SQL connection, production data, migration, or write path was used.

### Comparator hardening follow-up

The pure comparator also rejects blank normalized email values even when both stores contain the same blank value, duplicate role entries, and invalid SQL active-session count inputs (negative, fractional or unsafe integers). These checks are blocking and produce only keyed fingerprints in the report. This remains fixture-only validation; it does not add a SQL connector or change the cutover decision.
