# Payroll Run Migration Preflight

Read-only, aggregate-only validation for legacy JSON payroll runs.

## Checks
- Unique run IDs and one payroll run per YYYY-MM month.
- Supported states: prepared, approved, paid; required preparation timestamp and state-dependent approval/payment actor and timestamp metadata.
- Well-formed line records and no duplicate staff payee within a run.
- Non-negative ETB monetary values representable to two decimal places.
- Each line's net amount reconciles in cents as max(0, base + bonuses - deductions).
- Paid/unpaid line state and timestamps agree with the parent run state.
- Paid zero-total runs are counted separately as review items; Finance reconciliation excludes zero-value payroll expense postings from cashflow totals.

## Boundaries
- Account existence and role validation remains in studentParentDomainPreflight.ts.
- This check does not infer historical payroll payments from line flags or status.
- It does not create missing ledger events, replay supervisor penalties, or recalculate historic runs.
- A clean result is structural validation only, not proof that cash was disbursed or JSON and SQL mirrors agree.
- No production database, live payroll record, migration, or deployment is accessed.
