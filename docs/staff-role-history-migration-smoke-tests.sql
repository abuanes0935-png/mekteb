-- Disposable PostgreSQL smoke tests for effective-dated staff role history.
BEGIN;

INSERT INTO app_accounts (id,email_normalized,password_hash,full_name,created_at)
VALUES (
  'staff-role-history-smoke',
  'staff-role-history-smoke@example.test',
  'scrypt:' || repeat('c',32) || ':' || repeat('d',128),
  'Staff Role History Smoke Test',
  now()
);

INSERT INTO app_account_roles (user_id,role)
VALUES ('staff-role-history-smoke','operator');

INSERT INTO staff_role_assignments (
  id,employee_id,role,effective_from,effective_to,evidence_reference,assigned_by
) VALUES (
  'staff-role-assignment-smoke','staff-role-history-smoke','operator',
  DATE '2026-01-01',DATE '2026-07-01','HR file role period 1','finance-smoke'
);

INSERT INTO staff_role_assignments (
  id,employee_id,role,effective_from,effective_to,evidence_reference,assigned_by
) VALUES (
  'staff-role-assignment-smoke-2','staff-role-history-smoke','supervisor',
  DATE '2026-07-01',NULL,'HR file role period 2','finance-smoke'
);

INSERT INTO staff_role_assignment_audit_events (
  id,assignment_id,employee_id,actor_id,action,reason
) VALUES (
  'staff-role-audit-smoke','staff-role-assignment-smoke','staff-role-history-smoke',
  'finance-smoke','assigned','Verified personnel role record'
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM staff_role_assignments
    WHERE employee_id='staff-role-history-smoke'
      AND role='operator'
      AND effective_from=DATE '2026-01-01'
      AND effective_to=DATE '2026-07-01'
  ) THEN
    RAISE EXCEPTION 'Historical staff role assignment was not persisted';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM staff_role_assignments
    WHERE employee_id='staff-role-history-smoke'
      AND role='supervisor'
      AND effective_from=DATE '2026-07-01'
      AND effective_to IS NULL
  ) THEN
    RAISE EXCEPTION 'Current staff role assignment was not persisted';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM staff_role_assignment_audit_events
    WHERE id='staff-role-audit-smoke'
      AND reason='Verified personnel role record'
  ) THEN
    RAISE EXCEPTION 'Staff role assignment audit was not persisted';
  END IF;
END $$;

DO $$
BEGIN
  BEGIN
    INSERT INTO staff_role_assignments (
      id,employee_id,role,effective_from,effective_to,evidence_reference,assigned_by
    ) VALUES (
      'staff-role-invalid-window','staff-role-history-smoke','operator',
      DATE '2026-07-01',DATE '2026-07-01','invalid test','finance-smoke'
    );
    RAISE EXCEPTION 'Expected invalid role assignment window to fail';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
END $$;

ROLLBACK;
