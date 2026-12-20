import assert from 'node:assert/strict';
import test from 'node:test';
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

test('accepts an identical retry after review metadata changes', () => {
  assert.equal(sameExamPaymentIdentity(stored, {
    ...payment, status: 'approved', reviewed_by: 'reviewer-1',
    reviewed_at: '2026-12-20T11:00:00.000Z',
  }), true);
});

const changedFields: Array<[keyof StudyExamPayment, string | number]> = [
  ['user_id', 'user-2'],
  ['full_name', 'Different name'],
  ['phone', '0922000000'],
  ['transaction_ref', 'TX-200'],
  ['amount', 251],
  ['created_at', '2026-12-20T10:01:00.000Z'],
];

for (const [field, value] of changedFields) {
  test(`rejects a changed immutable ${field}`, () => {
    assert.equal(sameExamPaymentIdentity(stored, {
      ...payment, [field]: value,
    }), false);
  });
}

test('rejects non-finite, negative, and sub-cent amounts', () => {
  assert.equal(sameExamPaymentIdentity(stored, { ...payment, amount: Number.NaN }), false);
  assert.equal(sameExamPaymentIdentity(stored, { ...payment, amount: -1 }), false);
  assert.equal(sameExamPaymentIdentity(stored, { ...payment, amount: 250.001 }), false);
});
