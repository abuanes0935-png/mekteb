import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  Check,
  Clock,
  Copy,
  Link2,
  MessageSquare,
  Pencil,
  Plus,
  ShieldOff,
  Trash2,
  UserMinus,
  X,
} from 'lucide-react';
import { useParams, useSearchParams } from 'react-router-dom';
import {
  Button,
  Card,
  ConfirmModal,
  DataTable,
  EmptyState,
  Field,
  Input,
  Modal,
  PageHeader,
  Select,
  StatusTag,
  Textarea,
  cn,
} from '../components/ui.tsx';
import { apiFetch, formatDate, getClientLocalClock, useAppData, useToast } from '../lib/api.tsx';
import { useI18n } from '../lib/i18n.tsx';
import { buildPublicPortalUrl } from '../shared/publicUrl.ts';
import { isValidRole, perms } from '../shared/roles.ts';
import type { Student, StudentStatus } from '../shared/types.ts';

function todayYYYYMMDD(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function computeSubscription(
  startDate?: string | null,
  paidMonths?: number | null
): { paidUntil: string; remainingMonths: number; isExpired: boolean } | null {
  if (!startDate || paidMonths === undefined || paidMonths === null || !Number.isFinite(paidMonths)) {
    return null;
  }
  const parts = startDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
  const [y, m, d] = parts;
  const start = new Date(Date.UTC(y, m - 1, d));
  if (Number.isNaN(start.getTime())) return null;

  const targetMonth = m - 1 + Math.max(0, Math.trunc(paidMonths));
  const end = new Date(Date.UTC(y, targetMonth, 1));
  const lastDayOfTargetMonth = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate();
  end.setUTCDate(Math.min(d, lastDayOfTargetMonth));

  const paidUntil = end.toISOString().slice(0, 10);
  const diffDays = (end.getTime() - Date.now()) / 86_400_000;
  const remainingMonths = Math.max(0, Number((diffDays / 30.4375).toFixed(1)));
  return {
    paidUntil,
    remainingMonths,
    isExpired: diffDays < 0,
  };
}

export function StudentsPage() {
  const { role } = useParams<{ role: string }>();
  const [searchParams] = useSearchParams();
  const { t, lang } = useI18n();
  const { data: appData, nameOf, refresh } = useAppData();
  const toast = useToast();

  const activeRole = isValidRole(role) ? role : 'supervisor';
  const canEdit = perms.registerStudents(activeRole);
  const canAssignSchedule = perms.assignStudentSchedules(activeRole);
  const canEditFields = canEdit || activeRole === 'supervisor' || activeRole === 'operator';
  const canAddLead = perms.addStudentLead(activeRole);
  const canApprove = perms.approveStudentRegistration(activeRole);
  const canMarkLeft = perms.markStudentLeft(activeRole);
  const canDelete = perms.deleteStudents(activeRole);
  const canIssueLink = perms.issueStudentLoginLink(activeRole);
  const canRevokeLink = activeRole === 'admin' || activeRole === 'owner';
  const canReplyWebsite =
    perms.manageWebsiteContent(activeRole) ||
    perms.approveStudentRegistration(activeRole) ||
    perms.registerStudents(activeRole);

  const [students, setStudents] = useState<Student[]>([]);
  const [loading, setLoading] = useState(true);
  const initialStatus = searchParams.get('status');
  const [statusFilter, setStatusFilter] = useState<'' | StudentStatus>(
    initialStatus === 'pending' ||
      initialStatus === 'approved' ||
      initialStatus === 'left' ||
      initialStatus === 'cancelled'
      ? initialStatus
      : ''
  );
  const [groupFilter, setGroupFilter] = useState<string>('');
  const [ustazFilter, setUstazFilter] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [detailStudent, setDetailStudent] = useState<Student | null>(null);
  const [linkBusyId, setLinkBusyId] = useState<string | null>(null);
  const [copiedStudentId, setCopiedStudentId] = useState<string | null>(null);
  const [manualLinkModal, setManualLinkModal] = useState<{ name: string; url: string } | null>(null);

  const [replyTarget, setReplyTarget] = useState<Student | null>(null);
  const [replyForm, setReplyForm] = useState({
    enrollment_type: 'trial' as 'trial' | 'regular',
    fee_amount_etb: '0',
    website_reply: '',
    website_trial_link: '',
    issue_portal_link: false,
  });

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Student | null>(null);
  const [selectedSlotId, setSelectedSlotId] = useState('');
  const [scheduleTarget, setScheduleTarget] = useState<Student | null>(null);
  const [scheduleForm, setScheduleForm] = useState({
    slot_id: '',
    preferred_start_time: '',
    preferred_end_time: '',
    preferred_time_note: '',
  });
  const [form, setForm] = useState({
    full_name: '',
    phone: '',
    group_id: '',
    ustaz_id: '',
    course_id: '',
    referrer_id: '',
    source: '',
    start_date: todayYYYYMMDD(),
    paid_months: '1',
    enrollment_type: 'regular' as 'trial' | 'regular',
    fee_amount_etb: '',
    remaining_lessons: '',
    preferred_start_time: '',
    preferred_end_time: '',
    preferred_time_note: '',
  });

  const [confirmAction, setConfirmAction] = useState<{
    student: Student;
    status: 'approved' | 'cancelled';
  } | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<Student | null>(null);
  const [leftTarget, setLeftTarget] = useState<Student | null>(null);
  const [leftForm, setLeftForm] = useState({ leave_reason_id: '', leave_note: '' });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ students: Student[] }>('/api/students', { role: activeRole });
      setStudents(res.students);
    } catch (err) {
      // Avoid retaining another role's or earlier request's student list on failure.
      setStudents([]);
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [activeRole, toast]);

  useEffect(() => {
    const st = searchParams.get('status');
    if (st === 'pending' || st === 'approved' || st === 'left' || st === 'cancelled') {
      setStatusFilter(st);
    }
  }, [searchParams]);

  useEffect(() => {
    load();
  }, [load]);

  const activeUstazes = (appData?.people ?? []).filter(
    (p) => p.is_active && p.roles.includes('ustaz')
  );

  const ustazSlotSummary = (ustazId: string): string => {
    const slots = (appData?.ustazSlots ?? []).filter(
      (sl) => sl.ustaz_id === ustazId && sl.is_active
    );
    if (slots.length === 0) return '';
    return slots.map((sl) => `${sl.start_time}–${sl.end_time}`).join(', ');
  };

  const activeUstazSlots = (appData?.ustazSlots ?? []).filter(
    (sl) => sl.is_active && activeUstazes.some((u) => u.id === sl.ustaz_id)
  );

  function openNew() {
    setEditing(null);
    setSelectedSlotId('');
    setForm({
      full_name: '',
      phone: '',
      group_id: appData?.groups[0]?.id ?? '',
      ustaz_id: '',
      course_id: appData?.courses[0]?.id ?? '',
      referrer_id: '',
      source: '',
      start_date: todayYYYYMMDD(),
      paid_months: '1',
      enrollment_type: 'regular',
      fee_amount_etb: '',
      remaining_lessons: '',
      preferred_start_time: '',
      preferred_end_time: '',
      preferred_time_note: '',
    });
    setModalOpen(true);
  }

  function openEdit(st: Student) {
    setEditing(st);
    setSelectedSlotId('');
    setForm({
      full_name: st.full_name,
      phone: st.phone,
      group_id: st.group_id ?? '',
      ustaz_id: st.status === 'approved' ? st.ustaz_id ?? '' : '',
      course_id: st.course_id ?? '',
      referrer_id: st.referrer_id ?? '',
      source: st.source,
      start_date: st.start_date ?? st.created_at.slice(0, 10),
      paid_months: st.paid_months !== undefined && st.paid_months !== null ? String(st.paid_months) : '',
      enrollment_type: st.enrollment_type ?? 'regular',
      fee_amount_etb:
        st.fee_amount_etb !== undefined && st.fee_amount_etb !== null ? String(st.fee_amount_etb) : '',
      remaining_lessons: st.remaining_lessons ?? '',
      preferred_start_time: st.preferred_start_time ?? '',
      preferred_end_time: st.preferred_end_time ?? '',
      preferred_time_note: st.preferred_time_note ?? '',
    });
    setModalOpen(true);
  }

  function openScheduleModal(st: Student) {
    setScheduleTarget(st);
    const matchingSlot =
      activeUstazSlots.find(
        (sl) =>
          sl.ustaz_id === st.ustaz_id &&
          sl.start_time === st.preferred_start_time
      ) ??
      activeUstazSlots.find((sl) => sl.ustaz_id === st.ustaz_id) ??
      null;
    setScheduleForm({
      slot_id: matchingSlot?.id ?? '',
      preferred_start_time: st.preferred_start_time ?? matchingSlot?.start_time ?? '',
      preferred_end_time: st.preferred_end_time ?? matchingSlot?.end_time ?? '',
      preferred_time_note: st.preferred_time_note ?? '',
    });
  }

  async function handleSaveQuickSchedule(e: React.FormEvent) {
    e.preventDefault();
    if (!scheduleTarget) return;
    setBusy(true);
    try {
      const { localTime, localDate } = getClientLocalClock();
      const res = await apiFetch<{ pendingSaved?: boolean }>(
        '/api/meetings/auto-assign',
        {
          method: 'POST',
          role: activeRole,
          body: JSON.stringify({
            student_id: scheduleTarget.id,
            ...(scheduleForm.slot_id ? { slot_id: scheduleForm.slot_id } : {}),
            preferred_start_time: scheduleForm.preferred_start_time || undefined,
            preferred_end_time: scheduleForm.preferred_end_time || undefined,
            preferred_time_note: scheduleForm.preferred_time_note || undefined,
            localTime,
            localDate,
          }),
        }
      );
      const timeText = `${scheduleForm.preferred_start_time || '—'}${
        scheduleForm.preferred_end_time ? `–${scheduleForm.preferred_end_time}` : ''
      }`;
      toast.success(
        res.pendingSaved
          ? t('pendingStudentTimeSavedNotice', {
              student: scheduleTarget.full_name,
              time: timeText,
            })
          : t('studentScheduleSavedNotice', {
              student: scheduleTarget.full_name,
              time: timeText,
            })
      );
      setScheduleTarget(null);
      await load();
      await refresh();
    } catch (err) {
      const code = err instanceof Error ? err.message : String(err);
      toast.error(code === 'USTAZ_REQUIRES_FINANCE_APPROVAL' ? t('ustazRequiresFinanceApproval') : code);
    } finally {
      setBusy(false);
    }
  }

  function openReplyModal(st: Student) {
    setReplyTarget(st);
    setReplyForm({
      enrollment_type: st.enrollment_type ?? 'regular',
      fee_amount_etb:
        st.fee_amount_etb !== undefined && st.fee_amount_etb !== null ? String(st.fee_amount_etb) : '0',
      website_reply: st.website_reply ?? '',
      website_trial_link: st.website_trial_link ?? '',
      issue_portal_link: false,
    });
  }

  async function handleSaveReply(e: React.FormEvent) {
    e.preventDefault();
    if (!replyTarget) return;
    setBusy(true);
    try {
      await apiFetch(`/api/website/students/${replyTarget.id}/reply`, {
        method: 'POST',
        role: activeRole,
        body: JSON.stringify({
          enrollment_type: replyForm.enrollment_type,
          fee_amount_etb:
            replyForm.fee_amount_etb.trim() === ''
              ? null
              : Math.max(0, Math.round(Number(replyForm.fee_amount_etb) || 0)),
          website_reply: replyForm.website_reply,
          website_trial_link: replyForm.website_trial_link,
          issue_portal_link: canIssueLink ? replyForm.issue_portal_link : false,
        }),
      });
      toast.success(t('replySavedNotice'));
      setReplyTarget(null);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const paidMonthsNum =
        form.paid_months.trim() === '' ? null : Math.max(0, Math.min(120, Math.trunc(Number(form.paid_months))));
      const feeEtbNum =
        form.fee_amount_etb.trim() === '' ? null : Math.max(0, Math.round(Number(form.fee_amount_etb) || 0));
      const payload: Record<string, unknown> = {
        full_name: form.full_name,
        phone: form.phone,
        group_id: form.group_id || null,
        course_id: form.course_id || null,
        source: form.source,
        start_date: form.start_date || null,
        paid_months: form.enrollment_type === 'trial' ? 0 : paidMonthsNum,
        enrollment_type: form.enrollment_type,
        fee_amount_etb: form.enrollment_type === 'trial' && feeEtbNum === null ? 0 : feeEtbNum,
        remaining_lessons: form.remaining_lessons || null,
        preferred_start_time: form.preferred_start_time || null,
        preferred_end_time: form.preferred_end_time || null,
        preferred_time_note: form.preferred_time_note || null,
      };
      if (canEdit) {
        payload.referrer_id = form.referrer_id || null;
      }
      if (editing && editing.status === 'approved') {
        payload.ustaz_id = form.ustaz_id || null;
      }

      if (editing) {
        await apiFetch(`/api/students/${editing.id}`, {
          method: 'PATCH',
          role: activeRole,
          body: JSON.stringify(payload),
        });
        if (selectedSlotId && editing.status === 'approved') {
          const { localTime, localDate } = getClientLocalClock();
          await apiFetch('/api/meetings/auto-assign', {
            method: 'POST',
            role: activeRole,
            body: JSON.stringify({
              student_id: editing.id,
              slot_id: selectedSlotId,
              preferred_start_time: form.preferred_start_time || undefined,
              preferred_end_time: form.preferred_end_time || undefined,
              preferred_time_note: form.preferred_time_note || undefined,
              localTime,
              localDate,
            }),
          }).catch(() => {});
        }
        toast.success(t('updated'));
      } else {
        await apiFetch('/api/students', {
          method: 'POST',
          role: activeRole,
          body: JSON.stringify(payload),
        });
        toast.success(t('studentAdded'));
      }
      setModalOpen(false);
      await load();
      await refresh();
    } catch (err) {
      const code = err instanceof Error ? err.message : String(err);
      toast.error(code === 'USTAZ_REQUIRES_FINANCE_APPROVAL' ? t('ustazRequiresFinanceApproval') : code);
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmStatus() {
    if (!confirmAction) return;
    setBusy(true);
    try {
      await apiFetch(`/api/students/${confirmAction.student.id}`, {
        method: 'PATCH',
        role: activeRole,
        body: JSON.stringify({ status: confirmAction.status }),
      });
      toast.success(t('updated'));
      setConfirmAction(null);
      await load();
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteStudent() {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await apiFetch(`/api/students/${deleteTarget.id}`, {
        method: 'DELETE',
        role: activeRole,
      });
      toast.success(t('deleted'));
      if (detailStudent?.id === deleteTarget.id) setDetailStudent(null);
      setDeleteTarget(null);
      await load();
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleMarkLeft(e: React.FormEvent) {
    e.preventDefault();
    if (!leftTarget) return;
    setBusy(true);
    try {
      await apiFetch(`/api/students/${leftTarget.id}`, {
        method: 'PATCH',
        role: activeRole,
        body: JSON.stringify({
          status: 'left',
          leave_reason_id: leftForm.leave_reason_id,
          leave_note: leftForm.leave_note,
        }),
      });
      toast.success(t('updated'));
      setLeftTarget(null);
      await load();
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleCopyLoginLink(s: Student) {
    setLinkBusyId(s.id);
    try {
      const res = await apiFetch<{
        loginPath: string;
        loginUrl?: string;
        publicAppUrl?: string;
        expiresAt: string;
        studentName: string;
      }>(`/api/students/${s.id}/login-link`, { method: 'POST', role: activeRole });
      const fullUrl =
        res.loginUrl ||
        buildPublicPortalUrl(res.loginPath, {
          serverPublicUrl: res.publicAppUrl || appData?.publicAppUrl,
          currentOrigin: typeof window !== 'undefined' ? window.location.origin : '',
        });
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(fullUrl);
          setCopiedStudentId(s.id);
          toast.success(t('studentLinkCopied', { name: s.full_name }));
          window.setTimeout(() => {
            setCopiedStudentId((prev) => (prev === s.id ? null : prev));
          }, 2500);
        } else {
          setManualLinkModal({ name: s.full_name, url: fullUrl });
        }
      } catch {
        setManualLinkModal({ name: s.full_name, url: fullUrl });
      }
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setLinkBusyId(null);
    }
  }

  async function handleRevokeLoginLinks(s: Student) {
    setBusy(true);
    try {
      await apiFetch(`/api/students/${s.id}/revoke-login-links`, {
        method: 'POST',
        role: activeRole,
      });
      toast.success(t('studentLinksRevoked', { name: s.full_name }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const groupInfo = (id?: string | null) => appData?.groups.find((g) => g.id === id) ?? null;
  const courseTitle = (id?: string | null) =>
    appData?.courses.find((c) => c.id === id)?.title ?? '—';

  const sub = canAddLead ? t('studentsSubAllStaff') : t('studentsSubReadOnly');

  const filtered = students.filter((s) => {
    if (statusFilter && s.status !== statusFilter) return false;
    if (groupFilter && s.group_id !== groupFilter) return false;
    if (ustazFilter && s.ustaz_id !== ustazFilter) return false;
    return true;
  });

  const canAssignUstazInForm = Boolean(editing && editing.status === 'approved');
  const formSubPreview = computeSubscription(
    form.start_date || null,
    form.paid_months.trim() === '' ? null : Number(form.paid_months)
  );

  return (
    <div>
      <PageHeader
        title={t('students')}
        sub={sub}
        actions={
          canEdit || canAddLead ? (
            <Button onClick={openNew}>
              <Plus className="size-4" />
              {t('newStudent')}
            </Button>
          ) : undefined
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="flex flex-wrap gap-1 rounded-lg bg-muted p-1 w-fit">
          {(['', 'pending', 'approved', 'left', 'cancelled'] as const).map((st) => (
            <button
              key={st || 'all'}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={cn(
                'whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
                statusFilter === st
                  ? 'bg-card text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {st ? t(st) : t('all')}
            </button>
          ))}
        </div>

        <div className="w-56">
          <Select value={groupFilter} onChange={(e) => setGroupFilter(e.target.value)}>
            <option value="">{t('allSupervisorsGroups')}</option>
            {(appData?.groups ?? []).map((g) => (
              <option key={g.id} value={g.id}>
                {g.name} ({nameOf(g.supervisor_id)})
              </option>
            ))}
          </Select>
        </div>

        <div className="w-52">
          <Select value={ustazFilter} onChange={(e) => setUstazFilter(e.target.value)}>
            <option value="">{t('allUstazesFilter')}</option>
            {activeUstazes.map((u) => (
              <option key={u.id} value={u.id}>
                {u.full_name}
              </option>
            ))}
          </Select>
        </div>
      </div>

      <Card>
        {loading ? (
          <EmptyState message="…" />
        ) : (
          <DataTable
            rows={filtered}
            cols={[
              {
                key: 'name',
                label: t('fullName'),
                value: (s) => s.full_name,
                render: (s) => (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setDetailStudent(s)}
                      className="font-medium text-primary hover:underline text-left"
                    >
                      {s.full_name}
                    </button>
                    {s.source === 'website' && (
                      <span className="text-[11px] font-medium text-primary/80">
                        · {t('websiteSourceBadge')}
                      </span>
                    )}
                    {canIssueLink && s.status !== 'left' && s.status !== 'cancelled' && (
                      <button
                        type="button"
                        disabled={linkBusyId === s.id}
                        onClick={() => handleCopyLoginLink(s)}
                        title={t('copyStudentLoginLink')}
                        className={cn(
                          'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0',
                          copiedStudentId === s.id
                            ? 'border-success/40 bg-success/15 text-success'
                            : 'border-primary/25 bg-primary/5 text-primary hover:bg-primary/15',
                          linkBusyId === s.id && 'opacity-60 pointer-events-none'
                        )}
                      >
                        {copiedStudentId === s.id ? (
                          <>
                            <Check className="size-3" />
                            {t('copied')}
                          </>
                        ) : (
                          <>
                            <Link2 className="size-3" />
                            {t('copyLoginLink')}
                          </>
                        )}
                      </button>
                    )}
                  </div>
                ),
              },
              { key: 'phone', label: t('phone'), value: (s) => s.phone || '—' },
              {
                key: 'group',
                label: t('supervisorGroupLabel'),
                value: (s) => groupInfo(s.group_id)?.name ?? '—',
                render: (s) => {
                  const grp = groupInfo(s.group_id);
                  if (!grp) return <span className="text-muted-foreground">—</span>;
                  return (
                    <div>
                      <p className="text-xs font-medium text-foreground">{grp.name}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {t('supervisor')}: {nameOf(grp.supervisor_id)}
                      </p>
                    </div>
                  );
                },
              },
              {
                key: 'ustaz',
                label: t('assignedUstazLabel'),
                value: (s) => (s.ustaz_id ? nameOf(s.ustaz_id) : ''),
                render: (s) => {
                  if (s.status === 'pending') {
                    return (
                      <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                        {t('ustazPendingFinanceShort')}
                      </span>
                    );
                  }
                  return s.ustaz_id ? (
                    <span className="text-xs font-medium text-foreground">{nameOf(s.ustaz_id)}</span>
                  ) : (
                    <span className="text-xs text-muted-foreground">—</span>
                  );
                },
              },
              {
                key: 'plan',
                label: `${t('startDate')} / ${t('paidMonths')}`,
                value: (s) => s.start_date || formatDate(s.created_at),
                render: (s) => {
                  const subInfo = computeSubscription(s.start_date, s.paid_months);
                  return (
                    <div className="space-y-0.5 text-xs">
                      <p className="font-mono text-foreground">{s.start_date || formatDate(s.created_at)}</p>
                      {(s.enrollment_type === 'trial' || (s.fee_amount_etb !== undefined && s.fee_amount_etb !== null)) && (
                        <p className="font-mono text-[11px] font-semibold text-primary">
                          {s.enrollment_type === 'trial' ? `${t('trialClassShort')} · ` : ''}
                          {(s.fee_amount_etb ?? 0).toLocaleString()} {t('etbCurrency')}
                        </p>
                      )}
                      {s.paid_months !== undefined && s.paid_months !== null && s.paid_months > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-muted-foreground">
                            {s.paid_months} {t('monthsUnit')}
                          </span>
                          {subInfo && (
                            <span
                              className={cn(
                                'rounded px-1.5 py-0.5 text-[10px] font-semibold',
                                subInfo.isExpired
                                  ? 'bg-destructive/15 text-destructive'
                                  : 'bg-primary/10 text-primary'
                              )}
                            >
                              {subInfo.isExpired
                                ? t('expiredBadge')
                                : `${subInfo.remainingMonths} ${t('monthsUnit')}`}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                },
              },
              {
                key: 'lessons',
                label: t('remainingLessons'),
                value: (s) => s.remaining_lessons || '—',
                render: (s) => (
                  <span className="block max-w-[190px] truncate text-xs text-foreground" title={s.remaining_lessons ?? ''}>
                    {s.remaining_lessons || '—'}
                  </span>
                ),
              },
              {
                key: 'time',
                label: t('preferredTimeLabel'),
                value: (s) =>
                  s.preferred_start_time
                    ? `${s.preferred_start_time}${s.preferred_end_time ? `–${s.preferred_end_time}` : ''}`
                    : '',
                render: (s) => {
                  if (!s.preferred_start_time && !s.preferred_time_note) {
                    return <span className="text-xs text-muted-foreground">—</span>;
                  }
                  return (
                    <div className="text-xs">
                      {s.preferred_start_time && (
                        <p className="font-mono font-medium text-foreground">
                          {s.preferred_start_time}
                          {s.preferred_end_time ? `–${s.preferred_end_time}` : ''}
                        </p>
                      )}
                      {s.preferred_time_note && (
                        <p className="max-w-[140px] truncate text-[11px] text-muted-foreground" title={s.preferred_time_note}>
                          {s.preferred_time_note}
                        </p>
                      )}
                    </div>
                  );
                },
              },
              { key: 'course', label: t('course'), value: (s) => courseTitle(s.course_id) },
              {
                key: 'status',
                label: t('status'),
                value: (s) => s.status,
                render: (s) => <StatusTag status={s.status} />,
              },
              ...(canEditFields || canAssignSchedule || canApprove || canMarkLeft || canDelete || canReplyWebsite
                ? [
                    {
                      key: 'actions',
                      label: t('actions'),
                      value: () => '',
                      render: (s: Student) => (
                        <div className="flex flex-wrap items-center gap-1">
                          {canAssignSchedule && s.status !== 'left' && s.status !== 'cancelled' && (
                            <Button
                              size="sm"
                              variant="outline"
                              title={t('fillStudentScheduleBtn')}
                              onClick={() => openScheduleModal(s)}
                            >
                              <Clock className="size-3.5 text-primary" />
                              {t('fillStudentScheduleBtn')}
                            </Button>
                          )}
                          {canReplyWebsite && s.source === 'website' && (
                            <Button
                              size="sm"
                              variant="outline"
                              title={t('replyToStudentBtn')}
                              onClick={() => openReplyModal(s)}
                            >
                              <MessageSquare className="size-3.5 text-primary" />
                              {t('replyToStudentBtn')}
                            </Button>
                          )}
                          {canApprove && s.status === 'pending' && (
                            <>
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => setConfirmAction({ student: s, status: 'approved' })}
                              >
                                <Check className="size-3.5" />
                                {t('approve')}
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                aria-label={t('cancelReg')}
                                onClick={() => setConfirmAction({ student: s, status: 'cancelled' })}
                              >
                                <X className="size-3.5" />
                              </Button>
                            </>
                          )}
                          {canMarkLeft && s.status === 'approved' && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => {
                                setLeftTarget(s);
                                setLeftForm({
                                  leave_reason_id: appData?.leaveReasons[0]?.id ?? '',
                                  leave_note: '',
                                });
                              }}
                            >
                              <UserMinus className="size-3.5" />
                              {t('markLeft')}
                            </Button>
                          )}
                          {canEditFields && (
                            <Button
                              size="sm"
                              variant="ghost"
                              aria-label={t('edit')}
                              onClick={() => openEdit(s)}
                            >
                              <Pencil className="size-3.5" />
                            </Button>
                          )}
                          {canDelete && (
                            <Button
                              size="sm"
                              variant="ghost"
                              aria-label={t('delete')}
                              onClick={() => setDeleteTarget(s)}
                            >
                              <Trash2 className="size-3.5 text-destructive" />
                            </Button>
                          )}
                        </div>
                      ),
                    },
                  ]
                : []),
            ]}
          />
        )}
      </Card>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? t('editStudent') : t('newStudent')}
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('fullName')}>
              <Input
                required
                value={form.full_name}
                onChange={(e) => setForm({ ...form, full_name: e.target.value })}
              />
            </Field>
            <Field label={t('phone')}>
              <Input
                required
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
              />
            </Field>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('enrollmentTypeLabel')}>
              <Select
                value={form.enrollment_type}
                onChange={(e) => {
                  const nextType = e.target.value === 'trial' ? 'trial' : 'regular';
                  setForm({
                    ...form,
                    enrollment_type: nextType,
                    fee_amount_etb: nextType === 'trial' ? '0' : form.fee_amount_etb,
                  });
                }}
              >
                <option value="regular">{t('regularClassShort')}</option>
                <option value="trial">{t('trialClassShort')}</option>
              </Select>
            </Field>
            <Field label={t('feeAmountEtbLabel')}>
              <Input
                type="number"
                min={0}
                max={1000000}
                value={form.fee_amount_etb}
                onChange={(e) => setForm({ ...form, fee_amount_etb: e.target.value })}
                placeholder="1500"
              />
            </Field>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('startDate')}>
              <Input
                type="date"
                value={form.start_date}
                onChange={(e) => setForm({ ...form, start_date: e.target.value })}
              />
            </Field>
            <Field label={t('paidMonths')}>
              <Input
                type="number"
                min={0}
                max={120}
                value={form.paid_months}
                onChange={(e) => setForm({ ...form, paid_months: e.target.value })}
              />
              {formSubPreview && (
                <p className="mt-1 text-xs text-muted-foreground">
                  {t('paidUntilLabel')}: <span className="font-mono font-medium">{formSubPreview.paidUntil}</span> ·{' '}
                  {t('remainingMonthsLabel')}:{' '}
                  <span className={cn('font-semibold', formSubPreview.isExpired ? 'text-destructive' : 'text-primary')}>
                    {formSubPreview.isExpired
                      ? t('expiredBadge')
                      : `${formSubPreview.remainingMonths} ${t('monthsUnit')}`}
                  </span>
                </p>
              )}
            </Field>
          </div>

          <Field label={t('remainingLessons')}>
            <Input
              value={form.remaining_lessons}
              onChange={(e) => setForm({ ...form, remaining_lessons: e.target.value })}
              placeholder={t('remainingLessonsPlaceholder')}
            />
          </Field>

          <div className="rounded-xl border border-border bg-muted/30 p-3 space-y-3">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <Clock className="size-3.5 text-primary" />
              <span>{t('preferredTimeLabel')}</span>
            </div>
            {activeUstazSlots.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[11px] font-medium text-muted-foreground">
                  {t('pickFromUstazHours')}:
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {activeUstazSlots.map((sl) => {
                    const selected =
                      selectedSlotId === sl.id ||
                      (form.preferred_start_time === sl.start_time &&
                        form.preferred_end_time === sl.end_time &&
                        (!canAssignUstazInForm || form.ustaz_id === sl.ustaz_id));
                    return (
                      <button
                        key={sl.id}
                        type="button"
                        onClick={() => {
                          setSelectedSlotId(sl.id);
                          setForm((prev) => ({
                            ...prev,
                            preferred_start_time: sl.start_time,
                            preferred_end_time: sl.end_time,
                            ...(canAssignUstazInForm ? { ustaz_id: sl.ustaz_id } : {}),
                          }));
                        }}
                        className={cn(
                          'rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors',
                          selected
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'border-border bg-card text-foreground hover:border-primary/50'
                        )}
                      >
                        <span className="font-mono font-semibold">
                          {sl.start_time}–{sl.end_time}
                        </span>{' '}
                        · {nameOf(sl.ustaz_id)}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t('preferredStartTime')}>
                <Input
                  type="time"
                  value={form.preferred_start_time}
                  onChange={(e) => {
                    setSelectedSlotId('');
                    setForm({ ...form, preferred_start_time: e.target.value });
                  }}
                />
              </Field>
              <Field label={t('preferredEndTime')}>
                <Input
                  type="time"
                  value={form.preferred_end_time}
                  onChange={(e) => {
                    setSelectedSlotId('');
                    setForm({ ...form, preferred_end_time: e.target.value });
                  }}
                />
              </Field>
            </div>
            <Field label={t('preferredTimeNote')}>
              <Input
                value={form.preferred_time_note}
                onChange={(e) => setForm({ ...form, preferred_time_note: e.target.value })}
                placeholder={t('preferredTimeNotePlaceholder')}
              />
            </Field>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('supervisorGroupLabel')}>
              <Select
                value={form.group_id}
                onChange={(e) => setForm({ ...form, group_id: e.target.value })}
              >
                <option value="">{t('none')}</option>
                {(appData?.groups ?? []).map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name} ({nameOf(g.supervisor_id)})
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('course')}>
              <Select
                value={form.course_id}
                onChange={(e) => setForm({ ...form, course_id: e.target.value })}
              >
                <option value="">{t('none')}</option>
                {(appData?.courses ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <Field label={t('assignedUstazLabel')}>
            {canAssignUstazInForm ? (
              <>
                <Select
                  value={form.ustaz_id}
                  onChange={(e) => setForm({ ...form, ustaz_id: e.target.value })}
                >
                  <option value="">{t('none')}</option>
                  {activeUstazes.map((u) => {
                    const slotStr = ustazSlotSummary(u.id);
                    return (
                      <option key={u.id} value={u.id}>
                        {u.full_name}
                        {slotStr ? ` (${slotStr})` : ''}
                      </option>
                    );
                  })}
                </Select>
                {activeUstazes.some((u) => ustazSlotSummary(u.id)) && (
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    {t('ustazAvailableHoursHint')}:{' '}
                    {activeUstazes
                      .filter((u) => ustazSlotSummary(u.id))
                      .map((u) => `${u.full_name}: ${ustazSlotSummary(u.id)}`)
                      .join(' · ')}
                  </p>
                )}
              </>
            ) : (
              <div className="space-y-2">
                <Select disabled value="">
                  <option value="">{t('ustazPendingFinanceShort')}</option>
                </Select>
                <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                  <span>{t('ustazRequiresFinanceApproval')}</span>
                </div>
              </div>
            )}
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            {canEdit && (
              <Field label={t('referrer')}>
                <Select
                  value={form.referrer_id}
                  onChange={(e) => setForm({ ...form, referrer_id: e.target.value })}
                >
                  <option value="">{t('none')}</option>
                  {(appData?.people ?? [])
                    .filter((p) => !p.roles.includes('student'))
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.full_name}
                      </option>
                    ))}
                </Select>
              </Field>
            )}
            <Field label={t('studentSource')}>
              <Input
                value={form.source}
                onChange={(e) => setForm({ ...form, source: e.target.value })}
                placeholder="Telegram / TikTok / Referral"
              />
            </Field>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={busy}>
              {t('save')}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(leftTarget)}
        onClose={() => setLeftTarget(null)}
        title={`${t('markLeft')} — ${leftTarget?.full_name ?? ''}`}
      >
        <form onSubmit={handleMarkLeft} className="space-y-4">
          <Field label={t('leaveReason')}>
            <Select
              required
              value={leftForm.leave_reason_id}
              onChange={(e) => setLeftForm({ ...leftForm, leave_reason_id: e.target.value })}
            >
              {(appData?.leaveReasons ?? []).map((r) => (
                <option key={r.id} value={r.id}>
                  {lang === 'en' ? r.name_en : r.name_am}
                  {r.counts_penalty ? ` (${t('penalty')})` : ''}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('note')}>
            <Textarea
              rows={3}
              value={leftForm.leave_note}
              onChange={(e) => setLeftForm({ ...leftForm, leave_note: e.target.value })}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setLeftTarget(null)}>
              {t('cancel')}
            </Button>
            <Button type="submit" variant="danger" disabled={busy}>
              {t('markLeft')}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmModal
        open={Boolean(confirmAction)}
        title={
          confirmAction?.status === 'approved' ? t('confirmApprove') : t('confirmCancelReg')
        }
        onCancel={() => setConfirmAction(null)}
        onConfirm={handleConfirmStatus}
        busy={busy}
      />

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title={t('confirmDeleteStudent')}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDeleteStudent}
        busy={busy}
      />

      <Modal
        open={Boolean(detailStudent)}
        onClose={() => setDetailStudent(null)}
        title={t('studentProfile')}
        maxWidth="max-w-xl"
      >
        {detailStudent && (() => {
          const grp = appData?.groups.find((g) => g.id === detailStudent.group_id);
          const crs = appData?.courses.find((c) => c.id === detailStudent.course_id);
          const leaveR = appData?.leaveReasons.find((r) => r.id === detailStudent.leave_reason_id);
          const subInfo = computeSubscription(detailStudent.start_date, detailStudent.paid_months);
          return (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-3 border-b border-border pb-3">
                <div>
                  <h3 className="text-lg font-semibold text-foreground">{detailStudent.full_name}</h3>
                  <p className="text-xs font-mono text-muted-foreground">{detailStudent.phone || '—'}</p>
                </div>
                <StatusTag status={detailStudent.status} />
              </div>

              <div className="grid gap-3 sm:grid-cols-2 text-sm">
                <div className="rounded-lg bg-muted/40 p-3">
                  <p className="text-xs text-muted-foreground">{t('supervisorGroupLabel')}</p>
                  <p className="font-medium text-foreground">{grp?.name ?? '—'}</p>
                  {grp && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      {t('supervisor')}: {nameOf(grp.supervisor_id)}
                    </p>
                  )}
                </div>
                <div className="rounded-lg bg-muted/40 p-3">
                  <p className="text-xs text-muted-foreground">{t('assignedUstazLabel')}</p>
                  {detailStudent.status === 'pending' ? (
                    <p className="mt-0.5 text-xs font-medium text-amber-700 dark:text-amber-300">
                      {t('ustazPendingFinanceShort')}
                    </p>
                  ) : (
                    <>
                      <p className="font-medium text-foreground">
                        {detailStudent.ustaz_id ? nameOf(detailStudent.ustaz_id) : '—'}
                      </p>
                      {detailStudent.ustaz_id && ustazSlotSummary(detailStudent.ustaz_id) && (
                        <p className="mt-1 font-mono text-xs text-muted-foreground">
                          {ustazSlotSummary(detailStudent.ustaz_id)}
                        </p>
                      )}
                    </>
                  )}
                </div>

                <div className="rounded-lg bg-muted/40 p-3">
                  <p className="flex items-center gap-1 text-xs text-muted-foreground">
                    <Calendar className="size-3" />
                    {t('startDate')} &amp; {t('paidMonths')}
                  </p>
                  <p className="mt-0.5 font-mono font-medium text-foreground">
                    {detailStudent.start_date || formatDate(detailStudent.created_at)}
                    {detailStudent.paid_months !== undefined && detailStudent.paid_months !== null
                      ? ` · ${detailStudent.paid_months} ${t('monthsUnit')}`
                      : ''}
                  </p>
                  {subInfo && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      {t('paidUntilLabel')}: <span className="font-mono">{subInfo.paidUntil}</span> (
                      <span className={subInfo.isExpired ? 'text-destructive font-semibold' : 'text-primary font-semibold'}>
                        {subInfo.isExpired
                          ? t('expiredBadge')
                          : `${subInfo.remainingMonths} ${t('monthsUnit')}`}
                      </span>
                      )
                    </p>
                  )}
                </div>

                <div className="rounded-lg bg-muted/40 p-3">
                  <p className="flex items-center gap-1 text-xs text-muted-foreground">
                    <Clock className="size-3" />
                    {t('preferredTimeLabel')}
                  </p>
                  <p className="mt-0.5 font-mono font-medium text-foreground">
                    {detailStudent.preferred_start_time
                      ? `${detailStudent.preferred_start_time}${
                          detailStudent.preferred_end_time ? `–${detailStudent.preferred_end_time}` : ''
                        }`
                      : '—'}
                  </p>
                  {detailStudent.preferred_time_note && (
                    <p className="mt-1 text-xs text-muted-foreground">{detailStudent.preferred_time_note}</p>
                  )}
                </div>

                <div className="rounded-lg bg-muted/40 p-3 sm:col-span-2">
                  <p className="text-xs text-muted-foreground">{t('remainingLessons')}</p>
                  <p className="mt-0.5 font-medium text-foreground">
                    {detailStudent.remaining_lessons || '—'}
                  </p>
                </div>

                <div className="rounded-lg bg-muted/40 p-3">
                  <p className="text-xs text-muted-foreground">{t('course')}</p>
                  <p className="font-medium text-foreground">{crs?.title ?? '—'}</p>
                  {crs && <p className="mt-1 text-xs text-muted-foreground">{crs.level}</p>}
                </div>
                <div className="rounded-lg bg-muted/40 p-3">
                  <p className="text-xs text-muted-foreground">{t('referrer')}</p>
                  <p className="font-medium text-foreground">
                    {detailStudent.referrer_id ? nameOf(detailStudent.referrer_id) : '—'}
                  </p>
                </div>
                <div className="rounded-lg bg-muted/40 p-3">
                  <p className="text-xs text-muted-foreground">{t('studentSource')}</p>
                  <p className="font-medium text-foreground">{detailStudent.source || '—'}</p>
                </div>
                <div className="rounded-lg bg-muted/40 p-3">
                  <p className="text-xs text-muted-foreground">{t('registeredBy')}</p>
                  <p className="font-medium text-foreground">{nameOf(detailStudent.registered_by)}</p>
                </div>
                <div className="rounded-lg bg-muted/40 p-3">
                  <p className="text-xs text-muted-foreground">{t('enrollmentTypeLabel')}</p>
                  <p className="font-medium text-foreground">
                    {detailStudent.enrollment_type === 'trial'
                      ? t('trialClassShort')
                      : t('regularClassShort')}
                  </p>
                </div>
                <div className="rounded-lg bg-muted/40 p-3">
                  <p className="text-xs text-muted-foreground">{t('feeAmountEtbLabel')}</p>
                  <p className="font-mono font-semibold text-primary">
                    {(detailStudent.fee_amount_etb ?? 0).toLocaleString()} {t('etbCurrency')}
                  </p>
                </div>
              </div>

              {(detailStudent.website_reply || detailStudent.website_trial_link) && (
                <div className="rounded-xl border border-primary/25 bg-primary/5 p-3 text-sm space-y-1.5">
                  <p className="text-xs font-semibold text-primary">{t('centerReplyTitle')}</p>
                  {detailStudent.website_reply && (
                    <p className="whitespace-pre-line text-xs text-foreground">
                      {detailStudent.website_reply}
                    </p>
                  )}
                  {detailStudent.website_trial_link && (() => {
                    const resolvedTrialUrl = buildPublicPortalUrl(detailStudent.website_trial_link, {
                      serverPublicUrl: appData?.publicAppUrl,
                      currentOrigin: typeof window !== 'undefined' ? window.location.origin : '',
                    });
                    return (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/20 bg-card px-2.5 py-2">
                        <p className="min-w-0 flex-1 break-all font-mono text-[11px] text-primary">
                          {resolvedTrialUrl}
                        </p>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={async () => {
                            try {
                              if (navigator.clipboard?.writeText) {
                                await navigator.clipboard.writeText(resolvedTrialUrl);
                                toast.success(t('copied'));
                              } else {
                                setManualLinkModal({ name: detailStudent.full_name, url: resolvedTrialUrl });
                              }
                            } catch {
                              setManualLinkModal({ name: detailStudent.full_name, url: resolvedTrialUrl });
                            }
                          }}
                        >
                          <Copy className="size-3.5" />
                          {t('copy')}
                        </Button>
                      </div>
                    );
                  })()}
                </div>
              )}

              {detailStudent.status === 'left' && (
                <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm">
                  <p className="text-xs font-semibold text-destructive">{t('leaveReason')}</p>
                  <p className="mt-1 font-medium text-foreground">
                    {leaveR ? (lang === 'en' ? leaveR.name_en : leaveR.name_am) : '—'}
                  </p>
                  {detailStudent.leave_note && (
                    <p className="mt-1 text-xs text-muted-foreground">{detailStudent.leave_note}</p>
                  )}
                </div>
              )}

              <div className="flex flex-wrap justify-end gap-2 pt-2">
                {canReplyWebsite && (
                  <Button
                    variant="outline"
                    onClick={() => {
                      const target = detailStudent;
                      setDetailStudent(null);
                      openReplyModal(target);
                    }}
                  >
                    <MessageSquare className="size-3.5" />
                    {t('replyToStudentBtn')}
                  </Button>
                )}
                {canIssueLink && detailStudent.status !== 'left' && detailStudent.status !== 'cancelled' && (
                  <Button
                    variant="secondary"
                    disabled={linkBusyId === detailStudent.id}
                    onClick={() => handleCopyLoginLink(detailStudent)}
                  >
                    <Link2 className="size-3.5" />
                    {t('copyLoginLink')}
                  </Button>
                )}
                {canRevokeLink && (
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => handleRevokeLoginLinks(detailStudent)}
                  >
                    <ShieldOff className="size-3.5" />
                    {t('revokeLoginLinks')}
                  </Button>
                )}
                {canEditFields && (
                  <Button
                    variant="outline"
                    onClick={() => {
                      const target = detailStudent;
                      setDetailStudent(null);
                      openEdit(target);
                    }}
                  >
                    <Pencil className="size-3.5" />
                    {t('edit')}
                  </Button>
                )}
                {canDelete && (
                  <Button
                    variant="danger"
                    disabled={busy}
                    onClick={() => setDeleteTarget(detailStudent)}
                  >
                    <Trash2 className="size-3.5" />
                    {t('delete')}
                  </Button>
                )}
                <Button onClick={() => setDetailStudent(null)}>{t('close')}</Button>
              </div>
            </div>
          );
        })()}
      </Modal>

      <Modal
        open={Boolean(manualLinkModal)}
        onClose={() => setManualLinkModal(null)}
        title={t('studentLinkManualCopyTitle')}
      >
        {manualLinkModal && (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              {t('studentLinkManualCopySub', { name: manualLinkModal.name })}
            </p>
            <Input
              readOnly
              value={manualLinkModal.url}
              onFocus={(e) => e.currentTarget.select()}
              className="font-mono text-xs"
            />
            <p className="text-xs text-muted-foreground">{t('studentLinkPublicHint')}</p>
            <div className="flex justify-end gap-2">
              <Button
                variant="outline"
                onClick={async () => {
                  try {
                    await navigator.clipboard?.writeText(manualLinkModal.url);
                    toast.success(t('copied'));
                    setManualLinkModal(null);
                  } catch {
                    toast.error(t('error'));
                  }
                }}
              >
                <Copy className="size-4" />
                {t('copy')}
              </Button>
              <Button onClick={() => setManualLinkModal(null)}>{t('done')}</Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean(replyTarget)}
        onClose={() => setReplyTarget(null)}
        title={t('replyStudentModalTitle')}
        maxWidth="max-w-xl"
      >
        {replyTarget && (
          <form onSubmit={handleSaveReply} className="space-y-4">
            <div className="rounded-xl border border-border bg-muted/40 p-3 text-xs space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-foreground">{replyTarget.full_name}</span>
                <span className="font-mono text-primary">{replyTarget.id.toUpperCase()}</span>
              </div>
              <p className="text-muted-foreground">{replyTarget.phone}</p>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t('enrollmentTypeLabel')}>
                <Select
                  value={replyForm.enrollment_type}
                  onChange={(e) => {
                    const nextType = e.target.value === 'trial' ? 'trial' : 'regular';
                    setReplyForm({
                      ...replyForm,
                      enrollment_type: nextType,
                      fee_amount_etb: nextType === 'trial' ? '0' : replyForm.fee_amount_etb,
                    });
                  }}
                >
                  <option value="trial">{t('trialClassShort')}</option>
                  <option value="regular">{t('regularClassShort')}</option>
                </Select>
              </Field>
              <Field label={t('feeAmountEtbLabel')}>
                <Input
                  type="number"
                  min={0}
                  max={1000000}
                  value={replyForm.fee_amount_etb}
                  onChange={(e) => setReplyForm({ ...replyForm, fee_amount_etb: e.target.value })}
                />
              </Field>
            </div>

            <Field label={t('websiteReplyMessageLabel')}>
              <Textarea
                rows={4}
                value={replyForm.website_reply}
                onChange={(e) => setReplyForm({ ...replyForm, website_reply: e.target.value })}
                placeholder={t('websiteReplyPlaceholder')}
              />
            </Field>

            <Field label={t('websiteTrialLinkLabel')}>
              <Input
                value={replyForm.website_trial_link}
                onChange={(e) =>
                  setReplyForm({ ...replyForm, website_trial_link: e.target.value })
                }
                placeholder={t('websiteTrialLinkPlaceholder')}
                className="font-mono text-xs"
              />
            </Field>

            {canIssueLink && replyTarget.status !== 'left' && replyTarget.status !== 'cancelled' && (
              <label className="flex items-start gap-2 rounded-xl border border-primary/25 bg-primary/5 p-3 text-xs font-medium text-foreground cursor-pointer">
                <input
                  type="checkbox"
                  checked={replyForm.issue_portal_link}
                  onChange={(e) =>
                    setReplyForm({ ...replyForm, issue_portal_link: e.target.checked })
                  }
                  className="mt-0.5 size-4 rounded border-border accent-primary"
                />
                <span>{t('issueAndAttachPortalLink')}</span>
              </label>
            )}

              <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setReplyTarget(null)}>
                {t('cancel')}
              </Button>
              <Button type="submit" disabled={busy}>
                <Check className="size-4" />
                {t('save')}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      <Modal
        open={Boolean(scheduleTarget)}
        onClose={() => setScheduleTarget(null)}
        title={`${t('fillStudentScheduleBtn')} — ${scheduleTarget?.full_name ?? ''}`}
        maxWidth="max-w-lg"
      >
        {scheduleTarget && (
          <form onSubmit={handleSaveQuickSchedule} className="space-y-4">
            <div className="rounded-xl border border-border bg-muted/30 p-3 text-xs space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-foreground">{scheduleTarget.full_name}</span>
                <StatusTag status={scheduleTarget.status} />
              </div>
              {scheduleTarget.status === 'pending' && (
                <p className="text-amber-700 dark:text-amber-300 font-medium">
                  {t('assignAfterFinanceNote')}
                </p>
              )}
            </div>

            {activeUstazSlots.length > 0 ? (
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-foreground">{t('selectOpenUstazSlot')}:</p>
                <div className="flex flex-wrap gap-2">
                  {activeUstazSlots.map((sl) => {
                    const selected = scheduleForm.slot_id === sl.id;
                    return (
                      <button
                        key={sl.id}
                        type="button"
                        onClick={() =>
                          setScheduleForm((prev) => ({
                            ...prev,
                            slot_id: sl.id,
                            preferred_start_time: sl.start_time,
                            preferred_end_time: sl.end_time,
                          }))
                        }
                        className={cn(
                          'rounded-lg border px-3 py-1.5 text-xs transition-colors',
                          selected
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'border-border bg-card text-foreground hover:border-primary/50'
                        )}
                      >
                        <span className="font-mono font-semibold">
                          {sl.start_time}–{sl.end_time}
                        </span>{' '}
                        · {nameOf(sl.ustaz_id)}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">{t('noOpenUstazSlotsRegistrarHint')}</p>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t('preferredStartTime')}>
                <Input
                  type="time"
                  value={scheduleForm.preferred_start_time}
                  onChange={(e) =>
                    setScheduleForm({ ...scheduleForm, preferred_start_time: e.target.value })
                  }
                />
              </Field>
              <Field label={t('preferredEndTime')}>
                <Input
                  type="time"
                  value={scheduleForm.preferred_end_time}
                  onChange={(e) =>
                    setScheduleForm({ ...scheduleForm, preferred_end_time: e.target.value })
                  }
                />
              </Field>
            </div>

            <Field label={t('preferredTimeNote')}>
              <Input
                value={scheduleForm.preferred_time_note}
                onChange={(e) =>
                  setScheduleForm({ ...scheduleForm, preferred_time_note: e.target.value })
                }
                placeholder={t('preferredTimeNotePlaceholder')}
              />
            </Field>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setScheduleTarget(null)}>
                {t('cancel')}
              </Button>
              <Button type="submit" disabled={busy}>
                <Check className="size-4" />
                {t('assignSlotToStudentBtn')}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
