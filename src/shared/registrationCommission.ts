export type RegistrationCommissionMethod = 'fixed' | 'percentage';

export interface RegistrationCommissionRule {
  enabled: boolean;
  eligible_roles: Array<'operator' | 'supervisor'>;
  method: RegistrationCommissionMethod;
  amount_or_rate: number;
}

export interface RegistrationCommissionContributor {
  staff_id: string;
  role: 'operator' | 'supervisor';
  employment_start_date: string;
  allocation_percent: number;
}

export interface RegistrationCommissionInput {
  /** Only a distinct new-enrollment event can qualify; monthly tuition is excluded. */
  event_type: 'new_enrollment';
  student_id: string;
  payment_id: string;
  payment_amount_etb: number;
  payment_status: 'verified_paid' | 'pending' | 'rejected' | 'refunded';
  event_date: string;
  rule: RegistrationCommissionRule;
  contributors: RegistrationCommissionContributor[];
}

export interface RegistrationCommissionAllocation {
  idempotency_key: string;
  staff_id: string;
  role: 'operator' | 'supervisor';
  allocation_percent: number;
  commission_amount_etb: number;
  basis_paid_amount_etb: number;
}

function moneyCents(value: number, field: string): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`Invalid non-negative commission amount: ${field}`);
  }
  const cents = Math.round(value * 100);
  if (!Number.isSafeInteger(cents)) throw new Error(`Commission amount exceeds safe precision: ${field}`);
  return cents;
}

function validDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value)
    && !Number.isNaN(Date.parse(value + 'T00:00:00.000Z'))
    && new Date(value + 'T00:00:00.000Z').toISOString().slice(0, 10) === value;
}

/**
 * Calculates registration commission only from a verified paid enrollment event.
 * No service waiting period is applied: role authorization and contribution date
 * are checked against employment start. Allocation percentages must total 100%.
 */
export function calculateRegistrationCommission(
  input: RegistrationCommissionInput
): RegistrationCommissionAllocation[] {
  if (input.event_type !== 'new_enrollment') {
    throw new Error('Only a new enrollment event can qualify for registration commission');
  }
  if (!input.student_id.trim() || !input.payment_id.trim()) {
    throw new Error('Student and payment event IDs are required');
  }
  if (input.payment_status !== 'verified_paid') {
    throw new Error('Commission requires a verified paid enrollment event');
  }
  if (!validDate(input.event_date)) throw new Error('Commission event date is invalid');
  const paidCents = moneyCents(input.payment_amount_etb, 'payment_amount_etb');
  if (paidCents <= 0) throw new Error('Verified paid amount must be greater than zero');
  if (!input.rule.enabled) return [];
  if (!['fixed', 'percentage'].includes(input.rule.method)) {
    throw new Error('Commission method is invalid');
  }
  const configured = moneyCents(input.rule.amount_or_rate, 'amount_or_rate');
  if (input.rule.method === 'percentage' && configured > 10000) {
    throw new Error('Commission percentage cannot exceed 100%');
  }
  if (!Array.isArray(input.rule.eligible_roles) || input.rule.eligible_roles.length === 0) {
    throw new Error('At least one eligible role must be configured');
  }
  if (!Array.isArray(input.contributors) || input.contributors.length === 0) {
    throw new Error('At least one verified contributor is required');
  }
  const seen = new Set<string>();
  let allocationTotal = 0;
  for (const contributor of input.contributors) {
    if (!contributor.staff_id.trim() || seen.has(contributor.staff_id)) {
      throw new Error('Contributor IDs must be non-empty and unique');
    }
    seen.add(contributor.staff_id);
    if (!input.rule.eligible_roles.includes(contributor.role)) {
      throw new Error('Contributor role is not eligible for this commission rule');
    }
    if (!validDate(contributor.employment_start_date)
      || contributor.employment_start_date > input.event_date) {
      throw new Error('Contributor was not employed on the commission event date');
    }
    if (!Number.isInteger(contributor.allocation_percent)
      || contributor.allocation_percent <= 0 || contributor.allocation_percent > 100) {
      throw new Error('Contributor allocation must be a whole percentage from 1 to 100');
    }
    allocationTotal += contributor.allocation_percent;
  }
  if (allocationTotal !== 100) throw new Error('Contributor allocations must total exactly 100%');

  const totalCommissionCents = input.rule.method === 'fixed'
    ? configured
    : Math.round((paidCents * configured) / 10000);
  if (totalCommissionCents <= 0) return [];
  const result: RegistrationCommissionAllocation[] = [];
  let allocatedCents = 0;
  input.contributors.forEach((contributor, index) => {
    const shareCents = index === input.contributors.length - 1
      ? totalCommissionCents - allocatedCents
      : Math.floor((totalCommissionCents * contributor.allocation_percent) / 100);
    allocatedCents += shareCents;
    result.push({
      idempotency_key: `registration:${input.student_id}:${input.payment_id}:${contributor.staff_id}`,
      staff_id: contributor.staff_id,
      role: contributor.role,
      allocation_percent: contributor.allocation_percent,
      commission_amount_etb: shareCents / 100,
      basis_paid_amount_etb: paidCents / 100,
    });
  });
  return result;
}
