import type { StudentTuitionPayment } from './types.ts';

export interface LegacyTuitionPaymentCandidate {
  id: string;
  student_id: string;
  amount_etb: number;
  currency: 'ETB';
  payment_method: StudentTuitionPayment['payment_method'];
  provider: string | null;
  provider_reference: string | null;
  receipt_number: string;
  paid_at: string;
  status: 'posted';
  idempotency_key: string;
  received_by: string;
  created_at: string;
}

export interface TuitionBackfillIssue {
  record_id: string;
  code:
    | 'invalid_id' | 'missing_student_id' | 'invalid_amount' | 'invalid_payment_method'
    | 'invalid_receipt' | 'invalid_paid_at' | 'missing_received_by'
    | 'duplicate_id' | 'duplicate_receipt' | 'duplicate_student_period'
    | 'duplicate_provider_reference' | 'unsafe_amount_precision';
  detail: string;
}

export interface TuitionBackfillPreflightReport {
  source_count: number;
  eligible_count: number;
  blocked_count: number;
  eligible_total_etb: string;
  candidates: LegacyTuitionPaymentCandidate[];
  issues: TuitionBackfillIssue[];
  proof_count_not_mapped: number;
  writes_performed: 0;
}

const METHODS = new Set(['cash', 'telebirr', 'bank', 'other']);

function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !value.trim()) return false;
  return Number.isFinite(Date.parse(value));
}

function amountToCents(value: unknown): bigint | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  const scaled = value * 100;
  if (!Number.isSafeInteger(Math.round(scaled)) || Math.abs(scaled - Math.round(scaled)) > 1e-7) return null;
  return BigInt(Math.round(scaled));
}

/**
 * Deterministic, pure preflight only. It does not connect to a database or write
 * SQL. Records with ambiguous uniqueness or incomplete identity are quarantined.
 * Proof images/review state are intentionally excluded: legacy image_data_url
 * cannot safely become private_file_key without a separately approved storage migration.
 */
export function buildTuitionBackfillPreflight(
  payments: readonly StudentTuitionPayment[],
  proofCount = 0,
): TuitionBackfillPreflightReport {
  const issues: TuitionBackfillIssue[] = [];
  const rows = payments.map((payment) => ({ payment, reasons: [] as TuitionBackfillIssue['code'][] }));
  const add = (index: number, code: TuitionBackfillIssue['code'], detail: string) => {
    rows[index].reasons.push(code);
    issues.push({ record_id: String(rows[index].payment?.id ?? ''), code, detail });
  };

  const counts = <T,>(values: T[]) => {
    const result = new Map<T, number>();
    for (const value of values) result.set(value, (result.get(value) ?? 0) + 1);
    return result;
  };
  const ids = counts(rows.map(({ payment }) => payment?.id));
  const receipts = counts(rows.map(({ payment }) => payment?.receipt_no).filter((v): v is string => typeof v === 'string' && !!v.trim()));
  const studentPeriods = counts(rows.map(({ payment }) => {
    const student = payment?.student_id;
    const period = payment?.covered_month;
    return typeof student === 'string' && typeof period === 'string' ? student + '\\u0000' + period : '';
  }).filter(Boolean));
  const providerRefs = counts(rows.map(({ payment }) => payment?.reference?.trim().toLowerCase()).filter((v): v is string => !!v));

  rows.forEach(({ payment }, index) => {
    if (typeof payment?.id !== 'string' || !payment.id.trim() || payment.id.trim() !== payment.id) add(index, 'invalid_id', 'Payment ID must be a non-empty, trimmed string.');
    else if ((ids.get(payment.id) ?? 0) > 1) add(index, 'duplicate_id', 'The source contains this payment ID more than once.');
    if (typeof payment?.student_id !== 'string' || !payment.student_id.trim()) add(index, 'missing_student_id', 'Student ID is required; names are not used as identity.');
    if (!/^\\d{4}-(0[1-9]|1[0-2])$/.test(payment?.covered_month ?? '')) add(index, 'invalid_paid_at', 'Covered month must use YYYY-MM.');
    const cents = amountToCents(payment?.amount_etb);
    if (cents === null) add(index, 'invalid_amount', 'Amount must be a positive finite ETB value with at most two decimal places.');
    else if (cents > 999999999999999999n) add(index, 'unsafe_amount_precision', 'Amount exceeds the normalized NUMERIC(18,2) range.');
    if (!METHODS.has(payment?.payment_method)) add(index, 'invalid_payment_method', 'Payment method is not supported by the normalized schema.');
    if (typeof payment?.receipt_no !== 'string' || !payment.receipt_no.trim()) add(index, 'invalid_receipt', 'A non-empty receipt number is required.');
    else if ((receipts.get(payment.receipt_no) ?? 0) > 1) add(index, 'duplicate_receipt', 'Receipt number is duplicated in the source.');
    if (!validDate(payment?.paid_at)) add(index, 'invalid_paid_at', 'Payment timestamp is invalid.');
    if (typeof payment?.received_by !== 'string' || !payment.received_by.trim()) add(index, 'missing_received_by', 'Receiving staff ID is required.');
    if (typeof payment?.created_at !== 'string' || !validDate(payment.created_at)) add(index, 'invalid_paid_at', 'Created timestamp is invalid.');
    if (typeof payment?.student_id === 'string' && typeof payment?.covered_month === 'string' &&
        (studentPeriods.get(payment.student_id + '\\u0000' + payment.covered_month) ?? 0) > 1) {
      add(index, 'duplicate_student_period', 'More than one legacy payment exists for this student and covered month; current SQL charge policy requires review.');
    }
    const ref = payment?.reference?.trim().toLowerCase();
    if (ref && (providerRefs.get(ref) ?? 0) > 1) add(index, 'duplicate_provider_reference', 'External payment reference is duplicated; provider scope is not inferred.');
  });

  const candidates: LegacyTuitionPaymentCandidate[] = [];
  let totalCents = 0n;
  rows.forEach(({ payment, reasons }) => {
    if (reasons.length) return;
    const cents = amountToCents(payment.amount_etb);
    if (cents === null) return;
    totalCents += cents;
    candidates.push({
      id: payment.id,
      student_id: payment.student_id,
      amount_etb: Number(cents) / 100,
      currency: 'ETB',
      payment_method: payment.payment_method,
      provider: payment.payment_method === 'telebirr' ? 'telebirr' : payment.payment_method === 'bank' ? 'bank' : null,
      provider_reference: payment.reference?.trim() || null,
      receipt_number: payment.receipt_no,
      paid_at: new Date(payment.paid_at).toISOString(),
      status: 'posted',
      idempotency_key: 'legacy-tuition:' + payment.id,
      received_by: payment.received_by,
      created_at: new Date(payment.created_at).toISOString(),
    });
  });

  return {
    source_count: payments.length,
    eligible_count: candidates.length,
    blocked_count: payments.length - candidates.length,
    eligible_total_etb: (totalCents / 100n).toString() + '.' + (totalCents % 100n).toString().padStart(2, '0'),
    candidates,
    issues,
    proof_count_not_mapped: Number.isSafeInteger(proofCount) && proofCount > 0 ? proofCount : 0,
    writes_performed: 0,
  };
}
