# Tuition payment atomic posting design

## Status and safety boundary

This is an implementation design for the test-only tuition schema. It does not change application routes, create database tables, run SQL, or touch production data. The current application still uses JSON collections as the primary source for individual tuition payments and proofs; PostgreSQL finance tables are a mirror/summary. Do not switch a live write path until the database is verified and a controlled migration is approved.

## Required invariant

A posted tuition payment, its allocation(s), receipt number, proof approval (when applicable), and income ledger entry must either all commit or all roll back. There must never be a committed payment without its corresponding ledger event, or an approved proof without its payment.

The ledger remains immutable. A retry with the same stable event ID and identical data is harmless; a retry with conflicting data must fail.

## Transaction boundary

The future service should use one checked-out PostgreSQL connection for the entire operation. With node-postgres, use the same client for BEGIN, every query, COMMIT/ROLLBACK, and finally release it. Do not mix Drizzle calls using unrelated pooled connections inside the transaction.

### Direct payment posting

1. Begin a transaction.
2. Claim the idempotency key in a dedicated idempotency table with a unique constraint and normalized request hash. If it already exists:
   - same hash and completed result: return the original payment/receipt;
   - different hash: return a conflict;
   - in-progress request: wait/retry according to the service policy.
3. Lock the relevant charge row(s) using SELECT ... FOR UPDATE. Lock multiple charge rows in ascending stable ID order to avoid deadlocks.
4. Validate the student, charge status, currency, and outstanding amount.
5. Allocate a receipt number by locking the matching receipt-sequence row using SELECT ... FOR UPDATE, incrementing it, and retaining the assigned number in the transaction.
6. Insert the payment row with its stable ID, idempotency key, receipt number, amount, currency, method, and actor.
7. Insert allocation rows. For each charge, calculate the already allocated total while holding its row lock. Reject if the new allocation would exceed the charge amount after adjustments. Also reject if total allocations for this payment would exceed the payment amount.
8. Insert one income row into finance_transactions with external_id = 'TUITION:' || payment_id and the exact same amount/currency interpretation. The current general ledger table is ETB-only (amount_etb); therefore only ETB postings are allowed until a separately designed multi-currency ledger exists.
9. Verify that an existing external_id, if encountered, has identical immutable fields. Never update an existing posted ledger row to make it match.
10. Mark the idempotency record completed with the resulting payment ID and receipt number.
11. Commit. On any error, roll back every write and release the connection.

## Proof approval

1. Begin a transaction.
2. Lock the proof row and require status = 'pending'.
3. Validate reviewer authorization in the application layer and validate the proof's student, month, amount, method, and reference.
4. Run the same payment posting steps above using the proof ID as a unique source link.
5. Update the proof to approved, set reviewer and reviewed timestamp, and link the newly created payment.
6. Commit all changes together.

If two reviewers approve simultaneously, the row lock/conditional state transition ensures only one can create a payment. A second request should return the already-decided state and must not create another receipt or ledger entry.

## Allocation correctness

The prototype's ordinary CHECK constraints cannot compare totals across rows. Enforce both conditions inside the transaction while holding locks:

- SUM(allocation amounts for a payment) <= payment.amount.
- SUM(allocation amounts for a charge) <= charge.amount_due + approved positive adjustments - approved reductions, according to the agreed adjustment sign convention.

Do not trust a pre-transaction SELECT. The check and insert must be protected by the same row locks and transaction. Add database triggers only if their concurrency behavior is separately proven; the transaction service plus unique constraints should remain the primary invariant.

## Reversal and correction

Never delete or edit a posted payment or its ledger row. A reversal/refund is a new, separately identified event linked to the original payment, with amount, currency, reason, actor, approval, and timestamp. Define partial refund and receipt-void policy before implementing it. Receipt numbers should not be reused after a committed posting.

## Integration test matrix

Run only against a disposable PostgreSQL database created for tests:

- Successful direct payment creates exactly one payment, allocation, receipt, and ledger row.
- Forced failure after payment insert rolls back payment, receipt allocation, allocations, and ledger.
- Same idempotency key and same payload returns the same receipt and creates no duplicates.
- Same idempotency key with a different payload is rejected.
- Two simultaneous requests cannot over-allocate the same charge.
- Two simultaneous requests cannot allocate more than the same payment amount.
- Two simultaneous receipt requests receive distinct receipt numbers.
- Two simultaneous approvals of one proof create at most one payment and one ledger row.
- An existing ledger external ID with different immutable data fails without mutation.
- A pending or rejected proof cannot be treated as a posted payment.
- Reversal creates a new linked event and preserves original records.

Tests must use separate database connections (and preferably separate service instances) to exercise real concurrency. Unit tests or a process-local mutex do not prove database concurrency safety.

## Cutover gates

Before changing live routes:
- Verify PostgreSQL host, schema, backups, and a successful restore rehearsal.
- Confirm the canonical student identity and receipt numbering scope.
- Reconcile existing JSON payments/proofs/receipts against finance ledger rows.
- Implement transactional posting and integration tests against staging.
- Choose one authoritative write store; do not maintain two equally authoritative JSON and SQL write paths.
- Obtain Finance/Admin approval and define rollback and evidence-retention procedures.

No production migration, deployment, or payment gateway integration is authorized by this design.
