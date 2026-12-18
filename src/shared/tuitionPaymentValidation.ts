export interface TuitionAllocationInput {
  chargeId: string;
  amount: string;
}

export interface TuitionPaymentAllocationRequest {
  amount: string;
  allocations: TuitionAllocationInput[];
}

export type TuitionAllocationValidation =
  | { ok: true; amountCents: bigint; allocations: Array<{ chargeId: string; amountCents: bigint }> }
  | { ok: false; code: 'invalid_request' | 'invalid_amount' | 'invalid_allocations' | 'duplicate_charge' | 'allocation_total_mismatch'; message: string };

function parsePositiveEtbCents(value: unknown): bigint | null {
  // Accept canonical decimal strings only; avoid JS floating-point currency math.
  if (typeof value !== 'string' || !/^(?:0|[1-9][0-9]{0,15})(?:\.[0-9]{1,2})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  const cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  return cents > 0n ? cents : null;
}

/**
 * Pure validation at the untrusted request boundary.
 * Database row locks must still re-check each charge's live outstanding balance.
 */
export function validateTuitionPaymentAllocations(
  input: unknown
): TuitionAllocationValidation {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, code: 'invalid_request', message: 'A valid payment request object is required.' };
  }

  const request = input as Record<string, unknown>;
  const amountCents = parsePositiveEtbCents(request.amount);
  if (amountCents === null) {
    return { ok: false, code: 'invalid_amount', message: 'Payment amount must be a positive ETB decimal with at most two fraction digits.' };
  }
  if (!Array.isArray(request.allocations) || request.allocations.length === 0 || request.allocations.length > 100) {
    return { ok: false, code: 'invalid_allocations', message: 'At least one and no more than 100 charge allocations are required.' };
  }

  const seen = new Set<string>();
  const allocations: Array<{ chargeId: string; amountCents: bigint }> = [];
  let allocatedCents = 0n;

  for (const candidate of request.allocations) {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
      return { ok: false, code: 'invalid_allocations', message: 'Each allocation must be a valid object.' };
    }
    const allocation = candidate as Record<string, unknown>;
    if (typeof allocation.chargeId !== 'string'
      || allocation.chargeId.trim() !== allocation.chargeId
      || allocation.chargeId.length === 0 || allocation.chargeId.length > 200
      || typeof allocation.amount !== 'string') {
      return { ok: false, code: 'invalid_allocations', message: 'Each allocation requires a valid charge ID and decimal amount.' };
    }
    if (seen.has(allocation.chargeId)) {
      return { ok: false, code: 'duplicate_charge', message: 'A charge may appear only once in a payment allocation.' };
    }
    seen.add(allocation.chargeId);

    const cents = parsePositiveEtbCents(allocation.amount);
    if (cents === null) {
      return { ok: false, code: 'invalid_allocations', message: 'Every allocation must be a positive ETB decimal with at most two fraction digits.' };
    }
    allocatedCents += cents;
    allocations.push({ chargeId: allocation.chargeId, amountCents: cents });
  }

  if (allocatedCents !== amountCents) {
    return { ok: false, code: 'allocation_total_mismatch', message: 'The sum of charge allocations must exactly equal the payment amount.' };
  }

  return { ok: true, amountCents, allocations };
}
