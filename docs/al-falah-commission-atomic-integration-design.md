# Al-Falah Commission: Atomic Enrollment and Payroll Integration Design

Date: 2026-12-22  
Status: deep technical design and implementation gates; no production data or schema changed.

## Executive decision

Do not connect the commission ledger directly to the current JSON-first student and payroll handlers. They write primary state to the JSON snapshot and asynchronously mirror some finance data to SQL. A PostgreSQL transaction cannot make a JSON file write and SQL statements atomic together.

The safe direction is a controlled move of qualifying enrollment payments and payroll settlement to SQL-authoritative transaction boundaries. Where an operation has to notify or project an event, write a transactional outbox row in the same transaction as the authoritative business record, then consume it idempotently.

This is not an abstract preference: the transactional outbox pattern addresses the dual-write failure where the source record commits but event publication fails (or the reverse). Consumers must expect duplicate delivery and deduplicate by stable event identity. See:
- AWS Prescriptive Guidance, Transactional outbox: https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/transactional-outbox.html
- PostgreSQL row-level locking: https://www.postgresql.org/docs/current/explicit-locking.html
- PostgreSQL transaction isolation: https://www.postgresql.org/docs/current/transaction-iso.html

## Current source-of-truth findings

### Enrollment

- `POST /api/students` currently writes student registrations to the JSON application store, initially as pending.
- The student write and the asynchronous SQL mirror are not one atomic transaction.
- The normalized SQL tuition ledger records billing/tuition payments. It does not distinguish a qualifying new-enrollment fee from recurring tuition.
- Therefore neither student creation, student approval, tuition allocation, nor a recurring tuition payment may automatically create a registration commission source event.
- The existing commission source-event API is intentionally manual and Finance/Admin verified until an authoritative enrollment-fee payment event exists.

### Payroll

- Payroll runs and lines are currently owned by the JSON snapshot.
- `finance_payroll_runs` is an asynchronous SQL mirror containing run metadata and `lines_json`; it is not a normalized, SQL-authoritative payroll command service.
- The live payroll preparation, approval and pay paths modify JSON first and mirror afterward. A successful JSON write does not prove that the SQL mirror succeeded.
- Commission earnings live in SQL. Reading SQL commission rows and then writing the JSON payroll run would create a cross-store consistency gap.
- The current protected-base calculator is a useful interim guard, but commission amounts are passed as zero in the live prepare route. Commission is not yet settled into payroll.

## Target A: authoritative enrollment-payment event

### Business classification

A registration commission event may be emitted only when all of the following are true:

1. A canonical student/enrollment ID exists.
2. A dedicated fee/payment record explicitly represents the new-enrollment charge. Recurring monthly tuition is not reclassified.
3. Finance verifies that payment has actually been received and the amount is the net qualifying amount after known reversals/refunds.
4. The source event has a stable payment ID, student ID, event date, ETB amount and evidence reference.
5. The contributor allocation totals exactly 10,000 basis points (100%).
6. Each contributor is resolved to the canonical staff account and an audited employment record. No waiting period is applied.

### Transaction boundary

The target SQL transaction should:
- lock the canonical student/enrollment identity;
- insert or update the dedicated enrollment-fee payment record;
- record Finance verification and payment audit metadata;
- insert a `commission_outbox_events` row with stable unique event identity and `event_type = 'new_enrollment'`;
- commit all source facts together.

Do not write a commission source event directly from the JSON student-registration handler. The SQL transaction must be the source of truth for the qualifying payment and its outbox event.

### Outbox consumer

Use a durable queue table with fields equivalent to:

- event ID / stable idempotency key;
- event type and schema version;
- source payment ID and student ID;
- payload snapshot (amount, currency, event timestamp, evidence reference, verifier);
- state (`pending`, `processing`, `published`, `failed`);
- attempt count, next retry time, last error, created/published timestamps.

A consumer should claim work in short SQL transactions using row locks (for example, `FOR UPDATE SKIP LOCKED` for multiple queue workers), project the source into `commission_source_events`, and mark the outbox row published in the same transaction as the projection. Duplicate delivery must be harmless due to a unique constraint on the source identity and a deterministic idempotency key. Keep error details in operational logs without exposing sensitive payment data.

### One source-event, one earning batch

The earning-creation transaction locks the verified source-event row and rejects the creation of any second earning batch for that source event, even when a caller supplies a different rule ID. Idempotency keys remain per event/rule/employee as a last-resort duplicate safeguard, but they are not the primary business invariant. This prevents a source event from being paid twice after a rule is replaced.

## Partial refunds under fixed-amount rules

A full pre-approval refund may reverse the event and reject all pending earnings. A partial refund under a percentage rule recalculates commission from the retained verified amount. A partial refund under a fixed-ETB rule is blocked until Finance defines whether a fixed commission remains unchanged, is prorated, or follows another policy. The system must not assume that fixed fee policy.

## Refund/reversal

A refund before commission approval changes the qualifying base and requires recalculation/review before approval. A refund after approval must create an append-only commission adjustment and Finance approval; it must not silently rewrite or delete an approved earning. Reversal of a payment with existing earnings must follow the adjustment route, not erase the source event.

## Commission adjustment accounting boundary

The current adjustment API records immutable, reasoned requests and approvals; it does not rewrite the original earning row or directly change a payroll total. Payroll settlement must read approved adjustments as separate ledger facts and calculate the payable commission from them inside the payroll transaction.

Before a settlement service is implemented, define the amount semantics for every adjustment type. At minimum, approved `commission_increase` adds to payable commission, while approved `commission_decrease` and `refund` reduce it and remain bounded by the original earning balance. The `accounting` type currently records an approved accounting correction but its effect on payable commission is not yet specified; do not silently include or exclude it in a payment calculation without a Finance-approved definition. The current code therefore does not claim that approving an adjustment has already changed the amount shown in a payroll run.

## Target B: SQL-authoritative payroll settlement

### Required canonical model

Move payroll run, payroll line, policy snapshot, settlement and payment command to one SQL transaction boundary. A normalized target should retain:

- payroll run ID, month, state and prepared/approved/paid actor/time;
- one immutable line per payroll run and canonical employee account;
- base salary, bonus, registration commission, performance commission, requested deduction, commission deduction, outstanding deduction and net;
- policy snapshot and calculation version;
- links from settled commission earnings to exactly one payroll run;
- idempotency operation key, canonical request hash and stored response;
- payment ledger posting and notification outbox references.

Do not use mutable display names, phone numbers or role strings as employee identities; use the canonical account ID after account backfill and reconciliation.

### Atomic prepare/settle command

For a payroll month:

1. Claim the month-scoped idempotency key and verify the canonical request hash.
2. Serialize preparation/settlement for the target month (month lock or transaction-scoped advisory lock).
3. Select eligible approved commission earnings in deterministic order and lock them with `FOR UPDATE`.
4. Snapshot registration and performance commission separately, using only verified events and approved earnings.
5. Snapshot active salary records, approved bonuses and the deduction policy.
6. Apply deductions only to the allowed basis. Base salary is an immutable protected component and must never be reduced.
7. If commission is insufficient, deduct no more than the available commission and flag the unpaid remainder as outstanding for Finance. Do not push the remainder into base salary.
8. Insert the payroll run and normalized lines, link each earning to exactly one run, and transition those earnings to `settled` in the same transaction.
9. Persist the idempotency response before commit. A retry with the same key and same request replays the original response; the same key with a different request hash is rejected.

No partial or duplicate settlement may be possible if two operators prepare the same month or two requests race on the same earning. Use consistent lock ordering and integration tests for concurrent requests.

### Payment command

Payroll approval and payroll payment remain distinct transitions. The paid transition must atomically:
- verify an approved run;
- apply the idempotency claim/replay contract;
- write the paid actor/time;
- create exactly one payroll expense ledger posting;
- create a notification outbox event;
- store the response for safe retry.

Do not call a SQL idempotency helper around a JSON-first write and assume this makes the route atomic. Both financial state and stored replay response must commit on the same SQL connection.

### Money and deductions

Use integer cents or PostgreSQL NUMERIC with explicit two-decimal validation. Avoid floating-point reconciliation of money. Preserve the existing policy:
- base salary cannot be reduced;
- default deduction basis is commission only;
- policy can be changed only by authorized Admin/Finance permissions, with actor, timestamp, previous/new values and reason in audit;
- every payroll run snapshots the policy so later changes do not rewrite prepared or paid history;
- any amount not covered by commission remains outstanding for Finance rather than reducing base salary.

A current compatibility issue still needs a business decision before migration: the existing JSON prepare logic clamps net pay to zero when deductions exceed gross, whereas a stricter payment-command validator rejects gross-minus-deduction mismatches. Do not silently normalize historical runs; include a read-only preflight and Finance-approved treatment.

## Staff employment and role evidence

- Do not infer employment start date from account `created_at`.
- Finance/Admin must maintain the authoritative staff employment start/end dates and status with a reasoned audit history.
- Commission earnings snapshot the exact employment evidence used for calculation.
- Commission eligibility is checked server-side against `staff_role_assignments`, which stores effective-dated role periods with HR evidence references and append-only assignment/closure audit events. Finance/Admin must explicitly backfill verified historical role periods; no history is inferred from today's `app_account_roles` rows.
- For each contributor, Finance/Admin selects the exact effective-dated role assignment ID. The server verifies that it belongs to the employee, is allowed by the selected rule, and covers the source-event date. This avoids silently choosing one role when a person holds multiple eligible roles.
- Current SQL account roles remain an access/display attribute and are not proof of a historical role at the event date.
- Account active/soft-deleted flags control sign-in and account visibility, not historical commission eligibility. A deactivated or soft-deleted account may still earn commission for a qualifying event before its audited employment end date; events after that end date are blocked. The retained account row and employment foreign key preserve attribution; hard deletion remains restricted.

## Performance commission

The ledger supports a performance source, but Finance/business owners have not approved performance metrics, weighting, thresholds or rates. Do not pre-fill metrics, targets, percentages or fixed amounts. Keep source evidence flexible and keep rules disabled until those business criteria are formally configured.

## Migration and cutover gates

1. Backfill and verify canonical SQL accounts and student identity; do not activate financial routes while identity reconciliation has unresolved conflicts.
2. Establish SQL-authoritative enrollment fee/payment records and audit, distinct from monthly tuition.
3. Add and test transactional outbox creation/consumption, duplicate handling, retries, ordering and failure recovery.
4. Establish SQL-authoritative payroll runs and normalized payroll lines; run read-only parity checks against JSON before switching writes.
5. Test concurrency, idempotent retries, refunds, reversed payments, month-close locking, commission reservation, outstanding deductions and base-salary protection against disposable PostgreSQL.
6. Run a controlled dry-run and reconciliation against the current ledgers.
7. Keep feature flags off until all release gates are signed off. Do not run production migrations or switch production routes as part of this branch review.

## Required failure-mode tests

- source payment commits while consumer is unavailable; event remains retryable and eventually projects exactly once;
- consumer crashes after projection but before acknowledgment; redelivery does not duplicate source event or earning;
- enrollment payment transaction rolls back; no outbox event exists;
- recurring tuition event is rejected as a registration commission source;
- concurrent earning generation for the same event/rule/contributor produces one earning;
- concurrent adjustment approvals cannot cumulatively refund/decrease more than the earning balance;
- concurrent payroll preparation/settlement cannot link one earning to two payroll runs;
- payroll transaction rollback leaves no partial run, earning settlement, expense posting or completed idempotency record;
- repeated payroll payment with same key replays the original result; same key with different request is rejected;
- protected base salary remains unchanged regardless of deductions or policy configuration;
- account deactivation or soft deletion alone does not erase historical event-date eligibility; an audited employment end date blocks later events without erasing earlier qualifying earnings.

## Release disposition

This design deliberately leaves commission SQL disabled by default. The review branch can deliver the rule, source-event, employment, self-service, review and adjustment workflows, but automated enrollment/payment creation and payroll settlement are separate release gates until the current JSON-first authority is replaced or a proven transactionally durable bridge is in place.

## Review-branch implementation checkpoint (2026-12-23)

The following route-level behavior was rechecked in `server.ts` on the review branch. This is a code observation, not a production verification:

- `POST /api/payroll/runs/:id/pay` currently loads the JSON store, changes the run to `paid`, creates the `PAYROLL:<runId>` expense in the JSON finance transaction list, marks each line paid, and calls `saveDb()`.
- Only after that JSON save succeeds does it call `syncSqlPayrollRunAndLedger(run, payrollLedger)`. The call is fire-and-forget; its failure is logged but does not roll back the JSON paid state or change the successful HTTP response.
- `POST /api/payroll/runs/:id/approve` likewise saves the approved run in JSON and then asynchronously mirrors it with `upsertSqlPayrollRun`.
- Payroll preparation/re-preparation follows the same JSON-first, asynchronous-mirror pattern.
- The current SQL helper makes the SQL payroll-run/expense-ledger pair atomic with each other. It does not make the preceding JSON write part of that SQL transaction.
- The live payroll preparation path still supplies zero commission values to the protected-base calculator. Therefore commission earnings and approved adjustments are not yet included in the live payroll amount calculation or reserved against a payroll run.

### Consequence and implementation stop condition

Do not make the existing pay endpoint await the mirror and describe that as atomicity: if the SQL transaction fails after the JSON save, the two stores still disagree. Do not add a direct SQL commission read to the JSON-first preparation handler either: it can create an inconsistent snapshot and does not reserve earnings safely.

The next implementation unit must be a separate SQL-authoritative payroll command path, behind a disabled feature flag, that:
1. loads and locks the approved earnings and approved adjustment rows for the canonical employee accounts;
2. computes payable registration/performance commission and permitted deductions in integer cents, while preserving base salary;
3. creates normalized payroll run/line snapshots and links each earning to one run;
4. commits the payroll state, earning settlement, expense posting, idempotency response, and notification outbox in one PostgreSQL transaction;
5. exposes parity/preflight results before any controlled cutover.

The command path must not be enabled until canonical employee identity reconciliation, policy snapshot semantics, adjustment accounting treatment, concurrency tests, and read-only JSON/SQL parity checks are complete. Existing JSON routes remain unchanged until that gate is met.

## Canonical employee identity checkpoint (2026-12-23)

The employee identity path was inspected across the commission router, account/employment migrations, and payroll preparation route:

- Commission employment and role-history records use `employee_id` that references `app_accounts.id`; the commission router joins `staff_employment_records`, `staff_role_assignments`, and `app_accounts` on that same ID.
- Commission earnings also store that employee ID as text. The earnings table currently does not declare a direct foreign key to `app_accounts`; eligibility calculation verifies the account through the employment/role joins.
- Legacy JSON payroll preparation uses `db.accounts[].id` as each payroll line's `user_id`. The SQL mirror stores those lines inside `finance_payroll_runs.lines_json`; it does not normalize the payee into a foreign-keyed payroll line.
- The existing pure preflight `inspectPayrollPayeeIdentitySnapshot` can compare every legacy payroll `user_id` against a separately supplied canonical account-ID set and report missing, malformed, or duplicate IDs. It does not itself prove that the canonical backfill set is complete or perform a write.
- The account/session migration explicitly describes itself as a draft for a future controlled cutover, and the employment/role migrations intentionally do not infer historical data. Source code and migration files do not prove those migrations have been applied in any live database.

### Identity decision

The SQL settlement command can use `app_accounts.id` as the canonical employee key only after a read-only reconciliation proves that each legacy payroll line `user_id`, each commission earning `employee_id`, and each audited employment record resolve to the same canonical account row. Do not join by email, phone, display name, current role, or account creation date. Do not add a payroll-line foreign key or wire a settlement route until that reconciliation and the actual deployed-schema check are complete.

This narrows the implementation blocker: the repository already has a common intended ID namespace, but it does not yet prove complete legacy-to-canonical identity parity or production migration state. The next safe code unit is therefore an aggregate-only identity parity report/test over explicit snapshots, not a live payroll settlement route.

## Cross-domain identity preflight implementation checkpoint (2026-12-23)

Implemented `inspectPayrollCommissionIdentitySnapshot` in `src/db/payrollRunPreflight.ts`, with focused tests in `src/db/payrollRunPreflight.test.ts`. The aggregate-only check compares:
- payroll line `user_id` values;
- commission earning `employee_id` values;
- employment record `employee_id` values;
- the explicitly supplied canonical `app_accounts.id` snapshot.

It blocks malformed IDs/records, duplicate canonical account IDs, duplicate employment records, duplicate payees within a payroll run, payroll or commission references missing from canonical accounts, and payroll/commission employees without one unique employment record. Its output contains counts only; it does not expose employee identifiers, infer identity from personal attributes, query production, or write data.

The existing focused payroll preflight test command now exercises this cross-domain gate. The final implementation commit `11423378d2d95201471d33d5208f263138abc7d2` passed both GitHub Actions events: Push and Pull Request, including the disposable PostgreSQL migration-smoke job and the full verify job.

This is a structural preflight primitive, not evidence that a real account/employment/payroll snapshot has been reconciled. The actual snapshot must be assembled from validated source exports and run read-only before SQL-authoritative settlement can be enabled.

## Commission adjustment settlement semantics checkpoint (2026-12-23)

A follow-up inspection of `commission_adjustments`, its approval route, and `calculateProtectedPayrollAmounts` identified a separate policy/data-model blocker before settlement calculation can be wired:

- Adjustment rows store a strictly positive `amount_etb` and one of `commission_increase`, `commission_decrease`, `refund`, or `accounting`. There is no signed delta, debit/credit direction, or normalized effective amount.
- The approval route caps cumulative `refund` and `commission_decrease` amounts against the original earning. It does not define how an `accounting` adjustment changes payable commission, and does not create a signed payroll delta.
- `calculateProtectedPayrollAmounts` safely applies a requested deduction only against earned registration/performance commission and preserves base salary. It does not decide how approved adjustments alter the commission balance.
- The payroll pay-command validator checks commission totals and deduction reconciliation, but it cannot reconstruct adjustment direction from the current schema.

### Settlement stop condition

Do not treat every approved adjustment amount as a positive commission addition or as a deduction. Before payroll integration, Finance/Admin policy must define whether `accounting` is an increase, decrease, or a correction category requiring an explicit signed direction; how approved increases and decreases affect the earning balance; and whether adjustments approved after a payroll month closes belong to that closed month or a later adjustment run. Then add a durable, auditable signed adjustment representation and tests for concurrent approvals, refund caps, month-close behavior, and payroll snapshot immutability.

This is intentionally left as a policy gate rather than guessed in code. Existing protected-base calculation remains valid for amounts supplied by a future authoritative settlement command, but it is not yet an adjustment ledger.


### Explicit accounting-direction implementation checkpoint (2026-12-23)

The adjustment request API now requires `accounting_direction` to be exactly `increase` or `decrease` when `adjustment_type='accounting'`. Non-accounting adjustment types reject a supplied direction. The value is stored in the additive `commission_adjustments.accounting_direction` column, returned by the approval route, and included in the append-only approval audit metadata. A database check constraint limits stored values to the two supported directions. Historical rows remain NULL: no direction is inferred or backfilled.

The router tests cover missing-direction rejection, persistence on request, and preservation through approval and audit. This closes the ambiguity of the accounting category only; it does not yet define how adjustments approved after month close are assigned to payroll, nor does it wire approved adjustments into live payroll settlement. The review branch remains isolated from production.
