

## Transaction-scoped idempotency claim and replay (added 2026-12-18)

`src/db/financeIdempotency.ts` adds two primitives:

- `claimFinanceIdempotency(client, { operationKey, requestHash })` inserts the canonical operation key with `ON CONFLICT DO NOTHING`. If the key already exists, it locks and verifies the stored hash. A different hash is rejected; a completed matching operation returns its stored response for replay; an incomplete committed claim is treated as an invariant violation.
- `completeFinanceIdempotency(client, operationKey, response)` stores the response and completion timestamp only for an uncompleted claim, and requires exactly one row to be updated.

Both use the caller's PostgreSQL transaction connection and never open or commit a transaction. The service must calculate the canonical SHA-256 request hash (including the student, amount, currency, method, provider/reference, paid date, and sorted allocations), then claim, perform every payment/allocation/ledger/proof/audit write, store the response, and commit within one transaction. A retry with a completed key replays the stored response; a mismatched payload is rejected. Tests cover claim, replay, hash conflict, incomplete claim, validation, and completion. CI runs the suite.

This remains a reusable persistence primitive; no live tuition route calls it yet. The route cutover remains blocked on private proof storage, approved receipt scope policy, charge/fee snapshot rules, and real PostgreSQL concurrency tests.

## Private proof-file storage contract (added 2026-12-18)

The normalized proof table stores only a private object key. It must never store a public download URL, base64 data URL, or raw image bytes. The current JSON-backed proof submission route still stores `image_data_url`; it is legacy behavior and must not be treated as compliant with this contract.

Before implementing or switching proof upload/review routes, the storage adapter must satisfy all of the following:

- Use a private bucket/container with public access prevention and no object-level public ACLs.
- Generate opaque, unpredictable object keys on the server. Do not put student names, phone numbers, IDs, or payment references in object names.
- Accept only explicitly allowed image formats (JPEG, PNG, WebP); verify both declared MIME type and file signature, enforce a documented byte limit, and reject malformed or oversized uploads before storage.
- Keep upload credentials server-side. Browser clients must not receive service-account credentials or unrestricted bucket access.
- Authorize every proof read against the authenticated user and active role. Finance/Admin/Owner may review proofs; a student may read only their own proof. Do not expose object keys as directly fetchable public URLs.
- For display, issue a short-lived, read-only signed URL only after authorization, or stream the object through an authenticated endpoint. Never persist signed URLs in the database or audit metadata.
- Make object creation and database submission failure-safe: if the database transaction fails after upload, delete the unreferenced object; if cleanup fails, emit an operational alert without returning a successful submission.
- Record proof submission, approval/rejection, and any privileged proof-file access in the audit trail without recording file bytes, signed URLs, or credentials.
- Define retention and deletion policy before production use. Rejected and superseded files must not be retained indefinitely by accident.

### Required storage integration tests

Use a disposable test bucket/container and verify: anonymous reads fail; an unrelated student cannot read another student's proof; a finance reviewer can read a pending proof; signed URLs expire; disallowed MIME/signature and oversized files are rejected; database failure triggers object cleanup; cleanup failure is observable; and no API response or database row contains a public URL or base64 image payload.

### Configuration and cutover gate

The repository currently has Firebase client configuration values but no verified server-side Storage Admin initialization or proof-file bucket credentials. A configured client-side bucket name alone is not proof that the server can securely upload, sign, or delete private objects. The storage provider, server credential mechanism, bucket name, size limit, and retention period therefore remain deployment decisions. Do not invent defaults or switch the legacy route until those values are supplied and the integration tests above pass.

The proof-row lock and conditional finalizer in `src/db/tuitionPaymentProofReview.ts` are persistence primitives only. They do not upload files, authorize file reads, create the payment/ledger rows, or make the existing JSON route concurrency-safe.
