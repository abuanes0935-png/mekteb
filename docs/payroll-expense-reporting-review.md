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
