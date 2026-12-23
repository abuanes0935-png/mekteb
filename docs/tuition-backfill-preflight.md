# Legacy tuition backfill preflight

## Purpose and safety boundary

`buildTuitionBackfillPreflight` is a deterministic, pure mapper for legacy JSON `StudentTuitionPayment` records. It does not open a database connection, issue SQL, write files, or mutate its input. Its report always declares `writes_performed: 0`.

Run its isolated test with:

```sh
npm run test:tuition-backfill-preflight
```

The mapper is a preflight contract, not an executable import script. It does not apply migration 0004 and does not establish SQL as the active source of truth.

## Mapping contract

| Legacy field | Normalized SQL target |
| --- | --- |
| `id` | `tuition_payments.id` (preserved exactly) |
| `student_id` | `student_id` (preserved exactly; no name/phone matching) |
| `amount_etb` | `amount` (ETB, exact cents only) |
| `payment_method` | `payment_method` |
| `reference` | `provider_reference` (trimmed; never used as the canonical ledger reference) |
| `receipt_no` | `receipt_number` (preserved exactly) |
| `paid_at` | `paid_at` (ISO-normalized) |
| `received_by` | `received_by` |
| `created_at` | `created_at` (ISO-normalized) |

The normalized row's `idempotency_key` is deterministically set to `legacy-tuition:<id>` to satisfy the SQL unique non-null constraint. The legacy shape does not identify a provider separately, so `provider` remains null rather than being guessed from payment method.

## Quarantine rules

Rows are blocked for missing/invalid IDs, student IDs, amount, method, receipt, timestamps, or receiving actor. The mapper also blocks every row in a duplicate set for payment ID, receipt number, student + covered month, or non-empty external provider reference (case-insensitive comparison). It uses integer cents for the eligible total and rejects non-cent precision or values outside the SQL `NUMERIC(18,2)` range.

Student/month duplicates are deliberately quarantined because the current normalized monthly charge model has a unique student/period charge and the existing business rule is one payment per student/month. Finance must resolve those records; the mapper does not select a winner.

## Explicit limitations

- The SQL payment schema has no `student_name`, `student_phone`, or `covered_month` columns. Those values are not silently added to the candidate row. A separate student master / charge reconciliation must verify the student and monthly charge before any import.
- The mapper does not create `tuition_charges` or `tuition_payment_allocations`. Charge amounts, charge creator, paid/partial status, and allocation policy require independent verified source data and Finance approval.
- Legacy proof records are counted as `proof_count_not_mapped` only. Their embedded `image_data_url` cannot safely become SQL `private_file_key` without a separately designed private-object-storage migration. Pending/approved/rejected proof state and proof-to-payment linkage need a distinct preflight and reconciliation.
- The mapper does not reconcile canonical `TUITION:<id>` ledger entries. Before a future import, compare all candidate IDs and amounts against the ledger and verify that each payment has exactly one correct income entry.
- No inserts, updates, migrations, route switches, production reads, or production writes are part of this work.

## Required gates before any future import

1. Take and verify a restorable backup; rehearse only against a staging copy.
2. Resolve all blocked rows and independently verify student IDs, covered periods, receipt uniqueness, provider-reference scope, and ledger linkage.
3. Design charge/allocation handling and private proof-image migration separately; do not fabricate charge or storage identities.
4. Reconcile source count, candidate count, blocked count, exact ETB totals, and ledger totals in staging.
5. Obtain Finance sign-off and a separately approved cutover/rollback plan before introducing any SQL write path.
