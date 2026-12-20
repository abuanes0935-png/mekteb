import assert from 'node:assert/strict';
import test from 'node:test';
import { validateTuitionPaymentAllocations } from './tuitionPaymentValidation.ts';

test('accepts exact decimal allocation totals without floating-point arithmetic', () => {
  const result = validateTuitionPaymentAllocations({
    amount: '100.10',
    allocations: [
      { chargeId: 'charge-a', amount: '60.05' },
      { chargeId: 'charge-b', amount: '40.05' },
    ],
  });
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.amountCents, 10010n);
    assert.deepEqual(result.allocations.map((item) => item.amountCents), [6005n, 4005n]);
  }
});

test('rejects zero, negative, exponent, excessive precision and oversized amounts', () => {
  for (const amount of ['0', '-1', '1e2', '1.001', '10000000000000000']) {
    const result = validateTuitionPaymentAllocations({
      amount,
      allocations: [{ chargeId: 'charge-a', amount: '1.00' }],
    });
    assert.equal(result.ok, false, amount);
    if (!result.ok) assert.equal(result.code, 'invalid_amount');
  }
});

test('rejects allocations that do not exactly equal the payment', () => {
  const result = validateTuitionPaymentAllocations({
    amount: '100.00',
    allocations: [{ chargeId: 'charge-a', amount: '99.99' }],
  });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.code, 'allocation_total_mismatch');
});

test('rejects duplicate charge IDs and invalid allocation values', () => {
  const duplicate = validateTuitionPaymentAllocations({
    amount: '20',
    allocations: [
      { chargeId: 'charge-a', amount: '10' },
      { chargeId: 'charge-a', amount: '10' },
    ],
  });
  assert.equal(duplicate.ok, false);
  if (!duplicate.ok) assert.equal(duplicate.code, 'duplicate_charge');

  const invalid = validateTuitionPaymentAllocations({
    amount: '10',
    allocations: [{ chargeId: 'charge-a', amount: '10.001' }],
  });
  assert.equal(invalid.ok, false);
  if (!invalid.ok) assert.equal(invalid.code, 'invalid_allocations');
});

test('requires a bounded non-empty allocation list and valid charge IDs', () => {
  const empty = validateTuitionPaymentAllocations({ amount: '1', allocations: [] });
  assert.equal(empty.ok, false);
  const whitespace = validateTuitionPaymentAllocations({
    amount: '1',
    allocations: [{ chargeId: ' charge-a', amount: '1' }],
  });
  assert.equal(whitespace.ok, false);
});

test('rejects malformed top-level payloads without throwing', () => {
  for (const payload of [null, undefined, [], 'not-an-object', 42]) {
    const result = validateTuitionPaymentAllocations(payload);
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.code, 'invalid_request');
  }
});

test('rejects wrong runtime field types and malformed allocation entries', () => {
  for (const payload of [
    { amount: 10, allocations: [{ chargeId: 'charge-a', amount: '10' }] },
    { amount: '10', allocations: null },
    { amount: '10', allocations: [null] },
    { amount: '10', allocations: ['not-an-object'] },
    { amount: '10', allocations: [{ chargeId: 'charge-a', amount: 10 }] },
  ]) {
    const result = validateTuitionPaymentAllocations(payload);
    assert.equal(result.ok, false);
  }
});
