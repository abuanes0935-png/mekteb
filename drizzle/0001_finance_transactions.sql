-- Al-Falah Academy: durable general Finance ledger
-- Apply only after taking a verified PostgreSQL backup.
-- This migration is additive and does not modify or delete existing records.

CREATE TABLE IF NOT EXISTS finance_transactions (
  id BIGSERIAL PRIMARY KEY,
  external_id TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL CHECK (type IN ('income', 'expense')),
  category TEXT NOT NULL,
  amount_etb NUMERIC(14, 2) NOT NULL CHECK (amount_etb > 0),
  description TEXT NOT NULL,
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'telebirr', 'bank', 'other')),
  reference TEXT,
  occurred_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS finance_transactions_reference_lower_uidx
  ON finance_transactions (LOWER(reference))
  WHERE reference IS NOT NULL;

CREATE INDEX IF NOT EXISTS finance_transactions_occurred_at_idx
  ON finance_transactions (occurred_at DESC);
