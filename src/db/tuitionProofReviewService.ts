import { createHash, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { FinanceTransaction } from '../shared/types.ts';
import { perms } from '../shared/roles.ts';
import { lockSqlAppAccount } from './appAccount.ts';
import { validateTuitionPaymentAllocations, type TuitionAllocationInput } from '../shared/tuitionPaymentValidation.ts';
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
  allocations?: TuitionAllocationInput[];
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
  if (cents < 0n) throw new Error('ETB amount cannot be negative.');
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
  allocations: Array<{ chargeId: string; amount: string }>;
}): string {
  return createHash('sha256').update(JSON.stringify(input), 'utf8').digest('hex');
}

/**
 * Approve or reject a pending proof using the caller's SQL transaction.
 * Approval requires explicit charge allocations and a receipt year. Any charge
 * with existing adjustments is rejected until adjustment accounting semantics
 * are implemented; this avoids silently miscalculating outstanding balances.
 */
export async function reviewTuitionPaymentProof(
  client: PoolClient,
  input: ReviewTuitionPaymentProofInput
): Promise<ReviewTuitionPaymentProofResult> {
  if (!input || typeof input !== 'object') throw new Error('A valid proof review request is required.');
  const proofId = requiredId(input.proofId, 'proof ID');
  const reviewerId = requiredId(input?.reviewerId, 'reviewer ID');
  if (input.decision !== 'approved' && input.decision !== 'rejected') {
    throw new Error('A valid proof review decision is required.');
  }
  if (input.reviewNote != null && typeof input.reviewNote !== 'string') throw new Error('Review note must be text.');
  const reviewNote = input.reviewNote?.trim() || null;
  if (reviewNote && reviewNote.length > 400) throw new Error('Review note is too long.');

  let receiptYear: string | null = null;
  let normalizedAllocations: Array<{ chargeId: string; amount: string }> = [];
  if (input.decision === 'approved') {
    if (typeof input.receiptYear !== 'string' || !/^\d{4}$/.test(input.receiptYear) || Number(input.receiptYear) < 2000) {
      throw new Error('A four-digit receipt year is required for approval.');
    }
    receiptYear = input.receiptYear;
    if (!Array.isArray(input.allocations) || input.allocations.length !== 1) {
      throw new Error('CURRENT_TUITION_POLICY_REQUIRES_ONE_MONTHLY_CHARGE');
    }
    normalizedAllocations = input.allocations.map((item) => {
      if (!item || typeof item !== 'object' || typeof item.amount !== 'string') {
        throw new Error('Each charge allocation must contain a text amount.');
      }
      return {
        chargeId: requiredId(item.chargeId, 'charge ID', 200),
        amount: item.amount,
      };
    });
  } else if (input.allocations && input.allocations.length > 0) {
    throw new Error('Rejected proofs cannot include charge allocations.');
  }

  const sortedForHash = [...normalizedAllocations].sort((a, b) => a.chargeId.localeCompare(b.chargeId));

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
    allocations: sortedForHash,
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

  const normalizedReference = proof.provider_reference?.trim().toLowerCase() || null;
  if (input.decision === 'approved' && normalizedReference) {
    // Serialize approvals using the same normalized transfer reference.
    // Other SQL payment/proof creation paths must use this lock as well.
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

  const validation = validateTuitionPaymentAllocations({
    amount: proof.amount,
    allocations: normalizedAllocations,
  });
  if (!validation.ok) throw new Error('INVALID_TUITION_ALLOCATIONS:' + validation.code);
  if (validation.amountCents > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error('TUITION_AMOUNT_EXCEEDS_SAFE_LEDGER_PRECISION');
  }

  const chargeIds = validation.allocations.map((allocation) => allocation.chargeId).sort();
  const chargesResult = await client.query<LockedCharge>(
    'SELECT id, student_id, amount_due::text AS amount_due, status ' +
      'FROM tuition_charges WHERE id = ANY($1::text[]) ORDER BY id FOR UPDATE',
    [chargeIds]
  );
  const charges = new Map(chargesResult.rows.map((charge) => [charge.id, charge]));
  if (charges.size !== chargeIds.length) throw new Error('TUITION_CHARGE_NOT_FOUND');

  const allocationsForInsert: Array<{ chargeId: string; amountCents: bigint; newPaidCents: bigint; dueCents: bigint }> = [];
  for (const allocation of validation.allocations) {
    const charge = charges.get(allocation.chargeId);
    if (!charge || charge.student_id !== proof.student_id) {
      throw new Error('TUITION_CHARGE_STUDENT_MISMATCH');
    }
    if (charge.status !== 'open') {
      throw new Error('TUITION_CHARGE_NOT_OPEN');
    }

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
    if (alreadyPaidCents !== 0n || allocation.amountCents !== dueCents) {
      throw new Error('CURRENT_TUITION_POLICY_REQUIRES_FULL_MONTHLY_CHARGE');
    }
    const newPaidCents = dueCents;
    allocationsForInsert.push({
      chargeId: charge.id,
      amountCents: allocation.amountCents,
      newPaidCents,
      dueCents,
    });
  }

  const receiptSequence = await allocateFinanceReceiptSequence(client, approvedReceiptYear);
  const receiptNumber = 'ALF-TUI-' + approvedReceiptYear + '-' + receiptSequence.padStart(6, '0');
  const paymentId = randomUUID();
  const paidAt = toIso(proof.paid_at, 'proof paid_at');
  const amount = formatEtbCents(validation.amountCents);
  const paymentMethod = proof.payment_method;

  await client.query(
    'INSERT INTO tuition_payments ' +
      '(id, student_id, amount, currency, payment_method, provider, provider_reference, ' +
      'receipt_number, paid_at, status, idempotency_key, received_by) ' +
      'VALUES ($1,$2,$3,\'ETB\',$4,$5,$6,$7,$8,\'posted\',$9,$10)',
    [
      paymentId, proof.student_id, amount, paymentMethod, proof.provider,
      proof.provider_reference, receiptNumber, paidAt, operationKey, reviewerId,
    ]
  );

  for (const allocation of allocationsForInsert) {
    await client.query(
      'INSERT INTO tuition_payment_allocations ' +
        '(id, payment_id, charge_id, student_id, allocated_amount, created_by) ' +
        'VALUES ($1,$2,$3,$4,$5,$6)',
      [
        randomUUID(), paymentId, allocation.chargeId, proof.student_id,
        formatEtbCents(allocation.amountCents), reviewerId,
      ]
    );
    await client.query(
      'UPDATE tuition_charges SET status = $2 WHERE id = $1',
      [allocation.chargeId, allocation.newPaidCents === allocation.dueCents ? 'paid' : 'partially_paid']
    );
  }

  const now = new Date().toISOString();
  const ledger: FinanceTransaction = {
    id: paymentId,
    type: 'income',
    category: 'Student tuition',
    amount_etb: Number(amount),
    description: 'Tuition payment ' + receiptNumber,
    payment_method: paymentMethod,
    reference: proof.provider_reference ?? receiptNumber,
    occurred_at: paidAt,
    created_by: reviewerId,
    created_at: now,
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
    metadata: { receiptNumber, amount, currency: 'ETB', studentId: proof.student_id },
  });
  await appendTuitionPaymentAuditEvent(client, {
    id: randomUUID(),
    actorId: reviewerId,
    action: 'proof_approved',
    entityType: 'proof',
    entityId: proofId,
    relatedPaymentId: paymentId,
    relatedProofId: proofId,
    metadata: { receiptNumber, amount, currency: 'ETB' },
  });

  const response = { status: 'approved', proofId, paymentId, receiptNumber, amount };
  await completeFinanceIdempotency(client, operationKey, response);
  return { status: 'approved', proofId, paymentId, receiptNumber, amount };
}
