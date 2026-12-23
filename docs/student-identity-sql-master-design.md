# Canonical SQL student identity — design and cutover gates

Date: 2026-12-20
Target branch: `chatgpt/al-falah-review-fixes`
Status: design only; no student schema migration or route cutover.

## Purpose

Establish one authoritative relational student record before tuition payments, proofs, attendance, or student portal access are moved to PostgreSQL. The current JSON student records remain authoritative until an approved migration is rehearsed and all dependent routes are cut over together.

## Verified current-state constraints

- Student records are currently held in the JSON application store.
- SQL `app_accounts` is an authentication/account table. Its nullable `student_id` is not a canonical student master relation and currently has no foreign key or uniqueness constraint to a student table.
- `finance_tuition_records` is a finance summary/mirror, not a canonical student master. It contains copied student details and finance fields but does not establish student identity or account ownership.
- Normalized tuition tables currently retain `student_id` as text. Their internal composite constraints ensure tuition rows agree with each other, but do not prove that the referenced student exists or is approved.
- Student/account linkage exists in two directions in legacy data: student `user_id` and account `student_id`. These can disagree and must be reconciled rather than assuming either side is always correct.
- The read-only `inspectStudentAccountIdentity` preflight reports counts only, rejects malformed IDs and unsupported lifecycle/enrollment values, detects duplicate IDs and ownership links, and never matches people by name or phone.
- The preflight has unit tests and runs in CI. It does not connect to production or mutate data.

## Proposed canonical model

Create a dedicated `students` table with the legacy student ID preserved as its primary key. Do not generate replacement IDs during the first migration.

The exact columns must be frozen only after a complete inventory of the JSON `Student` model and all read/write call sites. At minimum, the relational model must represent:

- stable legacy `id`;
- lifecycle status constrained to `pending`, `approved`, `left`, or `cancelled`;
- enrollment type constrained to `trial` or `regular`, with an explicit policy for legacy rows where it is absent;
- course and registration/start-date references needed by current workflows;
- timestamps and audit metadata;
- nullable account ownership link.

Do not overload this identity table with tuition receipt facts. Payment amounts, charges, allocations, proofs, adjustments and receipts remain separate normalized finance records.

## Student/account ownership policy

Preferred long-term direction:

1. Make `students.user_id` the canonical optional ownership relation to `app_accounts.id`.
2. Enforce uniqueness so one account cannot own multiple student records unless a separately approved product requirement explicitly allows it.
3. Enforce the account reference with a foreign key and a reviewed delete/deactivation policy.
4. Treat `app_accounts.student_id` as a legacy mirror during transition. Reconcile it against `students.user_id`; do not let two independent columns silently become competing authorities.
5. Remove the legacy mirror only after all readers/writers are migrated, or retain it only if a database constraint can guarantee exact bidirectional consistency.
6. Student-only role eligibility, active status and account linking must be checked by trusted server-side services, not inferred from client fields.

The current draft account schema is not yet sufficient to enforce this policy because it has no canonical `students` relation. Do not add a foreign key to `finance_tuition_records` as a substitute.

## Backfill preflight — fail closed

Run the existing counts-only preflight against a verified, copied JSON snapshot and extend it only through separately tested checks. The backfill must refuse to proceed when any of the following remain unexplained:

- missing, blank, malformed, or duplicate student IDs;
- malformed or duplicate account IDs;
- duplicate student-to-account or account-to-student ownership;
- a student references a missing account;
- an account references a missing student;
- the two directions disagree;
- unsupported lifecycle or enrollment values;
- invalid course references or required dates;
- tuition rows refer to student IDs absent from the canonical student set.

Do not use names, phone numbers, email addresses, or fuzzy matching to merge records. Produce a private exception report for manual resolution; never expose personal details in CI logs.

Legacy rows with a missing enrollment type need an explicit, approved conversion rule. Existing application behavior may default missing values to `regular`, but a migration must not silently apply that assumption without documenting and testing it against a real snapshot.

## Tuition integration

Only after the student master exists and its backfill reconciles:

- add a foreign key from tuition charges/payments/proofs and other student-owned finance rows to `students.id`;
- retain composite ownership constraints so allocations, payments, charges and proofs all belong to the same student;
- validate student lifecycle and payment eligibility in the server transaction;
- migrate every tuition read/write route as one coordinated cutover, not only proof approval;
- preserve original IDs and ledger source references.

The current finance summary mirror remains a reconciliation input only. It must not decide student existence, approval, account ownership, or tuition eligibility.

## Required implementation sequence

1. Complete a source inventory of the exact JSON Student shape and every route/service that creates, edits, approves, archives, deletes, or reads students.
2. Add pure model-validation tests and a read-only snapshot preflight for course/date/status/enrollment constraints.
3. Agree the account ownership policy and legacy missing-enrollment policy.
4. Design the additive `students` schema and disposable PostgreSQL smoke tests.
5. Rehearse backfill using a verified staging copy; compare row counts, IDs, links, course references and tuition references.
6. Add transaction-scoped student repository services and migrate student routes behind a disabled feature flag.
7. Migrate all tuition routes and reports against the canonical student table with parity/reconciliation checks.
8. Perform staging restore, concurrent-write, rollback and authorization tests.
9. Obtain explicit production approval before any production backup, migration, flag enablement or deployment.

## Explicit safety boundary

- No production database was queried or changed.
- No student records were copied, edited, merged or deleted.
- No SQL student table or migration has been created or applied.
- No application route has been switched to SQL.
- The existing PR remains draft and targets `main`; do not merge or deploy without explicit approval.


## Source-level student route audit (2026-12-20)

Reviewed the current branch's `src/shared/types.ts` and student routes in `server.ts`.

### Confirmed legacy student shape

The current `Student` interface includes:

- identity and ownership: `id`, optional `user_id`;
- profile and organization: `full_name`, `phone`, `group_id`, optional `ustaz_id`, `course_id`, `referrer_id`, `registered_by`, `source`;
- lifecycle and enrollment: `status`, optional `enrollment_type`, `start_date`, `paid_months`, `fee_amount_etb`;
- workflow fields: website reply/trial-link fields, preferred schedule fields, remaining lessons, leave metadata, approval timestamp;
- `created_at`.

This is a minimum shape inventory, not yet a claim that every field should become a normalized SQL column. Workflow/history fields need separate usage and retention review.

### Live student routes still use JSON

- `GET /api/students` reads `db.students` and applies role-based filtering in memory.
- `POST /api/students` generates `makeId('st')`, inserts into `db.students`, persists JSON, then asynchronously mirrors a finance summary with `upsertSqlTuitionRecord`.
- `PATCH /api/students/:id` mutates the JSON student, handles status transitions and related payroll/meeting/login-link effects, persists JSON, then asynchronously mirrors the finance summary.
- `DELETE /api/students/:id` revokes login links/sessions, removes meeting assignments, clears matching account-side `student_id` values, removes the JSON student, then asynchronously deletes the finance summary row.
- Public registration also creates the JSON student first and asynchronously mirrors the finance summary.
- Login-link issuance calls `ensureStudentAccount` and persists both student `user_id` and account `student_id` in the JSON store.

### Identity conflict requiring a fail-closed fix before SQL cutover

The current `ensureStudentAccount` lookup accepts either side of the legacy relationship in one `.find()` predicate: a matching `Student.user_id` OR an `Account.student_id` matching the student ID. It then writes both sides to whichever account was found. If the two directions point to different accounts, the function can select one according to account-array order and overwrite the other link instead of reporting a conflict. This path must first inspect both links independently, reject conflicting ownership, and require an explicit reconciliation decision. Add regression tests for: both sides agree; only student-side link exists; only account-side link exists; and each direction points to a different account.

### Student status API validation gap

The authenticated `PATCH /api/students/:id` route casts the request body to `Partial<Student>` at compile time, then assigns a changed `status` value without an explicit runtime allowlist check in that route. TypeScript types do not validate JSON requests. Add a runtime check for exactly `pending | approved | left | cancelled` before any mutation, and tests proving unsupported strings are rejected without changing the student or creating payroll side effects. The snapshot preflight can detect already-stored invalid values, but does not prevent this API from writing one.

### Migration implication

The SQL student repository must not reproduce either behavior. It should resolve both legacy link directions explicitly, reject mismatches, enforce the approved ownership invariant at the database boundary, and validate lifecycle/enrollment values at the API/service boundary before any writes. These findings are source-review results only; no runtime code or production data was changed in this audit.


## Additional route and enrollment validation audit

The route inventory also confirms these student-data consumers:

- `GET /api/groups` returns the complete student collection only to admin/owner roles.
- `GET /api/website/manage` returns a capped website-registration projection with profile, course, lifecycle and schedule fields.
- Public registration status lookup requires both a reference code and a phone match, then returns a limited registration projection. This route remains JSON-backed.
- Public registration creates a pending student and a Quran study schedule in the same JSON-store mutation; the SQL finance mirror is started asynchronously afterward.

### Enrollment type validation gap — corrected in branch

Before this fix, `sanitizeEnrollmentType` mapped every value other than `trial` to `regular`. This meant malformed or unsupported values supplied to authenticated student create/update or public registration could silently become regular enrollment. That is unsafe for billing and trial eligibility because invalid input is indistinguishable from an intentional regular selection.

The API now rejects any explicitly supplied enrollment type other than `trial` or `regular` on:
- `POST /api/students`;
- `PATCH /api/students/:id`;
- `POST /api/public/students/register`.

A pure validator and regression tests are included in CI. Omitted enrollment type continues to follow the existing legacy default behavior; deciding how to normalize missing values during SQL backfill remains an explicit migration policy decision.

### Remaining model-boundary work

- Validate numeric/date/time values consistently instead of silently converting malformed values to null or defaults where that could alter tuition or scheduling meaning.
- Review all student-associated collections (Quran schedules, meeting assignments, leave requests, cases, support calls and tuition records) for FK and deletion/retention policy before schema freeze.
- Add route-level tests proving invalid status/enrollment payloads cause no student, payroll, notification, schedule or SQL-mirror side effects.
- Keep SQL cutover blocked until these side effects are represented transactionally; current JSON writes and asynchronous SQL finance mirroring are not an atomic dual-write.


## Student-linked domain relationship inventory (2026-12-20)

Reviewed the current `Student`, related domain interfaces, `DatabaseState`, SQL Drizzle schema, and student-linked route references.

### Confirmed JSON relationships and migration requirements

| Domain record | Current link shape | SQL design requirement |
|---|---|---|
| Student group | `Student.group_id`; group has `supervisor_id` and `ustaz_id` | Create/normalize groups and staff/account identity first; enforce student group FK and define reassignment history. |
| Course | `Student.course_id` | Create/normalize courses before student cutover; preserve historical course association if course is later deactivated. |
| Leave requests | `LeaveRequest.student_id`, `requested_by`, optional decision actor | Student FK plus account FKs for requester/decider; retain decisions as history. |
| Student cases and notes | `StudentCase.student_id` nullable, `group_id` nullable; notes reference `case_id` and `author_id` | Preserve nullable historical/unknown student cases; FK case-to-student/group and notes-to-case/author. Do not silently discard unmatched cases. |
| Meeting assignments | `student_id` nullable plus `student_user_id`, `ustaz_id`, `slot_id`; optional embedded history | Resolve both student and account links; FK staff/slot; consider separate assignment-history table rather than JSON history. |
| Quran study schedules | `student_id` nullable, with duplicated `full_name` and optional `phone` | Link to canonical student when possible; preserve standalone schedules and historical display snapshots without name/phone matching. |
| Quran bookmarks | keyed by `learner_key`, optional `student_name`; no student ID | Treat as learner-progress data, not safely student-linked today. Design an explicit account/student ownership mapping; never infer from display name. |
| Tuition payments and proofs | `student_id` plus copied name/phone; proof may reference payment | Canonical student FK; retain copied identity as immutable receipt snapshot only where legally/operationally required; proof/payment/charge transaction consistency. |
| Payroll adjustments | optional `student_id` (referral/penalty context) | Nullable FK to student with ON DELETE RESTRICT or archival policy; don't cascade-delete payroll evidence. |
| Exam results | `ExamResult.student_id`, plus exam ID | Student and exam FKs; preserve results as academic history if student leaves. |
| Study events, attempts, progress | `user_id` and copied full name; progress keyed by user | Account/learner ownership is primary; resolve student relation through the validated account link, not copied name. |
| Student login links | nullable `student_id`, `user_id`, token hash, expiry/revocation | FK student and account; preserve revocation/usage audit; token hash only, never plaintext token. |

### Important schema gap

The inspected SQL `src/db/schema.ts` currently contains `users`, classroom/meeting/contact tables, finance tables and normalized tuition tables, but no canonical SQL tables for students, student groups, courses, leave requests, student cases, meeting assignments, Quran schedules, exam results or student login links. The SQL `users` table is an application-provider identity table (`uid`, email, display name), not the legacy app account table and not a student master. Do not attach student FKs to it until the actual application-account identity mapping is designed.

### Deletion and retention rules

A student deletion in the legacy JSON route currently removes the student and some active links/assignments, while finance and academic records have separate retention behavior. The SQL model must not use blanket cascading deletion from students. Recommended default:
- Restrict deletion while financial, academic, payroll, case or audit records depend on the student.
- Prefer lifecycle status / archived timestamp for operational departure.
- Revoke login credentials and active meeting links separately.
- Preserve tuition receipts, payment proofs, exam results and payroll evidence under explicit retention policy.
- Allow nullable student references only for records whose current workflow genuinely supports unlinked/historical records, and emit reconciliation exceptions for unexpected nulls.

### Cutover dependency order

1. Establish the application account identity table and reconcile `Student.user_id` against account `student_id`.
2. Normalize courses, groups, staff identities and Ustaz slots.
3. Create canonical students preserving legacy IDs.
4. Add dependent academic, schedule, leave/case and login-link tables with explicit FK/delete policy.
5. Migrate tuition and payroll references only after student reconciliation and transaction policy are proven.
6. Run read-parity, row-count, orphan, duplicate and ownership checks in staging before any feature flag can be enabled.

This inventory is a source-level design review only. No production database was queried or changed, and no SQL migration was applied.


## Staging migration rehearsal plan (no production execution)

### Phase 0 — Freeze and evidence
- Pin the exact source commit and schema migration directory used by the rehearsal.
- Take a verified, encrypted snapshot of the legacy JSON source and a PostgreSQL backup; record checksums, byte sizes, timestamps and restore-test result.
- Export read-only counts for students, accounts, courses, groups, tuition records/payments/proofs, leave requests, cases, meeting assignments, Quran schedules, exam results and payroll adjustments.
- Keep production writes and migrations out of this rehearsal. Use a staging copy with access controls and synthetic/redacted test data where possible.

### Phase 1 — Read-only preflight
- Run `inspectStudentAccountIdentity` against the complete student/account snapshot; require `safeToApply === true`.
- Add equivalent counters for every relationship inventory row: missing parent, duplicate source ID, malformed ID, ambiguous ownership, invalid enum, and unsupported nullable relationship.
- Report counts and opaque IDs only where an operator needs to resolve a record; do not print names, phone numbers, payment references, image data or login tokens.
- Fail closed on any unresolved orphan or ambiguous mapping. No automatic matching by name, phone, email or display text.

### Phase 2 — Expand schema, no cutover
- Apply additive SQL migrations only to an isolated staging database.
- Create application accounts and staff/course/group/slot reference data before canonical students.
- Create canonical students using the exact legacy student ID as the stable external key. Enforce uniqueness and lifecycle/enrollment checks.
- Add dependent tables and foreign keys only after parent rows are loaded and validated.
- Prefer `RESTRICT` for durable financial/academic evidence; use nullable references only for explicitly documented legacy/historical records. Never use blanket student cascade deletion.
- Keep new tables behind disabled feature flags; legacy JSON remains the only active writer.

### Phase 3 — Deterministic backfill
- Use a versioned, repeatable migration manifest with source snapshot checksum, source counts, target counts and migration version.
- Upsert by stable legacy ID; each batch must be idempotent and transaction-scoped.
- Store an explicit legacy-to-SQL ID map only where an unavoidable surrogate key is introduced.
- Preserve original timestamps, statuses and historical display snapshots; record any normalization in a separate audit table.
- Quarantine invalid rows with reason codes instead of silently dropping, coercing or guessing.

### Phase 4 — Reconciliation gates
A rehearsal passes only if all of the following are true:
1. Source and target counts match for every migrated entity, accounting for explicitly quarantined rows.
2. Zero unexplained duplicate IDs, orphan FKs, conflicting student/account links or invalid enum values.
3. Every student tuition payment/proof/charge resolves to exactly one canonical student and all allocation totals reconcile.
4. All account-to-student links are one-to-one and match in both directions.
5. Group/course/ustaz/slot references resolve or have an approved documented exception.
6. Academic, leave, case and schedule records preserve their original student association and lifecycle.
7. A second backfill run produces no additional rows or changed business values.
8. Read-parity comparisons pass for representative student, group, schedule, case, academic and finance queries.
9. Backup restore is demonstrated into a clean staging database and the restored dataset passes the same reconciliation suite.

### Phase 5 — API shadow-read and rollback rehearsal
- Add read-only SQL shadow queries behind a disabled flag; compare results with JSON without changing user-visible responses.
- Log only aggregate mismatch counts and correlation IDs; avoid personal data in logs.
- Exercise failure injection: interrupted batch, duplicate retry, missing parent, SQL outage, stale snapshot, and rollback to the JSON reader.
- Do not enable dual writes until transaction/outbox semantics are proven; asynchronous JSON-to-SQL mirrors are not an acceptable cutover mechanism.
- Cut over all student and tuition read/write routes as a coordinated release only after staging gates, security review, Finance/academic sign-off and explicit production approval.

### Stop conditions
Stop the rehearsal and do not proceed when a backup cannot be restored, any identity link is ambiguous, an orphan remains unexplained, row counts drift, a second run is not idempotent, or financial totals differ. Production migration, deployment, feature-flag enablement and PR merge remain separately approval-gated.



## Executable student-reference preflight

Added `src/db/studentRelationPreflight.ts` with privacy-minimal aggregate diagnostics and tests in `src/db/studentRelationPreflight.test.ts`. The helper accepts explicit relationship definitions, validates each non-null student reference against the canonical student-ID set, distinguishes documented nullable rows from malformed or orphaned references, and returns counts only. It never tries to match names, phone numbers or display labels.

The helper is intentionally generic and does not read production data or execute migrations. A staging snapshot adapter must explicitly enumerate the verified source arrays and nullable policy before it can be used for a real rehearsal. Based on the source interfaces inspected, the initial staging adapter should include:
- Required student links: leave requests, tuition payments, tuition proofs, exam results.
- Explicitly nullable links: student cases, meeting assignments, Quran study schedules, payroll adjustments.
- Separately validated relationships: tuition proof `payment_id` to payment IDs; case notes to case IDs; meeting assignments to account and Ustaz slot IDs; student/group/course/staff references.
- Account-owned learner activity and bookmarks must be reconciled through authenticated account ownership, not by copied names or phone numbers.

The CI test is wired as `test:student-relations-preflight`. This verifies the helper's behavior with synthetic fixtures only; it is not evidence that any production or staging dataset has passed preflight.


A convenience adapter, `inspectLegacyStudentRelationSnapshot`, now names the exact legacy JSON collections and their current nullable policy. It accepts a complete snapshot and runs the required/nullable student-reference checks in one call. It is still a pure function over caller-supplied data: no database access, logging, mutation, or production execution is performed. Its nullable policy is based on the current TypeScript interfaces and must be re-reviewed if those interfaces or routes change.


## Tuition-finance relationship preflight

Added `src/db/tuitionFinanceRelationPreflight.ts` and synthetic tests. This separate check validates the normalized tuition graph against the canonical student-ID set supplied by a staging snapshot:

- Charges and payments must reference an existing student.
- Allocations must reference an existing payment and charge, and all three student IDs must agree.
- Proofs must reference an existing student; pending/rejected proofs must have no payment link, approved proofs must have reviewer metadata and a payment link, and any populated payment link must exist and belong to the same student.
- Adjustments must reference an existing student and charge, and the charge must belong to that same student.
- Duplicate or malformed row IDs, malformed rows, orphan links and cross-student mismatches fail closed.

The report contains aggregate counts only. It does not return student IDs, names, phone numbers, payment references, receipt numbers, or proof metadata. CI runs this synthetic test suite via `test:tuition-finance-relation-preflight`.

This check does not yet validate payment allocation sums against payment totals or charge balances; those are transaction/business-rule invariants and remain covered by the SQL posting service and its integration tests. It also does not inspect live data. A staging adapter must read a consistent snapshot and supply its canonical student ID set before any rehearsal decision can be made.


## Direct-payment and proof-submission service gate (2026-12-20)

A further service-boundary review confirms that the existing SQL proof-review service is transaction-scoped and already coordinates proof finalization, payment creation, allocation, charge status, finance ledger posting, receipt sequence, audit event, provider-reference locking, and idempotency. Its PostgreSQL integration test now also exercises the rejection path and verifies that rejection creates no payment, leaves the proof unlinked, and records the audit event.

Do not implement or expose a standalone SQL direct-payment or public proof-submission route yet. The current schema has no canonical SQL `students` table, so those services cannot authoritatively verify that a student exists, is approved, has an eligible enrollment, or owns the authenticated student account. The legacy finance summary mirror is not a substitute. A service that accepts a caller-supplied student ID at this point would create a second identity authority and could post money against an orphan or ineligible student.

### Required contract before either service is enabled

1. Resolve the student from the canonical SQL student repository, never from a request-body student ID alone.
2. For public proof submission, bind the authenticated student-only SQL account to exactly one approved student; reject missing, inactive, conflicting, or staff-role accounts.
3. For staff direct payment, require the finance permission and validate the selected canonical student and eligible charge inside the same transaction.
4. Lock the charge row and enforce the approved allocation policy; do not permit overpayment, duplicate posting, or cross-student allocations.
5. Require an idempotency key bound to a canonical request hash; retries with changed amount, student, charge, method or reference must conflict.
6. Acquire a transaction-scoped provider-reference lock and check collisions across tuition payments, pending proofs and the finance ledger.
7. Generate receipt numbers from the SQL sequence and create the payment, allocation, charge update, ledger entry and audit event atomically.
8. Store proof files only through a verified private-storage service with ownership, immutable key, MIME/size checks and server-side object verification. Never trust a client-supplied storage key.
9. Keep all direct-payment, proof-submission, review, summary and reporting routes on the legacy JSON path until the full coordinated cutover has staging parity and explicit production approval.

This is a deliberate safety gate, not an implementation omission: the current normalized tuition schema cannot yet enforce canonical student identity. No direct-payment route, public proof route, production data, migration or feature flag was changed by this review.


## Verified Student and SQL account contract (2026-12-20)

The exact `Student` interface in `src/shared/types.ts` confirms the following distinctions; the SQL schema must preserve them rather than infer nullability from current sample fixtures:

- Required non-null identity/profile fields: `id`, `full_name`, `phone`, `group_id`, `course_id`, `status`, `referrer_id`, `registered_by`, `source`, and `created_at`.
- `group_id`, `course_id`, `referrer_id`, and `registered_by` are required properties but explicitly nullable. Group/course references must resolve when non-null; the referrer/registrar targets still need their own verified parent-domain mapping before SQL FKs are chosen.
- Optional nullable fields include `ustaz_id`, `start_date`, `paid_months`, `fee_amount_etb`, `user_id`, and workflow metadata. `enrollment_type` is optional and, when present, is exactly `trial | regular`.
- `status` is exactly `pending | approved | left | cancelled`.
- `created_at` is required; `start_date` is optional and nullable. The preflight's strict calendar validation is therefore appropriate for supplied values, while missing `start_date` remains valid.
- The existing student-master preflight currently validates IDs, lifecycle/enrollment, nullable group/course references, dates, paid months and fee amounts. It is a focused preflight, not yet a complete validator for every required profile field or every optional workflow field; do not treat `safeToApply` as a complete Student-row schema certification.

The draft `drizzle/0008_app_accounts_and_sessions.sql` confirms:

- `app_accounts.id` is a text primary key; `app_accounts.student_id` is nullable text with no student FK or uniqueness constraint.
- `app_account_roles.user_id` and `app_sessions.user_id` reference `app_accounts.id`; account roles are stored separately and at least one role is required at transaction commit.
- The app account ID is the correct candidate target for a future `students.user_id` FK. The provider-identity `users` table is not interchangeable with `app_accounts`.
- The account migration is explicitly draft/additive and must not be taken as evidence that it has been applied to production.

### Schema decision still required

Before authoring a student migration, decide whether the final model will keep both `students.user_id` and `app_accounts.student_id`. Preferred safer direction remains one canonical ownership edge (`students.user_id` unique nullable FK to `app_accounts.id`) and removal of the account-side mirror after all readers/writers are cut over. If compatibility requires keeping both, add a database-enforced consistency strategy and migration tests; application-only dual writes are insufficient.

No migration was created or applied as part of this source-contract verification.


## Canonical Student SQL column proposal — review draft (2026-12-20)

This proposal is based on the exact `Student` TypeScript interface and the verified `app_accounts` schema. It is a design artifact only; it does not create or apply SQL.

### Proposed core table shape

| SQL column | Legacy source | Proposed nullability / rule |
|---|---|---|
| `id` | `Student.id` | TEXT primary key; preserve exact legacy ID; trimmed, 1–256 characters |
| `full_name` | `full_name` | TEXT NOT NULL; non-empty after trim |
| `phone` | `phone` | TEXT NOT NULL; preserve supplied value, no identity matching |
| `group_id` | `group_id` | TEXT NULL; FK deferred until canonical groups table exists |
| `ustaz_id` | `ustaz_id` | TEXT NULL; FK deferred until canonical staff identity is defined |
| `course_id` | `course_id` | TEXT NULL; FK deferred until canonical courses table exists |
| `status` | `status` | TEXT NOT NULL CHECK: pending / approved / left / cancelled |
| `referrer_id` | `referrer_id` | TEXT NULL; target entity must be confirmed before adding FK |
| `registered_by` | `registered_by` | TEXT NULL; target entity must be confirmed before adding FK |
| `source` | `source` | TEXT NOT NULL |
| `start_date` | `start_date` | DATE NULL |
| `paid_months` | `paid_months` | INTEGER NULL CHECK >= 0; transitional legacy field, not payment ledger |
| `enrollment_type` | `enrollment_type` | TEXT NULL CHECK: trial / regular; NULL retained until missing-value policy is approved |
| `fee_amount_etb` | `fee_amount_etb` | NUMERIC NULL CHECK >= 0; do not use floating-point SQL type |
| `website_reply`, `website_replied_at`, `website_replied_by`, `website_trial_link` | website workflow fields | Keep nullable during compatibility phase; review whether trial link is sensitive/expiring data before persistence |
| `remaining_lessons` | `remaining_lessons` | TEXT NULL as legacy-compatible representation; normalize only after route semantics are confirmed |
| `preferred_start_time`, `preferred_end_time`, `preferred_time_note` | preferred schedule fields | Nullable; validate HH:mm semantics and preserve note |
| `leave_reason_id`, `leave_note`, `left_at` | leave metadata | Nullable; leave reason FK deferred until leave-reason table is normalized |
| `approved_at` | `approved_at` | TIMESTAMPTZ NULL |
| `user_id` | `user_id` | TEXT NULL UNIQUE FK to `app_accounts(id)`, ON DELETE RESTRICT; canonical account ownership edge |
| `created_at` | `created_at` | TIMESTAMPTZ NOT NULL; preserve source timestamp |

The proposed SQL types and constraints are subject to checking actual legacy value formats against a verified staging snapshot. In particular, do not convert `remaining_lessons` or `fee_amount_etb` until all route calculations and historical values have been inspected.

### Account ownership decision

Adopt one canonical ownership edge in the target model:

- `students.user_id` is the canonical nullable, unique FK to `app_accounts.id`.
- `app_accounts.student_id` remains a compatibility mirror only during transition and is reconciled against `students.user_id` in preflight.
- Do not dual-write both columns as independent authorities after cutover.
- Remove `app_accounts.student_id` only after every reader/writer is migrated and the rollback window is closed; until then, any mismatch blocks the rehearsal.
- Use `ON DELETE RESTRICT` for the student-to-account FK. Account deactivation/soft deletion and session revocation remain account lifecycle operations; they must not erase student history.

A unique nullable `students.user_id` prevents one account from owning multiple student rows. It does not by itself prevent an account-side mirror from pointing at a different student; that is why the mirror is transitional and must be checked by the migration gate.

### Deliberately deferred columns and relations

- Group, course, Ustaz, leave-reason, referrer and registrar FKs are not authored until their canonical parent tables and exact ID domains are verified.
- Student status history, group reassignment history and approval actor audit should be separate append-only history/audit records rather than silently overwritten columns.
- Tuition charges, payments, proofs, allocations, receipts and finance ledger entries stay outside the student master.
- Student cases, meeting assignments, Quran schedules, exam results, login links and leave requests remain separate dependent tables with individually reviewed nullability and retention.
- No cascade delete from `students` is permitted for financial, academic, payroll, case or audit evidence.

### Preconditions before writing a migration

1. Inspect all reads/writes of each proposed workflow field, especially `remaining_lessons`, website trial links, preferred times and leave metadata.
2. Confirm legacy date/time formats and numeric precision using a verified staging copy; no production data access.
3. Confirm the canonical ID domains for groups, courses, Ustaz, referrer and registrar.
4. Decide the missing `enrollment_type` conversion policy explicitly; NULL is retained in this proposal rather than silently defaulted.
5. Add disposable-PostgreSQL tests for constraints, account uniqueness, RESTRICT behavior and idempotent backfill.
6. Only then author an additive migration on this review branch. Production remains untouched and any deployment requires separate explicit approval.


## Student workflow-field route audit (2026-12-20)

The branch source was inspected in `StudentsPage.tsx`, `WebsiteCmsPage.tsx`, `MeetingsPage.tsx`, `src/shared/types.ts` and `server/store.ts`. These are UI/source findings, not a live-data profile.

### Confirmed field semantics

- `remaining_lessons` is free-text curriculum/progress context (examples in seed fixtures include juz/lesson ranges and book chapter ranges). It is displayed in student lists, details, the website CMS reply context and meeting-related views. Keep as nullable TEXT for compatibility; it is not a numeric lesson counter.
- `preferred_start_time` and `preferred_end_time` are user-editable time-of-day values; the UI uses time inputs and meeting slot matching. Seed values are HH:mm. Proposed SQL type is TIME NULL only after a staging audit confirms all historical values match HH:mm; otherwise preserve raw TEXT during initial backfill and normalize separately.
- `preferred_time_note` is free text (seed examples include day/time preferences); retain nullable TEXT.
- `website_reply` and `website_trial_link` are edited by staff in the student workflow and website CMS, then displayed as a response/reply state. Keep nullable TEXT; treat the trial link as a URL/reference, not as a login token. Validate scheme/host policy at the application boundary before rendering or redirecting.
- `website_replied_at` and `website_replied_by` are workflow audit metadata. Keep nullable; replied_by should become an FK only after the canonical staff/account ID domain is proven.
- `leave_reason_id` and `leave_note` are set when staff change a student to status `left`; the UI selects a leave reason from the configured leave-reasons collection. Keep nullable in the student master for legacy compatibility, but the normalized leave model should preserve the selected reason and note in a separate lifecycle event. Add FK only after the leave-reasons parent table is normalized.
- `left_at` and `approved_at` are lifecycle timestamps; preserve source values and timezone semantics. Do not synthesize them during backfill.
- `paid_months` is used by subscription/expiry calculations and UI display. It is not proof of payments and must not replace the normalized tuition ledger.
- `fee_amount_etb` is used as a student-level fee/subscription amount and appears in website replies and student displays. It is not itself a posted payment; preserve as NUMERIC with explicit precision after inspecting historical values.

### Identity references

- `referrer_id` and `registered_by` are required nullable properties in the actual interface; they refer to account/staff identity in current UI display and reports. SQL FKs must target the verified canonical account identity (likely `app_accounts.id`) only after confirming every legacy ID maps to an app account or a documented null/exception.
- `ustaz_id` is optional nullable and used for approved-student assignment and slot matching. Its FK target must be the canonical staff/Ustaz identity table, not assumed to be an app account without verifying ID equality.
- `group_id` and `course_id` are required nullable properties. Their non-null values must resolve to canonical groups/courses in the staging preflight.
- The seed data confirms free-text examples and several lifecycle combinations only; it does not establish full production data distributions.

### Migration implications

1. Preserve `remaining_lessons` as TEXT.
2. For the first additive migration, prefer raw TEXT for preferred time values unless staging proves every non-null value is valid HH:mm; convert to SQL TIME in a later validated migration if useful.
3. Keep all website response and leave workflow fields nullable during the compatibility phase.
4. Add append-only student lifecycle events for status transitions and leave decisions before retiring the legacy inline leave metadata.
5. Validate account/staff reference completeness with ID sets; never infer a match from display name or phone.
6. Extend synthetic tests for these exact UI semantics, but do not claim staging parity until a consistent staging snapshot has actually been checked.

No route was changed, no migration was created or applied, and no production data was accessed during this audit.


## Parent-domain relationship audit: groups, courses, Ustaz and leave reasons (2026-12-20)

Verified against `src/shared/types.ts`, student/group routes in `server.ts`, meeting-slot selection and the existing student relation preflight.

### Canonical parent-domain inventory

| Parent domain | Current interface | Student/group relation | SQL target decision |
|---|---|---|---|
| Groups | `StudentGroup { id, name, supervisor_id, ustaz_id, created_at }` | `Student.group_id` nullable; group supervisor and Ustaz IDs are nullable | Dedicated `student_groups` table; preserve group ID. Group-to-account FKs only after account role/identity checks are designed. |
| Courses | `Course { id, title, level, description, monthly_fee_etb?, is_active, created_at }` | `Student.course_id` nullable | Dedicated `courses` table; preserve course ID. Keep inactive courses for historical student associations; do not delete referenced courses. |
| Ustaz/staff | represented by `Account` records with roles | `Student.ustaz_id` optional; `StudentGroup.ustaz_id` nullable; `UstazSlot.ustaz_id` required | Canonical FK should target `app_accounts(id)` only after confirming that every legacy Ustaz ID is an account ID with the `ustaz` role. Do not create a duplicate Ustaz identity table without evidence of a separate identity domain. |
| Leave reasons | `LeaveReason { id, name_en, name_am, counts_penalty }` | `Student.leave_reason_id` optional; used when status changes to `left` | Dedicated `leave_reasons` table; preserve IDs and penalty flag. Keep reason rows referenced by lifecycle history; deactivate rather than delete. |

### Important verified runtime behavior

- Student creation resolves supplied non-null `group_id` and `course_id` against the existing JSON collections; an unknown value is currently converted to `null`. A SQL backfill must not imitate this silent loss: it must report missing parent references and block cutover.
- Student updates similarly normalize unknown group/course IDs to `null`; migration preflight must preserve the original value in diagnostics and require explicit remediation rather than silently nulling it.
- Group creation/update accepts nullable `supervisor_id` and `ustaz_id`; the inspected route does not establish a complete role-aware parent validation contract. Before SQL FKs are enforced, audit all group writes and reconcile every non-null ID against `app_accounts` plus the required role.
- Meeting slot selection filters active accounts with the `ustaz` role, and student assignment stores the slot's `ustaz_id`. This supports treating Ustaz as a role-bearing app account, subject to ID reconciliation.
- A student leaving stores `leave_reason_id`, `leave_note`, and `left_at` on the student record; if the reason has `counts_penalty`, the route may also create a payroll adjustment. The SQL lifecycle-event design must preserve the reason and note and keep the payroll adjustment linked to the same student. Do not recreate penalties from historical status rows during backfill.
- `Course.monthly_fee_etb` is optional and numeric; it is a course pricing attribute, not a posted tuition payment or a substitute for the student's `fee_amount_etb`.

### Required migration gates

1. Build complete parent ID sets for groups, courses, leave reasons and app accounts from one consistent staging snapshot.
2. For every student non-null `group_id` and `course_id`, require an exact parent ID match; never auto-null an orphan.
3. For every non-null `ustaz_id` on a student, group, or slot, require an exact app-account match and the `ustaz` role; report inactive accounts separately and decide whether historical inactive assignments remain valid.
4. For every non-null group `supervisor_id`, require an exact app-account match and the `supervisor` role; do not infer from names.
5. For every non-null student `leave_reason_id`, require an exact leave-reason ID match. Preserve `counts_penalty` as historical configuration, but do not retroactively create payroll deductions.
6. Preserve inactive courses, groups and leave reasons when historical records still reference them; use archival/deactivation rather than cascade deletion.
7. Add role-aware preflight tests for missing parents, malformed IDs, inactive accounts, wrong-role accounts and nullable relations before authoring FK migrations.

### Scope boundary

This audit is based on source types and route logic, not on a live or staging data snapshot. It does not prove that every deployed record satisfies these relationships. No production records were read or changed; no SQL migration was created or applied.


## Parent-domain preflight implementation

Added `src/db/studentParentDomainPreflight.ts` with aggregate-only checks and tests in `src/db/studentParentDomainPreflight.test.ts`. The preflight accepts a caller-supplied, consistent snapshot and validates exact IDs for:

- student-to-group, course, Ustaz-account and leave-reason references;
- group-to-supervisor and group-to-Ustaz account references;
- Ustaz-slot-to-Ustaz account references;
- exam-to-course and exam-to-creator account references;
- exam assigned group/course ID arrays.

Account references are checked against the expected role (`supervisor` or `ustaz`) where applicable. Inactive but role-correct accounts are counted separately as historical references; they are not treated as missing parents and do not alone block FK creation. Missing IDs, malformed/duplicate parent IDs, and wrong-role account references fail closed. Results contain aggregate counts only, never row IDs or personal data.

The test script `test:student-parent-domain-preflight` is wired into `.github/workflows/verify.yml`. This is a pure read-only validator: it does not load production data, write records, or create/apply migrations. The caller and snapshot acquisition path remain intentionally separate and must be reviewed before any staging rehearsal.


## Dependent student-domain relationship audit (2026-12-20)

The source interfaces and existing student-relation preflight confirm that student-owned records span more than the immediate group/course parents:

| Dependent collection | Student reference | Other important references / policy |
|---|---|---|
| Leave requests | Required `student_id` | `requested_by` and optional `decided_by` are account references; retain request status and decision timestamps as workflow history. |
| Exam results | Required `student_id` | Required `exam_id` and `recorded_by`; preserve result history and do not cascade-delete academic evidence. |
| Meeting assignments | Nullable `student_id` | Required `student_user_id`, `ustaz_id`, and `slot_id`; validate student/Ustaz account roles and exact slot IDs. Embedded assignment history needs a separate normalization decision. |
| Payroll adjustments | Nullable `student_id` | Required staff `user_id`; penalty adjustments must remain tied to their original student and must not be regenerated from historical leave status. |
| Student cases | Nullable `student_id` and `group_id` | Case notes reference the case and author; preserve unlinked/legacy cases rather than matching by name. |
| Quran study schedules | Nullable `student_id` | Keep standalone schedules when no student link exists; do not use name/phone matching. |
| Tuition payments/proofs | Required `student_id` | Existing tuition relation preflight checks exact student IDs; normalized finance tables remain non-canonical until the student master is cut over. |

The existing `inspectLegacyStudentRelationSnapshot` already checks exact student IDs for leave requests, tuition payments/proofs, exam results, student cases, meeting assignments, Quran schedules and payroll adjustments. It allows null student links only for the explicitly nullable case, meeting, Quran schedule and payroll relations. This is a student-link check only; it does not certify all other foreign references in those records.

The parent-domain preflight has now been tightened in two areas:

- Exam `assigned_group_ids` and `assigned_course_ids` are required arrays according to the `Exam` interface. Missing or non-array values now fail closed; explicit empty arrays remain valid.
- Meeting assignments now validate `student_user_id` against an account with the `student` role, `ustaz_id` against an account with the `ustaz` role, and `slot_id` against the exact Ustaz-slot ID set. Ustaz-slot IDs are also checked for malformed/duplicate parent IDs.

The parent preflight remains aggregate-only and has no production snapshot loader. The separate student-relation preflight still needs to be paired with a consistent complete snapshot; it does not validate leave-request actors, exam-result exam/recorder references, payroll staff references, meeting assignment history, or case-note authors. These actor/parent links remain explicit audit items before any FK migration is designed.

No production data was queried or changed. No migration was created or applied, and no route cutover occurred.


### Dependent actor and secondary-parent checks

The parent preflight also validates exact account/exam/group references on dependent records, without assuming unverified role policies:

- Leave requests: required `requested_by`; nullable `decided_by`.
- Exam results: required `exam_id` and `recorded_by`.
- Payroll adjustments: required staff `user_id` and `created_by`; nullable `waived_by`; the separate Student relation preflight checks nullable `student_id`.
- Student cases: nullable `group_id`, required `created_by`; Case notes require both `case_id` and `author_id`.
- These checks establish that referenced parent IDs exist; they intentionally do not invent role restrictions for requesters, reviewers, note authors, or payroll creators. Authorization policy must be preserved from the live routes and audited separately.
- Student cases may retain a null student link as legacy/unmatched history. Case notes are retained through their case; no name/phone matching or cascade deletion is permitted.

These checks remain offline preflight logic. The caller must supply a consistent complete snapshot of every listed collection. No production loader, SQL migration, or live route cutover has been added.


### Meeting assignment history integrity checks

The parent-domain preflight now validates embedded StudentMeetingAssignment.history entries when present. Each historical row must reference an exact Ustaz account and Ustaz slot; a non-null changed_by must reference an existing account. An absent/null history remains compatible with legacy assignments, while a present non-array value or malformed history entry fails closed. These are exact-ID checks only and do not infer identity from names.

Payroll run headers and nested payroll run lines are not yet included in the preflight snapshot. Before SQL migration design, the next audit must verify the live database-state collection name and validate prepared_by, optional approved_by/paid_by, and each line's user_id; payroll adjustment links alone do not certify payroll-run history.

No production data was queried or changed. No migration was created or applied.


### Payroll run identity and history integrity

The parent-domain preflight now includes the canonical JSON `payrollRuns` collection. It checks exact account references for each run's required `prepared_by`, nullable `approved_by` and `paid_by`, and every nested `lines[].user_id`. A missing/non-array `lines` field or malformed line fails closed; an empty line array and explicitly null optional actors are valid. This preserves the identity trail for payroll preparation, approval, payment, and each staff payee without reconstructing payroll history from adjustment rows.

The payroll preflight is aggregate-only and does not expose account IDs or compensation values. Payroll amount/status/date validation remains a separate domain audit; this check establishes only parent identity integrity. No production data was queried or changed and no migration was created or applied.

## Student/account preflight regression coverage — 2026-12-21

Expanded `src/db/studentAccountIdentityPreflight.test.ts` with synthetic fixtures for bidirectional disagreement (student `user_id` and account `student_id` point to different accounts), one account claimed by multiple students, one student claimed by multiple accounts, and whitespace-padded ownership identifiers. The preflight remains counts-only and read-only; no student or account identifiers are emitted. These tests strengthen the legacy-link exception detection but do not create a canonical SQL student table or establish production parity.


## Student master preflight field-coverage hardening — 2026-12-21

Extended `inspectLegacyStudentMaster` and its synthetic regression tests to cover fields that were present in the `Student` interface but were not previously part of the focused preflight's validation gate:

- Required profile strings now reject blank/whitespace-only `phone` and `source` values (not just wrong types).
- Optional workflow text fields (`website_reply`, `website_replied_by`, `website_trial_link`, `remaining_lessons`, preferred-time fields, and leave metadata) reject non-string values while preserving nullable legacy text.
- Optional lifecycle timestamps (`website_replied_at`, `left_at`, `approved_at`) are checked with the same strict calendar-date validation used for existing timestamps.
- `fee_amount_etb` must be non-negative, finite, safely representable in integer cents, and not contain fractional-cent values before a future SQL NUMERIC conversion.

The new counters are aggregate-only and participate in `safeToApply`. These checks validate shape and basic precision only; they do not establish staging distributions, parent-ID completeness beyond the existing supplied sets, or production parity. No migration or production access was performed.


### Student referrer and registrar parent-ID preflight — 2026-12-21

A follow-up comparison of the actual `Student` interface with `inspectStudentParentDomains` found that `referrer_id` and `registered_by` were type-checked by the student-master preflight but were not yet reconciled against the account parent ID set. Added exact-ID account-reference checks for both fields, allowing explicit null values as the current interface does. No role restriction is inferred because the live source does not establish one universal role for either relationship.

Synthetic tests now cover valid account links, missing referrer IDs and malformed registrar IDs. The checks remain aggregate-only; they expose counts, not source identifiers. This closes that specific parent-link coverage gap but does not establish a complete staging or production snapshot reconciliation. No migration or production access was performed.


### Website reply actor parent-reference preflight — 2026-12-21

A source-route audit confirmed that `website_replied_by` is populated with the authenticated account ID (`user.id` / staff `userId`) by the website reply endpoint and support-call reply flows. It is therefore an account reference, unlike a free-form display label. The read-only student parent-domain preflight now checks every non-null `Student.website_replied_by` against the account ID domain. Null remains valid for unreplied or legacy records. This check does not impose a role restriction because the reviewed writers establish account identity but do not establish one universal role for every reply path. A missing actor account blocks `safeToApply`. No schema migration, production query, or data mutation was performed.


### Student runtime date and paid-month input hardening — 2026-12-21

The student route sanitizer audit found two normalization hazards: JavaScript date parsing can normalize impossible calendar dates (for example, a day beyond the month's length), and paid-month input was truncated, allowing fractional values to become integers silently. The shared server-side student sanitizers now round-trip-check the parsed ISO calendar date and accept paid months only as safe integers in the existing 0–120 range. Invalid values return null rather than being persisted as normalized dates or truncated counts. The read-only master preflight already rejects impossible dates and non-integer paid-month values. No production data or schema was changed.


### Student API parent-reference validation — 2026-12-21

The student create and update routes now validate supplied referral account IDs against the current account ID set before persisting them. Registration and update accept an omitted, null, or empty referral as an intentional no-referrer value; malformed or unknown non-empty IDs return HTTP 400. The update route also validates a supplied non-empty leave-reason ID against the leave-reason set before changing a student to `left`, and uses the normalized ID for both storage and penalty lookup. Referral references remain unrestricted by account role because the current business rules and writer paths do not establish one universal allowed role. These are API input checks against the currently loaded JSON domain; they do not constitute SQL foreign keys or a migration. No production data or schema was changed.


### Student API route follow-up audit — 2026-12-21

A follow-up source review of `POST /api/students` and `PATCH /api/students/:id` confirmed that the current branch contains the referral-account and leave-reason checks described above. The PATCH leave-reason check runs before status mutation and the normalized ID is used for the leave record and penalty lookup.

Two remaining API hardening items were identified but deliberately not changed in this pass:

- Supplied non-empty `group_id` and `course_id` values that do not resolve are currently converted to null. This can silently turn a malformed assignment into an unassigned student instead of returning HTTP 400.
- Several text fields call `.trim()` directly (`full_name`, `phone`, `source`, `remaining_lessons`, `leave_note`, and preferred-time note). A non-string JSON value may throw or be stored without the intended type validation, depending on the field and path.

The repository currently has no clearly isolated HTTP test harness for these student routes comparable to the account and QR route tests. These remaining changes should be implemented with extracted, testable request validators and direct route tests rather than broad edits to `server.ts` without regression coverage. No source behavior, database, or production data was changed by this audit.


### Student API payload validation hardening — 2026-12-21

The student create and update handlers now run a shared payload type validator before accessing text fields or performing route mutations. It rejects non-object request bodies, non-string values for student text and reference-ID fields, and missing/blank supplied student names. Optional text/reference fields may still be null where the route supports clearing them.

Both create and update now reject unknown non-empty group and course IDs with HTTP 400 rather than silently converting those IDs to null. Explicit null or empty group/course values retain the existing clear/unassigned semantics. The update route validates these references before changing status, referral bonuses, leave penalties, or student fields.

Added `src/shared/studentApiValidation.ts` and focused tests, plus an npm test script and CI step. The latest CI run for this work is pending; no passing result is claimed yet. These checks validate the current JSON-backed routes only. They do not create SQL student foreign keys, move route authority, or modify production data.


The group/course reference checks were subsequently extracted into `validateStudentReferenceIds`, shared by the create and update handlers. Its tests cover valid trimmed IDs, explicit clears, and unknown group/course IDs independently. The CI run for the current follow-up commit has not yet been returned; this is not yet a verified green build.


### Student API date/time and numeric payload validation — 2026-12-21

The shared `validateStudentApiPayload` guard now also rejects non-string values for `start_date`, `preferred_start_time`, and `preferred_end_time`, and rejects object/array/boolean values for `paid_months` and `fee_amount_etb`. Numeric values and numeric form strings remain accepted here; domain range, date-calendar, time-format, and cent-precision rules continue to be enforced by the existing sanitizers and master preflight rather than this shape validator. Regression tests cover malformed date/time values and invalid numeric JSON types.

The validator remains wired into the existing JSON-backed `POST /api/students` and `PATCH /api/students/:id` handlers. The latest branch head at this documentation update is `f1d1d48fd7ad903c5726e009273f2beb0991623e`; its CI run `50773224851` completed successfully for both `verify` and `postgres-migration-smoke`. This is a unit/type-validation and migration-smoke result, not direct HTTP integration coverage of the student endpoints.

### Remaining student API verification work

- Add direct HTTP tests against the actual `POST /api/students` and `PATCH /api/students/:id` route implementations, including authorization ordering and proof that rejected payloads cause no student, payroll, notification, or SQL-mirror side effects.
- Preserve the existing authorization contract while extracting test seams; do not test a duplicate or test-only route and describe it as coverage of the live endpoints.
- Keep the student master in JSON authority until the canonical SQL schema, relationship reconciliation, transaction boundaries, staging rehearsal, and explicit production approval are complete.

No SQL student table or migration was created or applied. No production database or records were accessed or changed, and PR #5 remains draft and unmerged.


### Student route HTTP-test seam review — 2026-12-21

A focused inspection of the actual inline Express handlers confirms that extracting only the payload validator would not constitute HTTP coverage of the live routes. The current behavior that route tests must preserve is:

- `POST /api/students`: `requireAuth` runs first, then registration/lead permission is checked (403) before payload validation (400). After validation, it reads the JSON store, validates enrollment/referral/group/course data, creates the student, pushes admin/owner notifications, saves JSON, and starts a best-effort SQL tuition mirror.
- `PATCH /api/students/:id`: `requireAuth` runs first, then payload validation currently occurs before loading the student or evaluating field-level permissions. Consequently malformed payloads can return 400 before a missing-student 404 or an authorization 403; changing this order would be an API behavior change. After the permission checks it may alter student status, payroll adjustments, notifications, meeting assignments, login-link/session state, save JSON, and start best-effort SQL mirrors.
- These handlers close over numerous application-specific permission, sanitizer, notification, persistence, and SQL-mirror functions in `server.ts`. A narrow route factory needs explicit dependency injection for those functions and must be mounted by the production server; a parallel test-only endpoint would not test the actual implementation.

The next implementation should extract the actual POST/PATCH handlers behind a shared router factory, inject the current production functions unchanged, mount that factory at the existing `/api/students` path, and add ephemeral-server HTTP tests for authorization ordering, malformed payloads, valid creation/update, unknown references, and no mutation/side effects on rejection. Side-effect assertions should include save calls, payroll adjustments, notifications, meeting assignments, login-link/session state, and SQL mirror invocation. The refactor should not alter the current JSON source of truth or the existing asynchronous mirror semantics. This review did not change runtime code; no production data or database was accessed.
