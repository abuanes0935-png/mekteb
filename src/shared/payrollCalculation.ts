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
  const cents = Math.round(value * 100);
  if (!Number.isSafeInteger(cents)) {
    throw new Error(`Payroll amount exceeds safe precision: ${field}`);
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
  const commissionDeductions = Math.min(requestedDeductions, commissionTotal);
  const outstandingDeductions = requestedDeductions - commissionDeductions;
  const net = base + bonuses + commissionTotal - commissionDeductions;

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
