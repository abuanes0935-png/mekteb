# Finance transactions PostgreSQL migration

## Status

This migration is prepared in the review branch only. It has **not** been applied to any live database. The Finance transactions API now attempts to sync and read this table; until the migration is applied and the live database connection is verified, Finance transaction requests may return a database-unavailable error.

## Required deployment sequence

1. Confirm the production PostgreSQL instance and credentials are configured in the hosting environment. Do not put credentials in this repository or in chat.
2. Configure `SQL_HOST`, `SQL_DB_NAME`, `SQL_ADMIN_USER`, and `SQL_ADMIN_PASSWORD` as server-side secrets. The runtime accepts `SQL_USER`/`SQL_PASSWORD` as legacy aliases. Never put credentials in this repository or chat.
3. Take a database backup and verify that it can be restored.
4. Inspect the target database and confirm that `finance_transactions` does not already exist, or compare its structure before proceeding.
5. Apply `drizzle/0001_finance_transactions.sql` to the intended PostgreSQL database using an approved database administration channel.
6. Apply `drizzle/0003_drop_global_finance_reference_unique.sql` if an earlier version of migration 0001 was already applied and created the global reference index.
7. Verify the table and check constraints exist; confirm `external_id` is unique and no global unique index remains on `reference`.
7. Test Finance API reads and writes against the migrated table.
8. Reconcile historical JSON ledger rows against payroll, tuition, and exam source records before any backfill. Do not import automatically until duplicates and totals are reviewed.

The SQL uses `IF NOT EXISTS`, is additive, and does not delete or alter existing records. It still requires a backup and a verified target database.

## Amount and uniqueness rules

- ETB values are stored as `NUMERIC(14, 2)`.
- Transaction IDs are preserved as `external_id` and are unique.
- `reference` is a descriptive/reconciliation field and is not globally unique. Use `external_id` as the idempotency key; any future business-reference uniqueness must be scoped to a defined provider/account or business context.
- The table constrains transaction type and payment method to supported values.

## Important

The API currently syncs JSON ledger rows to SQL before reads and writes new rows to the JSON store before attempting SQL upsert. A SQL failure after the JSON save can leave a locally saved row that still needs reconciliation; the API returns an error and advises against retrying blindly. This is not an atomic dual-write. Keep a verified backup and reconcile before retries or any backfill.

## Decimal precision migration

The review branch also includes `drizzle/0002_finance_decimal_precision.sql`. It changes existing SQL-backed salary, adjustment, payroll-setting, tuition-fee, and exam-payment amount columns to `NUMERIC(14, 2)`. Existing whole-birr values are retained and represented with two decimal places. The application mapping now preserves cents instead of rounding these values to whole birr.

Before applying this migration:

1. Take and verify a restorable backup of the intended PostgreSQL database.
2. Confirm which Finance tables exist in that database and compare their columns with `src/db/schema.ts`.
3. Apply `0001_finance_transactions.sql` first if the transaction ledger table is not yet present.
4. Apply `0002_finance_decimal_precision.sql` only after confirming the target database and backup.
5. Reconcile salary, adjustment, tuition, and exam-payment totals before and after migration.

The migration is conditional for tables that do not exist yet; it does not create those missing tables. It has not been applied to production. Do not deploy the updated application against an existing SQL database until the corresponding schema migration has been applied and verified.
