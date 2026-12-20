# Account and session mutation inventory

Date: 2026-12-18
Branch: `chatgpt/al-falah-review-fixes`
Scope: source inspection of the current branch; design/audit only.

## Account creation and provisioning

| Path | Source | Account/session effect | Persistence |
|---|---|---|---|
| Initial owner/admin setup | `POST /api/auth/initial-admin` | Creates the first account and establishes privileged roles | JSON `saveDb()` |
| Standard account creation | `POST /api/users` | Appends an account; may link student record | JSON `saveDb()` |
| Student account provisioning | `ensureStudentAccount()` and student registration/login paths | Can create student-only account records; must never qualify for staff QR | JSON `saveDb()` by calling route |
| Firebase owner login bootstrap | `POST /api/auth/firebase` | May create the exclusive owner account if absent; may append a role to the existing owner account | JSON `saveDb()` |
| Student portal-link login | `POST /api/auth/login-link`, `POST /api/auth/student-link` | Resolves hashed/portable portal link and registers a student session | JSON `saveDb()` |
| Firebase sign-in | `POST /api/auth/firebase` | Verifies Firebase identity, resolves/bootstraps owner account, registers a session | JSON `saveDb()` |
| Password sign-in | `POST /api/auth/login` | Verifies password, upgrades legacy plaintext password to scrypt after successful login, registers role session | JSON `saveDb()` |

## Account updates and deletion

| Path | Source | Account/session effect | Persistence |
|---|---|---|---|
| Edit account | `PATCH /api/users/:id` | Updates name, phone, active flag, roles, password, student link/PIN; password/PIN changes advance `sessions_revoked_before`; deactivation revokes links and sessions | JSON `saveDb()` |
| Deactivate account (compatibility DELETE route) | `DELETE /api/users/:id` | Calls `deactivateAccountRecord`; marks inactive, advances session-revocation cutoff, revokes portal links and recorded sessions; preserves account ID and operational history. Protects self and exclusive admin. Returns `{ ok: true, deactivated: true }` | JSON `saveDb()` |
| Password reset | `POST /api/auth/reset-password` | Authorized via verified owner Google token, active session plus current password/admin privilege, or configured recovery key; hashes new password, advances session cutoff, deletes sessions, optionally creates refreshed session | JSON `saveDb()` |
| Owner password change | `POST /api/auth/admin-security/password` | Hashes password, advances session cutoff, revokes sessions according to option, creates replacement session | JSON `saveDb()` |
| Owner revoke-all | `POST /api/auth/admin-security/revoke-all` | Revokes portal links and all sessions, advances account cutoff, creates replacement session | JSON `saveDb()` |
| Transfer-code sign-in | Admin security transfer-code route | Consumes one-time transfer code and registers a role session | JSON `saveDb()` |
| Startup normalization | `ensureStudyCollections()` in `server/store.ts` | Production: deactivates accounts retaining the exact legacy demo password `Demo1234!`. Repairs/promotes the exclusive owner/admin account (or legacy aliases), strips owner/admin roles from non-exclusive accounts, filters out accounts left with no roles and legacy admin aliases, and deletes recorded sessions with missing roles, removed-account IDs, or unauthorized privileged roles. Also creates missing default salary rows for active Ustaz accounts. These are in-memory mutations to the loaded JSON state and become durable when a later `saveDb()` persists the state. | JSON `saveDb()` on subsequent persistence |

## Session resolution and lifecycle

- `registerSession()` creates signed `v2.` bearer tokens and also records session metadata in the JSON session map. It prunes expired sessions and caps same-account/same-role recorded sessions.
- `resolveSessionFromToken()` resolves recorded sessions and signed portable sessions against the current JSON account record. It checks account active state, token signature/expiry/password version, session cutoff, and current account data.
- `createSessionAuthMiddleware()` is the shared HTTP authentication boundary. Any SQL cutover must replace the resolver and the account lookup as a coordinated operation.
- `POST /api/auth/logout` deletes the current token from the JSON session map. A signed portable token can be reconstructed by the resolver if it is still otherwise valid; therefore the account-wide cutoff is not advanced for ordinary single-token logout. This existing behavior must be preserved or intentionally redesigned and tested during SQL session migration.
- Student portal links are stored separately in the JSON snapshot. Their issue, expiry, revoke, consumption, and session-creation paths must be included in the same identity/session cutover review.
- Password version tags bind signed portable sessions to the current password hash. Changing a password invalidates older portable sessions.
- Role membership is checked against the current account roles when a session is resolved. Role changes therefore affect effective authorization, but SQL migration must test role removal and role switching explicitly.

## QR attendance security implications

1. The account and session source remains `server/store.ts` JSON while QR credential primitives are PostgreSQL-backed.
2. The QR identity and roster helpers are read-only. They do not provide transactional authority or close races with account deactivation, role removal, deletion, or session revocation.
3. Do not create QR issuance or scan endpoints that combine a JSON account check with an independent SQL write.
4. Account creation, activation, role assignment, deletion, password/session invalidation, portal-link login, Firebase bootstrap, and startup normalization all need a single SQL-backed account/session contract before QR is enabled.
5. Account row locking and QR/attendance writes must share one transaction for issue, revoke, scan, and check-in/out.

## Follow-up checks before implementation

- Confirm every student-account provisioning call site and every account mutation route with a repository-wide inventory.
- Confirm all portal-link issue/revoke/consume routes and transfer-code issuance/consumption.
- Define ordinary logout semantics for stateless signed tokens; current behavior removes only the JSON session-map entry.
- Decide how legacy plaintext demo passwords are upgraded during account backfill. Successful sign-in currently auto-upgrades them to scrypt, so the migration must not copy plaintext into a column described as a password hash.
- Confirm whether the owner Firebase bootstrap's role append behavior is intentional and encode the canonical role policy in SQL services.
- Build a read-only snapshot preflight and a disposable-database backfill rehearsal before cutover.
- Test concurrent account deactivation vs QR scan, role removal vs QR issue, account deletion vs scan, password reset vs session resolution, and portal-link consumption vs account deactivation.

## Boundaries

- This document is based on source inspection only.
- No production account data or credentials were read.
- No SQL account/session schema has been applied.
- No live account routes have been switched.
- No QR issue/scan endpoint is enabled.
- No deployment is claimed.


## Startup-normalization migration hazards (rechecked 2026-12-20)

The startup routine is a data mutation path, not merely a schema/default-field normalizer. Before SQL account cutover:

- Capture a read-only, counts-only classification of each account condition from a verified copy of the JSON snapshot; never run the preflight against a live writable application store.
- Define explicit reviewed outcomes for legacy demo-password accounts, exclusive-admin repair/aliases, non-exclusive privileged roles, role-less accounts, and stale session rows.
- Do not translate the current JSON `filter()` behavior into SQL hard deletes. Preserve account IDs and all operational references; any deactivation or role correction must be a separately approved business decision.
- Decide whether default Ustaz salary-row creation belongs in startup normalization or a one-time idempotent repair. Reconcile the resulting rows against existing salary history before cutover.
- The current account-reference scan covers direct reads in `server.ts` only; it does not prove that all writers, startup routines, or other modules have been inventoried.

## Verified current deactivation contract

The compatibility `DELETE /api/users/:id` endpoint is currently a soft-deactivation operation, not permanent deletion. `src/shared/accountDeactivation.ts` preserves the account record and operational history, invalidates sessions and portal links, and marks the account inactive. Existing tests cover the deactivation primitive and PATCH deactivate/reactivate path. A focused HTTP-level test for the DELETE compatibility alias remains outstanding.
