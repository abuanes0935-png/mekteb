

## Transaction-scoped proof review primitives (added 2026-12-18)

`src/db/tuitionPaymentProofReview.ts` adds two primitives for a future proof-review transaction:

- `lockTuitionPaymentProof(client, proofId)` reads the proof using `SELECT ... FOR UPDATE` on the caller's checked-out PostgreSQL connection. It returns null for a missing proof and returns the current status so the service can distinguish a stale review from a missing record.
- `finalizeTuitionProofReview(client, input)` conditionally updates only a still-pending, unreviewed, unlinked proof. Approval requires a payment ID; rejection forbids one. It returns false if another transaction has already finalized the proof.

Both functions use the caller's `PoolClient`, never open or commit a transaction, and do not create payments, receipts, ledger rows, or audit events. The future service must first claim the deterministic proof-approval idempotency key, lock the proof, create all related financial rows, finalize the proof, append the audit event, and commit everything together. The new unit tests cover locking, missing/invalid IDs, approval/rejection linkage, and stale concurrent updates. CI now runs the test suite.

These are concurrency-safe building blocks, not a completed approval workflow. The live JSON proof routes remain unchanged; PostgreSQL migrations and private object storage are still not applied or connected.
