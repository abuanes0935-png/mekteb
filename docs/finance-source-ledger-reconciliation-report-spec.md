# Finance source-to-ledger reconciliation report

Date: 2026-12-18
Status: implementation specification; read-only; not yet connected to live data.

## Purpose

Provide Finance, Admin, and Owner with a read-only comparison between source payment records and the finance transaction ledger. The report must never create, edit, delete, approve, or reverse a financial record.

## Confirmed source linkage in the current server code

The current write paths use the following descriptive `financeTransactions.reference` values:

| Source | Source record | Ledger reference | Expected ledger type |
|---|---|---|---|
| Tuition | `studentTuitionPayments[].id` | `TUITION:<payment.id>` | income |
| Exam | `studyExamPayments[].id`, status approved | `EXAM:<payment.id>` | income |
| Payroll | `payrollRuns[].id`, status paid | `PAYROLL:<run.id>` | expense |

Tuition direct payment and approved proof review both create the tuition ledger entry using the payment ID. Exam approval creates an entry if no entry with that reference already exists. Payroll marking-paid creates one aggregate expense for the run (sum of line net amounts) if no entry with that reference exists and the aggregate is positive. A paid run with an aggregate of zero does not have an expected ledger row under the current write path.

## Matching rules

1. Use exact reference equality only. Do not infer matches from names, dates, amounts, descriptions, or external payment references.
2. For each eligible source record, expect exactly one ledger row with the exact source reference.
3. Compare expected type, amount (rounded to two decimal places), and occurrence date. Date comparison should use the application's Addis Ababa business-date convention where the report filters by date; preserve original timestamps in detail.
4. Report all matching ledger rows, not just the first. More than one exact-reference row is a duplicate.
5. Any ledger row with a recognized source prefix but no corresponding eligible source record is an orphan. A row for a pending/rejected exam payment is not eligible and should be flagged as an unexpected source-linked ledger row, not silently ignored.
6. Do not count payroll line items as separate expected ledger entries: the current implementation posts one aggregate expense per paid payroll run. If the sum of line net amounts is zero, expect no ledger row; if one exists, flag it for review rather than calling it missing or matched. If the aggregate is negative or cannot be calculated safely, classify the run as review required.
7. Tuition source records are expected to have one income ledger entry each. Proof submissions that remain pending or rejected are not paid source records and must not be included.

## Report classifications

- Matched: exactly one linked ledger row and type, amount, and business date all agree.
- Missing ledger: eligible source record has no linked ledger row.
- Duplicate: more than one ledger row has the exact source reference.
- Amount mismatch: exactly one linked row but amount differs.
- Type mismatch: exactly one linked row but income/expense direction differs.
- Date mismatch: exactly one linked row but business date differs.
- Orphan ledger: recognized source reference has no eligible source record.
- Review required: malformed source ID/reference, missing amount/date, or ambiguous source state.

A row may carry more than one discrepancy flag (for example, amount mismatch and date mismatch). The summary must count source records and ledger rows separately to avoid misleading totals.

## Access and privacy

The future endpoint and page must allow only `finance`, `admin`, and `owner` roles. Do not expose student proof images, private proof payloads, phone numbers, or unnecessary personal information. Show source type, opaque source ID, amount, business date, ledger transaction ID, and discrepancy reason only where needed.

## Safety and correctness requirements

- Read-only: no writes, backfills, synchronization, migrations, or automatic repairs triggered by opening the report.
- Do not use the finance overview's combined totals as the reconciliation input. Read source collections and ledger rows from one consistent snapshot.
- If source collections and ledger cannot be read consistently, display an unavailable/incomplete state rather than a green result.
- Keep ETB as the current ledger currency. Do not perform FX conversions.
- A discrepancy must be reviewed and corrected through a separately authorized workflow with an audit trail; this report must not repair it.
- Add deterministic unit tests for exact matching, missing rows, duplicate rows, orphans, amount/type/date differences, pending/rejected exams, and aggregate payroll.
- Add role-access tests for Finance/Admin/Owner allowed and all other roles denied.

## Known implementation risks to address before presenting the report as authoritative

- Tuition, exam, and payroll ledger rows are first written to the JSON snapshot; SQL synchronization is asynchronous or performed later by ledger reads. A report must not mix an unsynchronized SQL ledger with a fresher JSON source snapshot.
- Exam and payroll source records are mirrored to SQL separately from the finance transaction write. The report should initially use the same JSON snapshot for both sides, or introduce an explicit consistent-read/snapshot mechanism before switching to SQL.
- The descriptive `reference` column is not a relational foreign key and is not globally unique. Exact-reference duplicate detection is required; do not assume uniqueness.
- Payroll ledger is aggregate per run, not per employee. A zero-value aggregate is deliberately not posted by the current route, so the report must not classify that case as a missing ledger entry.
- The current code does not provide a verified live database connection or test data in this review environment. No live reconciliation result can be claimed.

## Acceptance criteria

1. Finance/Admin/Owner can open a read-only reconciliation view.
2. All other roles receive HTTP 403.
3. Each eligible source record appears once in the source side of the report.
4. Exact-reference duplicates and orphan rows are visible.
5. Amount, type, and date differences are independently identified.
6. Totals distinguish expected source amounts, matched ledger amounts, and unresolved differences; do not combine them into a single cash balance.
7. A paid payroll run with a zero aggregate is not reported as missing a ledger entry; any unexpected linked row is flagged for review.
8. Opening, filtering, or exporting the report does not mutate financial data.
9. Automated tests pass before the report is enabled in a deployed environment.


## Follow-up review — zero-value payroll handling

The payroll write path only creates a ledger expense when the aggregate net amount is greater than zero. Therefore, zero-value paid runs are excluded from the expected-ledger population. This is a rule of the current implementation, not a general accounting principle. The report must display the excluded count transparently and flag any linked ledger row for manual review. Negative or invalid aggregate values must be classified as review required; the report must not silently normalize them.

## Initial implementation — 2026-12-18

- Added a pure comparison engine at `src/shared/financeReconciliation.ts`.
- Added the read-only endpoint `GET /api/finance/reconciliation`.
- Added the Finance Reconciliation page at `src/pages/FinanceReconciliationPage.tsx`, linked for Finance, Admin, and Owner roles.
- The endpoint reads tuition payments, approved exam payments, paid payroll runs, and finance transactions from one `loadDb()` snapshot. It does not call SQL synchronization, write records, or perform repairs.
- The page shows exact source references, expected and ledger amounts, Addis Ababa business dates, and discrepancy flags. It does not expose student names, phone numbers, or proof images.
- Payroll remains one aggregate transaction per paid run. Zero-value runs are excluded from missing-ledger expectations; an unexpected linked row is marked for manual review.
- Added unit tests in `src/shared/financeReconciliation.test.ts` and the `test:finance-reconciliation` package script.
- GitHub Actions verification for commit `62c351a7e3a56224297d074aaca3f7d83d7dab8b` completed successfully: reconciliation tests, TypeScript check, and production build passed.
- This is an initial implementation against the JSON snapshot only. It does not reconcile PostgreSQL mirror-only rows, has not been tested against live production data, and is not deployed. The branch/PR remains unmerged.

## PostgreSQL snapshot extension — 2026-12-18

- Added `GET /api/finance/reconciliation/database`, restricted to Finance, Admin, and Owner.
- Added a read-only PostgreSQL snapshot reader. It opens one transaction, sets `REPEATABLE READ READ ONLY`, and reads `finance_exam_payments`, `finance_payroll_runs`, and `finance_transactions` using the same checked-out connection.
- This endpoint does not run JSON-to-SQL synchronization before reading. It therefore exposes the SQL mirror exactly as it exists at the snapshot, including source rows whose matching ledger row is not present yet and ledger rows with no eligible source.
- The UI now lets authorized staff switch between the JSON snapshot and PostgreSQL snapshot.
- Tuition payments remain unavailable in the PostgreSQL view: `finance_tuition_records` contains student fee/profile information, not individual tuition payment records. The report explicitly labels this source as unsupported rather than displaying a misleading zero.
- The PostgreSQL snapshot can reveal the database's current mirror state, but because source and ledger writes are not yet committed atomically together, a discrepancy may reflect an asynchronous mirror delay as well as a true accounting inconsistency.
- No live database connection, production data, or deployed runtime was available for verification. CI validates code, not actual PostgreSQL schema availability or runtime data.


## Normalized tuition schema alignment — 2026-12-18

- Added Drizzle table declarations in `src/db/schema.ts` for the additive tuition migration: charges, payments, allocations, proof metadata, adjustments, receipt sequences, and idempotency keys.
- The declarations describe the migration's PostgreSQL columns and relationships; database CHECK constraints and indexes remain defined by `drizzle/0004_normalized_tuition_payments.sql`.
- This is schema/code alignment only. The migration has not been executed, no legacy JSON tuition payments have been imported, and no existing tuition-payment route has been switched to SQL.
- The PostgreSQL reconciliation endpoint continues to mark tuition unavailable until the normalized table exists and a safe transactional read path is implemented.
- Do not apply the migration to staging or production until the documented backup, staging rehearsal, student-ID reconciliation, receipt policy, and Finance sign-off requirements are met.

## Payroll-to-SQL mirror audit — 2026-12-20

The payroll payment handler and the SQL mirror path have different responsibilities:

- `POST /api/payroll/runs/:id/pay` marks the run paid, creates the aggregate `PAYROLL:<run.id>` expense in the JSON `financeTransactions` collection when the total is positive, persists the JSON snapshot, and asynchronously calls `upsertSqlPayrollRun(run)`.
- That handler does not directly call `upsertSqlFinanceTransaction` for the generated payroll expense. Therefore the SQL reconciliation endpoint can temporarily show the paid run without its ledger row.
- This is not necessarily a permanently missing mirror: the authorized all-payroll `GET /api/payroll`, `GET /api/finance/transactions`, and `GET /api/finance/overview` paths call `syncFinanceSnapshotToSql`, which also iterates the JSON finance transactions. The SQL reconciliation endpoint deliberately does not invoke that synchronization, so it reports the SQL mirror as it currently exists.
- The snapshot sync is sequential and fails on the first SQL write error; it is not one SQL transaction across all collections. Do not interpret a partially completed sync as a complete mirror. The Finance transactions and overview handlers have fallback/error handling, but the SQL reconciliation endpoint remains a read-only observer.
- `finance_payroll_runs.month` is unique. The current snapshot sync now runs an identity-only preflight before any SQL writes; malformed/duplicate run IDs or months stop the sync.
- Both the direct payroll upsert and the transaction-scoped snapshot mirror prevent a month conflict from replacing a different run ID. The transaction-scoped SQL path verifies the returned identity.
- Snapshot sync now writes each payroll run and its matching `PAYROLL:<run.id>` aggregate expense on the same PostgreSQL transaction. A mismatch or immutable-ledger conflict rolls back that pair. Multiple ledger rows referencing one payroll run stop the sync.
- The remaining snapshot sync is still not one transaction across all collections. Settings, salaries, adjustments, tuition, exam payments, and unrelated ledger entries are written separately.
- The legacy paid-run handler still persists JSON first and asynchronously mirrors the payroll run by itself. The matching aggregate ledger is paired atomically during a subsequent Finance snapshot sync; this does not yet make the JSON state transition and SQL mirror one atomic cross-store operation.

Implemented follow-up:
1. Identity-only payroll preflight is enforced before Finance snapshot SQL writes.
2. Month conflict updates are restricted to the same external run ID.
3. Added a disposable-PostgreSQL integration test for same-run retry, different-run/same-month rejection, immutable ledger conflict, and rollback of the paired payroll write.
4. Added the integration test to the PostgreSQL CI job.

Remaining before SQL becomes authoritative:
1. Move the paid-run state transition and aggregate ledger creation into one SQL transaction with an idempotency key, then define a safe JSON/SQL cutover strategy.
2. Consider transactionally syncing the entire finance snapshot or replacing snapshot mirroring with domain-specific write-through services.
3. Keep JSON and PostgreSQL reconciliation reports clearly distinguished until the source-of-truth transition is complete.

No production records were read or changed for this audit. No SQL migration or deployment was performed.
