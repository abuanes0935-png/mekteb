import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const migration = readFileSync(new URL('../../drizzle/0007_staff_attendance_qr.sql', import.meta.url), 'utf8');
const smoke = readFileSync(new URL('../../docs/staff-attendance-qr-migration-smoke-tests.sql', import.meta.url), 'utf8');

test('QR credentials are unique, hash-only, and revocable', () => {
  assert.match(migration, /token_hash CHAR\(64\) NOT NULL UNIQUE/);
  assert.match(migration, /revoked_at TIMESTAMPTZ/);
  assert.doesNotMatch(migration, /raw_token|token_value|qr_payload/i);
});

test('staff attendance permits one daily record and requires check-in before checkout', () => {
  assert.match(migration, /UNIQUE \(staff_user_id, attendance_date\)/);
  assert.match(migration, /CHECK \(check_out_at IS NULL OR check_in_at IS NOT NULL\)/);
  assert.match(migration, /CHECK \(check_out_at IS NULL OR check_out_at >= check_in_at\)/);
  assert.match(smoke, /duplicate QR token hash was accepted/);
  assert.match(smoke, /duplicate daily staff attendance was accepted/);
  assert.match(smoke, /checkout without check-in was accepted/);
});
