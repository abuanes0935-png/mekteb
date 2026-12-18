import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const migration = readFileSync(new URL('../../drizzle/0004_normalized_tuition_payments.sql', import.meta.url), 'utf8');
const schema = readFileSync(new URL('./schema.ts', import.meta.url), 'utf8');
const disposableSchema = readFileSync(new URL('../../docs/tuition-payment-test-schema.sql', import.meta.url), 'utf8');
const disposableChecks = readFileSync(new URL('../../docs/tuition-payment-test-schema-checks.sql', import.meta.url), 'utf8');

test('normalized tuition migration enforces composite student ownership like Drizzle schema', () => {
  assert.equal((migration.match(/UNIQUE \(id, student_id\)/g) ?? []).length, 3);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS tuition_payment_allocations \([\s\S]*?student_id TEXT NOT NULL/);
  assert.equal((migration.match(/FOREIGN KEY \(payment_id, student_id\) REFERENCES tuition_payments\(id, student_id\)/g) ?? []).length, 2);
  assert.equal((migration.match(/FOREIGN KEY \(charge_id, student_id\) REFERENCES tuition_charges\(id, student_id\)/g) ?? []).length, 2);

  assert.match(migration, /billing_period CHAR\(7\) NOT NULL\s+CHECK/);
  assert.match(migration, /tuition_payment_proofs_one_pending_per_student_period/);
  assert.match(schema, /tuition_payment_proofs_one_pending_per_student_period/);
  assert.match(schema, /billingPeriod: char\('billing_period'/);
  assert.match(schema, /tuition_allocations_payment_student_fkey/);
  assert.match(schema, /tuition_allocations_charge_student_fkey/);
  assert.match(schema, /tuition_proofs_payment_student_fkey/);
  assert.match(schema, /tuition_adjustments_charge_student_fkey/);
});

test('disposable SQL schema and valid allocation fixture include student ownership', () => {
  assert.match(disposableSchema, /billing_period CHAR\(7\) NOT NULL CHECK/);
  assert.match(disposableSchema, /tuition_payment_proofs_test_one_pending_per_student_period/);
  assert.match(disposableSchema, /last_number BIGINT NOT NULL DEFAULT 0/);
  assert.doesNotMatch(disposableSchema, /next_number/);
  assert.match(disposableSchema, /CREATE TABLE IF NOT EXISTS tuition_payment_allocations_test \([\s\S]*?student_id TEXT NOT NULL/);
  assert.match(disposableSchema, /FOREIGN KEY \(payment_id, student_id\) REFERENCES tuition_payments_test\(id, student_id\)/);
  assert.match(disposableSchema, /FOREIGN KEY \(charge_id, student_id\) REFERENCES tuition_charges_test\(id, student_id\)/);
  assert.match(disposableChecks, /\(id, payment_id, charge_id, student_id, allocated_amount, created_by\)/);
  const smoke = readFileSync(new URL('../../docs/tuition-payment-migration-smoke-tests.sql', import.meta.url), 'utf8');
  assert.match(smoke, /cross-student allocation was accepted/);
  assert.match(smoke, /cross-student proof\/payment link was accepted/);
  assert.match(smoke, /cross-student adjustment was accepted/);
});
