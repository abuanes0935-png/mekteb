import { createHash, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { FinanceTransaction } from '../shared/types.ts';
import { perms } from '../shared/roles.ts';
import { lockSqlAppAccount } from './appAccount.ts';
import { appendTuitionPaymentAuditEvent } from './tuitionPaymentAudit.ts';
import { claimFinanceIdempotency, completeFinanceIdempotency } from './financeIdempotency.ts';
import { allocateFinanceReceiptSequence } from './financeReceiptSequence.ts';
import { insertOrVerifyFinanceTransaction } from './financeTransactionPosting.ts';
import {
  finalizeTuitionProofReview,
  lockTuitionPaymentProof,
  type LockedTuitionPaymentProof,
} from './tuitionPaymentProofReview.ts';

export interface ReviewTuitionPaymentProofInput {
  proofId: string;
  reviewerId: string;
  decision: 'approved' | 'rejected';
  reviewNote?: string | null;
  /** Required for approval; caller supplies the agreed receipt-year policy. */
  receiptYear?: string;
}

export type ReviewTuitionPaymentProofResult =
  | { status: 'approved'; proofId: string; paymentId: string; receiptNumber: string; amount: string }
  | { status: 'rejected'; proofId: string }
  | { status: 'replayed'; response: Record<string, unknown> };

interface LockedCharge {
  id: string;
  student_id: string;
  billing_period: string;
  amount_due: string;
  status: string;
}

function requiredId(value: unknown, field: string, max = 128): string {
  if (typeof value !== 'string' || !value.trim() || value.trim() !== value || value.length > max) {
    throw new Error('A valid ' + field + ' is required.');
  }
  return value;
}

function parseEtbCents(value: string): bigint {
  if (!/^(?:0|[1-9][0-9]{0,15})(?:\.[0-9]{1,2})?$/.test(value)) {
    throw new Error('Stored ETB amount is invalid.');
  }
  const parts = value.split('.');
  return BigInt(parts[0]) * 100n + BigInt((parts[1] ?? '').padEnd(2, '0'));
}

function formatEtbCents(cents: bigint): string {
  if (cents <= 0n) throw new Error('ETB payment amount must be positive.');
  return String(cents / 100n) + '.' + String(cents % 100n).padStart(2, '0');
}

function toIso(value: Date | string, field: string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error('Stored ' + field + ' is invalid.');
  return date.toISOString();
}

function canonicalRequestHash(input: {
  proofId: string;
  reviewerId: string;
  decision: 'approved' | 'rejected';
  reviewNote: string | null;
  receiptYear: string | null;
}): string {
  return createHash('sha256').update(JSON.stringify(input), 'utf8').digest('hex');
}

/**
 * Approve or reject a normalized SQL proof on the caller's transaction.
 * Approval maps the proof's student_id + billing_period to exactly one monthly
 * charge, preserving the current one-payment-per-student/month policy.
 * Any adjustment row blocks approval until adjustment semantics are defined.
 */
export async function reviewTuitionPaymentProof(
  client: PoolClient,
  input: ReviewTuitionPaymentProofInput
): Promise<ReviewTuitionPaymentProofResult> {
  if (!input || typeof input !== 'object') throw new Error('A valid proof review request is required.');
  const proofId = requiredId(input.proofId, 'proof ID');
  const reviewerId = requiredId(input.reviewerId, 'reviewer ID');
  if (input.decision !== 'approved' && input.decision !== 'rejected') {
    throw new Error('A valid proof review decision is required.');
  }
  if (input.reviewNote != null && typeof input.reviewNote !== 'string') {
    throw new Error('Review note must be text.');
  }
  const reviewNote = input.reviewNote?.trim() || null;
  if (reviewNote && reviewNote.length > 400) throw new Error('Review note is too long.');

  let receiptYear: string | null = null;
  if (input.decision === 'approved') {
    if (typeof input.receiptYear !== 'string' || !/^\d{4}$/.test(input.receiptYear) || Number(input.receiptYear) < 2000) {
      throw new Error('A valid four-digit receipt year is required for approval.');
    }
    receiptYear = input.receiptYear;
  }

  const reviewer = await lockSqlAppAccount(client, reviewerId);
  if (!reviewer || !reviewer.is_active || !reviewer.roles.some((role) => perms.manageStudyPayments(role))) {
    throw new Error('TUITION_PROOF_REVIEW_FORBIDDEN');
  }

  const operationKey = 'tuition-proof-review:' + proofId;
  const requestHash = canonicalRequestHash({
    proofId,
    reviewerId,
    decision: input.decision,
    reviewNote,
    receiptYear,
  });
  const claim = await claimFinanceIdempotency<Record<string, unknown>>(client, {
    operationKey,
    requestHash,
  });
  if (claim.status === 'replayed') return { status: 'replayed', response: claim.response };

  const proof: LockedTuitionPaymentProof | null = await lockTuitionPaymentProof(client, proofId);
  if (!proof) throw new Error('TUITION_PROOF_NOT_FOUND');
  if (proof.status !== 'pending' || proof.reviewed_by || proof.reviewed_at || proof.payment_id) {
    throw new Error('TUITION_PROOF_ALREADY_REVIEWED');
  }
  if (proof.currency !== 'ETB') throw new Error('UNSUPPORTED_TUITION_CURRENCY');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(proof.billing_period)) {
    throw new Error('INVALID_TUITION_BILLING_PERIOD');
  }

  const providerReference = proof.provider_reference?.trim() || null;
  const normalizedReference = providerReference?.toLowerCase() || null;
  if (input.decision === 'approved' && normalizedReference) {
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
      [normalizedReference]
    );
    const duplicate = await client.query<{ duplicate: boolean }>(
      'SELECT EXISTS (' +
        'SELECT 1 FROM tuition_payments WHERE lower(trim(provider_reference)) = $1 ' +
        'UNION ALL ' +
        'SELECT 1 FROM tuition_payment_proofs WHERE id <> $2 AND lower(trim(provider_reference)) = $1 ' +
        'UNION ALL ' +
        'SELECT 1 FROM finance_transactions WHERE lower(trim(reference)) = $1' +
      ') AS duplicate',
      [normalizedReference, proofId]
    );
    if (duplicate.rows[0]?.duplicate) throw new Error('DUPLICATE_PAYMENT_REFERENCE');
  }

  if (input.decision === 'rejected') {
    const finalized = await finalizeTuitionProofReview(client, {
      proofId,
      reviewerId,
      decision: 'rejected',
      reviewNote,
    });
    if (!finalized) throw new Error('TUITION_PROOF_REVIEW_CONFLICT');
    await appendTuitionPaymentAuditEvent(client, {
      id: randomUUID(),
      actorId: reviewerId,
      action: 'proof_rejected',
      entityType: 'proof',
      entityId: proofId,
      relatedProofId: proofId,
      metadata: { note: reviewNote },
    });
    const response = { status: 'rejected', proofId };
    await completeFinanceIdempotency(client, operationKey, response);
    return { status: 'rejected', proofId };
  }

  const approvedReceiptYear = receiptYear;
  if (approvedReceiptYear === null) throw new Error('A receipt year is required for approval.');
  const paidAt = toIso(proof.paid_at, 'proof paid_at');
  const paidAtReceiptYear = String(new Date(paidAt).getUTCFullYear());
  if (approvedReceiptYear !== paidAtReceiptYear) throw new Error('TUITION_RECEIPT_YEAR_MISMATCH');
  const amountCents = parseEtbCents(proof.amount);
  if (amountCents <= 0n) throw new Error('TUITION_PAYMENT_AMOUNT_MUST_BE_POSITIVE');
  if (amountCents > BigInt(Number.MAX_SAFE_INTEGER) || Number(formatEtbCents(amountCents)).toFixed(2) !== formatEtbCents(amountCents)) {
    // FinanceTransaction currently carries ETB as a JavaScript number. Reject
    // values that cannot survive that conversion without changing a cent.
    throw new Error('TUITION_AMOUNT_EXCEEDS_SAFE_LEDGER_PRECISION');
  }

  const chargesResult = await client.query<LockedCharge>(
    'SELECT id, student_id, billing_period, amount_due::text AS amount_due, status ' +
      'FROM tuition_charges WHERE student_id = $1 AND billing_period = $2 ' +
      'ORDER BY id FOR UPDATE',
    [proof.student_id, proof.billing_period]
  );
  if (chargesResult.rows.length !== 1) throw new Error('TUITION_MONTHLY_CHARGE_NOT_FOUND');
  const charge = chargesResult.rows[0];
  if (charge.student_id !== proof.student_id || charge.billing_period !== proof.billing_period) {
    throw new Error('TUITION_CHARGE_STUDENT_MONTH_MISMATCH');
  }
  if (charge.status !== 'open') throw new Error('TUITION_CHARGE_NOT_OPEN');

  const paidResult = await client.query<{ allocated: string }>(
    'SELECT COALESCE(SUM(a.allocated_amount), 0)::text AS allocated ' +
      'FROM tuition_payment_allocations a ' +
      'JOIN tuition_payments p ON p.id = a.payment_id ' +
      'WHERE a.charge_id = $1 AND p.status = \'posted\'',
    [charge.id]
  );
  const adjustmentResult = await client.query<{ adjustment_count: number }>(
    'SELECT COUNT(*)::int AS adjustment_count FROM tuition_adjustments WHERE charge_id = $1',
    [charge.id]
  );
  if ((adjustmentResult.rows[0]?.adjustment_count ?? 0) > 0) {
    throw new Error('TUITION_CHARGE_ADJUSTMENT_POLICY_REQUIRED');
  }
  const dueCents = parseEtbCents(charge.amount_due);
  const alreadyPaidCents = parseEtbCents(paidResult.rows[0]?.allocated ?? '0');
  if (alreadyPaidCents !== 0n || amountCents !== dueCents) {
    throw new Error('CURRENT_TUITION_POLICY_REQUIRES_FULL_MONTHLY_CHARGE');
  }

  const receiptSequence = await allocateFinanceReceiptSequence(client, 'ALF-TUI:' + approvedReceiptYear);
  const receiptNumber = 'ALF-TUI-' + approvedReceiptYear + '-' + receiptSequence.padStart(6, '0');
  const paymentId = randomUUID();
  const amount = formatEtbCents(amountCents);
  const paymentMethod = proof.payment_method;

  await client.query(
    'INSERT INTO tuition_payments ' +
      '(id, student_id, amount, currency, payment_method, provider, provider_reference, ' +
      'receipt_number, paid_at, status, idempotency_key, received_by) ' +
      'VALUES ($1,$2,$3,\'ETB\',$4,$5,$6,$7,$8,\'posted\',$9,$10)',
    [
      paymentId, proof.student_id, amount, paymentMethod, proof.provider,
      providerReference, receiptNumber, paidAt, operationKey, reviewerId,
    ]
  );

  await client.query(
    'INSERT INTO tuition_payment_allocations ' +
      '(id, payment_id, charge_id, student_id, allocated_amount, created_by) ' +
      'VALUES ($1,$2,$3,$4,$5,$6)',
    [randomUUID(), paymentId, charge.id, proof.student_id, amount, reviewerId]
  );
  await client.query(
    'UPDATE tuition_charges SET status = \'paid\' WHERE id = $1',
    [charge.id]
  );

  const ledger: FinanceTransaction = {
    id: paymentId,
    type: 'income',
    category: 'Student tuition',
    amount_etb: Number(amount),
    description: 'Tuition payment ' + receiptNumber,
    payment_method: paymentMethod,
    // Keep the canonical source-to-ledger key stable. The provider reference
    // remains on tuition_payments.provider_reference for duplicate checks/audit.
    reference: `TUITION:${paymentId}`,
    occurred_at: paidAt,
    created_by: reviewerId,
    created_at: new Date().toISOString(),
  };
  await insertOrVerifyFinanceTransaction(client, ledger);

  const finalized = await finalizeTuitionProofReview(client, {
    proofId,
    reviewerId,
    decision: 'approved',
    paymentId,
    reviewNote,
  });
  if (!finalized) throw new Error('TUITION_PROOF_REVIEW_CONFLICT');

  await appendTuitionPaymentAuditEvent(client, {
    id: randomUUID(),
    actorId: reviewerId,
    action: 'payment_posted',
    entityType: 'payment',
    entityId: paymentId,
    relatedPaymentId: paymentId,
    relatedProofId: proofId,
    metadata: { receiptNumber, amount, currency: 'ETB', studentId: proof.student_id, billingPeriod: proof.billing_period },
  });
  await appendTuitionPaymentAuditEvent(client, {
    id: randomUUID(),
    actorId: reviewerId,
    action: 'proof_approved',
    entityType: 'proof',
    entityId: proofId,
    relatedPaymentId: paymentId,
    relatedProofId: proofId,
    metadata: { receiptNumber, amount, currency: 'ETB', billingPeriod: proof.billing_period },
  });

  const response = { status: 'approved', proofId, paymentId, receiptNumber, amount };
  await completeFinanceIdempotency(client, operationKey, response);
  return { status: 'approved', proofId, paymentId, receiptNumber, amount };
}
