# Tuition, Exam Payments, and Finance Reporting Audit

Date: 2026-12-20
Branch: `chatgpt/al-falah-review-fixes`

## Scope and safety

Static inspection of the tuition direct-payment and proof-review routes, Safinat exam-payment submission/review routes, finance overview and transaction endpoints, and SQL finance synchronization/read helpers. No live database or production records were accessed. No runtime code, schema, migration, or deployment was changed.

## Confirmed behavior

### Tuition payments

- `POST /api/finance/tuition-payments` records a tuition payment in the JSON store and creates one JSON income ledger row with reference `TUITION:<paymentId>`.
- `POST /api/finance/tuition-proofs/:id/review`, on approval, creates the tuition payment and a corresponding JSON income ledger row with the same canonical reference format. The proof itself is marked approved and linked to the payment.
- These routes save JSON; neither route directly invokes the normalized SQL tuition-payment service.
- The full SQL snapshot sync mirrors the JSON finance transaction rows into `finance_transactions` using immutable external IDs, and the SQL transaction insert verifies that a repeated ID has identical transaction fields.
- The current snapshot sync does not insert individual legacy JSON `studentTuitionPayments` into normalized SQL `tuition_payments`. The SQL reconciliation source therefore cannot see those legacy tuition payments unless separately backfilled or created through a future SQL-authoritative route.
- Finance overview's `tuitionApprovedEtb` sums JSON tuition payment records, while the transaction report sums SQL ledger rows. They are intentionally different source projections and may temporarily disagree when SQL ledger synchronization is incomplete.
- The overview's `tuitionPendingEtb` sums pending proof submissions, not received income. It should remain a pending/expected proof measure, not be included in collected income.

### Safinat exam payments

- `POST /api/study/payments` creates a pending exam-payment record in JSON and asynchronously mirrors that record to `finance_exam_payments`. Pending submissions do not create an income ledger row.
- `PATCH /api/study/payments/:id` changes a pending payment to approved/rejected. Approval creates a JSON income ledger row with reference `EXAM:<paymentId>`; rejection does not.
- Both submission and review routes save JSON first and launch SQL exam-payment mirroring asynchronously. They do not wait for the SQL mirror before returning success.
- The full SQL snapshot sync mirrors exam-payment records and finance transaction rows in separate sequential operations, not one encompassing transaction. A failure can leave an incomplete SQL mirror; callers should not infer full source/ledger parity from one successful row upsert.
- SQL exam-payment upsert inserts the initial payment details, then on conflict updates only status/reviewer fields. It does not verify that immutable identity, amount, or transaction reference match the existing row. This differs from the stricter immutable finance-ledger upsert.
- Exam-payment approval and its ledger entry are separate JSON writes followed by independent asynchronous SQL mirrors. A temporary or persistent mismatch can therefore exist between approved exam-payment totals and SQL cash-ledger income.
- Exam fee settings allow zero. A zero-value exam payment can be approved and the route creates a zero-value income ledger entry. Define an explicit zero-fee/zero-settlement policy so zero-value approvals are not mistaken for cash received.

### Finance overview and transaction report

- `GET /api/finance/overview` reads tuition payments and proofs from JSON even when payroll/exam data is read from SQL. Its approved tuition total is not computed from the SQL ledger.
- The overview's approved exam total is calculated from SQL exam-payment rows after successful snapshot sync/read, or falls back to JSON if the SQL snapshot path fails. It is a payment-status total, not a cash-ledger total.
- `GET /api/finance/transactions` returns SQL `finance_transactions` rows only. It does not separately add tuition/exam source records, so it avoids deliberate double-counting, but it can omit income if the corresponding ledger mirror is missing.
- Transaction date filters use inclusive `Africa/Addis_Ababa` business dates. The endpoint validates date strings as real calendar dates and rejects a reversed range.
- The overview's SQL finance read uses multiple independent Drizzle queries via `Promise.all`, not one explicit repeatable-read transaction. It is not guaranteed to be a single point-in-time snapshot across the tables.
- The SQL reconciliation endpoint does use one repeatable-read, read-only PostgreSQL transaction. Its normalized tuition source is explicitly limited to `tuition_payments` rows with `status='posted'` and `currency='ETB'`; it does not include the legacy JSON proof-review route's payment records. Exam and ledger rows are read from the same SQL snapshot.

## Integrity risks and required invariants

1. **Source-to-ledger completeness:** every approved tuition payment and approved exam payment should have exactly one linked income ledger event; pending/rejected payments should have none. Reconciliation should compare source IDs/references, exact integer cents, category/type, and amount.
2. **No duplicate counting:** overview source totals and ledger totals are separate views. A consolidated cashflow total must sum ledger rows only, with source records used for reconciliation—not add both together.
3. **Atomic approval:** approving a proof or exam payment should create/update the source status and immutable ledger event in one authoritative transaction, with idempotency and unique source reference.
4. **Immutable SQL exam identity:** an existing exam-payment ID must reject conflicting user, transaction reference, amount, and creation timestamp rather than silently accepting a changed source snapshot.
5. **Consistent report snapshot:** finance overview should read all SQL-backed tables from one database snapshot or clearly disclose that the numbers may represent slightly different read times.
6. **Zero-value policy:** explicitly define whether zero-fee exam approvals are allowed and how they appear in payment counts, receipts, reconciliation, and cashflow.
7. **Authority transition:** do not wire only one route to SQL or add a dual-write shortcut. A future cutover needs a dry-run legacy backfill, duplicate/reference quarantine, staging parity checks, idempotent SQL commands, a rollback plan, and explicit approval.

## Safe next steps

- Add read-only reconciliation for tuition and exam sources against `TUITION:<id>` and `EXAM:<id>` ledger references, including missing, duplicate, mismatched, and unavailable-source classifications.
- Add disposable PostgreSQL tests for exam-payment immutable identity conflicts, approval/source-to-ledger atomicity, duplicate approval retries, and zero-value policy.
- Move tuition and exam approvals to a single SQL-authoritative transactional command only as part of an approved authority transition.
- Keep the JSON-to-SQL snapshot sync out of any claim of transactional consistency until its partial-write and stale-snapshot behavior is resolved.

## Explicit exclusions

No production or live data was read or changed. No route, schema, migration, database record, deployment, or authority boundary was changed. This document records static code findings only.


## Reconciliation hardening follow-up — 2026-12-20

- The read-only reconciliation previously fell back to an approved exam payment's submission timestamp when its approval timestamp was missing. That could make a ledger row appear date-matched without valid approval evidence.
- Approved exam payments now require a non-empty reviewer identity and a valid review timestamp for date matching. Missing reviewer identity or review time yields `review_required`; submission time is not substituted.
- Approved exam payment amounts must be positive exact-cent ETB values. Zero, negative, and sub-cent source amounts are review-required and cannot be marked matched, even if a corresponding ledger row exists.
- Added unit tests for missing reviewer/time, zero/negative/sub-cent amounts, and proof that the approval timestamp—not submission time—is used for the business date.
- This is a pure read-only reconciliation change. It does not reject or alter legacy records, block payment approvals, or change cash ledger entries. The current SQL reconciliation input remains scoped to normalized posted ETB tuition records and does not imply legacy JSON tuition coverage.


### Reconciliation source validation follow-up — 2026-12-20

- Tuition source amounts now require a positive exact-cent ETB value. Zero, negative, and sub-cent values are review-required and cannot be marked matched.
- A source with an invalid or missing business date is review-required even when no ledger row exists; it is not mislabeled as a simple missing-ledger case.
- Duplicate source references without a ledger row remain classified as duplicate/review cases and are not additionally reported as missing-ledger, because the source identity is ambiguous.
- Added unit tests for zero/sub-cent tuition amounts, invalid source dates, and duplicate source references with no ledger row.
- These checks only classify reconciliation output. They do not change payment acceptance, source records, ledger records, or production behavior.


### Ledger category validation follow-up — 2026-12-20

- Reconciliation now verifies the canonical category as well as amount, transaction type, and business date: tuition = `Student tuition`, Safinat exam = `Safinat exam`, and payroll = `Payroll`.
- A linked transaction with the wrong category receives `category_mismatch` and cannot be classified as matched.
- The report UI displays expected and recorded categories so finance reviewers can identify the exact mismatch.
- Added a unit test covering category mismatch for tuition, exam, and payroll.
- This is a read-only reporting validation; no transaction category or financial record is rewritten.


### Duplicate ledger visibility follow-up — 2026-12-20

- When several ledger entries share one canonical source reference, the reconciliation detail now emits a separate row for every additional ledger entry rather than hiding all but the first.
- Duplicate ledger references with no matching source are each shown as duplicate orphan-ledger rows.
- For duplicate source identities, expected values are withheld on the additional ledger rows because a unique source cannot safely be selected.
- Added tests for duplicate linked ledger rows and duplicate orphan ledger rows.
- This is a read-only reporting change; no financial records are changed or deduplicated automatically.


## Exam payment SQL identity hardening

The SQL mirror now treats `external_id` as an immutable source identity. A repeated ID first performs an insert-if-absent, reads the stored row, and compares user ID, full name, phone, transaction reference, exact-cent amount, and original creation timestamp. A mismatch is rejected rather than silently retaining or overwriting conflicting source data. Only after identity verification are mutable review fields (status, reviewer note, reviewer ID, and review timestamp) synchronized.

This preserves legitimate approval/rejection updates and identical retries while preventing a reused payment ID from being rebound to a different student, receipt reference, amount, or submission time. The check is application-level and does not introduce a database migration. Unit tests cover identical retries, each immutable-field mismatch, and invalid monetary precision. The change has not been run against production data.
