# Normalized tuition payment schema proposal

## Status

Design proposal only. This document does not create tables, alter the live database, change application write paths, or migrate existing payment records.

## Current model and gap

The application currently keeps individual tuition payments in the JSON collections studentTuitionPayments and studentTuitionProofs. PostgreSQL finance_tuition_records is a student-level summary, not an individual payment ledger. finance_transactions stores general ledger rows keyed by external_id, but it does not preserve a relational foreign key to a tuition payment or proof.

Consequently, a tuition payment, receipt number, proof approval, and income ledger row cannot yet be committed atomically in PostgreSQL. Adding a unique index to the current summary table would not solve this relationship gap.

## Proposed tables

### tuition_payments

One immutable business record per accepted tuition payment.

- id: text primary key; preserve the existing stable payment ID during backfill.
- student_id: text, required; reference the authoritative student identity when the student table is relationally available.
- student_name_snapshot and student_phone_snapshot: text; historical display snapshots only, not identity keys.
- covered_month: char(7), required, validated as YYYY-MM.
- amount: numeric(14,2), required and greater than zero.
- currency: char(3), required; default ETB for current records. Do not reinterpret historical amounts as another currency.
- payment_method: controlled text value matching the existing supported methods.
- reference: nullable descriptive provider/bank reference; not globally unique by itself.
- receipt_no: required; uniqueness scope must be explicitly chosen after inspecting existing receipt formats and organizational boundaries.
- paid_at: timestamptz, required.
- received_by: text, required.
- created_at: timestamptz, required.
- source_proof_id: nullable text; unique when present if the business rule remains one approved proof per resulting payment.
- ledger_transaction_id: nullable text during staged migration, then required for newly posted payments; unique when present and linked to finance_transactions.external_id or a dedicated ledger primary key.

Recommended constraints: positive amount; valid month format; stable primary key; one payment per student and covered month only if confirmed as a strict business rule with approved exception handling; unique receipt number within its confirmed scope; unique source proof link; unique ledger link.

### tuition_payment_proofs

One submitted evidence record per proof submission.

- id: text primary key; preserve existing proof ID.
- student_id: text, required.
- amount: numeric(14,2), required and greater than zero.
- currency: char(3), default ETB.
- covered_month: char(7), required.
- payment_method: controlled text value.
- reference: nullable descriptive reference; do not globally unique it without provider/channel scope.
- paid_at: timestamptz, required.
- evidence_object_key: nullable text for a private object-storage key. Do not put base64 image payloads in general finance rows.
- status: pending, approved, or rejected, enforced by a check constraint.
- review_note: nullable text.
- reviewed_by and reviewed_at: nullable until review.
- payment_id: nullable foreign key to tuition_payments.id; required when approved, null when pending or rejected.
- created_at: timestamptz, required.

Use conditional state transitions so only pending proofs can be approved or rejected. Approval, payment creation, receipt allocation, ledger posting, and proof linking must share one database transaction.

### receipt_sequences

Receipt numbers should be allocated by a database-backed sequence or counter, not by counting the current JSON snapshot.

Before choosing the key, confirm whether receipts are unique per organization, branch, financial year, or globally. Store the scope key and next sequence value. Allocate and increment it under a row lock in the same transaction as the payment. Never reuse a receipt number after a rolled-back or committed allocation unless the allocation itself rolled back.

## Atomic write boundaries

### Direct tuition payment

Within one PostgreSQL transaction:

1. Validate the idempotency key and normalized request payload.
2. Verify the student and covered month business rules.
3. Allocate the next receipt number under lock.
4. Insert tuition_payments.
5. Insert the corresponding income row in finance_transactions with a stable source key such as TUITION:<payment-id>.
6. Link the tuition payment to that ledger row.
7. Store the idempotency result.
8. Commit; return the same receipt and payment on an identical retry.

### Proof approval

Within one PostgreSQL transaction:

1. Conditionally update the proof only where status = pending; if no row changes, return the current state without creating another payment.
2. Check student/month and reference conflicts under the applicable business rules.
3. Allocate the receipt number under lock.
4. Insert one tuition payment linked to the proof.
5. Insert one immutable income ledger event.
6. Link proof to payment and ledger; set reviewer and review timestamp.
7. Commit all changes together.

### Reversals

Posted tuition payments and ledger entries must not be silently edited or deleted. Corrections should use explicit reversal/refund events linked to the original payment and ledger event, with actor, reason, amount, currency, and timestamp.

## Idempotency and concurrency

- Store an idempotency key with a unique constraint and a hash of the normalized request payload.
- Same key and same payload returns the original committed result.
- Same key and different payload returns a conflict.
- Use unique stable source-event keys for ledger postings.
- Use row locks or conditional updates for proof approval and receipt allocation.
- Use unique constraints as the final concurrency guard; a prior SELECT check alone is insufficient.
- Exercise concurrent requests through independent database connections and separate application instances.

## Safe migration sequence

1. Confirm actual PostgreSQL connection, schema, backup, and restore in an isolated environment.
2. Inventory current JSON payment, proof, receipt, and ledger records; preserve original IDs and raw exports.
3. Confirm receipt-number scope and whether duplicate student/month payments have legitimate exceptions.
4. Add the new tables and nullable relationship columns through additive migrations only.
5. Backfill into staging tables or a disposable database; do not write to production during design validation.
6. Reconcile row counts, amounts, receipt numbers, proof states, and ledger relationships against the runbook.
7. Build transactional service functions and integration tests before changing any production route.
8. Select one authoritative write store and plan a controlled cutover with rollback. Do not dual-write JSON and PostgreSQL as equal authorities.
9. Keep the original JSON snapshot read-only and retained until Finance/Admin sign-off and restore verification.

## Decisions required before implementation

- Confirm the legal/operational receipt uniqueness scope and numbering format.
- Confirm whether a student may ever have more than one tuition payment for the same month, including partial payments or corrections.
- Confirm whether one proof can cover multiple months or multiple payments; the current model appears to represent one covered month per proof.
- Confirm the canonical student identity source and whether a relational student table exists in the target database.
- Confirm private evidence storage and retention requirements.
- Confirm who may approve, reverse, refund, and reissue receipts, and what audit trail is required.

Until these decisions and the migration gates are approved, keep this as a design specification and do not apply schema changes to production.