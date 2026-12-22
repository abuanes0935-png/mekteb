-- Al-Falah Academy commission ledger foundation.
-- ADDITIVE ONLY. Do not apply to production without backup, staging rehearsal,
-- reconciliation plan, and explicit Finance/Admin approval.
-- No commission rates or performance thresholds are seeded by this migration.
-- Student IDs and employee IDs remain TEXT until canonical relational identities are approved.

CREATE TABLE IF NOT EXISTS commission_rules (
  id TEXT PRIMARY KEY,
  source_type TEXT NOT NULL CHECK (source_type IN ('registration','performance')),
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  calculation_method TEXT NOT NULL CHECK (calculation_method IN ('fixed_etb','percentage')),
  fixed_amount_etb NUMERIC(18,2),
  percentage_rate NUMERIC(9,4),
  eligible_roles JSONB NOT NULL DEFAULT '[]'::jsonb,
  effective_from TIMESTAMPTZ NOT NULL,
  effective_to TIMESTAMPTZ,
  created_by TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT commission_rules_method_value_check CHECK (
    (calculation_method = 'fixed_etb' AND fixed_amount_etb IS NOT NULL AND fixed_amount_etb >= 0 AND percentage_rate IS NULL)
    OR (calculation_method = 'percentage' AND percentage_rate IS NOT NULL AND percentage_rate >= 0 AND percentage_rate <= 100 AND fixed_amount_etb IS NULL)
  ),
  CONSTRAINT commission_rules_effective_window_check CHECK (effective_to IS NULL OR effective_to > effective_from)
);
CREATE INDEX IF NOT EXISTS commission_rules_source_effective_idx ON commission_rules(source_type, enabled, effective_from);

CREATE TABLE IF NOT EXISTS commission_source_events (
  id TEXT PRIMARY KEY,
  source_type TEXT NOT NULL CHECK (source_type IN ('registration','performance')),
  source_event_id TEXT NOT NULL,
  student_id TEXT,
  verified_amount_etb NUMERIC(18,2) NOT NULL CHECK (verified_amount_etb >= 0),
  currency TEXT NOT NULL DEFAULT 'ETB' CHECK (currency = 'ETB'),
  status TEXT NOT NULL CHECK (status IN ('pending','verified','cancelled','reversed')),
  verified_at TIMESTAMPTZ,
  verified_by TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT commission_source_events_identity_unique UNIQUE(source_type, source_event_id),
  CONSTRAINT commission_source_events_verification_check CHECK (
    (status = 'verified' AND verified_at IS NOT NULL AND verified_by IS NOT NULL) OR status <> 'verified'
  )
);

CREATE TABLE IF NOT EXISTS commission_earnings (
  id TEXT PRIMARY KEY,
  source_event_id TEXT NOT NULL REFERENCES commission_source_events(id) ON DELETE RESTRICT,
  rule_id TEXT NOT NULL REFERENCES commission_rules(id) ON DELETE RESTRICT,
  employee_id TEXT NOT NULL,
  employee_role TEXT NOT NULL,
  contribution_evidence TEXT NOT NULL,
  eligible_base_etb NUMERIC(18,2) NOT NULL CHECK (eligible_base_etb >= 0),
  calculated_amount_etb NUMERIC(18,2) NOT NULL CHECK (calculated_amount_etb >= 0),
  currency TEXT NOT NULL DEFAULT 'ETB' CHECK (currency = 'ETB'),
  status TEXT NOT NULL DEFAULT 'pending_review'
    CHECK (status IN ('pending_review','approved','rejected','adjustment_required','settled')),
  idempotency_key TEXT NOT NULL UNIQUE,
  rule_snapshot JSONB NOT NULL,
  event_snapshot JSONB NOT NULL,
  payroll_run_id TEXT,
  created_by TEXT NOT NULL,
  reviewed_by TEXT,
  reviewed_at TIMESTAMPTZ,
  review_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT commission_earnings_event_employee_rule_unique UNIQUE(source_event_id, employee_id, rule_id),
  CONSTRAINT commission_earnings_review_state_check CHECK (
    status = 'pending_review' OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)
  )
);
CREATE INDEX IF NOT EXISTS commission_earnings_employee_status_idx ON commission_earnings(employee_id, status, created_at);
CREATE INDEX IF NOT EXISTS commission_earnings_payroll_run_idx ON commission_earnings(payroll_run_id);

CREATE TABLE IF NOT EXISTS commission_allocations (
  id TEXT PRIMARY KEY,
  earning_id TEXT NOT NULL REFERENCES commission_earnings(id) ON DELETE RESTRICT,
  employee_id TEXT NOT NULL,
  employee_role TEXT NOT NULL,
  share_basis_points INTEGER NOT NULL CHECK (share_basis_points > 0 AND share_basis_points <= 10000),
  allocated_amount_etb NUMERIC(18,2) NOT NULL CHECK (allocated_amount_etb >= 0),
  evidence TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT commission_allocations_earning_employee_unique UNIQUE(earning_id, employee_id)
);
CREATE INDEX IF NOT EXISTS commission_allocations_employee_idx ON commission_allocations(employee_id, created_at);

CREATE TABLE IF NOT EXISTS commission_adjustments (
  id TEXT PRIMARY KEY,
  earning_id TEXT NOT NULL REFERENCES commission_earnings(id) ON DELETE RESTRICT,
  adjustment_type TEXT NOT NULL CHECK (adjustment_type IN ('refund','correction','accounting')),
  amount_etb NUMERIC(18,2) NOT NULL CHECK (amount_etb > 0),
  reason TEXT NOT NULL,
  evidence_reference TEXT,
  requested_by TEXT NOT NULL,
  approved_by TEXT,
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT commission_adjustments_approval_check CHECK (
    (approved_by IS NULL AND approved_at IS NULL) OR (approved_by IS NOT NULL AND approved_at IS NOT NULL)
  )
);
CREATE INDEX IF NOT EXISTS commission_adjustments_earning_idx ON commission_adjustments(earning_id, created_at);

CREATE TABLE IF NOT EXISTS commission_audit_events (
  id TEXT PRIMARY KEY,
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('rule','source_event','earning','allocation','adjustment')),
  entity_id TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS commission_audit_entity_idx ON commission_audit_events(entity_type, entity_id, created_at);
CREATE INDEX IF NOT EXISTS commission_audit_actor_idx ON commission_audit_events(actor_id, created_at);
