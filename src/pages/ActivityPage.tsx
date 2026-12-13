import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, Hash, Pencil, Plus, Trash2, Users } from 'lucide-react';
import { useParams } from 'react-router-dom';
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
  StatCard,
  Textarea,
} from '../components/ui.tsx';
import { apiFetch, useAppData, useToast } from '../lib/api.tsx';
import { useI18n } from '../lib/i18n.tsx';
import { isValidRole, perms } from '../shared/roles.ts';
import type { ActivityLog } from '../shared/types.ts';

type InfoModalState =
  | { kind: 'activities' }
  | { kind: 'numbers' }
  | { kind: 'people' }
  | { kind: 'entry'; entry: ActivityLog }
  | { kind: 'person'; userId: string }
  | { kind: 'activityName'; name: string }
  | null;

export function ActivityPage() {
  const { role } = useParams<{ role: string }>();
  const { t, roleLabel } = useI18n();
  const { data: appData, nameOf } = useAppData();
  const toast = useToast();

  const activeRole = isValidRole(role) ? role : 'operator';
  const canLog = perms.logActivity(activeRole);
  const canViewAll = perms.viewStaffActivity(activeRole);

  const [logs, setLogs] = useState<ActivityLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [personFilter, setPersonFilter] = useState('');
  const [activityFilter, setActivityFilter] = useState('');
  const [infoModal, setInfoModal] = useState<InfoModalState>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ActivityLog | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ActivityLog | null>(null);
  const [busy, setBusy] = useState(false);

  const [form, setForm] = useState({
    date: new Date().toISOString().slice(0, 10),
    activity_name: '',
    quantity: '',
    description: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ logs: ActivityLog[] }>('/api/activity', { role: activeRole });
      setLogs(res.logs);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [activeRole, toast]);

  useEffect(() => {
    load();
  }, [load]);

  function openNew() {
    setEditing(null);
    setForm({
      date: new Date().toISOString().slice(0, 10),
      activity_name: '',
      quantity: '',
      description: '',
    });
    setModalOpen(true);
  }

  function openEdit(item: ActivityLog) {
    setEditing(item);
    setForm({
      date: item.date,
      activity_name: item.activity_name,
      quantity: item.quantity !== null ? String(item.quantity) : '',
      description: item.description,
    });
    setModalOpen(true);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const payload = {
        date: form.date,
        activity_name: form.activity_name,
        quantity: form.quantity.trim() ? Number(form.quantity) : null,
        description: form.description,
      };
      if (editing) {
        await apiFetch(`/api/activity/${editing.id}`, {
          method: 'PATCH',
          role: activeRole,
          body: JSON.stringify(payload),
        });
      } else {
        await apiFetch('/api/activity', {
          method: 'POST',
          role: activeRole,
          body: JSON.stringify(payload),
        });
      }
      toast.success(t('saved'));
      setModalOpen(false);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await apiFetch(`/api/activity/${deleteTarget.id}`, {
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

  const uniquePeople = useMemo(() => Array.from(new Set(logs.map((l) => l.user_id))), [logs]);

  const visibleLogs = useMemo(() => {
    return logs.filter((l) => {
      if (personFilter && l.user_id !== personFilter) return false;
      if (activityFilter && l.activity_name !== activityFilter) return false;
      return true;
    });
  }, [logs, personFilter, activityFilter]);

  const totalQty = useMemo(
    () => visibleLogs.reduce((sum, l) => sum + (l.quantity ?? 0), 0),
    [visibleLogs]
  );

  const byActivityType = useMemo(() => {
    const map = new Map<
      string,
      { name: string; count: number; totalQty: number; latestDate: string; people: Set<string> }
    >();
    for (const l of visibleLogs) {
      const item = map.get(l.activity_name) ?? {
        name: l.activity_name,
        count: 0,
        totalQty: 0,
        latestDate: l.date,
        people: new Set<string>(),
      };
      item.count += 1;
      item.totalQty += l.quantity ?? 0;
      if (l.date > item.latestDate) item.latestDate = l.date;
      item.people.add(l.user_id);
      map.set(l.activity_name, item);
    }
    return Array.from(map.values()).sort((a, b) => b.count - a.count);
  }, [visibleLogs]);

  const byPersonSummary = useMemo(() => {
    const map = new Map<
      string,
      { userId: string; count: number; totalQty: number; latestDate: string; activities: Set<string> }
    >();
    for (const l of logs) {
      const item = map.get(l.user_id) ?? {
        userId: l.user_id,
        count: 0,
        totalQty: 0,
        latestDate: l.date,
        activities: new Set<string>(),
      };
      item.count += 1;
      item.totalQty += l.quantity ?? 0;
      if (l.date > item.latestDate) item.latestDate = l.date;
      item.activities.add(l.activity_name);
      map.set(l.user_id, item);
    }
    return Array.from(map.values()).sort((a, b) => b.count - a.count);
  }, [logs]);

  const byDateNumbers = useMemo(() => {
    const map = new Map<string, { date: string; count: number; totalQty: number }>();
    for (const l of visibleLogs) {
      const item = map.get(l.date) ?? { date: l.date, count: 0, totalQty: 0 };
      item.count += 1;
      item.totalQty += l.quantity ?? 0;
      map.set(l.date, item);
    }
    return Array.from(map.values()).sort((a, b) => (a.date < b.date ? 1 : -1));
  }, [visibleLogs]);

  const personInfo = (userId: string) => appData?.people.find((p) => p.id === userId);

  return (
    <div>
      <PageHeader
        title={t('activity')}
        sub={canLog ? t('activitySubLog') : t('activitySubView')}
        actions={
          canLog ? (
            <Button onClick={openNew}>
              <Plus className="size-4" />
              {t('newEntry')}
            </Button>
          ) : undefined
        }
      />

      <p className="mb-3 text-xs text-muted-foreground">{t('clickForDetails')}</p>

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <StatCard
          label={t('activityName')}
          value={visibleLogs.length}
          icon={Activity}
          hint={t('viewDetails')}
          onClick={() => setInfoModal({ kind: 'activities' })}
        />
        <StatCard
          label={t('quantity')}
          value={totalQty.toLocaleString()}
          icon={Hash}
          hint={t('viewDetails')}
          onClick={() => setInfoModal({ kind: 'numbers' })}
        />
        <StatCard
          label={t('person')}
          value={canViewAll ? uniquePeople.length : 1}
          icon={Users}
          hint={t('viewDetails')}
          onClick={() => setInfoModal({ kind: 'people' })}
        />
      </div>

      {(canViewAll || activityFilter || personFilter) && (
        <div className="mb-4 flex flex-wrap items-center gap-3">
          {canViewAll && uniquePeople.length > 0 && (
            <div className="w-56">
              <Select value={personFilter} onChange={(e) => setPersonFilter(e.target.value)}>
                <option value="">{t('all')}</option>
                {uniquePeople.map((uid) => (
                  <option key={uid} value={uid}>
                    {nameOf(uid)}
                  </option>
                ))}
              </Select>
            </div>
          )}
          {(activityFilter || personFilter) && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setActivityFilter('');
                setPersonFilter('');
              }}
            >
              {t('clearFilter')}
              {activityFilter ? ` (${activityFilter})` : ''}
            </Button>
          )}
        </div>
      )}

      <Card>
        {loading ? (
          <EmptyState message="…" />
        ) : (
          <DataTable
            rows={visibleLogs}
            cols={[
              {
                key: 'date',
                label: t('date'),
                value: (r) => r.date,
                render: (r) => (
                  <button
                    type="button"
                    onClick={() => setInfoModal({ kind: 'entry', entry: r })}
                    className="font-mono text-xs font-medium text-primary underline-offset-4 hover:underline"
                  >
                    {r.date}
                  </button>
                ),
              },
              ...(canViewAll
                ? [
                    {
                      key: 'person',
                      label: t('person'),
                      value: (r: ActivityLog) => nameOf(r.user_id),
                      render: (r: ActivityLog) => (
                        <button
                          type="button"
                          onClick={() => setInfoModal({ kind: 'person', userId: r.user_id })}
                          className="text-left font-medium text-primary underline-offset-4 hover:underline"
                        >
                          {nameOf(r.user_id)}
                        </button>
                      ),
                    },
                  ]
                : []),
              {
                key: 'activity',
                label: t('activityName'),
                value: (r) => r.activity_name,
                render: (r) => (
                  <button
                    type="button"
                    onClick={() => setInfoModal({ kind: 'activityName', name: r.activity_name })}
                    className="text-left font-medium text-foreground underline-offset-4 hover:text-primary hover:underline"
                  >
                    {r.activity_name}
                  </button>
                ),
              },
              {
                key: 'qty',
                label: t('quantity'),
                numeric: true,
                value: (r) => r.quantity ?? 0,
                render: (r) => (
                  <button
                    type="button"
                    onClick={() => setInfoModal({ kind: 'numbers' })}
                    className="font-mono tabular-nums text-foreground hover:text-primary hover:underline"
                  >
                    {r.quantity !== null ? r.quantity.toLocaleString() : '—'}
                  </button>
                ),
              },
              {
                key: 'desc',
                label: t('description'),
                value: (r) => r.description || '—',
                render: (r) => (
                  <button
                    type="button"
                    onClick={() => setInfoModal({ kind: 'entry', entry: r })}
                    className="max-w-xs truncate text-left text-muted-foreground hover:text-foreground"
                  >
                    {r.description || '—'}
                  </button>
                ),
              },
              ...(canLog
                ? [
                    {
                      key: 'actions',
                      label: t('actions'),
                      value: () => '',
                      render: (r: ActivityLog) => (
                        <div className="flex items-center gap-1">
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={t('edit')}
                            onClick={() => openEdit(r)}
                          >
                            <Pencil className="size-3.5" />
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={t('delete')}
                            onClick={() => setDeleteTarget(r)}
                          >
                            <Trash2 className="size-3.5 text-destructive" />
                          </Button>
                        </div>
                      ),
                    },
                  ]
                : []),
            ]}
          />
        )}
      </Card>

      {/* Interactive Breakdown / Detail Modal */}
      <Modal
        open={Boolean(infoModal)}
        onClose={() => setInfoModal(null)}
        title={
          infoModal?.kind === 'activities'
            ? t('activityBreakdown')
            : infoModal?.kind === 'numbers'
            ? t('numbersBreakdown')
            : infoModal?.kind === 'people'
            ? t('personBreakdown')
            : infoModal?.kind === 'person'
            ? nameOf(infoModal.userId)
            : infoModal?.kind === 'activityName'
            ? infoModal.name
            : infoModal?.kind === 'entry'
            ? infoModal.entry.activity_name
            : ''
        }
        maxWidth="max-w-2xl"
      >
        {infoModal?.kind === 'activities' && (
          <div className="space-y-3">
            {byActivityType.length === 0 ? (
              <EmptyState />
            ) : (
              <div className="divide-y divide-border rounded-lg border border-border">
                {byActivityType.map((item) => (
                  <div
                    key={item.name}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
                  >
                    <div>
                      <p className="font-semibold text-foreground">{item.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {t('entriesCount')}: {item.count} · {t('person')}:{' '}
                        {Array.from(item.people).map(nameOf).join(', ')} · {t('latestDate')}:{' '}
                        {item.latestDate}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-mono font-semibold tabular-nums">
                        {item.totalQty.toLocaleString()}
                      </span>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setActivityFilter(item.name);
                          setInfoModal(null);
                        }}
                      >
                        {t('filterByThis')}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {infoModal?.kind === 'numbers' && (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-3">
              <StatCard label={t('entriesCount')} value={visibleLogs.length} />
              <StatCard label={t('total')} value={totalQty.toLocaleString()} />
              <StatCard
                label={t('averagePerEntry')}
                value={
                  visibleLogs.length > 0 ? (totalQty / visibleLogs.length).toFixed(1) : '0'
                }
              />
            </div>
            <div className="divide-y divide-border rounded-lg border border-border">
              {byDateNumbers.map((row) => (
                <div
                  key={row.date}
                  className="flex items-center justify-between px-4 py-2.5 text-sm"
                >
                  <span className="font-mono text-foreground">{row.date}</span>
                  <span className="text-xs text-muted-foreground">
                    {t('entriesCount')}: {row.count}
                  </span>
                  <span className="font-mono font-semibold tabular-nums">
                    {row.totalQty.toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {infoModal?.kind === 'people' && (
          <div className="divide-y divide-border rounded-lg border border-border">
            {byPersonSummary.map((p) => {
              const info = personInfo(p.userId);
              return (
                <div
                  key={p.userId}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
                >
                  <div>
                    <p className="font-semibold text-foreground">{nameOf(p.userId)}</p>
                    <p className="text-xs text-muted-foreground">
                      {info ? info.roles.map(roleLabel).join(' · ') : ''} · {t('entriesCount')}:{' '}
                      {p.count} · {t('latestDate')}: {p.latestDate}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-mono font-semibold tabular-nums">
                      {p.totalQty.toLocaleString()}
                    </span>
                    {canViewAll && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setPersonFilter(p.userId);
                          setInfoModal(null);
                        }}
                      >
                        {t('filterByThis')}
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {infoModal?.kind === 'person' && (
          <div className="space-y-4">
            {(() => {
              const info = personInfo(infoModal.userId);
              const pLogs = logs.filter((l) => l.user_id === infoModal.userId);
              const pQty = pLogs.reduce((s, l) => s + (l.quantity ?? 0), 0);
              return (
                <>
                  <div className="rounded-lg border border-border bg-muted/35 p-3 text-sm">
                    <p className="text-xs text-muted-foreground">
                      {info ? `${info.email} · ${info.phone || '—'} · ${info.roles.map(roleLabel).join(', ')}` : ''}
                    </p>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <StatCard label={t('entriesCount')} value={pLogs.length} />
                    <StatCard label={t('quantity')} value={pQty.toLocaleString()} />
                  </div>
                  <div className="divide-y divide-border rounded-lg border border-border">
                    {pLogs.map((l) => (
                      <div key={l.id} className="px-4 py-2.5 text-sm">
                        <div className="flex justify-between">
                          <span className="font-medium">{l.activity_name}</span>
                          <span className="font-mono text-xs text-muted-foreground">
                            {l.date} {l.quantity !== null ? `· ${l.quantity}` : ''}
                          </span>
                        </div>
                        {l.description && (
                          <p className="mt-1 text-xs text-muted-foreground">{l.description}</p>
                        )}
                      </div>
                    ))}
                  </div>
                  {canViewAll && (
                    <div className="flex justify-end">
                      <Button
                        size="sm"
                        onClick={() => {
                          setPersonFilter(infoModal.userId);
                          setInfoModal(null);
                        }}
                      >
                        {t('filterByThis')}
                      </Button>
                    </div>
                  )}
                </>
              );
            })()}
          </div>
        )}

        {infoModal?.kind === 'activityName' && (
          <div className="space-y-4">
            {(() => {
              const matched = logs.filter((l) => l.activity_name === infoModal.name);
              const total = matched.reduce((s, l) => s + (l.quantity ?? 0), 0);
              return (
                <>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <StatCard label={t('entriesCount')} value={matched.length} />
                    <StatCard label={t('quantity')} value={total.toLocaleString()} />
                  </div>
                  <div className="divide-y divide-border rounded-lg border border-border">
                    {matched.map((l) => (
                      <div key={l.id} className="px-4 py-2.5 text-sm">
                        <div className="flex justify-between">
                          <span className="font-medium">{nameOf(l.user_id)}</span>
                          <span className="font-mono text-xs text-muted-foreground">
                            {l.date} {l.quantity !== null ? `· ${l.quantity}` : ''}
                          </span>
                        </div>
                        {l.description && (
                          <p className="mt-1 text-xs text-muted-foreground">{l.description}</p>
                        )}
                      </div>
                    ))}
                  </div>
                  <div className="flex justify-end">
                    <Button
                      size="sm"
                      onClick={() => {
                        setActivityFilter(infoModal.name);
                        setInfoModal(null);
                      }}
                    >
                      {t('filterByThis')}
                    </Button>
                  </div>
                </>
              );
            })()}
          </div>
        )}

        {infoModal?.kind === 'entry' && (
          <div className="space-y-3 text-sm">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-lg border border-border p-3">
                <p className="text-xs text-muted-foreground">{t('date')}</p>
                <p className="mt-1 font-mono font-medium">{infoModal.entry.date}</p>
              </div>
              <div className="rounded-lg border border-border p-3">
                <p className="text-xs text-muted-foreground">{t('person')}</p>
                <p className="mt-1 font-medium">{nameOf(infoModal.entry.user_id)}</p>
              </div>
              <div className="rounded-lg border border-border p-3">
                <p className="text-xs text-muted-foreground">{t('quantity')}</p>
                <p className="mt-1 font-mono font-medium">
                  {infoModal.entry.quantity !== null
                    ? infoModal.entry.quantity.toLocaleString()
                    : '—'}
                </p>
              </div>
            </div>
            <div className="rounded-lg border border-border bg-muted/30 p-4">
              <p className="text-xs font-medium text-muted-foreground">{t('description')}</p>
              <p className="mt-1 whitespace-pre-wrap text-foreground">
                {infoModal.entry.description || '—'}
              </p>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? t('editEntry') : t('newEntry')}
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('date')}>
              <Input
                type="date"
                required
                value={form.date}
                onChange={(e) => setForm({ ...form, date: e.target.value })}
              />
            </Field>
            <Field label={t('quantity')}>
              <Input
                type="number"
                min={0}
                value={form.quantity}
                onChange={(e) => setForm({ ...form, quantity: e.target.value })}
              />
            </Field>
          </div>
          <Field label={t('activityName')}>
            <Input
              required
              value={form.activity_name}
              onChange={(e) => setForm({ ...form, activity_name: e.target.value })}
              placeholder={t('activityExample')}
            />
          </Field>
          <Field label={t('description')}>
            <Textarea
              rows={3}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>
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
        onConfirm={handleDelete}
        busy={busy}
      />
    </div>
  );
}
