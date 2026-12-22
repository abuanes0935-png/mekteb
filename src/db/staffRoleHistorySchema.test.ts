import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const migration = readFileSync(new URL('../../drizzle/0012_staff_role_history.sql', import.meta.url), 'utf8');
const schema = readFileSync(new URL('./staffRoleHistorySchema.ts', import.meta.url), 'utf8');

test('staff role assignments retain effective dates and qualifying role constraints', () => {
  assert.ok(migration.includes('CREATE TABLE IF NOT EXISTS staff_role_assignments'));
  assert.ok(migration.includes('employee_id TEXT NOT NULL REFERENCES app_accounts(id) ON DELETE RESTRICT'));
  assert.ok(migration.includes('effective_from DATE NOT NULL'));
  assert.ok(migration.includes('effective_to DATE'));
  assert.ok(migration.includes("role IN ('operator','supervisor','media_officer','qa','ustaz')"));
  assert.ok(migration.includes('effective_to IS NULL OR effective_to > effective_from'));
  assert.equal(/INSERT INTO staff_role_assignments/i.test(migration), false);
  assert.ok(schema.includes("pgTable('staff_role_assignments'"));
});

test('role assignment changes preserve actor, reason and append-only audit facts', () => {
  assert.ok(migration.includes('CREATE TABLE IF NOT EXISTS staff_role_assignment_audit_events'));
  assert.ok(migration.includes('assignment_id TEXT NOT NULL REFERENCES staff_role_assignments(id) ON DELETE RESTRICT'));
  assert.ok(migration.includes('actor_id TEXT NOT NULL'));
  assert.ok(migration.includes("action IN ('assigned','closed')"));
  assert.ok(migration.includes('reason TEXT NOT NULL'));
  assert.ok(schema.includes("pgTable('staff_role_assignment_audit_events'"));
});
