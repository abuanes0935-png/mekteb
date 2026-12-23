-- Smoke-test the finance idempotency migration on disposable PostgreSQL.
BEGIN;

DO $$
DECLARE
  table_exists BOOLEAN;
  stored_hash CHAR(64);
  stored_response JSONB;
BEGIN
  SELECT to_regclass('public.finance_idempotency_keys') IS NOT NULL INTO table_exists;
  IF NOT table_exists THEN
    RAISE EXCEPTION 'finance_idempotency_keys table is missing';
  END IF;

  INSERT INTO finance_idempotency_keys (operation_key, request_hash)
  VALUES ('smoke:payroll-run-1', repeat('a', 64));

  UPDATE finance_idempotency_keys
     SET response_json = '{"status":"paid","runId":"run-1"}'::jsonb,
         completed_at = now()
   WHERE operation_key = 'smoke:payroll-run-1';

  SELECT request_hash, response_json
    INTO stored_hash, stored_response
    FROM finance_idempotency_keys
   WHERE operation_key = 'smoke:payroll-run-1';

  IF stored_hash <> repeat('a', 64) OR stored_response->>'runId' <> 'run-1' THEN
    RAISE EXCEPTION 'finance idempotency claim did not persist expected data';
  END IF;

  BEGIN
    INSERT INTO finance_idempotency_keys (operation_key, request_hash, response_json)
    VALUES ('smoke:invalid-incomplete', repeat('b', 64), '{"invalid":true}'::jsonb);
    RAISE EXCEPTION 'incomplete response state unexpectedly accepted';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
END $$;

ROLLBACK;
