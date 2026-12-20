# Payroll payment route authority and idempotency gap

Audit date: 2026-12-20

## Current route behavior

The Express `POST /api/payroll/runs/:id/pay` handler in `server.ts` remains JSON-authoritative:

- It requires the current JSON payroll run to be `approved`.
- It changes the run to `paid`, sets actor/time, marks each line paid, and appends staff notifications in the loaded JSON state.
- It creates a JSON aggregate expense when no exact `PAYROLL:<runId>` reference exists.
- It calls `saveDb()` before returning the successful response.
- It starts `upsertSqlPayrollRun(run)` asynchronously after JSON persistence; it does not mirror the aggregate ledger in that route.
- It does not read or require a client idempotency key, and a repeat request after success receives a bad-request response because the run is no longer approved.

## Existing reusable work is not a live route guarantee

- `src/shared/payrollPaymentCommand.ts` validates an approved run, checks exact cents and line arithmetic, and creates a canonical request hash. It is pure validation only.
- `src/db/financeIdempotency.ts` provides transaction-scoped claim/replay and response completion helpers.
- `upsertSqlPayrollRunAndLedgerInTransaction` can mirror a payroll run and its aggregate ledger together when called inside a SQL transaction. It is a mirror helper, not a complete pay command: it does not lock/validate the approved SQL run, authorize the actor, claim idempotency, or write notifications/outbox events.
- The disposable PostgreSQL integration test covers atomic mirroring and immutable ledger conflict behavior, not the complete pay endpoint or concurrent pay requests.

## Additional SQL mirror race found

The current JSON-to-SQL mirror is also invoked from read endpoints such as payroll listing, finance transactions, and finance overview. Those calls take a JSON snapshot and later write it into SQL.

The payroll SQL upsert updates the row on month conflict whenever the external run ID matches; it does not enforce a monotonic status transition or compare an expected prior status/version. Therefore, a stale JSON snapshot captured while a run is still `approved` can race with a payment request that has already mirrored `paid` and later overwrite the SQL row back to `approved`. The mirror may also update lines and paid metadata from that stale snapshot.

This is a second reason not to treat the current SQL mirror as an authoritative payroll command. Until the transition is redesigned, the read-endpoint snapshot sync must not be assumed safe under concurrent payroll writes. A safe future design should use SQL row locking plus optimistic version/expected-state checks, and should stop allowing a stale JSON projection to overwrite a newer SQL-authoritative state.

## Critical gap

These pieces must not be wired together as a superficial patch. The existing live route commits JSON first and SQL later. Adding a SQL idempotency claim after the JSON write would leave a failure window in which payroll is paid in JSON but not in SQL, or vice versa. Likewise, calling the current mirror helper from the route would not make the JSON state transition atomic with SQL.

## Required SQL-authoritative command before route cutover

Implement a dedicated service that owns the full payment transition inside one PostgreSQL transaction:

1. Re-resolve and lock the authenticated SQL account; verify it is active and currently has the permission to mark payroll paid.
2. Lock the SQL payroll run row for the requested run ID/month and verify the persisted status is approved. Do not trust a client-supplied run or lines.
3. Build the canonical pay command from the locked SQL row and authenticated actor, and validate every line and exact ETB cent total.
4. Claim `payroll-pay:<runId>` with the canonical request hash. Replay the saved response for an identical completed request; reject a conflicting hash.
5. Transition the locked payroll run to paid, persist paid metadata and line status, and insert-or-verify exactly one aggregate `PAYROLL:<runId>` expense for a positive total. Zero total creates no ledger expense.
6. Write durable notification/outbox records with unique operation/run/payee keys. Do not append ephemeral notifications outside the transaction.
7. Complete the idempotency response in the same transaction, then commit.
8. Treat JSON as a projection of committed SQL state, with a defined recovery/rebuild process. Cut over the route only after the projection and session/account authority are verified.

## Required tests

Use disposable PostgreSQL only. Cover same-key retry and response replay; different-hash conflict; concurrent requests; wrong status; actor permission revocation; run/month identity conflict; duplicate payees; zero and positive totals; immutable ledger conflict; outbox deduplication; and rollback at each write boundary. Verify no duplicate salary notifications or ledger entries after retries.

## Scope and status

This is a read-only audit and implementation plan. No live route was changed, no production records were read or changed, no migration was run, and no deployment or merge was performed. The pure command builder and SQL mirror helper are not evidence that the live payroll pay route is idempotent.

## Snapshot timing and transaction-boundary confirmation

A follow-up source trace confirms the race is not limited to a hypothetical generic caller:

- `GET /api/payroll` loads the JSON database once, constructs the response from that in-memory snapshot, and for privileged viewers starts `syncFinanceSnapshotToSql(...)` with `void`. The HTTP response is sent without waiting for the SQL sync to finish. A snapshot captured before a concurrent approval/payment can therefore continue writing after the request that changed the JSON state.
- `GET /api/finance/transactions` and `GET /api/finance/overview` load JSON state before awaiting `syncFinanceSnapshotToSql(...)`. They do wait for the sync before continuing their SQL-backed read, but the snapshot is still an earlier JSON snapshot and can become stale while the awaited sync is running.
- `syncFinanceSnapshotToSql` is not one transaction for the complete finance snapshot. It awaits settings, salary and adjustment upserts, then iterates payroll runs and calls `syncSqlPayrollRunAndLedger` separately for each run. That helper opens a separate `withSqlTransaction` for each run/ledger pair. Later tuition, exam and transaction upserts happen after the payroll loop.
- Both `upsertSqlPayrollRun` and `upsertSqlPayrollRunAndLedgerInTransaction` update the matching month row when the external run ID matches. Their conflict condition checks identity, not expected previous status, version, or transition order. The write can therefore replace status, line JSON, and approval/payment metadata with values from the supplied snapshot.
- The live prepare, approve and pay routes also save JSON first and start a SQL upsert asynchronously. They do not serialize with the read-triggered snapshot sync or establish a shared version/lock protocol.

This confirms two distinct concurrency hazards: (1) a stale read-triggered snapshot can overwrite a newer SQL mirror state; and (2) multi-run snapshot sync can leave a partially synchronized SQL mirror if a later per-run or later collection write fails. The finance overview route already avoids mixing its SQL read when the awaited sync throws, but that does not make the writes atomic or prevent stale overwrites.

## Interim safety decision

Do not add a status-only guard such as “never downgrade paid to approved” as a standalone fix. It would leave other stale fields and line JSON writable, and it would not resolve the JSON-first authority split or concurrent prepare/approve/pay operations. Do not simply remove read-triggered sync either: current SQL-backed finance reads rely on it to backfill the JSON snapshot.

Before changing behavior, the next implementation should define one explicit owner for payroll state and a transition/version contract. At minimum, a safe SQL-authoritative design needs:
- a monotonic persisted version or expected-state predicate on every payroll transition;
- row locking for prepare/approve/pay commands and any mirror update;
- projection writes that cannot overwrite a newer version;
- a snapshot-level consistency strategy (single transaction or explicit per-record progress and recovery);
- a cutover plan for existing JSON payroll records and SQL rows, with staging verification and rollback.

Until that design is implemented and tested against disposable PostgreSQL, retain this as a documented production risk rather than making a partial route or mirror change.

