# Tuition proof, receipt, and finance-ledger linkage review

## Scope and status

Static source review of direct tuition payment entry, student payment-proof submission, Finance proof approval, student tuition history, and printed receipts. No production data, application logic, database schema, or deployment was changed.

## Confirmed flow

### Direct Finance entry
- Finance/Admin/Owner can record a tuition payment for an approved regular student.
- The record includes amount, covered month, payment method, optional external reference, payment date, receipt number, and receiving staff member.
- The same request creates a tuition payment record and a Finance income transaction whose reference is `TUITION:<payment-id>`.
- Both JSON records are saved together in one JSON snapshot write.

### Student proof submission and review
- An approved regular student can submit a payment proof with amount, covered month, method (Telebirr or bank), optional reference, paid date, and a JPG/PNG/WebP image up to 2 MB.
- Submission creates a pending proof only; it does not yet create a receipt or income transaction.
- Finance approval creates a tuition payment and matching Finance income transaction, links the proof to the payment ID, and marks the proof approved before saving the JSON snapshot.
- Rejection records reviewer, review time, and optional note; it does not create a payment or income entry.
- Approval rechecks whether the student/month already has a payment and whether the submitted reference has since been recorded elsewhere.

### Student history and printed receipt
- The student tuition endpoint returns that student's payment history and proof metadata, excluding proof image data.
- Finance can print a receipt containing receipt number, student name/phone, covered month, date, method, external reference, and amount.
- The reviewed receipt is a locally generated print view. No public receipt lookup or independent verification endpoint was found.

## Findings and risks

1. **Receipt numbering can collide under concurrent requests.** Both direct entry and proof approval calculate the next annual number by scanning the JSON payment list. Two requests can read the same maximum before either saves.
2. **Payment and ledger are only co-written to the JSON snapshot.** This is one file save, but there is no database transaction spanning the JSON primary store and PostgreSQL mirror. A later mirror sync can fail independently.
3. **No public receipt verification.** A recipient cannot independently verify a receipt number and its current status through a controlled public endpoint.
4. **The receipt does not show a verification token or QR code.** It relies on printed details and the receipt number.
5. **One payment per student/month is enforced.** The same restriction applies to pending proof and direct payment, so installments and multiple allocations are not supported.
6. **External reference matching is global and string-based.** This can prevent duplicate use, but bank/Telebirr reference formats, case/spacing normalization, provider scope, and legitimate reference reuse rules are not explicitly modeled.
7. **Proof images are embedded in the JSON data store.** This increases snapshot size and couples sensitive evidence retention to application records.
8. **The student history returns proof metadata but does not expose a receipt-verification status page.** Approved proof is linked to payment by ID internally; the student history response is not a substitute for public validation.

## Recommended control design

- Allocate receipt numbers from a database-backed sequence inside the same transaction that creates the payment and ledger entry; enforce a unique constraint on receipt number.
- Use a single durable payment command with an idempotency key. It should create the payment, ledger transaction, receipt identity, and proof approval linkage atomically in the authoritative database.
- Make posted payment and ledger facts immutable. Corrections should be reversals/refunds with actor, reason, timestamp, and linked original transaction.
- Add an opaque, high-entropy receipt verification token. A public verification page should reveal only minimal details (receipt status, academy name, amount, date, covered period) and must not reveal student phone, image, or private account information.
- Add a QR code only as a link to that verification endpoint; a QR image without a server-side verification record is not a security control.
- Define external-reference normalization and uniqueness scope with the payment provider and method. Do not assume every provider reference is globally unique forever.
- Move proof images to private object storage with access controls and retention policy; keep only an object key and verified metadata in the payment record.
- Keep installment support disabled until payment allocation and amount-based arrears are implemented together.

## Implementation order

1. Decide the authoritative transactional store and verify backup/restore.
2. Add payment, ledger, proof, and receipt-sequence tables with uniqueness and foreign-key constraints.
3. Migrate and reconcile existing JSON records in a staging copy; compare totals and every payment-to-ledger relationship.
4. Add idempotent transactional write paths for direct payments and proof approval.
5. Add receipt verification and QR after the endpoint security/privacy review.
6. Run concurrency, duplicate submission, approval race, rollback, and restore tests before deployment.

## Not done

- No live payment was created or modified.
- No production migration, database write, gateway integration, QR/verification endpoint, or deployment was performed.
- ETB remains the current base currency. International card payment integration remains deferred.

## Follow-up implementation check — 2026-12-20

- The normalized SQL proof-review service had been writing the provider reference (or receipt number) into `finance_transactions.reference`. The existing source-to-ledger reconciliation contract expects the canonical internal key `TUITION:<payment-id>`.
- Updated the normalized SQL proof-review service to write `TUITION:<payment-id>` as the ledger reference. The external provider reference remains stored in `tuition_payments.provider_reference`, where it belongs for duplicate-reference checks and audit.
- Added unit and PostgreSQL integration assertions for the canonical source-to-ledger reference.
- Important: the normalized SQL proof-review service is not currently called by the existing Express proof-review route. The live route still uses the JSON snapshot path. This code change prepares the SQL service contract but does not switch the application route or make SQL authoritative.
- The PostgreSQL reconciliation snapshot now detects `public.tuition_payments` within its repeatable-read, read-only transaction. When present, it reads posted ETB payment IDs, amounts, and paid dates and compares them to canonical `TUITION:<payment-id>` ledger references. If the table is absent, tuition availability remains false and the endpoint reports the limitation instead of failing.
- Added a pure reconciliation test using the minimal normalized SQL payment projection. The SQL read path does not write, synchronize, or migrate any records.
- Important remaining limitation: only records in the normalized `tuition_payments` table are included. The existing Express JSON proof-review/direct-entry flows are not yet fully wired to that SQL source, so older or legacy JSON tuition payments may be absent from the database report. An orphan tuition ledger reference in that report must therefore be investigated, not automatically treated as a confirmed missing payment.
- This is a read-path improvement only; it does not switch source of truth or make SQL reconciliation complete across legacy and normalized payment flows.


## Normalized tuition read-path follow-up — 2026-12-20

- Extended the SQL reconciliation snapshot with a read-only table-presence check for `public.tuition_payments` and included posted ETB payments when the table exists.
- The table-presence check and payment query run inside the same repeatable-read, read-only PostgreSQL transaction as exam, payroll, and ledger reads.
- The SQL reconciliation endpoint now supplies normalized tuition payments to the pure reconciliation engine and reports table availability accurately.
- Legacy JSON tuition flows remain outside this SQL source until a separately reviewed authority/cutover change is approved. No route write path, migration, production database, or deployment was changed.

## JSON/SQL tuition authority boundary audit — 2026-12-20

A follow-up route-level review confirms the following implementation boundary:

- `POST /api/finance/tuition-payments` still creates the accepted payment and `TUITION:<payment-id>` ledger row in the JSON snapshot and calls `saveDb()`. It does not call the normalized SQL tuition service or insert into `tuition_payments`.
- `POST /api/finance/tuition-proofs/:id/review` still approves/rejects proofs and creates the payment/ledger pair in the JSON snapshot. It does not call `reviewTuitionPaymentProof`.
- The normalized SQL proof-review service is currently an independently tested service, not the handler used by those live Express routes.
- The JSON reconciliation endpoint reads the JSON payment/proof/ledger snapshot. The database reconciliation endpoint reads normalized SQL tuition payments plus the SQL finance ledger. These reports have different source coverage and must not be merged or presented as equivalent totals.
- The SQL snapshot sync used by Finance overview/transaction paths currently syncs finance transaction rows and other finance mirrors, but it does not backfill the individual `studentTuitionPayments` rows into `tuition_payments`. A `TUITION:<id>` SQL ledger row without its normalized payment source can therefore appear as an orphan in the database reconciliation report even when the corresponding JSON payment exists.

### Safe next implementation boundary

Do not make a quick dual-write change in either legacy route. Before any route switch:
1. Build a deterministic, dry-run backfill mapper from legacy JSON payment/proof records into the normalized SQL schema, preserving IDs, receipt numbers, provider references, actors, dates, and proof links.
2. Add staging-only row-count, amount, receipt uniqueness, proof-state, and canonical ledger-link checks. Quarantine conflicts and missing identities; never infer identity from name/amount/date.
3. Implement a normalized SQL direct-payment service as well as the existing proof-review service, with receipt allocation, student/month policy checks, idempotency, and ledger insertion in one SQL transaction.
4. Test both services and the backfill against a disposable PostgreSQL database containing representative legacy records, including duplicates and malformed records.
5. Keep JSON as the active authority until a separately approved cutover plan has a verified backup/restore, Finance sign-off, route parity, and rollback/replay procedure.

This audit is documentation-only. No route, data store, migration, production record, or deployment was changed.
