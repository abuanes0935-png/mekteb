import { describe, expect, it } from 'vitest';
import { sameExamPaymentIdentity } from './examPaymentIdentity.ts';
import type { StudyExamPayment } from './types.ts';

const payment: StudyExamPayment = {
  id: 'exam-pay-1',
  user_id: 'user-1',
  full_name: 'Student One',
  phone: '0911000000',
  transaction_ref: 'TX-100',
  amount: 250,
  status: 'pending',
  reviewer_note: null,
  reviewed_by: null,
  reviewed_at: null,
  created_at: '2026-12-20T10:00:00.000Z',
};

const stored = {
  userId: payment.user_id,
  fullName: payment.full_name,
  phone: payment.phone,
  transactionRef: payment.transaction_ref,
  amount: payment.amount,
  createdAt: payment.created_at,
};

describe('sameExamPaymentIdentity', () => {
  it('accepts an identical retry after review metadata changes', () => {
    expect(sameExamPaymentIdentity(stored, {
      ...payment, status: 'approved', reviewed_by: 'reviewer-1',
      reviewed_at: '2026-12-20T11:00:00.000Z',
    })).toBe(true);
  });

  it.each([
    ['user_id', 'user-2'],
    ['full_name', 'Different name'],
    ['phone', '0922000000'],
    ['transaction_ref', 'TX-200'],
    ['amount', 251],
    ['created_at', '2026-12-20T10:01:00.000Z'],
  ] as const)('rejects a changed immutable %s', (field, value) => {
    expect(sameExamPaymentIdentity(stored, {
      ...payment, [field]: value,
    })).toBe(false);
  });

  it('rejects non-finite, negative, and sub-cent amounts', () => {
    expect(sameExamPaymentIdentity(stored, { ...payment, amount: Number.NaN })).toBe(false);
    expect(sameExamPaymentIdentity(stored, { ...payment, amount: -1 })).toBe(false);
    expect(sameExamPaymentIdentity(stored, { ...payment, amount: 250.001 })).toBe(false);
  });
});
