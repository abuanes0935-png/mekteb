import type { PoolClient } from 'pg';

export type TuitionProofStatus = 'pending' | 'approved' | 'rejected';

export interface LockedTuitionPaymentProof {
  id: string;
  student_id: string;
  billing_period: string;
  amount: string;
  currency: string;
  payment_method: 'telebirr' | 'bank';
  provider: string | null;
  provider_reference: string | null;
  paid_at: Date | string;
  private_file_key: string;
  status: TuitionProofStatus;
  review_note: string | null;
  reviewed_by: string | null;
  reviewed_at: Date | string | null;
  payment_id: string | null;
}

/**
 * Read a proof under a row lock. Call only inside withSqlTransaction and use
 * the same client for every subsequent payment, ledger, audit, and proof write.
 * A missing proof returns null; a non-pending proof is returned so the caller
 * can distinguish a stale review from a missing record.
 */
export async function lockTuitionPaymentProof(
  client: PoolClient,
  proofId: string
): Promise<LockedTuitionPaymentProof | null> {
  if (typeof proofId !== 'string' || !proofId.trim() || proofId.length > 128) {
    throw new Error('A valid tuition payment proof ID is required.');
  }

  const result = await client.query<LockedTuitionPaymentProof>(
    `SELECT id, student_id, billing_period, amount::text AS amount, currency, payment_method,
            provider, provider_reference, paid_at, private_file_key, status,
            review_note, reviewed_by, reviewed_at, payment_id
       FROM tuition_payment_proofs
      WHERE id = $1
      FOR UPDATE`,
    [proofId.trim()]
  );

  return result.rows[0] ?? null;
}

export interface FinalizeTuitionProofReviewInput {
  proofId: string;
  reviewerId: string;
  decision: 'approved' | 'rejected';
  paymentId?: string | null;
  reviewNote?: string | null;
}

/**
 * Conditionally finalize a previously locked pending proof.
 * Approval must provide its payment ID; rejection must not provide one.
 * The caller owns the transaction and must append the audit event before commit.
 */
export async function finalizeTuitionProofReview(
  client: PoolClient,
  input: FinalizeTuitionProofReviewInput
): Promise<boolean> {
  const proofId = input.proofId?.trim();
  const reviewerId = input.reviewerId?.trim();
  const paymentId = input.paymentId?.trim() || null;
  const reviewNote = input.reviewNote?.trim() || null;

  if (!proofId || proofId.length > 128) {
    throw new Error('A valid tuition payment proof ID is required.');
  }
  if (!reviewerId || reviewerId.length > 128) {
    throw new Error('A valid reviewer ID is required.');
  }
  if (input.decision === 'approved' && !paymentId) {
    throw new Error('An approved proof must be linked to its payment.');
  }
  if (input.decision === 'rejected' && paymentId) {
    throw new Error('A rejected proof cannot be linked to a payment.');
  }

  const result = await client.query<{ id: string }>(
    `UPDATE tuition_payment_proofs
        SET status = $2,
            reviewed_by = $3,
            reviewed_at = now(),
            review_note = $4,
            payment_id = $5
      WHERE id = $1
        AND status = 'pending'
        AND reviewed_by IS NULL
        AND reviewed_at IS NULL
        AND payment_id IS NULL
      RETURNING id`,
    [proofId, input.decision, reviewerId, reviewNote, paymentId]
  );

  return result.rowCount === 1 && result.rows[0]?.id === proofId;
}
