# Payroll payment route authority and idempotency gap

Audit date: 2026-12-20

## Current route behavior

The Express `POST /api/payroll/runs/:id/pay` handler in `server.ts` remains JSON-authoritative:

- It requires the current JSON payroll run to be `approved`.
- It changes the run to `paid`, sets actor/time, marks each line paid, and appends staff notifications in the loaded JSON state.
- It creates a JSON aggregate expense when no exact `PAYROLL:<runId>` reference exists.
- It calls `saveDb()` before returning the successful response.
- After JSON persistence, it now starts `syncSqlPayrollRunAndLedger(run, payrollLedger)` asynchronously, where `payrollLedger` is the matching `PAYROLL:<runId>` expense from the same loaded JSON snapshot. The SQL payroll-run row and matching aggregate ledger row are committed or rolled back together, and the helper rejects a positive paid run without a ledger row or with a mismatched amount.
- This improves SQL mirror completeness but does not make the JSON state transition atomic with SQL. The HTTP response still does not wait for the SQL mirror, and a JSON save can succeed while the asynchronous SQL transaction fails.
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

## Concrete version and locking contract for the future SQL owner

The current `finance_payroll_runs` schema has no version column and stores all payroll lines in `lines_json`. The following is the minimum contract for a future migration and command service; it is not a claim that the schema is already ready.

### Run version

- Add a non-null integer `version` with default 1 only after a verified backfill plan. Existing rows begin at version 1; every accepted state-changing command increments it exactly once.
- Treat `external_id` as the stable run identity and `month` as a separately unique period. Never resolve a run by month alone when a run ID is supplied.
- A command reads the row `FOR UPDATE`, checks the expected version and allowed prior status, then writes with a predicate on both identity and version. A zero-row update is a conflict, not a success.
- A read projection carries the version it observed. A projection may update only when its version is strictly newer than the persisted projection version and must never update canonical command-owned fields in the SQL-authoritative phase.
- Version is not a substitute for row locking in a multi-write payment transaction; it is an additional stale-write guard for commands and projections.

### State transition rules

| Command | Required prior state | New state | Version |
|---|---|---|---|
| Prepare new run | No run for month | prepared | 1 |
| Re-prepare | prepared | prepared | +1 |
| Approve | prepared | approved | +1 |
| Pay | approved | paid | +1 |
| Edit/prepare after approval | Not allowed | No change | No change |
| Reverse/correct paid run | paid | Separate linked reversal/correction workflow; never downgrade original run | Separate event/version policy |

Every transition must preserve prior actor/timestamp audit data. A repeated identical pay request is handled by idempotency replay, not by applying a second `approved -> paid` transition.

### Projection fencing and current transitional mode

A version check cannot safely fence the current JSON-to-SQL mirror until JSON records also carry a durable monotonic version that every JSON writer increments atomically. Today, prepare/approve/pay mutate JSON objects and the read-triggered snapshot sync later mirrors their state. Introducing a SQL-only version while JSON remains authoritative would make the two stores disagree about which version is newer.

Therefore:
- Do not add a SQL version column as a standalone hotfix while JSON remains the source of truth.
- Before SQL cutover, freeze legacy payroll writes during final backfill and reconcile JSON/SQL run IDs, months, statuses, actors, timestamps, line IDs, line amounts, paid flags, and aggregate ledger links.
- After cutover, SQL commands own status and line changes. JSON is rebuilt as a read projection; it must not be accepted as a command source.
- If a temporary projection remains, use an explicit source version and conditional update so stale projection jobs cannot overwrite newer SQL state.

### Required disposable-PostgreSQL race tests

1. **Stale projection:** pause a projection after it reads version N; commit approval/payment at N+1; resume projection; assert the canonical row remains N+1 and no line/payment metadata regresses.
2. **Concurrent approve/pay:** race approval and payment against the same run; payment succeeds only if it observes the committed approved state and all transitions have unique sequential versions.
3. **Two pay requests:** start two transactions against the same approved run; exactly one transition and one ledger/outbox set commit; the second receives idempotent replay or a defined already-paid conflict.
4. **Re-prepare versus approve:** only one command may win the row lock/version check; approved lines cannot be replaced by a stale prepared snapshot.
5. **Multi-run sync failure:** inject a failure on the second run and prove the selected snapshot strategy is all-or-nothing, or that durable per-run progress is explicit and safely resumable.
6. **Identity collision:** attempt a different external run ID for an occupied month; fail without changing the existing row.
7. **Version overflow/invalid state:** reject invalid or exhausted versions and unknown status values without partial writes.

### Migration and rollout gates

1. Confirm the deployed PostgreSQL schema and account/session readiness in a controlled environment; source files alone do not establish production migration state.
2. Design normalized payroll lines and audit/outbox tables; decide whether `lines_json` remains a compatibility projection or is retired after parity.
3. Add constraints and indexes in an additive migration, then run migration smoke tests only against disposable/staging databases.
4. Build SQL prepare, approve, pay, and read commands around one transaction boundary and locked canonical rows.
5. Run deterministic parity reports and concurrency tests against representative legacy periods.
6. Obtain Finance/owner sign-off, verified backups, a cutover window, and a rollback plan before any production migration, route switch, merge, or deployment.

