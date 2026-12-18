-- Disposable PostgreSQL smoke tests for 0008_app_accounts_and_sessions.sql.
-- All fixtures are rolled back.

BEGIN;

INSERT INTO app_accounts (
  id, email_normalized, password_hash, full_name, phone, is_active, created_at
) VALUES (
  'qr-account-smoke-1',
  'qr-account-smoke-1@example.test',
  'test-hash-only',
  'QR Smoke Account',
  '',
  TRUE,
  NOW()
);

INSERT INTO app_account_roles (user_id, role)
VALUES ('qr-account-smoke-1', 'ustaz');

DO $$
BEGIN
  BEGIN
    INSERT INTO app_account_roles (user_id, role)
    VALUES ('qr-account-smoke-1', 'ustaz');
    RAISE EXCEPTION 'duplicate account role unexpectedly accepted';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;

  BEGIN
    INSERT INTO app_account_roles (user_id, role)
    VALUES ('qr-account-smoke-1', 'superuser');
    RAISE EXCEPTION 'unknown account role unexpectedly accepted';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  BEGIN
    INSERT INTO app_accounts (
      id, email_normalized, password_hash, full_name, created_at
    ) VALUES (
      'qr-account-smoke-2',
      'qr-account-smoke-1@example.test',
      'test-hash-only',
      'Duplicate Email',
      NOW()
    );
    RAISE EXCEPTION 'duplicate normalized email unexpectedly accepted';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;

  BEGIN
    INSERT INTO app_sessions (
      token_id_hash, user_id, active_role, issued_at, expires_at
    ) VALUES (
      decode(repeat('ab', 32), 'hex'),
      'qr-account-smoke-1',
      'ustaz',
      NOW(),
      NOW()
    );
    RAISE EXCEPTION 'session with non-positive lifetime unexpectedly accepted';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
END $$;

INSERT INTO app_sessions (
  token_id_hash, user_id, active_role, issued_at, expires_at
) VALUES (
  decode(repeat('ab', 32), 'hex'),
  'qr-account-smoke-1',
  'ustaz',
  NOW(),
  NOW() + INTERVAL '1 hour'
);

DO $$
BEGIN
  BEGIN
    INSERT INTO app_sessions (
      token_id_hash, user_id, active_role, issued_at, expires_at
    ) VALUES (
      decode(repeat('ab', 32), 'hex'),
      'qr-account-smoke-1',
      'ustaz',
      NOW(),
      NOW() + INTERVAL '2 hours'
    );
    RAISE EXCEPTION 'duplicate token identifier hash unexpectedly accepted';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;

  BEGIN
    INSERT INTO app_sessions (
      token_id_hash, user_id, active_role, issued_at, expires_at
    ) VALUES (
      decode(repeat('cd', 31), 'hex'),
      'qr-account-smoke-1',
      'ustaz',
      NOW(),
      NOW() + INTERVAL '1 hour'
    );
    RAISE EXCEPTION 'invalid token identifier hash length unexpectedly accepted';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
END $$;

DELETE FROM app_accounts WHERE id = 'qr-account-smoke-1';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM app_account_roles WHERE user_id = 'qr-account-smoke-1') THEN
    RAISE EXCEPTION 'account role rows were not cascade-deleted';
  END IF;
  IF EXISTS (SELECT 1 FROM app_sessions WHERE user_id = 'qr-account-smoke-1') THEN
    RAISE EXCEPTION 'session rows were not cascade-deleted';
  END IF;
END $$;

ROLLBACK;
