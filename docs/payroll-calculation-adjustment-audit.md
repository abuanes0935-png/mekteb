# Payroll Calculation and Adjustment Audit

Date: 2026-12-20
Branch: `chatgpt/al-falah-review-fixes`

## Scope and safety

Static inspection of the payroll salary, adjustment, referral, penalty, waiver, preparation, and payment paths, including the pure payment-command validator. No production database or payroll records were accessed. No runtime code, schema, migration, or deployment was changed.

## Calculation path confirmed

- The effective salary for a month is the latest salary record for the account whose `effective_from` is on or before the last calendar date of that month. Missing salary defaults to ETB 0.
- Payroll preparation includes only active accounts with a role in the configured payroll staff role list.
- It selects adjustments for the same account and month where `waived` is false.
- Bonus adjustments are summed into `bonuses`; deduction adjustments are summed into `deductions`.
- Each line is calculated as `net = max(0, base + bonuses - deductions)`.
- The payroll payment route's aggregate expense is the rounded sum of line `net` values. The pure `buildPayrollPayCommand` validator separately checks each line in integer cents and sums those net cents.
- Referral bonuses are automatically created when a pending student transitions to approved and has a referrer. The referrer's first role selects `referral_by_role`, falling back to `referral_default`; the adjustment month is the approval timestamp's month.
- A supervisor penalty adjustment is automatically created when a student leaves for a reason marked `counts_penalty` and the student's group has a supervisor. The adjustment month is the leave timestamp's month.
- Waiver sets `waived=true` and records reason, actor, and timestamp. The route does not restrict waivers to penalty adjustments; it can waive any adjustment found by ID.

## Findings

### High: over-deduction produces a payroll line rejected by the payment validator

Preparation clamps negative net to zero but retains the full deduction amount. The payment-command validator requires `base + bonuses >= deductions` and requires `net = base + bonuses - deductions`. For example, base ETB 500, bonuses ETB 0, deductions ETB 600 prepares a line with net ETB 0, but the validator rejects it because gross is below deductions and the arithmetic does not reconcile.

This is a deterministic mismatch between the payroll preparation formula and the stricter payment-command contract. The current Express pay route does not call that pure validator, but any future SQL-authoritative command using it will reject such existing prepared/approved lines.

**Required decision:** choose an explicit policy for over-deduction (reject preparation pending review, cap collectible deductions and preserve the remainder as carried forward, or use a separately approved debt/negative-net model). Do not silently change the stored deduction or net calculation without a business rule and migration/reconciliation plan.

### High: money write routes accept sub-cent precision

Salary, manual adjustment, and payroll settings validation checks finiteness and sign but does not require ETB values to be representable as integer cents. Referral and penalty settings can therefore generate fractional-cent adjustments. Payroll preparation sums JavaScript numbers, while the payment command rejects values that do not convert exactly to integer cents.

**Required invariant:** validate all persisted ETB salary, adjustment, referral, and penalty amounts at write boundaries as finite, non-negative/positive as appropriate, safe integer cents. Keep calculation and aggregation in integer cents (or a single exact decimal implementation) rather than relying on floating-point summation and final rounding.

### Medium: waiver scope is broader than the route's penalty-oriented permission name

The endpoint is named `/api/payroll/adjustments/:id/waive` and is guarded by `waivePenalty`, but it accepts any adjustment ID and does not check that the adjustment source/type is a penalty. It can therefore waive manual or referral bonuses and deductions as well as penalties. It also does not check whether the relevant payroll month has already been prepared, approved, or paid.

A prepared run is a snapshot: changing the source adjustment does not mutate its existing lines; re-preparation is allowed only while status remains prepared. Approved and paid runs are not recalculated by this route.

**Required decision:** define whether waiver is intended for penalties only or for all adjustment classes. If all adjustments are waivable, rename/align permission semantics and record an auditable reversal/waiver event. Define a cutoff policy for waivers after preparation and ensure approved/paid snapshots remain immutable.

### Medium: zero-net and all-zero payroll need an explicit settlement policy

The preparation formula permits zero-net lines and even a run whose total is zero. The payment route marks all lines and the run paid, but creates a payroll expense row only when aggregate total is positive. This remains the previously documented zero-settlement gap; no cash expense should be inferred from a zero total.

## Safe next steps

1. Decide and document the over-deduction business rule before changing calculation or payment validation.
2. Add shared exact-cent validation to every payroll money write path and automatic referral/penalty creation path.
3. Decide whether adjustment waiver applies to penalties only or all adjustment types; align authorization, audit events, and effective timing.
4. Add tests covering over-deduction, sub-cent values at each write boundary, fractional referral/penalty settings, waivers across adjustment sources and payroll statuses, zero-net lines, and zero-total runs.
5. Reconcile existing prepared/approved snapshots before introducing stricter validation into a production payment command.

## Explicit exclusions

No live data was inspected. No payroll calculation, waiver, payment route, database schema, migration, production record, or deployment was changed. This audit is documentation only.
