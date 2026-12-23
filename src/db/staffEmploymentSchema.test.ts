import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const migration = readFileSync(new URL('../../drizzle/0011_staff_employment_master.sql', import.meta.url), 'utf8');
const schema = readFileSync(new URL('./staffEmploymentSchema.ts', import.meta.url), 'utf8');
const commissionSchema = readFileSync(new URL('./commissionSchema.ts', import.meta.url), 'utf8');

test('staff employment master is tied to canonical SQL accounts and has no guessed historical backfill', () => {
  assert.ok(migration.includes('employee_id TEXT PRIMARY KEY REFERENCES app_accounts(id) ON DELETE RESTRICT'));
  assert.ok(migration.includes('employment_start_date DATE NOT NULL'));
  assert.ok(migration.includes("employment_status IN ('active','leave','suspended','resigned','terminated')"));
  assert.ok(migration.includes("employment_status IN ('resigned','terminated') AND employment_end_date IS NOT NULL"));
  assert.equal(/INSERT INTO staff_employment_records/i.test(migration), false);
  assert.ok(schema.includes("pgTable('staff_employment_records'"));
});

test('employment record changes are preserved in a reasoned append-only audit table', () => {
  assert.ok(migration.includes('CREATE TABLE IF NOT EXISTS staff_employment_audit_events'));
  assert.ok(migration.includes('previous_start_date DATE'));
  assert.ok(migration.includes('new_start_date DATE NOT NULL'));
  assert.ok(migration.includes('previous_status TEXT'));
  assert.ok(migration.includes('new_status TEXT NOT NULL'));
  assert.ok(migration.includes('reason TEXT NOT NULL'));
  assert.ok(schema.includes("pgTable('staff_employment_audit_events'"));
});

test('commission earnings persist the employment evidence used to determine eligibility', () => {
  assert.ok(migration.includes("ADD COLUMN IF NOT EXISTS employment_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb"));
  assert.ok(commissionSchema.includes("employmentSnapshot: jsonb('employment_snapshot').default({}).notNull()"));
});
