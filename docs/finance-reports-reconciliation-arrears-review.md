# Finance Reports, Ledger Reconciliation, and Tuition Arrears Review

Date: 2026-12-18
Branch: `chatgpt/al-falah-review-fixes`

## Scope and safety

Static review of the finance transaction endpoint, finance overview, tuition payment/arrears endpoint, and the Finance page display. No live database or production records were accessed. No financial data, schema, or deployment was changed.

## Findings

### High: Finance totals are assembled from more than one data source

The Finance overview synchronizes and reads SQL-backed payroll and exam-payment data when synchronization succeeds, with a consistent JSON fallback for those SQL-backed totals. However, approved and pending tuition totals are calculated directly from the JSON collections. The transaction ledger endpoint reads the PostgreSQL finance transaction ledger after syncing the JSON snapshot.

This means the overview's tuition totals, transaction ledger totals, and other finance totals do not all share one authoritative read source. A failed or delayed mirror sync, or a JSON/SQL discrepancy, can make different Finance screens disagree even though each endpoint responds successfully.

**Recommendation:** Establish a single authoritative finance ledger in PostgreSQL. Build overview totals, income/expense reports, tuition totals, payroll totals, and reconciliation summaries from one consistent database snapshot. Until then, label source and sync status clearly and do not present cross-source totals as fully reconciled.

### High: no automated reconciliation report currently compares source records and ledger entries

The current overview calculates tuition totals from tuition payment records and transaction ledger data is exposed separately. The reviewed endpoints do not provide a reconciliation result that compares each tuition payment to its corresponding ledger transaction, each approved exam payment to its ledger entry, or each paid payroll run to its payroll ledger entry.

**Recommendation:** Add a read-only reconciliation report with categories for matched, missing-ledger, orphan-ledger, duplicate, amount mismatch, and date mismatch. Include stable source IDs and transaction external IDs, but restrict access to Finance/Admin/Owner. Require an explicit review action before any correction; never silently rewrite historical entries.

### High: arrears are month-count based, not amount based

The arrears endpoint marks a month unpaid unless it finds a tuition payment record for that student and covered month. It returns unpaid month names and counts, but not the amount due, fee adjustments, discounts, scholarships, waivers, or partial balances.

**Recommendation:** Do not use the current unpaid-month count as an amount receivable or as a final debt statement. Build balances from effective tuition charges minus posted payments, credits, waivers, and approved adjustments, with a per-student/per-month breakdown and audit trail.

### Medium: legacy paid-month values are not included in the arrears calculation

The Finance overview still exposes the student's legacy `paid_months` value, with a default for some existing records. The arrears calculation, however, counts only individual tuition payment records. If any historic enrollment relied on `paid_months` rather than a corresponding payment record, the arrears list may classify that month as unpaid.

**Recommendation:** Before treating arrears as authoritative, reconcile legacy `paid_months` values against actual payment records and decide how to migrate verified historic credits. Do not automatically convert unverified values into cash receipts.

### Medium: tuition payment date filtering is not validated consistently

The finance transaction endpoint validates date ranges and interprets dates in the Addis Ababa timezone. The tuition payment history endpoint accepts `from` and `to` strings and compares them against the first ten characters of `paid_at` without equivalent validation or timezone conversion.

**Recommendation:** Apply the same strict calendar-date validation and `Africa/Addis_Ababa` business-date conversion to tuition payment filters. Reject impossible dates and reversed ranges.

### Medium: no explicit closing-period or period-lock control was found in the reviewed endpoints

The reviewed Finance overview and transaction listing do not expose a closed-period status or prevent backdated financial entries from being added to a previously reported period.

**Recommendation:** Introduce period close only after the database becomes authoritative. Closing should record who closed the period, when, the closing totals/checksum, and require a separately authorized adjustment/reopen event rather than editing historical entries.

## Suggested implementation order

1. Reconcile historical tuition, payroll, exam, and ledger entries in read-only mode.
2. Decide the canonical database and complete normalized tuition/payment tables.
3. Move critical financial writes and receipt allocation into database transactions with unique constraints.
4. Build the reconciliation report and resolve all exceptions with documented approvals.
5. Build amount-based tuition balances, including legacy credit migration rules.
6. Standardize timezone-aware filters across all finance reports.
7. Add period closing and controlled adjustment workflows.

## Explicit exclusions

- No payment gateway integration (Visa/Mastercard or other provider).
- No currency conversion or non-ETB financial posting.
- No production migration, data correction, or deployment.
- No claim that the current reports are fully reconciled or audit-certified.

## Follow-up source-consistency review — 2026-12-18

The Finance page implementation was checked against the overview and transaction endpoints.

### Confirmed display/source boundaries

- The transaction report groups only the records returned by `GET /api/finance/transactions`. Its income and expense columns are sums of those standalone `finance_transactions` rows; it does not add tuition payments, approved exam payments, or paid payroll runs.
- The overview exposes tuition, exam, and payroll figures as separate fields. Tuition approved/pending amounts come from JSON tuition payment/proof collections. Exam and payroll data may come from the synchronized SQL mirror, with JSON fallback for those SQL-backed collections.
- The transaction endpoint reads the SQL finance transaction ledger after attempting to synchronize the JSON snapshot. It returns a service-unavailable response if synchronization or SQL reading fails; the page marks the transaction report unavailable rather than silently substituting an empty authoritative total.
- The tuition history is loaded from a separate endpoint and collection. It is not included in the standalone transaction report's grouped income totals by this page's current aggregation.

### Consequence

The standalone transaction report is a report of manually posted finance-ledger transactions, not a complete academy cashflow statement. Adding its income to tuition/exam/payroll figures without transaction-level reconciliation could double-count entries where a source payment already has a corresponding ledger entry. Conversely, omitting a source payment that lacks a ledger entry can understate cash activity.

### Safe next implementation

1. Keep the current figures clearly separated and label the transaction grouping as the standalone ledger report.
2. Build a read-only reconciliation view using stable source IDs: tuition payment ID/receipt, exam payment ID, paid payroll run ID, and finance transaction external ID.
3. Show matched, missing-ledger, orphan-ledger, and amount/date mismatch cases; do not auto-create, delete, or rewrite money records.
4. Only after Finance signs off on reconciliation should a consolidated cashflow summary be designed, with explicit rules that prevent double counting.
5. Do not switch the current payment routes or make SQL the authoritative payment source as part of this review.

No application code, financial records, database schema, or production deployment was changed in this follow-up.
