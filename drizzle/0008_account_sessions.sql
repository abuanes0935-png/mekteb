-- Al-Falah Academy: authoritative account and session storage foundation.
-- DRAFT / ADDITIVE ONLY. Do not apply until account snapshot preflight,
-- backfill rehearsal, backup/restore verification, and cutover approval.
-- This migration creates empty tables and does not import JSON account data.
--
-- Account identity, password hash, active state, roles, and session revocation
-- must be cut over together. Do not dual-write the JSON snapshot and these
-- tables and assume the writes are atomic.

CREATE TABLE IF NOT EXISTS app_accounts (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  student_id TEXT,
  student_pin_hash TEXT,
  sessions_revoked_before TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (length(trim(id)) BETWEEN 1 AND 256),
  CHECK (length(trim(email)) BETWEEN 1 AND 320),
  CHECK (password_hash ~ '^scrypt:[a-f0-9]{32}:[a-f0-9]{128}
  CHECK (length(trim(full_name)) > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS app_accounts_email_normalized_uidx
  ON app_accounts (lower(trim(email)));

CREATE TABLE IF NOT EXISTS app_account_roles (
  account_id TEXT NOT NULL REFERENCES app_accounts(id) ON DELETE CASCADE,
  role TEXT NOT NULL
    CHECK (role IN ('owner','admin','finance','supervisor','operator','media_officer','qa','ustaz','student')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, role)
);

CREATE INDEX IF NOT EXISTS app_account_roles_role_idx
  ON app_account_roles (role, account_id);

CREATE TABLE IF NOT EXISTS app_sessions (
  token_hash CHAR(64) PRIMARY KEY
    CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  user_id TEXT NOT NULL,
  active_role TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  CONSTRAINT app_sessions_account_role_fkey
    FOREIGN KEY (user_id, active_role)
    REFERENCES app_account_roles(account_id, role)
    ON DELETE CASCADE,
  CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS app_sessions_user_created_idx
  ON app_sessions (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS app_sessions_expiry_idx
  ON app_sessions (expires_at)
  WHERE revoked_at IS NULL;

-- No student foreign key is added: student records are still in the JSON store.
-- A student_id is therefore an opaque reference until student persistence is
-- migrated and its deletion/linking rules are confirmed.

-- Enforce at least one assigned role at transaction commit. This deferred
-- constraint allows the account row and its role rows to be inserted in the
-- same transaction while preventing role-less accounts from being committed.
CREATE OR REPLACE FUNCTION enforce_app_account_has_role()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  target_account_id TEXT;
BEGIN
  IF TG_TABLE_NAME = 'app_accounts' THEN
    target_account_id := NEW.id;
  ELSE
    target_account_id := OLD.account_id;
  END IF;

  IF EXISTS (SELECT 1 FROM app_accounts WHERE id = target_account_id)
     AND NOT EXISTS (
       SELECT 1 FROM app_account_roles WHERE account_id = target_account_id
     ) THEN
    RAISE EXCEPTION 'Account % must have at least one role', target_account_id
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
),
  CHECK (student_pin_hash IS NULL OR student_pin_hash ~ '^scrypt:[a-f0-9]{32}:[a-f0-9]{128}
  CHECK (length(trim(full_name)) > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS app_accounts_email_normalized_uidx
  ON app_accounts (lower(trim(email)));

CREATE TABLE IF NOT EXISTS app_account_roles (
  account_id TEXT NOT NULL REFERENCES app_accounts(id) ON DELETE CASCADE,
  role TEXT NOT NULL
    CHECK (role IN ('owner','admin','finance','supervisor','operator','media_officer','qa','ustaz','student')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, role)
);

CREATE INDEX IF NOT EXISTS app_account_roles_role_idx
  ON app_account_roles (role, account_id);

CREATE TABLE IF NOT EXISTS app_sessions (
  token_hash CHAR(64) PRIMARY KEY
    CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  user_id TEXT NOT NULL,
  active_role TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  CONSTRAINT app_sessions_account_role_fkey
    FOREIGN KEY (user_id, active_role)
    REFERENCES app_account_roles(account_id, role)
    ON DELETE CASCADE,
  CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS app_sessions_user_created_idx
  ON app_sessions (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS app_sessions_expiry_idx
  ON app_sessions (expires_at)
  WHERE revoked_at IS NULL;

-- No student foreign key is added: student records are still in the JSON store.
-- A student_id is therefore an opaque reference until student persistence is
-- migrated and its deletion/linking rules are confirmed.

-- Enforce at least one assigned role at transaction commit. This deferred
-- constraint allows the account row and its role rows to be inserted in the
-- same transaction while preventing role-less accounts from being committed.
CREATE OR REPLACE FUNCTION enforce_app_account_has_role()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  target_account_id TEXT;
BEGIN
  IF TG_TABLE_NAME = 'app_accounts' THEN
    target_account_id := NEW.id;
  ELSE
    target_account_id := OLD.account_id;
  END IF;

  IF EXISTS (SELECT 1 FROM app_accounts WHERE id = target_account_id)
     AND NOT EXISTS (
       SELECT 1 FROM app_account_roles WHERE account_id = target_account_id
     ) THEN
    RAISE EXCEPTION 'Account % must have at least one role', target_account_id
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
),
  CHECK (length(trim(full_name)) > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS app_accounts_email_normalized_uidx
  ON app_accounts (lower(trim(email)));

CREATE TABLE IF NOT EXISTS app_account_roles (
  account_id TEXT NOT NULL REFERENCES app_accounts(id) ON DELETE CASCADE,
  role TEXT NOT NULL
    CHECK (role IN ('owner','admin','finance','supervisor','operator','media_officer','qa','ustaz','student')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, role)
);

CREATE INDEX IF NOT EXISTS app_account_roles_role_idx
  ON app_account_roles (role, account_id);

CREATE TABLE IF NOT EXISTS app_sessions (
  token_hash CHAR(64) PRIMARY KEY
    CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  user_id TEXT NOT NULL,
  active_role TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  CONSTRAINT app_sessions_account_role_fkey
    FOREIGN KEY (user_id, active_role)
    REFERENCES app_account_roles(account_id, role)
    ON DELETE CASCADE,
  CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS app_sessions_user_created_idx
  ON app_sessions (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS app_sessions_expiry_idx
  ON app_sessions (expires_at)
  WHERE revoked_at IS NULL;

-- No student foreign key is added: student records are still in the JSON store.
-- A student_id is therefore an opaque reference until student persistence is
-- migrated and its deletion/linking rules are confirmed.

-- Enforce at least one assigned role at transaction commit. This deferred
-- constraint allows the account row and its role rows to be inserted in the
-- same transaction while preventing role-less accounts from being committed.
CREATE OR REPLACE FUNCTION enforce_app_account_has_role()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  target_account_id TEXT;
BEGIN
  IF TG_TABLE_NAME = 'app_accounts' THEN
    target_account_id := NEW.id;
  ELSE
    target_account_id := OLD.account_id;
  END IF;

  IF EXISTS (SELECT 1 FROM app_accounts WHERE id = target_account_id)
     AND NOT EXISTS (
       SELECT 1 FROM app_account_roles WHERE account_id = target_account_id
     ) THEN
    RAISE EXCEPTION 'Account % must have at least one role', target_account_id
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
