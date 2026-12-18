import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const migration = readFileSync(new URL('../../drizzle/0004_normalized_tuition_payments.sql', import.meta.url), 'utf8');
const schema = readFileSync(new URL('./schema.ts', import.meta.url), 'utf8');
const disposableSchema = readFileSync(new URL('../../docs/tuition-payment-test-schema.sql', import.meta.url), 'utf8');
const disposableChecks = readFileSync(new URL('../../docs/tuition-payment-test-schema-checks.sql', import.meta.url), 'utf8');

test('normalized tuition migration enforces composite student ownership like Drizzle schema', () => {
  assert.match(migration, /UNIQUE \(id, student_id\)/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS tuition_payment_allocations \([\s\S]*?student_id TEXT NOT NULL/);
  assert.match(migration, /FOREIGN KEY \(payment_id, student_id\) REFERENCES tuition_payments\(id, student_id\)/);
  assert.match(migration, /FOREIGN KEY \(charge_id, student_id\) REFERENCES tuition_charges\(id, student_id\)/);
  assert.match(migration, /FOREIGN KEY \(payment_id, student_id\) REFERENCES tuition_payments\(id, student_id\)/);
  assert.match(migration, /FOREIGN KEY \(charge_id, student_id\) REFERENCES tuition_charges\(id, student_id\)/);

  assert.match(schema, /tuition_allocations_payment_student_fkey/);
  assert.match(schema, /tuition_allocations_charge_student_fkey/);
  assert.match(schema, /tuition_proofs_payment_student_fkey/);
  assert.match(schema, /tuition_adjustments_charge_student_fkey/);
});

test('disposable SQL schema and valid allocation fixture include student ownership', () => {
  assert.match(disposableSchema, /CREATE TABLE IF NOT EXISTS tuition_payment_allocations_test \([\s\S]*?student_id TEXT NOT NULL/);
  assert.match(disposableSchema, /FOREIGN KEY \(payment_id, student_id\) REFERENCES tuition_payments_test\(id, student_id\)/);
  assert.match(disposableSchema, /FOREIGN KEY \(charge_id, student_id\) REFERENCES tuition_charges_test\(id, student_id\)/);
  assert.match(disposableChecks, /\(id, payment_id, charge_id, student_id, allocated_amount, created_by\)/);
});
