# Account read-dependency inventory

Date: 2026-12-20
Inspected file: `server.ts`
Observed source revision: `e1547fe5ecabf154781ca5e16338712bb774e54b`
Method: reproducible source scan using `npm run audit:account-references`; matches `db.accounts` and `loadDb().accounts` syntactically, including repeated references on a line. The scan reports 77 direct references across 75 matching lines in this revision. The audit script now uses working line/identifier matching and supports `--fail-on-account-reads` as a future cutover gate. CI runs the non-blocking inventory command so remaining debt stays visible.

## Finding

The account/session migration is not only an authentication-route change. The inspected server revision has 77 direct account collection references (75 matching lines in that snapshot) across authentication, setup, users, teaching assignments, student/group management, payroll, finance reports, attendance, study operations, and dashboard/report data.

A partial cutover of login/session resolution while other routes continue reading `db.accounts` would create two competing views of account identity, activation, and role membership. A cache or generic `saveDb()` bridge would not provide transactionally consistent account state.

## Main dependency groups

| Area | Examples of account use | Migration impact |
|---|---|---|
| Session resolver and revocation | `resolveSessionFromToken`, account-wide session cutoff | Must use SQL account/session source together |
| Initial setup and owner bootstrap | Setup status, initial admin checks, Firebase owner account bootstrap | Must create/read the same SQL account identity |
| Sign-in and portal links | Password login, Firebase login, student PIN, portal-link login | Must resolve active account and current roles from SQL |
| User administration | User list, create, edit, deactivate, delete | Must transact account fields, roles, student links, sessions, and QR revocation |
| Teaching and scheduling | Ustaz lookup, assigned meetings, Ustaz slots, supervisor assignment, valid Ustaz checks | Requires SQL account read adapter or endpoint refactor |
| Student operations | Student account lookup, student-user linking, referral/account lookup | Requires coordinated student/account relationship handling |
| Payroll and finance | Staff salary targets, payroll staff lists, salary calculations, reports | Must read canonical account roles and staff identities |
| Attendance and operations | Staff lists, attendance targets, employee eligibility | Must use SQL identities consistently with QR credentials |
| Study and reports | Study progress, teaching activity, dashboard aggregates, staff names | Must avoid stale role/name snapshots after account edits |

## High-risk consistency cases

- Role removal must immediately change teaching assignment eligibility, payroll staff eligibility, finance access, and QR eligibility.
- Deactivation and soft deletion must invalidate login sessions and prevent new assignments or attendance scans.
- Renaming an account must update display names consistently without changing stable IDs.
- Removing a student role or changing `student_id` must preserve student record ownership and portal-link semantics.
- Historical payroll and attendance rows must continue to reference stable account IDs even after soft deletion.
- Owner/Firebase bootstrap must not create a second identity when normalized email already exists.

## Additional destructive behavior found during the 2026-12-20 review

The current `DELETE /api/users/:id` handler is a hard delete in the JSON-backed application. Before removing the account it deletes that person's Ustaz slots and student meeting assignments, then clears student/group links. This also removes assignment records that carry the reassignment history described in the meeting workflow. The route should not be treated as a safe archival/deactivation path.

The Users page already supports deactivation through the existing edit form's `is_active` checkbox. Saving an inactive account revokes its login links and sessions. However, the page still exposes permanent-delete actions in both the account table and account-details modal, with a confirmation message that explicitly describes permanent deletion. The account list also displays inactive status. This means a safer user-facing workflow is partly present, but the destructive action remains easy to invoke.

No dedicated account-administration route test command or matching route test was found in the inspected package scripts and repository code search. Before changing DELETE semantics, add route-level coverage for authorization, self/admin protection, session/link revocation, retained assignments/slots/group/student links, and reactivation. A UI-only change would not protect the API from direct DELETE requests.

Before account cutover, define an explicit retention policy and replace hard deletion with a controlled deactivation/archive flow that preserves stable account IDs and historical assignment, attendance, and payroll references. Do not simply change the route without updating the UI contract and tests; the current endpoint is named and exposed as delete.

## Required migration approach

1. Introduce one canonical asynchronous SQL account repository/read model with methods for lookup by ID, normalized email, role, active staff, and student linkage.
2. Convert every route/service that reads `db.accounts` to the repository, preserving current authorization rules and response shapes.
3. Convert all account mutations to transaction-scoped SQL services; update account roles, active state, password hashes, session revocation, and QR credential revocation in one transaction.
4. Keep JSON account records as a read-only comparison source during a controlled verification period; do not write both stores.
5. Backfill from a verified snapshot and reconcile counts/fields before switching the account repository.
6. Remove account reads from the JSON store only after all direct references are eliminated and tests prove no fallback remains.

## Verification requirements

- Add a static guard/test that fails if new direct `db.accounts` or `loadDb().accounts` references are introduced after cutover.
- Add route-level tests for user administration, teaching assignments, student linkage, payroll, attendance, reports, login, and role switching against the SQL repository.
- Add multi-connection PostgreSQL tests for concurrent role removal/deactivation versus account-dependent operations.
- Verify historical payroll/attendance/student references remain intact after soft deletion.

## Current boundary

- This is a source dependency inventory only.
- No real account snapshot was inspected.
- No production/staging migration or route cutover was performed.
- The SQL account/session and QR service primitives exist on the review branch, but the main server still reads account state from JSON.
