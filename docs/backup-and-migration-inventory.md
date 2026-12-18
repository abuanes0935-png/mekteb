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


### Question-bank availability and management limitation

A follow-up review of the study UI and API confirms the current branch does not provide a dynamic question-bank source:

- `src/data/safinatQuestions.ts` exports `SAFINAT_QUESTIONS` as an empty array. The server, quiz page, study progress calculations, and study management page all import this same constant.
- `StudyManagePage` builds its question list by filtering that constant and offers an edit/review action only for an existing question row. The save endpoint stores review overrides under `q:<id>`; it does not create a new question or add an item to the base question bank.
- The study progress API returns review metadata, but the reviewed client code does not load a separate question collection from the database or another API.
- Consequently, in this checked branch the quiz deck and question-management list are empty unless the question constant is populated by a code change. A review override alone cannot create a question because the quiz and server first require its ID to exist in the imported question constant.
- No authoritative production question-bank feed or separate dynamic loading path was identified in the reviewed files. This is a repository finding, not proof of the current live site's exact data state.

Next safe implementation step: agree on the canonical question-bank storage and import workflow (including who can create, approve, and publish questions), then implement a server-owned read/write path with validation and tests. Do not invent replacement religious-study questions or alter the certificate threshold as a workaround. Keep certificate issuance disabled or non-authoritative until the server can verify every eligible answer against the approved question bank.


### Exam scoring hardening — implemented on review branch

- In `server.ts`, exam scoring no longer trusts the client-submitted `correct` flag. Only multiple-choice responses with a non-empty server-known expected answer are scored as correct.
- Exam submission now returns HTTP 503 while the approved question bank is empty, rather than recording a meaningless zero-question/partial attempt.
- Certificate eligibility now requires a complete response set covering every server-known question, all questions to be MCQ (server-verifiable under the current implementation), and a score of at least 80% with full-exam access.
- This is a defensive interim measure, not a complete question-bank solution. The question source remains the empty `SAFINAT_QUESTIONS` constant; the learner quiz and content-review page still read that constant directly. The admin page can edit existing questions but cannot create new ones. Therefore the question-bank authoring/storage workflow remains the next required implementation.
- CI for commit `25b7ce8758fb8d9067623d16c017793178f3a0f0` completed successfully for both push and pull-request workflows. This validates repository checks/build only; it is not a live-site or production test.
