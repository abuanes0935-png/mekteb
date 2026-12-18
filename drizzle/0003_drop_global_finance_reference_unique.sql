-- Finance references are not globally unique across all channels and transaction types.
-- Keep external_id as the stable idempotency key. Add scoped business-key constraints
-- only after provider/source fields and legacy data have been reconciled.
DROP INDEX IF EXISTS finance_transactions_reference_lower_uidx;
