# Finance JSON-to-PostgreSQL ledger parity

Date: 2026-12-20
Status: implemented as a read-only comparison endpoint; not run against production data.

## Endpoint

`GET /api/finance/reconciliation/ledger-parity`

Access is restricted to authenticated Finance, Admin, and Owner roles. Other roles receive HTTP 403.

The endpoint:
1. Reads the JSON finance snapshot using `loadDb()`.
2. Reads the SQL finance reconciliation snapshot using the existing repeatable-read, read-only PostgreSQL reader.
3. Compares ledger projections by immutable transaction ID only.
4. Returns a no-store response with both snapshot timestamps and an explicit consistency warning.

It does not invoke `syncFinanceSnapshotToSql`, perform a backfill, create or edit a transaction, or repair a discrepancy.

## Comparison rules

- JSON-only ID: transaction exists in the JSON ledger but not in the SQL ledger snapshot.
- SQL-only ID: transaction exists in SQL but not in the JSON ledger snapshot.
- Matched: exactly one row on each side and all immutable fields agree.
- Duplicate ID: more than one row with the same ID exists on either side.
- Field discrepancies are independently flagged for type, category, exact-cent amount, description, payment method, source reference, occurrence timestamp, creator, and creation timestamp.
- Timestamp strings are compared by parsed instant, so equivalent UTC/offset representations do not create false mismatches.
- No fuzzy matching is performed using amount, description, reference, student identity, or date.

The report intentionally exposes transaction IDs, row counts, amounts, and discrepancy flags only; it does not expose names, phone numbers, or proof-image data.

## Important interpretation limits

- JSON and SQL are read in separate snapshots. The result is not a cross-store atomic snapshot. A difference may be caused by mirror lag, an interrupted snapshot sync, or a genuine inconsistency.
- The endpoint compares ledger projections only. It does not establish whether every tuition, exam, or payroll source record has a corresponding ledger entry.
- Legacy JSON tuition payments are not necessarily mirrored to normalized `tuition_payments`; this endpoint does not attempt to map those records to SQL IDs.
- The existing SQL reconciliation snapshot still treats normalized tuition source coverage separately. A successful ledger parity result must not be interpreted as proof that tuition source records are complete.
- The endpoint is not enabled in a deployed environment by this branch-only change. No live production database or records were accessed for this implementation.

## Tests

`src/shared/financeLedgerParity.test.ts` covers exact matches, equivalent timestamp representations, JSON-only and SQL-only records, independent immutable-field mismatches, duplicate IDs, and invalid/sub-cent amounts. The test is registered in `package.json` and the GitHub Actions verification workflow.

## Next safe step

Run CI on this branch, then test the endpoint against a disposable/staging database populated with synthetic records. Only after Finance review should a controlled report be run against a verified production snapshot. No automatic repair should be added to this endpoint.
