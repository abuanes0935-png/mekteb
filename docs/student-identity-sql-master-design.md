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
