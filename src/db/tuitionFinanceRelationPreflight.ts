export interface TuitionFinanceSnapshot {
  studentIds: ReadonlySet<string>;
  charges: readonly unknown[];
  payments: readonly unknown[];
  allocations: readonly unknown[];
  proofs: readonly unknown[];
  adjustments: readonly unknown[];
}

export interface TuitionFinanceCheck {
  name: string;
  rows: number;
  invalidRows: number;
  duplicateIds: number;
  missingStudentLinks: number;
  missingPaymentLinks: number;
  missingChargeLinks: number;
  crossStudentMismatches: number;
}

export interface TuitionFinancePreflight {
  checks: TuitionFinanceCheck[];
  totals: Omit<TuitionFinanceCheck, 'name'>;
  safeToApply: boolean;
}

type Row = Record<string, unknown>;

function record(value: unknown): value is Row {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 &&
    value.length <= 256 && value.trim() === value;
}

function indexRows(rows: readonly unknown[], idField: string): {
  byId: Map<string, Row>;
  invalidRows: number;
  duplicateIds: number;
} {
  const byId = new Map<string, Row>();
  let invalidRows = 0;
  let duplicateIds = 0;
  for (const value of rows) {
    if (!record(value) || !validId(value[idField])) {
      invalidRows++;
      continue;
    }
    const id = value[idField] as string;
    if (byId.has(id)) {
      duplicateIds++;
      continue;
    }
    byId.set(id, value);
  }
  return { byId, invalidRows, duplicateIds };
}

/**
 * Read-only, privacy-minimal integrity check for normalized tuition rows.
 * Only counts are returned; no names, phone numbers, references or IDs escape.
 */
export function inspectTuitionFinanceRelations(
  snapshot: TuitionFinanceSnapshot,
): TuitionFinancePreflight {
  const charges = indexRows(snapshot.charges, 'id');
  const payments = indexRows(snapshot.payments, 'id');
  const allocations = indexRows(snapshot.allocations, 'id');
  const proofs = indexRows(snapshot.proofs, 'id');
  const adjustments = indexRows(snapshot.adjustments, 'id');
  const chargeCheck: TuitionFinanceCheck = {
    name: 'charges', rows: snapshot.charges.length, invalidRows: charges.invalidRows,
    duplicateIds: charges.duplicateIds, missingStudentLinks: 0,
    missingPaymentLinks: 0, missingChargeLinks: 0, crossStudentMismatches: 0,
  };
  const paymentCheck: TuitionFinanceCheck = {
    name: 'payments', rows: snapshot.payments.length, invalidRows: payments.invalidRows,
    duplicateIds: payments.duplicateIds, missingStudentLinks: 0,
    missingPaymentLinks: 0, missingChargeLinks: 0, crossStudentMismatches: 0,
  };
  const allocationCheck: TuitionFinanceCheck = {
    name: 'allocations', rows: snapshot.allocations.length, invalidRows: allocations.invalidRows,
    duplicateIds: allocations.duplicateIds, missingStudentLinks: 0,
    missingPaymentLinks: 0, missingChargeLinks: 0, crossStudentMismatches: 0,
  };
  const proofCheck: TuitionFinanceCheck = {
    name: 'proofs', rows: snapshot.proofs.length, invalidRows: proofs.invalidRows,
    duplicateIds: proofs.duplicateIds, missingStudentLinks: 0,
    missingPaymentLinks: 0, missingChargeLinks: 0, crossStudentMismatches: 0,
  };
  const adjustmentCheck: TuitionFinanceCheck = {
    name: 'adjustments', rows: snapshot.adjustments.length, invalidRows: adjustments.invalidRows,
    duplicateIds: adjustments.duplicateIds, missingStudentLinks: 0,
    missingPaymentLinks: 0, missingChargeLinks: 0, crossStudentMismatches: 0,
  };

  for (const row of charges.byId.values()) {
    if (!validId(row.student_id) || !snapshot.studentIds.has(row.student_id)) chargeCheck.missingStudentLinks++;
  }
  for (const row of payments.byId.values()) {
    if (!validId(row.student_id) || !snapshot.studentIds.has(row.student_id)) paymentCheck.missingStudentLinks++;
  }
  for (const value of allocations.byId.values()) {
    const paymentId = value.payment_id;
    const chargeId = value.charge_id;
    const studentId = value.student_id;
    if (!validId(paymentId) || !validId(chargeId) || !validId(studentId)) {
      allocationCheck.invalidRows++;
      continue;
    }
    const payment = payments.byId.get(paymentId);
    const charge = charges.byId.get(chargeId);
    if (!payment) allocationCheck.missingPaymentLinks++;
    if (!charge) allocationCheck.missingChargeLinks++;
    if (payment && payment.student_id !== studentId) allocationCheck.crossStudentMismatches++;
    if (charge && charge.student_id !== studentId) allocationCheck.crossStudentMismatches++;
    if (!snapshot.studentIds.has(studentId)) allocationCheck.missingStudentLinks++;
  }
  for (const row of proofs.byId.values()) {
    const validProofState =
      (row.status === 'pending' && row.reviewed_by == null && row.reviewed_at == null && row.payment_id == null) ||
      (row.status === 'approved' && validId(row.reviewed_by) && row.reviewed_at != null && validId(row.payment_id)) ||
      (row.status === 'rejected' && validId(row.reviewed_by) && row.reviewed_at != null && row.payment_id == null);
    if (!validProofState) proofCheck.invalidRows++;
    if (!validId(row.student_id) || !snapshot.studentIds.has(row.student_id)) {
      proofCheck.missingStudentLinks++;
    }
    if (row.payment_id != null) {
      if (!validId(row.payment_id)) proofCheck.invalidRows++;
      else {
        const payment = payments.byId.get(row.payment_id);
        if (!payment) proofCheck.missingPaymentLinks++;
        else if (payment.student_id !== row.student_id) proofCheck.crossStudentMismatches++;
      }
    }
  }
  for (const row of adjustments.byId.values()) {
    if (!validId(row.student_id) || !snapshot.studentIds.has(row.student_id)) {
      adjustmentCheck.missingStudentLinks++;
    }
    if (!validId(row.charge_id)) adjustmentCheck.invalidRows++;
    else {
      const charge = charges.byId.get(row.charge_id);
      if (!charge) adjustmentCheck.missingChargeLinks++;
      else if (charge.student_id !== row.student_id) adjustmentCheck.crossStudentMismatches++;
    }
  }

  const checks = [chargeCheck, paymentCheck, allocationCheck, proofCheck, adjustmentCheck];
  const totals = checks.reduce((sum, item) => ({
    rows: sum.rows + item.rows,
    invalidRows: sum.invalidRows + item.invalidRows,
    duplicateIds: sum.duplicateIds + item.duplicateIds,
    missingStudentLinks: sum.missingStudentLinks + item.missingStudentLinks,
    missingPaymentLinks: sum.missingPaymentLinks + item.missingPaymentLinks,
    missingChargeLinks: sum.missingChargeLinks + item.missingChargeLinks,
    crossStudentMismatches: sum.crossStudentMismatches + item.crossStudentMismatches,
  }), {
    rows: 0, invalidRows: 0, duplicateIds: 0, missingStudentLinks: 0,
    missingPaymentLinks: 0, missingChargeLinks: 0, crossStudentMismatches: 0,
  });
  return {
    checks, totals,
    safeToApply: totals.invalidRows === 0 && totals.duplicateIds === 0 &&
      totals.missingStudentLinks === 0 && totals.missingPaymentLinks === 0 &&
      totals.missingChargeLinks === 0 && totals.crossStudentMismatches === 0,
  };
}
