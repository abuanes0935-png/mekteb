# Al-Falah Academy Commission Integration Boundary

## Current verified architecture

- Student registration is currently persisted to the application JSON store by `POST /api/students`.
- The registration handler creates a student in `pending` status and starts an asynchronous SQL mirror to `finance_tuition_records`.
- The student-registration write and SQL mirror are not one atomic transaction.
- The normalized tuition payment service records posted payments in the SQL tuition ledger after Finance review.
- The tuition payment ledger represents tuition/billing payments. It is not proof that a new student enrollment fee was paid.
- Commission SQL routes are feature-flagged and remain disabled unless `AL_FALAH_COMMISSION_SQL_ENABLED=true`.

## Required registration commission source event

A registration commission must be created only when all of these conditions are true:

1. The student has an authoritative, unique enrollment identity.
2. The qualifying enrollment fee/payment is explicitly classified as a new-enrollment event, not a recurring monthly tuition payment.
3. Finance has verified the payment and the event amount is the actual amount received, net of reversals/refunds known at that point.
4. The event carries a stable source payment ID and student ID.
5. The event is projected into the commission ledger idempotently and is auditable to the original payment and reviewer.
6. Contributor allocation totals exactly 10,000 basis points (100%); employee eligibility begins no earlier than their employment start date and has no arbitrary waiting period.

## Safe integration design

Do not call the commission router directly from the existing JSON-store student-registration handler. Do not create a commission event merely because a student record was created, approved, or mirrored to the tuition table.

Before automating registration commissions, introduce an authoritative enrollment-payment workflow in SQL (or a transactionally durable outbox written in the same transaction as the authoritative enrollment/payment record). The transaction must persist the payment state and its commission-source outbox event together. A worker may then project the outbox event into `commission_source_events` using a unique source identity and idempotency key. The worker must retain retry state and audit metadata; duplicate delivery must not create duplicate earnings.

The event metadata must explicitly include `event_type: "new_enrollment"`. Recurring tuition must use a different event type and must be rejected by the registration commission calculation.

## Payroll settlement boundary

The current payroll master remains the JSON-store workflow with an asynchronous SQL mirror. Commission earnings are in SQL. Therefore, simply reading SQL earnings and then writing the JSON payroll run would create a cross-store consistency gap.

Do not wire commission amounts into payroll until payroll preparation, commission reservation/settlement, and payroll-run persistence can be committed atomically in one authoritative SQL transaction (or a durable outbox protocol with idempotent reconciliation). The transaction must:
- lock the target payroll month and eligible approved commission earnings;
- snapshot registration and performance commission separately;
- mark each included earning against one payroll run exactly once;
- calculate commission-only deductions without reducing protected base salary;
- preserve unpaid/held commission as outstanding, with an auditable reason;
- prevent a paid payroll run from being silently rewritten;
- expose a reconciliation report for orphaned, duplicated, or unsettled earnings.

## Employee identity boundary

The current commission API uses authenticated account IDs as employee IDs. The existing account model does not carry a canonical employment-start date or employment-status history. Do not trust an arbitrary client-supplied employment date for production commission eligibility. Before automated earnings creation, add a server-authoritative staff employment record (start date, status, effective dates, actor, audit history) and resolve employee identity from authenticated accounts.

## Performance commission boundary

Performance commission rules can be configured, but approved performance metrics and thresholds have not yet been decided. Do not invent fixed targets or percentages. Add evidence capture and administrator-configurable metric definitions only after the business criteria are approved. Existing source-event verification and earning review remain mandatory.

## Release gates

- Keep commission feature flag off in production until the commission schema migration is deployed and verified.
- Do not merge or deploy this review branch without explicit approval.
- Do not run production migrations as part of this work.
- Enable registration automation only after the authoritative enrollment-payment workflow and integration tests exist.
- Enable payroll settlement only after atomic SQL settlement tests cover concurrency, duplicate delivery, reversals, refunds, and protected base salary.
