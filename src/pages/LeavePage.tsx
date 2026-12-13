import React, { useCallback, useEffect, useState } from 'react';
import { Check, Plus, X } from 'lucide-react';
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
  StatusTag,
  Textarea,
} from '../components/ui.tsx';
import { apiFetch, useAppData, useToast } from '../lib/api.tsx';
import { useI18n } from '../lib/i18n.tsx';
import { isValidRole, perms } from '../shared/roles.ts';
import type { LeaveRequest, Student } from '../shared/types.ts';

export function LeavePage() {
  const { role } = useParams<{ role: string }>();
  const { t } = useI18n();
  const { nameOf, refresh } = useAppData();
  const toast = useToast();

  const activeRole = isValidRole(role) ? role : 'supervisor';
  const canRequest = perms.requestStudentLeave(activeRole);
  const canDecide = perms.decideStudentLeave(activeRole);

  const [requests, setRequests] = useState<LeaveRequest[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [eligibleStudents, setEligibleStudents] = useState<Student[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const [form, setForm] = useState({
    student_id: '',
    from_date: new Date().toISOString().slice(0, 10),
    to_date: new Date().toISOString().slice(0, 10),
    reason: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{
        leaveRequests: LeaveRequest[];
        students: Student[];
        eligibleStudents: Student[];
      }>('/api/leave-requests', { role: activeRole });
      setRequests(res.leaveRequests);
      setStudents(res.students);
      setEligibleStudents(res.eligibleStudents);
      if (res.eligibleStudents.length > 0) {
        setForm((prev) =>
          prev.student_id ? prev : { ...prev, student_id: res.eligibleStudents[0].id }
        );
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [activeRole, toast]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleRequest(e: React.FormEvent) {
    e.preventDefault();
    if (form.to_date < form.from_date) {
      toast.error(t('badRange'));
      return;
    }
    setBusy(true);
    try {
      await apiFetch('/api/leave-requests', {
        method: 'POST',
        role: activeRole,
        body: JSON.stringify(form),
      });
      toast.success(t('requestSent'));
      setModalOpen(false);
      setForm((prev) => ({ ...prev, reason: '' }));
      await load();
      await refresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      toast.error(msg === 'BAD_RANGE' ? t('badRange') : msg);
    } finally {
      setBusy(false);
    }
  }

  async function decide(id: string, status: 'approved' | 'rejected') {
    setBusy(true);
    try {
      await apiFetch(`/api/leave-requests/${id}/decide`, {
        method: 'PATCH',
        role: activeRole,
        body: JSON.stringify({ status }),
      });
      toast.success(t('updated'));
      await load();
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const studentName = (id: string) => students.find((s) => s.id === id)?.full_name ?? '—';

  return (
    <div>
      <PageHeader
        title={t('leave')}
        sub={canDecide ? t('leaveSubAdmin') : t('leaveSubSupervisor')}
        actions={
          canRequest ? (
            <Button
              onClick={() => setModalOpen(true)}
              disabled={eligibleStudents.length === 0}
            >
              <Plus className="size-4" />
              {t('newLeave')}
            </Button>
          ) : undefined
        }
      />

      {canRequest && eligibleStudents.length === 0 && !loading && (
        <p className="mb-4 text-sm text-muted-foreground">{t('noStudentsToPick')}</p>
      )}

      <Card>
        {loading ? (
          <EmptyState message="…" />
        ) : (
          <DataTable
            rows={requests}
            cols={[
              { key: 'student', label: t('student'), value: (r) => studentName(r.student_id) },
              { key: 'from', label: t('from'), value: (r) => r.from_date },
              { key: 'to', label: t('to'), value: (r) => r.to_date },
              { key: 'reason', label: t('reason'), value: (r) => r.reason },
              {
                key: 'reqBy',
                label: t('requestedBy'),
                value: (r) => nameOf(r.requested_by),
              },
              {
                key: 'status',
                label: t('status'),
                value: (r) => r.status,
                render: (r) => <StatusTag status={r.status} />,
              },
              ...(canDecide
                ? [
                    {
                      key: 'actions',
                      label: t('actions'),
                      value: () => '',
                      render: (r: LeaveRequest) =>
                        r.status === 'pending' ? (
                          <div className="flex items-center gap-1">
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={busy}
                              onClick={() => decide(r.id, 'approved')}
                            >
                              <Check className="size-3.5" />
                              {t('approve')}
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={busy}
                              onClick={() => decide(r.id, 'rejected')}
                            >
                              <X className="size-3.5 text-destructive" />
                              {t('reject')}
                            </Button>
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground">
                            {r.decided_by ? nameOf(r.decided_by) : ''}
                          </span>
                        ),
                    },
                  ]
                : []),
            ]}
          />
        )}
      </Card>

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={t('newLeave')}>
        <form onSubmit={handleRequest} className="space-y-4">
          <Field label={t('student')}>
            <Select
              required
              value={form.student_id}
              onChange={(e) => setForm({ ...form, student_id: e.target.value })}
            >
              {eligibleStudents.map((st) => (
                <option key={st.id} value={st.id}>
                  {st.full_name}
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('from')}>
              <Input
                type="date"
                required
                value={form.from_date}
                onChange={(e) => setForm({ ...form, from_date: e.target.value })}
              />
            </Field>
            <Field label={t('to')}>
              <Input
                type="date"
                required
                value={form.to_date}
                onChange={(e) => setForm({ ...form, to_date: e.target.value })}
              />
            </Field>
          </div>
          <Field label={t('reason')}>
            <Textarea
              rows={3}
              required
              value={form.reason}
              onChange={(e) => setForm({ ...form, reason: e.target.value })}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={busy}>
              {t('sendRequest')}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
