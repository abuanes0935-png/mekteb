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
