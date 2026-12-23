import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateProtectedPayrollAmounts, normalizeApprovedCommissionAdjustments } from './payrollCalculation.ts';

test('deductions are taken from commission before touching no base salary', () => {
  const result = calculateProtectedPayrollAmounts({
    base: 5000, bonuses: 200, registrationCommission: 300,
    performanceCommission: 100, requestedDeductions: 250,
  });
  assert.deepEqual(result, {
    registration_commission: 300,
    performance_commission: 100,
    requested_deductions: 250,
    commission_deductions: 250,
    outstanding_deductions: 0,
    deductions: 250,
    net: 5350,
  });
});

test('excess deductions remain outstanding when commission is insufficient', () => {
  const result = calculateProtectedPayrollAmounts({
    base: 5000, bonuses: 0, registrationCommission: 100,
    performanceCommission: 50, requestedDeductions: 300,
  });
  assert.equal(result.commission_deductions, 150);
  assert.equal(result.outstanding_deductions, 150);
  assert.equal(result.net, 5000);
  assert.ok(result.net >= 5000);
});

test('without earned commission, deductions never reduce base or bonus', () => {
  const result = calculateProtectedPayrollAmounts({
    base: 5000, bonuses: 125, registrationCommission: 0,
    performanceCommission: 0, requestedDeductions: 900,
  });
  assert.equal(result.deductions, 0);
  assert.equal(result.outstanding_deductions, 900);
  assert.equal(result.net, 5125);
});

test('uses integer cents for precise monetary calculations', () => {
  const result = calculateProtectedPayrollAmounts({
    base: 1000.1, bonuses: 0.2, registrationCommission: 0.3,
    performanceCommission: 0.4, requestedDeductions: 0.1,
  });
  assert.equal(result.net, 1000.9);
});

test('rejects amounts with more than two decimal places instead of silently rounding', () => {
  assert.throws(() => calculateProtectedPayrollAmounts({
    base: 1000.001, bonuses: 0, registrationCommission: 0,
    performanceCommission: 0, requestedDeductions: 0,
  }), /at most two decimal places/);
  assert.throws(() => calculateProtectedPayrollAmounts({
    base: 1000, bonuses: 0, registrationCommission: 0.009,
    performanceCommission: 0, requestedDeductions: 0,
  }), /at most two decimal places/);
});

test('rejects unsafe aggregate totals even when individual inputs are valid', () => {
  assert.throws(() => calculateProtectedPayrollAmounts({
    base: Number.MAX_SAFE_INTEGER / 100, bonuses: Number.MAX_SAFE_INTEGER / 100,
    registrationCommission: 0, performanceCommission: 0, requestedDeductions: 0,
  }), /gross total exceeds safe precision/);
});

test('rejects negative, non-finite, and unsafe money amounts', () => {
  assert.throws(() => calculateProtectedPayrollAmounts({
    base: -1, bonuses: 0, registrationCommission: 0,
    performanceCommission: 0, requestedDeductions: 0,
  }), /Invalid non-negative/);
  assert.throws(() => calculateProtectedPayrollAmounts({
    base: Number.POSITIVE_INFINITY, bonuses: 0, registrationCommission: 0,
    performanceCommission: 0, requestedDeductions: 0,
  }), /Invalid non-negative/);
  assert.throws(() => calculateProtectedPayrollAmounts({
    base: Number.MAX_SAFE_INTEGER, bonuses: 0, registrationCommission: 0,
    performanceCommission: 0, requestedDeductions: 0,
  }), /safe precision/);
});


test('normalizes approved commission adjustments using explicit signed components', () => {
  const result = normalizeApprovedCommissionAdjustments([
    { adjustment_type: 'commission_increase', amount_etb: 50 },
    { adjustment_type: 'commission_decrease', amount_etb: 10 },
    { adjustment_type: 'refund', amount_etb: 5 },
    { adjustment_type: 'accounting', amount_etb: 7, accounting_direction: 'increase' },
    { adjustment_type: 'accounting', amount_etb: 2, accounting_direction: 'decrease' },
  ]);
  assert.deepEqual(result, {
    commission_increases: 50,
    commission_decreases_and_refunds: 15,
    accounting_increases: 7,
    accounting_decreases: 2,
    net_adjustment: 40,
  });
});

test('refuses accounting adjustment without an explicit Finance-approved direction', () => {
  assert.throws(() => normalizeApprovedCommissionAdjustments([
    { adjustment_type: 'accounting', amount_etb: 25 },
  ]), /explicit direction/);
});

test('rejects invalid adjustment amounts and unknown adjustment types', () => {
  assert.throws(() => normalizeApprovedCommissionAdjustments([
    { adjustment_type: 'refund', amount_etb: 0 },
  ]), /greater than zero/);
  assert.throws(() => normalizeApprovedCommissionAdjustments([
    { adjustment_type: 'refund', amount_etb: 1.001 },
  ]), /at most two decimal places/);
  assert.throws(() => normalizeApprovedCommissionAdjustments([
    { adjustment_type: 'other' as 'refund', amount_etb: 1 },
  ]), /Unsupported commission adjustment type/);
});
