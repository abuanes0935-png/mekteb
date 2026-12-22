-- Effective-dated, auditable role assignments for event-date commission eligibility.
-- No historical roles are inferred from today's app_account_roles rows.
CREATE TABLE IF NOT EXISTS staff_role_assignments (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES app_accounts(id) ON DELETE RESTRICT,
  role TEXT NOT NULL CHECK (
    role IN ('operator','supervisor','media_officer','qa','ustaz')
  ),
  effective_from DATE NOT NULL,
  effective_to DATE,
  evidence_reference TEXT NOT NULL,
  assigned_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT staff_role_assignment_window_check CHECK (
    effective_to IS NULL OR effective_to > effective_from
  )
);

CREATE INDEX IF NOT EXISTS staff_role_assignments_employee_role_window_idx
  ON staff_role_assignments(employee_id,role,effective_from,effective_to);

CREATE TABLE IF NOT EXISTS staff_role_assignment_audit_events (
  id TEXT PRIMARY KEY,
  assignment_id TEXT NOT NULL REFERENCES staff_role_assignments(id) ON DELETE RESTRICT,
  employee_id TEXT NOT NULL REFERENCES app_accounts(id) ON DELETE RESTRICT,
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('assigned','closed')),
  previous_effective_to DATE,
  new_effective_to DATE,
  reason TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS staff_role_assignment_audit_employee_idx
  ON staff_role_assignment_audit_events(employee_id,created_at);
