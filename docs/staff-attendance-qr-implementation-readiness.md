# Staff attendance QR implementation readiness

## Verified foundations

- QR credentials are opaque 256-bit random values with the `alf-staff-v1.` prefix.
- Only SHA-256 token hashes are intended for persistence; raw QR values are returned once for rendering.
- Credential comparison validates token/hash formats and uses a timing-safe comparison.
- QR eligibility requires an active account with at least one non-student role.\n- `src/shared/staffAttendanceQrIdentity.ts` resolves the current JSON account by its stable text ID only, fails closed for duplicate IDs, inactive accounts, and student-only accounts, and returns only ID/roles.\n- `src/shared/staffAttendanceQrRoster.ts` builds a privacy-minimal pre-migration roster, excludes every duplicate/malformed ID, counts exclusion categories without exposing names/emails/passwords, and marks the roster unsafe if IDs are ambiguous. Both utilities have automated tests. These are read-only reconciliation aids, not an atomic cross-store identity bridge.
- Existing permission policy already separates administration from self-attendance:
  - `perms.manageStaffAttendance`: owner and admin only.
  - `perms.recordOwnAttendance`: owner, admin, finance, supervisor, operator, media officer, QA, and ustaz.
- `src/shared/staffAttendanceDate.ts` derives the attendance calendar date from the `Africa/Addis_Ababa` timezone, independent of the browser or server's default timezone. Boundary tests are included.
- Draft migration `drizzle/0007_staff_attendance_qr.sql` provides one active credential row per staff account, revocation timestamp, and one attendance record per staff member per local date.
- `src/db/staffAttendanceQrCredential.ts` now provides transaction-scoped SQL primitives to issue/rotate a hash-only credential, revoke an active credential idempotently, and resolve only active credentials. Its unit tests use a fake `PoolClient`; they do not prove a live database connection or execute SQL against PostgreSQL.
- PostgreSQL disposable migration smoke tests cover the draft schema constraints.

## Latest automated verification

- GitHub Actions run `50338188129` completed successfully for both `verify` and `postgres-migration-smoke`.
- The run included the QR credential persistence fake-client tests, permission and timezone tests, TypeScript check, production build, and disposable PostgreSQL migration smoke tests for the draft QR schema.
- These results validate the tested branch snapshot only. They do not establish a live/staging database connection, production migration, or runtime API behavior.

## Current integration blocker

The repository already has a PostgreSQL pool in `src/db/index.ts` and a transaction wrapper in `src/db/transaction.ts`. However, the application's authoritative account/session and current attendance state are still loaded from and saved to the JSON file through `server/store.ts` (`loadDb` / `saveDb`). The new identity resolver proves only that a supplied text ID maps to exactly one currently eligible JSON account at lookup time. Because account activation/role changes remain in JSON and are not locked by the PostgreSQL transaction, it cannot guarantee atomicity against a concurrent account change. The draft QR tables are in PostgreSQL, but there is no verified transaction-scoped adapter joining those stores, and no live SQL connection/configuration has been verified in this review.

Do not implement QR scan check-in/out as a JSON read-modify-write operation. Concurrent scans, duplicate submissions, or two server instances could race and create inconsistent attendance. Do not treat an un-applied migration as available storage.

## Required implementation sequence

1. Verify the existing PostgreSQL pool configuration (`SQL_HOST`, `SQL_DB_NAME`, `SQL_ADMIN_USER`, `SQL_ADMIN_PASSWORD`) in a controlled staging environment; add explicit startup validation and pool lifecycle handling if needed. Reuse `withSqlTransaction` from `src/db/transaction.ts` rather than creating a second pool.
2. Complete and rehearse the account identity bridge. A read-only resolver and privacy-minimal roster report now map by stable text account ID and reject duplicate IDs; however, account activation/role changes are not transactionally synchronized with PostgreSQL. Before enabling issuance/scans, either move authoritative account eligibility into the same SQL transaction boundary or implement and verify a durable, synchronized identity/eligibility projection with a fail-closed revocation strategy.
3. Apply the additive QR migration only after staging backup/restore rehearsal, account-ID reconciliation, and operational approval.
4. Build owner/admin-only issue, reissue (rotate and invalidate prior credential), and revoke endpoints around the new SQL primitives. The caller must first verify the target account is active and staff-eligible, use the existing `withSqlTransaction` client, and enforce `manageStaffAttendance`. Return the raw QR token only at issuance; never log or persist it. The SQL primitives are present, but endpoints and account lookup are not.
5. Implement scan handling in one SQL transaction:
   - resolve only an active, non-revoked credential;
   - resolve an active non-student account;
   - use the server clock and `getStaffAttendanceDate` for the Africa/Addis_Ababa attendance-day boundary;
   - atomically insert check-in or conditionally update check-out;
   - rely on the unique staff/date constraint and conditional updates to reject duplicates and replay;
   - return generic invalid/revoked-token errors without exposing account details.
6. Add rate limiting, no-store responses, audit events, authentication/authorization for management endpoints, and operational monitoring.
7. Test parallel duplicate scans, simultaneous reissue/revoke versus scan, inactive accounts, student-only accounts, date-boundary behavior, and transaction rollback against disposable PostgreSQL.
8. Only then connect the employee QR administration and scan UI.

## Permission contract

- Credential administration: owner/admin only, using the existing `manageStaffAttendance` permission.
- Self check-in/out: active staff roles only, using `recordOwnAttendance` plus the active-account eligibility check.
- Student-only accounts must never receive staff attendance credentials or create staff attendance records.

## Explicit non-goals at this stage

- No production migration has been run.
- No production database or account data has been changed.
- SQL credential persistence primitives and fake-client unit tests are present; no QR issuance/revocation API endpoint or scan endpoint is implemented.
- No deployment or live-site verification is claimed.
