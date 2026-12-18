# Finance transactional-write architecture decision

## Status
Proposed architecture for review only. This document does not change application behavior, run migrations, connect to a live database, or authorize deployment.

## Decision
Make PostgreSQL the authoritative store for financial commands and records before enabling concurrent or multi-instance financial operations. Do not treat the existing JSON file and PostgreSQL mirror as two equal write targets.

The current application writes important Finance changes to the JSON snapshot and then mirrors some records to PostgreSQL. That is not an atomic transaction: the JSON save and SQL upsert can succeed or fail independently. The JSON file replacement is atomic at the file level, but it does not serialize concurrent requests across processes.

## Required transaction boundaries
Each financial operation must commit all related state changes in one PostgreSQL transaction:

1. **Manual ledger entry** — insert the ledger row and its idempotency record together.
2. **Direct tuition payment** — verify that the student/month is unpaid, allocate a receipt number safely, insert the tuition payment, and insert the matching income ledger row together.
3. **Tuition-proof approval** — conditionally change the proof from pending to approved, create exactly one tuition payment, allocate its receipt, and create exactly one income ledger row together. Rejection is a conditional pending-to-rejected transition.
4. **Payroll payment** — conditionally change the approved payroll run to paid and create the matching expense ledger row together. Repeated requests must return the already-created result rather than pay twice.
5. **Salary and adjustment changes** — persist the source record and any resulting payroll recalculation/audit record atomically where they form one business operation.

If any step fails, the entire transaction must roll back. A success response is sent only after commit.

## Database protections
Use database-enforced invariants rather than read-then-write checks in application memory:

- A unique idempotency key for each command, scoped by operation or tenant/organization as appropriate.
- A unique tuition payment key for the business rule (student ID + covered month), after historical duplicates are reconciled.
- A conditional state transition for proof review (update only while status is pending) and payroll payment (update only while status is approved); require exactly one row to change.
- A database-backed receipt sequence or a dedicated sequence. Never calculate the next receipt by scanning an in-memory JSON snapshot.
- A stable unique source-event key on ledger postings, such as the source type plus source record ID, so one tuition payment or payroll run cannot post twice.
- Foreign keys and check constraints for valid status, positive amounts, currency codes, and relationships.
- Store monetary values as fixed-precision numeric values, not floating-point database columns.

Do not add a global uniqueness rule to descriptive payment references. A transfer reference may legitimately recur across channels, providers, or categories. Enforce uniqueness only for a clearly defined provider/account scope after source fields and historical data are understood.

## API and retry behavior
- Require or generate a stable idempotency key before accepting a financial command.
- If a key is retried with identical normalized details, return the original committed result.
- If a key is reused with different details, return a conflict and do not mutate records.
- Keep external provider event IDs and internal command IDs separate.
- Do not tell a user to submit a new payment if the first request has an unknown outcome; allow safe retry with the same key and provide a reconciliation path.

## Source of truth and legacy JSON compatibility
Do not attempt permanent dual-write in which JSON and PostgreSQL both independently accept financial writes.

Recommended transition:
1. Take a verified backup of JSON, PostgreSQL, Firestore, and associated media as applicable; test restoration in an isolated environment.
2. Inventory all financial source records and reconcile JSON totals and relationships against SQL before backfill.
3. Create/verify normalized PostgreSQL tables and constraints using additive migrations.
4. Backfill with stable IDs and idempotent import keys; produce a discrepancy report and stop on unexplained differences.
5. Introduce a feature-flagged PostgreSQL finance read path and compare results against the legacy snapshot without mixing sources in one response.
6. Switch one financial command at a time to PostgreSQL transactions. During each cutover, designate exactly one authoritative write path; do not accept writes in both stores.
7. Keep a read-only legacy snapshot/export for rollback and audit during the agreed transition period.
8. Remove legacy Finance mutation paths only after reconciliation, operational sign-off, and a tested rollback plan.

If non-financial application state remains JSON-backed temporarily, keep that separate from the Finance write model. Avoid rewriting the whole application persistence layer as part of the first Finance transaction cutover.

## Audit, reconciliation, and operations
- Record actor, command ID, source record, timestamps, and before/after state for sensitive changes.
- Keep immutable ledger postings; corrections should use reversal/adjustment entries rather than silently editing committed history.
- Provide a reconciliation report for tuition payments, payroll runs, exam payments, and ledger postings.
- Add alerts for failed commands, idempotency conflicts, unposted source records, and reconciliation differences.
- Run concurrency integration tests with independent PostgreSQL connections and parallel HTTP requests, not only unit tests or a process-local mutex.
- Verify backup restoration and rollback procedures before production cutover.

## Currency and time
- Keep ETB as the current base currency.
- When multi-currency support is introduced, store transaction amount and ISO 4217 currency code, the ETB base equivalent, the exact applied rate, rate source, and rate timestamp. Never overwrite the original currency amount with a converted amount.
- Store instants in UTC. Calculate reporting date boundaries using the organization's configured timezone (currently defaulting to Africa/Addis_Ababa).
- ISO 20022 is a financial messaging standard; it is not itself a payment gateway.
- Do not connect Visa, Mastercard, or another payment provider until explicitly approved and the provider-specific webhook, signature, refund, settlement, and reconciliation design is reviewed.

## Acceptance criteria before production
- All listed financial operations use a single PostgreSQL transaction for their related records.
- Parallel tests prove one and only one payment/ledger posting for duplicate requests.
- A forced failure at every intermediate step leaves no partial committed financial operation.
- Repeated idempotent requests return the original result.
- Reconciliation totals match the approved legacy baseline.
- A verified backup and restore test, rollback plan, monitoring, and operator runbook are complete.
- Production schema and hosting configuration are verified by an authorized operator.

## Explicitly out of scope
This decision does not authorize applying migrations, changing production data, configuring hosting secrets, enabling payment gateways, changing ETB base currency, merging the review pull request, or deploying the application.

## Concrete normalized record design (implementation gate)

The current schema is not yet sufficient to implement the transaction boundaries above. In particular, `finance_tuition_records` is a per-student summary, not a payment receipt table; tuition payments and proof-review state still live in the JSON application snapshot. Do not try to represent those records by overwriting the student summary or by putting receipt details only in the general ledger.

Before switching any write path, prepare and reconcile these normalized records:

- **Tuition payments:** stable internal payment ID, legacy payment ID for backfill, student ID, covered month, original amount, currency code (ETB for current records), payment method, descriptive external reference, receipt number, paid-at instant, receiver/actor, and creation time. Keep the original payment identity stable through import.
- **Tuition proof submissions:** stable proof ID, student ID, covered month, submitted amount/currency, payment method, descriptive reference, submitted-at instant, status, review note, reviewer and review timestamp, and optional linked payment ID. Proof image bytes/URLs should remain in the existing protected media/storage path, not be copied into ledger rows.
- **Payroll run payment:** retain the existing payroll-run ID and lines, but enforce a conditional approved-to-paid transition in PostgreSQL. The expense ledger posting must use a stable source key derived from the payroll-run ID.
- **Command idempotency:** a command record with operation type, idempotency key, normalized request fingerprint, actor, result record ID, and committed timestamp. A repeated identical command returns the same result; a changed payload under the same key is a conflict.
- **Receipt numbering:** allocate from a PostgreSQL sequence or locked counter within the tuition-payment transaction. Preserve all historical receipt numbers; reconcile duplicates before adding any uniqueness constraint.

Candidate database constraints, subject to legacy-data reconciliation:
- Unique tuition payment ID and unique receipt number.
- Unique tuition business key on (student ID, covered month) only if the business rule remains exactly one full payment per student/month and historical data supports it. If partial installments are to be supported, use a different model and do not add this constraint.
- Unique command idempotency key within operation/organization scope.
- Unique ledger source key for each originating payment or payroll run.
- Check constraints for positive amounts, supported currency codes, and allowed state values.
- Foreign keys from proof-to-payment and source-ledger records where the legacy relationships can be verified.

### Safe implementation order
1. Confirm and document the tuition business rule: one payment per student/month versus partial installments.
2. Produce a read-only inventory of legacy payments, proofs, receipt numbers, payroll runs, and matching ledger entries; report duplicates and orphaned references without changing data.
3. Add normalized tables and indexes through additive migrations only after the inventory is reviewed.
4. Backfill into a disposable database and compare counts, receipt sequences, student/month coverage, payroll totals, and ledger totals.
5. Implement PostgreSQL transaction functions and route-level idempotency against the disposable database; keep JSON writes as the sole live write path until cutover is explicitly approved.
6. Test parallel submissions and forced rollback cases using independent connections.
7. Only then plan one-command-at-a-time cutover with backup, reconciliation, rollback, and operator approval.

No normalized payment tables or production writes are authorized by this design note. The current application remains JSON-primary; its SQL Finance tables are a mirror, not yet the authoritative transactional store.
