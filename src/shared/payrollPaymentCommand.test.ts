import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPayrollPayCommand } from './payrollPaymentCommand.ts';

const validRun = {
  id: 'payroll-2026-12',
  month: '2026-12',
  status: 'approved',
  lines: [
    { user_id: 'staff-1', base: 1000, bonuses: 50.25, deductions: 0,
      net: 1050.25, paid: false, paid_at: null },
    { user_id: 'staff-2', base: 500, bonuses: 0, deductions: 0,
      net: 500, paid: false },
  ],
};
const key = 'client-key-1234567890';

test('builds a deterministic command with exact integer cents', () => {
  const input = { run: validRun, actorId: 'finance-1', idempotencyKey: key };
  const first = buildPayrollPayCommand(input);
  const second = buildPayrollPayCommand(input);
  assert.deepEqual(first, second);
  assert.equal(first.operationKey, 'payroll-pay:payroll-2026-12');
  assert.equal(first.totalCents, 155025);
  assert.equal(first.lines[0].net_cents, 105025);
  assert.match(first.requestHash, /^[a-f0-9]{64}$/);
});

test('request hash binds the authenticated actor and client idempotency key', () => {
  const base = { run: validRun, actorId: 'finance-1', idempotencyKey: key };
  assert.notEqual(buildPayrollPayCommand(base).requestHash,
    buildPayrollPayCommand({ ...base, actorId: 'admin-2' }).requestHash);
  assert.notEqual(buildPayrollPayCommand(base).requestHash,
    buildPayrollPayCommand({ ...base, idempotencyKey: 'other-key-1234567890' }).requestHash);
});

test('rejects non-approved runs and malformed month or run identity', () => {
  assert.throws(() => buildPayrollPayCommand({ run: { ...validRun, status: 'paid' },
    actorId: 'finance-1', idempotencyKey: key }), /Only an approved/);
  assert.throws(() => buildPayrollPayCommand({ run: { ...validRun, month: '2026-13' },
    actorId: 'finance-1', idempotencyKey: key }), /YYYY-MM/);
  assert.throws(() => buildPayrollPayCommand({ run: { ...validRun, id: ' ' },
    actorId: 'finance-1', idempotencyKey: key }), /Payroll run ID/);
});

test('rejects missing, too-short, and malformed idempotency keys', () => {
  for (const badKey of ['', 'short', 'contains spaces 123', 'a'.repeat(201)]) {
    assert.throws(() => buildPayrollPayCommand({ run: validRun,
      actorId: 'finance-1', idempotencyKey: badKey }), /idempotency key/);
  }
});

test('rejects duplicate payees and already-paid lines', () => {
  assert.throws(() => buildPayrollPayCommand({ run: { ...validRun,
    lines: [validRun.lines[0], { ...validRun.lines[1], user_id: 'staff-1' }] },
    actorId: 'finance-1', idempotencyKey: key }), /only once/);
  assert.throws(() => buildPayrollPayCommand({ run: { ...validRun,
    lines: [{ ...validRun.lines[0], paid: true }] },
    actorId: 'finance-1', idempotencyKey: key }), /already-paid/);
});

test('rejects negative, non-finite, over-precision, and unreconciled money', () => {
  const invalid = [
    { ...validRun.lines[0], base: -1 },
    { ...validRun.lines[0], net: Number.NaN },
    { ...validRun.lines[0], bonuses: 0.001 },
    { ...validRun.lines[0], net: 1039.99 },
  ];
  for (const line of invalid) {
    assert.throws(() => buildPayrollPayCommand({ run: { ...validRun, lines: [line] },
      actorId: 'finance-1', idempotencyKey: key }));
  }
});

test('allows a zero-total approved run without inventing a ledger amount', () => {
  const command = buildPayrollPayCommand({ run: { ...validRun,
    lines: [{ user_id: 'staff-zero', base: 0, bonuses: 0, deductions: 0,
      net: 0, paid: false }] }, actorId: 'finance-1', idempotencyKey: key });
  assert.equal(command.totalCents, 0);
});

test('rejects an empty payroll run and unsafe intermediate line totals', () => {
  assert.throws(() => buildPayrollPayCommand({ run: { ...validRun, lines: [] },
    actorId: 'finance-1', idempotencyKey: key }), /At least one payroll line/);
  assert.throws(() => buildPayrollPayCommand({ run: { ...validRun, lines: [{
    user_id: 'staff-overflow', base: Number.MAX_SAFE_INTEGER / 100,
    bonuses: Number.MAX_SAFE_INTEGER / 100,
    registration_commission: Number.MAX_SAFE_INTEGER / 100,
    performance_commission: 0,
    commission_deductions: Number.MAX_SAFE_INTEGER / 100,
    deductions: Number.MAX_SAFE_INTEGER / 100,
    net: Number.MAX_SAFE_INTEGER / 100, paid: false,
  }] }, actorId: 'finance-1', idempotencyKey: key }), /reconcile|safe/);
});

test('includes registration and performance commission in payable gross without reducing base salary', () => {
  const run = { ...validRun, lines: [{
    user_id: 'staff-commission', base: 1000, bonuses: 20,
    registration_commission: 100, performance_commission: 50,
    commission_deductions: 30, requested_deductions: 45,
    outstanding_deductions: 15, deductions: 30,
    net: 1140, paid: false,
  }] };
  const command = buildPayrollPayCommand({ run, actorId: 'finance-1', idempotencyKey: key });
  assert.equal(command.totalCents, 114000);
  assert.deepEqual(command.lines[0], {
    user_id: 'staff-commission', base_cents: 100000, bonuses_cents: 2000,
    registration_commission_cents: 10000, performance_commission_cents: 5000,
    deductions_cents: 3000, net_cents: 114000,
  });
});


test('rejects legacy deductions when no verified commission balance is present', () => {
  const legacyLine = { user_id: 'staff-legacy', base: 1000, bonuses: 0,
    deductions: 10, net: 990, paid: false };
  assert.throws(() => buildPayrollPayCommand({ run: { ...validRun, lines: [legacyLine] },
    actorId: 'finance-1', idempotencyKey: key }), /legacy deductions with no verified commission balance/);
});

test('rejects commission deductions greater than earned commission', () => {
  const run = { ...validRun, lines: [{
    user_id: 'staff-commission', base: 1000, bonuses: 0,
    registration_commission: 10, performance_commission: 5,
    commission_deductions: 16, deductions: 16, net: 999, paid: false,
  }] };
  assert.throws(() => buildPayrollPayCommand({ run, actorId: 'finance-1', idempotencyKey: key }),
    /reconcile/);
});
