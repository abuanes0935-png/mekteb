# Multi-Currency Finance Ledger Proposal

Status: design proposal only. No application code, database migration, production data, or payment-gateway integration is changed by this document.

## 1. Current state

The current finance ledger stores transaction amounts in `amount_etb` and presents them as Ethiopian birr. The application types for tuition, payroll, salary, exam payments, and finance transactions also use ETB-specific amount fields. The PostgreSQL mirror therefore does not yet represent a transaction's original currency independently from its ETB amount.

The current ETB behavior must remain unchanged during the first stage. Do not reinterpret existing values or silently convert historical records.

## 2. Recommended currency model

- Keep ETB as the academy's functional and default reporting currency.
- Represent every posted transaction with an ISO 4217 currency code (for example, ETB, USD, EUR, or GBP).
- Store the original transaction amount and currency separately from its ETB reporting value.
- For a non-ETB transaction, record the conversion rate to ETB, the rate date/time, and the rate source or the fact that it was manually entered and approved.
- Use PostgreSQL `NUMERIC` for monetary values and rates; do not use binary floating-point for financial calculations.
- Preserve the original amount, currency, rate, and ETB equivalent as immutable posting facts. Corrections should be represented by linked reversal and replacement entries, not by editing a posted transaction.

Proposed ledger fields for a future additive migration:

| Field | Purpose |
| --- | --- |
| `amount` | Original transaction amount |
| `currency_code` | ISO 4217 code for the original amount |
| `functional_amount_etb` | ETB equivalent used for academy reporting |
| `fx_rate_to_etb` | Rate used to calculate the ETB equivalent |
| `fx_rate_at` | Date/time the rate applies |
| `fx_rate_source` | Approved source or manual approval record |
| `base_currency_code` | Organization functional currency, initially ETB |

The existing `amount_etb` field should remain available during a controlled compatibility period. For existing records, migration should backfill `amount` from `amount_etb`, set `currency_code='ETB'`, `functional_amount_etb=amount_etb`, and `fx_rate_to_etb=1`. Validate counts and totals before any later removal of legacy fields.

## 3. Posting and reporting rules

1. Validate the currency code against a maintained ISO 4217 currency list; do not accept arbitrary three-letter strings.
2. Require a positive, explicitly recorded conversion rate for non-ETB transactions.
3. Calculate and store the ETB equivalent at posting time. Do not recalculate historical transactions using today's exchange rate.
4. Display both original amount and ETB equivalent in transaction details and receipts.
5. Show finance summaries and statutory/internal reports in ETB by default; provide a currency filter and a clearly labelled original-currency view.
6. Never add amounts in different currencies together before conversion to the functional currency.
7. Define and document rounding precision per currency using currency minor-unit rules; retain adequate database precision for rates and calculations.
8. Keep exchange-rate adjustments and realized/unrealized foreign-exchange differences as separately identifiable accounting entries if the academy later requires full foreign-currency accounting.

## 4. Scope boundaries for the first stage

- Keep tuition fees, payroll, salary settings, and current manual finance entries ETB-only until their workflows are explicitly redesigned and tested.
- Allow the ledger data model and reports to be prepared for multi-currency transactions without enabling foreign-currency collection yet.
- Do not connect Visa, Mastercard, international bank rails, or other payment gateways in this stage. This design is independent of payment-provider integration.
- Do not claim ISO 20022 compliance from adding currency fields. ISO 20022 is a financial messaging standard and would require a separate provider-specific integration and message validation.

## 5. Safe implementation sequence

1. Confirm the authoritative finance database and move critical financial writes to transactional PostgreSQL before enabling multi-currency posting.
2. Add nullable currency and FX columns through an additive migration; keep legacy ETB fields working.
3. Backfill historical rows as ETB at a 1:1 rate and reconcile row counts and totals.
4. Add currency-aware domain types, validation, calculations, receipts, exports, and reports behind a disabled feature flag.
5. Test ETB compatibility, non-ETB conversion, rounding, duplicate submissions, reversals, concurrent postings, and report totals in a disposable database.
6. Enable non-ETB posting only after Finance acceptance, audit review, and verified backup/restore.
7. Remove legacy fields only in a later, separately reviewed migration after all consumers have moved.

## 6. Decisions still requiring confirmation before implementation

- Whether foreign-currency transactions will be enabled for tuition, donations, expenses, or all categories.
- Which approved exchange-rate source and manual approval policy the academy will use.
- Whether financial statements need only ETB conversion or full foreign-currency accounting and revaluation.
- Whether payroll and staff salaries will remain ETB-only (recommended initially).

## 7. Safety and release gates

This proposal does not authorize a production migration, live financial posting, a payment-provider connection, merge, or deployment. Any implementation must be additive, tested against a backup in a non-production environment, reconciled, and separately approved.
