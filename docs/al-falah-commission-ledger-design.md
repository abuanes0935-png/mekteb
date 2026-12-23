# Al-Falah Academy — Commission Ledger Design

**Status:** Partial implementation on the review branch; not production-enabled and not a release approval.
**Branch:** chatgpt/al-falah-review-fixes

## 1. Scope and non-goals

This design defines the persisted commission ledger and its lifecycle. It does not authorize payment, change payroll, migrate a production database, or make any current tuition payment commissionable.

Commission has exactly two business sources:
1. New student registration/enrollment.
2. Monthly staff performance.

The existing referral payroll bonus remains a separate bonus and must not be converted into commission.

## 2. Registration event boundary

A monthly tuition payment is not, by itself, a new registration event. A payment can qualify only when it is explicitly linked to a distinct, approved enrollment event and the amount is verified as received.

Required enrollment event identity:
- immutable enrollment event ID;
- student ID;
- enrollment/registration timestamp;
- event status (pending, confirmed, cancelled);
- source payment IDs and verified retained amount;
- actor who confirmed enrollment and confirmation timestamp.

A student record creation, trial-class request, invoice, unpaid amount, recurring tuition payment, or client-side payment success must not independently create a commission.

The qualifying registration event is confirmed only after the server has verified the corresponding receipt and the enrollment has been approved. If the current payment model cannot distinguish an initial enrollment fee from recurring tuition, no commission is awarded until that distinction is explicitly stored and validated.

## 3. Persisted records

### 3.1 Commission rule

Each rule should have:
- stable ID and source (registration or performance);
- enabled flag and effective-from / effective-to dates;
- eligible roles (initially configurable, with Operator and Supervisor as possible roles);
- calculation method (fixed ETB or percentage);
- fixed amount or percentage rate, with only the active method populated;
- currency fixed to ETB for this platform;
- creator, updater, timestamps, and append-only change history.

Rates, amounts, and performance metrics are owner decisions and must not be invented. Rule changes affect only events whose qualifying timestamp falls within the rule's effective window. A payroll run snapshots the exact rule and result used.

### 3.2 Commission earning

Each earning should contain:
- stable earning ID and idempotency key;
- source type and immutable source event ID;
- employee ID and role snapshot at event time;
- contribution description / evidence reference;
- rule ID and immutable rule snapshot;
- eligible base amount, rate/method, calculated amount, and currency;
- status (pending_review, approved, rejected, adjustment_required, settled);
- creator, reviewer, timestamps, reason, and evidence;
- payroll month and payroll run reference only after allocation to a run.

Uniqueness must be enforced on (source_type, source_event_id, employee_id, rule_id) or an equivalent stable idempotency key. Replays must return the existing earning, not create another.

### 3.3 Contributor allocation

A registration event can have one or multiple contributors. Each allocation stores employee ID, role snapshot, percentage share, evidence, and amount. Shares must be positive and total exactly 100.00% using integer basis points (10,000 total). A single contributor receives 10,000 basis points.

Reject duplicate employee allocations, ineligible roles, invalid employment dates, zero/negative event amounts, and allocation totals other than 10,000 basis points. Eligibility has no service waiting period; role, contribution, and qualifying event are the criteria.

## 4. Lifecycle and financial controls

1. **Capture:** create an immutable source event after server-side verification.
2. **Calculate:** select the effective rule and calculate in integer cents / basis points.
3. **Review:** Finance verifies event, contributor evidence, role eligibility, and allocation.
4. **Approve:** an authorized approver approves; requester cannot approve their own request.
5. **Payroll allocation:** only approved, unsettled earnings may be included in a prepared payroll run.
6. **Settlement:** mark settled only when the associated payroll run is paid; preserve the run and payslip reference.

Pending or rejected earnings must not enter payroll. No UI-only gate is sufficient; every transition is enforced in the API.

### Refunds and reversals

- Before approval: recompute the earning using the retained, verified amount; if the retained amount is zero, reject/cancel the pending earning with an audit reason.
- After approval: do not edit or delete the earning. Create a Finance Adjustment with source earning ID, refund evidence, amount, reason, requester, approver, and before/after balance.
- After payroll settlement: never rewrite the paid run. Record a separate approved adjustment in the next permissible accounting/payroll period.
- A refund event must itself be idempotent and linked to the original payment and enrollment event.

### Payroll protections

- Commission remains separate from base salary and legacy bonuses.
- Base salary is never reduced.
- Default deductions apply to eligible commission only; excess is outstanding for Finance review.
- A payroll run snapshots earning IDs and amounts so a later rule change or refund cannot silently rewrite history.
- Approved or settled earning records are immutable except through append-only, approved Finance Adjustment records.

## 5. Authorization

- Admin: manage commission rules only with explicit permission; review/approve rule changes as configured.
- Finance: verify source events, review evidence, approve/adjust commission, and reconcile settlement only with explicit permission.
- Operator, Supervisor, and other staff: read only their own commission records and evidence they submitted; no access to other staff records.
- A supervisor does not automatically see team member commission.
- All privileged reads and writes, approvals, rejected transitions, and adjustments are audit logged.
- Backend ownership checks are mandatory; hiding controls in the UI is not authorization.

## 6. Persistence and transaction requirements

The current JSON state plus asynchronous SQL mirror pattern must not be used as the final authority for commission or finance-critical posting.

Before enabling this feature:
- define normalized SQL tables and constraints for rules, rule history, source events, earnings, allocations, adjustments, and audit events;
- use one database transaction for source-event confirmation, earning creation, allocation creation, and required ledger posting, or a durable outbox with deterministic reconciliation;
- enforce unique idempotency constraints in the database, not only in application memory;
- use foreign keys and restrictive delete behavior for approved/settled records;
- add migration up/down scripts and test them against a disposable database;
- define recovery for partial failures, retries, concurrent approvals, and SQL/JSON divergence;
- ensure backups and restore procedures include the commission ledger and audit trail.

Do not add production data or run a production migration as part of this specification.

## 7. Required tests before activation

- recurring monthly tuition payment does not create registration commission;
- initial enrollment event requires approved enrollment and verified received funds;
- unpaid invoice and client-only success do not qualify;
- multiple payment retries produce one event and one earning per contributor;
- one contributor gets 100%; split allocations sum exactly 100%;
- invalid/duplicate/ineligible contributors are rejected;
- eligibility begins from employment start date with no waiting period;
- rule effective dates and historical snapshots remain stable;
- fixed ETB and percentage calculations use integer money arithmetic;
- pre-approval refund recalculates against retained amount;
- post-approval refund creates adjustment and never mutates approved earning;
- only approved earnings enter payroll; settled earnings cannot be paid twice;
- base salary remains unchanged when deductions exceed commission;
- staff cannot read another staff member's earning;
- requester cannot approve own earning or adjustment;
- transaction rollback and concurrent duplicate requests preserve one consistent result.

## 8. Review-branch implementation status

The review branch now contains:
- normalized commission rule, source-event, earning, adjustment, and audit tables;
- effective-dated fixed-ETB / percentage rule creation, disabled by default;
- authenticated own-record versus privileged all-record read scope;
- pending source-event capture, privileged verification, cancellation/reversal lifecycle, contributor allocation and earning calculation;
- pending earning approve/reject transitions and append-only adjustment request/approval records for commission increases, decreases, refunds and accounting corrections; approved refunds/decreases cannot exceed the remaining earning balance;
- event-date and evidence-reference storage, event-date rule selection, and idempotency keys;
- audited rule retirement and effective-window closure so future rule versions do not invalidate historic event eligibility;
- disposable-PostgreSQL migration smoke tests and CI commands for commission calculation, access, schema and HTTP route tests;
- feature-flagged API mounting, disabled unless explicitly enabled.

Important limitations that remain before activation:
- Source-event creation is currently a privileged, evidence-attested API operation. It does not yet prove the submitted enrollment event against the canonical student/enrollment/payment records. A recurring tuition payment must not be accepted as a new enrollment merely because the caller labels it so; this requires a server-side link to a canonical approved enrollment and verified retained payment.
- Contributor employee IDs, role snapshots, and employment start dates are currently submitted by privileged Finance/Admin. They are not yet resolved against a canonical normalized employee identity/employment table. Do not treat this as independent employee eligibility verification.
- Performance-event evidence and metric thresholds remain an authorized business decision; no criteria or rates are seeded.
- Approved adjustment records are append-only, but the resulting net commission balance is not yet included in a normalized payroll settlement calculation.
- Commission earnings are not yet snapshotted into normalized payroll run lines, and the existing JSON payroll preparation route still passes zero commission. No commission is currently payable through payroll.
- Admin/Finance UI for rule management, event review, earning review, adjustment review, and staff self-service screens is not complete.
- Commission calculation, access/scope, schema consistency, API route, disposable-PostgreSQL migration smoke, TypeScript, and production-build checks have passed in CI on the current review-branch revision. This does not establish production data parity or prove the end-to-end payroll settlement path. Additional concurrency/rollback and canonical-source integration tests remain required.

## 9. Activation gate

This design is not complete implementation. Do not expose commission as payable until normalized persistence, API authorization, Admin rule management, Finance review, refund/adjustment workflows, payroll snapshot integration, audit history, and all required tests are implemented and verified.


## Correcting a source event before earnings exist

Finance/Admin may correct the business date, received amount, student link and evidence reference while a source event is pending, verified or cancelled, but only while no commission earning row exists. The correction keeps the original source identity, records old and new values and the actor/reason in the audit log, clears the prior verifier and returns the event to pending. Finance must verify the corrected event again before any earning can be created.

For an already verified event, lowering the amount is not a generic correction: it must use the pre-approval retained-payment refund route. This prevents source correction from bypassing the percentage recalculation or fixed-fee refund policy. A verified amount increase may be corrected only before earnings exist and always returns the event to pending for new verification.

A source event with any earning row is not eligible for detail correction. A pre-approval percentage refund uses the retained amount to recalculate pending earnings; a fixed-ETB partial refund is blocked until Finance defines its treatment. Full refunds reject pending earnings and reverse the event. Already-approved/settled earnings must use audited Finance adjustments. Reversed events cannot be reopened through the correction workflow.


## 10. Settlement policy gates — not yet approved

The accounting-direction migration makes accounting corrections explicit, but it does not decide how adjustments affect payroll. Before implementing or enabling settlement, Finance/Admin must approve and document all of the following:

1. **Balance calculation:** whether the payable commission balance is calculated per earning or per employee/payroll period; how approved increases, decreases, refunds, and accounting corrections combine; and the exact point at which a negative balance is blocked or carried as a separately tracked receivable. The system must never silently reduce base salary.
2. **Adjustment limits:** the current route caps approved commission decreases/refunds against the original earning. Finance must decide whether increases can offset earlier decreases/refunds and whether accounting corrections have a separate cap. Until this is settled, do not assume the pure normalization helper is a complete balance policy.
3. **Period assignment:** an adjustment approved after a payroll month is closed must be assigned either to a separately approved next-period adjustment run or to a formally reopened period. The paid payroll snapshot must never be edited. This choice must be explicit and audited.
4. **Atomic settlement:** payroll preparation, earning reservation/allocation, adjustment inclusion, payment posting, and idempotency response must be committed as one SQL-authoritative transaction (or an equivalent durable transactional outbox design). The existing JSON-first asynchronous SQL mirror is not sufficient.
5. **Concurrency:** lock or atomically claim each approved earning/adjustment so two concurrent payroll runs cannot settle it twice. Retries must return the original result.
6. **Canonical identity/source parity:** resolve employees, employment dates, effective-dated roles, enrollment IDs, and retained payment amounts against canonical records before any earning is considered payable.

Until these gates are resolved and tested, keep the commission feature flag disabled and do not include commission in payroll payment totals.
