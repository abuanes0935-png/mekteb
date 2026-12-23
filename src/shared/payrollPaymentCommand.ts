import { createHash } from 'node:crypto';

export interface PayrollPayCommandLine {
  user_id: string;
  base_cents: number;
  bonuses_cents: number;
  registration_commission_cents: number;
  performance_commission_cents: number;
  deductions_cents: number;
  net_cents: number;
}

export interface PayrollPayCommand {
  operationKey: string;
  requestHash: string;
  runId: string;
  month: string;
  actorId: string;
  idempotencyKey: string;
  totalCents: number;
  lines: PayrollPayCommandLine[];
}

function requireIdentifier(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim() || value.trim() !== value || value.length > 256) {
    throw new Error(`${field} must be a non-empty string of at most 256 characters.`);
  }
  return value;
}

function toCents(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new Error(`${field} must be a finite non-negative amount.`);
  }
  const scaled = value * 100;
  const cents = Math.round(scaled);
  if (!Number.isSafeInteger(cents) || Math.abs(scaled - cents) > 1e-7) {
    throw new Error(`${field} must have at most two decimal places and fit safely in cents.`);
  }
  return cents;
}

/**
 * Validate the server-loaded approved payroll run and produce canonical,
 * deterministic command data. This function performs no I/O or writes.
 */
export function buildPayrollPayCommand(input: {
  run: unknown;
  actorId: unknown;
  idempotencyKey: unknown;
}): PayrollPayCommand {
  const actorId = requireIdentifier(input?.actorId, 'Actor ID');
  const idempotencyKey = input?.idempotencyKey;
  if (typeof idempotencyKey !== 'string' ||
      !/^[A-Za-z0-9_-]{16,200}$/.test(idempotencyKey)) {
    throw new Error('A URL-safe idempotency key of 16 to 200 characters is required.');
  }

  const run = input?.run as Record<string, unknown> | null;
  if (!run || typeof run !== 'object' || Array.isArray(run)) {
    throw new Error('A payroll run is required.');
  }
  const runId = requireIdentifier(run.id, 'Payroll run ID');
  if (typeof run.month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(run.month)) {
    throw new Error('Payroll month must use YYYY-MM format.');
  }
  if (run.status !== 'approved') {
    throw new Error('Only an approved payroll run can be paid.');
  }
  if (!Array.isArray(run.lines) || run.lines.length === 0) throw new Error('At least one payroll line is required.');

  const seenPayees = new Set<string>();
  const lines: PayrollPayCommandLine[] = [];
  let totalCents = 0;
  for (const [index, rawLine] of run.lines.entries()) {
    if (!rawLine || typeof rawLine !== 'object' || Array.isArray(rawLine)) {
      throw new Error(`Payroll line ${index + 1} is malformed.`);
    }
    const line = rawLine as Record<string, unknown>;
    const userId = requireIdentifier(line.user_id, `Payroll line ${index + 1} payee ID`);
    if (seenPayees.has(userId)) throw new Error('A staff member may appear only once in a payroll run.');
    seenPayees.add(userId);
    if (line.paid !== false || (line.paid_at !== undefined && line.paid_at !== null)) {
      throw new Error('An approved payroll run must not contain already-paid lines.');
    }

    const baseCents = toCents(line.base, `Payroll line ${index + 1} base`);
    const bonusesCents = toCents(line.bonuses, `Payroll line ${index + 1} bonuses`);
    // Commission fields are optional for legacy approved runs; absent values are zero.
    const registrationCommissionCents = line.registration_commission === undefined
      ? 0 : toCents(line.registration_commission, `Payroll line ${index + 1} registration commission`);
    const performanceCommissionCents = line.performance_commission === undefined
      ? 0 : toCents(line.performance_commission, `Payroll line ${index + 1} performance commission`);
    const hasCommissionBreakdown = line.registration_commission !== undefined ||
      line.performance_commission !== undefined || line.commission_deductions !== undefined;
    const deductionsValue = line.commission_deductions ?? line.deductions;
    const deductionsCents = toCents(deductionsValue, `Payroll line ${index + 1} deductions`);
    const netCents = toCents(line.net, `Payroll line ${index + 1} net`);
    const grossCents = baseCents + bonusesCents + registrationCommissionCents + performanceCommissionCents;
    const commissionCents = registrationCommissionCents + performanceCommissionCents;
    if (!hasCommissionBreakdown && deductionsCents > 0) {
      throw new Error(`Payroll line ${index + 1} has legacy deductions with no verified commission balance.`);
    }
    if (!Number.isSafeInteger(grossCents) || !Number.isSafeInteger(commissionCents) ||
        hasCommissionBreakdown && deductionsCents > commissionCents ||
        grossCents < deductionsCents || grossCents - deductionsCents !== netCents) {
      throw new Error(`Payroll line ${index + 1} net does not reconcile to base, bonuses, and deductions.`);
    }
    totalCents += netCents;
    if (!Number.isSafeInteger(totalCents)) throw new Error('Payroll total exceeds the safe integer-cent range.');
    lines.push({ user_id: userId, base_cents: baseCents, bonuses_cents: bonusesCents,
      registration_commission_cents: registrationCommissionCents,
      performance_commission_cents: performanceCommissionCents,
      deductions_cents: deductionsCents, net_cents: netCents });
  }

  const operationKey = `payroll-pay:${runId}`;
  const canonicalRequest = JSON.stringify({
    operation: 'payroll-pay',
    runId,
    month: run.month,
    actorId,
    idempotencyKey,
    lines,
  });
  const requestHash = createHash('sha256').update(canonicalRequest, 'utf8').digest('hex');

  return { operationKey, requestHash, runId, month: run.month, actorId,
    idempotencyKey, totalCents, lines };
}
