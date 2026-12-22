# Al-Falah Academy — Master Implementation Plan

**Status:** Working implementation plan; not a release approval.  
**Repository:** `abuanes0935-png/mekteb`  
**Working branch:** `chatgpt/al-falah-review-fixes`  
**Production safety:** This document does not authorize merging, deployment, production database access, destructive migrations, or live payment actions.

## 1. Product boundary

Al-Falah Academy is one integrated platform. The public website, Staff Operations, student/parent portals, learning management, finance, payroll, commission, communications, reporting, and AI services are modules of the same product—not separate projects.

The platform's purpose is to combine Qur'an and modern education with responsible staff operations, transparent finance, and useful community services.

## 2. Canonical business rules

These rules supersede conflicting draft examples and must be implemented consistently in API, database, UI, reports, tests, and documentation.

### 2.1 Access and privacy
- Enforce authorization in the backend for every read and write; hiding UI controls is not security.
- Admin and Finance users may access only the broad data their explicit permissions allow.
- Other staff can access their own personal, performance, commission, payroll, and report data only. Supervisors do not automatically receive individual team-member records.
- Students see their own academic records. Parents see only children linked through a verified relationship.
- Teacher access to student records is limited to specifically assigned classes/students and granted permissions.
- Log sensitive reads and all privileged changes where appropriate.

### 2.2 Salary and payroll
- Base salary is protected and must never be reduced by penalties, deductions, commission shortfalls, or payroll arithmetic.
- Default deductions/penalties are applied to eligible commission only. If commission is insufficient, preserve base salary and route the unresolved amount to Finance; do not silently carry it against base salary.
- An authorized administrator may change the deduction policy through permission-controlled, audited configuration, but cannot override the protected-base-salary rule.
- Payroll runs must snapshot the applicable salary, commission, bonus, deduction, and policy inputs. Later setting changes must not rewrite historical runs.
- Paid payroll is immutable. Corrections use a separate, approved Finance Adjustment with reason, evidence, requester, approver, timestamp, and before/after values. Requesters cannot approve their own requests.
- Month close must preserve approvals, payment evidence, payslips, and history. Reopening requires a reason and authorized approval.

### 2.3 Commission
- Commission sources: (1) new student registration/enrollment and (2) monthly staff performance.
- Eligibility has **no minimum service duration or waiting period**. There is no three-month threshold. Eligibility depends on authorized role/rules, contribution, and a verified qualifying event.
- Initial eligible roles may include Operator and Supervisor, but role eligibility remains administrator-configurable.
- Registration commission is calculated on the actual amount received, not unpaid invoices. The calculation method is configurable as fixed ETB or percentage; actual rates are not specified in this plan.
- Multiple contributors may share a registration commission. Allocation must total exactly 100%; a single contributor receives 100%.
- Use a unique enrollment/payment event identity and idempotency protection to prevent duplicate awards.
- Before approval, refunds recalculate commission against the retained amount. After approval, do not edit/delete the approved record; use an approved Finance Adjustment.
- Monthly performance measures and thresholds remain configurable and are not hard-coded until formally approved.
- Existing referral bonus remains a bonus and must not be renamed or counted as commission.

### 2.4 Finance integrity
- Finance source records and ledger postings must reconcile and use stable unique references.
- Financial writes that update source records and ledger records must be atomic or use a durable outbox/reconciliation design; asynchronous best-effort mirrors are not sufficient as the final accounting authority.
- Payment confirmation must be server-verified. Browser/client success alone is not proof of payment.
- Use idempotency keys for payment and payroll posting. Repeated requests must not create duplicate ledger entries or expenses.
- Preserve append-only audit evidence for approved financial actions.

### 2.5 AI
- AI can assist, explain, summarize, draft, and recommend; it must not silently approve payroll, finance, discipline, student outcomes, or other consequential actions.
- AI data access must inherit the signed-in user's permissions and be enforced server-side.
- Religious rulings and Qur'an/Tajwid correctness require qualified human review; AI is not a mufti.
- Treat generated learning content as draft until an authorized educator approves it.
- Do not use identifiable student/staff data for model training without a lawful basis and explicit appropriate authorization.

## 3. Module map

1. Identity, authentication, roles, permissions, sessions, and account lifecycle.
2. Student, parent, enrollment, class, course, teacher, and academic records.
3. Staff, contracts, attendance/QR, leave, performance, and training.
4. Finance, tuition/payment collection, expenses, ledger, reconciliation, and period close.
5. Payroll, commission, payslips, and approved finance adjustments.
6. Learning management, examinations, Hifz/Tajwid progress, and educator tools.
7. Public website, admissions, trial-class booking/payment, CMS, blog, media, and announcements.
8. Procurement, inventory, assets, maintenance, and facilities.
9. Communications, notifications, helpdesk, and support knowledge base.
10. Reports, analytics, data warehouse, and dashboards.
11. AI learning assistant, content assistance, and scoped knowledge retrieval.
12. Community programs, scholarships, Zakat/Sadaqah administration, partnerships, and impact reporting.
13. Platform operations: security, backups, monitoring, deployment, rollback, and disaster recovery.

Only activate optional services (for example, transport) when the Academy actually operates that service.

## 4. Implementation order and release gates

### Phase A — Establish a trustworthy baseline
- Record the current branch head, PR state, changed files, and CI results.
- Run build, typecheck, unit, integration, and security tests in a reproducible environment.
- Map implemented, partial, missing, and failing features. Never mark a feature complete without test or review evidence.
- Keep production and live customer data untouched.

**Gate A:** Reproducible baseline and a prioritized issue list exist.

### Phase B — Identity, access, and data integrity
- Review every sensitive API route for ownership checks and least-privilege access.
- Verify student-parent links, teacher assignments, staff self-service scope, and Finance/Admin permissions.
- Review database constraints, migrations, idempotency, audit logs, backup, and restore procedures.

**Gate B:** Negative authorization tests prove users cannot read or mutate out-of-scope records.

### Phase C — Finance and payroll correctness
- Resolve source-record/ledger atomicity and JSON/SQL consistency.
- Complete payroll run snapshotting and protect base salary in all calculation paths.
- Separate commission from salary and legacy bonuses.
- Implement commission eligibility with no service-duration threshold, verified contribution/event identity, allocation totals, refunds, and approval history.
- Ensure paid payroll and approved commission records are corrected only through the approved adjustment workflow.
- Reconcile payroll expense totals, payslips, and ledger postings.

**Gate C:** Finance and payroll tests prove no duplicate posting, no base-salary reduction, no unauthorized adjustment, and historical-run stability.

### Phase D — Academy learning and admissions
- Verify student registration, class assignment, schedules, teacher assignment, parent linkage, and student self-service.
- Verify Qur'an/Hifz/Tajwid progress, course content, assignments, assessments, and exam records.
- Verify trial-class registration and payment with server-side provider confirmation and refund controls.
- Verify CMS media permissions and public/private separation.

**Gate D:** End-to-end student and parent journeys pass with correct access boundaries.

### Phase E — Staff operations
- Verify QR credential issuance, revocation, rotation, check-in/out, duplicate prevention, local attendance date, corrections, and audit history.
- Verify leave approval, staff status transitions, performance records, and staff offboarding.
- Verify commissions and payslips are visible only to authorized roles and the individual staff member.

**Gate E:** Staff self-service and manager/admin workflows pass role-based tests.

### Phase F — Operations, reporting, AI, and community services
- Verify notifications, retries, support tickets, reports, dashboards, procurement, inventory, and audit workflows.
- Verify analytics uses permission-scoped and quality-checked data.
- Verify AI retrieval is permission-filtered and generated content requires appropriate review.
- Verify community funds and scholarship records are segregated, traceable, and reportable.

**Gate F:** Operational monitoring, privacy, and end-to-end acceptance tests pass.

### Phase G — Release readiness
- Review secrets, environment configuration, HTTPS, rate limits, upload handling, dependency risks, and security rules.
- Perform backup restore rehearsal and rollback rehearsal.
- Complete UAT with Admin, Finance, Operator, Supervisor, Teacher, Student, and Parent test accounts.
- Prepare release notes, migration plan, data reconciliation report, support runbook, and rollback criteria.
- Obtain explicit production-release approval before any production deployment or database migration.

**Gate G:** All critical/high-severity issues are closed or explicitly accepted by the owner; deployment and production data changes remain approval-gated.

## 5. Existing repository evidence and immediate review priorities

The current working PR is PR #5, open and draft. Its mergeability must be rechecked before any merge decision. The Build and typecheck workflow completed successfully for commit `be8743cdc578af60bd7ae19023761f249bf13bd2`; this is not full QA or production approval. Subsequent payroll and commission commits require their own verified workflow/test results.

Previously inspected implementation areas require focused follow-up:
- Payroll preparation must preserve base salary and include the approved commission model; the earlier inspected calculation used `Math.max(0, base + bonuses - deductions)` and did not establish the required base-salary protection/commission separation.
- Payroll settings and run records need policy/rule snapshots so historical runs are reproducible.
- Payroll JSON persistence and asynchronous SQL mirrors require transactional consistency or durable reconciliation before finance-critical release.
- The existing referral bonus must remain distinct from the new commission sources.
- Commission eligibility must not contain a three-month minimum service condition.
- Review all student/staff APIs for owner-scoped reads and writes, not just page-level visibility.
- Validate every migration against a disposable test database and backup/restore rehearsal; do not run unreviewed migrations against production.

### Latest implementation checkpoint — 2026-12-22

- Added a protected-base payroll calculation helper and tests. Deductions are capped at earned commission; any excess is exposed as outstanding for Finance review. The existing payroll preparation path currently passes zero commission because no approved, persisted commission earning source is integrated yet.
- Extended payroll line types and payslip display to show registration commission, performance commission, commission deductions, and outstanding deductions.
- Added a registration commission calculation helper and focused tests. It requires a verified paid enrollment event, supports Admin-configured fixed ETB or percentage calculation, validates eligible Operator/Supervisor contributors from their employment start date (no waiting period), requires contributor allocations to total exactly 100%, and emits deterministic per-contributor idempotency keys.
- The registration commission helper is a tested design/code unit only; it is not yet wired to persisted enrollment/payment events, Admin settings, commission approval, refunds, payroll runs, or Finance adjustments. Do not treat commission as payable until those integrations and tests are complete.
- Existing monthly tuition collection is not automatically considered a new-enrollment commission event. A verified, distinct enrollment payment/event source must be identified before awarding registration commission.
- New targeted scripts: `npm run test:payroll-calculation` and `npm run test:registration-commission`. Their execution results must be recorded after the workflow/test run is available.

## 6. Repository test commands

The repository defines targeted scripts in `package.json`. Run the relevant suites for each changed area, then the full available test suite, plus:
- `npm run lint`
- `npm run build`

At minimum, preserve and run the relevant existing suites for:
- finance role access, reconciliation, ledger parity, idempotency, and transaction posting;
- payroll eligibility, payroll payment command, payroll run preflight, and payroll-finance mirror integration;
- staff attendance QR, permissions, identity, roster, service, and flow;
- student API validation, registration, patch authorization, and parent/identity relationships;
- session authentication, signed tokens, account lifecycle, and backup formats.

Record exact commands, commit SHA, environment, pass/fail counts, and any skipped tests in the PR. A successful build/typecheck is not a substitute for these tests.

## 7. Definition of done

A module is complete only when:
- requirements and business rules are traceable to implementation;
- backend authorization and validation are tested;
- database constraints and migration/rollback behavior are verified;
- success, failure, duplicate, retry, and concurrency paths are tested;
- UI works on mobile and desktop and supports the required languages;
- audit, privacy, and reporting behavior is correct;
- UAT acceptance is recorded;
- deployment and operational support documentation exists.

## 8. Explicitly undecided — do not invent values

The following require owner-approved decisions before hard-coding:
- commission rates/fixed amounts and performance measures/thresholds;
- salary amounts, benefit amounts, and leave entitlements;
- tuition/pricing tables and payment provider contracts/fees;
- backup RPO/RTO targets and operational SLAs;
- legal/licensing obligations and jurisdiction-specific retention periods.

Until approved, implement these as validated, permission-controlled configuration or leave them clearly marked as pending.

## 9. Change-control and safety

- Work on the designated review branch and use small, reviewable commits.
- Do not merge PRs, deploy, change the default branch, or touch production databases without explicit approval.
- Never store secrets in source control or expose private student/staff/finance records in logs.
- For every code change, report the exact files changed, commit SHA, tests actually run, results, and remaining risks.
- If a test cannot be run in the available environment, state that plainly rather than implying it passed.
