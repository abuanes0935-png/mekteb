import React, { useCallback, useEffect, useState } from 'react';
import { CalendarClock, CheckCircle2, Clock, ExternalLink, Pencil, Plus, Radio, RefreshCw, Send, Trash2, Users, Video } from 'lucide-react';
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
import { isValidRole, perms } from '../shared/roles.ts';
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
}

export function MeetingsPage() {
  const { role } = useParams<{ role: string }>();
  const { t, lang } = useI18n();
  const { data: appData, refresh: refreshApp } = useAppData();
  const { firebaseUser, syncUstazSlotToCloud, syncMeetingAssignmentToCloud } = useFirebase();
  const toast = useToast();

  const activeRole = isValidRole(role) ? role : 'student';
  const canManage = perms.manageUstazSlots(activeRole);
  const canEditLiveStream = perms.manageLiveStream(activeRole);
  const isStaffManager = canManage && activeRole !== 'ustaz';

  const [schedule, setSchedule] = useState<ScheduleResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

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

  async function handleChooseSlot(slotId?: string) {
    setBusy(true);
    try {
      const { localTime, localDate } = getClientLocalClock();
      const res = await apiFetch<{ assignment: EnrichedAssignment; linkJustDispatched: boolean }>(
        '/api/meetings/auto-assign',
        {
          method: 'POST',
          role: activeRole,
          body: JSON.stringify({
            ...(slotId ? { slot_id: slotId } : {}),
            localTime,
            localDate,
          }),
        }
      );
      if (firebaseUser) {
        syncMeetingAssignmentToCloud(res.assignment, res.assignment.ustaz_name).catch(() => {});
      }
      toast.success(
        t('autoAssignedNotice', {
          ustaz: res.assignment.ustaz_name,
          time: `${res.assignment.scheduled_time}–${res.assignment.end_time}`,
        })
      );
      await load();
      await refreshApp();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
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

  return (
    <div className="space-y-8">
      <PageHeader
        title={t('meetings')}
        sub={activeRole === 'student' ? t('meetingsSubStudent') : t('meetingsSubStaff')}
        actions={
          canManage ? (
            <Button onClick={openNewSlot}>
              <Plus className="size-4" />
              {t('addOpenSlot')}
            </Button>
          ) : activeRole === 'student' ? (
            <Button variant="outline" disabled={busy} onClick={() => handleChooseSlot()}>
              <RefreshCw className="size-4" />
              {t('autoMatchBestSlot')}
            </Button>
          ) : undefined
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
              {t('addOpenSlot')}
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

          <div>
            <h2 className="mb-3 text-lg font-semibold text-foreground">
              {t('openUstazSlots')}
            </h2>
            {openSlots.length === 0 ? (
              <Card>
                <EmptyState message={t('noFreeSlotsYet')} />
              </Card>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {openSlots.map((slot) => {
                  const isMine = assignment?.slot_id === slot.id;
                  return (
                    <Card
                      key={slot.id}
                      className={isMine ? 'border-primary/50 bg-primary/5' : ''}
                    >
                      <div className="flex h-full flex-col justify-between gap-4">
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-sm font-bold text-primary">
                              {slot.start_time} – {slot.end_time}
                            </span>
                            <span className="rounded bg-secondary px-2 py-0.5 text-xs font-medium text-secondary-foreground">
                              {t('seatsAvailable', {
                                free: slot.free_seats,
                                max: slot.max_students,
                              })}
                            </span>
                          </div>
                          <h3 className="text-base font-semibold text-foreground">
                            {slot.ustaz_name}
                          </h3>
                          <p className="text-xs text-muted-foreground">{slot.label}</p>
                        </div>

                        <div className="pt-2">
                          {isMine ? (
                            <span className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-primary/15 px-3 py-2 text-xs font-semibold text-primary">
                              <CheckCircle2 className="size-3.5" />
                              {t('currentSlotBadge')}
                            </span>
                          ) : (
                            <Button
                              size="sm"
                              variant="outline"
                              className="w-full"
                              disabled={busy}
                              onClick={() => handleChooseSlot(slot.id)}
                            >
                              <CalendarClock className="size-3.5" />
                              {t('selectThisSlot')}
                            </Button>
                          )}
                        </div>
                      </div>
                    </Card>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-8">
          <section className="space-y-3">
            <h2 className="text-lg font-semibold text-foreground">{t('openUstazSlots')}</h2>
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
              required
              value={slotForm.label}
              onChange={(e) => setSlotForm({ ...slotForm, label: e.target.value })}
              placeholder="Morning Tajwid & Safina"
            />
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
