-- Additive, draft account/session schema for a future controlled cutover.
-- This migration is NOT part of production rollout until JSON snapshot preflight,
-- backfill rehearsal, and application route cutover are complete.
-- Legacy plaintext seed passwords must be re-hashed before backfill.

CREATE TABLE IF NOT EXISTS app_accounts (
  id TEXT PRIMARY KEY,
  email_normalized TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  student_id TEXT NULL,
  student_pin_hash TEXT NULL,
  sessions_revoked_before TIMESTAMPTZ NULL,
  deleted_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT app_accounts_id_valid CHECK (length(btrim(id)) BETWEEN 1 AND 256),
  CONSTRAINT app_accounts_email_normalized CHECK (
    email_normalized <> '' AND
    email_normalized = lower(btrim(email_normalized))
  ),
  CONSTRAINT app_accounts_password_hash_scrypt CHECK (
    password_hash ~ '^scrypt:[a-f0-9]{32}:[a-f0-9]{128}$'
  ),
  CONSTRAINT app_accounts_student_pin_hash_scrypt CHECK (
    student_pin_hash IS NULL OR
    student_pin_hash ~ '^scrypt:[a-f0-9]{32}:[a-f0-9]{128}$'
  ),
  CONSTRAINT app_accounts_full_name_nonempty CHECK (btrim(full_name) <> '')
);

CREATE TABLE IF NOT EXISTS app_account_roles (
  user_id TEXT NOT NULL REFERENCES app_accounts(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN (
    'owner',
    'admin',
    'finance',
    'supervisor',
    'operator',
    'media_officer',
    'qa',
    'ustaz',
    'student'
  )),
  PRIMARY KEY (user_id, role)
);

CREATE INDEX IF NOT EXISTS app_account_roles_role_user_idx
  ON app_account_roles (role, user_id);

CREATE TABLE IF NOT EXISTS app_sessions (
  token_id_hash BYTEA PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES app_accounts(id) ON DELETE CASCADE,
  active_role TEXT NOT NULL CHECK (active_role IN (
    'owner',
    'admin',
    'finance',
    'supervisor',
    'operator',
    'media_officer',
    'qa',
    'ustaz',
    'student'
  )),
  issued_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ NULL,
  CONSTRAINT app_sessions_token_id_hash_length CHECK (octet_length(token_id_hash) = 32),
  CONSTRAINT app_sessions_expiry_after_issue CHECK (expires_at > issued_at)
);

CREATE INDEX IF NOT EXISTS app_sessions_user_active_idx
  ON app_sessions (user_id, expires_at)
  WHERE revoked_at IS NULL;

-- A committed account must always have at least one canonical role.
-- Deferred triggers allow account and role rows to be inserted/replaced in one
-- transaction while preventing role-less accounts from being committed.
CREATE OR REPLACE FUNCTION enforce_app_account_has_role()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  target_user_id TEXT;
BEGIN
  IF TG_TABLE_NAME = 'app_accounts' THEN
    target_user_id := NEW.id;
  ELSE
    target_user_id := OLD.user_id;
  END IF;

  IF EXISTS (SELECT 1 FROM app_accounts WHERE id = target_user_id)
     AND NOT EXISTS (
       SELECT 1 FROM app_account_roles WHERE user_id = target_user_id
     ) THEN
    RAISE EXCEPTION 'Account % must have at least one role', target_user_id
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS app_accounts_require_role ON app_accounts;
CREATE CONSTRAINT TRIGGER app_accounts_require_role
AFTER INSERT OR UPDATE ON app_accounts
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION enforce_app_account_has_role();

DROP TRIGGER IF EXISTS app_account_roles_require_role ON app_account_roles;
CREATE CONSTRAINT TRIGGER app_account_roles_require_role
AFTER DELETE ON app_account_roles
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION enforce_app_account_has_role();
