-- Finance operation idempotency claims.
-- Additive only: this table is used inside the same transaction as the finance write.
CREATE TABLE IF NOT EXISTS finance_idempotency_keys (
  operation_key TEXT PRIMARY KEY,
  request_hash CHAR(64) NOT NULL,
  response_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ,
  CONSTRAINT finance_idempotency_operation_key_check
    CHECK (length(btrim(operation_key)) BETWEEN 1 AND 256),
  CONSTRAINT finance_idempotency_request_hash_check
    CHECK (request_hash ~ '^[a-f0-9]{64}$'),
  CONSTRAINT finance_idempotency_completion_pair_check
    CHECK (
      (completed_at IS NULL AND response_json IS NULL)
      OR (completed_at IS NOT NULL AND response_json IS NOT NULL)
    )
);

CREATE INDEX IF NOT EXISTS finance_idempotency_created_at_idx
  ON finance_idempotency_keys (created_at);
