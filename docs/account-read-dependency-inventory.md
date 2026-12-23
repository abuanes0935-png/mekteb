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

## Deactivation impact review: payroll, attendance, and meeting history

Reviewed the current branch implementation on 2026-12-20. This is a code-path review; no live account data was accessed and no account state was changed.

- **Payroll calculations:** the finance overview builds the current active payroll staff list with `a.is_active` and payroll-run preparation also selects only active staff. Existing salary records, adjustments, and prepared/paid run lines remain keyed by stable `user_id`; deactivation does not delete them.
- **Payroll UI/API inconsistency:** `GET /api/payroll` builds `staffUsers` by payroll role only, without filtering `is_active`. The Payroll page uses that same list for the current-salary table and salary/adjustment target selectors. Consequently, a deactivated account can remain visible/selectable in these screens even though it is excluded from the next payroll run. This should be corrected deliberately, while retaining historical payroll lines and allowing authorized history review.
- **Attendance retention and visibility:** staff attendance rows are keyed by `user_id` and are not removed by account deactivation. However, the normal admin roster and monthly summary are built from active accounts only, so an inactive employee's old attendance remains stored but is omitted from those active-staff summaries. A separate archived/inactive staff history view or stable-name snapshot policy is needed for complete historical review.
- **Meeting history:** account deactivation revokes login links/sessions but does not remove Ustaz slots, student meeting assignments, or assignment history. These records continue to reference the stable account ID. Hard DELETE still removes matching slots and assignments, so it remains unsafe as an archival operation.

### Follow-up before changing behavior

1. Separate active payroll targets from historical payroll staff display; do not simply remove inactive staff from every historical view.
2. Provide an authorized way to inspect attendance history for inactive accounts, retaining the account ID and a reliable display-name snapshot.
3. Keep meeting assignments/history when deactivating; define explicit reassignment/archival rules before any permanent deletion.
4. Add route and UI tests for deactivate/reactivate, payroll preparation, salary/adjustment target selection, attendance history visibility, and meeting assignment retention.

No source behavior was changed in this review step.


## Latest branch recheck (2026-12-20)

- Re-ran the same direct-reference pattern against the current review-branch `server.ts` at commit `4e9d00f7466f6031321446cae6815a7139fa7547`: **74 direct JSON account references** remain. This is a source scan, not a SQL cutover test; the count can change as routes are refactored.
- The payroll active-target issue identified above is already addressed in the current branch: `GET /api/payroll` returns both `staffUsers` (including inactive staff for historical salary review) and `activeStaffUsers` (active accounts only). `PayrollPage` uses `activeStaffUsers` to initialize and populate new salary/adjustment targets while retaining `staffUsers` for historical salary display. No additional payroll behavior change was made in this recheck.
- The QR route remains guarded by `STAFF_ATTENDANCE_QR_SQL_ENABLED` and SQL account/session cutover checks. The remaining JSON account references mean that gate must not be enabled yet.
- No live account snapshot, staging database, or production data was accessed or modified.


## Correction from latest route/UI recheck (2026-12-20)

The earlier hard-delete finding above is historical and is superseded by the current review-branch implementation:

- `DELETE /api/users/:id` now calls `deactivateAccountRecord` and returns `{ ok: true, deactivated: true }`. It preserves the stable account row and operational history instead of deleting meeting assignments, Ustaz slots, group/student links, payroll, or attendance records.
- The endpoint protects the current actor and exclusive admin account. Deactivation marks the account inactive, advances its session-revocation cutoff, revokes that user's portal login links, and removes recorded sessions.
- `UsersPage` now labels the action as deactivation, uses a deactivation confirmation, and sends the compatibility DELETE request. The UI does not describe this action as permanent deletion.
- Existing automated coverage verifies the deactivation primitive and PATCH-based deactivate/reactivate behavior, including retention of attendance, payroll, and meeting history. A dedicated HTTP test for the DELETE compatibility alias itself remains a useful small coverage addition.
- The current branch scan count is 74 direct account references in `server.ts`; the previously reported 77/72 counts refer to earlier revisions and should not be treated as current.

No live account records were read or changed. The remaining direct account reads continue to block SQL account/session cutover and QR enablement.


## Route-domain grouping of the 74 direct `server.ts` account references (2026-12-20)

The line scan was repeated on the review branch after the startup-normalization review. The references cluster into these migration slices (line ranges are approximate anchors for the inspected revision and will move as code changes):

| Slice | Approximate source lines | Main dependency | Migration caution |
|---|---:|---|---|
| Authentication and session resolution/bootstrap | 251–4316 | Account lookup, signed-session checks, Firebase/owner bootstrap, login, password changes, student account creation | Must move together with session resolution and portal-link lifecycle; do not dual-write account/session state. |
| User administration and student linkage | 3571–4316 | Account list/create/update, student-account linkage, Ustaz validity and referral checks | Preserve API response shape, role safeguards, student linkage uniqueness, and deactivation history. |
| Payroll and salary targets | 5210, 5953–6223 | Staff roster, active payroll targets, salary and adjustment eligibility | Keep inactive staff visible in historical salary records but exclude them from new payroll targets/runs. |
| Study progress and teaching assignments | 6976–8144 | Student/Ustaz identity display, slot assignment, meeting roster and teacher eligibility | Preserve assignment history and ensure inactive/non-Ustaz accounts cannot receive new assignments. |
| Attendance and operational reporting | approximately 11290–12698 | Staff/account lookup for attendance, payroll/operational reports, and target selection | Historical attendance must remain queryable for inactive staff; distinguish current roster from historical identity. |
| Account labels in secondary reports | approximately 13961 | Account ID to display-name mapping | Prefer stable display-name snapshots for long-lived records where an account may later be deactivated. |

This grouping is a navigation aid, not a complete semantic inventory: it counts syntactic `db.accounts` references in `server.ts` (74 at this revision), not every account read or mutation across the repository. The existing `scripts/audit-account-references.ts` scans only `server.ts`. The next safe implementation slice should begin with a low-risk read-only roster/report endpoint and its route tests, after confirming the exact API contract; authentication/session and startup normalization are deliberately excluded from an early partial cutover.
