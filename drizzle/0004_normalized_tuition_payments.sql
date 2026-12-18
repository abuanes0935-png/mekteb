-- Al-Falah Academy: normalized tuition payment foundation.
-- ADDITIVE ONLY. Do not apply until a verified backup, staging rehearsal,
-- student-ID reconciliation, receipt policy, and Finance sign-off are complete.
-- This migration creates empty tables; it does not import or alter legacy JSON data.
-- Currency remains ETB. No payment gateway or foreign-currency settlement is enabled.
-- Student IDs remain TEXT until a canonical relational student table is confirmed.

CREATE TABLE IF NOT EXISTS tuition_charges (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL,
  billing_period CHAR(7) NOT NULL
    CHECK (billing_period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  currency CHAR(3) NOT NULL DEFAULT 'ETB' CHECK (currency = 'ETB'),
  amount_due NUMERIC(18,2) NOT NULL CHECK (amount_due >= 0),
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open','partially_paid','paid','waived','cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by TEXT NOT NULL,
  UNIQUE (student_id, billing_period),
  UNIQUE (id, student_id)
);

CREATE INDEX IF NOT EXISTS tuition_charges_student_period_idx
  ON tuition_charges (student_id, billing_period);

CREATE TABLE IF NOT EXISTS tuition_payments (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL,
  amount NUMERIC(18,2) NOT NULL CHECK (amount > 0),
  currency CHAR(3) NOT NULL DEFAULT 'ETB' CHECK (currency = 'ETB'),
  payment_method TEXT NOT NULL
    CHECK (payment_method IN ('cash','telebirr','bank','other')),
  provider TEXT,
  provider_reference TEXT,
  receipt_number TEXT NOT NULL UNIQUE,
  paid_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'posted'
    CHECK (status IN ('pending','posted','reversed')),
  idempotency_key TEXT NOT NULL UNIQUE,
  received_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, student_id)
);

CREATE INDEX IF NOT EXISTS tuition_payments_student_paid_idx
  ON tuition_payments (student_id, paid_at DESC);

CREATE TABLE IF NOT EXISTS tuition_payment_allocations (
  id TEXT PRIMARY KEY,
  payment_id TEXT NOT NULL,
  charge_id TEXT NOT NULL,
  student_id TEXT NOT NULL,
  allocated_amount NUMERIC(18,2) NOT NULL CHECK (allocated_amount > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by TEXT NOT NULL,
  UNIQUE (payment_id, charge_id),
  CONSTRAINT tuition_allocations_payment_student_fkey
    FOREIGN KEY (payment_id, student_id) REFERENCES tuition_payments(id, student_id),
  CONSTRAINT tuition_allocations_charge_student_fkey
    FOREIGN KEY (charge_id, student_id) REFERENCES tuition_charges(id, student_id)
);

CREATE TABLE IF NOT EXISTS tuition_payment_proofs (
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
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','approved','rejected')),
  review_note TEXT,
  reviewed_by TEXT,
  reviewed_at TIMESTAMPTZ,
  payment_id TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, student_id),
  CONSTRAINT tuition_proofs_payment_student_fkey
    FOREIGN KEY (payment_id, student_id) REFERENCES tuition_payments(id, student_id),
  CHECK (
    (status = 'pending' AND reviewed_by IS NULL AND reviewed_at IS NULL AND payment_id IS NULL)
    OR
    (status = 'approved' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND payment_id IS NOT NULL)
    OR
    (status = 'rejected' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND payment_id IS NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS tuition_payment_proofs_one_pending_per_student_period
  ON tuition_payment_proofs (student_id, billing_period)
  WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS tuition_adjustments (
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
  CONSTRAINT tuition_adjustments_charge_student_fkey
    FOREIGN KEY (charge_id, student_id) REFERENCES tuition_charges(id, student_id)
);

-- Atomic receipt allocation: increment and read the counter in one SQL statement.
-- The application must choose and freeze the scope_key policy before use.
CREATE TABLE IF NOT EXISTS finance_receipt_sequences (
  scope_key TEXT PRIMARY KEY,
  last_number BIGINT NOT NULL DEFAULT 0 CHECK (last_number >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Stores request identity and the completed response for safe client retries.
CREATE TABLE IF NOT EXISTS finance_idempotency_keys (
  operation_key TEXT PRIMARY KEY,
  request_hash CHAR(64) NOT NULL,
  response_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS finance_idempotency_created_at_idx
  ON finance_idempotency_keys (created_at);
),
  amount NUMERIC(18,2) NOT NULL CHECK (amount > 0),
  currency CHAR(3) NOT NULL DEFAULT 'ETB' CHECK (currency = 'ETB'),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('telebirr','bank')),
  provider TEXT,
  provider_reference TEXT,
  paid_at TIMESTAMPTZ NOT NULL,
  private_file_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','approved','rejected')),
  review_note TEXT,
  reviewed_by TEXT,
  reviewed_at TIMESTAMPTZ,
  payment_id TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, student_id),
  CONSTRAINT tuition_proofs_payment_student_fkey
    FOREIGN KEY (payment_id, student_id) REFERENCES tuition_payments(id, student_id),
  CHECK (
    (status = 'pending' AND reviewed_by IS NULL AND reviewed_at IS NULL AND payment_id IS NULL)
    OR
    (status = 'approved' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND payment_id IS NOT NULL)
    OR
    (status = 'rejected' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND payment_id IS NULL)
  )
);

CREATE TABLE IF NOT EXISTS tuition_adjustments (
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
  CONSTRAINT tuition_adjustments_charge_student_fkey
    FOREIGN KEY (charge_id, student_id) REFERENCES tuition_charges(id, student_id)
);

-- Atomic receipt allocation: increment and read the counter in one SQL statement.
-- The application must choose and freeze the scope_key policy before use.
CREATE TABLE IF NOT EXISTS finance_receipt_sequences (
  scope_key TEXT PRIMARY KEY,
  last_number BIGINT NOT NULL DEFAULT 0 CHECK (last_number >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Stores request identity and the completed response for safe client retries.
CREATE TABLE IF NOT EXISTS finance_idempotency_keys (
  operation_key TEXT PRIMARY KEY,
  request_hash CHAR(64) NOT NULL,
  response_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS finance_idempotency_created_at_idx
  ON finance_idempotency_keys (created_at);
