# SQL Authentication Cutover — Route and Token Issuance Matrix

## Review scope

This document records the live authentication entry points and token lifecycle
observed in `server.ts` on the review branch. It is a source audit and cutover
test plan, not a migration or production change.

## Live authentication entry points

| Entry point | Current credential/source | Current account/session authority | SQL cutover requirement |
|---|---|---|---|
| `POST /api/auth/login` | Email + password + requested role | JSON account password, roles, active flag; JSON session | Resolve normalized email and password from SQL; enforce current SQL role/active state; create SQL session transactionally |
| `POST /api/auth/student-pin-login` | Student ID + PIN | JSON student-linked account and PIN hash; JSON session | SQL student/account identity and PIN hash must be canonical; preserve rate limits and student assignment checks |
| `POST /api/auth/login-link` | Student portal login link | JSON link hash/use/expiry plus JSON account; JSON session | SQL link issuance, one-time/replay/use-count, expiry, revocation, target-role and account checks must be atomic |
| `POST /api/auth/student-link` | Student-only portal link | Same as above, with student-only role restriction | Same SQL link lifecycle; enforce student-only role in transaction |
| `POST /api/auth/firebase` | Verified Firebase ID token | JSON owner account; may create account/add role; JSON session | Keep Firebase verification, but provision/lock canonical SQL owner account and role; do not create session until SQL account state commits |
| `POST /api/auth/admin-transfer-login` | One-time admin transfer code | JSON admin-security record + JSON owner account; JSON session | Transfer-code hash, expiry, attempts, consumption and session creation need SQL transaction and replay protection |
| `POST /api/auth/admin-security/password` | Authenticated owner/admin + new password | JSON password, cutoff and sessions; JSON replacement token | SQL password update, account cutoff, revocation of prior sessions, and replacement session must be one transaction |
| `POST /api/auth/admin-security/revoke-all` | Authenticated owner/admin | JSON account cutoff, portal links and sessions; JSON replacement token | SQL account cutoff/session revocation and portal-link revocation must be atomic; create replacement session after cutoff |
| `POST /api/auth/logout` | Bearer session token | Deletes JSON session entry only | Verify signed token, hash jti, revoke the matching SQL session idempotently; retain current response behavior |
| Global `requireAuth` middleware | Bearer signed session token | JSON account + JSON session resolver | Switch all protected routes together to SQL resolver; preserve requested-role and exclusive-admin checks |

## Additional token issuance inventory

The current `registerSession()` call sites include:
- Email/password login.
- Student PIN login.
- Student portal-link login and student-only link login.
- Firebase owner login.
- Admin transfer-code login.
- Admin password-change replacement session.
- Admin revoke-all replacement session.
- Additional account/session refresh flows elsewhere in `server.ts`.

A cutover that migrates only email/password login would leave other valid
issuance paths creating JSON-only tokens. A cutover that changes middleware
without migrating every issuer would reject those tokens. Conversely, a SQL
issuer with JSON middleware would create sessions the middleware cannot see.

## Token and secret invariants

- Signed tokens carry user ID, role, password-version tag, issue/expiry
  timestamps and a random token ID (`jti`).
- SQL session rows store the SHA-256 hash of `jti`, not the raw bearer token.
- SQL resolution verifies signature and expiry, then requires a matching
  unrevoked SQL session whose user, role, issue time and expiry exactly match
  the token; it also checks current account active/deleted state, current role
  membership, password-version tag and account revocation cutoff.
- `SESSION_SIGNING_SECRET` currently falls back to a random process-local
  secret when `SESSION_SECRET` is absent. This makes signed tokens
  unverifiable after process restart and is not suitable for a stable SQL
  session cutover. A cutover must require an explicitly configured stable
  secret of at least 32 characters and fail closed when it is absent. Do not
  silently generate a replacement secret during startup.
- SQL password rotation updates the cutoff using database time. Replacement
  token issue time must be generated after the cutoff is committed/observed
  within the same transaction, using a consistent clock strategy. The
  existing primitive rejects an issue time earlier than the cutoff; exact
  equality is accepted, so tests should define and enforce the intended
  boundary explicitly. The resolver currently rejects `iat < cutoff` and accepts `iat === cutoff`; a focused test now locks in that equality behavior for the replacement-session case.
- SQL role changes, account deactivation and session resolution must preserve
  the account-before-session lock order to avoid introducing deadlocks.

## Cutover blockers confirmed by review

1. All listed login methods still use JSON account/session state.
2. Logout still deletes only the JSON session entry.
3. The global middleware is still configured with
   `resolveSessionFromToken`, not `resolveSqlSessionFromToken`.
4. Password rotation and revoke-all still mutate JSON state and create JSON
   replacement sessions.
5. Firebase login can create an owner account or append a role in JSON.
6. Student PIN and portal-link login depend on student/account/link data whose
   canonical SQL lifecycle is not yet established.
7. Transfer-code authentication is still backed by JSON admin-security state.
8. Account provisioning, role changes, deactivation and startup normalization
   still have JSON-authoritative paths.

## Required acceptance tests before any live switch

- Every issuer creates a SQL session and no JSON-only session.
- Every token issued by each login method is accepted by the SQL middleware
  and rejected after its SQL session is revoked.
- Logout revokes only the presented session; repeat logout is safe.
- Password change atomically updates the SQL hash, advances the cutoff,
  revokes prior sessions and issues exactly one valid replacement session;
  injected failures roll back all of those changes.
- Revoke-all revokes all previous sessions and portal links, then issues only
  the intended replacement session.
- Role removal/deactivation racing with login or session resolution cannot
  leave a usable unauthorized session.
- Student PIN/link and admin transfer-code concurrent replay tests prove
  attempts/use counts and one-time consumption are atomic.
- Firebase owner provisioning is idempotent and cannot silently restore a
  removed role or reactivate a disabled account.
- Missing/short `SESSION_SECRET` prevents SQL auth startup; restart with the
  same configured secret preserves valid SQL sessions.
- Existing browser clients retain response shapes and role-switch behavior.

## Safe status

No routes, feature gates, production records, or production database were
changed by this audit. The current application remains JSON-authoritative for
live authentication. SQL session helpers and their passing tests are not a
claim that the HTTP authentication cutover is complete.
