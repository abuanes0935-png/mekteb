# Finance transactions PostgreSQL migration

## Status

This migration is prepared in the review branch only. It has **not** been applied to any live database, and the application is not yet switched to read or write the general Finance ledger from PostgreSQL.

## Required deployment sequence

1. Confirm the production PostgreSQL instance and credentials are configured in the hosting environment. Do not put credentials in this repository or in chat.
2. Take a database backup and verify that it can be restored.
3. Inspect the target database and confirm that `finance_transactions` does not already exist, or compare its structure before proceeding.
4. Apply `drizzle/0001_finance_transactions.sql` to the intended PostgreSQL database using an approved database administration channel.
5. Verify the table, check constraints, and indexes exist.
6. Only after that, complete and test the application cutover so Finance API reads and writes use this table.
7. Reconcile historical JSON ledger rows against payroll, tuition, and exam source records before any backfill. Do not import automatically until duplicates and totals are reviewed.

The SQL uses `IF NOT EXISTS`, is additive, and does not delete or alter existing records. It still requires a backup and a verified target database.

## Amount and uniqueness rules

- ETB values are stored as `NUMERIC(14, 2)`.
- Transaction IDs are preserved as `external_id` and are unique.
- Non-null references are unique without regard to letter case.
- The table constrains transaction type and payment method to supported values.

## Important

The helper functions in `src/db/financeStore.ts` are preparatory. They are not yet wired into the Finance API. Until the database migration and API cutover are separately completed and verified, the existing Finance ledger continues to use the JSON store.
