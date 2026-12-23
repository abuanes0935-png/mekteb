-- Accounting corrections need an explicit signed direction; existing historical rows remain NULL
-- and are not backfilled because their intended direction cannot be inferred safely.
ALTER TABLE commission_adjustments
  ADD COLUMN IF NOT EXISTS accounting_direction TEXT;

ALTER TABLE commission_adjustments
  ADD CONSTRAINT commission_adjustments_accounting_direction_check
  CHECK (accounting_direction IS NULL OR accounting_direction IN ('increase', 'decrease'));

-- Non-accounting adjustments must not carry an accounting sign. Historical
-- accounting rows may remain NULL until Finance has evidence to classify them.
ALTER TABLE commission_adjustments
  ADD CONSTRAINT commission_adjustments_direction_type_check
  CHECK (adjustment_type = 'accounting' OR accounting_direction IS NULL);
