# Finance database preflight checks (read-only)

These checks are diagnostics only. Run them against the intended PostgreSQL database using an approved, read-only account before applying finance migrations. They do not modify records.

Do not paste database credentials or learner/finance personal data into chat. Share only aggregate counts and pass/fail results.

## 1. Confirm database and existing tables

```sql
SELECT current_database() AS database_name,
       current_user AS database_user,
       current_timestamp AS checked_at;

SELECT table_schema, table_name
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name IN (
    'finance_transactions',
    'finance_salaries',
    'finance_adjustments',
    'finance_settings',
    'finance_tuition_records',
    'finance_exam_payments',
    'finance_payroll_runs'
  )
ORDER BY table_name;
```

Confirm the database name with the hosting operator. Stop if it is not the intended production or staging target.

## 2. Review reference duplicates for reconciliation

The review branch no longer enforces global uniqueness on `reference`; `external_id` remains the unique stable transaction key. References may repeat across channels or transaction categories. Inspect collisions to identify data-quality issues and design a scoped constraint only after the source/provider fields are defined:

```sql
SELECT lower(reference) AS normalized_reference,
       count(*) AS duplicate_count
FROM public.finance_transactions
WHERE reference IS NOT NULL
GROUP BY lower(reference)
HAVING count(*) > 1
ORDER BY duplicate_count DESC, normalized_reference;
```

If this query returns rows, review them against source receipts and ledger records. Do not delete, merge, or rewrite transactions automatically. Do not add a global unique constraint. If business rules require uniqueness, define the scope (such as provider/account plus reference) first and test it against reconciled historical data.

## 3. Check required transaction fields and amount validity

```sql
SELECT
  count(*) FILTER (WHERE external_id IS NULL OR btrim(external_id) = '') AS missing_external_ids,
  count(*) FILTER (WHERE amount_etb IS NULL OR amount_etb <= 0) AS invalid_amounts,
  count(*) FILTER (WHERE type NOT IN ('income', 'expense')) AS invalid_types,
  count(*) FILTER (WHERE payment_method NOT IN ('cash', 'telebirr', 'bank', 'other')) AS invalid_payment_methods
FROM public.finance_transactions;
```

Any non-zero result requires investigation before adding constraints or deploying code that assumes those constraints.

## 4. Inspect finance amount column types before decimal migration

```sql
SELECT table_name, column_name, data_type, numeric_precision, numeric_scale
FROM information_schema.columns
WHERE table_schema = 'public'
  AND (table_name, column_name) IN (
    ('finance_transactions', 'amount_etb'),
    ('finance_salaries', 'monthly_salary'),
    ('finance_adjustments', 'amount'),
    ('finance_settings', 'referral_default'),
    ('finance_settings', 'supervisor_penalty'),
    ('finance_tuition_records', 'fee_amount_etb'),
    ('finance_exam_payments', 'amount')
  )
ORDER BY table_name, column_name;
```

The current application schema expects the listed finance amount columns to support two decimal places. Migration `0002_finance_decimal_precision.sql` changes only tables that already exist; it does not create missing tables.

## 5. Reconcile totals before and after migration

Use the application's approved reconciliation process to compare:
- JSON ledger transaction count and income/expense totals;
- PostgreSQL finance transaction count and totals;
- payroll run counts and paid totals;
- tuition payment counts and totals;
- exam payment counts and totals.

Compare by currency and accounting period. The current production ledger is ETB-based. Do not sum amounts in different currencies without conversion and a recorded exchange rate.

## Stop conditions

Do not apply migrations if:
- the target database identity is uncertain;
- a restorable backup has not been verified;
- ledger/reference collisions that affect reconciliation are unexplained;
- existing table structures differ unexpectedly from the reviewed schema;
- ledger totals cannot be reconciled;
- a maintenance and rollback plan has not been approved.

These checks are a preflight aid, not proof that the production database is safe. They have not been run against the live database.
