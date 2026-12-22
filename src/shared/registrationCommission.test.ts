import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateRegistrationCommission } from './registrationCommission.ts';

const base = {
  event_type: 'new_enrollment' as const,
  student_id: 'student-1',
  payment_id: 'payment-1',
  payment_amount_etb: 1000,
  payment_status: 'verified_paid' as const,
  event_date: '2026-12-22',
  rule: {
    enabled: true,
    eligible_roles: ['operator', 'supervisor'] as Array<'operator' | 'supervisor'>,
    method: 'percentage' as const,
    amount_or_rate: 10,
  },
  contributors: [{
    staff_id: 'staff-1', role: 'operator' as const,
    employment_start_date: '2026-12-22', allocation_percent: 100,
  }],
};

test('allows eligible contributor from employment start date without a waiting period', () => {
  const result = calculateRegistrationCommission(base);
  assert.equal(result.length, 1);
  assert.equal(result[0].commission_amount_etb, 100);
  assert.equal(result[0].allocation_percent, 100);
});

test('percentage is calculated from verified paid amount', () => {
  const result = calculateRegistrationCommission({
    ...base, payment_amount_etb: 250,
  });
  assert.equal(result[0].commission_amount_etb, 25);
  assert.equal(result[0].basis_paid_amount_etb, 250);
});

test('splits the commission across contributors with exact total allocation', () => {
  const result = calculateRegistrationCommission({
    ...base,
    rule: { ...base.rule, method: 'fixed', amount_or_rate: 100 },
    contributors: [
      base.contributors[0],
      { staff_id: 'staff-2', role: 'supervisor' as const, employment_start_date: '2026-01-01', allocation_percent: 30 },
      { staff_id: 'staff-3', role: 'operator' as const, employment_start_date: '2026-02-01', allocation_percent: 20 },
    ].map((x, i) => i === 0 ? { ...x, allocation_percent: 50 } : x),
  });
  assert.deepEqual(result.map((x) => x.commission_amount_etb), [50, 30, 20]);
  assert.equal(result.reduce((sum, x) => sum + x.commission_amount_etb, 0), 100);
});

test('fixed ETB commission is configurable and independent of percentage arithmetic', () => {
  const result = calculateRegistrationCommission({
    ...base,
    rule: { ...base.rule, method: 'fixed', amount_or_rate: 75 },
  });
  assert.equal(result[0].commission_amount_etb, 75);
});

test('does not award commission for pending, rejected, or refunded payments', () => {
  for (const status of ['pending', 'rejected', 'refunded'] as const) {
    assert.throws(() => calculateRegistrationCommission({ ...base, payment_status: status }), /verified paid/);
  }
});

test('rejects allocations that do not total exactly 100 percent', () => {
  assert.throws(() => calculateRegistrationCommission({
    ...base,
    contributors: [
      base.contributors[0],
      { staff_id: 'staff-2', role: 'supervisor' as const, employment_start_date: '2026-01-01', allocation_percent: 25 },
    ],
  }), /total exactly 100/);
});

test('rejects an ineligible role or a contributor not employed at the event date', () => {
  assert.throws(() => calculateRegistrationCommission({
    ...base,
    contributors: [{ ...base.contributors[0], role: 'ustaz' as never }],
  }), /not eligible/);
  assert.throws(() => calculateRegistrationCommission({
    ...base,
    contributors: [{ ...base.contributors[0], employment_start_date: '2026-12-23' }],
  }), /not employed/);
});

test('creates stable idempotency keys per student, payment, and contributor', () => {
  const result = calculateRegistrationCommission(base);
  assert.equal(result[0].idempotency_key, 'registration:student-1:payment-1:staff-1');
});

test('rejects zero paid amount, invalid rate, and duplicate contributors', () => {
  assert.throws(() => calculateRegistrationCommission({ ...base, payment_amount_etb: 0 }), /greater than zero/);
  assert.throws(() => calculateRegistrationCommission({
    ...base, rule: { ...base.rule, amount_or_rate: 101 },
  }), /percentage cannot exceed/);
  assert.throws(() => calculateRegistrationCommission({
    ...base,
    contributors: [base.contributors[0], { ...base.contributors[0], allocation_percent: 0 }],
  }), /unique/);
});


test('rejects recurring monthly tuition as a registration commission event', () => {
  assert.throws(() => calculateRegistrationCommission({
    ...base,
    event_type: 'monthly_tuition' as never,
  }), /Only a new enrollment event/);
});
