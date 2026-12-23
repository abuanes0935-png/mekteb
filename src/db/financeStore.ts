import { desc, eq } from 'drizzle-orm';
import type {
  Course,
  FinanceTransaction,
  PayrollAdjustment,
  PayrollRun,
  PayrollRunLine,
  PayrollSettings,
  Role,
  SalaryRecord,
  Student,
  StudyExamPayment,
} from '../shared/types.ts';
import { db } from './index.ts';
import { inspectPayrollRunIdentitySnapshot } from './payrollRunPreflight.ts';
import { withSqlTransaction } from './transaction.ts';
import { sameExamPaymentIdentity } from '../shared/examPaymentIdentity.ts';
import {
  financeAdjustments,
  financeTransactions,
  financeExamPayments,
  financePayrollRuns,
  financeSalaries,
  financeSettings,
  financeTuitionRecords,
} from './schema.ts';

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function sanitizeDbError(context: string, error: unknown): never {
  console.error(`[cloudsql:finance:${context}]`, error);
  throw new Error('Database query failed. Please try again later.', { cause: error });
}

export function resolveStudentTuitionEtb(st: Student, courses: Course[]): number {
  if (st.enrollment_type === 'trial') {
    return Math.max(0, roundMoney(st.fee_amount_etb ?? 0));
  }
  if (typeof st.fee_amount_etb === 'number' && Number.isFinite(st.fee_amount_etb) && st.fee_amount_etb > 0) {
    return roundMoney(st.fee_amount_etb);
  }
  const course = st.course_id ? courses.find((c) => c.id === st.course_id) : undefined;
  const monthlyRate = course?.monthly_fee_etb ?? 1500;
  const months = typeof st.paid_months === 'number' && st.paid_months > 0 ? st.paid_months : 1;
  return Math.max(0, roundMoney(monthlyRate * months));
}

export async function upsertSqlSalary(rec: SalaryRecord): Promise<void> {
  try {
    await db
      .insert(financeSalaries)
      .values({
        externalId: rec.id,
        userId: rec.user_id,
        monthlySalary: Math.max(0, roundMoney(rec.monthly_salary)),
        effectiveFrom: rec.effective_from,
        setBy: rec.set_by,
        createdAt: rec.created_at,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: financeSalaries.externalId,
        set: {
          userId: rec.user_id,
          monthlySalary: Math.max(0, roundMoney(rec.monthly_salary)),
          effectiveFrom: rec.effective_from,
          setBy: rec.set_by,
          updatedAt: new Date(),
        },
      });
  } catch (error) {
    sanitizeDbError('upsertSqlSalary', error);
  }
}

export async function upsertSqlAdjustment(adj: PayrollAdjustment): Promise<void> {
  try {
    await db
      .insert(financeAdjustments)
      .values({
        externalId: adj.id,
        userId: adj.user_id,
        month: adj.month,
        type: adj.type,
        source: adj.source,
        amount: Math.max(0, roundMoney(adj.amount)),
        reason: adj.reason,
        studentId: adj.student_id ?? null,
        waived: Boolean(adj.waived),
        waiveReason: adj.waive_reason ?? null,
        waivedBy: adj.waived_by ?? null,
        waivedAt: adj.waived_at ?? null,
        createdBy: adj.created_by,
        createdAt: adj.created_at,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: financeAdjustments.externalId,
        set: {
          amount: Math.max(0, roundMoney(adj.amount)),
          reason: adj.reason,
          waived: Boolean(adj.waived),
          waiveReason: adj.waive_reason ?? null,
          waivedBy: adj.waived_by ?? null,
          waivedAt: adj.waived_at ?? null,
          updatedAt: new Date(),
        },
      });
  } catch (error) {
    sanitizeDbError('upsertSqlAdjustment', error);
  }
}

export async function upsertSqlPayrollRun(run: PayrollRun): Promise<void> {
  if (typeof run.id !== 'string' || !run.id.trim() || run.id.trim() !== run.id || run.id.length > 256 ||
      typeof run.month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(run.month)) {
    throw new Error('Payroll run identity is invalid.');
  }
  try {
    await withSqlTransaction((client) =>
      upsertSqlPayrollRunAndLedgerInTransaction(client, run)
    );
  } catch (error) {
    sanitizeDbError('upsertSqlPayrollRun', error);
  }
}

export async function upsertSqlPayrollSettings(settings: PayrollSettings): Promise<void> {
  try {
    const roleJson = JSON.stringify(settings.referral_by_role ?? {});
    await db
      .insert(financeSettings)
      .values({
        settingsKey: 'default',
        referralDefault: Math.max(0, roundMoney(settings.referral_default ?? 150)),
        supervisorPenalty: Math.max(0, roundMoney(settings.supervisor_penalty ?? 200)),
        referralByRoleJson: roleJson,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: financeSettings.settingsKey,
        set: {
          referralDefault: Math.max(0, roundMoney(settings.referral_default ?? 150)),
          supervisorPenalty: Math.max(0, roundMoney(settings.supervisor_penalty ?? 200)),
          referralByRoleJson: roleJson,
          updatedAt: new Date(),
        },
      });
  } catch (error) {
    sanitizeDbError('upsertSqlPayrollSettings', error);
  }
}

export async function upsertSqlTuitionRecord(
  st: Student,
  courses: Course[],
  actorId = ''
): Promise<void> {
  try {
    const feeEtb = resolveStudentTuitionEtb(st, courses);
    await db
      .insert(financeTuitionRecords)
      .values({
        studentId: st.id,
        studentName: st.full_name,
        phone: st.phone || '',
        courseId: st.course_id ?? null,
        enrollmentType: st.enrollment_type ?? 'regular',
        paidMonths: Math.max(0, Math.trunc(st.paid_months ?? 0)),
        feeAmountEtb: feeEtb,
        status: st.status,
        startDate: st.start_date ?? null,
        updatedBy: actorId,
        createdAt: st.created_at,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: financeTuitionRecords.studentId,
        set: {
          studentName: st.full_name,
          phone: st.phone || '',
          courseId: st.course_id ?? null,
          enrollmentType: st.enrollment_type ?? 'regular',
          paidMonths: Math.max(0, Math.trunc(st.paid_months ?? 0)),
          feeAmountEtb: feeEtb,
          status: st.status,
          startDate: st.start_date ?? null,
          updatedBy: actorId,
          updatedAt: new Date(),
        },
      });
  } catch (error) {
    sanitizeDbError('upsertSqlTuitionRecord', error);
  }
}

export async function deleteSqlTuitionRecord(studentId: string): Promise<void> {
  try {
    await db.delete(financeTuitionRecords).where(eq(financeTuitionRecords.studentId, studentId));
  } catch (error) {
    sanitizeDbError('deleteSqlTuitionRecord', error);
  }
}

export async function upsertSqlExamPayment(payment: StudyExamPayment): Promise<void> {
  try {
    await db
      .insert(financeExamPayments)
      .values({
        externalId: payment.id,
        userId: payment.user_id,
        fullName: payment.full_name,
        phone: payment.phone || '',
        transactionRef: payment.transaction_ref,
        amount: Math.max(0, roundMoney(payment.amount)),
        status: payment.status,
        reviewerNote: payment.reviewer_note ?? null,
        reviewedBy: payment.reviewed_by ?? null,
        reviewedAt: payment.reviewed_at ?? null,
        createdAt: payment.created_at,
        updatedAt: new Date(),
      })
      .onConflictDoNothing({ target: financeExamPayments.externalId });

    const [stored] = await db
      .select()
      .from(financeExamPayments)
      .where(eq(financeExamPayments.externalId, payment.id))
      .limit(1);

    if (!stored || !sameExamPaymentIdentity(stored, payment)) {
      throw new Error('Exam payment ID already exists with different immutable source data.');
    }

    // Mutable review state is synchronized only after immutable identity is verified.
    await db
      .update(financeExamPayments)
      .set({
        status: payment.status,
        reviewerNote: payment.reviewer_note ?? null,
        reviewedBy: payment.reviewed_by ?? null,
        reviewedAt: payment.reviewed_at ?? null,
        updatedAt: new Date(),
      })
      .where(eq(financeExamPayments.externalId, payment.id));
  } catch (error) {
    sanitizeDbError('upsertSqlExamPayment', error);
  }
}

export async function upsertSqlFinanceTransaction(transaction: FinanceTransaction): Promise<void> {
  const values = {
    externalId: transaction.id,
    type: transaction.type,
    category: transaction.category,
    amountEtb: roundMoney(transaction.amount_etb).toFixed(2),
    description: transaction.description,
    paymentMethod: transaction.payment_method,
    reference: transaction.reference ?? null,
    occurredAt: transaction.occurred_at,
    createdBy: transaction.created_by,
    createdAt: transaction.created_at,
  };

  let stored: typeof financeTransactions.$inferSelect | undefined;
  try {
    // Ledger entries are immutable: a repeated external ID may confirm an
    // identical retry, but must never rewrite an already-posted transaction.
    await db
      .insert(financeTransactions)
      .values(values)
      .onConflictDoNothing({ target: financeTransactions.externalId });

    [stored] = await db
      .select()
      .from(financeTransactions)
      .where(eq(financeTransactions.externalId, transaction.id))
      .limit(1);
  } catch (error) {
    sanitizeDbError('upsertSqlFinanceTransaction', error);
  }

  if (!stored) {
    throw new Error('Finance transaction could not be verified after insert.');
  }

  const matchesRequest = stored.type === values.type
    && stored.category === values.category
    && Number(stored.amountEtb) === Number(values.amountEtb)
    && stored.description === values.description
    && stored.paymentMethod === values.paymentMethod
    && (stored.reference ?? null) === values.reference
    && stored.occurredAt === values.occurredAt
    && stored.createdBy === values.createdBy
    && stored.createdAt === values.createdAt;

  if (!matchesRequest) {
    throw new Error('Finance transaction ID already exists with different immutable data.');
  }
}

export interface SqlFinanceReconciliationSnapshot {
  tuitionPayments: Array<Pick<import('../shared/types.ts').StudentTuitionPayment, 'id' | 'amount_etb' | 'paid_at'>>;
  tuitionAvailable: boolean;
  examPayments: StudyExamPayment[];
  payrollRuns: PayrollRun[];
  transactions: FinanceTransaction[];
  snapshotAt: string;
}

/**
 * Read the mirrored finance sources and ledger from one PostgreSQL MVCC snapshot.
 * This is intentionally read-only and does not trigger JSON-to-SQL synchronization.
 */
export async function readSqlFinanceReconciliationSnapshot(): Promise<SqlFinanceReconciliationSnapshot> {
  try {
    return await withSqlTransaction(async (client) => {
      await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const snapshotResult = await client.query<{ snapshot_at: string }>(
        'SELECT transaction_timestamp()::text AS snapshot_at'
      );
      // The normalized tuition schema was introduced separately from the finance mirror.
      // Detect it inside this read-only snapshot so older deployments remain readable.
      const tuitionTableResult = await client.query<{ tuition_table: string | null }>(
        "SELECT to_regclass('public.tuition_payments')::text AS tuition_table"
      );
      const tuitionAvailable = Boolean(tuitionTableResult.rows[0]?.tuition_table);
      const tuitionResult = tuitionAvailable
        ? await client.query<Record<string, unknown>>(
            "SELECT id, amount::text AS amount, paid_at::text AS paid_at FROM public.tuition_payments WHERE status = 'posted' AND currency = 'ETB' ORDER BY paid_at, id"
          )
        : { rows: [] as Record<string, unknown>[] };
      const examResult = await client.query<Record<string, unknown>>(
        'SELECT external_id, user_id, full_name, phone, transaction_ref, amount, status, reviewer_note, reviewed_by, reviewed_at, created_at FROM finance_exam_payments ORDER BY created_at, external_id'
      );
      const payrollResult = await client.query<Record<string, unknown>>(
        'SELECT external_id, month, status, prepared_by, prepared_at, approved_by, approved_at, paid_by, paid_at, lines_json FROM finance_payroll_runs ORDER BY month, external_id'
      );
      const transactionResult = await client.query<Record<string, unknown>>(
        'SELECT external_id, type, category, amount_etb, description, payment_method, reference, occurred_at, created_by, created_at FROM finance_transactions ORDER BY occurred_at, external_id'
      );

      const examPayments: StudyExamPayment[] = examResult.rows.map((row) => ({
        id: String(row.external_id),
        user_id: String(row.user_id),
        full_name: String(row.full_name),
        phone: String(row.phone ?? ''),
        transaction_ref: String(row.transaction_ref),
        amount: Number(row.amount),
        status: row.status === 'approved' || row.status === 'rejected' ? row.status : 'pending',
        reviewer_note: row.reviewer_note == null ? null : String(row.reviewer_note),
        reviewed_by: row.reviewed_by == null ? null : String(row.reviewed_by),
        reviewed_at: row.reviewed_at == null ? null : String(row.reviewed_at),
        created_at: String(row.created_at),
      }));

      const payrollRuns: PayrollRun[] = payrollResult.rows.map((row) => {
        let parsedLines: unknown;
        try {
          parsedLines = JSON.parse(String(row.lines_json));
        } catch {
          throw new Error(`Payroll run ${String(row.external_id)} contains invalid line data.`);
        }
        if (!Array.isArray(parsedLines)) {
          throw new Error(`Payroll run ${String(row.external_id)} has an invalid line collection.`);
        }
        const status = row.status === 'approved' || row.status === 'paid' ? row.status : 'prepared';
        return {
          id: String(row.external_id),
          month: String(row.month),
          status,
          prepared_by: String(row.prepared_by),
          prepared_at: String(row.prepared_at),
          approved_by: row.approved_by == null ? null : String(row.approved_by),
          approved_at: row.approved_at == null ? null : String(row.approved_at),
          paid_by: row.paid_by == null ? null : String(row.paid_by),
          paid_at: row.paid_at == null ? null : String(row.paid_at),
          lines: parsedLines as PayrollRunLine[],
        };
      });

      const transactions: FinanceTransaction[] = transactionResult.rows.map((row) => {
        if (row.type !== 'income' && row.type !== 'expense') {
          throw new Error(`Finance transaction ${String(row.external_id)} has an unsupported type.`);
        }
        const paymentMethod = row.payment_method;
        if (!['cash', 'telebirr', 'bank', 'other'].includes(String(paymentMethod))) {
          throw new Error(`Finance transaction ${String(row.external_id)} has an unsupported payment method.`);
        }
        return {
          id: String(row.external_id),
          type: row.type,
          category: String(row.category),
          amount_etb: Number(row.amount_etb),
          description: String(row.description),
          payment_method: paymentMethod as FinanceTransaction['payment_method'],
          reference: row.reference == null ? null : String(row.reference),
          occurred_at: String(row.occurred_at),
          created_by: String(row.created_by),
          created_at: String(row.created_at),
        };
      });

      const tuitionPayments: SqlFinanceReconciliationSnapshot['tuitionPayments'] = tuitionResult.rows.map((row) => ({
        id: String(row.id),
        amount_etb: Number(row.amount),
        paid_at: String(row.paid_at),
      }));

      return {
        tuitionPayments,
        tuitionAvailable,
        examPayments,
        payrollRuns,
        transactions,
        snapshotAt: snapshotResult.rows[0]?.snapshot_at ?? new Date().toISOString(),
      };
    });
  } catch (error) {
    sanitizeDbError('readSqlFinanceReconciliationSnapshot', error);
  }
}

export async function readSqlFinanceTransactions(): Promise<FinanceTransaction[]> {
  try {
    const rows = await db.select().from(financeTransactions).orderBy(desc(financeTransactions.occurredAt));
    return rows.map((row) => ({
      id: row.externalId,
      type: row.type === 'expense' ? 'expense' : 'income',
      category: row.category,
      amount_etb: Number(row.amountEtb),
      description: row.description,
      payment_method: row.paymentMethod === 'telebirr' || row.paymentMethod === 'bank'
        || row.paymentMethod === 'other' ? row.paymentMethod : 'cash',
      reference: row.reference,
      occurred_at: row.occurredAt,
      created_by: row.createdBy,
      created_at: row.createdAt,
    }));
  } catch (error) {
    sanitizeDbError('readSqlFinanceTransactions', error);
  }
}

function payrollFinancialLinesSnapshot(linesJson: string): string {
  const parsed: unknown = JSON.parse(linesJson);
  if (!Array.isArray(parsed)) throw new Error('Payroll run contains malformed line data.');
  return JSON.stringify(parsed.map((raw) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error('Payroll run contains malformed line data.');
    }
    const line = raw as Record<string, unknown>;
    return {
      user_id: line.user_id,
      base: line.base,
      bonuses: line.bonuses,
      deductions: line.deductions,
      net: line.net,
      registration_commission: line.registration_commission ?? null,
      performance_commission: line.performance_commission ?? null,
      requested_deductions: line.requested_deductions ?? null,
      commission_deductions: line.commission_deductions ?? null,
      outstanding_deductions: line.outstanding_deductions ?? null,
    };
  }));
}

function payrollNetTotalCents(run: PayrollRun): number {
  if (!Array.isArray(run.lines) || run.lines.length === 0) {
    throw new Error('Payroll run must contain lines before its ledger can be verified.');
  }
  let total = 0;
  for (const line of run.lines) {
    const value = line.net;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      throw new Error('Payroll line net amount is invalid.');
    }
    const scaled = value * 100;
    const cents = Math.round(scaled);
    if (!Number.isSafeInteger(cents) || Math.abs(scaled - cents) > 1e-7) {
      throw new Error('Payroll line net amount must use exact ETB cents.');
    }
    total += cents;
    if (!Number.isSafeInteger(total)) {
      throw new Error('Payroll aggregate net amount exceeds safe ETB cent precision.');
    }
  }
  return total;
}

export async function upsertSqlPayrollRunAndLedgerInTransaction(
  client: import('pg').PoolClient,
  run: PayrollRun,
  ledgerTransaction?: FinanceTransaction
): Promise<void> {
  const linesJson = JSON.stringify(run.lines ?? []);
  const totalNetCents = payrollNetTotalCents(run);
  if (run.status === 'paid' && totalNetCents > 0 && !ledgerTransaction) {
    throw new Error('Paid payroll run with a positive total requires its aggregate ledger transaction.');
  }
  if (ledgerTransaction && run.status !== 'paid') {
    throw new Error('Payroll aggregate ledger transaction is allowed only for a paid run.');
  }
  // Serialize writes for one payroll month, then enforce monotonic state transitions.
  await client.query(
    "SELECT pg_advisory_xact_lock(hashtext('finance-payroll-month:' || $1))",
    [run.month]
  );
  const existingResult = await client.query<{
    external_id: string; status: string; prepared_by: string; prepared_at: string;
    approved_by: string | null; approved_at: string | null; paid_by: string | null;
    paid_at: string | null; lines_json: string;
  }>(
    `SELECT external_id, status, prepared_by, prepared_at, approved_by, approved_at,
            paid_by, paid_at, lines_json
       FROM finance_payroll_runs WHERE month = $1 FOR UPDATE`,
    [run.month]
  );
  const existing = existingResult.rows[0];
  if (existing && existing.external_id !== run.id) {
    throw new Error('Payroll month already belongs to a different run ID.');
  }

  const statusRank: Record<string, number> = { prepared: 0, approved: 1, paid: 2 };
  if (existing) {
    const currentRank = statusRank[existing.status];
    const incomingRank = statusRank[run.status];
    if (currentRank === undefined || incomingRank === undefined || incomingRank < currentRank) {
      throw new Error('Payroll run status cannot move backwards.');
    }
    if (incomingRank > currentRank + 1) {
      throw new Error('Payroll run must be approved before it can be marked paid.');
    }
    if (existing.status === 'paid') {
      const identical =
        run.status === 'paid' &&
        existing.prepared_by === run.prepared_by &&
        existing.prepared_at === run.prepared_at &&
        existing.approved_by === (run.approved_by ?? null) &&
        existing.approved_at === (run.approved_at ?? null) &&
        existing.paid_by === (run.paid_by ?? null) &&
        existing.paid_at === (run.paid_at ?? null) &&
        existing.lines_json === linesJson;
      if (!identical) {
        throw new Error('Paid payroll runs are immutable; use an approved Finance adjustment.');
      }
    } else if (existing.status === 'approved') {
      const sameApproval =
        existing.prepared_by === run.prepared_by &&
        existing.prepared_at === run.prepared_at &&
        existing.approved_by === (run.approved_by ?? null) &&
        existing.approved_at === (run.approved_at ?? null);
      const sameFinancialLines =
        payrollFinancialLinesSnapshot(existing.lines_json) === payrollFinancialLinesSnapshot(linesJson);
      if (!sameApproval || !sameFinancialLines) {
        throw new Error('Approved payroll amounts are immutable; use an approved Finance adjustment.');
      }
      if (run.status === 'paid') {
        await client.query(
          `UPDATE finance_payroll_runs
              SET status = 'paid', paid_by = $2, paid_at = $3,
                  lines_json = $4, updated_at = now()
            WHERE external_id = $1`,
          [run.id, run.paid_by ?? null, run.paid_at ?? null, linesJson]
        );
      }
    } else {
      await client.query(
        `UPDATE finance_payroll_runs
            SET status = $2, prepared_by = $3, prepared_at = $4,
                approved_by = $5, approved_at = $6, paid_by = $7, paid_at = $8,
                lines_json = $9, updated_at = now()
          WHERE external_id = $1`,
        [run.id, run.status, run.prepared_by, run.prepared_at,
          run.approved_by ?? null, run.approved_at ?? null, run.paid_by ?? null,
          run.paid_at ?? null, linesJson]
      );
    }
  } else {
    await client.query(
      `INSERT INTO finance_payroll_runs
        (external_id, month, status, prepared_by, prepared_at, approved_by, approved_at,
         paid_by, paid_at, lines_json, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,now())`,
      [run.id, run.month, run.status, run.prepared_by, run.prepared_at,
        run.approved_by ?? null, run.approved_at ?? null, run.paid_by ?? null,
        run.paid_at ?? null, linesJson]
    );
  }

  if (!ledgerTransaction) return;
  const ledgerAmount = ledgerTransaction.amount_etb;
  const ledgerScaled = ledgerAmount * 100;
  const ledgerCents = Math.round(ledgerScaled);
  if (ledgerTransaction.reference !== `PAYROLL:${run.id}` ||
      ledgerTransaction.type !== 'expense' || ledgerTransaction.category !== 'Payroll') {
    throw new Error('Payroll ledger transaction does not match its payroll run.');
  }
  if (typeof ledgerAmount !== 'number' || !Number.isFinite(ledgerAmount) ||
      !Number.isSafeInteger(ledgerCents) || Math.abs(ledgerScaled - ledgerCents) > 1e-7 ||
      ledgerCents !== totalNetCents) {
    throw new Error('Payroll ledger amount must exactly match the paid run net total in ETB cents.');
  }
  const amount = (ledgerCents / 100).toFixed(2);
  await client.query(
    `INSERT INTO finance_transactions
      (external_id, type, category, amount_etb, description, payment_method, reference, occurred_at, created_by, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     ON CONFLICT (external_id) DO NOTHING`,
    [ledgerTransaction.id, ledgerTransaction.type, ledgerTransaction.category, amount,
      ledgerTransaction.description, ledgerTransaction.payment_method, ledgerTransaction.reference,
      ledgerTransaction.occurred_at, ledgerTransaction.created_by, ledgerTransaction.created_at]
  );
  const ledgerResult = await client.query<{
    type: string; category: string; amount_etb: string; description: string;
    payment_method: string; reference: string | null; occurred_at: string;
    created_by: string; created_at: string;
  }>(
    `SELECT type, category, amount_etb::text, description, payment_method, reference,
            occurred_at, created_by, created_at
       FROM finance_transactions WHERE external_id = $1 LIMIT 1`,
    [ledgerTransaction.id]
  );
  const stored = ledgerResult.rows[0];
  if (!stored || stored.type !== ledgerTransaction.type ||
      stored.category !== ledgerTransaction.category ||
      Number(stored.amount_etb) !== Number(amount) ||
      stored.description !== ledgerTransaction.description ||
      stored.payment_method !== ledgerTransaction.payment_method ||
      stored.reference !== ledgerTransaction.reference ||
      stored.occurred_at !== ledgerTransaction.occurred_at ||
      stored.created_by !== ledgerTransaction.created_by ||
      stored.created_at !== ledgerTransaction.created_at) {
    throw new Error('Payroll ledger transaction could not be verified as an identical immutable entry.');
  }
}

export async function syncSqlPayrollRunAndLedger(
  run: PayrollRun,
  ledgerTransaction?: FinanceTransaction
): Promise<void> {
  try {
    await withSqlTransaction((client) =>
      upsertSqlPayrollRunAndLedgerInTransaction(client, run, ledgerTransaction)
    );
  } catch (error) {
    sanitizeDbError('syncSqlPayrollRunAndLedger', error);
  }
}

export async function syncFinanceSnapshotToSql(input: {
  salaries: SalaryRecord[];
  adjustments: PayrollAdjustment[];
  runs: PayrollRun[];
  settings: PayrollSettings;
  students: Student[];
  examPayments: StudyExamPayment[];
  courses: Course[];
  transactions: FinanceTransaction[];
}): Promise<void> {
  const identityCheck = inspectPayrollRunIdentitySnapshot({ payrollRuns: input.runs });
  if (!identityCheck.safeToApply) {
    throw new Error('Payroll snapshot contains invalid or duplicate run IDs/months; SQL finance sync was stopped before any writes.');
  }
  try {
    await upsertSqlPayrollSettings(input.settings);
    for (const s of input.salaries) {
      await upsertSqlSalary(s);
    }
    for (const adj of input.adjustments) {
      await upsertSqlAdjustment(adj);
    }
    const payrollLedgerIds = new Set<string>();
    for (const run of input.runs) {
      const matchingLedger = input.transactions.filter(
        (transaction) => transaction.reference === `PAYROLL:${run.id}`
      );
      if (matchingLedger.length > 1) {
        throw new Error('Multiple Finance ledger entries reference the same payroll run.');
      }
      const payrollLedger = matchingLedger[0];
      await syncSqlPayrollRunAndLedger(run, payrollLedger);
      if (payrollLedger) payrollLedgerIds.add(payrollLedger.id);
    }
    for (const st of input.students) {
      await upsertSqlTuitionRecord(st, input.courses);
    }
    for (const pay of input.examPayments) {
      await upsertSqlExamPayment(pay);
    }
    for (const transaction of input.transactions) {
      if (payrollLedgerIds.has(transaction.id)) continue;
      await upsertSqlFinanceTransaction(transaction);
    }
  } catch (error) {
    sanitizeDbError('syncFinanceSnapshotToSql', error);
  }
}

export async function readSqlFinanceLedger(): Promise<{
  salaries: SalaryRecord[];
  adjustments: PayrollAdjustment[];
  runs: PayrollRun[];
  settings: PayrollSettings | null;
  tuitionRecords: Array<{
    id: number;
    studentId: string;
    studentName: string;
    phone: string;
    courseId: string | null;
    enrollmentType: string;
    paidMonths: number;
    feeAmountEtb: number;
    status: string;
    startDate: string | null;
    createdAt: string;
  }>;
  examPayments: StudyExamPayment[];
}> {
  try {
    const [salRows, adjRows, runRows, setRows, tuitionRows, examPayRows] = await Promise.all([
      db.select().from(financeSalaries).orderBy(desc(financeSalaries.effectiveFrom)),
      db.select().from(financeAdjustments).orderBy(desc(financeAdjustments.createdAt)),
      db.select().from(financePayrollRuns).orderBy(desc(financePayrollRuns.month)),
      db.select().from(financeSettings).where(eq(financeSettings.settingsKey, 'default')).limit(1),
      db.select().from(financeTuitionRecords).orderBy(desc(financeTuitionRecords.createdAt)),
      db.select().from(financeExamPayments).orderBy(desc(financeExamPayments.createdAt)),
    ]);

    const salaries: SalaryRecord[] = salRows.map((r) => ({
      id: r.externalId,
      user_id: r.userId,
      monthly_salary: r.monthlySalary,
      effective_from: r.effectiveFrom,
      set_by: r.setBy,
      created_at: r.createdAt,
    }));

    const adjustments: PayrollAdjustment[] = adjRows.map((a) => ({
      id: a.externalId,
      user_id: a.userId,
      month: a.month,
      type: a.type === 'deduction' ? 'deduction' : 'bonus',
      source: a.source === 'referral' || a.source === 'penalty' ? a.source : 'manual',
      amount: a.amount,
      reason: a.reason,
      student_id: a.studentId,
      waived: a.waived,
      waive_reason: a.waiveReason,
      waived_by: a.waivedBy,
      waived_at: a.waivedAt,
      created_by: a.createdBy,
      created_at: a.createdAt,
    }));

    const runs: PayrollRun[] = runRows.map((r) => {
      let lines: PayrollRunLine[] = [];
      try {
        lines = JSON.parse(r.linesJson) as PayrollRunLine[];
      } catch {
        lines = [];
      }
      return {
        id: r.externalId,
        month: r.month,
        status:
          r.status === 'approved' || r.status === 'paid' ? r.status : 'prepared',
        prepared_by: r.preparedBy,
        prepared_at: r.preparedAt,
        approved_by: r.approvedBy,
        approved_at: r.approvedAt,
        paid_by: r.paidBy,
        paid_at: r.paidAt,
        lines,
      };
    });

    let settings: PayrollSettings | null = null;
    if (setRows[0]) {
      let byRole: Partial<Record<Role, number>> = {};
      try {
        byRole = JSON.parse(setRows[0].referralByRoleJson) as Partial<Record<Role, number>>;
      } catch {
        byRole = {};
      }
      settings = {
        referral_default: setRows[0].referralDefault,
        supervisor_penalty: setRows[0].supervisorPenalty,
        referral_by_role: byRole,
      };
    }

    const examPayments: StudyExamPayment[] = examPayRows.map((p) => ({
      id: p.externalId,
      user_id: p.userId,
      full_name: p.fullName,
      phone: p.phone,
      transaction_ref: p.transactionRef,
      amount: p.amount,
      status: p.status === 'approved' || p.status === 'rejected' ? p.status : 'pending',
      reviewer_note: p.reviewerNote,
      reviewed_by: p.reviewedBy,
      reviewed_at: p.reviewedAt,
      created_at: p.createdAt,
    }));

    return {
      salaries,
      adjustments,
      runs,
      settings,
      tuitionRecords: tuitionRows,
      examPayments,
    };
  } catch (error) {
    sanitizeDbError('readSqlFinanceLedger', error);
  }
}
