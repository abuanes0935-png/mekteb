# Payroll, Expense Posting, and Reporting Review

Date: 2026-12-19
Branch: `chatgpt/al-falah-review-fixes`

## Scope and safety

Static review of payroll preparation, approval and payment routes; salary and adjustment routes; manual finance transaction posting; finance overview and ledger reporting. No live database or production records were accessed. No data, schema, or deployment was changed.

## Findings

### High: payroll payment is still a JSON-first, non-transactional workflow

The payroll payment route changes the JSON payroll run to paid, marks each line paid, adds a finance expense row, and then starts the PostgreSQL payroll mirror update asynchronously. The state change and ledger entry are not committed in one authoritative database transaction. A concurrent request or process-level failure can therefore leave payroll status, line status, and ledger state inconsistent.

**Recommendation:** Keep this route unchanged until a single authoritative transactional store is ready. Implement a database transaction that locks the approved run, validates its immutable total, records a unique payroll payment event and linked expense ledger event, and changes the run state atomically. Require idempotency and test simultaneous requests and retry-after-timeout.

### High: payroll approval does not freeze a separately verifiable payment snapshot

Approval changes the run status and records approver/time, but the approved line set is stored in the mutable JSON run. The SQL mirror update is asynchronous. The payment route totals line net values at payment time.

**Recommendation:** Persist an immutable approved snapshot and its total/hash in the authoritative database. Payment must use that snapshot, not recalculated or mutable line values. Corrections should be explicit audited amendments.

### Medium: zero-total payroll is marked paid without a corresponding expense ledger event

The payment route creates a payroll expense only when the calculated total is greater than zero, but marks every line and the run paid regardless. A zero-total run can therefore have paid status without a corresponding ledger transaction.

**Recommendation:** Define the zero-total policy explicitly. Either reject payment of a zero-total run, or record an auditable zero-value settlement event in the payroll payment record while keeping zero-value ledger postings out of cashflow totals. Do not silently treat it as a cash disbursement.

### High: payroll totals and standalone finance ledger reports are different scopes

The finance overview exposes payroll totals from payroll runs, while the transaction report groups only standalone finance transaction rows. The payroll expense row is separately created by the JSON payroll payment route and mirrored later. The report must not be treated as a complete consolidated cashflow statement without reconciliation.

**Recommendation:** Keep report scopes explicit until source-to-ledger reconciliation is complete. Use stable source IDs to reconcile each paid payroll run to exactly one payroll expense transaction and avoid double counting.

### Medium: manual finance transaction posting is locally saved before SQL synchronization

Manual income/expense posting first saves the JSON transaction and then awaits SQL upsert. If SQL synchronization fails, the endpoint returns 503 while the local transaction remains saved. The retry path uses the idempotency-derived transaction ID and checks request details, which is a useful recovery mechanism, but the system still has two stores and a synchronization window.

**Recommendation:** Preserve the same idempotency key on retry and show the synchronization state clearly in the UI. Do not create a second transaction with a new key to work around a synchronization error. Move the write to a single authoritative transactional store before claiming atomic posting.

### Medium: salary and adjustment writes also use asynchronous SQL mirroring

Salary, adjustment, waiver, payroll settings, and payroll run operations save JSON first and issue SQL mirror writes asynchronously. A successful API response does not prove that the SQL mirror has caught up.

**Recommendation:** Expose mirror health and last-sync status to authorized Finance/Admin users, and include these records in read-only reconciliation. Do not use a partial mirror as an authoritative source.

## Confirmed safeguards

- Payroll preparation refuses to recalculate a run after it is approved or paid.
- Salary and adjustment endpoints enforce role permissions and validate core amounts/dates.
- Manual finance transactions require a UUIDv4 idempotency key and reject reuse with different request details.
- Finance transaction reads return service unavailable when SQL ledger reading fails rather than silently substituting an empty ledger.
- The database reconciliation endpoint uses a read-only PostgreSQL snapshot and explicitly reports that tuition source rows are not yet normalized in SQL.

## Safe next steps

1. Add targeted tests for payroll payment retries, concurrent attempts, zero-total runs, and JSON-save/SQL-sync failure.
2. Add a read-only payroll-to-ledger reconciliation check using payroll run IDs and stable transaction references.
3. Make mirror synchronization status visible and distinguish local persistence from SQL synchronization.
4. Complete normalized tuition source storage and reconciliation before producing a consolidated cashflow report.
5. Keep all migrations, authoritative-store cutovers, and production changes gated behind backup verification, staging rehearsal, and explicit approval.

## Explicit exclusions

No code path was switched to SQL authority. No payroll payment, finance entry, database migration, or production deployment was performed.

## Follow-up: SQL payroll mirror can drift from its immutable ledger entry (2026-12-20)

### Confirmed high-severity mirror integrity gap

`upsertSqlPayrollRunAndLedgerInTransaction` upserts the payroll run on month conflict when the external run ID matches. It overwrites status, actor/timestamp metadata, and `lines_json` without comparing the existing paid state or existing line snapshot. The optional payroll ledger row is handled separately: it is inserted with `ON CONFLICT (external_id) DO NOTHING`, then checked against the supplied immutable ledger values.

This creates a concrete mismatch path when a paid run is synchronized again with changed lines:

1. Existing SQL payroll run contains paid line net total ETB 1,000.00.
2. Existing `PAYROLL:<runId>` ledger entry is immutable at ETB 1,000.00.
3. A later stale or mutated snapshot supplies the same run ID/month but changes the paid line net to ETB 1,100.00.
4. The payroll upsert overwrites `lines_json` with ETB 1,100.00; the existing ledger row is left unchanged at ETB 1,000.00.
5. The helper verifies the ledger against the supplied ledger object, but does not recompute the ledger amount from the newly written payroll lines. The two records can therefore disagree while the helper returns successfully.

The existing `payrollFinanceMirror.integration.test.ts` currently demonstrates this behavior rather than rejecting it: after initial paid run + ETB 1,000.00 ledger insertion, it retries with the same run ID/month and changed line base/net ETB 1,100.00, reuses the old ledger object, and asserts the updated `lines_json` contains 1100 while ledger count remains one. This test does not assert amount parity and currently codifies the unsafe overwrite.

### Required invariant for a future correction

- A paid payroll run and its linked `PAYROLL:<runId>` ledger entry must be treated as one immutable financial snapshot.
- A repeated mirror of an identical paid snapshot may be an idempotent no-op after verifying both run and ledger fields.
- A repeated mirror with any changed paid line, actor/time metadata, month, or aggregate total must fail closed and leave both records unchanged.
- For a paid run with positive total, require exactly one linked payroll expense and verify its amount equals the sum of line `net` values using exact integer cents; verify the reference, type, category, and stable run identity too.
- For a zero-total paid run, follow an explicit zero-settlement policy. Do not infer that absence of a cash ledger row means the paid run is invalid; record/verify a separate settlement event in the future canonical model.
- Unpaid/prepared/approved mirror updates must not be allowed to mutate an already-paid canonical SQL snapshot. This requires a source-of-truth and version/locking design, not a standalone status check.

### Safe implementation boundary

No helper or test behavior was changed in this pass. A correction must first distinguish an authorized state transition from a stale snapshot projection, and must define how a paid run is reconciled if the legacy JSON snapshot conflicts with SQL. Until that transition design exists, do not add a superficial line-total guard that could reject legitimate historical corrections or conceal stale-source races. The existing integration test should be rewritten as a regression test only alongside the selected authority/transition contract.

Static source and test inspection only. No live payroll or ledger data was read; no schema, runtime route, database, migration, or production state was changed.

## Follow-up: payroll reconciliation validates aggregate totals, not every line invariant (2026-12-20)

### Confirmed limitation in the read-only reconciliation

`buildFinanceReconciliation` includes only paid payroll runs and calculates the expected `PAYROLL:<runId>` expense as the sum of line `net` values. It rejects empty line arrays, non-finite values, unsafe totals, and sub-cent aggregate arithmetic. It correctly excludes zero-total payroll from cash-ledger matching and classifies a ledger row for such a run as `review_required`.

However, the reconciliation helper's `cents` conversion accepts negative values. The payroll aggregate check does not validate each line independently for:
- non-negative base, bonus, deduction, and net values;
- exact-cent precision of each component (it checks the running net aggregate, not all source components);
- `base + bonuses - deductions = net`;
- unique staff/payee IDs;
- paid line state and line paid timestamps consistent with the run's paid state.

Consequently, a malformed or manually altered paid run can still reconcile as matched if its aggregate net total equals the ledger amount, even when individual payroll lines violate the payment command's stricter validation contract. This is a gap in reconciliation assurance, not evidence that any production payroll record is malformed.

### Required invariant for a future reconciliation hardening

Before a paid run can be marked fully reconciled, validate every line with the same canonical integer-cent rules as the payment command, including unique non-empty payee identity, non-negative exact-cent components, arithmetic equality, and paid-state consistency. Then sum validated `net_cents` with safe-integer overflow checks and compare that exact total to exactly one linked payroll expense. Keep the report read-only and return `review_required` for malformed lines rather than silently normalizing or rounding them.

The validator should be shared or contract-tested against `buildPayrollPayCommand` so payment and reconciliation cannot drift into different definitions of a valid payroll snapshot. Add tests for negative line values, sub-cent base/bonus/deduction values whose net aggregate happens to be cent-aligned, duplicate payees, incorrect line arithmetic with unchanged aggregate, and unpaid lines inside a paid run.

### Scope

Static source and test inspection only. No production payroll or ledger records were accessed; no runtime code, test behavior, schema, migration, or deployment was changed.


## Follow-up: finance reporting surfaces and date grouping (2026-12-20)

### Confirmed report-source boundaries

Static inspection of `server.ts`, `src/db/financeStore.ts`, `src/pages/PayrollPage.tsx`, and `src/pages/ReportsPage.tsx` confirms these distinct reporting behaviors:

- **Payroll / Finance Overview:** `GET /api/finance/overview` attempts a full finance snapshot sync, then reads SQL salaries, payroll runs, and exam payments if the sync and SQL read both succeed; otherwise those three collections fall back together to JSON. Tuition approved/pending totals and student counts still come from JSON. The current-month payroll figure is the current run's line-net sum regardless of whether its status is prepared, approved, or paid; if no run exists, it is the active staff's effective monthly base salary. This is a planning/current-run figure, not a cash expense total. The last-paid-run card is separately selected from paid runs and sums line net values.
- **Payroll / Transactions tab:** `GET /api/finance/transactions` returns SQL `finance_transactions` rows only, after attempting a JSON-to-SQL snapshot sync. Its income, expense, and net-cash-flow cards sum those ledger rows; they do not separately add payroll run lines. Therefore the page does not intentionally double-count payroll by summing both the run and its `PAYROLL:<id>` expense. However, a missing or delayed payroll ledger mirror can understate expense while the run appears paid elsewhere.
- **Payroll list:** `GET /api/payroll` returns payroll runs from JSON and starts SQL snapshot synchronization asynchronously without waiting. It can therefore show JSON run state while the SQL-backed overview or transaction report reflects a different/older mirror snapshot.
- **General Reports page:** `GET /api/reports` is a student registration / group / bonus-penalty report. It does not calculate finance income, expenses, or payroll cash totals. Bonus and penalty report amounts are grouped by adjustment `created_at` business date, not payroll month, and waived deductions are separated from active penalties. It should not be presented as the finance expense report.

### Confirmed date-grouping mismatch

The finance transaction API filters the requested inclusive date range using the Addis Ababa business date derived from each timestamp. The Payroll page then groups the already-filtered transaction rows by `item.occurred_at.slice(0, 10)`, which is the UTC date prefix, not the Addis Ababa business date. A ledger entry near local midnight can therefore be included in the requested Addis Ababa date range but displayed under the previous or next UTC calendar day/month/year in the client-side summary. The general Reports page correctly converts timestamps to `Africa/Addis_Ababa` for its date filtering and drill-down, but it is a different report and does not solve the finance transaction grouping defect.

### Additional report consistency observations

- The pay endpoint first changes the JSON payroll run to `paid` and creates a JSON `PAYROLL:<runId>` expense (for positive totals), saves JSON, and then starts an asynchronous SQL upsert of the payroll run only. That immediate upsert does not itself mirror the aggregate ledger row. A later full snapshot sync can mirror both from JSON, but until then the SQL transaction report can omit the payroll expense.
- Full snapshot sync is also triggered by read endpoints and may write a stale JSON snapshot over a newer SQL mirror state, as described in the earlier authority audit. This makes the SQL report's consistency dependent on the timing of background/read-triggered synchronization, not solely on its own query snapshot.
- The transaction report's selected date filter uses Addis business dates, but the UI summary grouping uses UTC date prefixes. The CSV export also writes the UTC date prefix. Both the visible grouping and exported date should eventually use the same organization-timezone business-date helper.
- The payroll overview's `currentMonthNetPayrollEtb` includes a prepared or approved run, although no payment may have occurred. It is a run commitment/current calculation and must not be labeled or interpreted as cash paid or expense posted. The `lastPaidRunTotalEtb` is the paid-run measure.
- The SQL finance transaction table contains the canonical payroll expense mirror under `PAYROLL:<runId>`; payroll run lines are separately stored in `finance_payroll_runs.lines_json`. The transactions tab currently totals only the former, while reconciliation compares the latter to the former. That is the correct non-double-counting model, provided the mirror is complete and immutable.

### Required follow-up

1. Replace client-side UTC-prefix grouping and CSV date extraction with a shared `Africa/Addis_Ababa` business-date formatter, and add tests around midnight, month-end, and year-end.
2. Keep separate labels/metrics for current payroll run amount, paid payroll amount, and posted payroll expense; never aggregate run lines into ledger expense totals as a second source.
3. Make payroll payment's run and ledger mirror atomic under the chosen SQL-authoritative transition contract, or explicitly surface the SQL report as incomplete until both are verified.
4. Prevent read-triggered stale JSON projections from overwriting newer SQL command state before relying on SQL report totals.
5. Add report tests proving one positive paid run produces one payroll expense total, prepared/approved runs do not appear in cash expense, zero-total runs follow the explicit settlement policy, and failed/partial mirror states are surfaced rather than silently omitted.

### Scope

This follow-up is based on static source inspection only. No live payroll or ledger records were queried, and no runtime code, tests, schema, migration, database, or deployment were changed in this pass.


## Implementation follow-up: Addis Ababa transaction report dates (2026-12-20)

The finance transaction report UI now uses the shared `getStaffAttendanceDate` helper (timezone `Africa/Addis_Ababa`) for both:
- daily/monthly/yearly grouping in the visible transaction report; and
- the Date column in CSV export.

This removes the previously confirmed UTC-prefix mismatch between the API's Addis Ababa date filtering and the UI/export date labels. The shared date-helper tests now also cover local month-end and year-end transitions.

Changed files:
- `src/pages/PayrollPage.tsx`
- `src/shared/staffAttendanceDate.test.ts`

Validation status: source and test changes are committed on the review branch, but no CI workflow run was returned for these latest commits at the time of this check. The test has not been represented as passing. No production deployment or live data changes were made.
