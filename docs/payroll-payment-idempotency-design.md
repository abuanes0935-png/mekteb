# Payroll payment idempotency and source-of-truth transition design

Date: 2026-12-20
Status: design only; no runtime behavior or database schema changed.

## Executive decision

Do not add a SQL idempotency claim to the existing JSON-first pay route. The current `finance_payroll_runs` and `finance_transactions` tables are mirrors, not a complete payroll domain. The pay route's authoritative state is still the mutable JSON snapshot. A transaction against the mirror cannot make the JSON state transition, ledger entry, and staff notifications atomic.

The safe target is a SQL-authoritative payroll payment command with an outbox, but it must be introduced only after the payroll run and its approval state have a complete SQL write/read path. Until then, retain the existing route and explicitly treat it as transitional; do not claim exactly-once behavior under concurrent or multi-instance requests.

## Current source-of-truth map

| Concern | Current authority | SQL state | Gap |
|---|---|---|---|
| Payroll run status and lines | JSON `payrollRuns` | `finance_payroll_runs` mirror with `lines_json` | No SQL payroll prepare/approve command or canonical line tables identified |
| Aggregate payroll expense | JSON `financeTransactions` | `finance_transactions` mirror | Existing atomic mirror helper applies during later snapshot sync, not during the pay command |
| Staff notifications | JSON notifications collection | No normalized payroll notification/outbox table identified in inspected schema | No durable SQL delivery queue / deduplication |
| Request idempotency | None in pay route | Generic `finance_idempotency_keys` exists | It is transaction-scoped and cannot alone protect JSON-first writes |
| Actor identity | Authenticated app account in request | `app_accounts` | SQL command must re-check active account and payroll permission, not trust a client actor ID |

## Target SQL command transaction

Once SQL payroll is authoritative, implement one command service that accepts only a validated run ID, authenticated actor ID, and a client idempotency key. The client key is scoped to the run and operation; the server derives the stable operation key `payroll-pay:<runId>`. Canonical request hash includes the operation name, run ID, and authenticated actor ID. Do not hash mutable UI fields or accept amount/line totals from the client.

Within one `withSqlTransaction` callback:

1. Lock and validate the active `app_accounts` actor and verify `perms.markPayrollPaid` using the database-loaded roles.
2. Lock the canonical SQL payroll run row. Verify exact external ID, valid YYYY-MM month, status approved, valid line payload, and that the month is owned by this run.
3. Claim `payroll-pay:<runId>` through `claimFinanceIdempotency`. Same key/hash replays the stored response. A different hash is rejected.
4. Calculate the total from persisted SQL payroll lines using integer cents or exact NUMERIC arithmetic; reject non-finite, negative, malformed, or unsafe values. Do not accept a total from the request.
5. Set status paid, paid_by, and paid_at once. Preserve approval metadata and the approved line values.
6. For a positive total, insert-or-verify exactly one immutable `PAYROLL:<runId>` expense in `finance_transactions`; zero total creates no aggregate expense. Any existing row with conflicting identity or values aborts the transaction.
7. Insert one outbox event for the payroll-paid transition, with a unique dedupe key per run and notification recipient. Do not send notifications inside the database transaction.
8. Complete the idempotency response in the same transaction and commit.

After commit, a worker delivers outbox notifications. Delivery is at-least-once; consumers must deduplicate by outbox event ID. The HTTP response is based on committed SQL state and the saved idempotency response, never on a best-effort JSON write.

## Required schema before command implementation

### Canonical payroll run and lines

Do not treat `finance_payroll_runs.lines_json` as the final normalized model. Introduce canonical payroll run and line tables (or explicitly promote the existing table only after a schema review):

- Payroll run: immutable external ID, unique month, status constraint, prepared/approved/paid actor IDs and timestamps, version/updated timestamp.
- Payroll lines: stable line ID, payroll run ID, staff account ID, base, bonuses, deductions, net in NUMERIC(18,2), and paid-state semantics. Enforce one line per staff account per run unless the business rule explicitly permits multiple.
- Enforce exact month ownership and valid state transitions in the command service; use database constraints where practical.
- Preserve legacy line IDs/values during backfill; never join staff by name or phone.
- Preflight missing staff accounts, duplicate run IDs/months, invalid money, malformed line arrays, and paid-state/ledger mismatches before cutover.

### Payroll notification outbox

Create an outbox table with:

- event_id primary key;
- aggregate_type and aggregate_id (payroll run ID);
- event_type (payroll_paid);
- recipient_account_id;
- dedupe_key unique (for example `payroll-paid:<runId>:<staffAccountId>`);
- payload JSON containing only required notification copy/link and payroll month/amount;
- created_at, available_at, attempts, delivered_at, last_error;
- indexes for pending delivery and aggregate lookup.

Insert outbox rows in the same transaction as the paid transition. Do not create duplicate notifications on request retries. Retain auditability without storing unnecessary personal data.

### Idempotency key policy

- Require a client-supplied high-entropy idempotency key for a new pay command; validate length and allowed characters.
- Persist the client key association to the deterministic server operation key, or derive the operation key from run ID if the business rule is strictly one successful pay operation per run.
- The deterministic operation key must not allow a later different actor to silently replay a prior actor's result. Define whether a second authorized actor receives a generic already-paid response or a replay of the original response; do not disclose unnecessary actor details.
- Hash the canonical operation, payroll run ID, and authenticated actor identity. The request body must not supply financial amounts.
- A lost HTTP response after commit must be recoverable by retrying the same key and receiving the exact saved response.
- A different request hash for an already-used key must fail closed.

## Concurrency and failure behavior

- Concurrent requests for the same run serialize on the payroll run row lock.
- The unique run/month constraints prevent two runs from owning the same month.
- The unique payroll ledger external ID and exact reference verification prevent duplicate/conflicting aggregate expenses.
- The unique outbox dedupe key prevents duplicate recipient notifications.
- A failure before commit rolls back status, ledger, outbox, and idempotency completion together.
- A failure after commit but before HTTP response is handled by idempotent replay.
- Outbox delivery failure does not roll back a paid payroll run; it retries with backoff and remains visible to operators.
- Do not claim exactly-once external notification delivery. The database transition is atomic; external delivery is at-least-once with deduplication.

## Cutover sequence

1. Build schema and pure validation/command tests without wiring the live route.
2. Add SQL payroll prepare/approve/read paths and backfill only after verified backup, staging rehearsal, account/line reconciliation, and Finance sign-off.
3. Run read-only JSON-vs-SQL parity reports over multiple payroll periods; block cutover on any unexplained mismatch.
4. Enable SQL command/read path in staging and test concurrent retries, lost responses, outbox retry, rollback, and permission revocation.
5. Choose a controlled cutover window. Freeze legacy JSON payroll writes, take/verify backup, reconcile final snapshot, switch all payroll reads/writes to SQL, and retain JSON as a derived projection only.
6. Keep a documented rollback plan that does not allow both stores to accept writes simultaneously.
7. Only after sign-off, deploy the SQL-authoritative route and outbox worker. No dual-write period with two independent authorities.


## Actor authorization and SQL session readiness review

The follow-up inspection confirms that the repository already has reusable SQL account/session primitives, but they are not yet a safe basis for switching the payroll pay route by themselves:

- `src/shared/roles.ts` defines `perms.markPayrollPaid` for exactly `owner`, `admin`, and `finance`. The current route checks this permission against `req.activeRole`.
- `src/db/appAccount.ts` provides transaction-scoped `lockSqlAppAccount`, which locks the account row and reads canonical role rows. It rejects inactive/deleted or malformed account state through its callers; the payroll command must explicitly require an active account and one of the three payroll-paying roles.
- `src/db/appSession.ts` and `src/db/sqlSessionAuth.ts` validate a signed token against a hashed token identifier, active SQL session, current account roles, account-wide revocation cutoff, expiry, and password version. These functions require the caller to own a SQL transaction.
- `drizzle/0008_app_accounts_and_sessions.sql` explicitly labels itself a draft migration and says it is not part of production rollout until preflight, backfill rehearsal, and route cutover are complete. Therefore, the existence of these source files does not prove the live database has canonical account/session data.
- The current `POST /api/payroll/runs/:id/pay` route still calls the existing `requireAuth` middleware, checks `perms.markPayrollPaid(req.activeRole)`, and then mutates the JSON snapshot. It does not lock/revalidate the actor through `lockSqlAppAccount` inside the same SQL transaction as the payroll command.

Implementation gate: before a SQL-authoritative payroll command can be enabled, confirm the account/session migration and backfill have been safely completed in a controlled environment, confirm the route's authentication middleware is resolving the intended canonical session, and perform the role check using the locked SQL account rows in the command transaction. Never infer deployment or migration state from source code alone.

## Follow-up implementation boundary

The next safe code task is a pure, database-independent payroll command input/line validation module with unit tests (including money precision and stable request-hash inputs). It must not perform writes, assume SQL payroll lines already exist, or be wired into the live route. The SQL command service and schema work remain blocked on a reviewed canonical payroll-line model and a controlled account/session cutover plan.

## Acceptance tests

- Approved run transitions to paid exactly once; prepared or already-paid run cannot be newly paid.
- Correct authenticated Finance/Admin/Owner permission required; inactive or unauthorized actor rejected.
- Same key and same canonical request replays identical response after successful commit.
- Same key with changed actor/request hash is rejected according to the documented actor replay policy.
- Concurrent same-run requests produce one paid transition, one positive aggregate ledger row, one outbox event per recipient, and one idempotency result.
- Different run ID cannot claim an occupied month.
- Positive, zero, and invalid/negative aggregate totals behave as specified.
- Existing exact ledger row is accepted only if every immutable field matches; conflicting row aborts.
- Failure injected after each SQL write rolls back all transactional state.
- Failure after commit but before HTTP response is recovered by retry.
- Outbox worker retries transient failures and deduplicates repeated delivery.
- Legacy JSON/SQL parity and cutover/rollback checks are deterministic and auditable.

## Explicit non-goals for this design stage

- No change to `POST /api/payroll/runs/:id/pay`.
- No migration authored or applied.
- No production database access, backup, deployment, or merge.
- No claim that the current JSON-first route is concurrency-safe.

## Evidence inspected

- `server.ts`: current pay route validates JSON run status, mutates JSON run/ledger/line state, appends JSON notifications, saves JSON, then starts a fire-and-forget SQL payroll-run upsert.
- `src/db/financeIdempotency.ts`: SQL transaction-scoped request-hash claim/replay/complete helper.
- `src/db/tuitionProofReviewService.ts`: reference implementation of a fully transactional idempotent domain command.
- `src/db/schema.ts`: current payroll SQL table is a mirror with `lines_json`; normalized notification outbox and canonical payroll line tables were not identified in the inspected schema.
- `src/db/transaction.ts`: transaction helper requires all writes to use the supplied checked-out client.

