-- Disposable PostgreSQL smoke tests for the commission ledger migrations.
-- Run only against a CI/test database after drizzle/0005, drizzle/0006, and drizzle/0013.
BEGIN;

INSERT INTO commission_rules
  (id,source_type,enabled,calculation_method,percentage_rate,eligible_roles,effective_from,created_by,updated_by)
VALUES
  ('smoke-rule-registration','registration',true,'percentage',5.0000,'["operator","supervisor"]'::jsonb,'2026-01-01T00:00:00Z','smoke-admin','smoke-admin');

INSERT INTO commission_source_events
  (id,source_type,source_event_id,student_id,event_at,evidence_reference,verified_amount_etb,status,metadata)
VALUES
  ('smoke-event-registration','registration','smoke-enrollment-1','smoke-student-1','2026-02-01T00:00:00Z','smoke-proof-1',1000.00,'pending','{"event_type":"new_enrollment"}'::jsonb);

UPDATE commission_source_events
SET status='verified',verified_by='smoke-finance',verified_at=now()
WHERE id='smoke-event-registration' AND status='pending';

INSERT INTO commission_earnings
  (id,source_event_id,rule_id,employee_id,employee_role,contribution_evidence,eligible_base_etb,calculated_amount_etb,share_basis_points,idempotency_key,rule_snapshot,event_snapshot,created_by)
VALUES
  ('smoke-earning-1','smoke-event-registration','smoke-rule-registration','smoke-operator','operator','registration contribution',1000.00,50.00,10000,'smoke-commission-event-rule-employee','{}'::jsonb,'{}'::jsonb,'smoke-finance');

INSERT INTO commission_adjustments
  (id,earning_id,adjustment_type,amount_etb,reason,requested_by)
VALUES
  ('smoke-adjustment-1','smoke-earning-1','refund',10.00,'verified partial refund','smoke-finance');

UPDATE commission_adjustments
SET approved_by='smoke-admin',approved_at=now()
WHERE id='smoke-adjustment-1' AND requested_by<>'smoke-admin';

INSERT INTO commission_audit_events
  (id,actor_id,action,entity_type,entity_id,metadata)
VALUES
  ('smoke-audit-1','smoke-admin','smoke_test','earning','smoke-earning-1','{}'::jsonb);

-- Accounting corrections retain an explicit signed direction in the ledger.
INSERT INTO commission_adjustments
  (id,earning_id,adjustment_type,amount_etb,accounting_direction,reason,requested_by)
VALUES
  ('smoke-adjustment-accounting','smoke-earning-1','accounting',3.00,'decrease','signed accounting correction','smoke-finance');

DO $$
BEGIN
  IF (SELECT accounting_direction FROM commission_adjustments
      WHERE id='smoke-adjustment-accounting') <> 'decrease' THEN
    RAISE EXCEPTION 'Accounting adjustment direction was not persisted';
  END IF;

  BEGIN
    INSERT INTO commission_adjustments
      (id,earning_id,adjustment_type,amount_etb,accounting_direction,reason,requested_by)
    VALUES
      ('smoke-invalid-direction','smoke-earning-1','refund',1.00,'increase','invalid direction/type pair','smoke-finance');
    RAISE EXCEPTION 'Non-accounting adjustment unexpectedly accepted an accounting direction';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
END $$;

DO $$
BEGIN
  IF (SELECT status FROM commission_source_events WHERE id='smoke-event-registration') <> 'verified' THEN
    RAISE EXCEPTION 'Commission source event verification failed';
  END IF;
  IF (SELECT approved_by FROM commission_adjustments WHERE id='smoke-adjustment-1') <> 'smoke-admin' THEN
    RAISE EXCEPTION 'Commission adjustment approval failed';
  END IF;
  IF (SELECT share_basis_points FROM commission_earnings WHERE id='smoke-earning-1') <> 10000 THEN
    RAISE EXCEPTION 'Commission contributor allocation was not preserved';
  END IF;
END $$;

-- Unique source-event identity must reject a duplicate business event.
DO $$
BEGIN
  BEGIN
    INSERT INTO commission_source_events
      (id,source_type,source_event_id,event_at,evidence_reference,verified_amount_etb,status)
    VALUES
      ('smoke-event-duplicate','registration','smoke-enrollment-1','2026-02-01T00:00:00Z','duplicate',1000.00,'pending');
    RAISE EXCEPTION 'Duplicate commission source event unexpectedly accepted';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;
END $$;

-- A verified event cannot omit its verifier/timestamp.
DO $$
BEGIN
  BEGIN
    INSERT INTO commission_source_events
      (id,source_type,source_event_id,event_at,evidence_reference,verified_amount_etb,status)
    VALUES
      ('smoke-event-invalid','performance','smoke-performance-invalid','2026-02-01T00:00:00Z','smoke-evidence',100.00,'verified');
    RAISE EXCEPTION 'Unattested verified commission event unexpectedly accepted';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
END $$;

ROLLBACK;
