# Current tuition route atomicity audit

## Scope

Static review of the current branch's tuition routes in server.ts. No endpoint was called, no database was connected, and no application behavior or production data was changed.

## Current routes reviewed

- POST /api/finance/tuition-payments
- POST /api/student/tuition-proofs
- GET /api/finance/tuition-proofs
- POST /api/finance/tuition-proofs/:id/review

## Confirmed behavior

### Direct Finance payment

The route validates an approved non-trial student, amount, YYYY-MM billing month, method, reference length, and paid date. It rejects an existing payment or pending proof for the same student/month. It scans existing payment references and finance transaction references for duplicates. It generates a receipt by scanning the JSON payment collection for the highest sequence for the payment year, adds a payment and a matching income transaction to the JSON snapshot, then calls saveDb().

### Student proof submission

The route validates student eligibility, amount, month, method, date, image MIME signature, and a 2 MB image limit. It rejects a same-month payment/pending proof and duplicate reference. It stores the proof as a base64 data URL in the JSON snapshot with pending status.

### Proof review

The route allows Finance/Admin/Owner, requires a pending proof, rechecks same-month payment and reference conflicts before approval, then changes the proof state. On approval it generates a receipt by scanning the JSON payment collection, inserts a tuition payment and a matching income transaction, and links the proof to the payment. On rejection it stores the reviewer, time, and note without creating a payment or income transaction. It then calls saveDb().

## Critical gaps to close before production cutover

1. **Concurrent receipt allocation:** direct payment and proof approval independently scan JSON records to generate the next receipt number. Concurrent requests can select the same next number.
2. **Concurrent duplicate checks:** same-month and reference checks are read-before-write checks against a JSON snapshot. Two requests can both pass before either saves.
3. **Cross-record atomicity:** payment, proof status/link, and income transaction are changed in one in-memory snapshot and saved as one JSON file, but this is not a database transaction or a cross-request lock. Multi-instance requests can overwrite each other's changes.
4. **Ledger linkage:** the finance ledger event uses a generated transaction ID and stores the stable text key TUITION:<payment-id> in the descriptive reference field. It is not a relational foreign key to the payment.
5. **No durable idempotency record:** there is no unique database-backed request key that returns the original result after a timeout/retry.
6. **Proof evidence storage:** proof images remain base64 in the general JSON snapshot rather than private object storage with explicit retention and access controls.
7. **Currency boundary:** current finance ledger amount field is ETB-specific. Do not accept foreign-currency tuition payments until the ledger and reporting model support currency and FX treatment end-to-end.

## Required implementation sequence

1. Confirm the production PostgreSQL connection, exact database/schema, backup, and restore rehearsal in an isolated environment.
2. Decide receipt-number uniqueness scope and confirm the canonical student identity mapping.
3. Create real relational tuition tables and a database-backed receipt counter in an additive migration. Keep test prototype tables separate; do not rename or apply test tables to production.
4. Implement one SQL transaction service using a single checked-out PostgreSQL client for payment, allocation, receipt, proof transition, and immutable ledger insert.
5. Add a unique idempotency table and stable ledger external IDs. A repeated key with the same payload returns the original result; a different payload conflicts.
6. Add database integration tests using independent connections for duplicate month, duplicate reference, receipt allocation, proof approval, allocation caps, rollback, and retries.
7. Backfill and reconcile current JSON payments, proofs, receipts, and ledger rows in staging without rewriting historical records.
8. Cut over the four routes together to one authoritative database write path. Do not leave JSON and SQL as competing authorities.
9. Keep the current JSON snapshot read-only for a defined rollback window; obtain Finance/Admin sign-off before retiring it.

## Explicit non-actions

- No production database was accessed or changed.
- No SQL migration was applied.
- No payment, proof, receipt, or ledger record was modified.
- No route was switched to PostgreSQL.
- No payment gateway or foreign currency feature was enabled.
- No deployment or merge was performed.

## Proof-image response and access review (2026-12-18)

A follow-up static inspection traced every currently identified tuition-proof image response and the Finance review UI.

- `POST /api/student/tuition-proofs` accepts `image_data_url`, persists it in the JSON snapshot, but omits the image from its success response.
- The student tuition-summary response removes `image_data_url` from each proof before returning the proof history.
- `POST /api/finance/tuition-proofs/:id/review` omits the image from its success response.
- `GET /api/finance/tuition-proofs` is restricted to Finance/Admin/Owner and returns pending proof records including `image_data_url`. The Finance page currently depends on that data URL to display the submitted receipt image.
- The Finance queue filters out approved/rejected proofs, which avoids sending their image payloads on routine queue loads.

### Security interpretation

The inspected routes do not show a public or student-facing read path for the raw proof image. The image is intentionally delivered to the authorized Finance/Admin/Owner review queue. This is an access-control boundary in the current application, not private object storage: the base64 image remains embedded in the general JSON snapshot, and every authorized queue response transfers the full image payload.

Do not remove the image from the Finance queue until a replacement authenticated image-delivery path is implemented; doing so would silently break receipt review. Do not add a public static URL or unauthenticated object URL as a shortcut.

### Required checks for the storage cutover

1. Move proof bytes to a private bucket/container and keep only an opaque storage key plus verified metadata in the proof record.
2. Replace the queue's embedded data URL with an authenticated, short-lived image retrieval mechanism.
3. Enforce Finance/Admin/Owner authorization again on every image read; a guessed proof ID or storage key must not grant access.
4. Ensure students can see their own proof metadata but cannot fetch another student's image; Finance/Admin/Owner can fetch pending evidence needed for review.
5. Add route-level tests for anonymous denial, student ownership boundaries, Finance access, rejected/expired signed links, and absence of base64/public URLs in JSON API responses.
6. Update the Finance page's image rendering only after the authenticated retrieval path is available and tested.

### Scope and limitation

This was a static source review of the working branch. It did not exercise live HTTP requests, inspect production configuration, verify deployed authorization behavior, or access production data. The current route behavior should therefore be treated as source-confirmed, not production-verified.

## Interim authenticated proof-image delivery (2026-12-18)

The working branch now contains an interim change to reduce exposure of receipt bytes in Finance queue JSON:

- `GET /api/finance/tuition-proofs` now returns pending proof metadata without `image_data_url`.
- `GET /api/finance/tuition-proofs/:id/image` requires an authenticated Finance/Admin/Owner active role, only serves an existing pending proof, re-validates the data URL and file signature, and responds with a private/no-store cache policy plus `X-Content-Type-Options: nosniff`.
- The Finance page retrieves each image through the authenticated API helper and revokes its browser object URL when the proof card unmounts or changes.
- A pure decoder test covers accepted JPEG/PNG/WebP signatures and malformed, mismatched, non-canonical and oversized values. The CI workflow now runs this test.

### Explicit limitations

This is a protected delivery route over the existing JSON-backed base64 storage, **not** the final private object-storage solution. The image bytes still live in the general JSON snapshot. The new unit test validates decoding only; it does not replace route-level tests for anonymous denial, role denial, proof-ID guessing, and status transitions. Those tests and private bucket integration remain required before production storage cutover. No live endpoint, production configuration, database, or deployed behavior was exercised by this change.

## Additional proof-image access hardening

The interim protected image route was hardened further:

- Access policy is centralized in `canReadTuitionProofImage`: only Finance/Admin/Owner may retrieve a proof image, and only while its proof is pending.
- The image route returns the same 404 response for unknown proofs, non-pending proofs, and roles outside the allowed set, reducing proof-ID existence disclosure.
- The decoder rejects oversized encoded strings before allocating the decoded buffer, then enforces a 2 MiB decoded limit, canonical base64, and matching JPEG/PNG/WebP signatures.
- Image responses include private/no-store cache controls, `Pragma: no-cache`, `Expires: 0`, `Vary: Authorization`, `X-Content-Type-Options: nosniff`, a restrictive content security policy, and no-referrer policy.
- Unit tests cover allowed and denied role/status combinations and oversized input rejection.

### Remaining verification gap

These are unit-level policy/decoder tests plus static route inspection. They are **not** end-to-end HTTP tests proving Firebase/session authentication, role switching, or route behavior against a real data store. Those route-level tests remain required. The current JSON snapshot still stores the image bytes; private object storage and its authenticated retrieval remain the final target. No production environment or live database has been touched.

The same bounded decoder is now also used during student proof submission, so an oversized or malformed data URL is rejected before decoding allocates a large buffer. The API's existing JSON body parser limit remains an outer request-size guard; it is not a substitute for this image-specific limit.


## Proof-image handler-level access tests (2026-12-18)

The image response logic has been extracted into a small handler with an injected proof lookup. The Express route still mounts the application's existing `requireAuth` middleware before calling it. Automated tests now exercise the handler's response behavior for Finance/Admin/Owner, non-finance roles, unknown IDs, non-pending statuses, malformed stored images, and security response headers.

**Test boundary:** these are handler-level tests with a fake proof lookup and response object. They do not start an HTTP server, execute the real session-token middleware, or test persistent storage. Anonymous/invalid-token behavior therefore remains dependent on the existing `requireAuth` middleware and still needs an HTTP integration test. No live data or deployment was touched.


## HTTP authentication integration coverage (2026-12-18)

The production session-role middleware has been extracted into `src/shared/sessionAuthMiddleware.ts` and the server now instantiates it with the existing database loader and session-token resolver. This preserves the existing session validation and role-selection logic while making the middleware testable.

A real Express HTTP test server now exercises the protected image route composition: missing bearer token (401), invalid token (401), unassigned requested role (403), authenticated Student role (404 from the image authorization boundary), and authenticated Finance role (200 with private/no-store headers and image bytes). These tests use a deterministic injected session resolver and an in-memory proof lookup; they do not test the cryptographic session-token resolver against production accounts or the live data store. No production data, credentials, migrations, or deployment were used.


## SQL schema versus live tuition-review route boundary (2026-12-18)

A further source inspection compared the current Express proof-review handler with the normalized PostgreSQL schema and its migration.

### Confirmed separation

- The current `POST /api/finance/tuition-proofs/:id/review` handler reads and mutates `loadDb().studentTuitionProofs`, `studentTuitionPayments`, and `financeTransactions`, then persists through `saveDb()`.
- The normalized PostgreSQL tables (`tuition_payment_proofs`, `tuition_payments`, `tuition_charges`, `tuition_payment_allocations`, receipt sequences, idempotency keys, and audit events) are defined separately.
- The current review route does not lock or update a row in `tuition_payment_proofs`, does not create a relational `tuition_payments` row, does not create charge allocations, and does not append a SQL audit event.
- The normalized proof table requires an opaque `private_file_key`; the current JSON proof record still carries an embedded `image_data_url`. There is no verified migration/backfill that maps every legacy proof and image to a private storage key.
- The SQL ledger helper and the legacy JSON finance transaction collection are separate write paths. A SQL transaction around the normalized tables would not make the current JSON review route atomic.

### Decision and new SQL-only service boundary

Do **not** wire a partial SQL approval service into the current JSON route or pass a legacy JSON proof ID and assume a corresponding SQL proof row exists. Do not dual-write JSON and SQL and call that atomic.

A separate transaction-scoped service now exists at `src/db/tuitionProofReviewService.ts`. It:
- requires an existing normalized SQL proof row and an active SQL Finance/Admin/Owner reviewer, verified from the SQL account-role tables;
- reads the proof's required `billing_period` and maps `(student_id, billing_period)` to exactly one SQL charge;
- serializes and checks normalized provider references against SQL payments, proofs, and ledger rows;
- locks the proof and the single monthly charge row on the caller's transaction;
- preserves the current one-payment-per-student/month policy by requiring one full open monthly charge per proof; the new schema also permits only one pending proof per student/month;
- rejects charges with any adjustment rows until adjustment accounting semantics are defined;
- creates the payment, allocation, receipt sequence, finance ledger row, proof transition, immutable audit events, and idempotency response using the same PoolClient;
- leaves commit/rollback to the caller.

The normalized proof schema now carries `billing_period` (mapped from the legacy proof's `covered_month`) and has a partial unique index preventing duplicate pending proofs for one student/month. The disposable PostgreSQL smoke test exercises this rule. The service uses a transaction-scoped advisory lock for duplicate-reference checks. Every future SQL proof-submission and direct-payment path must acquire the same lock before checking/inserting a provider reference; the existing JSON routes do not participate in that lock and remain a separate authority until cutover. The caller must validate the authenticated SQL session and pass the receipt year derived from the proof's `paid_at` UTC year; the service rejects a mismatched year to preserve the current receipt convention. SQL role membership alone is not a substitute for session authentication.

The service has automated fake-client unit tests, but it is **not wired to an HTTP route**, does not import or reconcile legacy JSON proofs/payments, does not update the legacy JSON student prepaid balance fields, and does not validate student status against a canonical SQL student table. It is a normalized-SQL service foundation, not a production cutover. The current JSON route remains authoritative.

### Required evidence before a transactional route can be safely completed

1. A verified mapping from each legacy student ID to the canonical SQL student identity.
2. A verified mapping or controlled backfill for every pending proof, including private image storage and `private_file_key`.
3. A Finance-approved receipt scope and a reconciliation report proving no receipt collision.
4. A decision on whether existing one-payment-per-student/month behavior remains the rule or is replaced by charge-based partial/multi-month allocations.
5. A staging migration rehearsal with before/after counts, totals, duplicate detection, rollback, and restore evidence.
6. Independent-connection integration tests proving concurrent approval, duplicate prevention, allocation limits, idempotent retries, and all-or-nothing ledger/audit/proof writes.

No route was changed, no migration was applied, and no production database or records were accessed during this inspection.


## Composite student-ownership constraint alignment (2026-12-18)

A comparison of `src/db/schema.ts` against `drizzle/0004_normalized_tuition_payments.sql` found that the Drizzle model declared composite student-ownership foreign keys for payment allocations, proof-to-payment links, and tuition adjustments, but the SQL migration used only single-column foreign keys (and the allocation table omitted `student_id`). The migration therefore did not create the same relational guarantees described by the application schema.

The migration and disposable PostgreSQL test schema have now been aligned with the Drizzle model:

- Parent charge and payment tables expose unique `(id, student_id)` keys.
- Payment allocations carry `student_id` and reference both the payment/student pair and charge/student pair.
- Proof-to-payment links reference the matching payment/student pair while retaining the unique payment link.
- Tuition adjustments reference the matching charge/student pair.
- Disposable test inserts now supply the allocation student ID.

This is a source-level consistency correction only. The migration remains unapplied; the disposable SQL checks and smoke script have not been executed against PostgreSQL in this environment. A real disposable-database migration run and schema-diff check remain required before any production approval.


## Disposable PostgreSQL migration smoke job (2026-12-18)

The CI workflow now has a separate `postgres-migration-smoke` job using a fresh PostgreSQL 16 service container. It applies only `drizzle/0004_normalized_tuition_payments.sql` to that disposable database, then runs `docs/tuition-payment-migration-smoke-tests.sql` with `ON_ERROR_STOP`.

The smoke script now also attempts deliberately mismatched student relationships for:
- a payment allocated to another student's charge;
- an approved proof linked to another student's payment;
- an adjustment attached to another student's charge.

Each operation must fail with a foreign-key violation. The script wraps all fixtures in a transaction and rolls back at the end. This job is isolated from any production database and uses a test-only password.

The workflow change has been committed, but its run result is not yet visible at the time of this note. Do not treat the PostgreSQL migration smoke test as passed until the CI job reports success.


### First disposable PostgreSQL run: fixture correction

The first real PostgreSQL 16 smoke run confirmed the migration applies successfully and all earlier constraints passed, but the proof/student mismatch fixture failed for the wrong reason: it reused a payment already linked to an approved proof, so the single-proof-per-payment unique constraint fired before the composite student-ownership foreign key could be exercised.

The fixture now uses a second payment belonging to the other student and deliberately pairs it with the first student's proof record. This isolates the intended composite foreign-key violation. The fixture correction is committed; the next PostgreSQL CI run must pass before this smoke test is considered green.

## CI verification result — disposable PostgreSQL and full verify (2026-12-18)

The corrected working-branch commit `e66abc0216be046f5ac364635e40f4ef5f08273f` completed GitHub Actions run [50331004743](https://github.com/abuanes0935-png/mekteb/actions/runs/50331004743) successfully.

Verified jobs and relevant steps:

- `verify`: passed all finance reconciliation, tuition validation, transaction-scoped ledger and receipt sequence, proof review, schema consistency, proof-image decoder/handler/HTTP authentication, audit, and idempotency tests; security diagnostics; TypeScript check; and production build.
- `postgres-migration-smoke`: PostgreSQL 16 service initialized; normalized tuition migration applied; all migration integrity smoke tests passed, including the deliberately mismatched student ownership cases for allocation, proof-payment link, and adjustment.

This supersedes the earlier notes above that said the corrected fixture or smoke run was still awaiting verification.

### Verification boundary

The PostgreSQL service was a fresh disposable CI database only. This result does **not** mean the migration has been applied to production, that production database credentials or persistent storage are configured, or that the live tuition routes have been cut over. The current JSON-backed route remains authoritative. Private proof-image object storage, legacy-to-SQL identity/backfill mapping, Finance policy decisions, reconciliation, and independent-connection service-level integration tests remain blockers. No production database, payment records, or deployment were touched.

## Private proof-storage provider assessment (2026-12-18)

A source inspection checked the Firebase configuration and server dependencies before choosing a storage implementation.

### Findings

- `src/lib/firebase.ts` initializes the Firebase **client** SDK for Authentication and Firestore. It does not initialize Firebase Storage or expose a storage upload/read API.
- The optional `FIREBASE_STORAGE_BUCKET` / `VITE_FIREBASE_STORAGE_BUCKET` setting only contributes the bucket name to the client Firebase configuration. A bucket name alone does not grant the server private read/write authority.
- `firebase-admin` is present as a dependency, but no server-side Admin SDK initialization, service-account credential path, or authenticated bucket access was found in the inspected server code.
- `.env.example` contains PostgreSQL connection placeholders and the public Firebase web configuration, but does not define a server-side storage credential or provider-specific private bucket configuration.
- The normalized SQL proof table requires `private_file_key`; it does not store image bytes. The current JSON proof model still stores `image_data_url`.

### Safe implementation decision

Do not wire a browser Firebase Storage upload directly into the finance proof flow: that would require separately verified Storage Security Rules, ownership binding, immutable object naming, MIME/size verification, and server-side verification of the uploaded object before review. Do not expose public object URLs.

The next implementation needs an explicitly provisioned private storage provider and a server-side identity with least-privilege read/write access. Before coding the adapter, obtain and verify the provider/bucket identifier, server credential delivery mechanism, allowed MIME types, maximum object size, retention/deletion policy, and staging access. Then implement private upload, metadata persistence, authenticated image streaming, orphan cleanup, and integration tests. No credential values should be committed to the repository.

This assessment is source-based; it does not prove whether a bucket or secret is configured in the hosted runtime. No storage object was uploaded, no credentials were read, and no live environment was changed.

## Verification added for the normalized SQL service

- `src/db/tuitionProofReviewService.test.ts` covers approval/rejection, idempotent replay, active SQL reviewer authorization, duplicate references, monthly-charge mapping, adjustment blocking, and safe numeric precision.
- `src/db/tuitionProofReviewService.integration.test.ts` runs against disposable PostgreSQL and verifies actual payment/allocation/charge/ledger/proof/audit writes, concurrent retries, duplicate-reference blocking, and full transaction rollback when an adjustment policy blocks approval.
- GitHub Actions run [50352764541](https://github.com/abuanes0935-png/mekteb/actions/runs/50352764541) passed the full verification job and both PostgreSQL service integration suites on commit `908c474638b6a3f2e9493bf01425333bb540ed2a`.
- The integration database is disposable CI PostgreSQL. This does not test the production database, live proof storage, current JSON route, or deployment.


## Follow-up route and student-identity boundary (2026-12-20)

A fresh inspection of the current `server.ts`, SQL schema, session middleware, and tuition service confirms additional cutover blockers:

- The live tuition endpoints are all still JSON-backed and use the legacy `requireAuth` middleware: student tuition summary, Finance tuition list, Finance direct payment creation, student proof submission, Finance proof-image streaming, Finance proof queue, and proof review. They read/write `loadDb()` collections and persist via `saveDb()`.
- The SQL proof-review service is transaction-scoped and its reviewer permission (`perms.manageStudyPayments`) matches the intended Finance/Admin/Owner role set. However, its caller must first authenticate the request with the SQL session resolver and pass the authenticated SQL account ID; the current JSON route does neither.
- The inspected Drizzle schema has no canonical relational `students` table. Student records and their IDs currently live in the JSON `db.students` collection; SQL `app_accounts.student_id` is only an account link, not a student master record. The tuition charge/proof/payment tables therefore use free-text student IDs and composite keys to keep their own records consistent, but cannot independently prove that a charge belongs to a real, approved, regular student.
- The SQL service correctly requires a normalized proof row and a matching monthly charge, but it cannot safely accept a legacy JSON proof ID until a controlled identity mapping and proof backfill exist. A future student master migration must preserve existing student IDs or provide a one-to-one verified mapping, and enforce approved/regular eligibility at the SQL boundary.
- Direct Finance payments are a separate JSON write path. Even after the proof-review endpoint is switched, leaving direct payments on JSON would permit split ledgers, duplicate receipt/reference races, and inconsistent arrears reporting. Both direct payment and proof submission/list/review/read paths need a coordinated cutover plan.

### Required next sequence

1. Design and test a canonical SQL student table and an explicit legacy-ID mapping/backfill report; do not infer identities from names or phone numbers alone.
2. Define how student approval, trial/regular status, and account-to-student links are represented and transactionally enforced in SQL.
3. Provision private proof storage and verify upload, MIME/size, ownership, private retrieval, and cleanup in staging.
4. Build SQL proof submission and direct-payment services using the same transaction-scoped provider-reference lock, receipt sequence, charge lock, and idempotency policy.
5. Cut over all tuition read/write endpoints together behind a disabled feature flag, with parity/reconciliation checks and rollback plan; only enable after staging rehearsal and explicit production approval.

No code route was switched, no migration was applied, and no production records or credentials were accessed during this follow-up.

## Clarification: existing finance tuition mirror is not a canonical student master (2026-12-20)

A further schema pass found an existing Drizzle table, `finance_tuition_records`, which was not called out in the previous section. The earlier wording “no canonical relational students table” remains directionally correct but should be precise: there is a SQL **finance tuition mirror/summary** table, not a normalized student master.

Evidence and implications:

- `finance_tuition_records` has a unique `student_id`, plus copied `student_name`, `phone`, `course_id`, `enrollment_type`, `paid_months`, `fee_amount_etb`, and a free-text `status`.
- It has no foreign key to a canonical student entity, no database check constraining `enrollment_type` to `trial|regular`, and no database check constraining `status` to the current student lifecycle values (`pending|approved|left|cancelled`). The table therefore cannot, by itself, establish student identity, account ownership, or approved/regular eligibility.
- The canonical application `Student` model includes additional operational fields (group, assigned ustaz, registration source, approval metadata, user link, etc.) and remains in the JSON `db.students` collection. The SQL finance mirror omits much of this domain state.
- A targeted scan of the current `server.ts` found no direct references to `finance_tuition_records` / `financeTuitionRecords`; its live synchronization and freshness should not be assumed from the existence of the Drizzle declaration alone.
- The normalized tuition tables still use free-text `student_id` and their composite foreign keys only prove that payment, allocation, proof, charge, and adjustment rows agree with each other on the same text ID. They do not prove that the ID is a valid, approved student.

### Safer student identity strategy

Do not simply add a foreign key from tuition tables to `finance_tuition_records` and call it canonical. First choose one of two explicit paths:

1. **Preferred long-term:** create a dedicated `students` SQL master preserving the exact legacy student IDs, with constrained lifecycle/enrollment fields and the minimum authoritative identity data. Add a controlled backfill that fails closed on duplicate IDs, missing IDs, conflicting account links, invalid status/enrollment values, or orphaned tuition records. Only after reconciliation should tuition tables receive student foreign keys.
2. **Transitional only:** if the team explicitly approves `finance_tuition_records` as a temporary tuition eligibility registry, first add strict checks, verified source/freshness metadata, and a transactional sync from the authoritative student workflow. Do not treat stale or manually edited finance snapshots as proof of current student approval.

No migration or runtime code was changed as part of this clarification. The previous recommendation to verify identity and eligibility before route cutover still stands.

## Student-to-finance mirror synchronization and identity cutover implications (2026-12-20)

A deeper route/helper trace refines the prior note that no `server.ts` references existed: the live student routes do call `upsertSqlTuitionRecord` and `deleteSqlTuitionRecord` from `src/db/financeStore.ts`. These calls maintain the existing finance summary mirror, but they do not create a canonical student master and do not make SQL authoritative.

Observed behavior:

- Staff student creation saves the JSON student first, then starts `upsertSqlTuitionRecord` asynchronously with `void ...catch(...)`; the HTTP response does not wait for the SQL mirror write.
- Student patch/status changes likewise save JSON first and start an asynchronous mirror upsert. The SQL mirror can therefore lag or fail after the JSON operation has already succeeded.
- Public website registration and website reply flows also trigger asynchronous mirror upserts.
- Student deletion removes the JSON student and then asynchronously deletes only the corresponding `finance_tuition_records` row. Historical references in other domains and normalized tuition rows are not comprehensively reconciled by this helper.
- `syncFinanceSnapshotToSql` loops over JSON students and upserts their finance summaries, but it is a snapshot synchronization mechanism, not a transactionally consistent dual-write or verified migration. It does not itself produce a reject-on-orphan identity report.
- `readSqlFinanceLedger` reads the finance summary rows, while core student routes and student eligibility decisions continue to read `db.students` from JSON.

### Cutover consequences

1. The existing mirror is useful as a source for reconciliation diagnostics, but its rows must be compared against the current JSON student set before any new FK is added. Report missing rows, extra/orphan rows, duplicate legacy IDs in source data, and field mismatches; do not silently repair or infer identities.
2. Since the legacy student `id` is already the cross-domain key used by payments, attendance, classes, and account links, the least disruptive canonical SQL design is likely to preserve that exact ID as the primary key in the new student master. A generated surrogate UUID is unnecessary unless a separate business requirement is identified. The backfill must still fail on blank/duplicate IDs and conflicting account links.
3. The master must preserve the actual Student lifecycle values (`pending|approved|left|cancelled`) and enrollment values (`trial|regular`), with explicit policy for legacy missing `enrollment_type` (the application currently treats it as `regular`) and missing optional fields. Do not silently coerce unknown values to regular/approved.
4. Account linking needs a unique, nullable `user_id` FK to the SQL account identity, plus a consistency check against `app_accounts.student_id`. Until both directions are reconciled, do not assume either field is authoritative or merge by phone/name.
5. Do not attach tuition foreign keys to the finance mirror. Attach them only to the canonical student master after a read-only reconciliation report passes and the approved-student / regular-enrollment rule is implemented in the transaction boundary.
6. The asynchronous mirror writes are not a safe long-term dual-write. Before switching reads/writes, use a controlled transactional outbox or one authoritative SQL transaction with a retryable reconciliation queue; otherwise a successful JSON response can coexist with stale SQL eligibility/tuition data.

This was a source inspection and documentation-only clarification. No SQL schema, routes, migration, production data, or runtime settings were changed.


## SQL account-to-student link verification (2026-12-20)

The account migration and account backfill helper were inspected directly to verify the two sides of the proposed student/account relationship.

### Confirmed schema facts

- `drizzle/0008_app_accounts_and_sessions.sql` defines `app_accounts.student_id TEXT NULL`, but it has no foreign key to a student table and no unique constraint. Multiple SQL accounts can therefore carry the same student ID at the schema level, and an account can point to a student ID that does not exist in the current JSON student collection.
- The JSON `Student` model separately has optional `user_id`, but that field is not represented in a canonical SQL student table because none exists yet.
- The SQL account backfill copies `student_id` after validating that it is a well-formed string. It does not cross-check the value against the student collection, check duplicate account-to-student links, or reconcile it against each student's `user_id`.
- The account backfill tests establish account-record validation, not a complete two-way student/account ownership reconciliation.
- `drizzle/0009_staff_attendance_account_foreign_keys.sql` adds foreign keys for staff attendance and QR credentials to `app_accounts`; it does not add or validate a student relationship.
- SQL authentication returns `app_accounts.student_id` as the account's student link. That is currently an account attribute, not a relationally verified ownership edge.

### Required reconciliation before student FK cutover

The read-only preflight must compare both directions, without using names or phone numbers to guess matches:

1. For every JSON student with non-null `user_id`, verify exactly one matching SQL account exists and its `student_id` equals that student's exact `id`.
2. For every SQL account with non-null `student_id`, verify exactly one JSON student exists with that exact `id`, and that the student's `user_id` points back to the same account.
3. Report duplicate SQL accounts pointing to one student, duplicate JSON students pointing to one account, missing account/student counterparts, and one-sided or conflicting links as separate blocking categories.
4. Keep student accounts with no linked student and students without login accounts valid only where the business policy explicitly permits them; do not invent a link during migration.
5. Once the canonical SQL `students` table exists and the report is clean, enforce the intended cardinality with a nullable unique `students.user_id` FK to `app_accounts(id)`, and a matching unique/foreign-key strategy for `app_accounts.student_id` if both directions must remain stored. Prefer one authoritative stored edge if the application can be changed to avoid duplicated relationship state.
6. Keep the identity/ownership checks in the same SQL transaction as student status and tuition eligibility decisions. A student account must not gain access merely because its free-text `student_id` happens to match a tuition row.

### Decision

Do not add a student FK to `app_accounts.student_id` or tuition tables yet. The schema confirms that the two existing link fields are currently unconstrained and can disagree. First implement a read-only, fail-closed reconciliation report and decide which side is authoritative; then add the canonical student master and enforce the chosen one-to-one link policy in an additive migration.

This was a source-only review and documentation update. No SQL migration, account backfill, route, production data, or runtime setting was changed.


## Read-only student/account identity preflight implementation (2026-12-20)

Added `src/db/studentAccountIdentityPreflight.ts` with tests in `src/db/studentAccountIdentityPreflight.test.ts`, exposed as `npm run test:student-account-identity-preflight` and included in the normal verification workflow.

The helper accepts copied student and account arrays and returns aggregate issue counts only. It does not write to SQL or JSON, return names/phones, or attempt identity matching from personal attributes.

It checks:
- malformed and duplicate student/account IDs;
- invalid student lifecycle states and invalid explicitly supplied enrollment types;
- malformed student `user_id` and account `student_id` links;
- duplicate student-to-account and account-to-student links;
- missing counterpart rows and mismatches in both directions.

Unlinked students and accounts with a null student link remain valid at this preflight stage; the business policy for which student roles must have an account is a separate decision. Missing legacy `enrollment_type` is not flagged by this diagnostic because the current application treats it as regular enrollment in some paths; migration policy must make that legacy default explicit rather than silently writing it. Unknown non-null values are blocking.

The helper is diagnostic scaffolding only. It is not yet wired to a live endpoint or a production snapshot, and `safeToApply` means only that the supplied in-memory arrays have no detected issues under these checks. It is not permission to run a migration. CI is pending for the latest commit at the time of this update.
