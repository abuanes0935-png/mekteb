# Account lifecycle route test plan

## Scope

The JSON-backed `PATCH /api/users/:id` and `DELETE /api/users/:id` routes are the active account-management path. SQL account/session tests do not exercise these Express routes. Keep this plan separate from the SQL migration test suite.

## Required test harness

Before changing route behavior, extract the account route handlers behind injected dependencies (account store, link/session revocation, password hashing, and authorization) or add a server test factory. Do not import the production server entrypoint directly if it starts listeners, connects to Firebase/Postgres, or loads real secrets.

Use an ephemeral Express HTTP server, following the pattern in `server/staffAttendanceQrRouter.test.ts`. Use an isolated in-memory JSON database fixture and deterministic fake link/session stores. No production Firebase, database, or account records may be used.

## Required HTTP scenarios

| Scenario | Expected result | Required invariant |
|---|---|---|
| Authorized manager deactivates a normal staff account | PATCH succeeds | `is_active=false`; stable account ID, roles, student/group links, slots, meeting assignments, payroll and attendance history remain unchanged |
| Deactivation revokes portal links and sessions | PATCH succeeds | Existing links are unusable and sessions are rejected |
| Inactive account attempts password login | Login denied | No new session is issued |
| Inactive account attempts to use an old session | Request denied | Revocation timestamp/session store prevents access |
| Authorized manager reactivates the account | PATCH succeeds | Same account ID and historical references remain; `is_active=true` |
| Reactivated account signs in with unchanged password | Login succeeds, subject to normal auth checks | A fresh session is issued; old sessions and links do not become valid again |
| Role removed from an account | PATCH succeeds | Removed role is no longer available in active-role authorization |
| Unauthorized caller changes account state | 403 | No account, link, or session mutation |
| Caller attempts to deactivate/delete own protected account | Rejected | Protected account remains unchanged |
| Caller attempts to modify exclusive admin account | Rejected unless explicitly authorized by policy | Exclusive admin safeguards remain enforced |
| Malformed role/student link/PIN update | 400 | No partial write or side effect |
| Permanent delete request | Explicit policy decision required | Must not be treated as normal offboarding; must not silently erase linked operational history |

## Acceptance gates

1. Route-level HTTP tests above pass.
2. Existing `test:app-account-db`, `test:app-session-db`, `test:account-session-integration`, `test:signed-session-token`, and `test:sql-session-auth` pass.
3. `npm run lint` and `npm run build` pass.
4. CI passes for the exact PR head SHA.
5. No test reads or mutates production data.

## Current known gap

As of the branch revision on which this plan is added, the repository has SQL account/session tests and HTTP tests for the extracted staff-attendance QR router, but no dedicated HTTP test for the JSON account-management routes. Do not infer JSON route correctness from SQL tests. Do not change hard-delete semantics or claim the lifecycle is fully verified until the route-level tests exist and pass.

## Safety boundary

Keep all work on `chatgpt/al-falah-review-fixes`. Do not merge PR #2, modify `main`, deploy, or run production migrations as part of this test work.
