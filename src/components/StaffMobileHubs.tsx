import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  CalendarCheck,
  CheckCircle2,
  Clock,
  ExternalLink,
  GraduationCap,
  Phone,
  Radio,
  Search,
  UserCheck,
  Users,
  Video,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { apiFetch, getClientLocalClock, useToast } from '../lib/api.tsx';
import { useI18n } from '../lib/i18n.tsx';
import type {
  DarsEvaluation,
  DarsLog,
  DarsSubject,
  Role,
  StaffAttendanceStatus,
  StudentDailyAttendanceStatus,
  StudentStatus,
} from '../shared/types.ts';
import { Button, Card, EmptyState, Field, Input, Modal, StatCard, StatusTag, cn } from './ui.tsx';

export interface MonitoringStudentRow {
  student_id: string;
  full_name: string;
  phone: string;
  status: StudentStatus;
  group_id: string | null;
  group_name: string | null;
  ustaz_id: string | null;
  ustaz_name: string | null;
  supervisor_id: string | null;
  supervisor_name: string | null;
  course_id: string | null;
  course_title: string | null;
  scheduled_time: string;
  meeting_link: string;
  remaining_lessons: string | null;
  todayAttendance: StudentDailyAttendanceStatus | null;
  todayLog: DarsLog | null;
  todayLogsCount: number;
  lastLog: DarsLog | null;
  monthlyPresent: number;
  monthlyAbsent: number;
  monthlyMakeup: number;
}

export interface MonitoringStaffRow {
  user_id: string;
  full_name: string;
  phone: string;
  roles: Role[];
  todayStatus: StaffAttendanceStatus | null;
  check_in_time: string | null;
  check_out_time: string | null;
  note: string;
  monthlyPresent: number;
  monthlyAbsent: number;
}

export interface MonitoringPayload {
  date: string;
  month: string;
  ustazTodayClasses: MonitoringStudentRow[];
  studentSummary: {
    totalActive: number;
    present: number;
    absent: number;
    late: number;
    makeup: number;
    unmarked: number;
  };
  staffSummary: {
    totalStaff: number;
    present: number;
    late: number;
    remote: number;
    excused: number;
    absent: number;
    unmarked: number;
  };
  monthlySummary: {
    month: string;
    totalLogs: number;
    presentCount: number;
    absentCount: number;
    lateCount: number;
    makeupCount: number;
  };
  studentMonitorRows: MonitoringStudentRow[];
  staffMonitorRows: MonitoringStaffRow[];
}

function attStatusKey(status: StudentDailyAttendanceStatus | null): string {
  if (status === 'present') return 'attPresent';
  if (status === 'absent') return 'attAbsent';
  if (status === 'late') return 'attLate';
  if (status === 'makeup') return 'attMakeup';
  return 'attUnmarked';
}

function evalLabelKey(ev: DarsEvaluation): string {
  if (ev === 'excellent') return 'evalExcellent';
  if (ev === 'very_good') return 'evalVeryGood';
  if (ev === 'needs_practice') return 'evalNeedsPractice';
  return 'evalGood';
}

function subjectLabelKey(sub: DarsSubject): string {
  if (sub === 'qaida') return 'subjectQaida';
  if (sub === 'kitab') return 'subjectKitab';
  return 'subjectQuran';
}

function DarsLoggerModal({
  student,
  role,
  date,
  onClose,
  onSaved,
}: {
  student: MonitoringStudentRow | null;
  role: Role;
  date: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useI18n();
  const toast = useToast();

  const existing = student?.todayLog ?? null;
  const fallbackCourseTitle = (student?.course_title || '').toLowerCase();
  const defaultSubject: DarsSubject =
    existing?.subject ??
    (fallbackCourseTitle.includes('qaida') || fallbackCourseTitle.includes('nooran')
      ? 'qaida'
      : fallbackCourseTitle.includes('fiqh') || fallbackCourseTitle.includes('kitab') || fallbackCourseTitle.includes('safin')
        ? 'kitab'
        : 'quran');

  const [attendance, setAttendance] = useState<StudentDailyAttendanceStatus>(
    existing?.attendance_status ?? 'present'
  );
  const [subject, setSubject] = useState<DarsSubject>(defaultSubject);
  const [startPoint, setStartPoint] = useState(
    existing?.start_point ?? student?.lastLog?.end_point ?? ''
  );
  const [endPoint, setEndPoint] = useState(existing?.end_point ?? '');
  const [evaluation, setEvaluation] = useState<DarsEvaluation>(existing?.evaluation ?? 'very_good');
  const [makeupDate, setMakeupDate] = useState(existing?.makeup_for_date ?? '');
  const [note, setNote] = useState(existing?.note ?? '');
  const [saving, setSaving] = useState(false);

  if (!student) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!student) return;
    setSaving(true);
    try {
      const { localDate } = getClientLocalClock();
      await apiFetch<{ log: DarsLog }>('/api/dars-logs', {
        method: 'POST',
        role,
        body: JSON.stringify({
          student_id: student.student_id,
          date,
          localDate,
          subject,
          attendance_status: attendance,
          start_point: startPoint.trim(),
          end_point: endPoint.trim(),
          evaluation,
          is_makeup: attendance === 'makeup',
          makeup_for_date: attendance === 'makeup' && makeupDate ? makeupDate : null,
          note: note.trim(),
        }),
      });
      toast.success(t('darsSavedNotice', { student: student.full_name }));
      onSaved();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={Boolean(student)}
      onClose={onClose}
      title={`${t('logDarsBtn')} — ${student.full_name}`}
      maxWidth="max-w-lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-muted-foreground">{t('studentAttendanceLabel')}</p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {(['present', 'absent', 'late', 'makeup'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setAttendance(st)}
                className={cn(
                  'min-h-[44px] rounded-xl border px-3 py-2 text-sm font-semibold transition-colors',
                  attendance === st
                    ? st === 'absent'
                      ? 'border-destructive bg-destructive text-destructive-foreground'
                      : 'border-primary bg-primary text-primary-foreground shadow-sm'
                    : 'border-border bg-card text-foreground hover:bg-muted'
                )}
              >
                {t(attStatusKey(st))}
              </button>
            ))}
          </div>
        </div>

        {attendance === 'makeup' && (
          <Field label={t('makeupForDateLabel')}>
            <Input
              type="date"
              value={makeupDate}
              onChange={(e) => setMakeupDate(e.target.value)}
            />
          </Field>
        )}

        <div className="space-y-1.5">
          <p className="text-xs font-medium text-muted-foreground">{t('darsSubjectLabel')}</p>
          <div className="grid grid-cols-3 gap-2">
            {(['quran', 'qaida', 'kitab'] as const).map((sub) => (
              <button
                key={sub}
                type="button"
                onClick={() => setSubject(sub)}
                className={cn(
                  'min-h-[44px] rounded-xl border px-3 py-2 text-sm font-semibold transition-colors',
                  subject === sub
                    ? 'border-primary bg-primary text-primary-foreground shadow-sm'
                    : 'border-border bg-card text-foreground hover:bg-muted'
                )}
              >
                {t(subjectLabelKey(sub))}
              </button>
            ))}
          </div>
        </div>

        {student.lastLog && (
          <p className="rounded-xl bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
            {t('lastLessonHint', {
              info: `${t(subjectLabelKey(student.lastLog.subject))}: ${student.lastLog.start_point || '—'} → ${student.lastLog.end_point || '—'}`,
            })}
          </p>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('darsStartLabel')}>
            <Input
              value={startPoint}
              onChange={(e) => setStartPoint(e.target.value)}
              placeholder={t('darsStartPlaceholder')}
            />
          </Field>
          <Field label={t('darsEndLabel')}>
            <Input
              value={endPoint}
              onChange={(e) => setEndPoint(e.target.value)}
              placeholder={t('darsEndPlaceholder')}
            />
          </Field>
        </div>

        <div className="space-y-1.5">
          <p className="text-xs font-medium text-muted-foreground">{t('darsEvalLabel')}</p>
          <div className="grid grid-cols-2 gap-2">
            {(['excellent', 'very_good', 'good', 'needs_practice'] as const).map((ev) => (
              <button
                key={ev}
                type="button"
                onClick={() => setEvaluation(ev)}
                className={cn(
                  'min-h-[44px] rounded-xl border px-3 py-2 text-sm font-semibold transition-colors',
                  evaluation === ev
                    ? 'border-primary bg-primary text-primary-foreground shadow-sm'
                    : 'border-border bg-card text-foreground hover:bg-muted'
                )}
              >
                {t(evalLabelKey(ev))}
              </button>
            ))}
          </div>
        </div>

        <Field label={t('note')}>
          <Input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={t('writeNoteOptional')}
          />
        </Field>

        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" onClick={onClose} className="w-full sm:w-auto">
            {t('cancel')}
          </Button>
          <Button type="submit" disabled={saving} className="w-full sm:w-auto">
            <CheckCircle2 className="size-4" />
            {t('saveDarsBtn')}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function UstazTodayHub({
  payload,
  role,
  onReload,
}: {
  payload: MonitoringPayload | null;
  role: Role;
  onReload: () => void;
}) {
  const { t } = useI18n();
  const [loggingStudent, setLoggingStudent] = useState<MonitoringStudentRow | null>(null);

  if (!payload) return null;
  const classes = payload.ustazTodayClasses;

  return (
    <section className="mt-5 space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold text-foreground sm:text-xl">
            {t('todayClassesTitle')}
          </h2>
          <p className="text-sm text-muted-foreground">{t('todayClassesSub')}</p>
        </div>
        <p className="font-mono text-xs font-medium tabular-nums text-muted-foreground">
          {payload.date} · {payload.studentSummary.present + payload.studentSummary.makeup}/
          {classes.length} {t('loggedBadge')}
        </p>
      </div>

      {classes.length === 0 ? (
        <Card>
          <EmptyState message={t('noAssignedClassesYet')} />
        </Card>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {classes.map((cls) => {
            const log = cls.todayLog ?? cls.lastLog;
            return (
              <Card key={cls.student_id} className="space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <h3 className="truncate text-base font-semibold text-foreground">
                      {cls.full_name}
                    </h3>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {cls.course_title || 'Quran & Tajwid'}
                      {cls.group_name ? ` · ${cls.group_name}` : ''}
                    </p>
                  </div>
                  <StatusTag status={attStatusKey(cls.todayAttendance)} />
                </div>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  {cls.scheduled_time && (
                    <span className="inline-flex items-center gap-1 font-mono font-semibold text-foreground">
                      <Clock className="size-3.5 text-primary" />
                      {cls.scheduled_time}
                    </span>
                  )}
                  {cls.phone && (
                    <a
                      href={`tel:${cls.phone.replace(/\s+/g, '')}`}
                      className="inline-flex items-center gap-1 font-mono hover:text-primary"
                    >
                      <Phone className="size-3 text-primary" />
                      {cls.phone}
                    </a>
                  )}
                </div>

                {log ? (
                  <p className="rounded-xl bg-muted/60 px-3 py-2 text-xs text-foreground">
                    <span className="font-semibold">{t(subjectLabelKey(log.subject))}</span>
                    {log.start_point || log.end_point
                      ? ` · ${log.start_point || '—'} → ${log.end_point || '—'}`
                      : ''}
                    {` · ${t(evalLabelKey(log.evaluation))}`}
                  </p>
                ) : cls.remaining_lessons ? (
                  <p className="rounded-xl bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
                    {cls.remaining_lessons}
                  </p>
                ) : null}

                <div className="grid gap-2 pt-1 sm:grid-cols-2">
                  {cls.meeting_link ? (
                    <a
                      href={cls.meeting_link}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground shadow-sm transition-opacity hover:opacity-95"
                    >
                      <Video className="size-4 shrink-0" />
                      <span>{t('joinLiveClassBtn')}</span>
                      <ExternalLink className="size-3.5 shrink-0 opacity-80" />
                    </a>
                  ) : (
                    <Link
                      to={`/app/${role}/live`}
                      className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground shadow-sm transition-opacity hover:opacity-95"
                    >
                      <Radio className="size-4 shrink-0" />
                      <span>{t('audioStudioBtn')}</span>
                    </Link>
                  )}

                  <Button
                    type="button"
                    variant={cls.todayLog ? 'outline' : 'secondary'}
                    onClick={() => setLoggingStudent(cls)}
                    className="w-full rounded-xl"
                  >
                    <BookOpen className="size-4 shrink-0" />
                    {cls.todayLog ? t('updateDarsBtn') : t('logDarsBtn')}
                  </Button>
                </div>

                {cls.meeting_link && (
                  <div className="flex items-center justify-end">
                    <Link
                      to={`/app/${role}/live`}
                      className="inline-flex min-h-[40px] items-center gap-1.5 text-xs font-medium text-primary hover:underline"
                    >
                      <Radio className="size-3.5" />
                      {t('audioStudioBtn')}
                    </Link>
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}

      {loggingStudent && (
        <DarsLoggerModal
          key={loggingStudent.student_id}
          student={loggingStudent}
          role={role}
          date={payload.date}
          onClose={() => setLoggingStudent(null)}
          onSaved={onReload}
        />
      )}
    </section>
  );
}

type MonitorFilter = 'all' | 'students' | 'staff' | 'present' | 'absent' | 'makeup';

export function SupervisorMonitoringHub({
  payload,
  role,
  selectedDate,
  selectedMonth,
  onChangeDate,
  onChangeMonth,
  onReload,
}: {
  payload: MonitoringPayload | null;
  role: Role;
  selectedDate: string;
  selectedMonth: string;
  onChangeDate: (d: string) => void;
  onChangeMonth: (m: string) => void;
  onReload: () => void;
}) {
  const { t, roleLabel } = useI18n();
  const [period, setPeriod] = useState<'daily' | 'monthly'>('daily');
  const [filter, setFilter] = useState<MonitorFilter>('all');
  const [query, setQuery] = useState('');
  const [loggingStudent, setLoggingStudent] = useState<MonitoringStudentRow | null>(null);

  const normalizedQuery = query.trim().toLowerCase();

  const filteredStudents = useMemo(() => {
    if (!payload || filter === 'staff') return [];
    return payload.studentMonitorRows.filter((st) => {
      if (normalizedQuery) {
        const hay = `${st.full_name} ${st.phone} ${st.group_name ?? ''} ${st.ustaz_name ?? ''}`.toLowerCase();
        if (!hay.includes(normalizedQuery)) return false;
      }
      if (period === 'daily') {
        if (filter === 'present') {
          return st.todayAttendance === 'present' || st.todayAttendance === 'late';
        }
        if (filter === 'absent') {
          return st.todayAttendance === 'absent' || (st.status === 'approved' && !st.todayAttendance);
        }
        if (filter === 'makeup') {
          return st.todayAttendance === 'makeup' || Boolean(st.todayLog?.is_makeup);
        }
      } else {
        if (filter === 'present') return st.monthlyPresent > 0;
        if (filter === 'absent') return st.monthlyAbsent > 0;
        if (filter === 'makeup') return st.monthlyMakeup > 0;
      }
      return true;
    });
  }, [payload, filter, period, normalizedQuery]);

  const filteredStaff = useMemo(() => {
    if (!payload || filter === 'students' || filter === 'makeup') return [];
    return payload.staffMonitorRows.filter((sf) => {
      if (normalizedQuery) {
        const hay = `${sf.full_name} ${sf.phone} ${sf.roles.join(' ')}`.toLowerCase();
        if (!hay.includes(normalizedQuery)) return false;
      }
      if (period === 'daily') {
        if (filter === 'present') {
          return sf.todayStatus === 'present' || sf.todayStatus === 'remote' || sf.todayStatus === 'late';
        }
        if (filter === 'absent') {
          return sf.todayStatus === 'absent' || !sf.todayStatus;
        }
      } else {
        if (filter === 'present') return sf.monthlyPresent > 0;
        if (filter === 'absent') return sf.monthlyAbsent > 0;
      }
      return true;
    });
  }, [payload, filter, period, normalizedQuery]);

  if (!payload) return null;

  const { studentSummary, staffSummary, monthlySummary } = payload;

  return (
    <section className="mt-6 space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold text-foreground sm:text-xl">
            {t('monitoringHubTitle')}
          </h2>
          <p className="text-sm text-muted-foreground">{t('monitoringHubSub')}</p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="grid grid-cols-2 gap-1 rounded-xl border border-border bg-muted p-1">
            {(['daily', 'monthly'] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPeriod(p)}
                className={cn(
                  'min-h-[44px] rounded-lg px-3 text-xs font-semibold transition-colors sm:min-h-[36px]',
                  period === p
                    ? 'bg-card text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {p === 'daily' ? t('dailyReportTab') : t('monthlyReportTab')}
              </button>
            ))}
          </div>
          {period === 'daily' ? (
            <Input
              type="date"
              value={selectedDate}
              onChange={(e) => {
                onChangeDate(e.target.value);
                if (e.target.value.length >= 7) onChangeMonth(e.target.value.slice(0, 7));
              }}
              className="w-full sm:w-auto"
            />
          ) : (
            <Input
              type="month"
              value={selectedMonth}
              onChange={(e) => onChangeMonth(e.target.value)}
              className="w-full sm:w-auto"
            />
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          label={t('presentStudentsLabel')}
          value={period === 'daily' ? studentSummary.present : monthlySummary.presentCount}
          icon={GraduationCap}
          active={filter === 'present'}
          hint={
            period === 'daily'
              ? `${studentSummary.absent} ${t('attAbsent')}`
              : `${monthlySummary.absentCount} ${t('attAbsent')}`
          }
          onClick={() => setFilter((prev) => (prev === 'present' ? 'all' : 'present'))}
        />
        <StatCard
          label={t('presentStaffLabel')}
          value={`${staffSummary.present}/${staffSummary.totalStaff}`}
          icon={UserCheck}
          active={filter === 'staff'}
          hint={`${staffSummary.absent + staffSummary.unmarked} ${t('attAbsent')}`}
          onClick={() => setFilter((prev) => (prev === 'staff' ? 'all' : 'staff'))}
        />
        <StatCard
          label={t('makeupClassesLabel')}
          value={period === 'daily' ? studentSummary.makeup : monthlySummary.makeupCount}
          icon={CalendarCheck}
          active={filter === 'makeup'}
          hint={t('filterMakeup')}
          onClick={() => setFilter((prev) => (prev === 'makeup' ? 'all' : 'makeup'))}
        />
        <StatCard
          label={t('absentStudentsLabel')}
          value={
            period === 'daily'
              ? studentSummary.absent + studentSummary.unmarked
              : monthlySummary.absentCount
          }
          icon={Users}
          active={filter === 'absent'}
          hint={
            period === 'daily'
              ? t('unmarkedStudentsLine', { count: studentSummary.unmarked })
              : `${monthlySummary.totalLogs} ${t('darsLoggedLabel')}`
          }
          onClick={() => setFilter((prev) => (prev === 'absent' ? 'all' : 'absent'))}
        />
      </div>

      <Card className="space-y-4">
        <div className="flex flex-col gap-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('quickLookupPlaceholder')}
              className="pl-9"
            />
          </div>

          <div className="flex flex-wrap gap-2">
            {(
              [
                ['all', 'all'],
                ['students', 'filterStudents'],
                ['staff', 'filterStaff'],
                ['present', 'filterPresent'],
                ['absent', 'filterAbsent'],
                ['makeup', 'filterMakeup'],
              ] as const
            ).map(([key, labelKey]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={cn(
                  'min-h-[44px] rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors sm:min-h-[38px]',
                  filter === key
                    ? 'border-primary bg-primary text-primary-foreground shadow-sm'
                    : 'border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground'
                )}
              >
                {t(labelKey)}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-2.5">
          {filteredStudents.length === 0 && filteredStaff.length === 0 && <EmptyState />}

          {filteredStudents.map((st) => {
            const log = st.todayLog ?? st.lastLog;
            return (
              <div
                key={st.student_id}
                className="flex flex-col gap-3 rounded-xl border border-border bg-background/60 p-3.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-semibold text-foreground">{st.full_name}</p>
                    <StatusTag status={attStatusKey(st.todayAttendance)} />
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {st.ustaz_name ? `${t('ustaz')}: ${st.ustaz_name}` : t('notAssignedYet')}
                    {st.group_name ? ` · ${st.group_name}` : ''}
                    {st.scheduled_time ? ` · ${st.scheduled_time}` : ''}
                  </p>
                  {period === 'monthly' ? (
                    <p className="font-mono text-xs tabular-nums text-foreground">
                      {t('monthlyRecordLine', {
                        present: st.monthlyPresent,
                        makeup: st.monthlyMakeup,
                        absent: st.monthlyAbsent,
                      })}
                    </p>
                  ) : log ? (
                    <p className="text-xs text-foreground">
                      <span className="font-medium">{t(subjectLabelKey(log.subject))}</span>
                      {log.start_point || log.end_point
                        ? ` · ${log.start_point || '—'} → ${log.end_point || '—'}`
                        : ''}
                      {` · ${t(evalLabelKey(log.evaluation))}`}
                    </p>
                  ) : null}
                </div>

                <div className="grid grid-cols-2 gap-2 sm:flex sm:shrink-0 sm:items-center">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => setLoggingStudent(st)}
                    className="w-full sm:w-auto"
                  >
                    <BookOpen className="size-3.5" />
                    {t('logDarsBtn')}
                  </Button>
                  <Link
                    to={`/app/${role}/students`}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-lg border border-border bg-card px-3 text-xs font-semibold text-foreground hover:bg-muted sm:min-h-[36px]"
                  >
                    {t('openStudentCard')}
                  </Link>
                </div>
              </div>
            );
          })}

          {filteredStaff.map((sf) => (
            <div
              key={sf.user_id}
              className="flex flex-col gap-3 rounded-xl border border-border bg-background/60 p-3.5 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold text-foreground">{sf.full_name}</p>
                  <StatusTag status={sf.todayStatus ?? 'notCheckedIn'} />
                </div>
                <p className="text-xs text-muted-foreground">
                  {sf.roles.map((r) => roleLabel(r)).join(' · ')}
                  {sf.check_in_time ? ` · ${t('checkInTime')}: ${sf.check_in_time}` : ''}
                  {sf.check_out_time ? ` · ${t('checkOutTime')}: ${sf.check_out_time}` : ''}
                </p>
                {period === 'monthly' && (
                  <p className="font-mono text-xs tabular-nums text-foreground">
                    {t('staffMonthlyLine', {
                      present: sf.monthlyPresent,
                      absent: sf.monthlyAbsent,
                    })}
                  </p>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-2">
                {sf.phone && (
                  <a
                    href={`tel:${sf.phone.replace(/\s+/g, '')}`}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-muted sm:min-h-[36px]"
                  >
                    <Phone className="size-3.5 text-primary" />
                    {sf.phone}
                  </a>
                )}
                <Link
                  to={`/app/${role}/attendance`}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-semibold text-primary hover:bg-muted sm:min-h-[36px]"
                >
                  <UserCheck className="size-3.5" />
                  {t('openAttendancePage')}
                </Link>
              </div>
            </div>
          ))}
        </div>
      </Card>

      {loggingStudent && (
        <DarsLoggerModal
          key={loggingStudent.student_id}
          student={loggingStudent}
          role={role}
          date={selectedDate}
          onClose={() => setLoggingStudent(null)}
          onSaved={onReload}
        />
      )}
    </section>
  );
}
