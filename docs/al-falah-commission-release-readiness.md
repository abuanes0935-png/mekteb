# Al-Falah Academy Commission — Release Readiness

**Review date:** 2026-12-22  
**Repository:** `abuanes0935-png/mekteb`  
**Review branch:** `chatgpt/al-falah-review-fixes`  
**Pull request:** https://github.com/abuanes0935-png/mekteb/pull/5  
**Reviewed head:** `da0316526c266d598759ddad39fce4b97b92dd46`  
**PR state:** Open, Draft  
**Production state:** Not deployed; production migrations not run; commission feature flag remains off by default.

## Verified review-branch capabilities

- Commission rules support registration and performance sources, fixed-ETB or percentage calculations, role eligibility, effective windows, overlap prevention, audited disable/close, and no seeded rates.
- Registration commission calculations require an explicitly verified `new_enrollment` source event. Recurring monthly tuition is not accepted as a registration commission source.
- Source events have unique source identity, evidence reference, event date, Finance verification, cancellation/reversal controls, and audited status transitions.
- Pending or verified source events with no earning batch can be corrected without changing their stable source ID; correction returns the event to pending and requires Finance verification again. Once any earning exists, event-detail correction is blocked.
- A source event can create only one commission earning batch. Contributor allocation totals exactly 10,000 basis points; per-contributor cent rounding uses a deterministic employee-ID order.
- Commission earnings store immutable rule, event/payment-verifier and employment/role snapshots.
- No minimum service-duration waiting period is applied. Eligibility is tied to the actual employment start date, effective-dated eligible role, contribution evidence and verified qualifying event.
- Employment start/end dates and staff status are Finance/Admin-maintained with reasoned audit history. Account creation dates are not used as a substitute for employment start dates.
- Effective-dated staff role assignments are separately recorded with HR evidence reference and audit history. Commission generation requires the exact assignment valid on the business-event date; current account roles are not treated as historical proof.
- Finance/Admin UI supports rule administration, employment records, role periods, source-event entry/verification, contributor allocation, pending earnings review, and adjustment approval. The audit viewer also supports exact entity-ID filtering alongside entity type and action. A Finance/Admin-only audit viewer supports entity/action filtering across rule, source-event, earning and adjustment history.
- Staff self-service is scoped to the authenticated employee. Staff cannot inspect rules or other staff records, request commission refunds/decreases, or approve adjustments. Requesters cannot approve their own adjustments.
- Pre-approval percentage refunds recalculate pending commission from the retained amount. Full pre-approval refunds reject pending earnings and reverse the source event. Partial refunds under fixed-ETB rules are intentionally blocked until Finance defines the fixed-fee refund policy.
- Base salary remains protected in the existing calculation layer. The commission UI explicitly states that SQL commission balances are not yet automatically settled into payroll.

## CI verification

The latest reviewed head `da0316526c266d598759ddad39fce4b97b92dd46` completed both CI workflows successfully:

- Pull-request verify: run `51123695579` — success.
- Pull-request PostgreSQL migration smoke tests: included in run `51123695579` — success.
- Push verify and PostgreSQL migration smoke tests: run `51123682154` — success.

The PostgreSQL smoke job includes disposable-database application and integrity checks for the commission ledger and the staff employment/role-history migrations. These CI checks do not run migrations against production. Subsequent commits on this review branch add source-event correction, refund-policy safeguards and the Finance/Admin audit viewer; those changes must also pass both PR checks on the exact current head before merge.

## Mandatory gates before production activation

1. **Personnel data backfill:** Finance/Admin must verify and enter employment dates and effective-dated role periods from personnel evidence. Do not infer missing history from account creation timestamps or today's roles. Resolve overlapping periods and retain the source evidence.
2. **Enrollment payment authority:** create an authoritative SQL new-enrollment fee/payment workflow, separate from recurring tuition. The verified payment and its transactional outbox event must commit together. An idempotent consumer must project the event into the commission ledger with retry and reconciliation handling.
3. **Payroll authority:** payroll runs, normalized lines, commission reservation/settlement, idempotency replay, expense posting and payment command must share one SQL transaction boundary. Do not read SQL commission rows and then write a JSON-first payroll run.
4. **Performance policy:** approve and document performance metrics, weights, thresholds and evidence requirements before enabling performance commission rules. The present implementation does not invent or calculate performance scores.
5. **Adjustment accounting:** define how approved `accounting` adjustments affect payable commission. Adjustment approvals are currently auditable correction records; they do not rewrite already paid payroll.
6. **Fixed-fee refund policy:** decide whether a partial refund preserves, prorates or otherwise modifies a fixed-ETB commission before enabling that operation.
7. **Employment rehire history:** the current employment master stores one current employment record per employee. Model and backfill multiple employment periods before supporting rehire cases that must preserve more than one separate employment interval.
8. **Leave/suspension treatment:** define whether leave or suspension affects new commission eligibility and capture any relevant effective dates before enforcing status-based blocks. The current status field does not retroactively revoke already earned commission and is not used as a historical date-range policy.
9. **Release operations:** run read-only account/student/finance reconciliation, migration preflight, backup/rollback checks, operational monitoring and a controlled dry run before any production cutover.

## Release disposition

The review branch provides the commission ledger and Finance/Admin/staff workflows, with CI passing on the reviewed head. It is **not production-ready for automated enrollment commissions or payroll settlement** until the gates above are completed and independently verified.

Keep `AL_FALAH_COMMISSION_SQL_ENABLED` false in production until the required additive migrations are deployed, verified and the operational gates are signed off. Do not merge or deploy this Draft pull request without explicit release approval.
