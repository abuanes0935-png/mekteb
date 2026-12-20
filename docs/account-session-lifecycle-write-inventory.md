# Account and Session Lifecycle Write Inventory

## Scope and limitations

The `npm run audit:account-lifecycle` command statically scans `server.ts`
and `server/store.ts` for likely writes to legacy JSON-backed account,
session, and student portal-login-link state.

The scanner was tightened after manual review found false positives and missed
mutations in the first run. It now:
- detects account role mutator calls such as `roles.push()` and
  `roles.unshift()`;
- detects portal-link collection `unshift()` and other mutator calls;
- includes account email field assignments;
- excludes plain `.filter()` reads from portal-link write matches.

It remains a line-based heuristic. It cannot prove that every write is found,
understand aliases/dataflow, or establish transaction/persistence behavior.
Review the source and CI output after every change.

## First scanner run — superseded

The initial run on commit
`625dc04d15eaad38467af4293307efe621260f59` reported 28 matches:
6 account collection, 6 account field, 11 session, and 5 portal-link.
Manual review identified two read-only false positives:
- `server.ts` active portal links filtered for login-link issuance;
- `server.ts` active portal links counted for admin-security display.

The first scanner also missed role-array mutators and the portal-link
`unshift()` used when creating a link. Therefore, the original count is
superseded and must not be used as a complete mutation inventory.

## Manually reviewed lifecycle paths

### Sessions

- `registerSession()` removes expired entries, evicts old same-role sessions,
  and inserts the new session into `db.sessions`.
- `resolveSessionFromToken()` deletes expired/revoked entries and reconstructs
  a JSON session entry for a valid signed token that is not already present.
- Logout deletes the presented session entry.
- Password changes advance `sessions_revoked_before`, delete affected session
  entries, and may issue a replacement session.
- Account-wide and student-only revocation paths delete matching session
  entries.
- Startup normalization deletes sessions for invalid roles, removed account
  IDs, and unauthorized admin-role sessions.

Important: signed tokens can be reconstructed into the JSON session map.
Deleting a JSON session entry alone does not revoke a valid stateless token.
The account revocation cutoff and password-version checks are part of the
current invalidation contract and must be preserved in SQL.

### Accounts

- Initial owner/admin setup updates the owner account's email, password, name,
  active state, and roles, and may append a new account.
- Password login can re-hash a legacy password.
- Firebase owner bootstrap can create an account or add a role to the existing
  owner account.
- `POST /api/users` creates accounts and may link an existing student record.
- Automatic student portal provisioning can create a student-only account or
  update the student/account relationship.
- Student portal login can create a student record and assign its ID to an
  account.
- Startup normalization deactivates untouched demo credentials in production,
  repairs/promotes the exclusive owner account, inserts a development seed
  admin when applicable, strips admin/owner roles from other accounts, and
  filters role-less or legacy-admin-alias accounts from the JSON list.

Startup normalization is a business/data transformation, not merely cleanup.
Do not translate its account filtering into SQL hard deletes. Define a reviewed
policy that preserves IDs and historical references.

### Student portal login links

- Link issuance counts currently active links (read-only), revokes older links
  when the cap is exceeded, creates a link record, and inserts it at the front
  of the JSON collection.
- Revocation marks links as revoked.
- Collection pruning removes expired/revoked records when the collection
  exceeds its cap.
- Account/session revocation also revokes links matching a student or user.

The read-only active-link filter/count must not be treated as a write. Link
issuance, revocation, expiry, usage tracking, and pruning do need a SQL
lifecycle design.


### Current SQL lifecycle coverage versus live routes

A follow-up review of the authentication handlers and SQL session helpers
confirms the following boundary on this branch:

- `POST /api/auth/login` still loads the JSON store, verifies the JSON
  account/password/role, optionally re-hashes the JSON password, creates a
  signed token, and calls `registerSession()` to persist the JSON session.
  It does not call `findSqlAccountByEmailForAuth()` or
  `createSqlAppSession()`.
- `POST /api/auth/logout` still deletes the token from `db.sessions` and
  saves the JSON store. It does not call `revokeSqlAppSession()`.
- `POST /api/auth/admin-security/password` still changes the JSON password,
  advances the JSON `sessions_revoked_before` cutoff, removes JSON sessions,
  and issues a replacement JSON session. It does not update
  `app_accounts.password_hash` or revoke SQL sessions in the same
  transaction.
- The SQL primitives already exist: `findSqlAccountByEmailForAuth()`,
  `createSqlAppSession()`, `findSqlAppSession()`,
  `revokeSqlAppSession()`, and `resolveSqlSessionFromToken()`. Unit tests
  cover their core validation and revocation behavior, and the optional
  PostgreSQL integration test covers password-version invalidation, role
  removal, deactivation, soft deletion, and individual revocation.

Therefore, passing SQL helper tests does not establish that browser sign-in,
sign-out, or password changes are SQL-authoritative. The live routes remain
JSON-authoritative. Do not enable the SQL auth feature gate or switch only
one route: login, middleware/session resolution, logout, password change,
account/role administration, and rollback behavior must move as one reviewed
source-of-truth transition. A partial switch could create sessions that one
side cannot see or revoke.


### SQL password-rotation primitive added on the review branch

The SQL account service now exposes `updateSqlAppAccountPassword()`. Within
the caller's transaction it validates the stored scrypt hash format, locks the
account, rejects missing/inactive accounts, updates the password hash and
account-wide session cutoff, and revokes all active SQL sessions. Unit tests
cover valid rotation, malformed hashes, and missing/inactive accounts. The
optional PostgreSQL integration test also exercises rotation against a real
SQL session.

This is a tested service primitive, not a live password-change route migration.
The current HTTP password-change handler remains JSON-authoritative until the
complete authentication source-of-truth transition is approved and implemented.
A replacement session must be created only after password rotation in the same
transaction and with an issue time later than the updated revocation cutoff.

## SQL cutover blockers

1. The global authentication middleware and login routes are not yet wired to
   the SQL session resolver.
2. Account reads and writes remain spread across many routes/services and the
   JSON store.
3. Student portal-link token lifecycle has not been migrated to a canonical
   SQL service.
4. Startup normalization still mutates JSON account state.
5. Signed-token invalidation semantics must be preserved, including account
   active state, current role membership, password-version tag, revocation
   cutoff, expiry, and stateful session revocation.
6. SQL account/session and QR foundations are not proof of live cutover.
   Feature gates remain disabled until the complete source-of-truth switch is
   verified.

## Safe next steps

- Use the updated CI scanner output as a candidate list, not a pass/fail
  declaration of migration completion.
- Review each candidate against its surrounding function and persistence path.
- Move account and session mutations behind transaction-scoped SQL services
  only when all corresponding reads and authorization checks use the same
  authoritative SQL state.
- Design portal login links as a separate SQL-backed lifecycle with token
  hashing, expiry, revocation, replay/use-count rules, and transactional
  issuance.
- Test concurrent account deactivation/session resolution, role removal/session
  resolution, and portal-link issue/revoke operations.
- Keep QR and SQL account/session cutover feature gates disabled until
  backfill, reconciliation, route migration, and rollback checks are complete.

## Safety status

This is a source review and static inventory on the review branch only. No
production database, production records, credentials, deployment, or feature
gates were changed. No SQL account/session cutover is claimed.
