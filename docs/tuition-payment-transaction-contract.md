# Tuition payment transaction contract

## Purpose and status

This document defines the application-service contract required before tuition payment routes are moved from the JSON snapshot to PostgreSQL. It is a design specification only: it does not change routes, write data, apply migrations, or enable payment processing.


## Existing JSON-route behavior and cutover gap (verified 2026-12-18)

The currently active application route is still the legacy JSON implementation. It currently:
- permits only one direct tuition payment per student and covered month;
- blocks a second payment when a proof for that student/month is pending;
- checks duplicate provider/reference values by scanning the JSON payment, proof, and finance-transaction collections;
- creates receipt numbers using the `ALF-TUI-<year>-<sequence>` format by scanning JSON payments;
- writes the tuition payment and income ledger entry to the JSON snapshot before returning success.

These checks are not concurrency-safe across multiple server processes. The route has not been switched to the normalized PostgreSQL tables.

The normalized schema is more flexible than the legacy route: allocations can represent multiple payments against a charge and a payment can be allocated across charges. Do not silently change the user-visible installment policy during cutover. Finance must confirm whether partial installments, multiple payments per month, and one proof covering multiple months are allowed. Until that confirmation, the legacy single-payment-per-month behavior is a compatibility constraint, not proof that the business policy requires it.

The migration also contains both a per-payment `idempotency_key` and a general `finance_idempotency_keys.operation_key`. The eventual service must define one canonical key strategy and ensure both mechanisms cannot diverge or permit duplicate payment creation.

The legacy receipt prefix is known from code, but the receipt sequence scope and reset policy still require Finance confirmation before the SQL sequence is used. A calendar-year scope is implied by the existing format; it is not authorization to change historical numbering or issue numbers differently.

The current proof route stores image data in the JSON snapshot. The normalized schema expects a private object-storage key. Do not migrate or approve proofs until a private storage provider, upload limits, access control, retention, and legacy proof migration strategy are implemented and tested.

## Required transaction boundary

Every accepted tuition payment must be committed as one database transaction containing:

1. the idempotency-key claim;
2. a row-locked check that the student/month charge is still payable under the approved installment policy;
3. a row-locked receipt sequence increment in the confirmed receipt scope;
4. the tuition payment row;
5. one or more payment-to-charge allocations whose sum equals the payment amount;
6. the matching income ledger row with a stable external ID;
7. the proof status/link update when the payment originated from an approved proof;
8. an audit event recording actor, action, timestamp, and relevant record IDs.

Any failure must roll back every item. No route may report success before COMMIT succeeds.

## Idempotency

- Require a client-generated idempotency key for every payment-creation request and proof-approval command.
- Scope the key by operation and authenticated account/tenant; store a canonical request hash.
- Same key + same request hash returns the original committed result.
- Same key + different request hash returns a conflict; it must never create a second payment.
- A failed transaction must not leave a completed idempotency record. Retry behavior must be deterministic.
- Keep database uniqueness as the final concurrency guard; in-memory maps or process locks are not sufficient.

## Duplicate and allocation protection

- Lock the relevant tuition charge rows before validating available balance.
- Enforce positive amounts and currency consistency in the database.
- Verify allocation totals equal the payment amount before commit.
- Prevent allocations from exceeding the outstanding charge balance while holding the necessary row locks.
- Do not assume one payment per student/month until Finance confirms whether installments and split payments are allowed.
- If one proof can cover multiple months, represent each month through a separate allocation; do not infer the split.

## Receipt numbering

- Use the database sequence table inside the same transaction as payment creation.
- Confirm whether sequence scope is academy-wide, fiscal-year, or branch/year before implementation.
- Preserve the approved receipt format and historical receipt values. Never calculate a new receipt number by scanning JSON or the payment table.
- A rolled-back transaction must not leave a committed payment or ledger row. Sequence gaps are acceptable only if Finance explicitly approves that policy.

## Proof approval

- Lock the proof row and verify it is still pending.
- Verify the proof has not already been linked to a payment.
- Create payment, allocations, receipt, ledger entry, proof link/status, and audit event in the same transaction.
- Rejection changes proof review state and audit history only; it creates no payment, receipt, allocation, or income ledger row.
- Store proof bytes in private object storage, not in the general application JSON or public web paths. Database records should retain an opaque object key and integrity metadata.

## Ledger and audit invariants

- Each committed tuition payment has exactly one matching tuition income ledger entry, identified by a stable unique external ID such as `TUITION:<payment-id>`.
- A retry must not duplicate the ledger entry.
- Posted financial records must not be silently overwritten. Corrections use an approved reversal/adjustment workflow that preserves the original record.
- Store monetary values as exact decimal/numeric values; do not use floating-point arithmetic for currency.
- Keep ETB as the current supported currency. Do not accept foreign-currency settlement until charge, payment, allocation, ledger, exchange-rate source, and reporting behavior are designed and tested end-to-end.

## Audit storage foundation (added 2026-12-18)

Migration `0005_tuition_payment_audit_events.sql` adds an append-only audit-event table linked optionally to the payment and proof records. It records the authenticated actor ID, a constrained action, entity type/ID, related record IDs, JSON metadata, and database timestamp. Database triggers reject UPDATE, DELETE, and TRUNCATE so corrections must be represented as additional events.

This is schema foundation only. No current route writes to this table, the migration has not been applied, and audit completeness is not yet achieved. The future transaction service must insert the audit event using the same checked-out PostgreSQL client and transaction as the payment, allocation, proof, and ledger writes. Metadata must not contain proof image bytes, credentials, or unnecessary student contact details.

## API behavior

- Validate authentication, role permission, request schema, student eligibility, charge state, date, payment method, and amount before attempting the transaction.
- Return a stable payment ID, receipt number, and committed status only after successful commit.
- Return a conflict for stale proof state, duplicate payment conditions, reused idempotency keys with different payloads, or insufficient remaining charge balance.
- Return a retryable server error for transient database failures; never fall back to JSON writes after a database transaction fails.
- Do not expose proof object keys or private evidence URLs to unauthorized users.
- Record actor identity from the authenticated session, not from a client-supplied actor field.

## Required tests before route cutover

Run against a disposable PostgreSQL database with at least two independent connections:

1. identical simultaneous requests with the same idempotency key create one payment and return the same result;
2. simultaneous requests with different keys against the same charge cannot over-allocate;
3. simultaneous receipt creation produces unique receipt numbers within the confirmed scope;
4. two Finance reviewers approving the same proof produce one payment only;
5. rejection creates no payment or ledger row;
6. forced failure after each write step rolls back all transaction rows;
7. same idempotency key with a changed payload returns conflict;
8. duplicate external ledger ID with identical content is idempotent; mismatched content is rejected;
9. allocations exactly equal payment amount and cannot exceed charge balance;
10. audit records identify the authenticated actor and committed action.

Also test backup restore, legacy-data reconciliation, and a controlled rollback rehearsal before production cutover.

## Explicit blockers

Do not connect these services to live routes until all are complete:

- Finance confirms receipt-number scope and format;
- Finance confirms installment, split-payment, and multi-month proof rules;
- canonical student IDs are mapped and verified;
- private proof storage, access, and retention are implemented;
- disposable PostgreSQL migration, smoke tests, and multi-connection tests pass;
- backup/restore and JSON-to-SQL reconciliation are signed off;
- Finance and technical owners approve the cutover and rollback plan.

## Charge creation and legacy fee source (verified 2026-12-18)

The current application model does not yet provide a reliable historical monthly-charge source for backfill:

- A course may define `monthly_fee_etb`; student registration reads the selected course's current monthly fee, falling back to 1,500 ETB when the course has no configured fee.
- Registration calculates `fee_amount_etb` as that monthly fee multiplied by the number of prepaid months. The student record also stores `paid_months`, but it does not store an immutable per-month fee schedule or a fee snapshot for each billing period.
- The course's monthly fee can be changed later. Reading the current course fee therefore cannot prove what a student owed in a historical month.
- The normalized `tuition_charges` table requires a fixed `amount_due` per student and billing period. Do not populate historical charges by multiplying current course fees, dividing `fee_amount_etb`, or assuming the 1,500 ETB fallback was always applicable.
- Before charge backfill, reconcile each student's enrollment terms, course-fee history, approved discounts/scholarships, start month, prepaid months, and recorded payments. Preserve the verified amount and its evidence for each month; route unresolved cases to Finance review.
- For new enrollments, the application should snapshot the agreed monthly fee and effective date at approval/enrollment, then create future monthly charges from that immutable agreement. This requires an approved business rule and data model change; it is not implemented by this migration.

This is an additional cutover blocker. The normalized tables remain schema-only, and no charges or payments have been created in PostgreSQL.

## Pure allocation validation foundation (added 2026-12-18)

The shared helper `src/shared/tuitionPaymentValidation.ts` validates the request shape before a future database transaction:
- parses ETB amounts from canonical decimal strings into integer cents using `bigint`, avoiding floating-point arithmetic;
- rejects zero, negative, exponent notation, more than two decimal places, and values beyond the `NUMERIC(18,2)` range;
- requires 1–100 allocations, valid nonblank charge IDs, and no repeated charge ID;
- requires the allocation sum to equal the payment amount exactly.

Automated unit tests cover these rules and are included in CI. This helper does not read the database and cannot establish charge ownership, current outstanding balance, installment eligibility, proof state, or receipt scope. Those checks must still run under row locks in the same PostgreSQL transaction. The helper is not connected to any live route and does not enable normalized tuition payments.

## Database-enforced student ownership (added 2026-12-18)

Migration `0006_tuition_student_ownership_constraints.sql` adds composite foreign keys so a payment allocation cannot link a payment from one student to a charge belonging to another student. The same ownership rule is enforced for a proof's approved payment and for a charge adjustment. Allocation rows carry the student ID, backfilled from their payment before the constraints are installed; the migration aborts if existing allocation references are missing or inconsistent.

The Drizzle schema mirrors these composite relationships. This protects relational ownership even if an application code path omits a student-match check. It does not replace transaction-level checks for outstanding balances, allocation totals, charge status, idempotency, or receipt sequencing. The migration is not applied to any database and must be included in the reviewed staging migration sequence before normalized tuition tables are used.

## Canonical idempotency strategy (design decision, 2026-12-18)

Use `finance_idempotency_keys` as the single authoritative idempotency claim and response-replay record. Do not create a second independent claim in `tuition_payments`.

- Build a namespaced `operation_key` on the server. For a direct payment, include the operation name, student ID, and validated client idempotency token (for example, `tuition-payment:<student-id>:<client-token>`). Never trust a client-supplied student or actor identity without checking it against the authenticated request and selected student record.
- Store a SHA-256 hash of a canonicalized request payload in `request_hash`. Include every field that changes the financial meaning: student, amount, currency, payment method, provider/reference, paid date, and the exact allocation list sorted by charge ID. Exclude transport-only fields and volatile timestamps.
- Claim the operation key with INSERT ... ON CONFLICT DO NOTHING, then SELECT the row FOR UPDATE. If the stored hash differs, return a conflict. If `completed_at` and `response_json` are present, return the stored response without creating any new financial rows. If the claim exists but is incomplete, continue only while holding its row lock in the same transaction; an abandoned/incomplete claim must not be committed independently of the payment transaction.
- Insert the payment, allocations, matching finance ledger row, and audit event, then write the exact replayable response and set `completed_at` before committing. All writes use the same checked-out PostgreSQL client. A rollback removes the claim and every financial write together.
- Keep `tuition_payments.idempotency_key` as a unique mirror of the same canonical `operation_key` for payment-level traceability and as a final duplicate guard. It is not a second idempotency store and must never be independently generated. For proof approval, use a deterministic operation key based on the proof ID so two reviewers cannot create separate payments; lock the proof row as an additional guard.
- Do not expire or delete completed keys while clients may still retry. Any retention policy requires an explicit Finance/technical decision and a proof that duplicate posting remains impossible after expiry.

This resolves the earlier ambiguity in the design contract only. No service implementation, route cutover, or database migration has been performed by this documentation change.


## Transaction-scoped immutable ledger posting helper (added 2026-12-18)

The helper `src/db/financeTransactionPosting.ts` provides `insertOrVerifyFinanceTransaction(client, transaction)` for a future tuition-payment service. It accepts the already checked-out PostgreSQL `PoolClient`, inserts by the unique `external_id` with `ON CONFLICT DO NOTHING`, then reads the row back on that same connection and compares every immutable ledger field. Identical retries are accepted; reuse of an external ID with different data is rejected. Amount comparison is performed in integer cents, and the helper neither opens a connection nor commits a transaction.

Unit tests cover the insert/query contract, identical retries, immutable-data conflicts, invalid precision, and missing-row verification. CI runs these tests. This is a reusable transaction primitive only: no tuition service or live route calls it yet, and it does not replace the required multi-connection PostgreSQL integration tests.


## Transaction-scoped receipt sequence primitive (added 2026-12-18)

`src/db/financeReceiptSequence.ts` adds an atomic PostgreSQL counter operation using the caller's existing `PoolClient`. It uses one INSERT ... ON CONFLICT DO UPDATE ... RETURNING statement and returns the BIGINT as a decimal string to avoid JavaScript precision loss. The caller must execute it inside the same transaction as payment creation; this helper never opens a connection or commits.

The helper accepts an explicit scope key and deliberately does not choose whether the sequence is academy-wide, yearly, or branch/year. Finance must approve that policy before any payment route uses it. Unit tests cover exact BIGINT string handling, invalid scope rejection, and missing/malformed database results. The helper is not yet wired into a route, and no migration has been applied.
