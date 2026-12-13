import React, { useCallback, useEffect, useState } from 'react';
import { Pencil, Plus, Power, Trash2 } from 'lucide-react';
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
  StatusTag,
  Textarea,
} from '../components/ui.tsx';
import { apiFetch, useAppData, useToast } from '../lib/api.tsx';
import { useI18n } from '../lib/i18n.tsx';
import { isValidRole } from '../shared/roles.ts';
import type { Course, Student } from '../shared/types.ts';

export function CoursesPage() {
  const { role } = useParams<{ role: string }>();
  const { t } = useI18n();
  const { refresh } = useAppData();
  const toast = useToast();

  const activeRole = isValidRole(role) ? role : 'admin';

  const [courses, setCourses] = useState<Course[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Course | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Course | null>(null);
  const [detailCourse, setDetailCourse] = useState<Course | null>(null);
  const [busy, setBusy] = useState(false);

  const [form, setForm] = useState({
    title: '',
    level: 'Foundation',
    description: '',
    monthly_fee_etb: '1500',
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ courses: Course[]; students: Student[] }>('/api/courses', {
        role: activeRole,
      });
      setCourses(res.courses);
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

  function openNew() {
    setEditing(null);
    setForm({ title: '', level: 'Foundation', description: '', monthly_fee_etb: '1500' });
    setModalOpen(true);
  }

  function openEdit(c: Course) {
    setEditing(c);
    setForm({
      title: c.title,
      level: c.level,
      description: c.description,
      monthly_fee_etb: String(c.monthly_fee_etb ?? 1500),
    });
    setModalOpen(true);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const payload = {
        title: form.title,
        level: form.level,
        description: form.description,
        monthly_fee_etb: Math.max(0, Math.round(Number(form.monthly_fee_etb) || 0)),
      };
      if (editing) {
        await apiFetch(`/api/courses/${editing.id}`, {
          method: 'PATCH',
          role: activeRole,
          body: JSON.stringify(payload),
        });
      } else {
        await apiFetch('/api/courses', {
          method: 'POST',
          role: activeRole,
          body: JSON.stringify(payload),
        });
      }
      toast.success(t('saved'));
      setModalOpen(false);
      await load();
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive(c: Course) {
    try {
      await apiFetch(`/api/courses/${c.id}`, {
        method: 'PATCH',
        role: activeRole,
        body: JSON.stringify({ is_active: !c.is_active }),
      });
      toast.success(t('updated'));
      await load();
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await apiFetch(`/api/courses/${deleteTarget.id}`, {
        method: 'DELETE',
        role: activeRole,
      });
      toast.success(t('deleted'));
      setDeleteTarget(null);
      await load();
      await refresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      toast.error(msg === 'COURSE_IN_USE' ? t('courseInUse') : msg);
      setDeleteTarget(null);
    } finally {
      setBusy(false);
    }
  }

  const countForCourse = (id: string) => students.filter((s) => s.course_id === id).length;

  return (
    <div>
      <PageHeader
        title={t('courses')}
        sub={t('coursesSub')}
        actions={
          <Button onClick={openNew}>
            <Plus className="size-4" />
            {t('newCourse')}
          </Button>
        }
      />

      <Card>
        {loading ? (
          <EmptyState message="…" />
        ) : (
          <DataTable
            rows={courses}
            cols={[
              {
                key: 'title',
                label: t('title'),
                value: (r) => r.title,
                render: (r) => (
                  <button
                    type="button"
                    onClick={() => setDetailCourse(r)}
                    className="text-left group"
                  >
                    <p className="font-medium text-primary group-hover:underline">{r.title}</p>
                    {r.description && (
                      <p className="text-xs text-muted-foreground">{r.description}</p>
                    )}
                  </button>
                ),
              },
              { key: 'level', label: t('level'), value: (r) => r.level },
              {
                key: 'monthly_fee_etb',
                label: t('monthlyFeeEtb'),
                numeric: true,
                value: (r) => r.monthly_fee_etb ?? 1500,
                render: (r) => (
                  <span className="font-mono font-semibold text-foreground tabular-nums">
                    {(r.monthly_fee_etb ?? 1500).toLocaleString()} {t('etbCurrency')}
                  </span>
                ),
              },
              {
                key: 'students',
                label: t('studentCount'),
                numeric: true,
                value: (r) => countForCourse(r.id),
                render: (r) => (
                  <button
                    type="button"
                    onClick={() => setDetailCourse(r)}
                    className="font-mono font-semibold text-primary hover:underline tabular-nums"
                  >
                    {countForCourse(r.id)}
                  </button>
                ),
              },
              {
                key: 'status',
                label: t('status'),
                value: (r) => (r.is_active ? t('active') : t('inactiveLabel')),
                render: (r) => <StatusTag status={r.is_active ? 'active' : 'inactiveLabel'} />,
              },
              {
                key: 'actions',
                label: t('actions'),
                value: () => '',
                render: (r) => (
                  <div className="flex items-center gap-1">
                    <Button size="sm" variant="ghost" onClick={() => openEdit(r)} aria-label={t('edit')}>
                      <Pencil className="size-3.5" />
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => toggleActive(r)}>
                      <Power className="size-3.5" />
                      {t(r.is_active ? 'deactivate' : 'activate')}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setDeleteTarget(r)}
                      aria-label={t('delete')}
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

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? t('editCourse') : t('newCourse')}
      >
        <form onSubmit={handleSave} className="space-y-4">
          <Field label={t('title')}>
            <Input
              required
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('level')}>
              <Input
                required
                value={form.level}
                onChange={(e) => setForm({ ...form, level: e.target.value })}
              />
            </Field>
            <Field label={t('monthlyFeeEtb')}>
              <Input
                type="number"
                min={0}
                max={1000000}
                required
                value={form.monthly_fee_etb}
                onChange={(e) => setForm({ ...form, monthly_fee_etb: e.target.value })}
              />
            </Field>
          </div>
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

      <Modal
        open={Boolean(detailCourse)}
        onClose={() => setDetailCourse(null)}
        title={`${t('courseDetails')} — ${detailCourse?.title ?? ''}`}
        maxWidth="max-w-xl"
      >
        {detailCourse && (() => {
          const enrolled = students.filter((s) => s.course_id === detailCourse.id);
          return (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-3 border-b border-border pb-3">
                <div>
                  <h3 className="text-lg font-semibold text-foreground">{detailCourse.title}</h3>
                  <p className="text-xs text-muted-foreground">
                    {t('level')}: {detailCourse.level} ·{' '}
                    <span className="font-mono font-semibold text-primary">
                      {(detailCourse.monthly_fee_etb ?? 1500).toLocaleString()} {t('etbCurrency')}/{t('monthsUnit')}
                    </span>
                  </p>
                </div>
                <StatusTag status={detailCourse.is_active ? 'active' : 'inactiveLabel'} />
              </div>

              {detailCourse.description && (
                <p className="rounded-lg bg-muted/40 p-3 text-sm text-foreground">
                  {detailCourse.description}
                </p>
              )}

              <div>
                <p className="mb-2 text-xs font-semibold text-muted-foreground">
                  {t('students')} ({enrolled.length})
                </p>
                {enrolled.length === 0 ? (
                  <EmptyState />
                ) : (
                  <div className="max-h-72 overflow-y-auto rounded-lg border border-border divide-y divide-border">
                    {enrolled.map((st) => (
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
              </div>

              <div className="flex justify-end">
                <Button onClick={() => setDetailCourse(null)}>{t('close')}</Button>
              </div>
            </div>
          );
        })()}
      </Modal>
    </div>
  );
}
