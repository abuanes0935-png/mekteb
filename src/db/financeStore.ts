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
  try {
    const linesJson = JSON.stringify(run.lines ?? []);
    await db
      .insert(financePayrollRuns)
      .values({
        externalId: run.id,
        month: run.month,
        status: run.status,
        preparedBy: run.prepared_by,
        preparedAt: run.prepared_at,
        approvedBy: run.approved_by ?? null,
        approvedAt: run.approved_at ?? null,
        paidBy: run.paid_by ?? null,
        paidAt: run.paid_at ?? null,
        linesJson,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: financePayrollRuns.month,
        set: {
          externalId: run.id,
          status: run.status,
          preparedBy: run.prepared_by,
          preparedAt: run.prepared_at,
          approvedBy: run.approved_by ?? null,
          approvedAt: run.approved_at ?? null,
          paidBy: run.paid_by ?? null,
          paidAt: run.paid_at ?? null,
          linesJson,
          updatedAt: new Date(),
        },
      });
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
      .onConflictDoUpdate({
        target: financeExamPayments.externalId,
        set: {
          status: payment.status,
          reviewerNote: payment.reviewer_note ?? null,
          reviewedBy: payment.reviewed_by ?? null,
          reviewedAt: payment.reviewed_at ?? null,
          updatedAt: new Date(),
        },
      });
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
  try {
    await upsertSqlPayrollSettings(input.settings);
    for (const s of input.salaries) {
      await upsertSqlSalary(s);
    }
    for (const adj of input.adjustments) {
      await upsertSqlAdjustment(adj);
    }
    for (const run of input.runs) {
      await upsertSqlPayrollRun(run);
    }
    for (const st of input.students) {
      await upsertSqlTuitionRecord(st, input.courses);
    }
    for (const pay of input.examPayments) {
      await upsertSqlExamPayment(pay);
    }
    for (const transaction of input.transactions) {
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
