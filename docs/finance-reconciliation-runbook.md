# Finance reconciliation runbook

## Purpose and safety boundary

This runbook defines how to compare the existing JSON finance records with PostgreSQL before any finance cutover. It is a review and execution specification only.

- No production data was read, changed, migrated, or deleted while preparing this document.
- Do not run reconciliation against production until an approved, consistent backup exists and the write window is controlled.
- Do not automatically merge, delete, overwrite, or reverse a financial record based only on a matching amount, name, date, or descriptive reference.
- Keep ETB as the current base currency. This runbook does not activate foreign-currency collection or payment gateways.

## Sources to compare

### JSON source records

Read the following arrays from a consistent db.json snapshot:

- financeTransactions: income/expense ledger entries.
- studentTuitionPayments: actual tuition payments and receipt numbers.
- studentTuitionProofs: submitted payment proofs, including review state and linked payment_id.
- payrollRuns: monthly payroll status, paid state, line amounts and timestamps.
- salaries, payrollAdjustments, payrollSettings: payroll inputs and adjustments.
- studyExamPayments: exam fee submissions and review state.

Student identity and fee context may be cross-checked against students and courses, but those records are not payment evidence by themselves.

### PostgreSQL mirror tables

Compare the corresponding rows in finance_transactions, finance_salaries, finance_adjustments, finance_payroll_runs, finance_settings, finance_tuition_records, and finance_exam_payments.

Important limitation: the current PostgreSQL schema does not yet contain normalized tables for each tuition payment, each tuition proof, or each receipt. finance_tuition_records is a student-level summary and cannot prove an individual payment. The JSON payment and proof arrays therefore remain necessary reconciliation sources until a normalized schema is designed and approved.

## Reconciliation procedure

1. Freeze writes for the snapshot window, or use a verified consistent snapshot method. Record the snapshot timestamp and source checksum.
2. Export the PostgreSQL mirror using a read-only database account. Record the database snapshot timestamp and export checksum.
3. Normalize IDs as exact case-sensitive strings. Do not trim, lowercase, or rewrite stable IDs.
4. Normalize monetary values to integer minor units (for ETB, cents) using decimal-safe parsing. Reject non-finite values and values with unsupported precision; do not silently round during comparison.
5. Compare source and mirror rows by stable external ID first.
6. For every matching ID, compare all business fields. A same-ID/different-payload row is a conflict, not an update instruction.
7. Identify source-only and mirror-only rows. Do not assume either side is correct; classify and investigate.
8. Reconcile business-level relationships: tuition payment to student/month/receipt/ledger entry; proof to payment; payroll run to payroll ledger entry; exam payment to exam ledger entry.
9. Produce a signed-off exception report containing counts, totals, IDs, and proposed resolutions. Keep sensitive proof images out of general reports; report their stable IDs and checksums only.
10. Repeat the comparison after any approved correction. Preserve both original exports and the final reconciliation report.

## Required checks and conflict classifications

### General ledger

- Each JSON ledger ID should map to exactly one PostgreSQL external_id.
- For matching IDs, compare type, category, amount, description, payment method, reference, occurred-at value, creator, and creation timestamp.
- Identical same-ID rows are a verified mirror match.
- Same ID with differing immutable fields is an immutable-ledger conflict. Do not overwrite the SQL row or change the JSON row automatically.
- A PostgreSQL row with no JSON counterpart is a SQL-only row. Investigate whether it is a legitimate independently-created entry or an orphan.
- A JSON row with no SQL counterpart is a JSON-only row. It may be eligible for a controlled backfill only after validation and approval.
- Repeated descriptive references are not automatically duplicates. References can legitimately repeat across channels or categories; use stable transaction IDs and source relationships.

### Tuition payments and receipts

For every studentTuitionPayments row:

- Verify the student ID exists in the snapshot.
- Verify covered_month is a valid YYYY-MM month.
- Verify amount is positive and valid to two decimal places.
- Verify receipt_no is present and unique within the intended receipt-numbering scope. Do not assume global uniqueness until the receipt format and organization scope are confirmed.
- Verify no second payment exists for the same student and covered month unless an explicitly documented business exception exists.
- Verify a matching income ledger row exists using the current source convention TUITION:<payment-id> where present; investigate missing or multiple matches.
- Compare student, amount, method, reference, paid date, and receipt relationships. Names and phone numbers are supporting attributes, not primary keys.

Classify as missing ledger, duplicate student/month, duplicate receipt, orphan payment, invalid amount/date, or relationship mismatch. Never resolve these by deleting one row without an approved accounting decision.

### Tuition payment proofs

For every proof:

- pending must not be counted as paid tuition.
- approved should have a valid linked payment_id and exactly one matching tuition payment.
- rejected must not create a tuition payment or income ledger entry.
- A proof linked to a missing payment, a payment linked to multiple proofs, or a proof whose state conflicts with its payment is an exception.
- Compare reference values only within their payment channel and available evidence. A reference string alone is not proof of settlement.

Classify as pending, rejected, approved-and-linked, approved-without-payment, payment-without-proof, or multiple-link conflict.

### Payroll

For each payroll run:

- Verify the month and run ID.
- Verify line totals using decimal-safe arithmetic: base + bonuses - deductions = net, subject to the documented payroll rules.
- For a paid run, verify the paid timestamp and actor and exactly one matching expense ledger row using PAYROLL:<run-id> where present.
- For prepared or approved runs, no paid ledger entry should be inferred merely from the run total.
- Compare run status, approver, payer, timestamps, line-level paid flags, and the ledger amount.
- Flag any run marked paid with missing ledger, ledger with unpaid run, duplicate payroll ledger, or line-total mismatch.

### Exam payments

- Match by stable payment ID.
- Compare learner ID, amount, transaction reference, status, reviewer, and review timestamps.
- An approved payment should have exactly one corresponding exam-income ledger event using the current EXAM:<payment-id> source convention where present.
- Pending or rejected submissions must not be counted as received income.
- A repeated transaction reference is an investigation signal, not proof of duplication without provider/channel context.

## Totals and sign-off

The exception report must include:

- Row counts by source and status.
- Income and expense totals by currency (ETB for the current ledger).
- Totals by category, payment method, and accounting period.
- Tuition totals by student and covered month.
- Payroll totals by month and status.
- Counts of exact matches, source-only rows, mirror-only rows, immutable conflicts, duplicates, and unresolved relationships.
- Snapshot timestamps, checksums, tool/version information, and reviewer sign-off.

Totals are diagnostic controls, not a substitute for row-level matching. A matching grand total can hide offsetting duplicates and omissions.

## Cutover gates

Do not make PostgreSQL the authoritative finance write store until all of the following are true:

- Production host, durable storage, PostgreSQL target, and backup/restore process are verified.
- Consistent JSON, PostgreSQL, and relevant Firestore/file backups have been restored successfully in an isolated environment.
- All high-risk reconciliation exceptions have approved resolutions.
- Normalized tuition payment, proof review, and receipt records are designed with explicit constraints and relationships.
- A single authoritative write path is implemented; do not dual-write JSON and PostgreSQL as equal authorities.
- Transactional integration tests cover retries, concurrent requests, rollback, and separate database connections.
- Finance/Admin reviewers approve the reconciliation report and rollback plan.

Until those gates are met, retain the existing source of truth and treat the SQL tables as a mirror only.