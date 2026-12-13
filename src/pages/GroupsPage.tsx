import React, { useCallback, useEffect, useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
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
  StatusTag,
} from '../components/ui.tsx';
import { apiFetch, useAppData, useToast } from '../lib/api.tsx';
import { useI18n } from '../lib/i18n.tsx';
import { isValidRole } from '../shared/roles.ts';
import type { LeaveReason, Student, StudentGroup } from '../shared/types.ts';

export function GroupsPage() {
  const { role } = useParams<{ role: string }>();
  const { t } = useI18n();
  const { data: appData, nameOf, refresh } = useAppData();
  const toast = useToast();

  const activeRole = isValidRole(role) ? role : 'admin';

  const [groups, setGroups] = useState<StudentGroup[]>([]);
  const [reasons, setReasons] = useState<LeaveReason[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [groupModal, setGroupModal] = useState(false);
  const [editingGroup, setEditingGroup] = useState<StudentGroup | null>(null);
  const [groupForm, setGroupForm] = useState({ name: '', supervisor_id: '', ustaz_id: '' });
  const [deleteGroupTarget, setDeleteGroupTarget] = useState<StudentGroup | null>(null);

  const [reasonModal, setReasonModal] = useState(false);
  const [editingReason, setEditingReason] = useState<LeaveReason | null>(null);
  const [reasonForm, setReasonForm] = useState({ name_en: '', name_am: '', counts_penalty: false });
  const [deleteReasonTarget, setDeleteReasonTarget] = useState<LeaveReason | null>(null);
  const [detailGroup, setDetailGroup] = useState<StudentGroup | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{
        groups: StudentGroup[];
        leaveReasons: LeaveReason[];
        students: Student[];
      }>('/api/groups', { role: activeRole });
      setGroups(res.groups);
      setReasons(res.leaveReasons);
      setStudents(res.students);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [activeRole, toast]);

  useEffect(() => {
    load();
  }, [load]);

  const supervisors = (appData?.people ?? []).filter((p) => p.roles.includes('supervisor'));
  const ustazes = (appData?.people ?? []).filter((p) => p.roles.includes('ustaz'));

  async function saveGroup(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      if (editingGroup) {
        await apiFetch(`/api/groups/${editingGroup.id}`, {
          method: 'PATCH',
          role: activeRole,
          body: JSON.stringify(groupForm),
        });
      } else {
        await apiFetch('/api/groups', {
          method: 'POST',
          role: activeRole,
          body: JSON.stringify(groupForm),
        });
      }
      toast.success(t('saved'));
      setGroupModal(false);
      await load();
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function confirmDeleteGroup() {
    if (!deleteGroupTarget) return;
    setBusy(true);
    try {
      await apiFetch(`/api/groups/${deleteGroupTarget.id}`, {
        method: 'DELETE',
        role: activeRole,
      });
      toast.success(t('deleted'));
      setDeleteGroupTarget(null);
      await load();
      await refresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      toast.error(msg === 'GROUP_HAS_STUDENTS' ? t('groupHasStudents') : msg);
      setDeleteGroupTarget(null);
    } finally {
      setBusy(false);
    }
  }

  async function saveReason(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      if (editingReason) {
        await apiFetch(`/api/leave-reasons/${editingReason.id}`, {
          method: 'PATCH',
          role: activeRole,
          body: JSON.stringify(reasonForm),
        });
      } else {
        await apiFetch('/api/leave-reasons', {
          method: 'POST',
          role: activeRole,
          body: JSON.stringify(reasonForm),
        });
      }
      toast.success(t('saved'));
      setReasonModal(false);
      await load();
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function confirmDeleteReason() {
    if (!deleteReasonTarget) return;
    setBusy(true);
    try {
      await apiFetch(`/api/leave-reasons/${deleteReasonTarget.id}`, {
        method: 'DELETE',
        role: activeRole,
      });
      toast.success(t('deleted'));
      setDeleteReasonTarget(null);
      await load();
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-8">
      <div>
        <PageHeader
          title={t('groups')}
          sub={t('groupsSub')}
          actions={
            <Button
              onClick={() => {
                setEditingGroup(null);
                setGroupForm({ name: '', supervisor_id: '', ustaz_id: '' });
                setGroupModal(true);
              }}
            >
              <Plus className="size-4" />
              {t('newGroup')}
            </Button>
          }
        />

        <Card>
          {loading ? (
            <EmptyState message="…" />
          ) : (
            <DataTable
              rows={groups}
              cols={[
                {
                  key: 'name',
                  label: t('name'),
                  value: (g) => g.name,
                  render: (g) => (
                    <button
                      type="button"
                      onClick={() => setDetailGroup(g)}
                      className="font-medium text-primary hover:underline text-left"
                    >
                      {g.name}
                    </button>
                  ),
                },
                {
                  key: 'sup',
                  label: t('supervisor'),
                  value: (g) => nameOf(g.supervisor_id),
                },
                { key: 'ustaz', label: t('ustaz'), value: (g) => nameOf(g.ustaz_id) },
                {
                  key: 'count',
                  label: t('studentCount'),
                  numeric: true,
                  value: (g) => students.filter((s) => s.group_id === g.id).length,
                  render: (g) => (
                    <button
                      type="button"
                      onClick={() => setDetailGroup(g)}
                      className="font-mono font-semibold text-primary hover:underline tabular-nums"
                    >
                      {students.filter((s) => s.group_id === g.id).length}
                    </button>
                  ),
                },
                {
                  key: 'actions',
                  label: t('actions'),
                  value: () => '',
                  render: (g) => (
                    <div className="flex items-center gap-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={t('edit')}
                        onClick={() => {
                          setEditingGroup(g);
                          setGroupForm({
                            name: g.name,
                            supervisor_id: g.supervisor_id ?? '',
                            ustaz_id: g.ustaz_id ?? '',
                          });
                          setGroupModal(true);
                        }}
                      >
                        <Pencil className="size-3.5" />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={t('delete')}
                        onClick={() => setDeleteGroupTarget(g)}
                      >
                        <Trash2 className="size-3.5 text-destructive" />
                      </Button>
                    </div>
                  ),
                },
              ]}
            />
          )}
        </Card>
      </div>

      <div>
        <div className="mb-4 flex items-center justify-between gap-4">
          <h2 className="text-xl font-semibold text-foreground">{t('leaveReasons')}</h2>
          <Button
            variant="outline"
            onClick={() => {
              setEditingReason(null);
              setReasonForm({ name_en: '', name_am: '', counts_penalty: false });
              setReasonModal(true);
            }}
          >
            <Plus className="size-4" />
            {t('newReason')}
          </Button>
        </div>

        <Card>
          <DataTable
            rows={reasons}
            searchable={false}
            cols={[
              { key: 'en', label: t('nameEn'), value: (r) => r.name_en },
              { key: 'am', label: t('nameAm'), value: (r) => r.name_am },
              {
                key: 'penalty',
                label: t('countsPenalty'),
                value: (r) => (r.counts_penalty ? t('yes') : t('no')),
                render: (r) => (
                  <StatusTag
                    status={r.counts_penalty ? 'left' : 'draft'}
                    label={r.counts_penalty ? t('yes') : t('no')}
                  />
                ),
              },
              {
                key: 'actions',
                label: t('actions'),
                value: () => '',
                render: (r) => (
                  <div className="flex items-center gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={t('edit')}
                      onClick={() => {
                        setEditingReason(r);
                        setReasonForm({
                          name_en: r.name_en,
                          name_am: r.name_am,
                          counts_penalty: r.counts_penalty,
                        });
                        setReasonModal(true);
                      }}
                    >
                      <Pencil className="size-3.5" />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={t('delete')}
                      onClick={() => setDeleteReasonTarget(r)}
                    >
                      <Trash2 className="size-3.5 text-destructive" />
                    </Button>
                  </div>
                ),
              },
            ]}
          />
        </Card>
      </div>

      <Modal
        open={groupModal}
        onClose={() => setGroupModal(false)}
        title={editingGroup ? t('editGroup') : t('newGroup')}
      >
        <form onSubmit={saveGroup} className="space-y-4">
          <Field label={t('name')}>
            <Input
              required
              value={groupForm.name}
              onChange={(e) => setGroupForm({ ...groupForm, name: e.target.value })}
            />
          </Field>
          <Field label={t('supervisor')}>
            <Select
              value={groupForm.supervisor_id}
              onChange={(e) => setGroupForm({ ...groupForm, supervisor_id: e.target.value })}
            >
              <option value="">{t('none')}</option>
              {supervisors.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.full_name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('ustaz')}>
            <Select
              value={groupForm.ustaz_id}
              onChange={(e) => setGroupForm({ ...groupForm, ustaz_id: e.target.value })}
            >
              <option value="">{t('none')}</option>
              {ustazes.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.full_name}
                </option>
              ))}
            </Select>
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setGroupModal(false)}>
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={busy}>
              {t('save')}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={reasonModal}
        onClose={() => setReasonModal(false)}
        title={editingReason ? t('editReason') : t('newReason')}
      >
        <form onSubmit={saveReason} className="space-y-4">
          <Field label={t('nameEn')}>
            <Input
              required
              value={reasonForm.name_en}
              onChange={(e) => setReasonForm({ ...reasonForm, name_en: e.target.value })}
            />
          </Field>
          <Field label={t('nameAm')}>
            <Input
              required
              value={reasonForm.name_am}
              onChange={(e) => setReasonForm({ ...reasonForm, name_am: e.target.value })}
            />
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={reasonForm.counts_penalty}
              onChange={(e) => setReasonForm({ ...reasonForm, counts_penalty: e.target.checked })}
            />
            {t('countsPenalty')}
          </label>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setReasonModal(false)}>
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={busy}>
              {t('save')}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmModal
        open={Boolean(deleteGroupTarget)}
        title={t('confirmDelete')}
        onCancel={() => setDeleteGroupTarget(null)}
        onConfirm={confirmDeleteGroup}
        busy={busy}
      />

      <ConfirmModal
        open={Boolean(deleteReasonTarget)}
        title={t('confirmDelete')}
        onCancel={() => setDeleteReasonTarget(null)}
        onConfirm={confirmDeleteReason}
        busy={busy}
      />

      <Modal
        open={Boolean(detailGroup)}
        onClose={() => setDetailGroup(null)}
        title={`${t('groupDetails')} — ${detailGroup?.name ?? ''}`}
        maxWidth="max-w-xl"
      >
        {detailGroup && (() => {
          const groupStudents = students.filter((s) => s.group_id === detailGroup.id);
          return (
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-3 text-sm">
                <div className="rounded-lg bg-muted/40 p-3">
                  <p className="text-xs text-muted-foreground">{t('supervisor')}</p>
                  <p className="font-medium text-foreground">{nameOf(detailGroup.supervisor_id)}</p>
                </div>
                <div className="rounded-lg bg-muted/40 p-3">
                  <p className="text-xs text-muted-foreground">{t('ustaz')}</p>
                  <p className="font-medium text-foreground">{nameOf(detailGroup.ustaz_id)}</p>
                </div>
                <div className="rounded-lg bg-muted/40 p-3">
                  <p className="text-xs text-muted-foreground">{t('studentCount')}</p>
                  <p className="font-mono text-lg font-semibold text-foreground tabular-nums">
                    {groupStudents.length}
                  </p>
                </div>
              </div>

              {groupStudents.length === 0 ? (
                <EmptyState />
              ) : (
                <div className="max-h-72 overflow-y-auto rounded-lg border border-border divide-y divide-border">
                  {groupStudents.map((st) => (
                    <div key={st.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm">
                      <div>
                        <p className="font-medium text-foreground">{st.full_name}</p>
                        <p className="text-xs font-mono text-muted-foreground">{st.phone}</p>
                      </div>
                      <StatusTag status={st.status} />
                    </div>
                  ))}
                </div>
              )}

              <div className="flex justify-end">
                <Button onClick={() => setDetailGroup(null)}>{t('close')}</Button>
              </div>
            </div>
          );
        })()}
      </Modal>
    </div>
  );
}
