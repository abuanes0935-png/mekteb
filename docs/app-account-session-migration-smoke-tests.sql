-- Disposable PostgreSQL smoke tests for 0008_app_accounts_and_sessions.sql.
-- All fixtures are rolled back.

BEGIN;

INSERT INTO app_accounts (
  id, email_normalized, password_hash, full_name, phone, is_active, created_at
) VALUES (
  'qr-account-smoke-1',
  'qr-account-smoke-1@example.test',
  'scrypt:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
  'QR Smoke Account',
  '',
  TRUE,
  NOW()
);

INSERT INTO app_account_roles (user_id, role)
VALUES ('qr-account-smoke-1', 'ustaz');

SET CONSTRAINTS app_accounts_require_role, app_account_roles_require_role IMMEDIATE;
SET CONSTRAINTS app_accounts_require_role, app_account_roles_require_role DEFERRED;

DO $$
BEGIN
  BEGIN
    INSERT INTO app_accounts (
      id, email_normalized, password_hash, full_name, created_at
    ) VALUES (
      'qr-account-smoke-roleless',
      'roleless@example.test',
      'scrypt:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      'Roleless Account',
      NOW()
    );
    SET CONSTRAINTS app_accounts_require_role IMMEDIATE;
    RAISE EXCEPTION 'account without roles unexpectedly accepted';
  EXCEPTION WHEN check_violation THEN
    SET CONSTRAINTS app_accounts_require_role DEFERRED;
  END;
END $$;

DO $$
DECLARE
  locked_account_id TEXT;
BEGIN
  SELECT a.id INTO locked_account_id
    FROM app_accounts a
    LEFT JOIN app_account_roles r ON r.user_id = a.id
   WHERE a.id = 'qr-account-smoke-1' AND a.deleted_at IS NULL
   ORDER BY r.role
   FOR UPDATE OF a;

  IF locked_account_id IS DISTINCT FROM 'qr-account-smoke-1' THEN
    RAISE EXCEPTION 'transactional account row lock did not resolve the expected account';
  END IF;
END $$;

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
    INSERT INTO app_accounts (
      id, email_normalized, password_hash, full_name, created_at
    ) VALUES (
      'qr-account-smoke-invalid-hash',
      'invalid-hash@example.test',
      'not-a-hash',
      'Invalid Hash',
      NOW()
    );
    RAISE EXCEPTION 'non-scrypt password unexpectedly accepted';
  EXCEPTION WHEN check_violation THEN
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
      'scrypt:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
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
DECLARE
  locked_account_id TEXT;
  locked_session_user_id TEXT;
BEGIN
  SELECT id INTO locked_account_id
    FROM app_accounts
   WHERE id = 'qr-account-smoke-1' AND is_active = TRUE AND deleted_at IS NULL
   FOR SHARE;

  SELECT s.user_id INTO locked_session_user_id
    FROM app_sessions s
    JOIN app_account_roles r ON r.user_id = s.user_id AND r.role = s.active_role
   WHERE s.token_id_hash = decode(repeat('ab', 32), 'hex')
     AND s.user_id = locked_account_id
     AND s.revoked_at IS NULL
     AND s.expires_at > NOW()
   FOR SHARE OF s;

  IF locked_account_id IS DISTINCT FROM 'qr-account-smoke-1'
     OR locked_session_user_id IS DISTINCT FROM 'qr-account-smoke-1' THEN
    RAISE EXCEPTION 'valid SQL session did not resolve under account-first shared locks';
  END IF;
END $$;

UPDATE app_sessions
   SET revoked_at = COALESCE(revoked_at, NOW())
 WHERE user_id = 'qr-account-smoke-1'
   AND revoked_at IS NULL
   AND NOT (active_role = ANY(ARRAY['finance']::text[]));

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM app_sessions
     WHERE user_id = 'qr-account-smoke-1' AND revoked_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'removed-role session was not revoked';
  END IF;
END $$;

INSERT INTO staff_attendance_qr_credentials (staff_user_id, token_hash, issued_by)
VALUES ('qr-account-smoke-1', repeat('a', 64), 'qr-account-smoke-1');

DO $$
DECLARE
  locked_account_id TEXT;
  locked_staff_user_id TEXT;
BEGIN
  SELECT id INTO locked_account_id
    FROM app_accounts
   WHERE id = 'qr-account-smoke-1' AND is_active = TRUE AND deleted_at IS NULL
   FOR UPDATE;

  SELECT staff_user_id INTO locked_staff_user_id
    FROM staff_attendance_qr_credentials
   WHERE token_hash = repeat('a', 64) AND revoked_at IS NULL
   LIMIT 1
   FOR SHARE;

  IF locked_account_id IS DISTINCT FROM 'qr-account-smoke-1'
     OR locked_staff_user_id IS DISTINCT FROM locked_account_id THEN
    RAISE EXCEPTION 'active QR credential did not resolve under account-first shared lock';
  END IF;
END $$;

UPDATE staff_attendance_qr_credentials
   SET revoked_at = COALESCE(revoked_at, NOW())
 WHERE staff_user_id = 'qr-account-smoke-1' AND revoked_at IS NULL;

INSERT INTO staff_attendance_records (
  id, staff_user_id, attendance_date, status, check_in_at, created_by
) VALUES (
  'qr-attendance-smoke-1',
  'qr-account-smoke-1',
  CURRENT_DATE,
  'present',
  NOW(),
  'qr-account-smoke-1'
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM staff_attendance_qr_credentials
     WHERE staff_user_id = 'qr-account-smoke-1' AND revoked_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'staff QR credential was not revoked';
  END IF;
END $$;

UPDATE app_accounts
   SET is_active = FALSE,
       sessions_revoked_before = NOW(),
       deleted_at = COALESCE(deleted_at, NOW()),
       updated_at = NOW()
 WHERE id = 'qr-account-smoke-1' AND deleted_at IS NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM app_accounts
     WHERE id = 'qr-account-smoke-1' AND is_active = FALSE AND deleted_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'soft-deleted account state was not persisted';
  END IF;
END $$;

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

DO $$
BEGIN
  BEGIN
    DELETE FROM app_accounts WHERE id = 'qr-account-smoke-1';
    RAISE EXCEPTION 'account with attendance history unexpectedly hard-deleted';
  EXCEPTION WHEN foreign_key_violation THEN
    NULL;
  END;
END $$;

DELETE FROM staff_attendance_records WHERE id = 'qr-attendance-smoke-1';
DELETE FROM app_accounts WHERE id = 'qr-account-smoke-1';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM app_account_roles WHERE user_id = 'qr-account-smoke-1') THEN
    RAISE EXCEPTION 'account role rows were not cascade-deleted';
  END IF;
  IF EXISTS (SELECT 1 FROM app_sessions WHERE user_id = 'qr-account-smoke-1') THEN
    RAISE EXCEPTION 'session rows were not cascade-deleted';
  END IF;
  IF EXISTS (SELECT 1 FROM staff_attendance_qr_credentials WHERE staff_user_id = 'qr-account-smoke-1') THEN
    RAISE EXCEPTION 'QR credential rows were not cascade-deleted';
  END IF;
END $$;

ROLLBACK;
