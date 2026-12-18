-- Al-Falah Academy: preserve cents in all SQL-backed finance amounts.
-- Apply only after a verified PostgreSQL backup and during a planned maintenance window.
-- Existing integer amounts are converted losslessly to NUMERIC(..., 2); no rows are deleted.

DO $$
BEGIN
  IF to_regclass('public.finance_salaries') IS NOT NULL THEN
    ALTER TABLE public.finance_salaries
      ALTER COLUMN monthly_salary TYPE NUMERIC(14, 2)
      USING monthly_salary::NUMERIC(14, 2);
  END IF;

  IF to_regclass('public.finance_adjustments') IS NOT NULL THEN
    ALTER TABLE public.finance_adjustments
      ALTER COLUMN amount TYPE NUMERIC(14, 2)
      USING amount::NUMERIC(14, 2);
  END IF;

  IF to_regclass('public.finance_settings') IS NOT NULL THEN
    ALTER TABLE public.finance_settings
      ALTER COLUMN referral_default TYPE NUMERIC(14, 2)
      USING referral_default::NUMERIC(14, 2),
      ALTER COLUMN supervisor_penalty TYPE NUMERIC(14, 2)
      USING supervisor_penalty::NUMERIC(14, 2);
  END IF;

  IF to_regclass('public.finance_tuition_records') IS NOT NULL THEN
    ALTER TABLE public.finance_tuition_records
      ALTER COLUMN fee_amount_etb TYPE NUMERIC(14, 2)
      USING fee_amount_etb::NUMERIC(14, 2);
  END IF;

  IF to_regclass('public.finance_exam_payments') IS NOT NULL THEN
    ALTER TABLE public.finance_exam_payments
      ALTER COLUMN amount TYPE NUMERIC(14, 2)
      USING amount::NUMERIC(14, 2);
  END IF;
END $$;
