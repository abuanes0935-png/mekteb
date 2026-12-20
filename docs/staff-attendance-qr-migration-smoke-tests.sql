BEGIN;

INSERT INTO staff_attendance_qr_credentials
  (staff_user_id, token_hash, issued_by)
VALUES
  ('staff-smoke-1', repeat('a', 64), 'admin-smoke');

INSERT INTO staff_attendance_records
  (id, staff_user_id, attendance_date, check_in_at, created_by)
VALUES
  ('attendance-smoke-1', 'staff-smoke-1', DATE '2026-12-18',
   TIMESTAMPTZ '2026-12-18 06:00:00+00', 'qr-smoke');

DO $$
BEGIN
  BEGIN
    INSERT INTO staff_attendance_qr_credentials
      (staff_user_id, token_hash, issued_by)
    VALUES ('staff-smoke-2', repeat('a', 64), 'admin-smoke');
    RAISE EXCEPTION 'duplicate QR token hash was accepted';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;

  BEGIN
    INSERT INTO staff_attendance_records
      (id, staff_user_id, attendance_date, check_in_at, created_by)
    VALUES ('attendance-smoke-2', 'staff-smoke-1', DATE '2026-12-18',
      TIMESTAMPTZ '2026-12-18 06:01:00+00', 'qr-smoke');
    RAISE EXCEPTION 'duplicate daily staff attendance was accepted';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;

  BEGIN
    INSERT INTO staff_attendance_records
      (id, staff_user_id, attendance_date, check_out_at, created_by)
    VALUES ('attendance-smoke-3', 'staff-smoke-2', DATE '2026-12-18',
      TIMESTAMPTZ '2026-12-18 06:01:00+00', 'qr-smoke');
    RAISE EXCEPTION 'checkout without check-in was accepted';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
END $$;

ROLLBACK;
