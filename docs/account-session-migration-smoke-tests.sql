-- Disposable-database smoke checks for 0008_account_sessions.sql.
-- Run only after applying the draft migration to an isolated test database.
-- All fixtures are rolled back.

BEGIN;

INSERT INTO app_accounts
  (id, email, password_hash, full_name, is_active, created_at)
VALUES
  ('smoke-account-1', 'Smoke@example.test', 'scrypt:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 'Smoke User', TRUE, now());

INSERT INTO app_account_roles (account_id, role)
VALUES ('smoke-account-1', 'ustaz');

INSERT INTO app_sessions
  (token_hash, user_id, active_role, created_at, expires_at)
VALUES
  (repeat('a', 64), 'smoke-account-1', 'ustaz', now(), now() + interval '1 day');

DO $$
BEGIN
  BEGIN
    INSERT INTO app_accounts
      (id, email, password_hash, full_name, is_active, created_at)
    VALUES
      ('smoke-roleless', 'roleless@example.test', 'scrypt:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 'Roleless', TRUE, now());
    SET CONSTRAINTS app_accounts_require_role IMMEDIATE;
    RAISE EXCEPTION 'account without roles unexpectedly accepted';
  EXCEPTION WHEN check_violation THEN
    SET CONSTRAINTS app_accounts_require_role DEFERRED;
  END;

  BEGIN
    INSERT INTO app_account_roles (account_id, role)
    VALUES ('smoke-account-1', 'not-a-real-role');
    RAISE EXCEPTION 'invalid role unexpectedly accepted';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  BEGIN
    INSERT INTO app_sessions
      (token_hash, user_id, active_role, created_at, expires_at)
    VALUES
      (repeat('b', 64), 'smoke-account-1', 'student', now(), now() + interval '1 day');
    RAISE EXCEPTION 'session with unassigned role unexpectedly accepted';
  EXCEPTION WHEN foreign_key_violation THEN
    NULL;
  END;

  BEGIN
    INSERT INTO app_sessions
      (token_hash, user_id, active_role, created_at, expires_at)
    VALUES
      (repeat('a', 64), 'smoke-account-1', 'ustaz', now(), now() + interval '1 day');
    RAISE EXCEPTION 'duplicate session token hash unexpectedly accepted';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;

  BEGIN
    INSERT INTO app_accounts
      (id, email, password_hash, full_name, is_active, created_at)
    VALUES
      ('smoke-account-2', ' smoke@EXAMPLE.test ', 'scrypt:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 'Duplicate Email', TRUE, now());
    RAISE EXCEPTION 'normalized duplicate email unexpectedly accepted';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;
END $$;

ROLLBACK;
