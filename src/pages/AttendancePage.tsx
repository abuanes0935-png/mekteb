import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Clock, LogOut, UserCheck } from 'lucide-react';
import { useParams } from 'react-router-dom';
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
} from '../components/ui.tsx';
import { apiFetch, getClientLocalClock, useAppData, useToast } from '../lib/api.tsx';
import { useFirebase } from '../lib/firebaseProvider.tsx';
import { useI18n } from '../lib/i18n.tsx';
import { isValidRole, perms } from '../shared/roles.ts';
import type { Role, StaffAttendanceRecord, StaffAttendanceStatus } from '../shared/types.ts';

interface DailyRosterRow {
  user_id: string;
  full_name: string;
  email: string;
  roles: Role[];
  record: StaffAttendanceRecord | null;
}

interface MonthlySummaryRow {
  user_id: string;
  full_name: string;
  roles: Role[];
  is_active: boolean;
  present: number;
  late: number;
  remote: number;
  excused: number;
  absent: number;
  total: number;
}

interface AttendancePayload {
  date: string;
  month: string;
  canManage: boolean;
  canRecord: boolean;
  myToday: StaffAttendanceRecord | null;
  myMonthly: StaffAttendanceRecord[];
  dailyRoster: DailyRosterRow[];
  monthlySummary: MonthlySummaryRow[];
}

export function AttendancePage() {
  const { role } = useParams<{ role: string }>();
  const { t, roleLabel } = useI18n();
  const { refresh } = useAppData();
  const { firebaseUser, authReady, syncStaffAttendanceToCloud, subscribeStaffAttendance } =
    useFirebase();
  const toast = useToast();

  const activeRole = isValidRole(role) ? role : 'operator';
  const canManage = perms.manageStaffAttendance(activeRole);
  const canRecord = perms.recordOwnAttendance(activeRole);

  const [selectedDate, setSelectedDate] = useState(() => getClientLocalClock().localDate);
  const [selectedMonth, setSelectedMonth] = useState(() => getClientLocalClock().localDate.slice(0, 7));
  const [payload, setPayload] = useState<AttendancePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  // Self check-in note
  const [selfNote, setSelfNote] = useState('');

  // Admin mark modal
  const [markModalOpen, setMarkModalOpen] = useState(false);
  const [markTarget, setMarkTarget] = useState<DailyRosterRow | null>(null);
  const [markStatus, setMarkStatus] = useState<StaffAttendanceStatus>('present');
  const [markInTime, setMarkInTime] = useState('08:30');
  const [markOutTime, setMarkOutTime] = useState('');
  const [markNote, setMarkNote] = useState('');

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const { localDate } = getClientLocalClock();
        const res = await apiFetch<AttendancePayload>(
          `/api/attendance?date=${encodeURIComponent(selectedDate)}&month=${encodeURIComponent(selectedMonth)}&localDate=${encodeURIComponent(localDate)}`,
          { role: activeRole }
        );
        setPayload(res);
      } catch (err) {
        if (!silent) {
          // Do not show a previous date/month roster when the requested load fails.
          setPayload(null);
          toast.error(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [activeRole, selectedDate, selectedMonth, toast]
  );

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!authReady || !firebaseUser || !firebaseUser.emailVerified) return;
    return subscribeStaffAttendance(firebaseUser.uid, () => {
      void load(true);
      void refresh();
    });
  }, [authReady, firebaseUser, load, refresh, subscribeStaffAttendance]);

  async function syncCloudRecord(record: StaffAttendanceRecord) {
    if (!firebaseUser) return;
    try {
      await syncStaffAttendanceToCloud(record);
    } catch {
      // non-blocking cloud sync fallback
    }
  }

  async function handleCheckIn(status: StaffAttendanceStatus) {
    setBusy(true);
    try {
      const { localTime, localDate } = getClientLocalClock();
      const res = await apiFetch<{ record: StaffAttendanceRecord }>('/api/attendance/check-in', {
        method: 'POST',
        role: activeRole,
        body: JSON.stringify({ status, note: selfNote, localTime, localDate }),
      });
      await syncCloudRecord(res.record);
      toast.success(t('saved'));
      setSelfNote('');
      await load();
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleCheckOut() {
    setBusy(true);
    try {
      const { localTime, localDate } = getClientLocalClock();
      const res = await apiFetch<{ record: StaffAttendanceRecord }>('/api/attendance/check-out', {
        method: 'POST',
        role: activeRole,
        body: JSON.stringify({ note: selfNote || undefined, localTime, localDate }),
      });
      await syncCloudRecord(res.record);
      toast.success(t('saved'));
      await load();
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  function openMarkModal(row: DailyRosterRow) {
    setMarkTarget(row);
    setMarkStatus(row.record?.status ?? 'present');
    setMarkInTime(row.record?.check_in_time ?? getClientLocalClock().localTime);
    setMarkOutTime(row.record?.check_out_time ?? '');
    setMarkNote(row.record?.note ?? '');
    setMarkModalOpen(true);
  }

  async function handleQuickPresent(row: DailyRosterRow) {
    setBusy(true);
    try {
      const { localTime } = getClientLocalClock();
      const res = await apiFetch<{ record: StaffAttendanceRecord }>('/api/attendance/mark', {
        method: 'POST',
        role: activeRole,
        body: JSON.stringify({
          user_id: row.user_id,
          date: selectedDate,
          status: 'present',
          check_in_time: row.record?.check_in_time || localTime,
          check_out_time: row.record?.check_out_time || undefined,
          note: row.record?.note || undefined,
        }),
      });
      await syncCloudRecord(res.record);
      toast.success(t('saved'));
      await load();
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleMarkSave(e: React.FormEvent) {
    e.preventDefault();
    if (!markTarget) return;
    setBusy(true);
    try {
      const res = await apiFetch<{ record: StaffAttendanceRecord }>('/api/attendance/mark', {
        method: 'POST',
        role: activeRole,
        body: JSON.stringify({
          user_id: markTarget.user_id,
          date: selectedDate,
          status: markStatus,
          check_in_time: markInTime.trim() || undefined,
          check_out_time: markOutTime.trim() || undefined,
          note: markNote.trim() || undefined,
        }),
      });
      await syncCloudRecord(res.record);
      toast.success(t('saved'));
      setMarkModalOpen(false);
      await load();
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const roster = payload?.dailyRoster ?? [];
  const presentCount = roster.filter((r) => r.record?.status === 'present').length;
  const lateCount = roster.filter((r) => r.record?.status === 'late').length;
  const remoteCount = roster.filter((r) => r.record?.status === 'remote').length;
  const absentOrExcusedCount = roster.filter(
    (r) => r.record?.status === 'absent' || r.record?.status === 'excused'
  ).length;
  const notCheckedInCount = roster.filter((r) => !r.record).length;

  const myToday = payload?.myToday ?? null;

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('attendance')}
        sub={canManage ? t('attendanceSubAdmin') : t('attendanceSubStaff')}
      />

      {canRecord && (
        <Card className="border-primary/25 bg-card">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <p className="text-xs font-semibold uppercase tracking-wide text-primary">
                {t('todaySummary')} · {getClientLocalClock().localDate}
              </p>
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <span className="text-sm font-medium text-foreground">{t('checkedInToday')}:</span>
                <StatusTag status={myToday?.status ?? 'notCheckedIn'} />
                {myToday?.check_in_time && (
                  <span className="inline-flex items-center gap-1 rounded bg-muted px-2 py-0.5 font-mono text-xs text-foreground">
                    <Clock className="size-3 text-primary" />
                    {t('checkInTime')}: {myToday.check_in_time}
                  </span>
                )}
                {myToday?.check_out_time && (
                  <span className="inline-flex items-center gap-1 rounded bg-muted px-2 py-0.5 font-mono text-xs text-foreground">
                    <LogOut className="size-3 text-primary" />
                    {t('checkOutTime')}: {myToday.check_out_time}
                  </span>
                )}
              </div>
              {myToday?.note && (
                <p className="pt-1 text-xs text-muted-foreground">
                  {t('note')}: {myToday.note}
                </p>
              )}
            </div>

            <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap sm:items-center">
              <Button disabled={busy} onClick={() => handleCheckIn('present')} className="col-span-2 sm:col-span-1">
                <CheckCircle2 className="size-4" />
                {t('checkInNow')} ({t('present')})
              </Button>
              <Button variant="outline" disabled={busy} onClick={() => handleCheckIn('remote')}>
                {t('remote')}
              </Button>
              <Button variant="outline" disabled={busy} onClick={() => handleCheckIn('late')}>
                {t('late')}
              </Button>
              <Button variant="outline" disabled={busy} onClick={() => handleCheckIn('excused')}>
                {t('excused')}
              </Button>
              <Button variant="secondary" disabled={busy} onClick={handleCheckOut}>
                <LogOut className="size-4" />
                {t('checkOutNow')}
              </Button>
            </div>
          </div>

          <div className="mt-4 max-w-xl">
            <Input
              value={selfNote}
              onChange={(e) => setSelfNote(e.target.value)}
              placeholder={t('writeNoteOptional')}
            />
          </div>
        </Card>
      )}

      {canManage && (
        <>
          <div className="grid gap-3 sm:flex sm:flex-wrap sm:items-end sm:gap-4">
            <Field label={t('date')}>
              <Input
                type="date"
                value={selectedDate}
                onChange={(e) => {
                  const val = e.target.value;
                  setSelectedDate(val);
                  if (val.length >= 7) setSelectedMonth(val.slice(0, 7));
                }}
              />
            </Field>
            {selectedDate !== getClientLocalClock().localDate && (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  const today = getClientLocalClock().localDate;
                  setSelectedDate(today);
                  setSelectedMonth(today.slice(0, 7));
                }}
              >
                {t('today')}
              </Button>
            )}
            <Field label={t('month')}>
              <Input
                type="month"
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
              />
            </Field>
          </div>

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <StatCard label={t('present')} value={presentCount} icon={UserCheck} />
            <StatCard label={t('late')} value={lateCount} icon={Clock} />
            <StatCard label={t('remote')} value={remoteCount} icon={CheckCircle2} />
            <StatCard label={`${t('absent')} / ${t('excused')}`} value={absentOrExcusedCount} />
            <StatCard label={t('notCheckedIn')} value={notCheckedInCount} />
          </div>

          <Card>
            <h2 className="mb-4 text-base font-semibold text-foreground">
              {t('staffRoster')} ({selectedDate})
            </h2>
            {loading ? (
              <EmptyState message="…" />
            ) : (
              <DataTable
                rows={roster}
                cols={[
                  {
                    key: 'name',
                    label: t('staffMember'),
                    value: (r) => r.full_name,
                    render: (r) => (
                      <div>
                        <p className="font-medium text-foreground">{r.full_name}</p>
                        <p className="text-xs text-muted-foreground">
                          {r.roles.map((rl) => roleLabel(rl)).join(' · ')}
                        </p>
                      </div>
                    ),
                  },
                  {
                    key: 'status',
                    label: t('status'),
                    value: (r) => r.record?.status ?? 'notCheckedIn',
                    render: (r) => <StatusTag status={r.record?.status ?? 'notCheckedIn'} />,
                  },
                  {
                    key: 'in',
                    label: t('checkInTime'),
                    value: (r) => r.record?.check_in_time ?? '—',
                    render: (r) => (
                      <span className="font-mono text-xs">{r.record?.check_in_time ?? '—'}</span>
                    ),
                  },
                  {
                    key: 'out',
                    label: t('checkOutTime'),
                    value: (r) => r.record?.check_out_time ?? '—',
                    render: (r) => (
                      <span className="font-mono text-xs">{r.record?.check_out_time ?? '—'}</span>
                    ),
                  },
                  {
                    key: 'note',
                    label: t('note'),
                    value: (r) => r.record?.note ?? '',
                    render: (r) => (
                      <span className="text-xs text-muted-foreground">{r.record?.note || '—'}</span>
                    ),
                  },
                  {
                    key: 'actions',
                    label: t('actions'),
                    value: () => '',
                    render: (r) => (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {r.record?.status !== 'present' && (
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={busy}
                            onClick={() => handleQuickPresent(r)}
                          >
                            <CheckCircle2 className="size-3.5" />
                            {t('markPresentQuick')}
                          </Button>
                        )}
                        <Button size="sm" variant="outline" onClick={() => openMarkModal(r)}>
                          {t('markAttendance')}
                        </Button>
                      </div>
                    ),
                  },
                ]}
              />
            )}
          </Card>

          <Card>
            <h2 className="mb-4 text-base font-semibold text-foreground">
              {t('monthlySummary')} ({selectedMonth})
            </h2>
            <DataTable
              rows={payload?.monthlySummary ?? []}
              cols={[
                {
                  key: 'name',
                  label: t('staffMember'),
                  value: (r) => r.full_name,
                  render: (r) => (
                    <div>
                      <p className="font-medium text-foreground">{r.full_name}</p>
                      <p className="text-xs text-muted-foreground">
                        {r.roles.map((rl) => roleLabel(rl)).join(' · ')}
                        {!r.is_active ? ' · Inactive' : ''}
                      </p>
                    </div>
                  ),
                },
                { key: 'present', label: t('present'), value: (r) => String(r.present) },
                { key: 'late', label: t('late'), value: (r) => String(r.late) },
                { key: 'remote', label: t('remote'), value: (r) => String(r.remote) },
                { key: 'excused', label: t('excused'), value: (r) => String(r.excused) },
                { key: 'absent', label: t('absent'), value: (r) => String(r.absent) },
                { key: 'total', label: t('total'), value: (r) => String(r.total) },
              ]}
            />
          </Card>
        </>
      )}

      {!canManage && (
        <Card>
          <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <h2 className="text-base font-semibold text-foreground">{t('myAttendanceHistory')}</h2>
            <Input
              type="month"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="w-full sm:w-auto"
            />
          </div>
          {loading ? (
            <EmptyState message="…" />
          ) : (
            <DataTable
              rows={payload?.myMonthly ?? []}
              cols={[
                {
                  key: 'date',
                  label: t('date'),
                  value: (r) => r.date,
                  render: (r) => <span className="font-mono text-xs">{r.date}</span>,
                },
                {
                  key: 'status',
                  label: t('status'),
                  value: (r) => r.status,
                  render: (r) => <StatusTag status={r.status} />,
                },
                {
                  key: 'in',
                  label: t('checkInTime'),
                  value: (r) => r.check_in_time ?? '—',
                  render: (r) => <span className="font-mono text-xs">{r.check_in_time ?? '—'}</span>,
                },
                {
                  key: 'out',
                  label: t('checkOutTime'),
                  value: (r) => r.check_out_time ?? '—',
                  render: (r) => <span className="font-mono text-xs">{r.check_out_time ?? '—'}</span>,
                },
                {
                  key: 'note',
                  label: t('note'),
                  value: (r) => r.note ?? '',
                  render: (r) => (
                    <span className="text-xs text-muted-foreground">{r.note || '—'}</span>
                  ),
                },
              ]}
            />
          )}
        </Card>
      )}

      <Modal
        open={markModalOpen}
        onClose={() => setMarkModalOpen(false)}
        title={markTarget ? `${t('markAttendance')} — ${markTarget.full_name}` : t('markAttendance')}
      >
        <form onSubmit={handleMarkSave} className="space-y-4">
          <Field label={t('status')}>
            <Select
              value={markStatus}
              onChange={(e) => setMarkStatus(e.target.value as StaffAttendanceStatus)}
            >
              {(['present', 'late', 'remote', 'excused', 'absent'] as const).map((s) => (
                <option key={s} value={s}>
                  {t(s)}
                </option>
              ))}
            </Select>
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('checkInTime')}>
              <Input
                type="time"
                value={markInTime}
                onChange={(e) => setMarkInTime(e.target.value)}
              />
            </Field>
            <Field label={t('checkOutTime')}>
              <Input
                type="time"
                value={markOutTime}
                onChange={(e) => setMarkOutTime(e.target.value)}
              />
            </Field>
          </div>

          <Field label={t('note')}>
            <Textarea
              rows={3}
              value={markNote}
              onChange={(e) => setMarkNote(e.target.value)}
              placeholder={t('writeNoteOptional')}
            />
          </Field>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setMarkModalOpen(false)}>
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
