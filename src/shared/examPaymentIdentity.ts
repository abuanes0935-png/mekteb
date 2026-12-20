import type { StudyExamPayment } from './types.ts';

type StoredExamPaymentIdentity = {
  userId: string;
  fullName: string;
  phone: string;
  transactionRef: string;
  amount: number;
  createdAt: string;
};

function exactMoney(value: number): number | null {
  if (!Number.isFinite(value) || value < 0) return null;
  const cents = Math.round((value + Number.EPSILON) * 100);
  return Math.abs(value * 100 - cents) < 1e-7 ? cents : null;
}

/**
 * An external exam-payment ID is immutable source identity.
 * Review status and reviewer metadata are deliberately excluded.
 */
export function sameExamPaymentIdentity(
  stored: StoredExamPaymentIdentity,
  incoming: StudyExamPayment
): boolean {
  const storedCents = exactMoney(stored.amount);
  const incomingCents = exactMoney(incoming.amount);
  return Boolean(
    incoming.id.trim() &&
    incoming.user_id.trim() &&
    incoming.transaction_ref.trim() &&
    incoming.created_at.trim() &&
    storedCents !== null &&
    incomingCents !== null &&
    stored.userId === incoming.user_id &&
    stored.fullName === incoming.full_name &&
    stored.phone === (incoming.phone || '') &&
    stored.transactionRef === incoming.transaction_ref &&
    storedCents === incomingCents &&
    stored.createdAt === incoming.created_at
  );
}
