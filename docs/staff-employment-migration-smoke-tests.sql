-- Disposable PostgreSQL smoke tests for staff employment and commission evidence snapshots.
BEGIN;

INSERT INTO app_accounts (id,email_normalized,password_hash,full_name,created_at)
VALUES (
  'staff-employment-smoke',
  'staff-employment-smoke@example.test',
  'scrypt:' || repeat('a',32) || ':' || repeat('b',128),
  'Staff Employment Smoke Test',
  now()
);

INSERT INTO app_account_roles (user_id,role)
VALUES ('staff-employment-smoke','operator');

INSERT INTO staff_employment_records (
  employee_id,employment_start_date,employment_end_date,employment_status,updated_by
) VALUES (
  'staff-employment-smoke','2026-01-10',NULL,'active','finance-smoke'
);

INSERT INTO staff_employment_audit_events (
  id,employee_id,actor_id,action,new_start_date,new_status,reason
) VALUES (
  'staff-employment-audit-smoke','staff-employment-smoke','finance-smoke',
  'created','2026-01-10','active','Verified personnel record'
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM staff_employment_records
    WHERE employee_id='staff-employment-smoke'
      AND employment_start_date=DATE '2026-01-10'
      AND employment_status='active'
  ) THEN
    RAISE EXCEPTION 'Staff employment record was not persisted';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM staff_employment_audit_events
    WHERE id='staff-employment-audit-smoke'
      AND reason='Verified personnel record'
  ) THEN
    RAISE EXCEPTION 'Staff employment audit record was not persisted';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name='commission_earnings'
      AND column_name='employment_snapshot'
      AND is_nullable='NO'
  ) THEN
    RAISE EXCEPTION 'Commission employment snapshot column is missing';
  END IF;
END $$;

DO $$
BEGIN
  BEGIN
    UPDATE staff_employment_records
    SET employment_status='resigned', employment_end_date=NULL
    WHERE employee_id='staff-employment-smoke';
    RAISE EXCEPTION 'Expected a resigned record without an end date to fail';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
END $$;

UPDATE staff_employment_records
SET employment_status='resigned',employment_end_date=DATE '2026-12-01',updated_by='finance-smoke'
WHERE employee_id='staff-employment-smoke';

INSERT INTO staff_employment_audit_events (
  id,employee_id,actor_id,action,
  previous_start_date,new_start_date,previous_end_date,new_end_date,
  previous_status,new_status,reason
) VALUES (
  'staff-employment-audit-smoke-2','staff-employment-smoke','finance-smoke','updated',
  DATE '2026-01-10',DATE '2026-01-10',NULL,DATE '2026-12-01',
  'active','resigned','Employment ended; historical commission remains reviewable'
);

ROLLBACK;
