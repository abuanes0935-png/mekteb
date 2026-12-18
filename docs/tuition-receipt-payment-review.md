# Tuition Receipt and Payment Proof Review

Date: 2026-12-18
Branch: `chatgpt/al-falah-review-fixes`

## Scope

Static review of the tuition payment and proof workflows in `server.ts` and `src/pages/PayrollPage.tsx`. No production data was accessed or changed. No migration or deployment was performed.

## Current behavior

- Finance, admin, and owner roles can list tuition payments, record a direct payment, view pending student proof submissions, and approve or reject a proof.
- An approved proof creates a tuition payment and a matching income entry in the JSON finance ledger.
- Students can submit a JPG, PNG, or WebP proof image up to 2 MB, with amount, covered month, method, reference, and payment date.
- The Finance review queue returns pending proof records including their image data. The student-facing tuition response omits image data from proof records.
- Printable receipts show the student, phone, covered month, payment date, payment method, reference, amount, and receipt number.

## Findings

### High: receipt number allocation is not concurrency-safe

Both direct payment recording and proof approval calculate the next receipt number by scanning the JSON payment array and adding one. Two concurrent requests can read the same maximum and issue the same number. There is no durable sequence allocator or database uniqueness constraint for individual tuition receipt numbers in the current path.

**Recommendation:** Before production use with multiple Finance operators, move receipt allocation and payment creation into one PostgreSQL transaction. Add a database-enforced unique constraint on the receipt number and a sequence/allocator scoped to the agreed receipt-number policy. Retry only on a confirmed uniqueness collision. Do not rely on a process-local lock.

### Medium: receipt number policy is implicit

The current format is `ALF-TUI-YYYY-######`, with the year taken from the payment date. The code does not document whether numbering resets by calendar year, whether rejected proofs consume numbers (currently they do not), or how historical/imported payments are handled.

**Recommendation:** Confirm and document the numbering policy before introducing a database sequence.

### Medium: one tuition payment per student per covered month is enforced

The direct-payment and proof-submission paths reject a second payment or pending proof for the same student and month. This prevents split/partial payments and installment payments for a month.

**Recommendation:** Confirm whether one full payment per month is an intentional academy rule. If installments or partial payments are needed, change the ledger model to support multiple payments and calculate monthly settlement from their sum; do not simply remove the duplicate check.

### Medium: proof approval and ledger writes are JSON-first, not one database transaction

Proof approval updates the proof, creates a tuition payment, and creates an income ledger entry before saving the JSON store. This is a single JSON save, but the individual tuition payment is not currently a normalized PostgreSQL row with a database transaction covering payment, proof status, receipt sequence, and ledger entry.

**Recommendation:** Keep the current implementation as a review-stage design until normalized tuition tables and a transactional write path are deployed together. Do not claim cross-instance atomicity from the current JSON-first flow.

### Low: printed receipt lacks a separate verification mechanism

The printable receipt includes the receipt number and core payment details, but there is no public verification code/QR endpoint in the reviewed path.

**Recommendation:** If third parties need to verify receipts, add a non-sensitive receipt verification page backed by a stable opaque token. Do not expose student phone, proof images, or internal IDs through a public lookup.

## Decisions required before implementation

1. Confirm whether partial payments/installments are allowed.
2. Confirm the annual receipt-number format and whether numbering is global to the academy.
3. Confirm whether receipts need QR/online verification.
4. Confirm the long-term authoritative finance database and transaction strategy.

## Safety boundary

This review changes no live data. No database migration was applied, no payment gateway was connected, and no production deployment was made.
