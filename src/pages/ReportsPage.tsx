import { useCallback, useEffect, useState } from 'react';
import { Download, Info } from 'lucide-react';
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
  StatCard,
  StatusTag,
} from '../components/ui.tsx';
import { apiFetch, formatDate, useAppData, useToast } from '../lib/api.tsx';
import { useI18n } from '../lib/i18n.tsx';
import { isValidRole } from '../shared/roles.ts';
import type { PayrollAdjustment, Student } from '../shared/types.ts';

interface ReportsPayload {
  from: string;
  to: string;
  totals: {
    active: number;
    new_registered: number;
    left: number;
    pending: number;
  };
  studentsByGroup: Array<{
    group_id: string;
    group_name: string;
    active: number;
    new_registered: number;
    left: number;
    pending: number;
  }>;
  registrationsByStaff: Array<{
    user_id: string;
    total: number;
    approved: number;
    pending: number;
    left: number;
  }>;
  registrationsBySource: Array<{
    source: string;
    count: number;
  }>;
  bonusPenaltyTotals: Array<{
    user_id: string;
    bonuses: number;
    penalties: number;
    waived: number;
  }>;
  students: Student[];
  adjustments: PayrollAdjustment[];
}

type DrillModal =
  | { title: string; kind: 'students'; list: Student[] }
  | { title: string; kind: 'adjustments'; list: PayrollAdjustment[] }
  | null;

export function ReportsPage() {
  const { role } = useParams<{ role: string }>();
  const { t } = useI18n();
  const { data: appData, nameOf } = useAppData();
  const toast = useToast();

  const activeRole = isValidRole(role) ? role : 'admin';

  const organizationDate = (date: Date) =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Addis_Ababa',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  const [from, setFrom] = useState(() =>
    organizationDate(new Date(Date.now() - 30 * 86400000))
  );
  const [to, setTo] = useState(() => organizationDate(new Date()));
  const [report, setReport] = useState<ReportsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [drill, setDrill] = useState<DrillModal>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<ReportsPayload>(
        `/api/reports?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
        { role: activeRole }
      );
      setReport(res);
    } catch (err) {
      // Never leave a previous range's report visible after the requested range fails.
      setReport(null);
      const msg = err instanceof Error ? err.message : String(err);
      toast.error(msg === 'MAX_RANGE' ? t('maxRange') : msg);
    } finally {
      setLoading(false);
    }
  }, [activeRole, from, to, t, toast]);

  useEffect(() => {
    load();
  }, [load]);

  const inRange = (iso?: string | null) => {
    if (!iso) return false;
    const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : null;
    const instant = dateOnly ? null : new Date(iso);
    if (!dateOnly && (!instant || Number.isNaN(instant.getTime()))) return false;
    const d = dateOnly || new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Addis_Ababa',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(instant!);
    return d >= from && d <= to;
  };

  function handleExportCsv() {
    if (!report) return;
    // Quote every cell and neutralize formula-leading user-controlled values.
    const csvCell = (value: string | number) => {
      const raw = String(value);
      const safe = /^\s*[=+@-]/.test(raw) ? "'" + raw : raw;
      return '"' + safe.replace(/"/g, '""') + '"';
    };
    const lines = [
      ['Report Range', report.from, report.to].map(csvCell).join(','),
      '',
      ['Group', 'Active', 'New', 'Left', 'Pending'].map(csvCell).join(','),
      ...report.studentsByGroup.map((g) =>
        [g.group_name, g.active, g.new_registered, g.left, g.pending].map(csvCell).join(',')
      ),
      '',
      ['Staff', 'Total', 'Approved', 'Pending', 'Left'].map(csvCell).join(','),
      ...report.registrationsByStaff.map((s) =>
        [nameOf(s.user_id), s.total, s.approved, s.pending, s.left].map(csvCell).join(',')
      ),
      '',
      ['Source', 'Count'].map(csvCell).join(','),
      ...report.registrationsBySource.map((s) => [s.source, s.count].map(csvCell).join(',')),
    ];
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'report_' + report.from + '_to_' + report.to + '.csv';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  const groupName = (id?: string | null) =>
    appData?.groups.find((g) => g.id === id)?.name ?? '—';

  return (
    <div>
      <PageHeader
        title={t('reports')}
        sub={t('reportsSub')}
        actions={
          <Button variant="outline" onClick={handleExportCsv} disabled={!report}>
            <Download className="size-4" />
            {t('exportCsv')}
          </Button>
        }
      />

      <Card className="mb-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
          <div className="grid gap-3 sm:flex sm:flex-wrap sm:items-end sm:gap-4">
            <Field label={`${t('range')} — ${t('from')}`}>
              <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            </Field>
            <Field label={t('to')}>
              <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            </Field>
          </div>
          <p className="text-xs text-muted-foreground">{t('clickForDetails')}</p>
        </div>
        <p className="mt-3 text-xs text-muted-foreground">{t('reportsScopeNote')}</p>
      </Card>

      {loading || !report ? (
        <Card>
          <EmptyState message="…" />
        </Card>
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard
              label={t('activeStudents')}
              value={report.totals.active}
              hint={t('viewDetails')}
              onClick={() =>
                setDrill({
                  title: t('activeStudents'),
                  kind: 'students',
                  list: report.students.filter((s) => s.status === 'approved'),
                })
              }
            />
            <StatCard
              label={t('newRegistered')}
              value={report.totals.new_registered}
              hint={t('viewDetails')}
              onClick={() =>
                setDrill({
                  title: t('newRegistered'),
                  kind: 'students',
                  list: report.students.filter((s) => inRange(s.created_at)),
                })
              }
            />
            <StatCard
              label={t('left')}
              value={report.totals.left}
              hint={t('viewDetails')}
              onClick={() =>
                setDrill({
                  title: t('left'),
                  kind: 'students',
                  list: report.students.filter(
                    (s) => s.status === 'left' && inRange(s.left_at)
                  ),
                })
              }
            />
            <StatCard
              label={t('pendingStudents')}
              value={report.totals.pending}
              hint={t('viewDetails')}
              onClick={() =>
                setDrill({
                  title: t('pendingStudents'),
                  kind: 'students',
                  list: report.students.filter((s) => s.status === 'pending'),
                })
              }
            />
          </div>

          <Card>
            <h2 className="mb-3 text-base font-semibold">{t('studentsByGroup')}</h2>
            <DataTable
              rows={report.studentsByGroup}
              total
              searchable={false}
              cols={[
                {
                  key: 'group',
                  label: t('group'),
                  value: (g) => g.group_name,
                  render: (g) => (
                    <button
                      type="button"
                      onClick={() =>
                        setDrill({
                          title: g.group_name,
                          kind: 'students',
                          list: report.students.filter((s) => s.group_id === g.group_id),
                        })
                      }
                      className="font-medium text-primary underline-offset-4 hover:underline"
                    >
                      {g.group_name}
                    </button>
                  ),
                },
                { key: 'active', label: t('active'), numeric: true, value: (g) => g.active },
                {
                  key: 'new',
                  label: t('newRegistered'),
                  numeric: true,
                  value: (g) => g.new_registered,
                },
                { key: 'left', label: t('left'), numeric: true, value: (g) => g.left },
                { key: 'pending', label: t('pending'), numeric: true, value: (g) => g.pending },
              ]}
            />
          </Card>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <h2 className="mb-3 text-base font-semibold">{t('registrationsByStaff')}</h2>
              <DataTable
                rows={report.registrationsByStaff}
                total
                searchable={false}
                cols={[
                  {
                    key: 'staff',
                    label: t('staffMember'),
                    value: (r) => nameOf(r.user_id),
                    render: (r) => (
                      <button
                        type="button"
                        onClick={() =>
                          setDrill({
                            title: nameOf(r.user_id),
                            kind: 'students',
                            list: report.students.filter(
                              (s) =>
                                inRange(s.created_at) &&
                                (s.referrer_id || s.registered_by || 'unassigned') === r.user_id
                            ),
                          })
                        }
                        className="font-medium text-primary underline-offset-4 hover:underline"
                      >
                        {nameOf(r.user_id)}
                      </button>
                    ),
                  },
                  { key: 'total', label: t('total'), numeric: true, value: (r) => r.total },
                  { key: 'approved', label: t('approved'), numeric: true, value: (r) => r.approved },
                  { key: 'pending', label: t('pending'), numeric: true, value: (r) => r.pending },
                  { key: 'left', label: t('left'), numeric: true, value: (r) => r.left },
                ]}
              />
            </Card>

            <Card>
              <h2 className="mb-3 text-base font-semibold">{t('registrationsBySource')}</h2>
              <DataTable
                rows={report.registrationsBySource}
                total
                searchable={false}
                cols={[
                  {
                    key: 'source',
                    label: t('studentSource'),
                    value: (r) => r.source,
                    render: (r) => (
                      <button
                        type="button"
                        onClick={() =>
                          setDrill({
                            title: r.source,
                            kind: 'students',
                            list: report.students.filter(
                              (s) => inRange(s.created_at) && (s.source || 'Other') === r.source
                            ),
                          })
                        }
                        className="font-medium text-primary underline-offset-4 hover:underline"
                      >
                        {r.source}
                      </button>
                    ),
                  },
                  { key: 'count', label: t('total'), numeric: true, value: (r) => r.count },
                ]}
              />
            </Card>
          </div>

          <Card>
            <h2 className="mb-3 text-base font-semibold">{t('bonusPenaltyTotals')}</h2>
            <DataTable
              rows={report.bonusPenaltyTotals}
              total
              searchable={false}
              cols={[
                {
                  key: 'staff',
                  label: t('staffMember'),
                  value: (r) => nameOf(r.user_id),
                  render: (r) => (
                    <button
                      type="button"
                      onClick={() =>
                        setDrill({
                          title: nameOf(r.user_id),
                          kind: 'adjustments',
                          list: report.adjustments.filter((a) => a.user_id === r.user_id),
                        })
                      }
                      className="font-medium text-primary underline-offset-4 hover:underline"
                    >
                      {nameOf(r.user_id)}
                    </button>
                  ),
                },
                {
                  key: 'bonuses',
                  label: `${t('bonuses')} (${t('birr')})`,
                  numeric: true,
                  value: (r) => r.bonuses,
                },
                {
                  key: 'penalties',
                  label: `${t('penalty')} (${t('birr')})`,
                  numeric: true,
                  value: (r) => r.penalties,
                },
                {
                  key: 'waived',
                  label: `${t('waived')} (${t('birr')})`,
                  numeric: true,
                  value: (r) => r.waived,
                },
              ]}
            />
          </Card>

          <Card className="bg-muted/40">
            <div className="flex items-start gap-3 text-sm text-muted-foreground">
              <Info className="mt-0.5 size-4 shrink-0 text-primary" />
              <p>{t('ustazActivityNote')}</p>
            </div>
          </Card>
        </div>
      )}

      <Modal
        open={Boolean(drill)}
        onClose={() => setDrill(null)}
        title={drill?.title ?? ''}
        maxWidth="max-w-2xl"
      >
        {drill?.kind === 'students' &&
          (drill.list.length === 0 ? (
            <EmptyState />
          ) : (
            <div className="divide-y divide-border rounded-lg border border-border">
              {drill.list.map((st) => (
                <div
                  key={st.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
                >
                  <div>
                    <p className="font-semibold text-foreground">{st.full_name}</p>
                    <p className="text-xs text-muted-foreground">
                      {st.phone || '—'} · {groupName(st.group_id)} · {st.source || '—'} ·{' '}
                      {formatDate(st.created_at)}
                    </p>
                  </div>
                  <StatusTag status={st.status} />
                </div>
              ))}
            </div>
          ))}

        {drill?.kind === 'adjustments' &&
          (drill.list.length === 0 ? (
            <EmptyState />
          ) : (
            <div className="divide-y divide-border rounded-lg border border-border">
              {drill.list.map((adj) => (
                <div
                  key={adj.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
                >
                  <div>
                    <p className="font-medium text-foreground">{adj.reason}</p>
                    <p className="text-xs text-muted-foreground">
                      {adj.month} · {t(adj.source)}
                      {adj.waived ? ` · ${t('waived')}: ${adj.waive_reason}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold tabular-nums">
                      {adj.type === 'bonus' ? '+' : '-'}
                      {adj.amount.toLocaleString()} {t('birr')}
                    </span>
                    <StatusTag
                      status={adj.waived ? 'waived' : adj.type === 'bonus' ? 'approved' : 'left'}
                      label={adj.waived ? t('waived') : t(adj.type)}
                    />
                  </div>
                </div>
              ))}
            </div>
          ))}
      </Modal>
    </div>
  );
}
