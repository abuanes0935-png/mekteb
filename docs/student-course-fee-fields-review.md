# Student and course fee fields: verified behavior

## Review scope

Static source review on `chatgpt/al-falah-review-fixes`. No production data or application behavior was changed.

## Verified facts

- Course records have a `monthly_fee_etb` field. The course form initializes its default to 1,500 ETB.
- Student registration initializes `paid_months` to 1 and leaves `fee_amount_etb` blank by default.
- Student registration computes `fee_amount_etb` from an explicit entered fee when present. Otherwise, for a regular student with a course and a valid `paid_months`, it stores course monthly fee multiplied by `paid_months`.
- The SQL helper `resolveStudentTuitionEtb` treats a positive `fee_amount_etb` as the student's resolved fee. If absent, it derives course monthly fee multiplied by `paid_months`, defaulting to one month.
- The student edit route permits changing `start_date`, `paid_months`, and `fee_amount_etb`, but the reviewed route does not create an effective-dated fee history for those changes.
- The current arrears endpoint does not use course fee or student fee fields; it only counts months without a payment record.

## Interpretation

The code proves that `fee_amount_etb` is calculated as a package-like total at registration in one path, but the SQL resolver exposes it as a generic resolved fee. It does not prove whether staff intend it to mean a monthly fee, a package total, a prepayment amount, or a manually agreed total. Likewise, the default `paid_months = 1` does not prove that a month has actually been paid; payment records are handled separately.

## Required policy before coding

1. Separate the recurring monthly rate from any package or agreed total. Do not overload one field for both meanings.
2. Store the monthly rate and its effective period so historical fee changes do not rewrite prior months.
3. Treat actual posted payment records and their allocations as the only evidence of money received.
4. Keep registration package entitlements/prepaid periods separate from receipts and income ledger entries.
5. Preserve old values for audit and reconcile them manually or through a reviewed migration; do not auto-convert `paid_months` into money or receipts.

## Recommended target model

- `monthly_tuition_rate_etb`: recurring amount for a student/course, with effective-from and effective-to dates.
- `tuition_charges`: one charge per student and billing period, with amount, currency, policy source, and status.
- `tuition_payment_allocations`: links a posted payment to one or more charges, supporting partial and advance payments.
- `tuition_adjustments`: approved discounts, scholarships, waivers, pauses, and corrections with reason, approver, and effective period.
- `tuition_payments`: immutable receipt/payment facts; corrections use reversals rather than editing history.

ETB remains the base currency. No foreign-exchange conversion or card/payment gateway integration is proposed in this review.

## Safe next step

Agree on the meaning of the old fields and create a read-only reconciliation preview from a staging copy. Only after Finance signs off should a migration or new amount-based arrears calculation be considered.
