# Tuition arrears calculation review

## Status

Code review only. No application logic, production records, database schema, or deployment was changed.

## Confirmed current behavior

- The finance tuition endpoint calculates arrears as a list of unpaid calendar months from a student's start month through the current Ethiopia business month.
- A month is considered paid when any record exists in `studentTuitionPayments` for that student and `covered_month`. The current calculation does not compare the payment amount with a fee due.
- The student portal uses the same month-presence rule.
- `paid_months` is captured during registration and copied into the PostgreSQL student-level finance summary, but it is not used by either arrears calculation.
- Registration may set `fee_amount_etb` to the course monthly fee multiplied by `paid_months`. If no explicit fee is supplied, the SQL resolver may instead treat `fee_amount_etb` as a student fee amount, or derive a monthly rate from the course with a 1,500 ETB fallback.
- Student edits can change `start_date`, `paid_months`, `enrollment_type`, and `fee_amount_etb`, but there is no accompanying historical fee-change record in the reviewed route.
- Tuition payment creation currently prevents more than one payment record for a student/month. It does not support installments or partial payments for the same month.

## Risks

1. A student with a partial payment is treated as fully paid for that month.
2. A student with a full payment record is treated as fully paid even if the recorded amount is below the applicable fee.
3. The existing `fee_amount_etb` field does not have one proven meaning across registration, edits, and SQL summary resolution. It must not be assumed to be a monthly recurring charge.
4. Legacy `paid_months` is not evidence of a cash receipt. Automatically turning it into payment credit could create false income or erase legitimate arrears.
5. A student's current course fee may not represent the fee that applied in earlier months.
6. No confirmed discount, scholarship, waiver, pause, or fee-effective-date model was found in the reviewed student and tuition routes.

## Safe design direction

- Keep the existing month-presence arrears output until fee policy and historical data are reconciled; label it as unpaid-month count, not a verified money balance.
- Introduce an explicit monthly tuition charge/rate with effective-from and effective-to dates, or immutable per-student/per-month charge records.
- Calculate each period's outstanding amount as approved charge plus approved adjustments, less posted payments and approved credits/waivers. Keep currency explicit; ETB remains the current base currency.
- Permit partial payments only after the data model and receipt/ledger transaction flow can represent multiple payment allocations for one student/month.
- Preserve legacy `paid_months` as an unresolved historical field until Finance can verify its meaning against receipts, payment records, and ledger entries. Do not fabricate receipt or income records from it.
- Record fee changes, discounts, scholarships, waivers, pauses, and corrections with effective dates, actor, reason, and audit history.
- Reconcile existing student fee values and payment records in a staging copy before enabling amount-based arrears.

## Decisions needed before implementation

1. Does `fee_amount_etb` mean a monthly tuition rate, a registration package total, or a manually agreed total?
2. When a student registers with `paid_months`, does that mean months already paid, months included in a package, or an initial amount to be invoiced? What evidence confirms it?
3. Can fees vary by student, course, or month, and should a fee change affect earlier months?
4. Are discounts, scholarships, waivers, pauses, or leave periods allowed? Who approves them?
5. Should multiple partial payments be allowed for one student/month?

Until these are confirmed, changing the arrears formula would risk overstating or understating student balances. The next safe implementation step is to define the fee policy and a read-only reconciliation report, then test it against anonymized/staging records before changing the live calculation.
