# Payroll master-data and normalized line-model audit

Date: 2026-12-20
Status: read-only audit and design proposal; no runtime, schema, or database changes.

## Verified current model

The current application types define a payroll line as:

- `user_id`: staff account identifier;
- `base`, `bonuses`, `deductions`, `net`: JavaScript numbers;
- `paid`: boolean;
- `paid_at`: optional timestamp.

A payroll run contains an ID, unique business month (`YYYY-MM`), status (`prepared | approved | paid`), prepared/approved/paid actor and timestamp fields, and an array of these lines.

The current SQL mirror `finance_payroll_runs` stores run identity, month, status, actor/timestamp fields, and the complete line array as text in `lines_json`. Its month and external ID are unique. The inspected Drizzle schema contains no normalized payroll-line table and no direct payroll-line foreign key to a canonical staff account.

The current prepare route derives lines from active staff accounts with payroll-eligible roles, effective salary records, and non-waived monthly adjustments. It stores the account ID in `user_id`, computes bonuses and deductions by summing adjustment amounts, and sets:

```ts
net: Math.max(0, base + bonuses - deductions)
```

The current approval route changes the run status and records approver metadata in the JSON snapshot, then starts a best-effort SQL mirror upsert. The pay route also changes JSON first and starts the SQL mirror upsert after saving.

## Confirmed compatibility risks

1. **Over-deduction rule is undefined.** The prepare route clamps negative calculated net pay to zero. The new pure payment-command validator requires gross minus deductions to equal net exactly. A line where deductions exceed base plus bonuses therefore has net zero in the existing system but fails the strict reconciliation rule. Do not silently change either rule. Finance must decide whether such a line is invalid, requires a capped deduction, or is a valid zero-net line with an explicit excess-deduction treatment.
2. **Money is calculated with JavaScript numbers.** Base, bonuses, deductions, and net are derived using floating-point addition and subtraction. The new command validator requires exact two-decimal money. Existing prepared runs need a read-only precision and reconciliation preflight before they can be accepted by a future SQL command.
3. **No stable line identity exists.** The current line key is effectively the staff account ID. A normalized model should preserve that identity and enforce one line per run/account unless Finance explicitly confirms multiple lines per staff member are a real requirement.
4. **Line payment state is duplicated.** Each line has `paid` and `paid_at`, while the run has an overall paid status and timestamp. A future model must define whether payment is a whole-run event or supports partial payments. Do not infer partial-payment support from the per-line flags.
5. **Staff identity must be canonical.** The current `user_id` is an application account ID. A future SQL foreign key should reference the canonical account table only after the account/session cutover and account backfill are verified. Never reconcile staff using names, phone numbers, or mutable role labels.
6. **Historical line snapshots matter.** A payroll line is a financial snapshot, not a live view of current salary or role. Later changes to salary, role, or account status must not rewrite previously approved line amounts.

## Proposed normalized target (design only)

### payroll_runs

Retain the existing stable run identity and month ownership:

- `id`: stable text primary key or immutable external ID;
- `month`: validated `YYYY-MM`, unique;
- `status`: constrained to the supported state machine;
- `prepared_by`, `prepared_at`, `approved_by`, `approved_at`, `paid_by`, `paid_at`;
- `created_at`, `updated_at`, and optionally a version for optimistic concurrency.

### payroll_run_lines

- `id`: stable line ID;
- `payroll_run_id`: foreign key to the canonical run;
- `staff_account_id`: foreign key to canonical `app_accounts(id)` after account cutover;
- `base_etb`, `bonuses_etb`, `deductions_etb`, `net_etb`: exact `NUMERIC(18,2)` (or integer cents) values;
- payment state only if partial line payment is an approved business requirement;
- `created_at` and `updated_at`.

Default uniqueness: `UNIQUE(payroll_run_id, staff_account_id)`. Add a database check for nonnegative component amounts only after Finance confirms the allowed domain rules. Do not add a check that assumes excess deductions are impossible until the over-deduction policy is decided.

### Master-data relationships

- Salary history remains effective-dated; payroll preparation selects the applicable salary for the payroll month and copies the resulting amount into the immutable payroll line.
- Adjustments remain separately auditable source records; preparation copies the included, non-waived bonus/deduction totals into the line snapshot.
- Staff account role eligibility is evaluated at preparation time. The resulting line must not disappear or change when the account's role later changes.
- Prepared/approved run snapshots must retain actor IDs and timestamps. Approval should lock the exact prepared amounts; editing after approval requires an explicit controlled reversal/re-preparation process.

## Required read-only preflight before schema/cutover work

For every historical payroll run, report:

- invalid or duplicate run IDs and months;
- missing or duplicate staff account references;
- empty lines, duplicate staff members within a run, and malformed line fields;
- lines where deductions exceed gross pay (reported separately and blocked from cutover until Finance decides the policy);
- unsafe integer-cent intermediate gross/net arithmetic and unsafe aggregate run totals;
- non-finite, negative, or more-than-two-decimal money values;
- rows where `base + bonuses - deductions` differs from stored `net`;
- rows where deductions exceed gross and stored net was clamped to zero;
- run/line paid-state mismatches and missing or conflicting `PAYROLL:<runId>` ledger references;
- approved or paid lines whose source salary/adjustment records have since changed (report only; never rewrite snapshots).

The preflight must be read-only and must not emit personal data beyond stable internal IDs and aggregate counts in ordinary logs.

## Gates before implementation

1. Finance decides the excess-deduction and partial-payment rules.
2. Run the read-only preflight against a controlled, authorized snapshot; no production database access is assumed by this audit.
3. Review exact SQL types, constraints, indexes, foreign keys, and backfill mapping.
4. Rehearse migration and rollback against disposable/staging data.
5. Confirm canonical account/session migration and route authorization are complete in the controlled environment.
6. Only then propose a separate migration and SQL payroll prepare/approve/pay service. Keep the existing JSON route unchanged until a separately reviewed cutover is approved.

## Explicit boundary

This audit made no schema migration, no route change, no production database query or write, no deployment, and no merge.

## Follow-up identity-source trace (2026-12-20)

The source trace confirms the identifier path more precisely:

- `PayrollRunLine.user_id` is the application account ID used by the JSON account collection. The payroll preparation route builds lines from `db.accounts` and stores the selected account's `id` as each line's `user_id`.
- The same account ID is used by salary and payroll-adjustment records, and by the authenticated actor fields on payroll runs.
- The draft SQL account backfill preserves each valid legacy account's `id` unchanged as `app_accounts.id`; it does not generate a replacement ID. The SQL account/session migration defines `app_accounts.id` as a text primary key.
- The separate legacy Drizzle `users` table has a serial integer primary key and a distinct `uid`. Its presence in the schema is not evidence that payroll `user_id` refers to `users.id`; do not map payroll lines to that table.
- The current payroll SQL mirror stores line JSON as opaque text and does not enforce a foreign key from line payee IDs to `app_accounts`. Therefore a successful payroll mirror upsert does not prove that every line payee exists in the canonical SQL account set.

### Safe identity rule

For a future normalized `payroll_run_lines.staff_account_id` foreign key:

1. Preserve the exact legacy `PayrollRunLine.user_id` value.
2. Match it only to `app_accounts.id` produced by the approved account backfill, which itself preserves the legacy account ID.
3. Require exactly one matching account row. Missing IDs, duplicate source IDs, malformed IDs, and any collision with a different canonical identity must be quarantined.
4. Do not match by full name, email, phone, role, or the legacy `users` table's integer ID/`uid`.
5. Do not require the account to remain active or retain a payroll role for historical lines. Historical payroll lines are immutable financial snapshots; current eligibility is relevant to new payroll preparation, not historical identity resolution.
6. Before adding the foreign key, compare the complete set of payroll payee IDs with the complete, verified account-backfill ID set in a controlled snapshot. Report missing-account counts and affected run counts without exposing names or other personal fields in ordinary logs.

### Additional preflight gap

The existing `inspectPayrollRunSnapshot` validates line shape, duplicate payees, money arithmetic, and payment-state consistency, but it does not receive the canonical account snapshot and therefore cannot establish payee existence. Its `safeToApply` result must not be interpreted as identity-safe for normalized line insertion. A separate identity preflight should accept both payroll runs and the approved account-ID set, report missing/invalid/duplicate account references, and emit candidate line mappings only after the account backfill has passed its own preflight. It must remain pure and read-only.

### No normalized line mapper yet

A payroll line mapper was deliberately not added in this pass. Although the intended key is clear, a safe mapper needs the account-backfill result and the full controlled payroll snapshot together; neither a live account inventory nor an authorized production snapshot is available here. Building candidates from payroll JSON alone would create false confidence about foreign-key readiness. The existing `lines_json` mirror remains unchanged.

This follow-up was source inspection and documentation only. No production account or payroll data was queried, no database or migration was changed, and no route, merge, or deployment was performed.

## Implemented read-only payee identity preflight (2026-12-20)

`inspectPayrollPayeeIdentitySnapshot` now accepts two caller-supplied snapshots: legacy payroll runs and the exact canonical account IDs from a separately validated account-backfill plan. It:

- validates account IDs and blocks duplicate canonical IDs;
- validates each run's line collection and each line's `user_id` format;
- checks exact string membership only; it never joins on names, email, phone, or roles;
- counts missing account references, duplicate payees within a run, malformed runs/lines, and invalid IDs;
- returns aggregate counts only, without returning staff IDs or line mappings;
- reports `safeToApply` only when every identity check passes.

The function is pure and read-only. It does not query the database, create normalized lines, or write data. It deliberately does not decide whether the account-backfill plan itself is approved; the caller must pass the exact `preparedAccounts[].id` values from a separately reviewed and `safeToApply` account-backfill result. It also does not replace `inspectPayrollRunSnapshot`: both structural/financial preflight and payee identity preflight must pass before any future normalized-line backfill is considered.

Tests cover exact canonical matches, missing references, duplicate and malformed canonical IDs, malformed lines/runs, duplicate payees, and privacy-minimal aggregate output. The existing `test:payroll-run-preflight` script already targets this test file.

This is isolated preflight code and test coverage only. It is not wired into live routes or migration execution; no production snapshot, database, schema, deployment, or merge was touched.

## Preparation-actor preflight hardening (2026-12-20)

The pure payroll-run snapshot preflight now treats `prepared_by` as required preparation metadata. A missing, blank, or non-string preparation actor increments `inconsistentPreparationMetadata` and makes the snapshot unsafe to apply. This complements the existing required `prepared_at` timestamp check and the approval/payment actor and timestamp checks. A focused unit test covers a blank preparation actor.

This is a validation-only guard: it does not infer or repair historical actor identity, alter existing payroll records, or authorize SQL cutover. Any affected legacy run must be quarantined for review rather than assigned a guessed actor. CI for commit `3f13c26fe740f9abb8feb80c52138cf28a8fdf0b` completed successfully for both `verify` and `postgres-migration-smoke`.

## Payment-route idempotency and authority gap (2026-12-21)

### Current route behavior verified in `server.ts`

The inline `POST /api/payroll/runs/:id/pay` handler currently:

1. checks `markPayrollPaid` permission;
2. loads the payroll run from the JSON-backed application snapshot;
3. accepts only a run whose current status is `approved`;
4. mutates the run and each line to paid, adds the aggregate `PAYROLL:<runId>` finance transaction if absent, and creates staff notifications;
5. calls `saveDb()` and returns a 503 if that save throws;
6. starts `upsertSqlPayrollRun(run)` asynchronously and returns `{ run }` without awaiting the SQL mirror.

The route does not read an `Idempotency-Key` header, does not call `buildPayrollPayCommand`, `claimFinanceIdempotency`, or `completeFinanceIdempotency`, and does not post the payroll run and ledger mirror inside one SQL transaction.

### Consequences

- The existence of the SQL idempotency helper and its PostgreSQL tests does not establish idempotency for this HTTP endpoint.
- A successful HTTP response confirms the JSON save path, not completion of the asynchronous SQL mirror.
- A retry after the JSON save succeeds but before the client receives the response may encounter a run already marked paid and return the current approval-state error rather than replaying the original success response.
- The current helper's operation key is `payroll-pay:<runId>`; the request hash also includes the caller-provided idempotency key. A future route must define one stable retry contract and must not create a new key on retry.
- The current payment-command validator rejects lines where deductions exceed gross pay, while the prepare route clamps net to zero. These cases must remain blocked pending an explicit Finance rule; do not silently alter payroll amounts.

### Safe implementation gate

Do not wire the existing helper into the current JSON-first route as a superficial patch. The idempotency claim, payroll state transition, ledger entry, and stored replay response must commit on the same SQL connection and transaction. That requires a reviewed SQL-authoritative payment service (or an equivalent durable outbox design with explicit recovery semantics) and a controlled cutover plan for the JSON snapshot.

Before route integration, add HTTP/service-level tests proving:
- first request pays exactly once and returns the persisted response;
- concurrent requests with the same key cannot create duplicate payment/ledger effects;
- same key with a different canonical request is rejected;
- retry after a lost response replays the original result even though the run is already paid;
- transaction rollback leaves neither a paid run, ledger posting, nor completed idempotency record;
- authorization is checked before any financial write;
- notifications are emitted once or are safely deduplicated.

Until those gates are met, leave the live route unchanged. This is a source-level audit and implementation specification only; no production database was queried or changed, no runtime route was modified, and no deployment or merge was performed.

## Confirmed payroll compensation policy requirement (2026-12-21)

Finance confirmed the following business requirement:

- The employee's agreed base salary is protected by default and must not be reduced by penalties or deductions.
- Penalties and deductions are applied against commission by default.
- The deduction basis must be configurable by an authorized administrator so the academy can change the policy when needed.
- The selected policy must be validated and displayed before a payroll run is prepared; each prepared run must retain the policy/basis used so later setting changes do not silently rewrite historical or already-prepared payroll.
- Policy changes must be permission-controlled and auditable (who changed it, when, previous value, new value, and reason).
- If the applicable commission is insufficient to cover deductions, do not silently deduct from protected base salary, clamp values, or carry the excess forward. Block or flag the payroll line for finance review until an authorized decision is recorded.

Implementation note: this section records the confirmed business requirement only. It does not claim that runtime settings, audit history, or payroll calculation behavior have been implemented. The existing route and persistence architecture must be reviewed before changing runtime behavior.

## Runtime settings implementation gap (2026-12-21)

A follow-up source inspection of the current branch confirms the compensation-policy requirement is not yet represented in runtime code:

- `PayrollSettings` currently contains only `referral_default`, `referral_by_role`, and `supervisor_penalty`. It has no deduction-basis or commission-protection setting.
- `PUT /api/payroll/settings` validates and saves only those existing fields. It does not require a change reason and does not append a policy-change audit record.
- The Payroll page settings form initializes, loads, and submits only those same three fields; there is no administrator control for selecting the deduction basis.
- `PayrollRun` and `PayrollRunLine` do not retain a snapshot of the payroll settings or deduction basis used when the run was prepared. A later settings change therefore cannot currently be distinguished from the rules used for an older run.
- The current prepare route aggregates all non-waived deductions into one `deductions` amount and calculates `net = Math.max(0, base + bonuses - deductions)`. It does not distinguish commission from base salary as a deduction source. The current line model also does not have a separate commission amount.

### Required implementation sequence

1. Define the exact administrator-selectable deduction-basis options before coding. The confirmed default is commission only; the alternatives must be explicit so the system cannot accidentally treat base salary as commission.
2. Add validated settings with a safe default and backward-compatible loading for existing stored settings.
3. Add a required reason and an append-only audit history for each policy change, recording actor, timestamp, previous value, and new value. Restrict changes to the existing authorized payroll-settings permission (or a narrower permission if the permission model supports it).
4. Define and implement commission as a distinct payroll component, including its source and calculation rules. Do not infer commission from the existing `bonuses` total because bonuses and commission are not necessarily the same business concept.
5. Snapshot the selected deduction basis and relevant commission calculation inputs into each prepared payroll run. Re-preparing an unapproved run may use the current setting; approved or paid runs must remain unchanged.
6. Validate that deductions cannot reduce protected base salary under the default commission-only policy. If commission is insufficient, block/flag the affected line for Finance review; do not silently clamp, shift, or carry excess deductions.
7. Add tests for legacy settings defaults, permission denial, audit history, commission-only calculation, insufficient commission, policy changes between runs, and immutability of approved/paid runs.

### Implementation boundary

This inspection did not modify runtime code, settings, payroll records, database schema, or production data. The audit document is the only intended change in this follow-up. Runtime implementation remains pending the explicit definition of the alternative deduction-basis options.

### Persistence and payment-validator confirmation

A further inspection confirms the setting gap spans all current persistence layers:

- The seeded `PayrollSettings` object in `server/store.ts` has only referral defaults and supervisor penalty.
- The PostgreSQL `finance_settings` table currently stores only referral default, supervisor penalty, referral-by-role JSON, and update timestamp. `upsertSqlPayrollSettings` persists only those values.
- The existing `PayrollRunLine` shape has `base`, `bonuses`, `deductions`, and `net`; there is no commission field or deduction allocation field.
- `buildPayrollPayCommand` currently validates deductions against `base + bonuses`. It cannot enforce a commission-only deduction policy because commission is not represented as a separate amount in the command.
- Demo seed data includes a penalty deduction, so the new rule must be applied consistently to demo data, API validation, prepared runs, and payment validation—not only to a settings dropdown.

This means the safe implementation is a coordinated data-model/API/UI/SQL migration plus compatibility tests, not a UI-only toggle. Until that is done, the existing deduction calculation must not be described as commission-protected or as enforcing the new policy.

## Commission-source boundary and next required business definition (2026-12-21)

The source inspection found an important distinction that must be preserved before implementing the commission component:

- Existing referral adjustments are stored as type 'bonus' and source 'referral'; they are currently aggregated into the bonuses field.
- The application has no separate commission earning record, commission rate, commission basis, or commission amount on PayrollRunLine.
- Therefore, the existing referral bonus must not be silently relabeled as commission, and a new commission amount must not be guessed from bonuses or deductions.
- The confirmed policy can be implemented safely only after Finance defines what activity earns commission, which staff roles are eligible, and whether the amount is a fixed value or a percentage of a measurable base. These are calculation inputs, not merely UI labels.
- The confirmed default remains commission-only deductions, with base salary protected. Existing referral bonuses remain separate unless Finance explicitly decides otherwise.
- Until the commission source and calculation are defined, no runtime calculation, payroll setting, migration, or payment validator should be changed to pretend commission is available.

This is a documentation-only clarification. It does not change runtime behavior, existing payroll records, schema, or production data.

## Finance-confirmed commission earning sources (2026-12-21)

Finance confirmed that commission may be earned from both:

1. New student registration/enrollment.
2. Monthly staff performance.

These are separate earning sources and must be recorded distinctly from base salary and ordinary bonuses. The implementation must retain the source on each commission earning so payroll can explain and audit why the amount was earned. A new-student commission must be tied to a unique student/enrollment event to prevent duplicate awards. Monthly-performance commission must be tied to a defined performance period and approved result.

Still required before implementing commission calculations: define the amount or rate for each source, the eligible staff roles, the attribution rules when more than one staff member contributed to a registration, and the monthly performance metrics/approval method. Do not invent these values or infer them from referral bonuses.

The confirmed deduction default remains commission-only; the agreed base salary is protected. If commission is insufficient, the affected deduction remains subject to Finance review rather than reducing base salary.

This update records the two confirmed earning sources only. It does not change runtime behavior, payroll records, database schema, or production data.

## Finance-confirmed commission attribution and split rule (2026-12-21)

Finance confirmed that when more than one staff member contributes to a new-student registration, the administrator must be able to allocate that registration's commission among the contributing staff by percentage.

Required safeguards:

- The administrator records the eligible contributing staff accounts and each staff member's percentage share.
- The total allocation must equal exactly 100% before the commission can be submitted for approval.
- A single contributing staff member receives a 100% allocation.
- The allocation is tied to the unique student/enrollment event and its commission record; the same event must not create duplicate commission awards.
- The system records who created or changed the allocation, when, the previous and new shares, and the reason.
- Changes after approval or payroll preparation must not silently rewrite an existing commission or prepared payroll snapshot. Any correction requires a separately authorized, auditable adjustment.
- The percentage split determines each contributor's share of the calculated commission; it does not itself define the commission rate or fixed amount.

Still undefined: eligible staff roles, the fixed amount or percentage used to calculate the total commission for each source, attribution evidence/approval, and monthly-performance scoring criteria. These must be defined before runtime calculation changes.

This section records the approved allocation requirement only. It does not change runtime code, payroll records, database schema, production data, or deployment state.

## Finance-confirmed role eligibility configuration (2026-12-21)

Finance approved administrator-configurable role eligibility for commission earning. The system must therefore not hard-code one permanent list of eligible roles in the commission calculation.

Required behavior:

- An authorized administrator can enable or disable commission eligibility for each supported staff role, separately for each commission source: new-student registration and monthly staff performance.
- Eligibility changes require an explanation/reason and an append-only audit record with actor, timestamp, previous setting, and new setting.
- The effective eligibility configuration is evaluated and snapshotted when the commission is awarded/approved. Later role or setting changes must not silently alter already-approved commission or prepared payroll.
- The system must validate that the selected contributing staff account is active and has an eligible role for the relevant source at the time of attribution/approval. If a contributor is ineligible, block the allocation and request authorized correction; do not silently reassign their share.
- For registration commissions split across contributors, every contributor must independently satisfy the source-specific role eligibility rule, and the allocation shares must still total exactly 100%.
- Monthly-performance eligibility is evaluated separately from registration eligibility; a role may be enabled for one source and disabled for the other.
- Only authorized administrators may change role eligibility. The UI must make the active source-specific rules visible before commission approval and payroll preparation.

Still to be defined: the actual eligible role selections, commission amount/rate for each source, attribution evidence and approval authority, and monthly performance metrics/scoring. These remain configuration/business decisions; this approval does not set any role as eligible by default or establish a commission rate.

This records the approved configuration requirement only. It does not change runtime code, existing commission or payroll records, database schema, production data, deployment, or merge.

## Finance-confirmed initial commission-eligible roles (2026-12-21)

Finance specified that the initial staff roles eligible to earn commission are:

- Operator.
- Supervisor.

These roles are the approved initial eligible roles for the confirmed commission sources: new-student registration and monthly staff performance. The system must validate eligibility by the staff account's role at the relevant attribution/approval time. The previously approved administrator-configurable, source-specific eligibility controls remain in force: an authorized administrator may change eligibility for future awards with a required reason and append-only audit record. Such a change must not rewrite already-approved commission or prepared payroll snapshots.

No other role is eligible by default unless an authorized administrator explicitly enables it under the audited settings process. This role decision does not define commission rates/amounts, attribution evidence, or monthly performance scoring.

This records the initial role decision only. It does not change runtime code, payroll records, database schema, production data, deployment, or merge.

## Finance-confirmed commission approval authority and calculation methods (2026-12-21)

Finance confirmed the following business rules:

- **Approval authority:** Finance is the designated approver for commission awards before they are finalized for payroll.
- **Calculation methods:** The system must support both configurable methods:
  1. Fixed amount in ETB.
  2. Percentage rate applied to a defined, recorded calculation base.
- The authorized administrator configures the applicable method and amount/rate separately for each commission source (new-student registration and monthly staff performance). The method and its inputs must be visible and snapshotted on each approved commission record.
- A percentage commission cannot be calculated until Finance defines the measurable calculation base for that source. Do not assume tuition, registration fee, or another amount without an explicit decision.
- The Finance approver, approval timestamp, selected method, configured amount/rate, calculation base (when percentage applies), resulting commission amount, and any correction reason must be auditable.
- Approval must validate the contributor role eligibility and, for a registration split, that all contributor shares total exactly 100%.

This decision establishes that both calculation methods are supported as alternatives selectable per source; it does not require applying both methods to the same commission award simultaneously. The actual ETB amounts, percentage rates, and percentage calculation bases remain to be defined.

This records business rules only. It does not change runtime code, payroll records, database schema, production data, deployment, or merge.

## Finance-confirmed registration commission eligibility and percentage base (2026-12-21)

Finance confirmed the registration-commission threshold and percentage basis:

- A new-student registration qualifies for registration commission only when the enrollment/payment covers **more than three months**. Exactly three months does not meet the “more than three months” threshold.
- When percentage calculation is selected for this source, calculate the percentage from the **actual registration/tuition amount paid for the qualifying period of more than three months**, not from an assumed fee or an unpaid invoice.
- The qualifying paid amount and covered period must be recorded as evidence on the commission record and retained in its approval snapshot.
- Finance approval remains required before the commission is finalized.
- The fixed-ETB method remains an available alternative; this threshold defines eligibility for registration commission and does not set the fixed amount or percentage rate.

The precise treatment of discounts, refunds, partial payments, cancellations, and later extensions is not yet defined. Do not calculate commission on unpaid amounts or silently revise an approved commission if a payment is later refunded or reversed; require an auditable Finance adjustment.

This records the confirmed rule only. It does not change runtime code, payroll records, database schema, production data, deployment, or merge.


## Finance-confirmed refund and commission adjustment policy (2026-12-21)

Finance approved the following treatment for refunds affecting registration commission:

- **Before commission approval:** If a payment is refunded before Finance approves the commission award, calculate the commission only on the amount actually retained after the refund. The refunded portion is excluded from the percentage calculation base. If the remaining retained amount or qualifying covered period no longer meets the registration-commission eligibility rule, do not approve the award.
- **After commission approval:** Do not edit, overwrite, or delete the original approved commission record or its approval snapshot. Record the refund impact as a separate Finance adjustment linked to the original commission/enrollment event.
- **Adjustment approval:** A Finance-authorized approver must review and approve the adjustment before it changes payroll commission balances. Record the reason, source transaction/refund reference, amount, actor, approver, and timestamps in an append-only audit trail.
- **Protected salary:** A refund adjustment must never reduce the employee's protected base salary. If the adjustment cannot be absorbed by available commission, block or flag it for Finance review; do not silently deduct from base salary or carry the amount forward without an explicit approved rule.
- **Historical integrity:** Already-approved commission and prepared/approved/paid payroll snapshots remain unchanged. Any correction is represented by a separately authorized adjustment.

This policy complements the existing rule that registration commission eligibility requires coverage of more than three months and that percentage commission is based on the actual amount paid for the qualifying period. It does not set commission rates or fixed amounts.

This records the approved business rule only. Runtime refund handling, commission adjustment records, approval workflow, and payroll integration remain unimplemented until separately designed, tested, and reviewed. No production data, schema, deployment, or merge was changed by this documentation update.
