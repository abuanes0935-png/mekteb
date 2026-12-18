# Transactional Payroll Payment Proposal

## Status and scope

This is a design proposal only. It does not create tables, alter routes, run migrations, or change production data. The current application persists its primary business state in a JSON snapshot and mirrors finance records into PostgreSQL. A safe transactional payroll implementation must first establish one authoritative write path; a SQL transaction cannot make a JSON-file write and several SQL writes atomic together.

## Current model observed

The current payroll run contains:
- `id`, `month`, and status: `prepared | approved | paid`;
- preparer and preparation timestamp;
- optional approver and approval timestamp;
- optional payer and payment timestamp;
- a snapshot of payroll lines.

Each line currently stores `user_id`, `base`, `bonuses`, `deductions`, `net`, `paid`, and optional `paid_at`.

The current PostgreSQL mirror stores one row per payroll month in `finance_payroll_runs`; payroll lines are serialized into `lines_json`. The general finance ledger is separately stored in `finance_transactions`, with a unique `external_id`. The current pay route changes the JSON payroll status and lines, adds an expense ledger entry identified by the descriptive reference `PAYROLL:<run-id>`, saves the JSON snapshot, and starts the SQL payroll-run mirror update asynchronously.

## Risks to resolve before implementation

1. **Concurrent payment:** two requests can both read an approved run before either saves it. Both can attempt to mark the run paid.
2. **Cross-store partial completion:** JSON save, payroll mirror update, and ledger insert are not one atomic transaction. A failure between them can leave inconsistent representations.
3. **Reference is not an idempotency key:** the descriptive ledger reference is not a sufficient concurrency guard by itself. A stable, unique source key must be enforced in the authoritative database.
4. **Mutable payroll snapshot:** the payroll lines are stored as JSON in the mirror. The system needs a frozen, reviewable snapshot of the exact amounts approved for payment.
5. **Money arithmetic:** the current payroll preparation logic sums JavaScript numbers and rounds the final total. Decimal currency calculations should not rely on binary floating-point arithmetic.
6. **Payment evidence:** the system should record the approved run total and confirm that each payroll line is fully settled when the single full payroll payment is recorded.

## Proposed authoritative records

The following are proposed logical records; names and exact columns must be confirmed against the chosen database design.

### Payroll run

Keep a stable run ID and unique payroll period. Store the status, preparer, approver, payer, timestamps, and a version number. The approved run must refer to an immutable snapshot of its lines and totals.

### Payroll line snapshot

Store one immutable line per staff member and run, containing:
- staff account ID and a safe display-name snapshot;
- base salary, bonuses, deductions, and net amount;
- currency code (ETB by default);
- source salary/adjustment identifiers where available;
- whether the line is unpaid or fully paid. Partial settlement is not supported.

A later salary or adjustment change must not silently rewrite a run that has already been approved. Corrections should create a new prepared run or an explicitly audited amendment before approval.

### Payroll payment event

Record each actual disbursement, rather than relying only on the run status. Suggested fields:
- stable payment ID and payroll run/line ID;
- amount and ISO currency code;
- payment channel and a non-sensitive external reference;
- paid-at timestamp, payer identity, and creation timestamp;
- idempotency key and request-payload hash;
- reversal link and reason, when applicable.

The academy has confirmed that payroll is paid in one full payment, not in installments. The event must therefore cover the complete approved payroll total; partial payment requests must be rejected.

### Finance ledger event

Create an immutable expense event linked to its originating payroll payment or approved run. Use a stable source identifier such as a payroll-payment ID, enforced by a database uniqueness constraint. Keep the human-readable reference as descriptive/reconciliation data, not as the sole duplicate-prevention mechanism.

### Audit history

Record who prepared, approved, paid, reversed, or amended a run; what changed; when; and the reason. Do not overwrite the original approval or payment event when correcting an error.

## Required state transitions

- `prepared -> approved`: only an authorized approver may approve the currently prepared run. The approved line snapshot and total become frozen.
- `approved -> paid`: only an authorized Finance payer may record a payment. The state change and corresponding payment/ledger records must commit together.
- `paid`: terminal for the original run. A correction, reversal, or refund is represented by a new linked event, not by moving the original run back to an earlier state.
- Re-preparation is permitted only while the run is still prepared. Recalculate from current salary and adjustment records, then replace the prepared snapshot as one controlled operation.

## Atomic payment workflow

Once PostgreSQL (or another transactional database) is selected as the authoritative finance store:

1. Require an idempotency key for each payment request and validate the payload.
2. Start a database transaction.
3. Lock the payroll run row (or use a conditional update with a version/status predicate).
4. Confirm that the run is approved and that the payment amount exactly equals the complete approved payroll total; reject partial or excess amounts.
5. Insert the payment event using a unique idempotency key and stable source ID.
6. Insert the matching immutable finance expense event using a unique source key.
7. Update paid amounts/status and audit metadata.
8. Persist the idempotent response and commit.

If any step fails, roll back all database changes. A retry with the same key and same payload returns the original result. Reusing the key with a different payload returns a conflict. Concurrent attempts must result in one accepted posting, not two.

## Money and currency rules

- Use exact decimal arithmetic in application code and `NUMERIC(14,2)` (or a currency-aware precision model) in the database.
- Store an ISO 4217 currency code on every payment and ledger event. ETB remains the default/base currency unless the academy explicitly changes it.
- If future payroll is paid in another currency, store the original amount/currency and any conversion rate, rate timestamp, and ETB reporting amount separately. Never silently reinterpret an ETB amount as another currency.
- Validate that line totals equal the run total and that paid plus outstanding amounts reconcile to the approved net amount.

## Migration and rollout gates

1. Confirm the authoritative database and whether PostgreSQL is available for all payroll writes.
2. Confirm whether payroll is always paid in full or may be paid in installments.
3. Confirm whether the system needs one payment record per employee, one aggregate bank transfer, or both.
4. Define allowed payment methods, currencies, reference privacy, and reversal/refund permissions.
5. Add new tables and constraints additively; do not remove or rewrite the existing JSON data.
6. Back up JSON, PostgreSQL, and any linked evidence before a controlled migration.
7. Backfill a sample and reconcile run counts, line counts, totals, statuses, and ledger links.
8. Test retries, concurrent Finance users, rollback, partial payments, reversals, and recovery from a failed mirror/sync.
9. Run a staged read-only comparison, then obtain explicit approval before switching writes.
10. Retain a tested rollback path and keep the old data until post-migration reconciliation is signed off.

## Acceptance tests

- Two Finance users attempt to pay the same approved run simultaneously: no duplicate payment or expense is created.
- A client retries after a timeout with the same idempotency key: the original payment is returned.
- Same idempotency key with different amount or currency: request is rejected.
- Failure after payment insertion but before ledger insertion: the entire transaction rolls back.
- Any payment smaller or larger than the approved total is rejected; the payroll run is settled only by the complete payment.
- Reversal: original payment and ledger event remain unchanged; linked reversing events reconcile.
- A salary/adjustment change after approval does not change the approved payroll snapshot.
- Decimal values reconcile exactly to two decimal places for ETB.
- Audit records identify the actor and timestamp for every transition.

## Decisions required before implementation

1. Are staff salaries always paid in full at once, or should partial payments be supported?
2. Is payroll disbursed individually to staff, as one aggregate transfer, or both?
3. Should payroll payments remain ETB-only initially, while the wider finance ledger supports multiple currencies?
4. Which database will be authoritative for finance writes: PostgreSQL, or the existing JSON store during a transitional period?

Until these decisions and the authoritative write path are confirmed, this proposal should remain design-only.