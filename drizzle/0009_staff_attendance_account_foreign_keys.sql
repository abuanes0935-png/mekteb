-- Link employee attendance records and QR credentials to the SQL account source.
-- Additive and draft only; apply after account backfill and orphan reconciliation.

ALTER TABLE staff_attendance_qr_credentials
  ADD CONSTRAINT staff_attendance_qr_staff_account_fk
  FOREIGN KEY (staff_user_id) REFERENCES app_accounts(id)
  ON DELETE CASCADE;

ALTER TABLE staff_attendance_records
  ADD CONSTRAINT staff_attendance_records_staff_account_fk
  FOREIGN KEY (staff_user_id) REFERENCES app_accounts(id)
  ON DELETE RESTRICT;
