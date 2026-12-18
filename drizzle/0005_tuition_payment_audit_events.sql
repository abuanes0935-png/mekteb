-- Add a minimal immutable audit trail for normalized tuition-payment operations.
-- Apply only after backup and the approved staging rehearsal; do not run automatically.
CREATE TABLE IF NOT EXISTS tuition_payment_audit_events (
  id TEXT PRIMARY KEY,
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN (
    'payment_posted',
    'proof_submitted',
    'proof_approved',
    'proof_rejected',
    'payment_reversed',
    'charge_adjusted'
  )),
  entity_type TEXT NOT NULL CHECK (entity_type IN ('payment','proof','charge')),
  entity_id TEXT NOT NULL,
  related_payment_id TEXT REFERENCES tuition_payments(id),
  related_proof_id TEXT REFERENCES tuition_payment_proofs(id),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS tuition_payment_audit_entity_idx
  ON tuition_payment_audit_events (entity_type, entity_id, created_at DESC);

CREATE INDEX IF NOT EXISTS tuition_payment_audit_actor_idx
  ON tuition_payment_audit_events (actor_id, created_at DESC);

-- Audit rows are append-only. Corrections are represented by a new event.
CREATE OR REPLACE FUNCTION prevent_tuition_payment_audit_event_mutation()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'tuition payment audit events are append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS tuition_payment_audit_events_no_update
  ON tuition_payment_audit_events;
CREATE TRIGGER tuition_payment_audit_events_no_update
  BEFORE UPDATE OR DELETE ON tuition_payment_audit_events
  FOR EACH ROW EXECUTE FUNCTION prevent_tuition_payment_audit_event_mutation();

-- TRUNCATE is statement-level and does not fire row-level DELETE triggers.
CREATE TRIGGER tuition_payment_audit_events_no_truncate
  BEFORE TRUNCATE ON tuition_payment_audit_events
  FOR EACH STATEMENT EXECUTE FUNCTION prevent_tuition_payment_audit_event_mutation();
