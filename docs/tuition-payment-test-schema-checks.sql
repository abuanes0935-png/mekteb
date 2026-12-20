-- Run ONLY in a disposable PostgreSQL database after applying
-- tuition-payment-test-schema.sql in that database.
-- This script inserts synthetic records and rolls them back.
-- It does not connect to or modify any production database.

BEGIN;

INSERT INTO tuition_charges_test
  (id, student_id, billing_period, amount_due, created_by)
VALUES
  ('test-charge-001', 'test-student-001', '2026-12', 1500.00, 'test-runner'),
  ('test-charge-002', 'test-student-002', '2026-12', 900.00, 'test-runner');

INSERT INTO tuition_payments_test
  (id, student_id, amount, payment_method, receipt_number, paid_at, idempotency_key, received_by)
VALUES
  ('test-payment-001', 'test-student-001', 500.00, 'cash',
   'TEST-RECEIPT-001', now(), 'test-idempotency-001', 'test-runner');

INSERT INTO tuition_payments_test
  (id, student_id, amount, payment_method, receipt_number, paid_at, idempotency_key, received_by)
VALUES
  ('test-payment-002', 'test-student-002', 100.00, 'cash',
   'TEST-RECEIPT-002', now(), 'test-idempotency-002', 'test-runner');

INSERT INTO tuition_payment_allocations_test
  (id, payment_id, charge_id, student_id, allocated_amount, created_by)
VALUES
  ('test-allocation-001', 'test-payment-001', 'test-charge-001', 'test-student-001', 500.00, 'test-runner');

-- Valid pending proof: no reviewer and no payment link yet.
INSERT INTO tuition_payment_proofs_test
  (id, student_id, billing_period, amount, payment_method, paid_at, private_file_key)
VALUES
  ('test-proof-pending', 'test-student-001', '2026-12', 500.00, 'bank', now(), 'test/private/proof-001');

-- Valid approved proof must have reviewer, timestamp, and a linked payment.
INSERT INTO tuition_payment_proofs_test
  (id, student_id, billing_period, amount, payment_method, paid_at, private_file_key,
   status, reviewed_by, reviewed_at, payment_id)
VALUES
  ('test-proof-approved', 'test-student-001', '2026-12', 500.00, 'bank', now(),
   'test/private/proof-002', 'approved', 'test-finance-user', now(), 'test-payment-001');

DO $$
BEGIN
  -- Invalid month must be rejected.
  BEGIN
    INSERT INTO tuition_charges_test
      (id, student_id, billing_period, amount_due, created_by)
    VALUES ('test-invalid-month', 'test-student-001', '2026-13', 100, 'test-runner');
    RAISE EXCEPTION 'FAIL: invalid billing period was accepted';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  -- Non-ETB currency is deliberately rejected in this first prototype.
  BEGIN
    INSERT INTO tuition_payments_test
      (id, student_id, amount, currency, payment_method, receipt_number,
       paid_at, idempotency_key, received_by)
    VALUES ('test-invalid-currency', 'test-student-001', 10, 'USD', 'cash',
       'TEST-USD-001', now(), 'test-idempotency-usd', 'test-runner');
    RAISE EXCEPTION 'FAIL: non-ETB currency was accepted';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  -- Duplicate receipt numbers must be rejected.
  BEGIN
    INSERT INTO tuition_payments_test
      (id, student_id, amount, payment_method, receipt_number,
       paid_at, idempotency_key, received_by)
    VALUES ('test-payment-duplicate-receipt', 'test-student-001', 10, 'cash',
       'TEST-RECEIPT-001', now(), 'test-idempotency-duplicate', 'test-runner');
    RAISE EXCEPTION 'FAIL: duplicate receipt number was accepted';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;

  -- Allocations must point to existing payments and charges.
  BEGIN
    INSERT INTO tuition_payment_allocations_test
      (id, payment_id, charge_id, student_id, allocated_amount, created_by)
    VALUES ('test-allocation-bad-fk', 'missing-payment', 'test-charge-001', 'test-student-001', 10, 'test-runner');
    RAISE EXCEPTION 'FAIL: invalid payment reference was accepted';
  EXCEPTION WHEN foreign_key_violation THEN
    NULL;
  END;

  -- Allocation cannot link a payment to another student's charge.
  BEGIN
    INSERT INTO tuition_payment_allocations_test
      (id, payment_id, charge_id, student_id, allocated_amount, created_by)
    VALUES ('test-allocation-cross-student', 'test-payment-001', 'test-charge-002',
      'test-student-001', 10, 'test-runner');
    RAISE EXCEPTION 'FAIL: cross-student allocation was accepted';
  EXCEPTION WHEN foreign_key_violation THEN
    NULL;
  END;

  -- A proof cannot link to another student's payment.
  BEGIN
    INSERT INTO tuition_payment_proofs_test
      (id, student_id, billing_period, amount, payment_method, paid_at, private_file_key,
       status, reviewed_by, reviewed_at, payment_id)
    VALUES ('test-proof-cross-student', 'test-student-001', '2026-12', 10, 'bank', now(),
      'test/private/cross-student', 'approved', 'test-finance-user', now(), 'test-payment-002');
    RAISE EXCEPTION 'FAIL: cross-student proof/payment link was accepted';
  EXCEPTION WHEN foreign_key_violation THEN
    NULL;
  END;

  -- An adjustment cannot point at another student's charge.
  BEGIN
    INSERT INTO tuition_adjustments_test
      (id, student_id, charge_id, adjustment_type, amount, reason, approved_by, approved_at)
    VALUES ('test-adjustment-cross-student', 'test-student-001', 'test-charge-002',
      'discount', 10, 'test', 'test-finance-user', now());
    RAISE EXCEPTION 'FAIL: cross-student adjustment was accepted';
  EXCEPTION WHEN foreign_key_violation THEN
    NULL;
  END;

  -- Only one pending proof per student/month may exist.
  BEGIN
    INSERT INTO tuition_payment_proofs_test
      (id, student_id, billing_period, amount, payment_method, paid_at, private_file_key)
    VALUES ('test-proof-duplicate-pending', 'test-student-001', '2026-12', 10, 'bank',
      now(), 'test/private/duplicate-pending');
    RAISE EXCEPTION 'FAIL: duplicate pending proof for a student/month was accepted';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;

  -- An approved proof without reviewer and payment link must be rejected.
  BEGIN
    INSERT INTO tuition_payment_proofs_test
      (id, student_id, billing_period, amount, payment_method, paid_at, private_file_key, status)
    VALUES ('test-proof-invalid-approved', 'test-student-001', '2026-12', 50, 'bank',
      now(), 'test/private/invalid', 'approved');
    RAISE EXCEPTION 'FAIL: incomplete approved proof was accepted';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
END $$;

-- Cross-row allocation totals are NOT enforced by these table constraints.
-- Application/DB transaction logic must ensure allocations never exceed either
-- the payment amount or the charge's remaining balance, under row locks.

ROLLBACK;
