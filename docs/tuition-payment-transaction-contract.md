

## Transaction-scoped idempotency claim and replay (added 2026-12-18)

`src/db/financeIdempotency.ts` adds two primitives:

- `claimFinanceIdempotency(client, { operationKey, requestHash })` inserts the canonical operation key with `ON CONFLICT DO NOTHING`. If the key already exists, it locks and verifies the stored hash. A different hash is rejected; a completed matching operation returns its stored response for replay; an incomplete committed claim is treated as an invariant violation.
- `completeFinanceIdempotency(client, operationKey, response)` stores the response and completion timestamp only for an uncompleted claim, and requires exactly one row to be updated.

Both use the caller's PostgreSQL transaction connection and never open or commit a transaction. The service must calculate the canonical SHA-256 request hash (including the student, amount, currency, method, provider/reference, paid date, and sorted allocations), then claim, perform every payment/allocation/ledger/proof/audit write, store the response, and commit within one transaction. A retry with a completed key replays the stored response; a mismatched payload is rejected. Tests cover claim, replay, hash conflict, incomplete claim, validation, and completion. CI runs the suite.

This remains a reusable persistence primitive; no live tuition route calls it yet. The route cutover remains blocked on private proof storage, approved receipt scope policy, charge/fee snapshot rules, and real PostgreSQL concurrency tests.
