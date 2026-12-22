import React, { useCallback, useEffect, useState } from 'react';
import { Banknote, Check, Eye, FileText, Pencil, Plus, Printer, RefreshCw, ShieldOff, Users, Wallet } from 'lucide-react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  Button,
  Card,
  DataTable,
  EmptyState,
  Field,
  Input,
  Modal,
  PageHeader,
  Select,
  StatCard,
  StatusTag,
  Textarea,
  cn,
} from '../components/ui.tsx';
import { apiFetch, apiFetchBlob, formatDate, useAppData, useToast } from '../lib/api.tsx';
import { useI18n } from '../lib/i18n.tsx';
import { isValidRole, perms } from '../shared/roles.ts';
import { getStaffAttendanceDate } from '../shared/staffAttendanceDate.ts';
import { CommissionAdminPanel } from '../components/CommissionAdminPanel.tsx';
import { CommissionAdjustmentPanel } from '../components/CommissionAdjustmentPanel.tsx';
import type {
  FinanceTransaction,
  PayrollAdjustment,
  PayrollRun,
  PayrollRunLine,
  PayrollSettings,
  PublicUser,
  Role,
  SalaryRecord,
  StudentStatus,
  StudentTuitionPayment,
} from '../shared/types.ts';

const ethiopiaDate = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Addis_Ababa' }).format(new Date());
const ethiopiaMonth = () => ethiopiaDate().slice(0, 7);

interface PayrollPayload {
  staffUsers: PublicUser[];
  activeStaffUsers: PublicUser[];
  salaries: SalaryRecord[];
  adjustments: PayrollAdjustment[];
  settings: PayrollSettings;
  runs: PayrollRun[];
}

interface CommissionRecord {
  id: string;
  source_event_id: string;
  rule_id: string;
  employee_id: string;
  employee_role: Role;
  contribution_evidence: string;
  eligible_base_etb: string | number;
  calculated_amount_etb: string | number;
  share_basis_points: number;
  currency: string;
  status: string;
  payroll_run_id: string | null;
  created_at: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_reason: string | null;
}

interface CommissionRecordsPayload {
  records: CommissionRecord[];
  scope: 'all' | 'own';
}

interface FinanceTuitionStudent {
  id: string;
  full_name: string;
  phone: string;
  course_id: string | null;
  course_title: string | null;
  enrollment_type: 'trial' | 'regular';
  paid_months: number;
  fee_amount_etb: number;
  resolved_fee_etb: number;
  status: StudentStatus;
  start_date: string | null;
  created_at: string;
}

interface FinanceTransactionsPayload {
  transactions: FinanceTransaction[];
}

interface TuitionArrears {
  student_id: string;
  student_name: string;
  student_phone: string;
  unpaid_months: string[];
  unpaid_month_count: number;
}

interface TuitionProofItem { id: string; student_id: string; student_name: string; student_phone: string; amount_etb: number; covered_month: string; payment_method: 'telebirr' | 'bank'; reference: string | null; paid_at: string; status: 'pending' | 'approved' | 'rejected'; review_note: string | null; created_at: string; }

interface TuitionProofsPayload { proofs: TuitionProofItem[]; }

interface TuitionPaymentsPayload {
  payments: StudentTuitionPayment[];
  arrears: TuitionArrears[];
  current_month: string;
}

interface FinanceOverviewPayload {
  currentMonth: string;
  monthlyBasePayrollEtb: number;
  activePayrollStaffCount: number;
  currentMonthRunStatus: 'prepared' | 'approved' | 'paid' | 'not_prepared';
  currentMonthNetPayrollEtb: number;
  lastPaidRunMonth: string | null;
  lastPaidRunTotalEtb: number;
  tuitionApprovedEtb: number;
  tuitionPendingEtb: number;
  examPaymentsApprovedEtb: number;
  examPaymentsPendingCount: number;
  examPaymentsApprovedCount: number;
  pendingStudentsCount: number;
  activeStudentsCount: number;
  trialStudentsCount: number;
  students: FinanceTuitionStudent[];
}

function TuitionProofImage({ proofId, role }: { proofId: string; role: Role }) {
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    setImageUrl(null);
    setUnavailable(false);

    apiFetchBlob(`/api/finance/tuition-proofs/${encodeURIComponent(proofId)}/image`, { role })
      .then((blob) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setImageUrl(objectUrl);
      })
      .catch(() => {
        if (active) setUnavailable(true);
      });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [proofId, role]);

  if (unavailable) {
    return <p className="rounded-lg border border-border bg-muted px-3 py-4 text-center text-xs text-muted-foreground">Receipt image is unavailable. Refresh the queue and try again.</p>;
  }
  if (!imageUrl) {
    return <div className="rounded-lg border border-border bg-muted px-3 py-8 text-center text-xs text-muted-foreground">Loading private receipt image…</div>;
  }
  return (
    <a href={imageUrl} target="_blank" rel="noreferrer" className="block">
      <img src={imageUrl} alt="Student payment receipt" className="max-h-72 w-full rounded-lg border border-border object-contain bg-muted" />
    </a>
  );
}

export function PayrollPage() {
  const { role } = useParams<{ role: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { t, roleLabel } = useI18n();
  const { nameOf, refresh } = useAppData();
  const toast = useToast();

  const activeRole = isValidRole(role) ? role : 'supervisor';
  const canViewAll = perms.viewAllSalaries(activeRole);
  const canViewOwn = perms.viewOwnSalary(activeRole);
  const canSetMoney = perms.setSalariesBonusesPenalties(activeRole);
  const canPrepare = perms.preparePayroll(activeRole);
  const canApprove = perms.approvePayroll(activeRole);
  const canMarkPaid = perms.markPayrollPaid(activeRole);
  const canWaive = perms.waivePenalty(activeRole);
  const canApproveStudent = perms.approveStudentRegistration(activeRole);
  const canEditStudent = perms.registerStudents(activeRole);

  const initialTabParam = searchParams.get('tab');
  const [data, setData] = useState<PayrollPayload | null>(null);
  const [commissionRecords, setCommissionRecords] = useState<CommissionRecord[]>([]);
  const [commissionUnavailable, setCommissionUnavailable] = useState(false);
  const [overview, setOverview] = useState<FinanceOverviewPayload | null>(null);
  const [overviewUnavailable, setOverviewUnavailable] = useState(false);
  const [transactions, setTransactions] = useState<FinanceTransaction[]>([]);
  const [transactionsUnavailable, setTransactionsUnavailable] = useState(false);
  const [tuitionPayments, setTuitionPayments] = useState<StudentTuitionPayment[]>([]);
  const [tuitionPaymentsUnavailable, setTuitionPaymentsUnavailable] = useState(false);
  const [tuitionProofs, setTuitionProofs] = useState<TuitionProofItem[]>([]);
  const [tuitionProofsUnavailable, setTuitionProofsUnavailable] = useState(false);
  const [tuitionArrears, setTuitionArrears] = useState<TuitionArrears[]>([]);
  const [tuitionPaymentForm, setTuitionPaymentForm] = useState({
    student_id: '',
    amount_etb: '',
    covered_month: ethiopiaMonth(),
    payment_method: 'cash' as 'cash' | 'telebirr' | 'bank' | 'other',
    reference: '',
    paid_at: ethiopiaDate(),
  });
  const [transactionFrom, setTransactionFrom] = useState(() => `${ethiopiaMonth()}-01`);
  const [transactionTo, setTransactionTo] = useState(() => ethiopiaDate());
  const [transactionGrouping, setTransactionGrouping] = useState<'day' | 'month' | 'year'>('day');
  const [transactionForm, setTransactionForm] = useState({
    type: 'income' as 'income' | 'expense',
    category: '',
    amount_etb: '',
    description: '',
    payment_method: 'cash' as 'cash' | 'telebirr' | 'bank' | 'other',
    reference: '',
    occurred_at: ethiopiaDate(),
  });
  const [transactionRequest, setTransactionRequest] = useState<{ fingerprint: string; key: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const canViewCommission = perms.viewAllCommissionRecords(activeRole) || perms.viewOwnCommissionRecords(activeRole);
  const [tab, setTab] = useState<'runs' | 'tuition' | 'transactions' | 'salaries' | 'adjustments' | 'settings' | 'mySlips' | 'commission'>(() => {
    if (canViewAll && initialTabParam === 'tuition') return 'tuition';
    return canViewAll ? 'runs' : 'mySlips';
  });
  const [tuitionFilter, setTuitionFilter] = useState<'all' | 'pending' | 'approved'>('all');
  const [tuitionTarget, setTuitionTarget] = useState<FinanceTuitionStudent | null>(null);
  const [tuitionForm, setTuitionForm] = useState({
    enrollment_type: 'regular' as 'trial' | 'regular',
    paid_months: '1',
    fee_amount_etb: '1500',
  });
  const [selectedMonth, setSelectedMonth] = useState(() => ethiopiaMonth());
  const [busy, setBusy] = useState(false);

  // Modals
  const [salaryModal, setSalaryModal] = useState(false);
  const [salaryForm, setSalaryForm] = useState({
    user_id: '',
    monthly_salary: '',
    effective_from: ethiopiaDate(),
  });

  const [adjModal, setAdjModal] = useState(false);
  const [adjForm, setAdjForm] = useState({
    user_id: '',
    month: ethiopiaMonth(),
    type: 'bonus' as 'bonus' | 'deduction',
    amount: '',
    reason: '',
  });

  const [waiveTarget, setWaiveTarget] = useState<PayrollAdjustment | null>(null);
  const [waiveReason, setWaiveReason] = useState('');

  const [slipDetail, setSlipDetail] = useState<{ run: PayrollRun; line: PayrollRunLine } | null>(null);
  const [detailStaffId, setDetailStaffId] = useState<string | null>(null);

  const [settingsForm, setSettingsForm] = useState<PayrollSettings>({
    referral_default: 150,
    referral_by_role: {},
    supervisor_penalty: 200,
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [res, overviewRes, transactionsRes, tuitionPaymentsRes, tuitionProofsRes, commissionRes] = await Promise.all([
        apiFetch<PayrollPayload>('/api/payroll', { role: activeRole }),
        canViewAll
          ? apiFetch<FinanceOverviewPayload>('/api/finance/overview', { role: activeRole }).then((payload) => ({ data: payload, unavailable: false })).catch(() => ({ data: null, unavailable: true }))
          : Promise.resolve({ data: null, unavailable: false }),
        canViewAll
          ? apiFetch<FinanceTransactionsPayload>(`/api/finance/transactions?from=${encodeURIComponent(transactionFrom)}&to=${encodeURIComponent(transactionTo)}`, { role: activeRole }).then((payload) => ({ ...payload, unavailable: false })).catch(() => ({ transactions: [], unavailable: true }))
          : Promise.resolve({ transactions: [], unavailable: false }),
        canViewAll
          ? apiFetch<TuitionPaymentsPayload>('/api/finance/tuition-payments', { role: activeRole }).then((payload) => ({ ...payload, unavailable: false })).catch(() => ({ payments: [], arrears: [], current_month: ethiopiaMonth(), unavailable: true }))
          : Promise.resolve({ payments: [], arrears: [], current_month: ethiopiaMonth(), unavailable: false }),
        canViewAll
          ? apiFetch<TuitionProofsPayload>('/api/finance/tuition-proofs', { role: activeRole }).then((payload) => ({ ...payload, unavailable: false })).catch(() => ({ proofs: [], unavailable: true }))
          : Promise.resolve({ proofs: [], unavailable: false }),
        canViewCommission
          ? apiFetch<CommissionRecordsPayload>('/api/commission/records', { role: activeRole }).then((payload) => ({ ...payload, unavailable: false })).catch(() => ({ records: [], scope: 'own' as const, unavailable: true }))
          : Promise.resolve({ records: [], scope: 'own' as const, unavailable: false }),
      ]);
      setData(res);
      setOverview(overviewRes.data);
      setOverviewUnavailable(overviewRes.unavailable);
      setTransactions(transactionsRes.transactions ?? []);
      setTransactionsUnavailable(transactionsRes.unavailable);
      setTuitionPayments(tuitionPaymentsRes.payments ?? []);
      setTuitionPaymentsUnavailable(tuitionPaymentsRes.unavailable);
      setTuitionProofs(tuitionProofsRes.proofs ?? []);
      setTuitionProofsUnavailable(tuitionProofsRes.unavailable);
      setTuitionArrears(tuitionPaymentsRes.arrears ?? []);
      setCommissionRecords(commissionRes.records ?? []);
      setCommissionUnavailable(commissionRes.unavailable);
      setSettingsForm({
        referral_default: res?.settings?.referral_default ?? 150,
        referral_by_role: res?.settings?.referral_by_role ?? {},
        supervisor_penalty: res?.settings?.supervisor_penalty ?? 200,
      });
      if (res.activeStaffUsers.length > 0) {
        const firstId = res.activeStaffUsers[0].id;
        setSalaryForm((prev) => (prev.user_id ? prev : { ...prev, user_id: firstId }));
        setAdjForm((prev) => (prev.user_id ? prev : { ...prev, user_id: firstId }));
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [activeRole, canViewAll, canViewCommission, toast, transactionFrom, transactionTo]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const param = searchParams.get('tab');
    if (canViewAll && param === 'tuition') {
      setTab('tuition');
    }
  }, [canViewAll, searchParams]);

  function handleExportTransactions() {
    const header = ['Date', 'Type', 'Category', 'Description', 'Payment method', 'Reference', 'Amount ETB'];
    // Prevent spreadsheet formula injection from user-controlled text fields.
    const safeCsvText = (value: string) => /^\s*[=+\-@]/.test(value) ? "'" + value : value;
    const rows = transactions.map((item) => [
      getStaffAttendanceDate(item.occurred_at) ?? '—', item.type, safeCsvText(item.category), safeCsvText(item.description),
      safeCsvText(item.payment_method), safeCsvText(item.reference ?? ''), item.amount_etb.toFixed(2),
    ]);
    const csv = [header, ...rows].map((row) => row.map((value) => `"${String(value).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `finance-transactions-${transactionFrom}-to-${transactionTo}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  function handlePrintTuitionReceipt(payment: StudentTuitionPayment) {
    const popup = window.open('', '_blank', 'width=720,height=760');
    if (!popup) {
      toast.error(t('popupBlocked'));
      return;
    }
    const htmlEntities: Record<string, string> = {
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    };
    const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => htmlEntities[char] ?? char);
    const rows = [
      [t('student'), payment.student_name],
      [t('phone'), payment.student_phone],
      [t('coveredMonth'), payment.covered_month],
      [t('transactionDate'), formatDate(payment.paid_at)],
      [t('paymentMethod'), payment.payment_method],
      [t('transactionReference'), payment.reference || '—'],
      [t('amountEtb'), `${payment.amount_etb.toLocaleString()} ${t('birr')}`],
    ];
    popup.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(payment.receipt_no)}</title><style>
      body{font-family:Arial,sans-serif;padding:36px;color:#172033}main{max-width:620px;margin:auto;border:1px solid #ddd;padding:28px}
      h1{text-align:center;margin:0 0 6px}p{text-align:center;color:#555;margin:0 0 24px}.receipt{font-size:20px;font-weight:bold;text-align:center;margin:20px}
      table{width:100%;border-collapse:collapse}td{padding:11px 8px;border-bottom:1px solid #eee}td:first-child{color:#555;width:42%}
      footer{margin-top:28px;text-align:center;color:#666;font-size:12px}
    </style></head><body><main><h1>Al-Falah Academy</h1><p>${escapeHtml(t('tuitionPaymentHistory'))}</p>
      <div class="receipt">${escapeHtml(payment.receipt_no)}</div><table>${rows.map(([label, value]) => `<tr><td>${escapeHtml(label)}</td><td>${escapeHtml(value)}</td></tr>`).join('')}</table>
      <footer>Al-Falah Academy · ${escapeHtml(t('printReceipt'))}</footer></main><script>window.onload=()=>window.print()</script></body></html>`);
    popup.document.close();
  }

  async function handleReviewTuitionProof(proofId: string, decision: 'approve' | 'reject') {
    setBusy(true);
    try {
      await apiFetch(`/api/finance/tuition-proofs/${proofId}/review`, {
        method: 'POST',
        role: activeRole,
        body: JSON.stringify({ decision }),
      });
      toast.success(decision === 'approve' ? 'Payment proof approved' : 'Payment proof rejected');
      await load();
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveTuitionPayment(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch('/api/finance/tuition-payments', {
        method: 'POST',
        role: activeRole,
        body: JSON.stringify({ ...tuitionPaymentForm, amount_etb: Number(tuitionPaymentForm.amount_etb) }),
      });
      toast.success(t('saved'));
      setTuitionPaymentForm((prev) => ({ ...prev, amount_etb: '', reference: '' }));
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveTransaction(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const requestPayload = {
      ...transactionForm,
      amount_etb: Number(transactionForm.amount_etb),
    };
    const fingerprint = JSON.stringify(requestPayload);
    let savedRequest: { fingerprint: string; key: string } | null = null;
    try {
      const raw = sessionStorage.getItem('al-falah-finance-transaction-request');
      if (raw) savedRequest = JSON.parse(raw) as { fingerprint: string; key: string };
    } catch {
      savedRequest = null;
    }
    const previousRequest = transactionRequest?.fingerprint === fingerprint
      ? transactionRequest
      : savedRequest?.fingerprint === fingerprint ? savedRequest : null;
    const requestKey = previousRequest?.key ?? crypto.randomUUID();
    const currentRequest = { fingerprint, key: requestKey };
    setTransactionRequest(currentRequest);
    try {
      sessionStorage.setItem('al-falah-finance-transaction-request', JSON.stringify(currentRequest));
    } catch {
      // The in-memory key still protects retries while this page remains open.
    }
    try {
      await apiFetch('/api/finance/transactions', {
        method: 'POST',
        role: activeRole,
        body: JSON.stringify({
          ...requestPayload,
          idempotency_key: requestKey,
        }),
      });
      setTransactionRequest(null);
      try {
        sessionStorage.removeItem('al-falah-finance-transaction-request');
      } catch {
        // The request has already been confirmed by the server.
      }
      toast.success(t('saved'));
      setTransactionForm((prev) => ({
        ...prev,
        category: '',
        amount_etb: '',
        description: '',
        reference: '',
        occurred_at: ethiopiaDate(),
      }));
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handlePrepareRun() {
    setBusy(true);
    try {
      await apiFetch('/api/payroll/runs/prepare', {
        method: 'POST',
        role: activeRole,
        body: JSON.stringify({ month: selectedMonth }),
      });
      toast.success(t('saved'));
      await load();
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleRunAction(runId: string, action: 'approve' | 'pay') {
    setBusy(true);
    try {
      await apiFetch(`/api/payroll/runs/${runId}/${action}`, {
        method: 'POST',
        role: activeRole,
      });
      toast.success(t('saved'));
      await load();
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveSalary(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch('/api/payroll/salaries', {
        method: 'POST',
        role: activeRole,
        body: JSON.stringify({
          user_id: salaryForm.user_id,
          monthly_salary: Number(salaryForm.monthly_salary),
          effective_from: salaryForm.effective_from,
        }),
      });
      toast.success(t('saved'));
      setSalaryModal(false);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveAdjustment(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch('/api/payroll/adjustments', {
        method: 'POST',
        role: activeRole,
        body: JSON.stringify({
          ...adjForm,
          amount: Number(adjForm.amount),
        }),
      });
      toast.success(t('saved'));
      setAdjModal(false);
      setAdjForm((prev) => ({ ...prev, amount: '', reason: '' }));
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleWaive(e: React.FormEvent) {
    e.preventDefault();
    if (!waiveTarget) return;
    setBusy(true);
    try {
      await apiFetch(`/api/payroll/adjustments/${waiveTarget.id}/waive`, {
        method: 'POST',
        role: activeRole,
        body: JSON.stringify({ waive_reason: waiveReason }),
      });
      toast.success(t('saved'));
      setWaiveTarget(null);
      setWaiveReason('');
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch('/api/payroll/settings', {
        method: 'PUT',
        role: activeRole,
        body: JSON.stringify(settingsForm),
      });
      toast.success(t('saved'));
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleApproveStudent(st: FinanceTuitionStudent) {
    setBusy(true);
    try {
      await apiFetch(`/api/students/${st.id}`, {
        method: 'PATCH',
        role: activeRole,
        body: JSON.stringify({ status: 'approved' }),
      });
      toast.success(t('saved'));
      await load();
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdateTuition(e: React.FormEvent) {
    e.preventDefault();
    if (!tuitionTarget) return;
    setBusy(true);
    try {
      await apiFetch(`/api/students/${tuitionTarget.id}`, {
        method: 'PATCH',
        role: activeRole,
        body: JSON.stringify({
          enrollment_type: tuitionForm.enrollment_type,
          paid_months: tuitionForm.enrollment_type === 'trial' ? 0 : Number(tuitionForm.paid_months || 1),
          fee_amount_etb: tuitionForm.enrollment_type === 'trial' ? 0 : Number(tuitionForm.fee_amount_etb || 0),
        }),
      });
      toast.success(t('saved'));
      setTuitionTarget(null);
      await load();
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const tabs: Array<{ key: typeof tab; label: string; show: boolean }> = [
    { key: 'runs', label: t('runs'), show: canViewAll },
    { key: 'tuition', label: t('tuitionLedgerTab'), show: canViewAll },
    { key: 'transactions', label: t('financeTransactionsTab'), show: canViewAll },
    { key: 'salaries', label: t('salaries'), show: canViewAll },
    { key: 'adjustments', label: t('adjustments'), show: canViewAll },
    { key: 'commission', label: 'Commission', show: canViewCommission },
    { key: 'settings', label: t('settings'), show: canSetMoney },
    { key: 'mySlips', label: t('mySlips'), show: canViewOwn },
  ];

  const selectTab = (next: typeof tab) => {
    setTab(next);
    if (next === 'tuition') {
      setSearchParams({ tab: 'tuition' }, { replace: true });
    } else if (searchParams.has('tab')) {
      setSearchParams({}, { replace: true });
    }
  };

  const currentSalaryOf = (userId: string) => {
    if (!data) return 0;
    const sorted = data.salaries
      .filter((s) => s.user_id === userId)
      .sort((a, b) => (a.effective_from < b.effective_from ? 1 : -1));
    return sorted[0]?.monthly_salary ?? 0;
  };

  const activeRun = data?.runs.find((r) => r.month === selectedMonth);
  const filteredTuitionStudents = (overview?.students ?? []).filter((s) =>
    tuitionFilter === 'all' ? true : s.status === tuitionFilter
  );
  const transactionReportRows = Object.values(transactions.reduce<Record<string, { period: string; income: number; expense: number }>>((groups, item) => {
    const date = getStaffAttendanceDate(item.occurred_at) ?? '—';
    const period = transactionGrouping === 'year' ? date.slice(0, 4) : transactionGrouping === 'month' ? date.slice(0, 7) : date;
    if (!groups[period]) groups[period] = { period, income: 0, expense: 0 };
    groups[period][item.type] += item.amount_etb;
    return groups;
  }, {})).sort((a, b) => b.period.localeCompare(a.period));

  return (
    <div>
      <PageHeader
        title={canViewAll ? t('financePayroll') : t('payroll')}
        sub={canViewAll ? t('financeManagementSub') : t('payrollSub')}
        actions={
          <>
            {canSetMoney && tab === 'salaries' && (
              <Button onClick={() => setSalaryModal(true)}>
                <Plus className="size-4" />
                {t('setSalary')}
              </Button>
            )}
            {canSetMoney && tab === 'adjustments' && (
              <Button onClick={() => setAdjModal(true)}>
                <Plus className="size-4" />
                {t('addAdjustment')}
              </Button>
            )}
          </>
        }
      />

      {canViewAll && overviewUnavailable && (
        <div role="status" className="mb-5 rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-foreground">
          {t('financeOverviewUnavailable')}
        </div>
      )}

      {canViewAll && overview && (
        <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard
            label={t('monthlyBasePayroll')}
            value={`${overview.monthlyBasePayrollEtb.toLocaleString()} ${t('birr')}`}
            icon={Wallet}
            hint={t('ustazIncludedNote')}
            active={tab === 'salaries'}
            onClick={() => selectTab('salaries')}
          />
          <StatCard
            label={t('approvedTuitionRevenue')}
            value={`${overview.tuitionApprovedEtb.toLocaleString()} ${t('birr')}`}
            icon={Banknote}
            hint={`${overview.activeStudentsCount} ${t('activeStudents')}`}
            active={tab === 'tuition' && tuitionFilter !== 'pending'}
            onClick={() => {
              setTuitionFilter('approved');
              selectTab('tuition');
            }}
          />
          <StatCard
            label={t('pendingTuitionRevenue')}
            value={`${overview.tuitionPendingEtb.toLocaleString()} ${t('birr')}`}
            icon={Users}
            hint={`${overview.pendingStudentsCount} ${t('pending')}`}
            active={tab === 'tuition' && tuitionFilter === 'pending'}
            onClick={() => {
              setTuitionFilter('pending');
              selectTab('tuition');
            }}
          />
          <StatCard
            label={t('examPaymentsTotal')}
            value={`${overview.examPaymentsApprovedEtb.toLocaleString()} ${t('birr')}`}
            icon={FileText}
            hint={
              overview.examPaymentsPendingCount > 0
                ? `${overview.examPaymentsPendingCount} ${t('pending')}`
                : t('openExamPayments')
            }
            onClick={
              perms.manageStudyPayments(activeRole)
                ? () => navigate(`/app/${activeRole}/study/manage`)
                : undefined
            }
          />
        </div>
      )}

      <div className="mb-5 flex flex-wrap gap-1 rounded-lg bg-muted p-1 w-fit">
        {tabs
          .filter((item) => item.show)
          .map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => selectTab(item.key)}
              className={cn(
                'whitespace-nowrap rounded-md px-3.5 py-1.5 text-sm font-medium transition-colors',
                tab === item.key
                  ? 'bg-card text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {item.label}
            </button>
          ))}
      </div>

      {loading || !data ? (
        <Card>
          <EmptyState message="…" />
        </Card>
      ) : (
        <>
          {/* INCOME & EXPENSE TRANSACTIONS TAB */}
          {tab === 'transactions' && canViewAll && (
            <div className="space-y-5">
              <Card>
                <div className="mb-4">
                  <h2 className="text-base font-semibold text-foreground">{t('addFinanceTransaction')}</h2>
                  <p className="mt-1 text-xs text-muted-foreground">{t('financeTransactionNote')}</p>
                </div>
                <form onSubmit={handleSaveTransaction} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <Field label={t('transactionType')}>
                    <Select value={transactionForm.type} onChange={(e) => setTransactionForm((p) => ({ ...p, type: e.target.value === 'expense' ? 'expense' : 'income' }))}>
                      <option value="income">{t('income')}</option>
                      <option value="expense">{t('expense')}</option>
                    </Select>
                  </Field>
                  <Field label={t('transactionCategory')}>
                    <Input required maxLength={80} value={transactionForm.category} onChange={(e) => setTransactionForm((p) => ({ ...p, category: e.target.value }))} placeholder={t('transactionCategoryPlaceholder')} />
                  </Field>
                  <Field label={t('amountEtb')}>
                    <Input required type="number" min="0.01" max="100000000" step="0.01" value={transactionForm.amount_etb} onChange={(e) => setTransactionForm((p) => ({ ...p, amount_etb: e.target.value }))} />
                  </Field>
                  <Field label={t('paymentMethod')}>
                    <Select value={transactionForm.payment_method} onChange={(e) => setTransactionForm((p) => ({ ...p, payment_method: e.target.value as typeof p.payment_method }))}>
                      <option value="cash">{t('cash')}</option>
                      <option value="telebirr">Telebirr</option>
                      <option value="bank">{t('bankTransfer')}</option>
                      <option value="other">{t('other')}</option>
                    </Select>
                  </Field>
                  <Field label={t('transactionDate')}>
                    <Input required type="date" value={transactionForm.occurred_at} onChange={(e) => setTransactionForm((p) => ({ ...p, occurred_at: e.target.value }))} />
                  </Field>
                  <Field label={t('transactionReference')}>
                    <Input maxLength={120} value={transactionForm.reference} onChange={(e) => setTransactionForm((p) => ({ ...p, reference: e.target.value }))} />
                  </Field>
                  <div className="sm:col-span-2 lg:col-span-3">
                    <Field label={t('description')}>
                      <Textarea required rows={2} maxLength={500} value={transactionForm.description} onChange={(e) => setTransactionForm((p) => ({ ...p, description: e.target.value }))} />
                    </Field>
                  </div>
                  <div className="sm:col-span-2 lg:col-span-3 flex justify-end">
                    <Button type="submit" disabled={busy || !transactionForm.category.trim() || !transactionForm.description.trim() || !(Number(transactionForm.amount_etb) > 0)}>
                      <Plus className="size-4" />
                      {t('saveTransaction')}
                    </Button>
                  </div>
                </form>
              </Card>

              <Card>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 sm:items-end">
                  <Field label={t('from')}>
                    <Input type="date" value={transactionFrom} max={transactionTo || undefined} onChange={(e) => setTransactionFrom(e.target.value)} />
                  </Field>
                  <Field label={t('to')}>
                    <Input type="date" value={transactionTo} min={transactionFrom || undefined} onChange={(e) => setTransactionTo(e.target.value)} />
                  </Field>
                  <Field label={t('reportGrouping')}>
                    <Select value={transactionGrouping} onChange={(e) => setTransactionGrouping(e.target.value as typeof transactionGrouping)}>
                      <option value="day">{t('daily')}</option>
                      <option value="month">{t('monthly')}</option>
                      <option value="year">{t('yearly')}</option>
                    </Select>
                  </Field>
                  <Button type="button" variant="outline" onClick={handleExportTransactions} disabled={transactions.length === 0}>{t('exportCsv')}</Button>
                </div>
              </Card>

              <div className="grid gap-3 sm:grid-cols-3">
                <StatCard label={t('totalIncome')} value={transactionsUnavailable ? '—' : `${transactions.filter((x) => x.type === 'income').reduce((n, x) => n + x.amount_etb, 0).toLocaleString()} ${t('birr')}`} icon={Banknote} />
                <StatCard label={t('totalExpenses')} value={transactionsUnavailable ? '—' : `${transactions.filter((x) => x.type === 'expense').reduce((n, x) => n + x.amount_etb, 0).toLocaleString()} ${t('birr')}`} icon={Wallet} />
                <StatCard label={t('netCashFlow')} value={transactionsUnavailable ? '—' : `${(transactions.reduce((n, x) => n + (x.type === 'income' ? x.amount_etb : -x.amount_etb), 0)).toLocaleString()} ${t('birr')}`} icon={FileText} />
              </div>

              <Card>
                <h2 className="mb-3 font-semibold text-foreground">{t('reportSummary')}</h2>
                {transactionsUnavailable ? <EmptyState message={t('financeLedgerUnavailable')} /> : transactionReportRows.length === 0 ? <EmptyState message={t('noTransactionsYet')} /> : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[520px] text-left text-sm">
                      <thead><tr className="border-b border-border text-xs text-muted-foreground">
                        <th className="px-2 py-2">{t('period')}</th><th className="px-2 py-2 text-right">{t('income')}</th><th className="px-2 py-2 text-right">{t('expense')}</th><th className="px-2 py-2 text-right">{t('netCashFlow')}</th>
                      </tr></thead>
                      <tbody>{transactionReportRows.map((row) => (
                        <tr key={row.period} className="border-b border-border/70 last:border-0">
                          <td className="px-2 py-3 font-medium">{row.period}</td>
                          <td className="px-2 py-3 text-right font-mono tabular-nums">{row.income.toLocaleString()} {t('birr')}</td>
                          <td className="px-2 py-3 text-right font-mono tabular-nums">{row.expense.toLocaleString()} {t('birr')}</td>
                          <td className="px-2 py-3 text-right font-mono font-semibold tabular-nums">{(row.income - row.expense).toLocaleString()} {t('birr')}</td>
                        </tr>
                      ))}</tbody>
                    </table>
                  </div>
                )}
              </Card>

              <Card>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-semibold text-foreground">{t('transactionHistory')}</h2>
                  <span className="text-xs text-muted-foreground">{transactions.length} {t('records')}</span>
                </div>
                {transactionsUnavailable ? (
                  <EmptyState message={t('financeLedgerUnavailable')} />
                ) : transactions.length === 0 ? (
                  <EmptyState message={t('noTransactionsYet')} />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[760px] text-left text-sm">
                      <thead><tr className="border-b border-border text-xs text-muted-foreground">
                        <th className="px-2 py-2">{t('transactionDate')}</th>
                        <th className="px-2 py-2">{t('transactionType')}</th>
                        <th className="px-2 py-2">{t('transactionCategory')}</th>
                        <th className="px-2 py-2">{t('description')}</th>
                        <th className="px-2 py-2">{t('paymentMethod')}</th>
                        <th className="px-2 py-2">{t('transactionReference')}</th>
                        <th className="px-2 py-2 text-right">{t('amountEtb')}</th><th className="px-2 py-2">{t('actions')}</th>
                      </tr></thead>
                      <tbody>
                        {transactions.map((item) => (
                          <tr key={item.id} className="border-b border-border/70 last:border-0">
                            <td className="px-2 py-3 whitespace-nowrap">{formatDate(item.occurred_at)}</td>
                            <td className="px-2 py-3"><StatusTag status={item.type} /></td>
                            <td className="px-2 py-3">{item.category}</td>
                            <td className="px-2 py-3 max-w-xs">{item.description}</td>
                            <td className="px-2 py-3">{item.payment_method}</td>
                            <td className="px-2 py-3 font-mono text-xs">{item.reference || '—'}</td>
                            <td className={cn('px-2 py-3 text-right font-mono font-semibold tabular-nums', item.type === 'income' ? 'text-success' : 'text-destructive')}>
                              {item.type === 'expense' ? '−' : '+'}{item.amount_etb.toLocaleString()} {t('birr')}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
            </div>
          )}

          {/* RUNS TAB */}
          {tab === 'runs' && (
            <div className="space-y-6">
              <Card>
                <div className="flex flex-wrap items-end justify-between gap-4">
                  <div className="flex flex-wrap items-end gap-4">
                    <Field label={t('selectMonth')}>
                      <Input
                        type="month"
                        value={selectedMonth}
                        onChange={(e) => setSelectedMonth(e.target.value)}
                      />
                    </Field>
                    {activeRun && (
                      <div className="pb-2">
                        <StatusTag status={activeRun.status} />
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {canPrepare && (!activeRun || activeRun.status === 'prepared') && (
                      <Button onClick={handlePrepareRun} disabled={busy}>
                        <RefreshCw className="size-4" />
                        {activeRun ? t('reprepare') : t('prepare')}
                      </Button>
                    )}
                    {canApprove && activeRun?.status === 'prepared' && (
                      <Button onClick={() => handleRunAction(activeRun.id, 'approve')} disabled={busy}>
                        <Check className="size-4" />
                        {t('approve')}
                      </Button>
                    )}
                    {canMarkPaid && activeRun?.status === 'approved' && (
                      <Button onClick={() => handleRunAction(activeRun.id, 'pay')} disabled={busy}>
                        <Check className="size-4" />
                        {t('markPaid')}
                      </Button>
                    )}
                  </div>
                </div>

                <div className="mt-6">
                  {!activeRun ? (
                    <EmptyState />
                  ) : (
                    <DataTable
                      rows={activeRun.lines}
                      total
                      cols={[
                        {
                          key: 'staff',
                          label: t('staffMember'),
                          value: (l) => nameOf(l.user_id),
                          render: (l) => (
                            <button
                              type="button"
                              onClick={() => setDetailStaffId(l.user_id)}
                              className="font-medium text-primary hover:underline text-left"
                            >
                              {nameOf(l.user_id)}
                            </button>
                          ),
                        },
                        {
                          key: 'base',
                          label: `${t('base')} (${t('birr')})`,
                          numeric: true,
                          value: (l) => l.base,
                          render: (l) => l.base.toLocaleString(),
                        },
                        {
                          key: 'bonuses',
                          label: `${t('bonuses')} (${t('birr')})`,
                          numeric: true,
                          value: (l) => l.bonuses,
                          render: (l) => l.bonuses.toLocaleString(),
                        },
                        {
                          key: 'deductions',
                          label: `${t('deductions')} (${t('birr')})`,
                          numeric: true,
                          value: (l) => l.deductions,
                          render: (l) => l.deductions.toLocaleString(),
                        },
                        {
                          key: 'net',
                          label: `${t('net')} (${t('birr')})`,
                          numeric: true,
                          value: (l) => l.net,
                          render: (l) => <strong>{l.net.toLocaleString()}</strong>,
                        },
                        {
                          key: 'paid',
                          label: t('status'),
                          value: (l) => (l.paid ? t('paid') : t('unpaid')),
                          render: (l) => <StatusTag status={l.paid ? 'paid' : 'unpaid'} />,
                        },
                        {
                          key: 'slip',
                          label: t('slip'),
                          value: () => '',
                          render: (l) => (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => setSlipDetail({ run: activeRun, line: l })}
                            >
                              <Eye className="size-3.5" />
                              {t('slip')}
                            </Button>
                          ),
                        },
                      ]}
                    />
                  )}
                </div>
              </Card>

              {data.runs.length > 0 && (
                <Card>
                  <h2 className="mb-3 text-sm font-semibold text-muted-foreground">{t('history')}</h2>
                  <div className="divide-y divide-border">
                    {data.runs.map((r) => (
                      <div
                        key={r.id}
                        className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm"
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedMonth(r.month)}
                          className="font-mono font-semibold text-primary hover:underline"
                        >
                          {r.month}
                        </button>
                        <div className="flex items-center gap-4">
                          <span className="font-mono tabular-nums text-muted-foreground">
                            {r.lines.reduce((s, l) => s + l.net, 0).toLocaleString()} {t('birr')}
                          </span>
                          <StatusTag status={r.status} />
                        </div>
                      </div>
                    ))}
                  </div>
                </Card>
              )}
            </div>
          )}

          {/* TUITION & REVENUE TAB */}
          {tab === 'tuition' && canViewAll && (
            <div className="space-y-5">
              <Card>
                <div className="mb-4">
                  <h2 className="text-base font-semibold text-foreground">{t('recordTuitionPayment')}</h2>
                  <p className="mt-1 text-xs text-muted-foreground">{t('tuitionPaymentNote')}</p>
                </div>
                <form onSubmit={handleSaveTuitionPayment} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <Field label={t('student')}>
                    <Select required value={tuitionPaymentForm.student_id} onChange={(e) => setTuitionPaymentForm((p) => ({ ...p, student_id: e.target.value }))}>
                      <option value="">{t('selectStudent')}</option>
                      {(overview?.students ?? []).filter((student) => student.status === 'approved' && student.enrollment_type !== 'trial').map((student) => (
                        <option key={student.id} value={student.id}>{student.full_name} — {student.phone}</option>
                      ))}
                    </Select>
                  </Field>
                  <Field label={t('amountEtb')}>
                    <Input required type="number" min="0.01" max="100000000" step="0.01" value={tuitionPaymentForm.amount_etb} onChange={(e) => setTuitionPaymentForm((p) => ({ ...p, amount_etb: e.target.value }))} />
                  </Field>
                  <Field label={t('coveredMonth')}>
                    <Input required type="month" value={tuitionPaymentForm.covered_month} onChange={(e) => setTuitionPaymentForm((p) => ({ ...p, covered_month: e.target.value }))} />
                  </Field>
                  <Field label={t('paymentMethod')}>
                    <Select value={tuitionPaymentForm.payment_method} onChange={(e) => setTuitionPaymentForm((p) => ({ ...p, payment_method: e.target.value as typeof p.payment_method }))}>
                      <option value="cash">{t('cash')}</option><option value="telebirr">Telebirr</option><option value="bank">{t('bankTransfer')}</option><option value="other">{t('other')}</option>
                    </Select>
                  </Field>
                  <Field label={t('transactionDate')}>
                    <Input required type="date" value={tuitionPaymentForm.paid_at} onChange={(e) => setTuitionPaymentForm((p) => ({ ...p, paid_at: e.target.value }))} />
                  </Field>
                  <Field label={t('transactionReference')}>
                    <Input maxLength={120} value={tuitionPaymentForm.reference} onChange={(e) => setTuitionPaymentForm((p) => ({ ...p, reference: e.target.value }))} />
                  </Field>
                  <div className="sm:col-span-2 lg:col-span-3 flex justify-end">
                    <Button type="submit" disabled={busy || !tuitionPaymentForm.student_id || !(Number(tuitionPaymentForm.amount_etb) > 0)}>
                      <Plus className="size-4" />{t('saveTuitionPayment')}
                    </Button>
                  </div>
                </form>
              </Card>
              <Card>
                <div className="mb-3 flex items-center justify-between gap-2">
                  <h2 className="font-semibold text-foreground">Student payment receipt review</h2>
                  <span className="text-xs text-muted-foreground">{tuitionProofsUnavailable ? '—' : `${tuitionProofs.filter((proof) => proof.status === 'pending').length} pending`}</span>
                </div>
                {tuitionProofsUnavailable ? <EmptyState message={t('financeRecordsUnavailable')} /> : tuitionProofs.filter((proof) => proof.status === 'pending').length === 0 ? <EmptyState message="No payment receipts waiting for review." /> : (
                  <div className="grid gap-4 md:grid-cols-2">
                    {tuitionProofs.filter((proof) => proof.status === 'pending').map((proof) => (
                      <div key={proof.id} className="rounded-xl border border-border p-3">
                        <div className="mb-2 flex flex-wrap items-start justify-between gap-2"><div><p className="font-semibold">{proof.student_name}</p><p className="text-xs text-muted-foreground">{proof.student_phone}</p></div><span className="rounded-full bg-amber-500/10 px-2 py-1 text-xs font-semibold text-amber-700">Pending</span></div>
                        <div className="mb-3 grid grid-cols-2 gap-2 text-xs"><p>Month: <strong>{proof.covered_month}</strong></p><p>Amount: <strong>{proof.amount_etb.toLocaleString()} ETB</strong></p><p>Method: {proof.payment_method}</p><p>Reference: {proof.reference || '—'}</p><p className="col-span-2">Paid: {formatDate(proof.paid_at)}</p></div>
                        <TuitionProofImage proofId={proof.id} role={activeRole} />
                        <div className="mt-3 flex flex-wrap justify-end gap-2"><Button size="sm" variant="outline" disabled={busy} onClick={() => handleReviewTuitionProof(proof.id, 'reject')}>Reject</Button><Button size="sm" disabled={busy} onClick={() => handleReviewTuitionProof(proof.id, 'approve')}><Check className="size-3.5" />Approve & issue receipt</Button></div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
              <Card>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-semibold text-foreground">{t('unpaidTuitionMonths')}</h2>
                  <span className="text-xs text-muted-foreground">{tuitionPaymentsUnavailable ? '—' : `${tuitionArrears.length} ${t('students')}`}</span>
                </div>
                <p className="mb-3 text-xs text-muted-foreground">{t('unpaidTuitionMonthsNote')}</p>
                {tuitionPaymentsUnavailable ? <EmptyState message={t('financeRecordsUnavailable')} /> : tuitionArrears.length === 0 ? <EmptyState message={t('noUnpaidTuitionMonths')} /> : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[620px] text-left text-sm">
                      <thead><tr className="border-b border-border text-xs text-muted-foreground">
                        <th className="px-2 py-2">{t('student')}</th>
                        <th className="px-2 py-2">{t('unpaidMonths')}</th>
                        <th className="px-2 py-2 text-right">{t('monthCount')}</th>
                      </tr></thead>
                      <tbody>{tuitionArrears.map((item) => (
                        <tr key={item.student_id} className="border-b border-border/70 last:border-0">
                          <td className="px-2 py-3"><div className="font-medium">{item.student_name}</div><div className="text-xs text-muted-foreground">{item.student_phone}</div></td>
                          <td className="px-2 py-3">{item.unpaid_months.join(', ')}</td>
                          <td className="px-2 py-3 text-right font-mono font-semibold">{item.unpaid_month_count}</td>
                        </tr>
                      ))}</tbody>
                    </table>
                  </div>
                )}
              </Card>
              <Card>
                <div className="mb-3 flex items-center justify-between gap-2">
                  <h2 className="font-semibold text-foreground">{t('tuitionPaymentHistory')}</h2>
                  <span className="text-xs text-muted-foreground">{tuitionPaymentsUnavailable ? '—' : `${tuitionPayments.length} ${t('records')}`}</span>
                </div>
                {tuitionPaymentsUnavailable ? <EmptyState message={t('financeRecordsUnavailable')} /> : tuitionPayments.length === 0 ? <EmptyState message={t('noTuitionPayments')} /> : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[760px] text-left text-sm">
                      <thead><tr className="border-b border-border text-xs text-muted-foreground">
                        <th className="px-2 py-2">{t('transactionDate')}</th><th className="px-2 py-2">{t('student')}</th>
                        <th className="px-2 py-2">{t('coveredMonth')}</th><th className="px-2 py-2">{t('paymentMethod')}</th>
                        <th className="px-2 py-2">{t('receiptNumber')}</th><th className="px-2 py-2 text-right">{t('amountEtb')}</th><th className="px-2 py-2">{t('actions')}</th>
                      </tr></thead>
                      <tbody>{tuitionPayments.map((payment) => (
                        <tr key={payment.id} className="border-b border-border/70 last:border-0">
                          <td className="px-2 py-3 whitespace-nowrap">{formatDate(payment.paid_at)}</td>
                          <td className="px-2 py-3"><div className="font-medium">{payment.student_name}</div><div className="text-xs text-muted-foreground">{payment.student_phone}</div></td>
                          <td className="px-2 py-3">{payment.covered_month}</td><td className="px-2 py-3">{payment.payment_method}</td>
                          <td className="px-2 py-3 font-mono text-xs">{payment.receipt_no}</td>
                          <td className="px-2 py-3 text-right font-mono font-semibold">{payment.amount_etb.toLocaleString()} {t('birr')}</td>
                          <td className="px-2 py-3"><Button size="sm" variant="outline" onClick={() => handlePrintTuitionReceipt(payment)}><Printer className="size-3.5" />{t('printReceipt')}</Button></td>
                        </tr>
                      ))}</tbody>
                    </table>
                  </div>
                )}
              </Card>
              <Card>
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap gap-1 rounded-lg bg-muted p-1">
                  {(['all', 'pending', 'approved'] as const).map((statusKey) => (
                    <button
                      key={statusKey}
                      type="button"
                      onClick={() => setTuitionFilter(statusKey)}
                      className={cn(
                        'rounded-md px-3 py-1 text-xs font-medium transition-colors',
                        tuitionFilter === statusKey
                          ? 'bg-card text-foreground shadow-sm'
                          : 'text-muted-foreground hover:text-foreground'
                      )}
                    >
                      {statusKey === 'all' ? t('all') : t(statusKey)}
                    </button>
                  ))}
                </div>

                {perms.manageStudyPayments(activeRole) && (
                  <Link
                    to={`/app/${activeRole}/study/manage`}
                    className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-3.5 py-2 text-xs font-semibold text-foreground hover:bg-muted"
                  >
                    <FileText className="size-3.5 text-primary" />
                    {t('openExamPayments')}
                    {overview && overview.examPaymentsPendingCount > 0
                      ? ` (${overview.examPaymentsPendingCount})`
                      : ''}
                  </Link>
                )}
              </div>

              {filteredTuitionStudents.length === 0 ? (
                <EmptyState />
              ) : (
                <DataTable
                  rows={filteredTuitionStudents}
                  total
                  cols={[
                    {
                      key: 'student',
                      label: t('student'),
                      value: (s) => s.full_name,
                      render: (s) => (
                        <div>
                          <p className="font-medium text-foreground">{s.full_name}</p>
                          <p className="font-mono text-xs text-muted-foreground">{s.phone || '—'}</p>
                        </div>
                      ),
                    },
                    {
                      key: 'course',
                      label: t('course'),
                      value: (s) => s.course_title ?? '—',
                    },
                    {
                      key: 'type',
                      label: t('enrollmentTypeLabel'),
                      value: (s) =>
                        s.enrollment_type === 'trial' ? t('freeTrialClass') : t('regularClass'),
                    },
                    {
                      key: 'months',
                      label: t('paidMonths'),
                      numeric: true,
                      value: (s) => s.paid_months,
                      render: (s) =>
                        s.enrollment_type === 'trial' ? '—' : String(s.paid_months),
                    },
                    {
                      key: 'fee',
                      label: `${t('feeAmountEtbLabel')}`,
                      numeric: true,
                      value: (s) => s.resolved_fee_etb,
                      render: (s) => (
                        <span className="font-mono tabular-nums font-semibold">
                          {s.resolved_fee_etb.toLocaleString()} {t('birr')}
                        </span>
                      ),
                    },
                    {
                      key: 'status',
                      label: t('status'),
                      value: (s) => t(s.status),
                      render: (s) => <StatusTag status={s.status} />,
                    },
                    {
                      key: 'actions',
                      label: t('actions'),
                      value: () => '',
                      render: (s) => (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {canApproveStudent && s.status === 'pending' && (
                            <Button
                              size="sm"
                              disabled={busy}
                              onClick={() => handleApproveStudent(s)}
                            >
                              <Check className="size-3.5" />
                              {t('approve')}
                            </Button>
                          )}
                          {canEditStudent && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setTuitionTarget(s);
                                setTuitionForm({
                                  enrollment_type: s.enrollment_type,
                                  paid_months: String(s.paid_months ?? 1),
                                  fee_amount_etb: String(s.resolved_fee_etb ?? 0),
                                });
                              }}
                            >
                              <Pencil className="size-3.5" />
                              {t('updateTuition')}
                            </Button>
                          )}
                        </div>
                      ),
                    },
                  ]}
                />
              )}
              </Card>
            </div>
          )}

          {/* SALARIES TAB */}
          {tab === 'salaries' && (
            <div className="space-y-6">
              <Card>
                <h2 className="mb-3 text-base font-semibold">{t('currentSalary')}</h2>
                <DataTable
                  rows={data.staffUsers}
                  cols={[
                    {
                      key: 'name',
                      label: t('staffMember'),
                      value: (u) => u.full_name,
                      render: (u) => (
                        <button
                          type="button"
                          onClick={() => setDetailStaffId(u.id)}
                          className="font-medium text-primary hover:underline text-left"
                        >
                          {u.full_name}
                        </button>
                      ),
                    },
                    {
                      key: 'roles',
                      label: t('roles'),
                      value: (u) => u.roles.map((r) => roleLabel(r)).join(' · '),
                    },
                    {
                      key: 'salary',
                      label: `${t('monthlySalary')} (${t('birr')})`,
                      numeric: true,
                      value: (u) => currentSalaryOf(u.id),
                      render: (u) => currentSalaryOf(u.id).toLocaleString(),
                    },
                    ...(canSetMoney
                      ? [
                          {
                            key: 'actions',
                            label: t('actions'),
                            value: () => '',
                            render: (u: PublicUser) => u.is_active ? (
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => {
                                  setSalaryForm({
                                    user_id: u.id,
                                    monthly_salary: String(currentSalaryOf(u.id)),
                                    effective_from: ethiopiaDate(),
                                  });
                                  setSalaryModal(true);
                                }}
                              >
                                {t('setSalary')}
                              </Button>
                            ) : null,
                          },
                        ]
                      : []),
                  ]}
                />
              </Card>

              <Card>
                <h2 className="mb-3 text-base font-semibold">{t('salaryHistory')}</h2>
                <DataTable
                  rows={data.salaries}
                  cols={[
                    { key: 'staff', label: t('staffMember'), value: (s) => nameOf(s.user_id) },
                    {
                      key: 'amount',
                      label: `${t('monthlySalary')} (${t('birr')})`,
                      numeric: true,
                      value: (s) => s.monthly_salary,
                      render: (s) => s.monthly_salary.toLocaleString(),
                    },
                    { key: 'effective', label: t('effectiveFrom'), value: (s) => s.effective_from },
                    { key: 'setBy', label: t('author'), value: (s) => nameOf(s.set_by) },
                  ]}
                />
              </Card>
            </div>
          )}

          {/* ADJUSTMENTS TAB */}
          {tab === 'adjustments' && (
            <Card>
              <DataTable
                rows={data.adjustments}
                cols={[
                  { key: 'month', label: t('selectMonth'), value: (a) => a.month },
                  {
                    key: 'staff',
                    label: t('staffMember'),
                    value: (a) => nameOf(a.user_id),
                    render: (a) => (
                      <button
                        type="button"
                        onClick={() => setDetailStaffId(a.user_id)}
                        className="font-medium text-primary hover:underline text-left"
                      >
                        {nameOf(a.user_id)}
                      </button>
                    ),
                  },
                  {
                    key: 'type',
                    label: t('type'),
                    value: (a) => t(a.type),
                    render: (a) => (
                      <StatusTag status={a.type === 'bonus' ? 'approved' : 'left'} label={t(a.type)} />
                    ),
                  },
                  { key: 'source', label: t('source'), value: (a) => t(a.source) },
                  {
                    key: 'amount',
                    label: `${t('amount')} (${t('birr')})`,
                    numeric: true,
                    value: (a) => a.amount,
                    render: (a) => (
                      <span className={a.waived ? 'line-through opacity-50' : ''}>
                        {a.amount.toLocaleString()}
                      </span>
                    ),
                  },
                  {
                    key: 'reason',
                    label: t('reason'),
                    value: (a) => a.reason,
                    render: (a) => (
                      <div>
                        <p>{a.reason}</p>
                        {a.waived && (
                          <p className="text-xs text-muted-foreground">
                            {t('waived')}: {a.waive_reason}
                          </p>
                        )}
                      </div>
                    ),
                  },
                  ...(canWaive
                    ? [
                        {
                          key: 'actions',
                          label: t('actions'),
                          value: () => '',
                          render: (a: PayrollAdjustment) =>
                            a.type === 'deduction' && !a.waived ? (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                  setWaiveTarget(a);
                                  setWaiveReason('');
                                }}
                              >
                                <ShieldOff className="size-3.5" />
                                {t('waive')}
                              </Button>
                            ) : a.waived ? (
                              <StatusTag status="waived" label={t('waived')} />
                            ) : null,
                        },
                      ]
                    : []),
                ]}
              />
            </Card>
          )}

          {/* SETTINGS TAB */}
          {tab === 'settings' && canSetMoney && (
            <Card className="max-w-xl">
              <form onSubmit={handleSaveSettings} className="space-y-4">
                <Field label={`${t('referralDefault')} (${t('birr')})`}>
                  <Input
                    type="number"
                    min={0}
                    value={settingsForm.referral_default}
                    onChange={(e) =>
                      setSettingsForm({ ...settingsForm, referral_default: Number(e.target.value) })
                    }
                  />
                </Field>
                <Field label={`${t('supervisorPenalty')} (${t('birr')})`}>
                  <Input
                    type="number"
                    min={0}
                    value={settingsForm.supervisor_penalty}
                    onChange={(e) =>
                      setSettingsForm({
                        ...settingsForm,
                        supervisor_penalty: Number(e.target.value),
                      })
                    }
                  />
                </Field>

                <div className="border-t border-border pt-4">
                  <p className="mb-3 text-xs font-semibold text-muted-foreground">
                    {t('referralByRole')}
                  </p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {(['operator', 'media_officer', 'supervisor', 'admin'] as Role[]).map((r) => (
                      <Field key={r} label={`${roleLabel(r)} (${t('birr')})`}>
                        <Input
                          type="number"
                          min={0}
                          value={settingsForm?.referral_by_role?.[r] ?? ''}
                          placeholder={String(settingsForm?.referral_default ?? 150)}
                          onChange={(e) => {
                            const next = { ...(settingsForm?.referral_by_role ?? {}) };
                            if (e.target.value === '') delete next[r];
                            else next[r] = Number(e.target.value);
                            setSettingsForm({ ...settingsForm, referral_by_role: next });
                          }}
                        />
                      </Field>
                    ))}
                  </div>
                </div>

                <div className="flex justify-end pt-2">
                  <Button type="submit" disabled={busy}>
                    {t('save')}
                  </Button>
                </div>
              </form>
            </Card>
          )}

          {/* COMMISSION SELF-SERVICE / FINANCE VIEW */}
          {tab === 'commission' && canViewCommission && (
            <Card>
              <div className="mb-4">
                <h2 className="text-base font-semibold text-foreground">Commission records</h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  {perms.viewAllCommissionRecords(activeRole)
                    ? 'Finance/Admin view: commission records across staff, subject to your assigned permissions.'
                    : 'Your personal commission records only. Other staff records are not visible.'}
                </p>
                <p className="mt-2 text-xs text-amber-700">
                  Commission records are tracked separately and are not yet included in payroll automatically. Payroll settlement remains disabled until its SQL transaction and reconciliation gates are complete.
                </p>
              </div>
              {commissionUnavailable ? (
                <EmptyState message="Commission records are not currently available. The commission service may not be enabled or its database may be unavailable." />
              ) : commissionRecords.length === 0 ? (
                <EmptyState message="No commission records have been recorded yet." />
              ) : (
                <DataTable
                  rows={commissionRecords}
                  cols={[
                    { key: 'date', label: 'Date', value: (x) => x.created_at, render: (x) => formatDate(x.created_at) },
                    { key: 'role', label: 'Role', value: (x) => roleLabel(x.employee_role), render: (x) => roleLabel(x.employee_role) },
                    { key: 'evidence', label: 'Contribution evidence', value: (x) => x.contribution_evidence, render: (x) => x.contribution_evidence || '—' },
                    { key: 'amount', label: 'Commission (' + t('birr') + ')', numeric: true, value: (x) => Number(x.calculated_amount_etb), render: (x) => Number(x.calculated_amount_etb).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) },
                    { key: 'status', label: t('status'), value: (x) => x.status, render: (x) => <StatusTag status={x.status} /> },
                    { key: 'review', label: 'Review note', value: (x) => x.review_reason ?? '', render: (x) => x.review_reason || '—' },
                  ]}
                />
              )}
              {perms.viewAllCommissionRecords(activeRole) && <CommissionAdminPanel role={activeRole} />}
              <CommissionAdjustmentPanel role={activeRole} />
            </Card>
          )}
          {/* MY SLIPS TAB */}
          {tab === 'mySlips' && (
            <Card>
              {data.runs.every((r) => r.lines.length === 0) ? (
                <EmptyState />
              ) : (
                <DataTable
                  rows={data.runs.flatMap((r) =>
                    r.lines.map((l) => ({ run: r, line: l }))
                  )}
                  cols={[
                    { key: 'month', label: t('selectMonth'), value: (x) => x.run.month },
                    {
                      key: 'base',
                      label: `${t('base')} (${t('birr')})`,
                      numeric: true,
                      value: (x) => x.line.base,
                      render: (x) => x.line.base.toLocaleString(),
                    },
                    {
                      key: 'bonuses',
                      label: `${t('bonuses')} (${t('birr')})`,
                      numeric: true,
                      value: (x) => x.line.bonuses,
                      render: (x) => x.line.bonuses.toLocaleString(),
                    },
                    {
                      key: 'deductions',
                      label: `${t('deductions')} (${t('birr')})`,
                      numeric: true,
                      value: (x) => x.line.deductions,
                      render: (x) => x.line.deductions.toLocaleString(),
                    },
                    {
                      key: 'net',
                      label: `${t('net')} (${t('birr')})`,
                      numeric: true,
                      value: (x) => x.line.net,
                      render: (x) => <strong>{x.line.net.toLocaleString()}</strong>,
                    },
                    {
                      key: 'paid',
                      label: t('status'),
                      value: (x) => (x.line.paid ? t('paid') : t('unpaid')),
                      render: (x) => <StatusTag status={x.line.paid ? 'paid' : 'unpaid'} />,
                    },
                    {
                      key: 'slip',
                      label: t('slip'),
                      value: () => '',
                      render: (x) => (
                        <Button size="sm" variant="ghost" onClick={() => setSlipDetail(x)}>
                          <Eye className="size-3.5" />
                          {t('slip')}
                        </Button>
                      ),
                    },
                  ]}
                />
              )}
            </Card>
          )}
        </>
      )}

      {/* Set Salary Modal */}
      <Modal open={salaryModal} onClose={() => setSalaryModal(false)} title={t('setSalary')}>
        <form onSubmit={handleSaveSalary} className="space-y-4">
          <Field label={t('staffMember')}>
            <Select
              required
              value={salaryForm.user_id}
              onChange={(e) => setSalaryForm({ ...salaryForm, user_id: e.target.value })}
            >
              {(data?.activeStaffUsers ?? []).map((u) => (
                <option key={u.id} value={u.id}>
                  {u.full_name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={`${t('monthlySalary')} (${t('birr')})`}>
            <Input
              type="number"
              min={0}
              required
              value={salaryForm.monthly_salary}
              onChange={(e) => setSalaryForm({ ...salaryForm, monthly_salary: e.target.value })}
            />
          </Field>
          <Field label={t('effectiveFrom')}>
            <Input
              type="date"
              required
              value={salaryForm.effective_from}
              onChange={(e) => setSalaryForm({ ...salaryForm, effective_from: e.target.value })}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setSalaryModal(false)}>
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={busy}>
              {t('save')}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Add Adjustment Modal */}
      <Modal open={adjModal} onClose={() => setAdjModal(false)} title={t('addAdjustment')}>
        <form onSubmit={handleSaveAdjustment} className="space-y-4">
          <Field label={t('staffMember')}>
            <Select
              required
              value={adjForm.user_id}
              onChange={(e) => setAdjForm({ ...adjForm, user_id: e.target.value })}
            >
              {(data?.activeStaffUsers ?? []).map((u) => (
                <option key={u.id} value={u.id}>
                  {u.full_name}
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('selectMonth')}>
              <Input
                type="month"
                required
                value={adjForm.month}
                onChange={(e) => setAdjForm({ ...adjForm, month: e.target.value })}
              />
            </Field>
            <Field label={t('type')}>
              <Select
                value={adjForm.type}
                onChange={(e) =>
                  setAdjForm({ ...adjForm, type: e.target.value as 'bonus' | 'deduction' })
                }
              >
                <option value="bonus">{t('bonus')}</option>
                <option value="deduction">{t('deduction')}</option>
              </Select>
            </Field>
          </div>
          <Field label={`${t('amount')} (${t('birr')})`}>
            <Input
              type="number"
              min={1}
              required
              value={adjForm.amount}
              onChange={(e) => setAdjForm({ ...adjForm, amount: e.target.value })}
            />
          </Field>
          <Field label={t('reason')}>
            <Textarea
              rows={2}
              required
              value={adjForm.reason}
              onChange={(e) => setAdjForm({ ...adjForm, reason: e.target.value })}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setAdjModal(false)}>
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={busy}>
              {t('save')}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Waive Penalty Modal */}
      <Modal
        open={Boolean(waiveTarget)}
        onClose={() => setWaiveTarget(null)}
        title={t('waive')}
      >
        <form onSubmit={handleWaive} className="space-y-4">
          <p className="text-sm text-muted-foreground">
            {waiveTarget && `${nameOf(waiveTarget.user_id)} · ${waiveTarget.amount} ${t('birr')} — ${waiveTarget.reason}`}
          </p>
          <Field label={t('waiveReason')}>
            <Textarea
              rows={3}
              required
              value={waiveReason}
              onChange={(e) => setWaiveReason(e.target.value)}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setWaiveTarget(null)}>
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={busy}>
              {t('waive')}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Pay Slip Modal */}
      <Modal
        open={Boolean(slipDetail)}
        onClose={() => setSlipDetail(null)}
        title={`${t('slip')} — ${slipDetail?.run.month ?? ''}`}
      >
        {slipDetail && (
          <div className="space-y-4">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div>
                <p className="font-semibold text-foreground">{nameOf(slipDetail.line.user_id)}</p>
                <p className="text-xs text-muted-foreground">
                  {t('selectMonth')}: {slipDetail.run.month}
                </p>
              </div>
              <StatusTag status={slipDetail.line.paid ? 'paid' : 'unpaid'} />
            </div>

            <div className="space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">{t('base')}</span>
                <span className="font-mono tabular-nums">
                  {slipDetail.line.base.toLocaleString()} {t('birr')}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Registration commission</span>
                <span className="font-mono tabular-nums text-success">
                  +{(slipDetail.line.registration_commission ?? 0).toLocaleString()} {t('birr')}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Performance commission</span>
                <span className="font-mono tabular-nums text-success">
                  +{(slipDetail.line.performance_commission ?? 0).toLocaleString()} {t('birr')}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">{t('bonuses')}</span>
                <span className="font-mono tabular-nums text-success">
                  +{slipDetail.line.bonuses.toLocaleString()} {t('birr')}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Commission deductions</span>
                <span className="font-mono tabular-nums text-destructive">
                  -{slipDetail.line.deductions.toLocaleString()} {t('birr')}
                </span>
              </div>
              {(slipDetail.line.outstanding_deductions ?? 0) > 0 && (
                <div className="flex justify-between rounded-lg border border-amber-500/30 bg-amber-500/5 p-2 text-amber-700">
                  <span>Pending deduction for Finance review</span>
                  <span className="font-mono tabular-nums">
                    {(slipDetail.line.outstanding_deductions ?? 0).toLocaleString()} {t('birr')}
                  </span>
                </div>
              )}
              <div className="flex justify-between border-t border-border pt-2 text-base font-semibold">
                <span>{t('net')}</span>
                <span className="font-mono tabular-nums">
                  {slipDetail.line.net.toLocaleString()} {t('birr')}
                </span>
              </div>
            </div>

            {slipDetail.line.paid_at && (
              <p className="text-xs text-muted-foreground">
                {t('paid')}: {formatDate(slipDetail.line.paid_at)}
              </p>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => window.print()}>
                <Printer className="size-4" />
                Print
              </Button>
              <Button onClick={() => setSlipDetail(null)}>{t('done')}</Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Staff Breakdown Modal */}
      <Modal
        open={Boolean(detailStaffId)}
        onClose={() => setDetailStaffId(null)}
        title={`${t('staffBreakdown')} — ${detailStaffId ? nameOf(detailStaffId) : ''}`}
        maxWidth="max-w-xl"
      >
        {detailStaffId && data && (() => {
          const staff = data.staffUsers.find((u) => u.id === detailStaffId);
          const salaryHist = data.salaries
            .filter((s) => s.user_id === detailStaffId)
            .sort((a, b) => (a.effective_from < b.effective_from ? 1 : -1));
          const monthAdjs = data.adjustments.filter(
            (a) => a.user_id === detailStaffId && a.month === selectedMonth
          );
          const base = currentSalaryOf(detailStaffId);
          const bonusSum = monthAdjs
            .filter((a) => a.type === 'bonus' && !a.waived)
            .reduce((sum, a) => sum + a.amount, 0);
          const deductSum = monthAdjs
            .filter((a) => a.type === 'deduction' && !a.waived)
            .reduce((sum, a) => sum + a.amount, 0);

          return (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-3 border-b border-border pb-3">
                <div>
                  <h3 className="text-lg font-semibold text-foreground">
                    {staff?.full_name ?? nameOf(detailStaffId)}
                  </h3>
                  {staff && (
                    <p className="text-xs text-muted-foreground">
                      {staff.roles.map((r) => roleLabel(r)).join(' · ')}
                      {staff.phone ? ` · ${staff.phone}` : ''}
                    </p>
                  )}
                </div>
                <div className="text-right">
                  <p className="text-xs text-muted-foreground">{selectedMonth}</p>
                  <p className="font-mono text-base font-bold text-foreground tabular-nums">
                    {(base + bonusSum - deductSum).toLocaleString()} {t('birr')}
                  </p>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3 text-sm">
                <div className="rounded-lg bg-muted/40 p-3">
                  <p className="text-xs text-muted-foreground">{t('base')}</p>
                  <p className="font-mono font-semibold tabular-nums">
                    {base.toLocaleString()} {t('birr')}
                  </p>
                </div>
                <div className="rounded-lg bg-muted/40 p-3">
                  <p className="text-xs text-muted-foreground">{t('bonuses')}</p>
                  <p className="font-mono font-semibold text-success tabular-nums">
                    +{bonusSum.toLocaleString()} {t('birr')}
                  </p>
                </div>
                <div className="rounded-lg bg-muted/40 p-3">
                  <p className="text-xs text-muted-foreground">{t('deductions')}</p>
                  <p className="font-mono font-semibold text-destructive tabular-nums">
                    -{deductSum.toLocaleString()} {t('birr')}
                  </p>
                </div>
              </div>

              <div>
                <p className="mb-2 text-xs font-semibold text-muted-foreground">
                  {t('adjustments')} ({selectedMonth})
                </p>
                {monthAdjs.length === 0 ? (
                  <EmptyState />
                ) : (
                  <div className="max-h-48 overflow-y-auto rounded-lg border border-border divide-y divide-border">
                    {monthAdjs.map((a) => (
                      <div key={a.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                        <div>
                          <p className={cn('font-medium text-foreground', a.waived && 'line-through opacity-50')}>
                            {a.reason}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {t(a.source)} {a.waived ? `· ${t('waived')}` : ''}
                          </p>
                        </div>
                        <span
                          className={cn(
                            'font-mono font-semibold tabular-nums',
                            a.waived && 'line-through opacity-50',
                            a.type === 'bonus' ? 'text-success' : 'text-destructive'
                          )}
                        >
                          {a.type === 'bonus' ? '+' : '-'}
                          {a.amount.toLocaleString()} {t('birr')}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {salaryHist.length > 0 && (
                <div>
                  <p className="mb-2 text-xs font-semibold text-muted-foreground">{t('salaryHistory')}</p>
                  <div className="max-h-36 overflow-y-auto rounded-lg border border-border divide-y divide-border text-xs">
                    {salaryHist.map((s) => (
                      <div key={s.id} className="flex items-center justify-between px-3 py-2">
                        <span className="font-mono text-muted-foreground">{s.effective_from}</span>
                        <span className="font-mono font-semibold text-foreground tabular-nums">
                          {s.monthly_salary.toLocaleString()} {t('birr')}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex justify-end">
                <Button onClick={() => setDetailStaffId(null)}>{t('close')}</Button>
              </div>
            </div>
          );
        })()}
      </Modal>

      {/* Update Student Tuition Modal */}
      <Modal
        open={Boolean(tuitionTarget)}
        onClose={() => setTuitionTarget(null)}
        title={`${t('updateTuition')} — ${tuitionTarget?.full_name ?? ''}`}
      >
        <form onSubmit={handleUpdateTuition} className="space-y-4">
          <Field label={t('enrollmentTypeLabel')}>
            <Select
              value={tuitionForm.enrollment_type}
              onChange={(e) => {
                const nextType = e.target.value === 'trial' ? 'trial' : 'regular';
                setTuitionForm((prev) => ({
                  ...prev,
                  enrollment_type: nextType,
                  paid_months: nextType === 'trial' ? '0' : prev.paid_months === '0' ? '1' : prev.paid_months,
                  fee_amount_etb: nextType === 'trial' ? '0' : prev.fee_amount_etb,
                }));
              }}
            >
              <option value="regular">{t('regularClass')}</option>
              <option value="trial">{t('freeTrialClass')}</option>
            </Select>
          </Field>

          {tuitionForm.enrollment_type === 'regular' && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('paidMonths')}>
                <Input
                  type="number"
                  min={1}
                  max={36}
                  required
                  value={tuitionForm.paid_months}
                  onChange={(e) =>
                    setTuitionForm((prev) => ({ ...prev, paid_months: e.target.value }))
                  }
                />
              </Field>
              <Field label={t('feeAmountEtbLabel')}>
                <Input
                  type="number"
                  min={0}
                  required
                  value={tuitionForm.fee_amount_etb}
                  onChange={(e) =>
                    setTuitionForm((prev) => ({ ...prev, fee_amount_etb: e.target.value }))
                  }
                />
              </Field>
            </div>
          )}

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setTuitionTarget(null)}>
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={busy}>
              {t('save')}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
