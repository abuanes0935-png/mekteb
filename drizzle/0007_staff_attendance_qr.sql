-- Al-Falah Academy: employee-only QR attendance storage.
-- DRAFT / ADDITIVE ONLY. Do not apply until staging rehearsal, account-ID
-- reconciliation, backup verification, and operational approval are complete.
-- Staff identities currently originate in the application account store;
-- therefore staff_user_id is intentionally TEXT and has no guessed FK.

CREATE TABLE IF NOT EXISTS staff_attendance_qr_credentials (
  staff_user_id TEXT PRIMARY KEY,
  token_hash CHAR(64) NOT NULL UNIQUE
    CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  issued_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS staff_attendance_qr_active_hash_idx
  ON staff_attendance_qr_credentials (token_hash)
  WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS staff_attendance_records (
  id TEXT PRIMARY KEY,
  staff_user_id TEXT NOT NULL,
  attendance_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'present'
    CHECK (status IN ('present','late','absent','excused','remote')),
  check_in_at TIMESTAMPTZ,
  check_out_at TIMESTAMPTZ,
  note TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'qr'
    CHECK (source IN ('qr','manual')),
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (staff_user_id, attendance_date),
  CHECK (check_out_at IS NULL OR check_in_at IS NOT NULL),
  CHECK (check_out_at IS NULL OR check_out_at >= check_in_at)
);

CREATE INDEX IF NOT EXISTS staff_attendance_records_date_idx
  ON staff_attendance_records (attendance_date DESC);
CREATE INDEX IF NOT EXISTS staff_attendance_records_staff_date_idx
  ON staff_attendance_records (staff_user_id, attendance_date DESC);
