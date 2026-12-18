-- TEST-ONLY PROTOTYPE. DO NOT RUN AGAINST PRODUCTION.
-- Reviewed against the current Drizzle schema on branch chatgpt/al-falah-review-fixes.
-- No production migration is authorized by this file.
-- student_id remains TEXT because the current application has no canonical SQL
-- students table to reference. Add a real FK only after identity migration is designed.

BEGIN;

CREATE TABLE IF NOT EXISTS tuition_charges_test (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL,
  billing_period CHAR(7) NOT NULL CHECK (billing_period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  currency CHAR(3) NOT NULL DEFAULT 'ETB' CHECK (currency = 'ETB'),
  amount_due NUMERIC(18,2) NOT NULL CHECK (amount_due >= 0),
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open','partially_paid','paid','waived','cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by TEXT NOT NULL,
  UNIQUE (student_id, billing_period),
  UNIQUE (id, student_id)
);

CREATE INDEX IF NOT EXISTS tuition_charges_test_student_period_idx
  ON tuition_charges_test (student_id, billing_period);

CREATE TABLE IF NOT EXISTS tuition_payments_test (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL,
  amount NUMERIC(18,2) NOT NULL CHECK (amount > 0),
  currency CHAR(3) NOT NULL DEFAULT 'ETB' CHECK (currency = 'ETB'),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cash','telebirr','bank','other')),
  provider TEXT,
  provider_reference TEXT,
  receipt_number TEXT NOT NULL UNIQUE,
  paid_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'posted' CHECK (status IN ('pending','posted','reversed')),
  idempotency_key TEXT NOT NULL UNIQUE,
  received_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, student_id)
);

CREATE INDEX IF NOT EXISTS tuition_payments_test_student_paid_idx
  ON tuition_payments_test (student_id, paid_at DESC);

CREATE TABLE IF NOT EXISTS tuition_payment_allocations_test (
  id TEXT PRIMARY KEY,
  payment_id TEXT NOT NULL,
  charge_id TEXT NOT NULL,
  student_id TEXT NOT NULL,
  allocated_amount NUMERIC(18,2) NOT NULL CHECK (allocated_amount > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by TEXT NOT NULL,
  UNIQUE (payment_id, charge_id),
  CONSTRAINT tuition_allocations_test_payment_student_fkey
    FOREIGN KEY (payment_id, student_id) REFERENCES tuition_payments_test(id, student_id),
  CONSTRAINT tuition_allocations_test_charge_student_fkey
    FOREIGN KEY (charge_id, student_id) REFERENCES tuition_charges_test(id, student_id)
);

CREATE TABLE IF NOT EXISTS tuition_payment_proofs_test (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL,
  billing_period CHAR(7) NOT NULL
    CHECK (billing_period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  amount NUMERIC(18,2) NOT NULL CHECK (amount > 0),
  currency CHAR(3) NOT NULL DEFAULT 'ETB' CHECK (currency = 'ETB'),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('telebirr','bank')),
  provider TEXT,
  provider_reference TEXT,
  paid_at TIMESTAMPTZ NOT NULL,
  private_file_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  review_note TEXT,
  reviewed_by TEXT,
  reviewed_at TIMESTAMPTZ,
  payment_id TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, student_id),
  CONSTRAINT tuition_proofs_test_payment_student_fkey
    FOREIGN KEY (payment_id, student_id) REFERENCES tuition_payments_test(id, student_id),
  CHECK (
    (status = 'pending' AND reviewed_by IS NULL AND reviewed_at IS NULL AND payment_id IS NULL)
    OR
    (status = 'approved' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND payment_id IS NOT NULL)
    OR
    (status = 'rejected' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND payment_id IS NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS tuition_payment_proofs_test_one_pending_per_student_period
  ON tuition_payment_proofs_test (student_id, billing_period)
  WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS tuition_adjustments_test (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL,
  charge_id TEXT NOT NULL,
  adjustment_type TEXT NOT NULL
    CHECK (adjustment_type IN ('discount','scholarship','waiver','correction')),
  amount NUMERIC(18,2) NOT NULL CHECK (amount > 0),
  currency CHAR(3) NOT NULL DEFAULT 'ETB' CHECK (currency = 'ETB'),
  reason TEXT NOT NULL,
  approved_by TEXT NOT NULL,
  approved_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT tuition_adjustments_test_charge_student_fkey
    FOREIGN KEY (charge_id, student_id) REFERENCES tuition_charges_test(id, student_id)
);

CREATE TABLE IF NOT EXISTS finance_receipt_sequences_test (
  scope_key TEXT PRIMARY KEY,
  next_number BIGINT NOT NULL CHECK (next_number > 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMIT;

-- IMPORTANT TESTS BEFORE ANY ADOPTION:
-- 1. Verify the application transaction allocates a receipt sequence atomically.
-- 2. Enforce SUM(allocations) <= payment.amount and <= charge outstanding amount
--    in a serialized DB transaction (a simple CHECK cannot enforce cross-row sums).
-- 3. Confirm whether receipt numbering is academy-wide or branch/year scoped.
-- 4. Confirm whether a single proof can cover more than one payment (this prototype
--    intentionally models one proof -> at most one payment).
-- 5. Confirm retention/access controls for private proof files.
-- 6. Confirm legacy student identity mapping before adding foreign keys/backfill.
-- 7. Reconcile approved payments against the existing finance_transactions ledger
--    using a stable external ID; do not rewrite old ledger entries.
-- 8. Currency is deliberately ETB-only in this prototype. International currency
--    support is a later extension; Visa/Mastercard gateways are not connected.
),
  amount NUMERIC(18,2) NOT NULL CHECK (amount > 0),
  currency CHAR(3) NOT NULL DEFAULT 'ETB' CHECK (currency = 'ETB'),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('telebirr','bank')),
  provider TEXT,
  provider_reference TEXT,
  paid_at TIMESTAMPTZ NOT NULL,
  private_file_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  review_note TEXT,
  reviewed_by TEXT,
  reviewed_at TIMESTAMPTZ,
  payment_id TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, student_id),
  CONSTRAINT tuition_proofs_test_payment_student_fkey
    FOREIGN KEY (payment_id, student_id) REFERENCES tuition_payments_test(id, student_id),
  CHECK (
    (status = 'pending' AND reviewed_by IS NULL AND reviewed_at IS NULL AND payment_id IS NULL)
    OR
    (status = 'approved' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND payment_id IS NOT NULL)
    OR
    (status = 'rejected' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND payment_id IS NULL)
  )
);

CREATE TABLE IF NOT EXISTS tuition_adjustments_test (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL,
  charge_id TEXT NOT NULL,
  adjustment_type TEXT NOT NULL
    CHECK (adjustment_type IN ('discount','scholarship','waiver','correction')),
  amount NUMERIC(18,2) NOT NULL CHECK (amount > 0),
  currency CHAR(3) NOT NULL DEFAULT 'ETB' CHECK (currency = 'ETB'),
  reason TEXT NOT NULL,
  approved_by TEXT NOT NULL,
  approved_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT tuition_adjustments_test_charge_student_fkey
    FOREIGN KEY (charge_id, student_id) REFERENCES tuition_charges_test(id, student_id)
);

CREATE TABLE IF NOT EXISTS finance_receipt_sequences_test (
  scope_key TEXT PRIMARY KEY,
  next_number BIGINT NOT NULL CHECK (next_number > 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMIT;

-- IMPORTANT TESTS BEFORE ANY ADOPTION:
-- 1. Verify the application transaction allocates a receipt sequence atomically.
-- 2. Enforce SUM(allocations) <= payment.amount and <= charge outstanding amount
--    in a serialized DB transaction (a simple CHECK cannot enforce cross-row sums).
-- 3. Confirm whether receipt numbering is academy-wide or branch/year scoped.
-- 4. Confirm whether a single proof can cover more than one payment (this prototype
--    intentionally models one proof -> at most one payment).
-- 5. Confirm retention/access controls for private proof files.
-- 6. Confirm legacy student identity mapping before adding foreign keys/backfill.
-- 7. Reconcile approved payments against the existing finance_transactions ledger
--    using a stable external ID; do not rewrite old ledger entries.
-- 8. Currency is deliberately ETB-only in this prototype. International currency
--    support is a later extension; Visa/Mastercard gateways are not connected.
