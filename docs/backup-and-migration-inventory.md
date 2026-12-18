# Data backup and migration inventory

## Scope and safety status

This document records a repository-level review of data storage. It does not inspect or change the live hosting environment, production databases, or user records. No backup has been taken, no migration has been run, and no production setting has been changed.

## Current storage inventory

### JSON application store

The server-side `DatabaseState` in `server/store.ts` contains operational records including:

- Accounts and sessions
- Courses, groups, students, staff-related records, leave requests, student cases and case notes
- Submissions, activity logs, notifications and AI follow-up records
- Salaries, finance transactions, tuition payments and proof images, payroll adjustments, payroll settings and payroll runs
- Exams and results
- Study progress, study reviews, study payments, attempts and events
- Ustaz availability, student meeting assignments, staff attendance and staff messages
- Dars logs and live-stream configuration
- E2EE public keys and encrypted user backup records
- Student login links, center profile, blog posts, media metadata, comments
- Quran bookmarks, study schedules, adhkar reminders and push subscriptions

The store writes JSON to a configured data directory and uses an atomic temporary-file rename. The host's persistence guarantee cannot be inferred from repository code alone. If the configured path is ephemeral, data can be lost when the hosting instance is replaced.

### Concurrent writes and JSON-store safety

Static inspection of `server/store.ts` confirms that:

- A database snapshot is cached in process memory. Route handlers commonly mutate that shared object and then call synchronous `saveDb()`.
- Each JSON write uses a unique temporary file in the same directory and renames it over `db.json`. This prevents readers from seeing a half-written JSON file when the filesystem provides atomic same-filesystem rename.
- This file-level atomicity is not a transaction or a concurrency lock. There is no cross-process lock, compare-and-swap version check, or database transaction around read-modify-write operations.
- If two server instances each hold different in-memory snapshots, their writes can replace one another; the later rename can erase changes committed by the other instance. A process restart also loses any writes that were only in memory and not successfully persisted.
- The fallback `/tmp/alfewz-data/db.json` path is not durable storage and must not be treated as a backup.

Risk classification: acceptable only as a single-writer, single-instance transitional store with verified durable storage and external backups; not safe as a multi-instance authoritative store for concurrent finance, attendance, student, or exam activity.

Required direction:
1. Keep the service at one writer instance until the application data store is moved to a transactional shared database, or enforce a genuine cross-instance serialization mechanism supported by the host and filesystem.
2. Move concurrent business records to transactional database tables with unique constraints for stable IDs and idempotency/reference keys.
3. Do not attempt to fix this solely with an in-process mutex; it cannot coordinate multiple server instances.
4. Add concurrency tests that run overlapping updates from separate workers and verify no record or finance ledger entry is lost or duplicated.
5. Verify the actual production instance count, storage mount, and backup policy before increasing traffic or enabling horizontal scaling.

No production runtime, data, or hosting configuration was changed as part of this review.

### Firestore

The repository configures a Firestore database and contains client-side operations/rules for these collections:

- `admins`, `users`, `private`
- `studyProgress`, `studyEvents`, `studyPayments`, `studyAttempts`
- `academyRecords`, `ustazSlots`, `meetingAssignments`
- `staffAttendance`, `staffMessages`

This list is based on repository rules and client code, not a live export. Actual production document counts and contents have not been checked.

### PostgreSQL

The Drizzle schema defines:

- `users`
- `saved_classrooms`
- `saved_meet_spaces`
- `saved_contacts`
- `finance_transactions`
- `finance_salaries`
- `finance_adjustments`
- `finance_payroll_runs`
- `finance_settings`
- `finance_tuition_records`
- `finance_exam_payments`

The existing finance migration documentation warns that JSON and SQL writes are not one atomic transaction. Historical rows need reconciliation before any backfill.

### Files and media

- Tuition proof images can be stored inside the JSON data as image data.
- Center media records primarily store external media references/URLs.
- The reviewed repository does not establish a complete direct-upload pipeline to Firebase Storage or another object store.
- A database backup alone is therefore not sufficient if actual uploaded files exist outside the database.

## Backup plan (must be completed before migration)

1. Identify the actual production host, configured data directory, and whether it is on durable storage.
2. Take a consistent JSON store snapshot while writes are paused or through a safe snapshot mechanism.
3. Take a PostgreSQL backup using an approved database administration channel.
4. Export Firestore collections, including document IDs and nested subcollections where applicable; validate the export method against the configured database.
5. Inventory and copy any file objects referenced by records, preserving object paths and metadata.
6. Encrypt backup archives and store them outside the primary hosting account/storage failure domain.
7. Apply retention, access control, and audit logging.
8. Restore each source into an isolated test environment and compare record counts, key relationships, finance totals, and file checksums.
9. Only after a successful restore test, approve a migration plan and a rollback procedure.

## Migration principles

- Do not delete or overwrite source records during initial migration.
- Preserve original IDs, timestamps, ownership fields, and references.
- Keep Finance transaction IDs and idempotency keys stable.
- Reconcile JSON, PostgreSQL, and Firestore records before selecting a canonical source for overlapping entities.
- Keep Admin full permissions and Finance role limited to explicitly assigned finance operations.
- Migrate file objects separately from relational records and verify every referenced object.
- Run migrations first in a staging copy; require an approved backup and rollback plan before production execution.

## Required production inputs (never commit secrets)

The hosting operator must confirm the production values for `DATA_DIR`, PostgreSQL connection secrets, Firebase project/database configuration, and the actual hosting platform. Secrets must be entered only in the hosting provider's secret manager, never in Git or chat.

## Verification checklist

- [ ] Confirm production host and persistent storage mount.
- [ ] Confirm JSON store path and snapshot procedure.
- [ ] Confirm PostgreSQL target and backup/restore access.
- [ ] Confirm Firestore project/database and export/restore access.
- [ ] Inventory all external file objects.
- [ ] Create encrypted off-site backups.
- [ ] Restore all backups in an isolated environment.
- [ ] Reconcile counts, relationships, balances, and file checksums.
- [ ] Approve migration and rollback plan before production changes.


## Firestore security review findings

The reviewed rules have a default-deny rule and apply ownership checks to the main user, study, attendance, messaging, and academy-record collections. They also validate many fields and restrict updates to selected fields.

One issue requires a design change before treating cloud exam records as authoritative:

- A signed-in, email-verified learner can create a `studyAttempts` document with client-supplied `correctCount`, `scorePct`, `isFull`, and `certificateIssued` values. The rule checks ranges and types but does not prove that the score was calculated by the trusted server.
- The application currently syncs these fields from its server-returned exam attempt, but Firestore rules do not prevent a modified client from directly creating a forged document.
- Do not use Firestore `studyAttempts` records alone as proof of a result or certificate.
- Recommended remediation: make the server the only writer of authoritative exam-attempt and certificate fields, using a trusted server-side Firebase Admin path with narrowly scoped credentials. Keep learner-readable access limited to their own records. If the client still needs to submit answers, submit them to the server and have the server calculate and write the result.
- Before changing the rule, verify all current client flows and deploy rules through a staging Firebase project. A direct client-write removal without a server-side replacement would break the existing sync flow.

Other review notes:

- The bootstrapped administrator check is tied to a fixed verified email address in the rules. Confirm that this address is the intended permanent owner identity and plan a controlled owner-transfer mechanism.
- This was a static review of repository rules and client code. No live Firebase rules test, emulator test, or production rules deployment was performed.


### Additional exam-grading issue found in the server endpoint

A further static review of `POST /api/study/exam-attempts` found that:

- For multiple-choice questions, the server compares the submitted option against the answer in the server-side question record.
- For other question types, the server currently initializes correctness from the client-provided `correct` boolean. The flashcard UI sends this value from the learner's self-marking action.
- Therefore, a modified client can submit `correct: true` for non-MCQ questions and inflate the score. This is especially serious if such questions are included in the full exam or certificate threshold.
- The frontend question-bank module currently declares an empty `SAFINAT_QUESTIONS` array in the checked branch, while the server endpoint also relies on that constant for question lookup and certificate coverage. Confirm how the production question bank is populated before changing exam logic.

Required safe remediation before relying on certificates:
1. Define a server-owned exam question bank and supported exam question types.
2. Grade every certificate-eligible answer on the server; never accept a client-supplied correctness boolean as authoritative.
3. Exclude self-marked flashcards from certificate scoring unless a trusted, deterministic grading method is implemented for them.
4. Require full coverage of the server-owned exam set and enforce payment eligibility on the server.
5. Update Firestore rules so learners cannot create authoritative score/certificate records directly; write those records through a trusted server identity.
6. Add tests for forged correctness flags, duplicate/unknown question IDs, incomplete exams, and attempts to claim certificates.

No runtime code was changed for this finding because the correct question-bank source and production data-loading path must be confirmed first.


### Question-bank authoring and approval — current branch review

A follow-up inspection corrected an earlier inventory note: the current branch does provide a dynamic question-authoring path.

- The content-management page has a create-question flow.
- `POST /api/study/questions` checks the caller's `reviewStudyContent` permission, validates the chapter and question type, validates MCQ options and answer, then stores the question in `db.studyQuestions` with a pending review record.
- The quiz submission endpoint uses only questions whose review status is `approved`.
- The base constant `SAFINAT_QUESTIONS` remains empty, but the active authoring and quiz path uses the persisted `db.studyQuestions` records; the empty constant is not by itself proof that the dynamic question bank is empty.
- Actual production question counts and approval status were not inspected. Do not assume that live records exist or that the production UI is identical to this branch.

The review endpoint now also rejects missing or invalid review statuses instead of silently retaining a prior approval status. This prevents a malformed status value from being combined with edited content while leaving an existing item approved.

### Exam scoring hardening — implemented on review branch

- In `server.ts`, exam scoring no longer trusts the client-submitted `correct` flag. Only multiple-choice responses with a non-empty server-known expected answer are scored as correct.
- Exam submission now returns HTTP 503 while the approved question bank is empty, rather than recording a meaningless zero-question/partial attempt.
- Certificate eligibility now requires a complete response set covering every server-known question, all questions to be MCQ (server-verifiable under the current implementation), and a score of at least 80% with full-exam access.
- This is a defensive interim measure, not a complete question-bank solution. The question source remains the empty `SAFINAT_QUESTIONS` constant; the learner quiz and content-review page still read that constant directly. The admin page can edit existing questions but cannot create new ones. Therefore the question-bank authoring/storage workflow remains the next required implementation.
- CI for commit `25b7ce8758fb8d9067623d16c017793178f3a0f0` completed successfully for both push and pull-request workflows. This validates repository checks/build only; it is not a live-site or production test.


### Concurrent finance and student-write review — current branch

Static inspection of the current branch's route handlers identified these specific race conditions. This is repository-level analysis only; no production requests or live data were inspected.

- **Manual finance transactions:** the route checks for an existing idempotency key and reference, then inserts into the in-memory JSON snapshot and saves. The stable transaction ID helps retries after a completed save, but two overlapping requests can both pass the pre-insert checks when they run on separate instances with stale snapshots. There is no demonstrated database unique constraint enforcing the request key/reference across all finance sources.
- **Tuition collection:** the route checks whether a student/month or payment reference already exists, calculates the next receipt number from the current snapshot, then writes a payment and ledger row. Concurrent requests can both pass the checks and allocate the same receipt sequence or create duplicate tuition payments. A unique constraint on (student_id, covered_month), normalized external reference, and receipt number is needed in the authoritative database.
- **Tuition-proof approval:** the route checks references and creates a payment/ledger row before marking the proof linked. Two reviewers acting concurrently can both observe the proof as pending and create separate payment records. Approval must be a conditional database state transition (pending -> approved) inside a transaction, with a unique constraint on proof/payment linkage.
- **Payroll payment:** the route checks the run status and searches for a PAYROLL reference, then marks the run paid and adds the expense row. Concurrent requests can both observe approved status and pass the duplicate check. Use a conditional update from approved to paid and a unique ledger reference in one database transaction.
- **Student records:** student creation uses generated IDs but has no demonstrated uniqueness constraint for natural identity fields such as phone. Simultaneous edits of the same student mutate a shared JSON object without an expected-version check; separate instances can overwrite each other's changes. Do not impose a unique phone constraint without a reviewed policy because family members may share a phone number.

### Required remediation sequence

1. Keep production writes and deployment unchanged until the production backup, host, and database access are confirmed.
2. Move authoritative finance transactions, tuition payments/proof decisions, payroll state transitions, and student records into PostgreSQL transactions.
3. Add database-enforced unique constraints for stable IDs, idempotency keys, tuition student/month, proof-to-payment linkage, receipt numbers, and payroll references. Normalize references consistently before uniqueness checks.
4. Implement idempotent conditional updates and return the existing committed result for safe retries.
5. Add integration tests with parallel requests from separate database connections, including duplicate manual transaction requests, tuition payments for the same month, double proof approval, double payroll payment, and concurrent edits to one student.
6. Reconcile legacy JSON and SQL records before enabling the new constraints; report conflicts for manual review rather than deleting or silently merging records.

A process-local mutex would reduce some same-process races but cannot guarantee correctness across multiple service instances. No mutex-only patch was applied. No production database migration, backup, deployment, or data modification was performed for this review.
