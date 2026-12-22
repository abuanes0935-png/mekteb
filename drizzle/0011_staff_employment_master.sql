-- Canonical staff employment metadata used for commission eligibility.
-- Existing accounts are intentionally not backfilled: account creation dates are not
-- authoritative employment start dates. Finance/Admin must record verified data.
CREATE TABLE IF NOT EXISTS staff_employment_records (
  employee_id TEXT PRIMARY KEY REFERENCES app_accounts(id) ON DELETE RESTRICT,
  employment_start_date DATE NOT NULL,
  employment_end_date DATE,
  employment_status TEXT NOT NULL CHECK (
    employment_status IN ('active','leave','suspended','resigned','terminated')
  ),
  updated_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT staff_employment_dates_check CHECK (
    employment_end_date IS NULL OR employment_end_date >= employment_start_date
  ),
  CONSTRAINT staff_employment_exit_date_check CHECK (
    (employment_status IN ('resigned','terminated') AND employment_end_date IS NOT NULL)
    OR (employment_status NOT IN ('resigned','terminated') AND employment_end_date IS NULL)
  )
);

CREATE TABLE IF NOT EXISTS staff_employment_audit_events (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES app_accounts(id) ON DELETE RESTRICT,
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('created','updated')),
  previous_start_date DATE,
  new_start_date DATE NOT NULL,
  previous_end_date DATE,
  new_end_date DATE,
  previous_status TEXT,
  new_status TEXT NOT NULL CHECK (
    new_status IN ('active','leave','suspended','resigned','terminated')
  ),
  reason TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS staff_employment_audit_employee_idx
  ON staff_employment_audit_events(employee_id, created_at);

-- Preserve the exact employment evidence used for each earning calculation.
ALTER TABLE commission_earnings
  ADD COLUMN IF NOT EXISTS employment_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb;
