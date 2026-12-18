-- Run ONLY in a disposable PostgreSQL database after applying
-- drizzle/0004_normalized_tuition_payments.sql there.
-- Uses synthetic data and rolls back all inserted rows.
-- This is a smoke-test script, not a production migration.

BEGIN;

INSERT INTO tuition_charges
  (id, student_id, billing_period, amount_due, created_by)
VALUES
  ('smoke-charge-001', 'smoke-student-001', '2026-12', 1500.00, 'smoke-test'),
  ('smoke-charge-002', 'smoke-student-002', '2026-12', 900.00, 'smoke-test');

INSERT INTO tuition_payments
  (id, student_id, amount, payment_method, receipt_number, paid_at,
   idempotency_key, received_by)
VALUES
  ('smoke-payment-001', 'smoke-student-001', 500.00, 'bank',
   'SMOKE-RECEIPT-001', now(), 'smoke-idempotency-001', 'smoke-test');

INSERT INTO tuition_payments
  (id, student_id, amount, payment_method, receipt_number, paid_at,
   idempotency_key, received_by)
VALUES
  ('smoke-payment-002', 'smoke-student-002', 100.00, 'bank',
   'SMOKE-RECEIPT-002', now(), 'smoke-idempotency-002', 'smoke-test');

INSERT INTO tuition_payment_allocations
  (id, payment_id, charge_id, student_id, allocated_amount, created_by)
VALUES
  ('smoke-allocation-001', 'smoke-payment-001', 'smoke-charge-001', 'smoke-student-001', 500.00, 'smoke-test');

INSERT INTO tuition_payment_proofs
  (id, student_id, billing_period, amount, payment_method, paid_at, private_file_key)
VALUES
  ('smoke-proof-pending', 'smoke-student-001', '2026-12', 500.00, 'bank', now(),
   'smoke/private/proof-001');

INSERT INTO tuition_payment_proofs
  (id, student_id, billing_period, amount, payment_method, paid_at, private_file_key,
   status, reviewed_by, reviewed_at, payment_id)
VALUES
  ('smoke-proof-approved', 'smoke-student-001', '2026-12', 500.00, 'bank', now(),
   'smoke/private/proof-002', 'approved', 'smoke-finance-user', now(),
   'smoke-payment-001');

-- Exercise the atomic receipt counter twice in one transaction.
INSERT INTO finance_receipt_sequences (scope_key, last_number)
VALUES ('smoke-academy-2026', 1)
ON CONFLICT (scope_key) DO UPDATE
  SET last_number = finance_receipt_sequences.last_number + 1,
      updated_at = now()
RETURNING last_number;

INSERT INTO finance_receipt_sequences (scope_key, last_number)
VALUES ('smoke-academy-2026', 1)
ON CONFLICT (scope_key) DO UPDATE
  SET last_number = finance_receipt_sequences.last_number + 1,
      updated_at = now()
RETURNING last_number;

DO $$
BEGIN
  BEGIN
    INSERT INTO tuition_charges
      (id, student_id, billing_period, amount_due, created_by)
    VALUES ('smoke-invalid-month', 'smoke-student-001', '2026-13', 10, 'smoke-test');
    RAISE EXCEPTION 'FAIL: invalid billing period was accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  BEGIN
    INSERT INTO tuition_payments
      (id, student_id, amount, currency, payment_method, receipt_number,
       paid_at, idempotency_key, received_by)
    VALUES ('smoke-invalid-currency', 'smoke-student-001', 10, 'USD', 'cash',
       'SMOKE-USD-001', now(), 'smoke-idempotency-usd', 'smoke-test');
    RAISE EXCEPTION 'FAIL: non-ETB currency was accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  BEGIN
    INSERT INTO tuition_payments
      (id, student_id, amount, payment_method, receipt_number, paid_at,
       idempotency_key, received_by)
    VALUES ('smoke-duplicate-receipt', 'smoke-student-001', 10, 'cash',
       'SMOKE-RECEIPT-001', now(), 'smoke-idempotency-duplicate', 'smoke-test');
    RAISE EXCEPTION 'FAIL: duplicate receipt was accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;

  BEGIN
    INSERT INTO tuition_payment_allocations
      (id, payment_id, charge_id, student_id, allocated_amount, created_by)
    VALUES ('smoke-cross-student-allocation', 'smoke-payment-001', 'smoke-charge-002',
      'smoke-student-001', 10, 'smoke-test');
    RAISE EXCEPTION 'FAIL: cross-student allocation was accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;

  BEGIN
    INSERT INTO tuition_payment_proofs
      (id, student_id, billing_period, amount, payment_method, paid_at, private_file_key,
       status, reviewed_by, reviewed_at, payment_id)
    VALUES ('smoke-cross-student-proof', 'smoke-student-001', '2026-12', 10, 'bank', now(),
       'smoke/private/cross-student', 'approved', 'smoke-finance-user', now(),
       'smoke-payment-002');
    RAISE EXCEPTION 'FAIL: cross-student proof/payment link was accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;

  BEGIN
    INSERT INTO tuition_adjustments
      (id, student_id, charge_id, adjustment_type, amount, reason, approved_by, approved_at)
    VALUES ('smoke-cross-student-adjustment', 'smoke-student-001', 'smoke-charge-002',
      'discount', 10, 'smoke', 'smoke-finance-user', now());
    RAISE EXCEPTION 'FAIL: cross-student adjustment was accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;

  BEGIN
    INSERT INTO tuition_payment_proofs
      (id, student_id, billing_period, amount, payment_method, paid_at, private_file_key)
    VALUES ('smoke-duplicate-pending-proof', 'smoke-student-001', '2026-12', 10, 'bank', now(),
      'smoke/private/duplicate-pending');
    RAISE EXCEPTION 'FAIL: duplicate pending proof for a student/month was accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;

  BEGIN
    INSERT INTO tuition_payment_proofs
      (id, student_id, billing_period, amount, payment_method, paid_at, private_file_key, status)
    VALUES ('smoke-invalid-proof', 'smoke-student-001', '2026-12', 10, 'bank', now(),
       'smoke/private/invalid', 'approved');
    RAISE EXCEPTION 'FAIL: approved proof without reviewer/payment was accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $$;

-- Cross-row allocation totals are deliberately not guaranteed by CHECK
-- constraints. They must be enforced by application logic under row locks.
-- Concurrency/idempotency behavior requires a separate multi-connection test.

ROLLBACK;
