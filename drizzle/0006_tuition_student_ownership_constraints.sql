-- Enforce student ownership across normalized tuition relationships.
-- Additive integrity migration. No legacy JSON records are imported.
-- Existing allocations are backfilled from their payment, then checked against
-- the referenced charge before the composite foreign keys are installed.

ALTER TABLE tuition_charges
  ADD CONSTRAINT tuition_charges_id_student_unique UNIQUE (id, student_id);

ALTER TABLE tuition_payments
  ADD CONSTRAINT tuition_payments_id_student_unique UNIQUE (id, student_id);

ALTER TABLE tuition_payment_proofs
  ADD CONSTRAINT tuition_payment_proofs_id_student_unique UNIQUE (id, student_id);

ALTER TABLE tuition_payment_allocations
  ADD COLUMN student_id TEXT;

UPDATE tuition_payment_allocations allocation
SET student_id = payment.student_id
FROM tuition_payments payment
WHERE payment.id = allocation.payment_id
  AND allocation.student_id IS NULL;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM tuition_payment_allocations allocation
    LEFT JOIN tuition_payments payment
      ON payment.id = allocation.payment_id
    LEFT JOIN tuition_charges charge
      ON charge.id = allocation.charge_id
    WHERE allocation.student_id IS NULL
       OR payment.id IS NULL
       OR charge.id IS NULL
       OR payment.student_id <> allocation.student_id
       OR charge.student_id <> allocation.student_id
  ) THEN
    RAISE EXCEPTION 'Cannot add tuition ownership constraints: existing allocation student ownership is inconsistent';
  END IF;
END;
$$;

ALTER TABLE tuition_payment_allocations
  ALTER COLUMN student_id SET NOT NULL;

ALTER TABLE tuition_payment_allocations
  DROP CONSTRAINT IF EXISTS tuition_payment_allocations_payment_id_fkey,
  DROP CONSTRAINT IF EXISTS tuition_payment_allocations_charge_id_fkey;

ALTER TABLE tuition_payment_allocations
  ADD CONSTRAINT tuition_allocations_payment_student_fkey
    FOREIGN KEY (payment_id, student_id)
    REFERENCES tuition_payments (id, student_id),
  ADD CONSTRAINT tuition_allocations_charge_student_fkey
    FOREIGN KEY (charge_id, student_id)
    REFERENCES tuition_charges (id, student_id);

ALTER TABLE tuition_payment_proofs
  DROP CONSTRAINT IF EXISTS tuition_payment_proofs_payment_id_fkey;

ALTER TABLE tuition_payment_proofs
  ADD CONSTRAINT tuition_proofs_payment_student_fkey
    FOREIGN KEY (payment_id, student_id)
    REFERENCES tuition_payments (id, student_id);

ALTER TABLE tuition_adjustments
  DROP CONSTRAINT IF EXISTS tuition_adjustments_charge_id_fkey;

ALTER TABLE tuition_adjustments
  ADD CONSTRAINT tuition_adjustments_charge_student_fkey
    FOREIGN KEY (charge_id, student_id)
    REFERENCES tuition_charges (id, student_id);
