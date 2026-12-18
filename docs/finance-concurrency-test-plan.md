# Finance concurrency test plan

## Purpose

Define integration tests required before replacing the JSON-file finance write path with PostgreSQL transactions. These tests must run only against an isolated disposable test database, never production.

## Test environment requirements

- Use a dedicated PostgreSQL test database created for the test run.
- Apply the complete schema and migrations to that database.
- Use at least two independent database connections and, where possible, two application instances. A single process-local mutex must not make the tests pass artificially.
- Reset only the disposable test database between cases.
- Seed records with deterministic IDs and unique test references.
- Assert both HTTP outcomes and durable database state after all concurrent requests settle.
- Do not use real student names, phone numbers, receipts, or payment evidence.

## Required race-condition cases

| Case | Concurrent action | Required invariant |
|---|---|---|
| Manual ledger entry | Submit the same idempotency key/reference concurrently | Exactly one logical transaction exists; retries return the original result or a clear conflict |
| Tuition payment | Pay the same student and billing month concurrently | At most one accepted payment exists for the same student/month; receipt sequence is unique |
| Tuition proof approval | Two Finance reviewers approve the same pending proof concurrently | Exactly one approval transition and one payment/ledger posting occur |
| Payroll payment | Two Finance users pay the same approved payroll run concurrently | Exactly one transition to paid and one payroll expense posting occur |
| Student updates | Two independent requests update different student fields from stale versions | The second update conflicts or safely merges; it must not silently erase the first update |

## Expected implementation controls

- Wrap each business operation in a PostgreSQL transaction.
- Use conditional state transitions (for example, update only where status is still pending or approved) and verify exactly one row was changed.
- Add unique constraints for stable idempotency keys and business invariants, after reconciling existing data.
- Generate receipt identifiers using a database sequence or another concurrency-safe allocator.
- Store the ledger posting and the related payment/payroll state transition in the same transaction.
- Return a stable response for a replayed idempotency key; return a clear conflict for a different request that collides with a business key.
- For optimistic concurrency on student records, add a version column and update with an expected version, incrementing version atomically.
- Do not rely on a process-local mutex as the correctness boundary.

## Acceptance criteria

1. Run each race case repeatedly with parallel requests and multiple DB connections.
2. Verify the number of durable rows, unique references, state transitions, and ledger totals after each run.
3. Verify rollback: deliberately fail the ledger insert and confirm the related payment/payroll state change also rolls back.
4. Verify replay: resend the exact same idempotency key and confirm no duplicate payment, receipt, or ledger row.
5. Verify conflict: reuse a key with a different payload and confirm the request is rejected.
6. Verify audit attribution: exactly one actor and timestamp are recorded for each successful state transition.
7. Run TypeScript checks, production build, and all integration tests in CI.

## Current status

This is a test specification only. The repository currently has JSON-file primary persistence for core app state and a PostgreSQL Finance mirror. These tests are not yet implemented or executed. No production data or schema is changed by this document.
