# International finance readiness

## Current scope and status

This document defines a safe direction for international finance support. It does not enable a payment gateway, change the academy's base currency, or alter production data.

- Functional base currency remains ETB.
- Visa, Mastercard, and other gateway integrations are deferred until a provider is selected and the academy explicitly approves integration.
- ISO 20022 is a financial messaging standard, not a payment gateway. It should be used only where the selected bank or payment provider supports the relevant message types.
- Current Finance persistence is ETB-centric. The existing `amount_etb` and `fee_amount_etb` fields must not be silently reinterpreted as arbitrary currencies.

## Target financial data model

When multi-currency support is implemented, each monetary record should carry:

- `amount`: decimal amount in the transaction's original currency.
- `currency_code`: uppercase ISO 4217 code (for example, ETB, USD, EUR); validate against an explicit supported-currency registry.
- `base_amount_etb`: the ETB equivalent used for academy reporting and accounting.
- `exchange_rate`: the exact rate used for that conversion, stored as a sufficiently precise decimal.
- `exchange_rate_source` and `exchange_rate_at`: provenance and timestamp for the applied rate.
- `rounding_policy`: a documented policy for display and ledger posting.

Do not replace or rename existing ETB fields in-place until a migration plan has reconciled existing records. Existing ETB records should migrate with `currency_code = 'ETB'`, `amount = old amount_etb`, `base_amount_etb = old amount_etb`, and `exchange_rate = 1`.

## Accounting and conversion rules

1. Preserve the original transaction amount and currency permanently.
2. Store the applied exchange rate on the transaction; do not recompute old transactions using today's rate.
3. Keep the academy's base currency ETB unless the owner formally changes it.
4. Use decimal database columns, never binary floating-point as the authoritative stored amount.
5. Define rounding at the currency level and at the accounting-posting boundary.
6. Keep fees, refunds, chargebacks, and reversals linked to the original transaction and currency.
7. Reports must distinguish original-currency totals from ETB-converted totals; never add unlike currencies together without conversion.
8. Restrict who can configure supported currencies, exchange-rate sources, and manual rate overrides; audit every change.

## Payment integration boundary (future work)

No provider should be selected or connected until the academy approves one. When approved, use a provider adapter so the Finance module does not depend directly on one gateway.

The adapter should normalize:
- payment creation and hosted checkout references;
- provider transaction IDs and idempotency keys;
- signed webhook verification;
- pending, succeeded, failed, expired, refunded, and disputed states;
- partial and full refunds;
- settlement and reconciliation reports;
- provider fees and net settlement amounts.

Never mark a payment as paid solely because a browser redirects to a success page. Confirm the payment through a verified provider response or signed webhook, then reconcile it with the provider's settlement data. Store secrets only in the hosting provider's secret manager.

## International operations

- Store event timestamps as UTC instants.
- Configure an organization timezone for display and date-based reports; default to `Africa/Addis_Ababa` until the academy chooses otherwise.
- Use timezone-aware day boundaries for reports and payroll periods.
- Keep phone numbers in normalized international format where possible, but do not require every learner to have a unique phone number.
- Keep locale, display language, currency, and timezone as separate settings.

## Safe implementation sequence

1. Verify backups and restore procedures for JSON, PostgreSQL, Firestore, and media files.
2. Move finance writes to PostgreSQL transactions with unique idempotency/reference constraints and concurrency tests.
3. Add currency metadata and new multi-currency columns additively; retain existing ETB fields during transition.
4. Backfill existing records as ETB and reconcile all totals.
5. Add currency-aware APIs, validation, reports, and audit logs.
6. Add an exchange-rate source only after selecting an approved source and defining rate-update controls.
7. Select and integrate a payment provider only after explicit approval; test signed webhooks, refunds, duplicate notifications, and settlement reconciliation in sandbox.
8. Deploy in a planned window with a verified backup, post-deployment reconciliation, and rollback plan.

## Explicit exclusions for now

- No Visa/Mastercard or other payment gateway integration.
- No automatic exchange-rate feed.
- No change to ETB base currency.
- No production database migration or deployment.
