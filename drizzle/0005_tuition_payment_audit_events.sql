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
