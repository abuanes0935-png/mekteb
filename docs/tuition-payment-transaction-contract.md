

## Transaction-scoped audit writer (added 2026-12-18)

`src/db/tuitionPaymentAudit.ts` adds `appendTuitionPaymentAuditEvent(client, input)`. It validates event, actor, and entity identifiers, serializes metadata as JSON, and inserts the audit event on the caller's PostgreSQL transaction connection. It does not open or commit a transaction. The database migration's append-only trigger prevents later update, delete, and truncate operations. Tests cover insertion, optional references, metadata defaults, and invalid input; CI runs the audit-writer suite.

This is an audit persistence primitive only. It does not itself enforce actor authorization or guarantee that callers append an event; the eventual payment/proof service must perform authorization and append the audit row in the same transaction as the financial writes.
