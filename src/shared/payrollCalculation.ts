export interface PayrollProtectedBaseInput {
  base: number;
  bonuses: number;
  registrationCommission: number;
  performanceCommission: number;
  requestedDeductions: number;
}

export interface PayrollProtectedBaseResult {
  registration_commission: number;
  performance_commission: number;
  requested_deductions: number;
  commission_deductions: number;
  outstanding_deductions: number;
  deductions: number;
  net: number;
}

function toCents(value: number, field: string): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`Invalid non-negative payroll amount: ${field}`);
  }
  const scaled = value * 100;
  const cents = Math.round(scaled);
  if (!Number.isFinite(scaled) || !Number.isSafeInteger(cents)) {
    throw new Error(`Payroll amount exceeds safe precision: ${field}`);
  }
  if (Math.abs(scaled - cents) > 1e-7) {
    throw new Error(`Payroll amount must have at most two decimal places: ${field}`);
  }
  return cents;
}

function fromCents(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error('Payroll arithmetic exceeds safe precision');
  }
  return value / 100;
}

/**
 * Protects base salary: deductions can only consume earned commission.
 * Any excess remains outstanding for Finance review; it is never taken from base salary.
 */
export function calculateProtectedPayrollAmounts(
  input: PayrollProtectedBaseInput
): PayrollProtectedBaseResult {
  const base = toCents(input.base, 'base');
  const bonuses = toCents(input.bonuses, 'bonuses');
  const registrationCommission = toCents(input.registrationCommission, 'registrationCommission');
  const performanceCommission = toCents(input.performanceCommission, 'performanceCommission');
  const requestedDeductions = toCents(input.requestedDeductions, 'requestedDeductions');

  const commissionTotal = registrationCommission + performanceCommission;
  if (!Number.isSafeInteger(commissionTotal)) {
    throw new Error('Payroll commission total exceeds safe precision');
  }
  const grossTotal = base + bonuses + commissionTotal;
  if (!Number.isSafeInteger(grossTotal)) {
    throw new Error('Payroll gross total exceeds safe precision');
  }
  const commissionDeductions = Math.min(requestedDeductions, commissionTotal);
  const outstandingDeductions = requestedDeductions - commissionDeductions;
  const net = grossTotal - commissionDeductions;
  if (!Number.isSafeInteger(net) || net < 0) {
    throw new Error('Payroll net total exceeds safe precision');
  }

  return {
    registration_commission: fromCents(registrationCommission),
    performance_commission: fromCents(performanceCommission),
    requested_deductions: fromCents(requestedDeductions),
    commission_deductions: fromCents(commissionDeductions),
    outstanding_deductions: fromCents(outstandingDeductions),
    deductions: fromCents(commissionDeductions),
    net: fromCents(net),
  };
}


export type CommissionAccountingDirection = 'increase' | 'decrease';

export interface ApprovedCommissionAdjustmentInput {
  adjustment_type: 'commission_increase' | 'commission_decrease' | 'refund' | 'accounting';
  amount_etb: number;
  /** Required for accounting corrections; never inferred from a positive amount. */
  accounting_direction?: CommissionAccountingDirection | null;
}

export interface NormalizedCommissionAdjustments {
  commission_increases: number;
  commission_decreases_and_refunds: number;
  accounting_increases: number;
  accounting_decreases: number;
  net_adjustment: number;
}

/**
 * Normalizes approved adjustment rows into explicit signed components.
 * This is a pure calculation primitive only: callers must provide the
 * Finance-approved direction for every accounting correction.
 */
export function normalizeApprovedCommissionAdjustments(
  adjustments: readonly ApprovedCommissionAdjustmentInput[]
): NormalizedCommissionAdjustments {
  let commissionIncreases = 0;
  let commissionDecreasesAndRefunds = 0;
  let accountingIncreases = 0;
  let accountingDecreases = 0;

  for (const adjustment of adjustments) {
    const amount = toCents(adjustment.amount_etb, 'commission adjustment');
    if (amount === 0) throw new Error('Commission adjustment amount must be greater than zero');
    switch (adjustment.adjustment_type) {
      case 'commission_increase':
        commissionIncreases += amount;
        break;
      case 'commission_decrease':
      case 'refund':
        commissionDecreasesAndRefunds += amount;
        break;
      case 'accounting':
        if (adjustment.accounting_direction === 'increase') accountingIncreases += amount;
        else if (adjustment.accounting_direction === 'decrease') accountingDecreases += amount;
        else throw new Error('Accounting adjustment requires an explicit direction');
        break;
      default:
        throw new Error('Unsupported commission adjustment type');
    }
  }

  const net = commissionIncreases + accountingIncreases -
    commissionDecreasesAndRefunds - accountingDecreases;
  if (![commissionIncreases, commissionDecreasesAndRefunds, accountingIncreases, accountingDecreases, net]
    .every(Number.isSafeInteger)) {
    throw new Error('Commission adjustment aggregate exceeds safe precision');
  }

  return {
    commission_increases: fromCents(commissionIncreases),
    commission_decreases_and_refunds: fromCents(commissionDecreasesAndRefunds),
    accounting_increases: fromCents(accountingIncreases),
    accounting_decreases: fromCents(accountingDecreases),
    net_adjustment: net / 100,
  };
}
