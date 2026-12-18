# Tuition migration execution plan — safe staged cutover

## Status and safety

This is the next implementation gate for the Al-Falah Academy finance work. It is an execution plan, not an applied migration. It does not alter application behavior, production data, PostgreSQL, receipt numbering, or payment approvals.

The current application keeps the authoritative individual tuition payment and proof arrays in `db.json`. PostgreSQL currently mirrors student-level tuition summaries and general finance transactions. Do not switch the write authority until a consistent backup has been restored and reconciliation has been signed off.

## Current record shapes confirmed in source

### Accepted tuition payment
- Stable string `id`
- `student_id`, student name and phone snapshots
- `amount_etb`
- `covered_month` in YYYY-MM form
- `payment_method` (cash, telebirr, bank, other)
- optional `reference`
- `receipt_no`
- `paid_at`, `received_by`, `created_at`

### Submitted proof
- Stable string `id`, student identity snapshots
- amount, covered month, method, optional reference and paid date
- `image_data_url` (private evidence currently embedded in JSON)
- status, review note, reviewer and review time
- nullable `payment_id`, which should link to the accepted payment after approval

### Existing general ledger entry
- Stable string `id`
- type, category, amount_etb, description, method, reference
- occurred_at, created_by, created_at

Current tuition ledger source convention is `TUITION:<payment-id>`. Preserve existing IDs and references exactly during migration; do not derive identity from a student's name, phone, amount, or receipt text.

## Phase 0 — decisions required before schema is frozen

Finance/Admin must confirm:

1. Receipt uniqueness scope: one academy-wide sequence, financial-year sequence, or branch/year sequence. Also confirm whether the existing `ALF-TUI-YYYY-######` format must be retained.
2. Whether multiple payments or installments for the same student and month are allowed. If allowed, remove the one-payment-per-month assumption and introduce allocation records.
3. Whether one proof can cover more than one month, or whether a student may submit more than one proof for a month.
4. Whether receipt/payment corrections use reversal and replacement, or whether reissue is allowed while retaining the original receipt as void.
5. Which database is actually configured and authoritative in each deployed environment; verify SQL connection and student identity source.
6. Private evidence storage location, access policy, retention period, and permitted Finance roles.
7. Whether payment currency is fixed to ETB for this release. Current scope: ETB only; future multi-currency design must not reinterpret historical ETB amounts.

Do not guess these policy choices in database constraints.

## Phase 1 — environment and backup gate

1. Identify production host, runtime instances, `DATA_DIR`, persistent-volume behavior, PostgreSQL host/database/schema, and active application version.
2. Confirm whether more than one application instance can write the JSON file. If yes, do not treat the JSON file as a safe concurrent primary database.
3. Take a consistent, timestamped copy of `db.json`, PostgreSQL, proof evidence, and relevant object storage. Record checksums and access-controlled backup locations.
4. Restore all backups into an isolated test environment. Verify the restored application can read them without connecting to production.
5. Keep production writes unchanged during this phase. Do not run an ad-hoc export while payments are changing and call it a consistent snapshot.

**Exit gate:** backup and restore evidence signed off by the technical owner and Finance/Admin.

## Phase 2 — inventory and reconciliation dry run

From the same consistent JSON snapshot, inventory:

- every tuition payment and its stable ID;
- every receipt number and its proposed uniqueness scope;
- every proof and its status/payment link;
- every tuition income ledger row using `TUITION:<payment-id>`;
- student references and covered-month formats;
- duplicate IDs, duplicate receipt numbers, duplicate student/month combinations, missing ledger rows, orphan ledger rows, invalid amounts/dates, and broken proof links.

Compare with PostgreSQL mirror rows by stable IDs. Do not auto-merge or delete anything.

Produce a private exception report with:
- row counts and ETB totals;
- exact matches, JSON-only, SQL-only and mismatched records;
- proof-state/payment-link counts;
- duplicate and missing relationship lists;
- checksums and snapshot timestamps.

Resolve exceptions only through an approved accounting decision. A matching total does not prove row-level correctness.

**Exit gate:** no unexplained high-risk exceptions; every accepted correction has an approver and audit record.

## Phase 3 — additive relational schema in a test database

After Phase 0 decisions, add normalized tables for:
- tuition payments;
- tuition proofs and private evidence object keys;
- receipt sequence/counter scoped to the approved numbering policy;
- idempotency requests;
- explicit payment-to-ledger relationship;
- payment reversals/refunds, if required by the approved accounting policy.

Preserve current payment and proof IDs. Use foreign keys and unique constraints only for confirmed business rules. Add checks for positive amounts, valid ETB currency code, valid YYYY-MM covered month, valid proof status, and approved proof/payment linkage.

A direct payment and proof approval must each run in one PostgreSQL transaction:
1. validate request and idempotency key;
2. lock/check relevant student-period and proof state;
3. allocate receipt number from the scoped counter;
4. insert immutable payment;
5. insert exactly one income ledger row with stable source ID;
6. link the payment to that ledger row and (when applicable) proof;
7. persist idempotency result;
8. commit.

If any step fails, roll back all steps. A retry with the same key and same payload returns the original result; same key with different payload is rejected.

## Phase 4 — backfill rehearsal

1. Import the preserved JSON snapshot into staging only.
2. Preserve original IDs, amounts, dates, methods, references, receipt numbers, actor IDs and proof states.
3. Copy proof images to private storage only after verifying size, type, checksum and ownership; retain original evidence securely during transition.
4. Link payments to ledger entries by exact stable source ID. Do not infer a link from amount/date/name alone.
5. Keep unresolved rows in a quarantine report; never silently discard or fabricate missing values.
6. Run row-level and aggregate reconciliation again.
7. Test rollback by discarding the staging target and repeating the import from the untouched backup.

**Exit gate:** exact counts and totals reconciled, all exceptions classified, test restore passed.

## Phase 5 — application cutover rehearsal

Implement and test one authoritative transactional PostgreSQL write path for:
- Finance-entered tuition payments;
- student proof submission;
- Finance proof approval/rejection;
- receipt lookup/printing;
- student payment history;
- Finance ledger reporting and arrears.

Do not dual-write JSON and PostgreSQL as equal authorities. If temporary compatibility is needed, make one system authoritative and use a durable outbox/replay mechanism rather than best-effort dual writes.

Required tests:
- concurrent direct payments requesting receipts;
- concurrent approvals of the same proof;
- repeated request with same idempotency key;
- same key with changed payload;
- duplicate proof/reference handling under confirmed provider rules;
- failure between payment insert and ledger insert;
- rollback leaves no partial payment/receipt/ledger;
- proof rejection creates no payment or income;
- reversal preserves original records;
- two separate application instances;
- restored backup can be read and reconciled.

## Phase 6 — controlled production cutover

Only after all previous exit gates and written approval:
1. Schedule a controlled payment-write pause.
2. Take final consistent backups and record checksums.
3. Run final dry-run reconciliation.
4. Apply reviewed additive schema migration.
5. Backfill and reconcile before enabling new writes.
6. Switch all tuition writes to the single authoritative transactional path.
7. Verify sample receipts, proof approvals, ledger rows, Finance totals and student history.
8. Monitor exceptions and retain rollback path.
9. Keep original JSON exports read-only and protected until formal Finance/Admin sign-off and restore verification.

Do not delete old JSON records as part of cutover. Do not deploy or run production migrations without explicit approval.

## Rollback principles

- Before cutover: discard only the isolated staging database and rebuild it from preserved backups.
- After cutover: stop new writes, preserve both systems and logs, reconcile transactions accepted after cutover, and use an approved forward-recovery or controlled rollback procedure.
- Never simply switch back to the old JSON writer after new PostgreSQL payments have been accepted; that can lose or duplicate payments.
- Never delete a receipt or payment to hide a mismatch. Use a documented reversal/void process.

## Current work boundary

- No migration SQL has been applied.
- No live database was accessed or changed.
- No payment, proof, receipt, or ledger data was edited.
- No gateway integration or foreign-currency collection was enabled.
- ETB remains the current base currency.

## Update — transactional foundation and normalized schema draft

- Exported the shared PostgreSQL pool and added `src/db/transaction.ts`, which checks out one client, begins a transaction, commits on success, rolls back on failure, and always releases the client.
- Added `drizzle/0004_normalized_tuition_payments.sql` as an additive schema draft for charges, payments, allocations, proof review, adjustments, receipt counters, and idempotency records.
- The migration deliberately keeps student IDs as text pending canonical identity mapping and restricts currency to ETB. It does not connect a gateway or enable foreign-currency settlement.
- The new tables are not yet referenced by the live tuition routes. Existing routes still use the JSON snapshot; no cutover has occurred.
- The migration has not been executed in staging or production. Receipt scope, student identity reconciliation, proof-file storage, allocation locking, and Finance approval remain prerequisites.
- The shared transaction helper passed the repository's CI TypeScript check and production build on commit `ebf516e3e8712b249ea2d67265e2415de521359a`. The schema migration itself has not been executed against PostgreSQL.
