# Current tuition route atomicity audit

## Scope

Static review of the current branch's tuition routes in server.ts. No endpoint was called, no database was connected, and no application behavior or production data was changed.

## Current routes reviewed

- POST /api/finance/tuition-payments
- POST /api/student/tuition-proofs
- GET /api/finance/tuition-proofs
- POST /api/finance/tuition-proofs/:id/review

## Confirmed behavior

### Direct Finance payment

The route validates an approved non-trial student, amount, YYYY-MM billing month, method, reference length, and paid date. It rejects an existing payment or pending proof for the same student/month. It scans existing payment references and finance transaction references for duplicates. It generates a receipt by scanning the JSON payment collection for the highest sequence for the payment year, adds a payment and a matching income transaction to the JSON snapshot, then calls saveDb().

### Student proof submission

The route validates student eligibility, amount, month, method, date, image MIME signature, and a 2 MB image limit. It rejects a same-month payment/pending proof and duplicate reference. It stores the proof as a base64 data URL in the JSON snapshot with pending status.

### Proof review

The route allows Finance/Admin/Owner, requires a pending proof, rechecks same-month payment and reference conflicts before approval, then changes the proof state. On approval it generates a receipt by scanning the JSON payment collection, inserts a tuition payment and a matching income transaction, and links the proof to the payment. On rejection it stores the reviewer, time, and note without creating a payment or income transaction. It then calls saveDb().

## Critical gaps to close before production cutover

1. **Concurrent receipt allocation:** direct payment and proof approval independently scan JSON records to generate the next receipt number. Concurrent requests can select the same next number.
2. **Concurrent duplicate checks:** same-month and reference checks are read-before-write checks against a JSON snapshot. Two requests can both pass before either saves.
3. **Cross-record atomicity:** payment, proof status/link, and income transaction are changed in one in-memory snapshot and saved as one JSON file, but this is not a database transaction or a cross-request lock. Multi-instance requests can overwrite each other's changes.
4. **Ledger linkage:** the finance ledger event uses a generated transaction ID and stores the stable text key TUITION:<payment-id> in the descriptive reference field. It is not a relational foreign key to the payment.
5. **No durable idempotency record:** there is no unique database-backed request key that returns the original result after a timeout/retry.
6. **Proof evidence storage:** proof images remain base64 in the general JSON snapshot rather than private object storage with explicit retention and access controls.
7. **Currency boundary:** current finance ledger amount field is ETB-specific. Do not accept foreign-currency tuition payments until the ledger and reporting model support currency and FX treatment end-to-end.

## Required implementation sequence

1. Confirm the production PostgreSQL connection, exact database/schema, backup, and restore rehearsal in an isolated environment.
2. Decide receipt-number uniqueness scope and confirm the canonical student identity mapping.
3. Create real relational tuition tables and a database-backed receipt counter in an additive migration. Keep test prototype tables separate; do not rename or apply test tables to production.
4. Implement one SQL transaction service using a single checked-out PostgreSQL client for payment, allocation, receipt, proof transition, and immutable ledger insert.
5. Add a unique idempotency table and stable ledger external IDs. A repeated key with the same payload returns the original result; a different payload conflicts.
6. Add database integration tests using independent connections for duplicate month, duplicate reference, receipt allocation, proof approval, allocation caps, rollback, and retries.
7. Backfill and reconcile current JSON payments, proofs, receipts, and ledger rows in staging without rewriting historical records.
8. Cut over the four routes together to one authoritative database write path. Do not leave JSON and SQL as competing authorities.
9. Keep the current JSON snapshot read-only for a defined rollback window; obtain Finance/Admin sign-off before retiring it.

## Explicit non-actions

- No production database was accessed or changed.
- No SQL migration was applied.
- No payment, proof, receipt, or ledger record was modified.
- No route was switched to PostgreSQL.
- No payment gateway or foreign currency feature was enabled.
- No deployment or merge was performed.
