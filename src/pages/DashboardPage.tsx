import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ArrowRight, Banknote, Bell, Clock, ExternalLink, FileText, GraduationCap, Mail, Phone, Radio, UserCheck, Users, Video, Wallet } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { PublicLivePlayer } from '../components/PublicLivePlayer.tsx';
import {
  SupervisorMonitoringHub,
  UstazTodayHub,
  type MonitoringPayload,
} from '../components/StaffMobileHubs.tsx';
import { Card, PageHeader, ROLE_ICONS, StatCard, StatusTag } from '../components/ui.tsx';
import { apiFetch, formatDate, getClientLocalClock, useAppData } from '../lib/api.tsx';
import { useI18n } from '../lib/i18n.tsx';
import { ROLES, ROLE_TABS, isValidRole, perms } from '../shared/roles.ts';
import type { NavTab, Student, StudentMeetingAssignment, StudentStatus } from '../shared/types.ts';

const TAB_PATH: Record<NavTab, string> = {
  dashboard: '',
  aiCheck: 'ai-check',
  users: 'users',
  submissions: 'submissions',
  attendance: 'attendance',
  activity: 'activity',
  payroll: 'payroll',
  financeReconciliation: 'finance-reconciliation',
  students: 'students',
  groups: 'groups',
  courses: 'courses',
  exams: 'exams',
  reports: 'reports',
  leave: 'leave',
  followups: 'followups',
  myExams: 'my-exams',
  notifications: 'notifications',
  meetings: 'meetings',
  liveStream: 'live',
  websiteCms: 'website',
  studyHome: 'study',
  studyLibrary: 'study/library',
  studyBook: 'study/book',
  studyAudio: 'study/audio',
  studyQuiz: 'study/quiz',
  studyAdmin: 'study/manage',
  studyCertificate: 'study/certificate',
  quranStudy: 'quran',
  nooraniyaStudy: 'nooraniya',
  adhkarStudy: 'adhkar',
  workspaceHub: 'workspace',
};

interface StudentDashSchedule extends StudentMeetingAssignment {
  ustaz_name: string;
  is_due_now: boolean;
}

interface StudentTuitionSummary {
  payment_proofs?: Array<{ id: string; amount_etb: number; covered_month: string; payment_method: string; reference: string | null; status: 'pending' | 'approved' | 'rejected'; review_note: string | null; created_at: string }>;
  student: { id: string; full_name: string; status: string; enrollment_type: string };
  payments: Array<{ id: string; amount_etb: number; covered_month: string; receipt_no: string; paid_at: string; payment_method: string }>;
  paid_months: string[];
  unpaid_months: string[];
  current_month: string;
}

interface StudentDashProfile {
  id: string;
  full_name: string;
  status: StudentStatus;
  group_id: string | null;
  group_name: string | null;
  supervisor_id: string | null;
  supervisor_name: string | null;
  supervisor_phone: string | null;
  ustaz_id: string | null;
  ustaz_name: string | null;
  ustaz_phone: string | null;
  course_title: string | null;
  start_date: string | null;
  paid_months: number | null;
  remaining_lessons: string | null;
  preferred_start_time: string | null;
  preferred_end_time: string | null;
}

export function DashboardPage() {
  const { role } = useParams<{ role: string }>();
  const navigate = useNavigate();
  const { t, roleLabel, lang } = useI18n();
  const { data, nameOf } = useAppData();
  const [assignment, setAssignment] = useState<StudentDashSchedule | null>(null);
  const [studentProfile, setStudentProfile] = useState<StudentDashProfile | null>(null);
  const [tuitionSummary, setTuitionSummary] = useState<StudentTuitionSummary | null>(null);
  const [tuitionProofForm, setTuitionProofForm] = useState({ amount_etb: '', covered_month: new Date().toISOString().slice(0, 7), payment_method: 'telebirr' as 'telebirr' | 'bank', reference: '', paid_at: new Date().toISOString().slice(0, 10) });
  const [tuitionProofFile, setTuitionProofFile] = useState<File | null>(null);
  const [tuitionProofBusy, setTuitionProofBusy] = useState(false);
  const [tuitionProofMessage, setTuitionProofMessage] = useState('');
  const [serverDate, setServerDate] = useState('');
  const [overviewStudents, setOverviewStudents] = useState<Student[]>([]);
  const [monitorDate, setMonitorDate] = useState(() => getClientLocalClock().localDate);
  const [monitorMonth, setMonitorMonth] = useState(() => getClientLocalClock().localDate.slice(0, 7));
  const [monitoring, setMonitoring] = useState<MonitoringPayload | null>(null);

  const loadMonitoring = useCallback(async () => {
    if (!isValidRole(role) || !['ustaz', 'supervisor', 'admin', 'owner', 'qa', 'operator'].includes(role)) {
      return;
    }
    try {
      const { localDate } = getClientLocalClock();
      const res = await apiFetch<MonitoringPayload>(
        `/api/monitoring/today?date=${encodeURIComponent(monitorDate)}&month=${encodeURIComponent(monitorMonth)}&localDate=${encodeURIComponent(localDate)}`,
        { role }
      );
      setMonitoring(res);
    } catch {
      // ignore transient monitoring load failure
    }
  }, [role, monitorDate, monitorMonth]);

  useEffect(() => {
    if (!data) return;
    if (role === 'student') {
      apiFetch<StudentTuitionSummary>('/api/student/tuition', { role: 'student' })
        .then((res) => setTuitionSummary(res))
        .catch(() => setTuitionSummary(null));
      const { localTime, localDate } = getClientLocalClock();
      apiFetch<{
        assignment: StudentDashSchedule | null;
        studentProfile?: StudentDashProfile | null;
        serverDate: string;
      }>(
        `/api/meetings/my-schedule?localTime=${encodeURIComponent(localTime)}&localDate=${encodeURIComponent(localDate)}`,
        { role: 'student' }
      )
        .then((res) => {
          setAssignment(res.assignment);
          setStudentProfile(res.studentProfile ?? null);
          setServerDate(res.serverDate);
        })
        .catch(() => {});
    } else if (
      role === 'supervisor' ||
      role === 'admin' ||
      role === 'finance' ||
      role === 'owner' ||
      role === 'operator'
    ) {
      apiFetch<{ students: Student[] }>('/api/students', { role })
        .then((res) => setOverviewStudents(Array.isArray(res?.students) ? res.students : []))
        .catch(() => {});
    }
    void loadMonitoring();
  }, [role, data, loadMonitoring]);

  async function submitTuitionProof(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!tuitionProofFile) {
      setTuitionProofMessage(lang === 'en' ? 'Please select your receipt image.' : 'እባክዎ የደረሰኝ ፎቶ ይምረጡ።');
      return;
    }
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(tuitionProofFile.type) || tuitionProofFile.size > 2 * 1024 * 1024) {
      setTuitionProofMessage(lang === 'en' ? 'Use JPG, PNG or WebP up to 2 MB.' : 'እስከ 2MB የሆነ JPG፣ PNG ወይም WebP ፎቶ ይጠቀሙ።');
      return;
    }
    setTuitionProofBusy(true);
    setTuitionProofMessage('');
    try {
      const imageData = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Could not read image'));
        reader.onerror = () => reject(new Error('Could not read image'));
        reader.readAsDataURL(tuitionProofFile);
      });
      await apiFetch('/api/student/tuition-proofs', {
        method: 'POST',
        role: 'student',
        body: JSON.stringify({ ...tuitionProofForm, amount_etb: Number(tuitionProofForm.amount_etb), image_data_url: imageData }),
      });
      const fresh = await apiFetch<StudentTuitionSummary>('/api/student/tuition', { role: 'student' });
      setTuitionSummary(fresh);
      setTuitionProofFile(null);
      setTuitionProofForm((prev) => ({ ...prev, amount_etb: '', reference: '' }));
      setTuitionProofMessage(lang === 'en' ? 'Receipt sent. Waiting for finance verification.' : 'ደረሰኙ ተልኳል። የፋይናንስ ማረጋገጫ ይጠብቁ።');
    } catch (error) {
      setTuitionProofMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setTuitionProofBusy(false);
    }
  }

  if (!isValidRole(role) || !data) return null;

  const { user, counts = {}, notifications = [] } = data;
  const isSupervisorOrAdmin = role === 'supervisor' || role === 'admin' || role === 'owner';

  return (
    <div>
      <PageHeader
        title={t('welcome', {
          name: user?.full_name || (user?.is_exclusive_admin ? roleLabel(role) : user?.email) || '',
        })}
        sub={t('youAreIn', { role: roleLabel(role) })}
      />

      {role === 'student' && tuitionSummary && (
        <Card className="mt-6">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-semibold text-foreground">{lang === 'en' ? 'My tuition payments' : 'የእኔ የትምህርት ክፍያ'}</h2>
                <p className="text-xs text-muted-foreground">{lang === 'en' ? 'Paid and unpaid monthly periods' : 'የተከፈሉና ያልተከፈሉ ወራት'}</p>
              </div>
              <span className="rounded-full bg-amber-500/10 px-3 py-1 text-xs font-semibold text-amber-700 dark:text-amber-300">
                {tuitionSummary.unpaid_months.length > 0
                  ? (lang === 'en' ? `${tuitionSummary.unpaid_months.length} unpaid month(s)` : `ያልተከፈሉ ${tuitionSummary.unpaid_months.length} ወራት`)
                  : (lang === 'en' ? 'No unpaid months' : 'ያልተከፈለ ወር የለም')}
              </span>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-3">
                <p className="text-xs text-muted-foreground">{lang === 'en' ? 'Paid months' : 'የተከፈሉ ወራት'}</p>
                <p className="mt-1 text-2xl font-bold text-foreground">{tuitionSummary.paid_months.length}</p>
              </div>
              <div className="rounded-xl border border-amber-500/25 bg-amber-500/5 p-3">
                <p className="text-xs text-muted-foreground">{lang === 'en' ? 'Unpaid months' : 'ያልተከፈሉ ወራት'}</p>
                <p className="mt-1 text-2xl font-bold text-foreground">{tuitionSummary.unpaid_months.length}</p>
              </div>
            </div>
            {tuitionSummary.unpaid_months.length > 0 && (
              <div>
                <h3 className="mb-2 text-sm font-semibold text-foreground">{lang === 'en' ? 'Unpaid periods' : 'ያልተከፈሉ ወራት'}</h3>
                <div className="flex flex-wrap gap-2">
                  {tuitionSummary.unpaid_months.map((month) => (
                    <span key={month} className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-2.5 py-1 text-xs font-medium text-foreground">{month}</span>
                  ))}
                </div>
              </div>
            )}
            {tuitionSummary.student.status === 'approved' && tuitionSummary.student.enrollment_type !== 'trial' && (
            <div className="rounded-xl border border-border p-4">
              <h3 className="mb-3 font-semibold text-foreground">{lang === 'en' ? 'Submit payment receipt' : 'የክፍያ ደረሰኝ ላክ'}</h3>
              <p className="mb-3 text-xs text-muted-foreground">{lang === 'en' ? 'Upload your Telebirr or bank receipt. Finance will verify it before it is added to your payment history.' : 'የቴሌብር ወይም የባንክ ደረሰኝዎን ይጫኑ። ወደ ክፍያ ታሪክ ከመግባቱ በፊት ፋይናንስ ያረጋግጠዋል።'}</p>
              <form onSubmit={submitTuitionProof} className="grid gap-3 sm:grid-cols-2">
                <label className="grid gap-1 text-xs text-muted-foreground"><span>{lang === 'en' ? 'Amount (ETB)' : 'የክፍያ መጠን (ብር)'}</span><input required type="number" min="0.01" max="100000000" step="0.01" value={tuitionProofForm.amount_etb} onChange={(e) => setTuitionProofForm((p) => ({ ...p, amount_etb: e.target.value }))} className="rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground" /></label>
                <label className="grid gap-1 text-xs text-muted-foreground"><span>{lang === 'en' ? 'Month covered' : 'የተከፈለበት ወር'}</span><input required type="month" value={tuitionProofForm.covered_month} onChange={(e) => setTuitionProofForm((p) => ({ ...p, covered_month: e.target.value }))} className="rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground" /></label>
                <label className="grid gap-1 text-xs text-muted-foreground"><span>{lang === 'en' ? 'Payment method' : 'የክፍያ ዘዴ'}</span><select value={tuitionProofForm.payment_method} onChange={(e) => setTuitionProofForm((p) => ({ ...p, payment_method: e.target.value as 'telebirr' | 'bank' }))} className="rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"><option value="telebirr">Telebirr</option><option value="bank">{lang === 'en' ? 'Bank transfer' : 'ባንክ'}</option></select></label>
                <label className="grid gap-1 text-xs text-muted-foreground"><span>{lang === 'en' ? 'Payment date' : 'የክፍያ ቀን'}</span><input required type="date" value={tuitionProofForm.paid_at} onChange={(e) => setTuitionProofForm((p) => ({ ...p, paid_at: e.target.value }))} className="rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground" /></label>
                <label className="grid gap-1 text-xs text-muted-foreground sm:col-span-2"><span>{lang === 'en' ? 'Transaction reference' : 'የግብይት ቁጥር'}</span><input maxLength={120} value={tuitionProofForm.reference} onChange={(e) => setTuitionProofForm((p) => ({ ...p, reference: e.target.value }))} className="rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground" /></label>
                <label className="grid gap-1 text-xs text-muted-foreground sm:col-span-2"><span>{lang === 'en' ? 'Receipt photo (JPG, PNG, WebP · max 2 MB)' : 'የደረሰኝ ፎቶ (JPG፣ PNG፣ WebP · ከ2MB በታች)'}</span><input required type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => setTuitionProofFile(e.target.files?.[0] ?? null)} className="block w-full text-sm text-foreground" /></label>
                <div className="sm:col-span-2 flex flex-wrap items-center gap-3"><button type="submit" disabled={tuitionProofBusy || !(Number(tuitionProofForm.amount_etb) > 0)} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">{tuitionProofBusy ? (lang === 'en' ? 'Sending…' : 'በመላክ ላይ…') : (lang === 'en' ? 'Send receipt' : 'ደረሰኝ ላክ')}</button>{tuitionProofMessage && <span className="text-xs text-muted-foreground">{tuitionProofMessage}</span>}</div>
              </form>
              {(tuitionSummary.payment_proofs ?? []).length > 0 && <div className="mt-4 space-y-2"><h4 className="text-sm font-semibold">{lang === 'en' ? 'Submitted receipts' : 'የተላኩ ደረሰኞች'}</h4>{tuitionSummary.payment_proofs!.map((proof) => <div key={proof.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/50 p-3 text-xs"><span>{proof.covered_month} · {proof.amount_etb.toLocaleString()} {t('birr')} · {proof.payment_method}</span><span className={proof.status === 'approved' ? 'font-semibold text-emerald-600' : proof.status === 'rejected' ? 'font-semibold text-red-600' : 'font-semibold text-amber-600'}>{proof.status === 'approved' ? (lang === 'en' ? 'Approved' : 'ተፈቅዷል') : proof.status === 'rejected' ? (lang === 'en' ? 'Rejected' : 'ተከልክሏል') : (lang === 'en' ? 'Pending review' : 'በማረጋገጥ ላይ')}</span>{proof.review_note && <p className="w-full text-muted-foreground">{proof.review_note}</p>}</div>)}</div>}
            </div>
            )}
            <div>
              <h3 className="mb-2 text-sm font-semibold text-foreground">{lang === 'en' ? 'Payment history' : 'የክፍያ ታሪክ'}</h3>
              {tuitionSummary.payments.length === 0 ? (
                <p className="rounded-lg bg-muted/50 p-3 text-xs text-muted-foreground">{lang === 'en' ? 'No tuition payments have been recorded yet.' : 'እስካሁን የትምህርት ክፍያ አልተመዘገበም።'}</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead><tr className="border-b border-border text-muted-foreground">
                      <th className="py-2 pr-3">{lang === 'en' ? 'Month' : 'ወር'}</th>
                      <th className="py-2 pr-3">{lang === 'en' ? 'Amount' : 'መጠን'}</th>
                      <th className="py-2 pr-3">{lang === 'en' ? 'Receipt' : 'ደረሰኝ'}</th>
                      <th className="py-2">{lang === 'en' ? 'Paid date' : 'የከፈሉበት ቀን'}</th>
                    </tr></thead>
                    <tbody className="divide-y divide-border/70">
                      {tuitionSummary.payments.map((payment) => (
                        <tr key={payment.id}>
                          <td className="py-2 pr-3 font-medium text-foreground">{payment.covered_month}</td>
                          <td className="py-2 pr-3 tabular-nums text-foreground">{payment.amount_etb.toLocaleString()} {t('birr')}</td>
                          <td className="py-2 pr-3 font-mono text-foreground">{payment.receipt_no}</td>
                          <td className="py-2 text-muted-foreground">{formatDate(payment.paid_at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </Card>
      )}

      {role === 'ustaz' && (
        <UstazTodayHub
          payload={monitoring}
          role={role}
          onReload={() => {
            void loadMonitoring();
          }}
        />
      )}

      {isSupervisorOrAdmin && (
        <SupervisorMonitoringHub
          payload={monitoring}
          role={role}
          selectedDate={monitorDate}
          selectedMonth={monitorMonth}
          onChangeDate={setMonitorDate}
          onChangeMonth={setMonitorMonth}
          onReload={() => {
            void loadMonitoring();
          }}
        />
      )}

      <div className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          label={t('unread')}
          value={counts.unread ?? 0}
          icon={Bell}
          hint={t('open')}
          onClick={() => navigate(`/app/${role}/notifications`)}
        />
        {counts.messages !== undefined && (
          <StatCard
            label={t('unreadMessages')}
            value={counts.messages}
            icon={Mail}
            hint={t('open')}
            onClick={() => navigate(`/app/${role}/notifications`)}
          />
        )}
        {counts.review !== undefined && (
          <StatCard
            label={role === 'admin' || role === 'owner' ? t('staffPlansReports') : t('awaitingReview')}
            value={counts.review}
            icon={FileText}
            hint={t('open')}
            onClick={() => navigate(`/app/${role}/submissions?tab=toReview`)}
          />
        )}
        {(perms.manageStaffAttendance(role) || perms.recordOwnAttendance(role)) && (
          <StatCard
            label={t('attendance')}
            value="→"
            icon={UserCheck}
            hint={t('open')}
            onClick={() => navigate(`/app/${role}/attendance`)}
          />
        )}
        {counts.drafts !== undefined && (
          <StatCard
            label={t('myDrafts')}
            value={counts.drafts}
            icon={FileText}
            hint={t('open')}
            onClick={() => navigate(`/app/${role}/submissions?tab=mine`)}
          />
        )}
        {counts.pending !== undefined && (
          <StatCard
            label={t('pendingStudents')}
            value={counts.pending}
            icon={Users}
            hint={t('open')}
            onClick={() => navigate(`/app/${role}/students?status=pending`)}
          />
        )}
        {counts.active !== undefined && (
          <StatCard
            label={t('activeStudents')}
            value={counts.active}
            icon={Users}
            hint={t('open')}
            onClick={() => navigate(`/app/${role}/students?status=approved`)}
          />
        )}
        {perms.viewAllSalaries(role) && counts.tuitionApprovedEtb !== undefined && (
          <StatCard
            label={t('approvedTuitionRevenue')}
            value={`${counts.tuitionApprovedEtb.toLocaleString()} ${t('birr')}`}
            icon={Banknote}
            hint={t('open')}
            onClick={() => navigate(`/app/${role}/payroll?tab=tuition`)}
          />
        )}
        {perms.viewAllSalaries(role) && counts.monthlyPayrollEtb !== undefined && (
          <StatCard
            label={t('monthlyBasePayroll')}
            value={`${counts.monthlyPayrollEtb.toLocaleString()} ${t('birr')}`}
            icon={Wallet}
            hint={t('open')}
            onClick={() => navigate(`/app/${role}/payroll`)}
          />
        )}
        {perms.viewAllSalaries(role) && counts.pendingPayments !== undefined && (
          <StatCard
            label={t('pendingExamPayments')}
            value={counts.pendingPayments}
            icon={FileText}
            hint={t('open')}
            onClick={() => navigate(`/app/${role}/study/manage`)}
          />
        )}
      </div>

      {role === 'student' && (studentProfile || assignment) && (
        <Card className="mt-6 border-primary/35 bg-primary/5">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1">
                <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-primary">
                  <Video className="size-4" />
                  {t('myUstazAndSupervisor')}
                </p>
                {assignment ? (
                  <>
                    <h2 className="text-xl font-semibold text-foreground">
                      {assignment.ustaz_name} · {assignment.slot_label}
                    </h2>
                    <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-1 rounded bg-background px-2 py-0.5 font-mono font-semibold text-foreground">
                        <Clock className="size-3 text-primary" />
                        {assignment.scheduled_time} – {assignment.end_time}
                      </span>
                      <span>
                        {assignment.is_due_now || assignment.last_link_sent_date === serverDate
                          ? t('linkAutoSentNote', { time: assignment.scheduled_time })
                          : t('linkWaitingTime', { time: assignment.scheduled_time })}
                      </span>
                    </p>
                  </>
                ) : (
                  <p className="text-sm font-medium text-foreground">
                    {studentProfile?.status === 'pending'
                      ? t('ustazPendingFinanceShort')
                      : studentProfile?.ustaz_name || t('notAssignedYet')}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {assignment && (
                  <a
                    href={assignment.meeting_link}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[48px] items-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground shadow-soft hover:opacity-95"
                  >
                    <ExternalLink className="size-4" />
                    {t('joinMeetingNow')}
                  </a>
                )}
                <Link
                  to="/app/student/meetings"
                  className="inline-flex min-h-[48px] items-center rounded-xl border border-border bg-card px-4 text-xs font-medium text-foreground hover:bg-muted"
                >
                  {t('meetings')}
                </Link>
              </div>
            </div>

            {studentProfile && (
              <div className="grid gap-3 border-t border-primary/15 pt-3 sm:grid-cols-2">
                <div className="rounded-xl border border-border/70 bg-card/80 p-3">
                  <p className="text-xs font-medium text-muted-foreground">{t('assignedUstazLabel')}</p>
                  <p className="mt-0.5 flex items-center gap-1.5 text-sm font-semibold text-foreground">
                    <GraduationCap className="size-4 text-primary" />
                    {studentProfile.status === 'pending'
                      ? t('ustazPendingFinanceShort')
                      : studentProfile.ustaz_name || assignment?.ustaz_name || t('notAssignedYet')}
                  </p>
                  {studentProfile.ustaz_phone && studentProfile.status === 'approved' && (
                    <p className="mt-1 flex items-center gap-1 font-mono text-xs text-muted-foreground">
                      <Phone className="size-3" />
                      {studentProfile.ustaz_phone}
                    </p>
                  )}
                </div>

                <div className="rounded-xl border border-border/70 bg-card/80 p-3">
                  <p className="text-xs font-medium text-muted-foreground">{t('mySupervisorLabel')}</p>
                  <p className="mt-0.5 flex items-center gap-1.5 text-sm font-semibold text-foreground">
                    <UserCheck className="size-4 text-primary" />
                    {studentProfile.supervisor_name || t('notAssignedYet')}
                    {studentProfile.group_name ? ` · ${studentProfile.group_name}` : ''}
                  </p>
                  {studentProfile.supervisor_phone && (
                    <p className="mt-1 flex items-center gap-1 font-mono text-xs text-muted-foreground">
                      <Phone className="size-3" />
                      {studentProfile.supervisor_phone}
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>
        </Card>
      )}

      {role === 'ustaz' && (
        <Card className="mt-6 border-primary/35 bg-primary/5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1.5">
              <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-primary">
                <Clock className="size-4" />
                {t('ustazMyConvenientHours')}
              </p>
              <p className="text-sm text-foreground">{t('ustazAddHoursCardDesc')}</p>
              {(() => {
                const mySlots = (data.ustazSlots ?? []).filter(
                  (sl) => sl.ustaz_id === user.id && sl.is_active
                );
                if (mySlots.length === 0) return null;
                return (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {mySlots.map((sl) => (
                      <span
                        key={sl.id}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-primary/25 bg-card px-2.5 py-1 font-mono text-xs font-semibold text-foreground"
                      >
                        <Clock className="size-3 text-primary" />
                        {sl.start_time}–{sl.end_time}
                      </span>
                    ))}
                  </div>
                );
              })()}
            </div>
            <Link
              to="/app/ustaz/meetings"
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground shadow-soft hover:opacity-95 sm:w-auto"
            >
              <Clock className="size-4" />
              {t('fillMyAvailableHours')}
              <ArrowRight className="size-4" />
            </Link>
          </div>
        </Card>
      )}

      {perms.assignStudentSchedules(role) &&
        !isSupervisorOrAdmin &&
        overviewStudents.length > 0 && (
          <Card className="mt-6">
            <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
              <div>
                <h2 className="text-lg font-semibold text-foreground">
                  {t('studentUstazSupervisorTitle')}
                </h2>
                <p className="text-xs text-muted-foreground">{t('studentUstazSupervisorSub')}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  to={`/app/${role}/meetings`}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-primary px-3.5 py-2 text-xs font-semibold text-primary-foreground shadow-soft hover:opacity-95 sm:min-h-0"
                >
                  <Clock className="size-3.5" />
                  {t('assignTimeShortcut')}
                </Link>
                <Link
                  to={`/app/${role}/students`}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-border bg-card px-3.5 py-2 text-xs font-semibold text-primary hover:bg-muted sm:min-h-0"
                >
                  {t('viewAllStudents')}
                  <ArrowRight className="size-3.5" />
                </Link>
              </div>
            </div>
            <div className="space-y-2.5 md:hidden">
              {overviewStudents.slice(0, 8).map((st) => {
                const grp = (data.groups ?? []).find((g) => g.id === st.group_id);
                return (
                  <div key={st.id} className="rounded-xl border border-border bg-background/60 p-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold text-foreground">{st.full_name}</p>
                        <p className="font-mono text-xs text-muted-foreground">{st.phone || '—'}</p>
                      </div>
                      <StatusTag status={st.status} />
                    </div>
                    <p className="mt-2 text-xs text-muted-foreground">
                      {t('assignedUstazLabel')}:{' '}
                      <span className="font-medium text-foreground">
                        {st.status === 'pending'
                          ? t('ustazPendingFinanceShort')
                          : st.ustaz_id
                            ? nameOf(st.ustaz_id)
                            : t('notAssignedYet')}
                      </span>
                      {grp ? ` · ${grp.name}` : ''}
                    </p>
                  </div>
                );
              })}
            </div>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-border text-xs text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">{t('student')}</th>
                    <th className="py-2 pr-3 font-medium">{t('assignedUstazLabel')}</th>
                    <th className="py-2 pr-3 font-medium">{t('supervisorAndGroup')}</th>
                    <th className="py-2 font-medium">{t('status')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {overviewStudents.slice(0, 8).map((st) => {
                    const grp = (data.groups ?? []).find((g) => g.id === st.group_id);
                    return (
                      <tr key={st.id} className="hover:bg-muted/30">
                        <td className="py-2.5 pr-3">
                          <p className="font-medium text-foreground">{st.full_name}</p>
                          <p className="font-mono text-xs text-muted-foreground">{st.phone || '—'}</p>
                        </td>
                        <td className="py-2.5 pr-3">
                          {st.status === 'pending' ? (
                            <span className="inline-flex items-center rounded bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                              {t('ustazPendingFinanceShort')}
                            </span>
                          ) : st.ustaz_id ? (
                            <span className="font-medium text-foreground">{nameOf(st.ustaz_id)}</span>
                          ) : (
                            <span className="text-xs text-muted-foreground">{t('notAssignedYet')}</span>
                          )}
                        </td>
                        <td className="py-2.5 pr-3 text-xs">
                          {grp ? (
                            <>
                              <p className="font-medium text-foreground">{nameOf(grp.supervisor_id)}</p>
                              <p className="text-muted-foreground">{grp.name}</p>
                            </>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                        <td className="py-2.5">
                          <StatusTag status={st.status} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        )}

      {!perms.manageLiveStream(role) &&
        data.liveStream?.is_live &&
        (Boolean(data.liveHostActive) || Boolean(data.liveStream.embed_url)) && (
          <div className="mt-6">
            <PublicLivePlayer compact hideWhenOffline fullViewTo={`/app/${role}/live`} />
          </div>
        )}

      {data.liveStream && perms.manageLiveStream(role) && (
          <Card className="mt-6 border-rose-500/35 bg-rose-500/5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded px-2 py-0.5 text-[11px] font-bold tracking-wide text-white ${
                      data.liveStream.is_live && (data.liveHostActive || data.liveStream.embed_url)
                        ? 'bg-rose-600'
                        : 'bg-muted-foreground'
                    }`}
                  >
                    <Radio
                      className={`size-3 ${
                        data.liveStream.is_live && (data.liveHostActive || data.liveStream.embed_url)
                          ? 'animate-pulse'
                          : ''
                      }`}
                    />
                    {data.liveStream.is_live && (data.liveHostActive || data.liveStream.embed_url)
                      ? t('liveNowBadge')
                      : data.liveStream.is_live
                        ? t('waitingForHostCamera')
                        : t('streamOfflineAdminOnly')}
                  </span>
                </div>
                <h2 className="text-lg font-semibold text-foreground">
                  {lang === 'en' ? data.liveStream.title_en : data.liveStream.title_am}
                </h2>
                <p className="text-xs text-muted-foreground">
                  {data.liveStream.is_live && (data.liveHostActive || data.liveStream.embed_url)
                    ? t('liveStreamDesc')
                    : t('streamOfflineAdminOnlyDesc')}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  to={`/app/${role}/live`}
                  className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white shadow-soft transition-colors hover:bg-rose-700"
                >
                  <Radio className="size-4" />
                  {!data.liveHostActive && !data.liveStream.embed_url && perms.manageLiveStream(role)
                    ? t('openLiveStudioToBroadcast')
                    : t('watchOnPlatform')}
                </Link>
                {perms.manageLiveStream(role) && data.liveStream.url && (
                  <a
                    href={data.liveStream.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-3.5 py-2.5 text-xs font-medium text-foreground hover:bg-muted"
                  >
                    <ExternalLink className="size-4" />
                    StreamYard
                  </a>
                )}
              </div>
            </div>
          </Card>
        )}

      {(role === 'admin' || role === 'owner') && (
        <section className="mt-10 hidden md:block">
          <h2 className="text-lg font-semibold text-foreground">{t('platformPortals')}</h2>
          <p className="mb-3 text-xs text-muted-foreground">{t('platformPortalsSub')}</p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {ROLES.map((portalRole) => {
              const Icon = ROLE_ICONS?.[portalRole] ?? GraduationCap;
              return (
                <Link
                  key={portalRole}
                  to={`/login/${portalRole}`}
                  className="group flex items-center gap-3 rounded-xl border border-border bg-card p-3.5 shadow-soft transition-all hover:-translate-y-0.5 hover:border-primary/40"
                >
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                    <Icon className="size-5" />
                  </span>
                  <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                    {roleLabel(portalRole)}
                  </span>
                  <ArrowRight className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-primary" />
                </Link>
              );
            })}
          </div>
        </section>
      )}

      <h2 className="mb-3 mt-8 text-lg font-semibold text-foreground">{t('quickLinks')}</h2>
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
        {(ROLE_TABS?.[role] ?? [])
          .filter((tab) => tab !== 'dashboard')
          .map((tab) => (
            <Link
              key={tab}
              to={`/app/${role}/${TAB_PATH?.[tab] ?? ''}`}
              className="flex min-h-[48px] items-center justify-between rounded-xl border border-border bg-card px-4 py-3 font-medium text-foreground shadow-soft transition-all hover:-translate-y-0.5 hover:border-primary/40"
            >
              <span>{t(tab)}</span>
              <ArrowRight className="size-4 text-muted-foreground" />
            </Link>
          ))}
      </div>

      {notifications.length > 0 && (
        <>
          <h2 className="mb-3 mt-10 text-lg font-semibold text-foreground">
            {t('notifications')}
          </h2>
          <div className="divide-y divide-border rounded-xl border border-border bg-card shadow-soft">
            {notifications.slice(0, 5).map((n) => (
              <Link
                key={n.id}
                to={n.link ? `/app/${role}${n.link}` : `/app/${role}/notifications`}
                className="flex items-center justify-between gap-3 px-4 py-3 text-sm transition-colors hover:bg-muted/40"
              >
                <span className={n.is_read ? 'text-muted-foreground' : 'font-medium text-foreground'}>
                  {lang === 'en' ? n.title_en : n.title_am}
                </span>
                <span className="font-mono text-xs tabular-nums text-muted-foreground">
                  {formatDate(n.created_at)}
                </span>
              </Link>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
