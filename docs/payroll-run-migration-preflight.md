# Payroll Run Migration Preflight

This is a read-only, aggregate-only validator for legacy JSON payroll runs. It does not change routes, payroll records, SQL schemas, or production data.

## Checks
- Stable non-empty run IDs, YYYY-MM periods, and supported states: prepared, approved, paid.
- Required preparation timestamp and state-dependent approval/payment actor and timestamp metadata.
- Line structure, staff account identifier shape, and paid/unpaid consistency with the parent run state.
- Non-negative ETB monetary values representable to two decimal places.
- Each line's net amount reconciles in cents as max(0, base + bonuses - deductions).
- Paid zero-total runs are counted separately as review items. The finance reconciliation report excludes zero-value payroll expense postings from cashflow totals.

## Boundaries
- Account existence and role validation remains in studentParentDomainPreflight.ts.
- This check does not infer historical payroll payments from line flags or status.
- It does not create missing ledger events, replay supervisor penalties, or recalculate historic runs.
- A clean result is structural validation only, not proof that cash was disbursed or JSON and SQL mirrors agree.
- No production database, live payroll record, migration, or deployment is accessed.
