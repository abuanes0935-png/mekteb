import type {
  FinanceTransaction,
  PayrollRun,
  StudentTuitionPayment,
  StudyExamPayment,
} from './types.ts';

export type FinanceReconciliationFlag =
  | 'matched'
  | 'missing_ledger'
  | 'duplicate'
  | 'amount_mismatch'
  | 'type_mismatch'
  | 'category_mismatch'
  | 'date_mismatch'
  | 'orphan_ledger'
  | 'review_required';

export interface FinanceReconciliationRow {
  source_type: 'tuition' | 'exam' | 'payroll' | 'ledger';
  source_id: string | null;
  reference: string;
  expected_amount_etb: number | null;
  ledger_amount_etb: number | null;
  expected_type: 'income' | 'expense' | null;
  ledger_type: 'income' | 'expense' | null;
  expected_category: string | null;
  ledger_category: string | null;
  expected_date: string | null;
  ledger_date: string | null;
  flags: FinanceReconciliationFlag[];
}

export interface FinanceReconciliationResult {
  snapshot_scope: 'json_snapshot' | 'postgresql_snapshot';
  source_availability: { tuition: boolean; exam: boolean; payroll: boolean; ledger: boolean };
  currency: 'ETB';
  timezone: 'Africa/Addis_Ababa';
  generated_at: string;
  source_counts: { tuition: number; exam: number; payroll: number; zero_value_payroll_excluded: number };
  ledger_rows_checked: number;
  matched: number;
  discrepancies: number;
  rows: FinanceReconciliationRow[];
}

interface ExpectedSource {
  source_type: 'tuition' | 'exam' | 'payroll';
  source_id: string;
  reference: string;
  amount: number;
  type: 'income' | 'expense';
  category: string;
  date: string | null;
}

function cents(value: number): number | null {
  if (!Number.isFinite(value)) return null;
  const scaled = value * 100;
  const rounded = Math.round(scaled);
  if (!Number.isSafeInteger(rounded) || Math.abs(scaled - rounded) > 1e-7) return null;
  return rounded;
}

function businessDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Addis_Ababa',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

/** Pure, read-only comparison of source payment records to their exact ledger references. */
export function buildFinanceReconciliation(input: {
  tuitionPayments: Array<Pick<StudentTuitionPayment, 'id' | 'amount_etb' | 'paid_at'>>;
  examPayments: StudyExamPayment[];
  payrollRuns: PayrollRun[];
  transactions: FinanceTransaction[];
  generatedAt?: string;
  snapshotScope?: 'json_snapshot' | 'postgresql_snapshot';
  sourceAvailability?: { tuition: boolean; exam: boolean; payroll: boolean; ledger: boolean };
}): FinanceReconciliationResult {
  const sourceAvailability = input.sourceAvailability ?? { tuition: true, exam: true, payroll: true, ledger: true };
  const expected: ExpectedSource[] = [];
  let zeroValuePayrollExcluded = 0;
  const zeroValuePayrollReferences = new Set<string>();

  for (const payment of input.tuitionPayments) {
    expected.push({
      source_type: 'tuition',
      source_id: payment.id,
      reference: `TUITION:${payment.id}`,
      amount: payment.amount_etb,
      type: 'income',
      category: 'Student tuition',
      date: businessDate(payment.paid_at),
    });
  }

  for (const payment of input.examPayments) {
    if (payment.status !== 'approved') continue;
    expected.push({
      source_type: 'exam',
      source_id: payment.id,
      reference: `EXAM:${payment.id}`,
      // An approved exam payment represents a reviewed cash claim. Do not
      // substitute submission time for missing approval metadata, and do not
      // treat a zero/negative fee as collected income.
      amount: (() => {
        const paymentCents = cents(payment.amount);
        return paymentCents !== null && paymentCents > 0 ? paymentCents / 100 : Number.NaN;
      })(),
      type: 'income',
      category: 'Safinat exam',
      date: typeof payment.reviewed_by === 'string' && payment.reviewed_by.trim()
        ? businessDate(payment.reviewed_at)
        : null,
    });
  }

  for (const run of input.payrollRuns) {
    if (run.status !== 'paid') continue;
    const values = run.lines.map((line) => line.net);
    let aggregate = 0;
    if (values.length === 0 || !values.every((value) => Number.isFinite(value))) {
      aggregate = Number.NaN;
    } else {
      for (const value of values) {
        const next = aggregate + value;
        if (cents(next) === null) {
          aggregate = Number.NaN;
          break;
        }
        aggregate = next;
      }
    }
    const totalCents = cents(aggregate);
    if (totalCents === null || totalCents < 0) {
      expected.push({
        source_type: 'payroll',
        source_id: run.id,
        reference: `PAYROLL:${run.id}`,
        amount: Number.NaN,
        type: 'expense',
        category: 'Payroll',
        date: businessDate(run.paid_at),
      });
    } else if (totalCents === 0) {
      zeroValuePayrollExcluded += 1;
      zeroValuePayrollReferences.add(`PAYROLL:${run.id}`);
    } else {
      expected.push({
        source_type: 'payroll',
        source_id: run.id,
        reference: `PAYROLL:${run.id}`,
        amount: totalCents / 100,
        type: 'expense',
        category: 'Payroll',
        date: businessDate(run.paid_at),
      });
    }
  }

  const recognizedLedger = input.transactions.filter((item) =>
    /^(TUITION|EXAM|PAYROLL):/.test(item.reference ?? '')
  );
  const byReference = new Map<string, FinanceTransaction[]>();
  for (const item of recognizedLedger) {
    const reference = item.reference ?? '';
    const rows = byReference.get(reference) ?? [];
    rows.push(item);
    byReference.set(reference, rows);
  }

  const expectedByReference = new Map(expected.map((item) => [item.reference, item]));
  const expectedReferenceCounts = new Map<string, number>();
  for (const source of expected) {
    expectedReferenceCounts.set(source.reference, (expectedReferenceCounts.get(source.reference) ?? 0) + 1);
  }
  const rows: FinanceReconciliationRow[] = [];

  for (const source of expected) {
    const linked = byReference.get(source.reference) ?? [];
    const flags: FinanceReconciliationFlag[] = [];
    const invalidSourceReference = !source.source_id.trim();
    const duplicateSourceReference = (expectedReferenceCounts.get(source.reference) ?? 0) > 1;
    const sourceCents = cents(source.amount);
    const invalidExpectedAmount = sourceCents === null || sourceCents <= 0;
    const invalidExpectedDate = source.date === null;
    if (invalidSourceReference) flags.push('review_required');
    if (duplicateSourceReference) flags.push('duplicate');
    if (invalidExpectedAmount || invalidExpectedDate) flags.push('review_required');
    if (linked.length === 0) {
      if (!sourceAvailability.ledger) flags.push('review_required');
      else if (!invalidExpectedAmount && !invalidExpectedDate && !invalidSourceReference && !duplicateSourceReference) flags.push('missing_ledger');
    } else {
      if (linked.length > 1) flags.push('duplicate');
      const ledger = linked[0];
      if (cents(ledger.amount_etb) === null || (!invalidExpectedAmount && cents(ledger.amount_etb) !== cents(source.amount))) {
        flags.push('amount_mismatch');
      }
      if (ledger.type !== source.type) flags.push('type_mismatch');
      if (ledger.category !== source.category) flags.push('category_mismatch');
      const actualDate = businessDate(ledger.occurred_at);
      if (!source.date || !actualDate) flags.push('review_required');
      else if (source.date !== actualDate) flags.push('date_mismatch');
    }
    if (flags.length === 0) flags.push('matched');
    rows.push({
      source_type: source.source_type,
      source_id: source.source_id,
      reference: source.reference,
      expected_amount_etb: Number.isFinite(source.amount) ? source.amount : null,
      ledger_amount_etb: linked[0]?.amount_etb ?? null,
      expected_type: source.type,
      ledger_type: linked[0]?.type ?? null,
      expected_category: source.category,
      ledger_category: linked[0]?.category ?? null,
      expected_date: source.date,
      ledger_date: businessDate(linked[0]?.occurred_at),
      flags,
    });
  }

  // Show every extra ledger row for duplicate references; otherwise only the
  // first linked row would be visible in the report details.
  for (const [reference, linked] of byReference) {
    if (linked.length < 2 || !expectedByReference.has(reference)) continue;
    const sourceCount = expectedReferenceCounts.get(reference) ?? 0;
    const source = sourceCount === 1 ? expectedByReference.get(reference) : undefined;
    for (const transaction of linked.slice(1)) {
      rows.push({
        source_type: 'ledger',
        source_id: null,
        reference,
        expected_amount_etb: source && Number.isFinite(source.amount) ? source.amount : null,
        ledger_amount_etb: transaction.amount_etb,
        expected_type: source?.type ?? null,
        ledger_type: transaction.type,
        expected_category: source?.category ?? null,
        ledger_category: transaction.category,
        expected_date: source?.date ?? null,
        ledger_date: businessDate(transaction.occurred_at),
        flags: ['duplicate'],
      });
    }
  }

  for (const transaction of recognizedLedger) {
    const reference = transaction.reference ?? '';
    if (expectedByReference.has(reference)) continue;
    const isExamNotApproved = reference.startsWith('EXAM:')
      && input.examPayments.some((payment) =>
        reference === `EXAM:${payment.id}` && payment.status !== 'approved'
      );
    const isZeroValuePayroll = zeroValuePayrollReferences.has(reference);
    const sourceUnavailable = (reference.startsWith('TUITION:') && !sourceAvailability.tuition)
      || (reference.startsWith('EXAM:') && !sourceAvailability.exam)
      || (reference.startsWith('PAYROLL:') && !sourceAvailability.payroll);
    rows.push({
      source_type: 'ledger',
      source_id: null,
      reference,
      expected_amount_etb: null,
      ledger_amount_etb: transaction.amount_etb,
      expected_type: null,
      ledger_type: transaction.type,
      expected_category: null,
      ledger_category: transaction.category,
      expected_date: null,
      ledger_date: businessDate(transaction.occurred_at),
      flags: [
        ...( (byReference.get(reference)?.length ?? 0) > 1 ? ['duplicate' as const] : [] ),
        isExamNotApproved || isZeroValuePayroll || sourceUnavailable ? 'review_required' : 'orphan_ledger',
      ],
    });
  }

  const matched = rows.filter((row) => row.flags.length === 1 && row.flags[0] === 'matched').length;
  return {
    snapshot_scope: input.snapshotScope ?? 'json_snapshot',
    source_availability: sourceAvailability,
    currency: 'ETB',
    timezone: 'Africa/Addis_Ababa',
    generated_at: input.generatedAt ?? new Date().toISOString(),
    source_counts: {
      tuition: input.tuitionPayments.length,
      exam: input.examPayments.filter((payment) => payment.status === 'approved').length,
      payroll: expected.filter((source) => source.source_type === 'payroll').length,
      zero_value_payroll_excluded: zeroValuePayrollExcluded,
    },
    ledger_rows_checked: recognizedLedger.length,
    matched,
    discrepancies: rows.length - matched,
    rows,
  };
}
