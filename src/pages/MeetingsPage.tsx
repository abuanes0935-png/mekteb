import React, { useCallback, useEffect, useState } from 'react';
import { CalendarClock, CheckCircle2, Clock, ExternalLink, Pencil, Plus, Radio, Send, Trash2, Users, Video } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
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
} from '../components/ui.tsx';
import { apiFetch, formatDateTime, getClientLocalClock, useAppData, useToast } from '../lib/api.tsx';
import { useFirebase } from '../lib/firebaseProvider.tsx';
import { useI18n } from '../lib/i18n.tsx';
import { hasTab, isValidRole, perms } from '../shared/roles.ts';
import type { LiveStreamConfig, StudentMeetingAssignment, UstazSlot } from '../shared/types.ts';

interface EnrichedSlot extends UstazSlot {
  ustaz_name: string;
  assigned_count: number;
  free_seats: number;
  is_due_now: boolean;
}

interface EnrichedAssignment extends StudentMeetingAssignment {
  student_name?: string;
  ustaz_name: string;
  group_name?: string | null;
  supervisor_name?: string | null;
  preferred_time?: string | null;
  is_due_now: boolean;
}

interface StudentProfileSummary {
  id: string;
  full_name: string;
  status: 'pending' | 'approved' | 'left' | 'cancelled';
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

interface SchedulableStudent {
  id: string;
  user_id: string | null;
  full_name: string;
  phone: string;
  status: 'pending' | 'approved' | 'left' | 'cancelled';
  group_id: string | null;
  group_name: string | null;
  ustaz_id: string | null;
  ustaz_name: string | null;
  preferred_start_time: string | null;
  preferred_end_time: string | null;
  preferred_time_note: string | null;
  assigned_slot_id: string | null;
  assigned_time: string | null;
  assigned_slot_label: string | null;
}

interface ScheduleResponse {
  serverTime: string;
  serverDate: string;
  assignment: EnrichedAssignment | null;
  studentProfile?: StudentProfileSummary | null;
  newlyAssigned: boolean;
  linkJustDispatched: boolean;
  openSlots: EnrichedSlot[];
  manageSlots: EnrichedSlot[];
  assignments: EnrichedAssignment[];
  studentsForScheduling?: SchedulableStudent[];
}

function addMinutesHHMM(timeStr: string, addMins: number): string {
  const m = /^(\d{2}):(\d{2})$/.exec(timeStr);
  if (!m) return timeStr;
  const total = (Number(m[1]) * 60 + Number(m[2]) + addMins) % 1440;
  const hh = String(Math.floor(total / 60)).padStart(2, '0');
  const mm = String(total % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function MeetingsPage() {
  const { role } = useParams<{ role: string }>();
  const { t, lang } = useI18n();
  const { data: appData, refresh: refreshApp } = useAppData();
  const { firebaseUser, syncUstazSlotToCloud, syncMeetingAssignmentToCloud } = useFirebase();
  const toast = useToast();

  const activeRole = isValidRole(role) ? role : 'student';
  const canManage = perms.manageUstazSlots(activeRole);
  const canAssignStudents = perms.assignStudentSchedules(activeRole);
  const canEditLiveStream = perms.manageLiveStream(activeRole);
  const isStaffManager = canManage && activeRole !== 'ustaz';

  const [schedule, setSchedule] = useState<ScheduleResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [assignForm, setAssignForm] = useState({
    student_id: '',
    slot_id: '',
    preferred_start_time: '',
    preferred_end_time: '',
    preferred_time_note: '',
  });

  const [slotModal, setSlotModal] = useState(false);
  const [editingSlot, setEditingSlot] = useState<EnrichedSlot | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<EnrichedSlot | null>(null);
  const [liveModal, setLiveModal] = useState(false);
  const [liveForm, setLiveForm] = useState({
    title_en: 'Al-Falah Direct Live Stream (StreamYard)',
    title_am: 'ቀጥታ የስርጭት ክፍል (StreamYard Live)',
    url: 'https://streamyard.com/6nb4y3w24j',
    embed_url: '',
    is_live: true,
  });
  const [slotForm, setSlotForm] = useState({
    ustaz_id: '',
    label: '',
    start_time: '09:00',
    end_time: '09:45',
    meeting_link: 'https://meet.google.com/',
    max_students: 6,
    is_active: true,
  });

  const load = useCallback(async () => {
    try {
      const { localTime, localDate } = getClientLocalClock();
      const res = await apiFetch<ScheduleResponse>(
        `/api/meetings/my-schedule?localTime=${encodeURIComponent(localTime)}&localDate=${encodeURIComponent(localDate)}`,
        { role: activeRole }
      );
      setSchedule(res);
      if (firebaseUser && res.assignment) {
        syncMeetingAssignmentToCloud(res.assignment, res.assignment.ustaz_name).catch(() => {});
      }
      if (res.linkJustDispatched && res.assignment) {
        toast.success(t('linkAutoSentNote', { time: res.assignment.scheduled_time }));
        refreshApp();
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [activeRole, firebaseUser, syncMeetingAssignmentToCloud, toast, t, refreshApp]);

  useEffect(() => {
    load();
    const timer = window.setInterval(load, 30_000);
    return () => window.clearInterval(timer);
  }, [load]);

  const ustazes = (appData?.people ?? []).filter((p) => p.roles.includes('ustaz') && p.is_active);
  const schedulableStudents = schedule?.studentsForScheduling ?? [];

  useEffect(() => {
    if (!canAssignStudents || schedulableStudents.length === 0) return;
    setAssignForm((prev) => {
      if (prev.student_id && schedulableStudents.some((s) => s.id === prev.student_id)) {
        return prev;
      }
      const nextStudent =
        schedulableStudents.find((s) => !s.assigned_slot_id && !s.preferred_start_time) ??
        schedulableStudents[0];
      return {
        student_id: nextStudent.id,
        slot_id: nextStudent.assigned_slot_id ?? '',
        preferred_start_time: nextStudent.preferred_start_time ?? '',
        preferred_end_time: nextStudent.preferred_end_time ?? '',
        preferred_time_note: nextStudent.preferred_time_note ?? '',
      };
    });
  }, [canAssignStudents, schedulableStudents]);

  function handleSelectStudentForSchedule(studentId: string) {
    const st = schedulableStudents.find((s) => s.id === studentId);
    setAssignForm({
      student_id: studentId,
      slot_id: st?.assigned_slot_id ?? '',
      preferred_start_time: st?.preferred_start_time ?? '',
      preferred_end_time: st?.preferred_end_time ?? '',
      preferred_time_note: st?.preferred_time_note ?? '',
    });
  }

  function handleSelectOpenSlotForStudent(slotId: string) {
    const slot = (schedule?.openSlots ?? []).find((s) => s.id === slotId);
    setAssignForm((prev) => ({
      ...prev,
      slot_id: slotId,
      preferred_start_time: slot ? slot.start_time : prev.preferred_start_time,
      preferred_end_time: slot ? slot.end_time : prev.preferred_end_time,
    }));
  }

  async function handleRegistrarAssignStudent(e: React.FormEvent) {
    e.preventDefault();
    if (!assignForm.student_id) return;
    setBusy(true);
    try {
      const { localTime, localDate } = getClientLocalClock();
      const targetStudent = schedulableStudents.find((s) => s.id === assignForm.student_id);
      const res = await apiFetch<{
        ok?: boolean;
        pendingSaved?: boolean;
        assignment: EnrichedAssignment | null;
        linkJustDispatched: boolean;
      }>('/api/meetings/auto-assign', {
        method: 'POST',
        role: activeRole,
        body: JSON.stringify({
          student_id: assignForm.student_id,
          ...(assignForm.slot_id ? { slot_id: assignForm.slot_id } : {}),
          preferred_start_time: assignForm.preferred_start_time || undefined,
          preferred_end_time: assignForm.preferred_end_time || undefined,
          preferred_time_note: assignForm.preferred_time_note || undefined,
          localTime,
          localDate,
        }),
      });
      if (firebaseUser && res.assignment) {
        syncMeetingAssignmentToCloud(res.assignment, res.assignment.ustaz_name).catch(() => {});
      }
      const timeSummary = res.assignment
        ? `${res.assignment.scheduled_time}–${res.assignment.end_time}`
        : `${assignForm.preferred_start_time || '—'}${assignForm.preferred_end_time ? `–${assignForm.preferred_end_time}` : ''}`;
      if (res.pendingSaved) {
        toast.success(
          t('pendingStudentTimeSavedNotice', {
            student: targetStudent?.full_name || '',
            time: timeSummary,
          })
        );
      } else {
        toast.success(
          t('studentScheduleSavedNotice', {
            student: res.assignment?.student_name || targetStudent?.full_name || '',
            time: timeSummary,
          })
        );
      }
      await load();
      await refreshApp();
    } catch (err) {
      const code = err instanceof Error ? err.message : String(err);
      toast.error(code === 'USTAZ_REQUIRES_FINANCE_APPROVAL' ? t('ustazRequiresFinanceApproval') : code);
    } finally {
      setBusy(false);
    }
  }

  function openNewSlot() {
    setEditingSlot(null);
    setSlotForm({
      ustaz_id: activeRole === 'ustaz' ? appData?.user.id ?? '' : ustazes[0]?.id ?? '',
      label: '',
      start_time: '10:00',
      end_time: '10:45',
      meeting_link: 'https://meet.google.com/',
      max_students: 6,
      is_active: true,
    });
    setSlotModal(true);
  }

  function openEditSlot(s: EnrichedSlot) {
    setEditingSlot(s);
    setSlotForm({
      ustaz_id: s.ustaz_id,
      label: s.label,
      start_time: s.start_time,
      end_time: s.end_time,
      meeting_link: s.meeting_link,
      max_students: s.max_students,
      is_active: s.is_active,
    });
    setSlotModal(true);
  }

  async function handleSaveSlot(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      if (editingSlot) {
        const res = await apiFetch<{ slot: UstazSlot & { ustaz_name: string } }>(
          `/api/meetings/slots/${editingSlot.id}`,
          {
            method: 'PATCH',
            role: activeRole,
            body: JSON.stringify(slotForm),
          }
        );
        if (firebaseUser) syncUstazSlotToCloud(res.slot, res.slot.ustaz_name).catch(() => {});
      } else {
        const res = await apiFetch<{ slot: UstazSlot & { ustaz_name: string } }>(
          '/api/meetings/slots',
          {
            method: 'POST',
            role: activeRole,
            body: JSON.stringify(slotForm),
          }
        );
        if (firebaseUser) syncUstazSlotToCloud(res.slot, res.slot.ustaz_name).catch(() => {});
      }
      toast.success(t('saved'));
      setSlotModal(false);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteSlot() {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await apiFetch(`/api/meetings/slots/${deleteTarget.id}`, {
        method: 'DELETE',
        role: activeRole,
      });
      toast.success(t('deleted'));
      setDeleteTarget(null);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSendNow(assignment: EnrichedAssignment) {
    setBusy(true);
    try {
      const { localTime, localDate } = getClientLocalClock();
      await apiFetch(`/api/meetings/dispatch-link/${assignment.id}`, {
        method: 'POST',
        role: activeRole,
        body: JSON.stringify({ localTime, localDate }),
      });
      toast.success(t('linkSentSuccess'));
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const liveStream: LiveStreamConfig = appData?.liveStream ?? {
    title_en: 'Al-Falah Direct Live Broadcast',
    title_am: 'የአል-ፈላህ ቀጥታ ስርጭት ክፍል',
    url: '',
    embed_url: '',
    is_live: false,
    updated_at: '',
  };

  function openEditLiveModal() {
    setLiveForm({
      title_en: liveStream.title_en,
      title_am: liveStream.title_am,
      url: liveStream.url,
      embed_url: liveStream.embed_url ?? '',
      is_live: liveStream.is_live,
    });
    setLiveModal(true);
  }

  async function handleSaveLiveStream(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch<{ liveStream: LiveStreamConfig }>('/api/live-stream', {
        method: 'PATCH',
        role: activeRole,
        body: JSON.stringify(liveForm),
      });
      toast.success(t('liveStreamSaved'));
      setLiveModal(false);
      await refreshApp();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const assignment = schedule?.assignment ?? null;
  const openSlots = schedule?.openSlots ?? [];
  const manageSlots = schedule?.manageSlots ?? [];
  const allAssignments = schedule?.assignments ?? [];
  const unassignedCount = schedulableStudents.filter(
    (s) => !s.assigned_slot_id && !s.preferred_start_time
  ).length;
  const selectedStudentObj = schedulableStudents.find((s) => s.id === assignForm.student_id) ?? null;

  return (
    <div className="space-y-8">
      <PageHeader
        title={t('meetings')}
        sub={activeRole === 'student' ? t('meetingsSubStudent') : t('meetingsSubStaff')}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {hasTab(activeRole, 'workspaceHub') && (
              <Link
                to={`/app/${activeRole}/workspace`}
                className="inline-flex h-10 items-center gap-2 rounded-xl border border-[#0284C7]/35 bg-card px-4 text-sm font-medium text-[#0F1D36] hover:border-[#0284C7]/70 hover:bg-[#E0F2FE]/65 hover:text-[#0369A1]"
              >
                <ExternalLink className="size-4" />
                <span>{t('workspaceHub')}</span>
              </Link>
            )}
            {canManage && (
              <Button onClick={openNewSlot}>
                <Plus className="size-4" />
                {activeRole === 'ustaz' ? t('fillMyAvailableHours') : t('addOpenSlot')}
              </Button>
            )}
          </div>
        }
      />

      {activeRole === 'ustaz' && (
        <Card className="border-primary/35 bg-primary/5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-sm font-medium text-foreground">
              <Clock className="size-4 shrink-0 text-primary" />
              <span>{t('ustazFillOwnTimePrompt')}</span>
            </div>
            <Button size="sm" onClick={openNewSlot}>
              <Plus className="size-4" />
              {t('fillMyAvailableHours')}
            </Button>
          </div>
        </Card>
      )}

      {((liveStream.is_live && (Boolean(appData?.liveHostActive) || Boolean(liveStream.embed_url))) ||
        canEditLiveStream) && (
        <Card className="border-rose-500/35 bg-rose-500/5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 rounded px-2.5 py-0.5 text-[11px] font-bold tracking-wide text-white ${
                    liveStream.is_live && (appData?.liveHostActive || liveStream.embed_url)
                      ? 'bg-rose-600'
                      : 'bg-muted-foreground'
                  }`}
                >
                  <Radio
                    className={`size-3 ${
                      liveStream.is_live && (appData?.liveHostActive || liveStream.embed_url)
                        ? 'animate-pulse'
                        : ''
                    }`}
                  />
                  {liveStream.is_live && (appData?.liveHostActive || liveStream.embed_url)
                    ? t('liveNowBadge')
                    : liveStream.is_live
                      ? t('waitingForHostCamera')
                      : t('streamOfflineAdminOnly')}
                </span>
              </div>
              <h2 className="text-xl font-semibold text-foreground">
                {lang === 'en' ? liveStream.title_en : liveStream.title_am}
              </h2>
              <p className="text-xs text-muted-foreground">
                {liveStream.is_live && (appData?.liveHostActive || liveStream.embed_url)
                  ? t('liveStreamDesc')
                  : t('streamOfflineAdminOnlyDesc')}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Link
                to={`/app/${activeRole}/live`}
                className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-3 text-sm font-semibold text-white shadow-soft transition-colors hover:bg-rose-700"
              >
                <Radio className="size-4" />
                {!appData?.liveHostActive && !liveStream.embed_url && canEditLiveStream
                  ? t('openLiveStudioToBroadcast')
                  : t('watchOnPlatform')}
              </Link>
              {canEditLiveStream && liveStream.url && (
                <a
                  href={liveStream.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 rounded-xl border border-rose-500/35 bg-card px-4 py-3 text-sm font-semibold text-foreground hover:bg-muted"
                >
                  <ExternalLink className="size-4" />
                  StreamYard
                </a>
              )}
              {canEditLiveStream && (
                <Button variant="outline" onClick={openEditLiveModal}>
                  <Pencil className="size-4" />
                  {t('editLiveStream')}
                </Button>
              )}
            </div>
          </div>
        </Card>
      )}

      {loading ? (
        <Card>
          <EmptyState message="…" />
        </Card>
      ) : activeRole === 'student' ? (
        <div className="space-y-6">
          <Card className={assignment?.is_due_now ? 'border-primary/50 bg-primary/5' : ''}>
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-primary">
                  <Video className="size-4" />
                  {t('myUstazAndSupervisor')}
                </div>
                {assignment ? (
                  <>
                    <h2 className="text-2xl font-semibold text-foreground">
                      {assignment.ustaz_name}
                    </h2>
                    <p className="text-sm font-medium text-muted-foreground">
                      {assignment.slot_label}
                    </p>
                    <div className="flex flex-wrap items-center gap-3 pt-1 text-sm">
                      <span className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1 font-mono font-semibold text-foreground">
                        <Clock className="size-3.5 text-primary" />
                        {assignment.scheduled_time} – {assignment.end_time}
                      </span>
                      {assignment.last_link_sent_date === schedule?.serverDate ? (
                        <span className="inline-flex items-center gap-1.5 rounded-lg bg-primary/15 px-3 py-1 text-xs font-semibold text-primary">
                          <CheckCircle2 className="size-3.5" />
                          {t('linkAutoSentNote', { time: assignment.scheduled_time })}
                        </span>
                      ) : (
                        <span className="text-xs text-muted-foreground">
                          {t('linkWaitingTime', { time: assignment.scheduled_time })}
                        </span>
                      )}
                    </div>
                  </>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    {schedule?.studentProfile?.status === 'pending'
                      ? t('ustazPendingFinanceShort')
                      : t('noFreeSlotsYet')}
                  </p>
                )}
              </div>

              {assignment && (
                <div className="flex flex-col items-stretch gap-2 sm:items-end">
                  <a
                    href={assignment.meeting_link}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`inline-flex items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold shadow-soft transition-all ${
                      assignment.is_due_now || assignment.last_link_sent_date === schedule?.serverDate
                        ? 'bg-primary text-primary-foreground hover:opacity-95'
                        : 'border border-border bg-background text-foreground hover:bg-muted'
                    }`}
                  >
                    <ExternalLink className="size-4" />
                    {t('joinMeetingNow')}
                  </a>
                  <span className="font-mono text-xs text-muted-foreground">
                    {assignment.meeting_link}
                  </span>
                </div>
              )}
            </div>

            {schedule?.studentProfile && (
              <div className="mt-4 grid gap-3 border-t border-border pt-4 sm:grid-cols-2">
                <div className="rounded-xl bg-muted/40 p-3">
                  <p className="text-xs text-muted-foreground">{t('assignedUstazLabel')}</p>
                  <p className="mt-0.5 text-sm font-semibold text-foreground">
                    {schedule.studentProfile.status === 'pending'
                      ? t('ustazPendingFinanceShort')
                      : schedule.studentProfile.ustaz_name || assignment?.ustaz_name || t('notAssignedYet')}
                  </p>
                  {schedule.studentProfile.ustaz_phone && schedule.studentProfile.status === 'approved' && (
                    <p className="mt-0.5 font-mono text-xs text-muted-foreground">
                      {t('ustazPhoneLabel')}: {schedule.studentProfile.ustaz_phone}
                    </p>
                  )}
                </div>
                <div className="rounded-xl bg-muted/40 p-3">
                  <p className="text-xs text-muted-foreground">{t('mySupervisorLabel')}</p>
                  <p className="mt-0.5 text-sm font-semibold text-foreground">
                    {schedule.studentProfile.supervisor_name || t('notAssignedYet')}
                    {schedule.studentProfile.group_name ? ` · ${schedule.studentProfile.group_name}` : ''}
                  </p>
                  {schedule.studentProfile.supervisor_phone && (
                    <p className="mt-0.5 font-mono text-xs text-muted-foreground">
                      {t('supervisorPhoneLabel')}: {schedule.studentProfile.supervisor_phone}
                    </p>
                  )}
                </div>
              </div>
            )}
          </Card>

          <Card className="border-border bg-muted/30">
            <div className="flex items-start gap-3">
              <CalendarClock className="mt-0.5 size-5 shrink-0 text-primary" />
              <div className="space-y-1 text-sm">
                <p className="font-medium text-foreground">
                  {t('studentScheduleManagedByRegistrar')}
                </p>
                {schedule?.studentProfile?.preferred_start_time && (
                  <p className="text-xs text-muted-foreground">
                    {t('preferredTimeLabel')}:{' '}
                    <span className="font-mono font-semibold text-foreground">
                      {schedule.studentProfile.preferred_start_time}
                      {schedule.studentProfile.preferred_end_time
                        ? `–${schedule.studentProfile.preferred_end_time}`
                        : ''}
                    </span>
                  </p>
                )}
              </div>
            </div>
          </Card>
        </div>
      ) : (
        <div className="space-y-8">
          {canAssignStudents && (
            <Card className="border-primary/35 bg-primary/5">
              <div className="space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="flex items-center gap-2 text-lg font-semibold text-foreground">
                      <CalendarClock className="size-5 text-primary" />
                      {t('registrarFillStudentScheduleTitle')}
                    </h2>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {t('registrarFillStudentScheduleSub')}
                    </p>
                  </div>
                  {unassignedCount > 0 && (
                    <span className="rounded-lg bg-amber-500/15 px-2.5 py-1 text-xs font-semibold text-amber-800 dark:text-amber-300">
                      {t('unassignedStudentsCount', { count: unassignedCount })}
                    </span>
                  )}
                </div>

                {schedulableStudents.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t('noData')}</p>
                ) : (
                  <form onSubmit={handleRegistrarAssignStudent} className="space-y-4">
                    <div className="grid gap-4 md:grid-cols-2">
                      <Field label={t('selectStudentToSchedule')}>
                        <Select
                          required
                          value={assignForm.student_id}
                          onChange={(e) => handleSelectStudentForSchedule(e.target.value)}
                        >
                          {schedulableStudents.map((st) => (
                            <option key={st.id} value={st.id}>
                              {st.full_name} ({t(st.status)})
                              {st.assigned_time
                                ? ` · ${st.assigned_time}`
                                : st.preferred_start_time
                                ? ` · ${st.preferred_start_time}`
                                : ''}
                            </option>
                          ))}
                        </Select>
                      </Field>

                      <Field label={t('selectOpenUstazSlot')}>
                        <Select
                          value={assignForm.slot_id}
                          onChange={(e) => handleSelectOpenSlotForStudent(e.target.value)}
                        >
                          <option value="">{t('none')}</option>
                          {openSlots.map((slot) => (
                            <option key={slot.id} value={slot.id}>
                              {slot.ustaz_name} · {slot.start_time}–{slot.end_time} ({slot.free_seats}/{slot.max_students})
                            </option>
                          ))}
                        </Select>
                      </Field>
                    </div>

                    {openSlots.length > 0 ? (
                      <div className="space-y-1.5">
                        <p className="text-xs font-medium text-muted-foreground">
                          {t('pickFromUstazHours')}:
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {openSlots.map((slot) => {
                            const selected = assignForm.slot_id === slot.id;
                            return (
                              <button
                                key={slot.id}
                                type="button"
                                onClick={() => handleSelectOpenSlotForStudent(slot.id)}
                                className={`rounded-lg border px-3 py-1.5 text-left text-xs transition-colors ${
                                  selected
                                    ? 'border-primary bg-primary text-primary-foreground'
                                    : 'border-border bg-card text-foreground hover:border-primary/50'
                                }`}
                              >
                                <span className="font-mono font-semibold">
                                  {slot.start_time}–{slot.end_time}
                                </span>{' '}
                                · {slot.ustaz_name} ({slot.free_seats}/{slot.max_students})
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        {t('noOpenUstazSlotsRegistrarHint')}
                      </p>
                    )}

                    <div className="grid gap-3 sm:grid-cols-3">
                      <Field label={t('preferredStartTime')}>
                        <Input
                          type="time"
                          value={assignForm.preferred_start_time}
                          onChange={(e) =>
                            setAssignForm({ ...assignForm, preferred_start_time: e.target.value })
                          }
                        />
                      </Field>
                      <Field label={t('preferredEndTime')}>
                        <Input
                          type="time"
                          value={assignForm.preferred_end_time}
                          onChange={(e) =>
                            setAssignForm({ ...assignForm, preferred_end_time: e.target.value })
                          }
                        />
                      </Field>
                      <Field label={t('preferredTimeNote')}>
                        <Input
                          value={assignForm.preferred_time_note}
                          onChange={(e) =>
                            setAssignForm({ ...assignForm, preferred_time_note: e.target.value })
                          }
                          placeholder={t('preferredTimeNotePlaceholder')}
                        />
                      </Field>
                    </div>

                    {selectedStudentObj?.status === 'pending' && (
                      <p className="text-xs font-medium text-amber-700 dark:text-amber-300">
                        {t('assignAfterFinanceNote')}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <Button type="submit" disabled={busy || !assignForm.student_id}>
                        <CheckCircle2 className="size-4" />
                        {t('assignSlotToStudentBtn')}
                      </Button>
                    </div>
                  </form>
                )}
              </div>
            </Card>
          )}

          <section className="space-y-3">
            <h2 className="text-lg font-semibold text-foreground">
              {activeRole === 'ustaz' ? t('ustazMyConvenientHours') : t('openUstazSlots')}
            </h2>
            <Card>
              <DataTable
                rows={manageSlots}
                cols={[
                  { key: 'ustaz', label: t('ustaz'), value: (s) => s.ustaz_name },
                  { key: 'label', label: t('slotLabel'), value: (s) => s.label },
                  {
                    key: 'time',
                    label: t('startTime'),
                    value: (s) => `${s.start_time} – ${s.end_time}`,
                    render: (s) => (
                      <span className="font-mono text-xs font-semibold">
                        {s.start_time} – {s.end_time}
                      </span>
                    ),
                  },
                  {
                    key: 'seats',
                    label: t('maxStudents'),
                    value: (s) => `${s.assigned_count}/${s.max_students}`,
                    render: (s) => (
                      <span className="inline-flex items-center gap-1 font-mono text-xs">
                        <Users className="size-3.5 text-muted-foreground" />
                        {s.assigned_count} / {s.max_students}
                      </span>
                    ),
                  },
                  {
                    key: 'link',
                    label: t('meetingLink'),
                    value: (s) => s.meeting_link,
                    render: (s) => (
                      <a
                        href={s.meeting_link}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                      >
                        <ExternalLink className="size-3" />
                        {s.meeting_link.replace(/^https?:\/\//, '').slice(0, 32)}
                      </a>
                    ),
                  },
                  {
                    key: 'status',
                    label: t('status'),
                    value: (s) => (s.is_active ? t('active') : t('inactiveLabel')),
                    render: (s) => (
                      <StatusTag
                        status={s.is_active ? 'approved' : 'draft'}
                        label={s.is_active ? t('active') : t('inactiveLabel')}
                      />
                    ),
                  },
                  {
                    key: 'actions',
                    label: t('actions'),
                    value: () => '',
                    render: (s) =>
                      canManage ? (
                        <div className="flex items-center gap-1">
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={t('edit')}
                            onClick={() => openEditSlot(s)}
                          >
                            <Pencil className="size-3.5" />
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={t('delete')}
                            onClick={() => setDeleteTarget(s)}
                          >
                            <Trash2 className="size-3.5 text-destructive" />
                          </Button>
                        </div>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      ),
                  },
                ]}
              />
            </Card>
          </section>

          <section className="space-y-3">
            <h2 className="text-lg font-semibold text-foreground">{t('assignedStudentsList')}</h2>
            <Card>
              <DataTable
                rows={allAssignments}
                cols={[
                  {
                    key: 'student',
                    label: t('student'),
                    value: (a) => a.student_name || a.student_user_id,
                    render: (a) => (
                      <div>
                        <p className="font-medium text-foreground">{a.student_name || a.student_user_id}</p>
                        {a.preferred_time && (
                          <p className="text-[11px] text-muted-foreground">
                            {t('preferredTimeLabel')}: <span className="font-mono">{a.preferred_time}</span>
                          </p>
                        )}
                      </div>
                    ),
                  },
                  { key: 'ustaz', label: t('ustaz'), value: (a) => a.ustaz_name },
                  {
                    key: 'supervisor',
                    label: t('supervisorAndGroup'),
                    value: (a) => a.supervisor_name || a.group_name || '—',
                    render: (a) => (
                      <div className="text-xs">
                        <p className="font-medium text-foreground">{a.supervisor_name || '—'}</p>
                        {a.group_name && <p className="text-muted-foreground">{a.group_name}</p>}
                      </div>
                    ),
                  },
                  { key: 'slot', label: t('slotLabel'), value: (a) => a.slot_label },
                  {
                    key: 'time',
                    label: t('startTime'),
                    value: (a) => `${a.scheduled_time} – ${a.end_time}`,
                    render: (a) => (
                      <span className="font-mono text-xs font-semibold">
                        {a.scheduled_time} – {a.end_time}
                      </span>
                    ),
                  },
                  {
                    key: 'sent',
                    label: t('lastSent'),
                    value: (a) => a.last_link_sent_at || '—',
                    render: (a) => (
                      <span className="font-mono text-xs text-muted-foreground">
                        {formatDateTime(a.last_link_sent_at)}
                      </span>
                    ),
                  },
                  ...(canManage
                    ? [
                        {
                          key: 'history',
                          label: t('history'),
                          value: (a: EnrichedAssignment) => (a.history ?? []).length,
                          render: (a: EnrichedAssignment) => {
                            const history = a.history ?? [];
                            return history.length > 0 ? (
                              <div className="min-w-48 space-y-2">
                                {history.slice().reverse().map((item, index) => {
                                  const previousUstaz = appData?.people.find((person) => person.id === item.ustaz_id);
                                  const changedBy = item.changed_by
                                    ? appData?.people.find((person) => person.id === item.changed_by)
                                    : undefined;
                                  return (
                                    <div key={`${item.assigned_at}-${item.slot_id}-${index}`} className="rounded-lg border border-border bg-muted/30 p-2 text-xs">
                                      <p className="font-semibold text-foreground">
                                        {previousUstaz?.full_name || item.ustaz_id}
                                      </p>
                                      <p className="text-muted-foreground">{item.slot_label}</p>
                                      <p className="font-mono text-muted-foreground">
                                        {item.scheduled_time} – {item.end_time}
                                      </p>
                                      <p className="mt-1 text-[11px] text-muted-foreground">
                                        {formatDateTime(item.assigned_at)} → {formatDateTime(item.ended_at)}
                                      </p>
                                      {item.changed_by && (
                                        <p className="text-[11px] text-muted-foreground">
                                          {t('author')}: {changedBy?.full_name || item.changed_by}
                                        </p>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            ) : (
                              <span className="text-xs text-muted-foreground">—</span>
                            );
                          },
                        },
                      ]
                    : []),
                  ...(canManage
                    ? [
                        {
                          key: 'actions',
                          label: t('actions'),
                          value: () => '',
                          render: (a: EnrichedAssignment) => (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              onClick={() => handleSendNow(a)}
                            >
                              <Send className="size-3.5" />
                              {t('sendLinkNow')}
                            </Button>
                          ),
                        },
                      ]
                    : []),
                ]}
              />
            </Card>
          </section>
        </div>
      )}

      <Modal
        open={slotModal}
        onClose={() => setSlotModal(false)}
        title={editingSlot ? t('editOpenSlot') : t('addOpenSlot')}
      >
        <form onSubmit={handleSaveSlot} className="space-y-4">
          {isStaffManager && (
            <Field label={t('ustaz')}>
              <Select
                required
                value={slotForm.ustaz_id}
                onChange={(e) => setSlotForm({ ...slotForm, ustaz_id: e.target.value })}
              >
                {ustazes.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.full_name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field label={t('slotLabel')}>
            <Input
              value={slotForm.label}
              onChange={(e) => setSlotForm({ ...slotForm, label: e.target.value })}
              placeholder="Morning Tajwid & Safina"
            />
            <p className="mt-1 text-[11px] text-muted-foreground">{t('slotDefaultTitleHint')}</p>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('startTime')}>
              <Input
                type="time"
                required
                value={slotForm.start_time}
                onChange={(e) => setSlotForm({ ...slotForm, start_time: e.target.value })}
              />
            </Field>
            <Field label={t('endTime')}>
              <Input
                type="time"
                required
                value={slotForm.end_time}
                onChange={(e) => setSlotForm({ ...slotForm, end_time: e.target.value })}
              />
            </Field>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-muted-foreground">{t('durationLabel')}:</span>
            {[30, 45, 60, 90].map((mins) => (
              <button
                key={mins}
                type="button"
                onClick={() =>
                  setSlotForm((prev) => ({
                    ...prev,
                    end_time: addMinutesHHMM(prev.start_time, mins),
                  }))
                }
                className="rounded-md border border-border bg-muted/50 px-2.5 py-1 font-mono text-xs font-medium text-foreground hover:border-primary/50 hover:text-primary"
              >
                +{mins}m
              </button>
            ))}
          </div>
          <Field label={t('meetingLink')}>
            <Input
              type="url"
              required
              value={slotForm.meeting_link}
              onChange={(e) => setSlotForm({ ...slotForm, meeting_link: e.target.value })}
              placeholder="https://meet.google.com/xxx-yyyy-zzz"
            />
          </Field>
          <Field label={t('maxStudents')}>
            <Input
              type="number"
              min={1}
              max={100}
              required
              value={slotForm.max_students}
              onChange={(e) =>
                setSlotForm({ ...slotForm, max_students: Math.max(1, Number(e.target.value) || 1) })
              }
            />
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={slotForm.is_active}
              onChange={(e) => setSlotForm({ ...slotForm, is_active: e.target.checked })}
            />
            {t('slotActive')}
          </label>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setSlotModal(false)}>
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={busy}>
              {t('save')}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title={t('confirmDelete')}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDeleteSlot}
        busy={busy}
      />

      <Modal
        open={liveModal}
        onClose={() => setLiveModal(false)}
        title={t('editLiveStream')}
      >
        <form onSubmit={handleSaveLiveStream} className="space-y-4">
          <Field label={t('streamTitleAm')}>
            <Input
              required
              value={liveForm.title_am}
              onChange={(e) => setLiveForm({ ...liveForm, title_am: e.target.value })}
            />
          </Field>
          <Field label={t('streamTitleEn')}>
            <Input
              required
              value={liveForm.title_en}
              onChange={(e) => setLiveForm({ ...liveForm, title_en: e.target.value })}
            />
          </Field>
          <Field label={t('streamUrl')}>
            <Input
              type="url"
              required
              value={liveForm.url}
              onChange={(e) => setLiveForm({ ...liveForm, url: e.target.value })}
              placeholder="https://streamyard.com/6nb4y3w24j"
            />
          </Field>
          <Field label={t('embedUrl')}>
            <Input
              type="url"
              value={liveForm.embed_url}
              onChange={(e) => setLiveForm({ ...liveForm, embed_url: e.target.value })}
              placeholder="https://www.youtube.com/live/..."
            />
            <p className="mt-1 text-xs text-muted-foreground">{t('embedUrlHint')}</p>
          </Field>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() =>
                setLiveForm({
                  ...liveForm,
                  embed_url: '',
                })
              }
              className="text-xs font-semibold text-primary underline-offset-4 hover:underline"
            >
              {t('useOpenRoomHelper')}
            </button>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={liveForm.is_live}
                onChange={(e) => setLiveForm({ ...liveForm, is_live: e.target.checked })}
              />
              {t('streamLiveActive')}
            </label>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setLiveModal(false)}>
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
