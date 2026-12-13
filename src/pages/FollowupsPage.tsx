import React, { useCallback, useEffect, useState } from 'react';
import { MessageSquarePlus, Pencil, Plus, Sparkles, Trash2 } from 'lucide-react';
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
  Textarea,
} from '../components/ui.tsx';
import { apiFetch, formatDateTime, useAppData, useToast } from '../lib/api.tsx';
import { useI18n } from '../lib/i18n.tsx';
import { isValidRole, perms } from '../shared/roles.ts';
import type {
  AiFollowupReview,
  CaseCategory,
  CaseNote,
  CaseOutcome,
  Student,
  StudentCase,
} from '../shared/types.ts';

interface FollowupsPayload {
  cases: StudentCase[];
  notes: CaseNote[];
  reviews: AiFollowupReview[];
  students: Student[];
}

export function FollowupsPage() {
  const { role } = useParams<{ role: string }>();
  const { t, lang } = useI18n();
  const { data: appData, nameOf } = useAppData();
  const toast = useToast();

  const activeRole = isValidRole(role) ? role : 'supervisor';
  const canCreate = perms.registerStudentCases(activeRole);
  const canDelete = perms.deleteStudentCases(activeRole);
  const canRunAi = perms.runFollowupPriority(activeRole);

  const [data, setData] = useState<FollowupsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);

  const [caseModal, setCaseModal] = useState(false);
  const [editing, setEditing] = useState<StudentCase | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<StudentCase | null>(null);
  const [form, setForm] = useState({
    student_id: '',
    student_name: '',
    group_id: '',
    category: 'needs_help' as CaseCategory,
    details: '',
    outcome: 'case_open' as CaseOutcome,
  });

  const [notesCase, setNotesCase] = useState<StudentCase | null>(null);
  const [noteForm, setNoteForm] = useState({
    contact_method: 'call' as CaseNote['contact_method'],
    note: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<FollowupsPayload>('/api/followups', { role: activeRole });
      setData(res);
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
      student_id: '',
      student_name: '',
      group_id: appData?.groups[0]?.id ?? '',
      category: 'needs_help',
      details: '',
      outcome: 'case_open',
    });
    setCaseModal(true);
  }

  function openEdit(c: StudentCase) {
    setEditing(c);
    setForm({
      student_id: c.student_id ?? '',
      student_name: c.student_name,
      group_id: c.group_id ?? '',
      category: c.category,
      details: c.details,
      outcome: c.outcome,
    });
    setCaseModal(true);
  }

  async function handleSaveCase(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      if (editing) {
        await apiFetch(`/api/followups/${editing.id}`, {
          method: 'PATCH',
          role: activeRole,
          body: JSON.stringify({
            group_id: form.group_id || null,
            category: form.category,
            details: form.details,
            outcome: form.outcome,
          }),
        });
      } else {
        await apiFetch('/api/followups', {
          method: 'POST',
          role: activeRole,
          body: JSON.stringify(form),
        });
      }
      toast.success(t('saved'));
      setCaseModal(false);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteCase() {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await apiFetch(`/api/followups/${deleteTarget.id}`, {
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

  async function handleAddNote(e: React.FormEvent) {
    e.preventDefault();
    if (!notesCase) return;
    setBusy(true);
    try {
      await apiFetch(`/api/followups/${notesCase.id}/notes`, {
        method: 'POST',
        role: activeRole,
        body: JSON.stringify(noteForm),
      });
      toast.success(t('saved'));
      setNoteForm({ contact_method: 'call', note: '' });
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleRunAiPriority() {
    setAiBusy(true);
    try {
      await apiFetch('/api/followups/ai-priority', {
        method: 'POST',
        role: activeRole,
        body: JSON.stringify({ lang }),
      });
      toast.success(t('saved'));
      await load();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === 'NO_OPEN_CASES') toast.error(t('noOpenCases'));
      else if (msg === 'AI_CREDITS') toast.error(t('aiCreditsError'));
      else if (msg === 'AI_BUSY') toast.error(t('aiBusyError'));
      else toast.error(msg);
    } finally {
      setAiBusy(false);
    }
  }

  const groupName = (id?: string | null) =>
    appData?.groups.find((g) => g.id === id)?.name ?? '—';

  const sub = canRunAi
    ? t('followupsSubSupervisor')
    : canCreate
    ? t('followupsSub')
    : t('readOnlyAllCases');

  const activeNotes = notesCase
    ? (data?.notes ?? []).filter((n) => n.case_id === notesCase.id)
    : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('followups')}
        sub={sub}
        actions={
          <>
            {canRunAi && (
              <Button variant="secondary" onClick={handleRunAiPriority} disabled={aiBusy}>
                <Sparkles className="size-4" />
                {aiBusy ? t('running') : t('runPriority')}
              </Button>
            )}
            {canCreate && (
              <Button onClick={openNew}>
                <Plus className="size-4" />
                {t('registerStudent')}
              </Button>
            )}
          </>
        }
      />

      {canRunAi && (
        <Card className="bg-muted/35">
          <p className="text-xs font-semibold text-foreground">{t('aiPriority')}</p>
          <p className="mt-1 text-xs text-muted-foreground">{t('aiPrioritySub')}</p>
        </Card>
      )}

      <Card>
        {loading || !data ? (
          <EmptyState message="…" />
        ) : (
          <DataTable
            rows={data.cases}
            cols={[
              {
                key: 'student',
                label: t('student'),
                value: (c) => c.student_name,
                render: (c) => (
                  <button
                    type="button"
                    onClick={() => {
                      setNotesCase(c);
                      setNoteForm({ contact_method: 'call', note: '' });
                    }}
                    className="text-left group"
                  >
                    <p className="font-medium text-primary group-hover:underline">{c.student_name}</p>
                    <p className="text-xs text-muted-foreground">{groupName(c.group_id)}</p>
                  </button>
                ),
              },
              { key: 'cat', label: t('category'), value: (c) => t(c.category) },
              {
                key: 'priority',
                label: t('priority'),
                value: (c) => (c.priority ? t(`prio_${c.priority}`) : t('notReviewed')),
                render: (c) =>
                  c.priority ? (
                    <StatusTag status={c.priority} label={t(`prio_${c.priority}`)} />
                  ) : (
                    <span className="text-xs text-muted-foreground">{t('notReviewed')}</span>
                  ),
              },
              {
                key: 'outcome',
                label: t('outcome'),
                value: (c) => t(c.outcome),
                render: (c) => <StatusTag status={c.outcome} />,
              },
              {
                key: 'next',
                label: t('nextAction'),
                value: (c) => c.next_action || c.details,
              },
              {
                key: 'actions',
                label: t('actions'),
                value: () => '',
                render: (c) => (
                  <div className="flex items-center gap-1">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setNotesCase(c);
                        setNoteForm({ contact_method: 'call', note: '' });
                      }}
                    >
                      <MessageSquarePlus className="size-3.5" />
                      {data.notes.filter((n) => n.case_id === c.id).length}
                    </Button>
                    {canCreate && (
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={t('edit')}
                        onClick={() => openEdit(c)}
                      >
                        <Pencil className="size-3.5" />
                      </Button>
                    )}
                    {canDelete && (
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={t('delete')}
                        onClick={() => setDeleteTarget(c)}
                      >
                        <Trash2 className="size-3.5 text-destructive" />
                      </Button>
                    )}
                  </div>
                ),
              },
            ]}
          />
        )}
      </Card>

      {data && data.reviews.length > 0 && (
        <div>
          <h2 className="mb-3 text-sm font-semibold text-muted-foreground">{t('reviewHistory')}</h2>
          <div className="space-y-3">
            {data.reviews.map((rev) => (
              <Card key={rev.id}>
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>{t('casesReviewed', { n: rev.cases_count })}</span>
                  <span className="font-mono">{formatDateTime(rev.created_at)}</span>
                </div>
                <p className="mt-2 text-sm text-foreground">{rev.summary}</p>
              </Card>
            ))}
          </div>
        </div>
      )}

      <Modal
        open={caseModal}
        onClose={() => setCaseModal(false)}
        title={editing ? t('editCase') : t('registerStudent')}
      >
        <form onSubmit={handleSaveCase} className="space-y-4">
          {!editing && (
            <>
              <Field label={t('student')}>
                <Select
                  value={form.student_id}
                  onChange={(e) => {
                    const st = data?.students.find((s) => s.id === e.target.value);
                    setForm({
                      ...form,
                      student_id: e.target.value,
                      student_name: st?.full_name ?? form.student_name,
                      group_id: st?.group_id ?? form.group_id,
                    });
                  }}
                >
                  <option value="">{t('notInSystem')}</option>
                  {(data?.students ?? []).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.full_name}
                    </option>
                  ))}
                </Select>
              </Field>
              {!form.student_id && (
                <Field label={t('fullName')}>
                  <Input
                    required
                    value={form.student_name}
                    onChange={(e) => setForm({ ...form, student_name: e.target.value })}
                  />
                </Field>
              )}
            </>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('group')}>
              <Select
                value={form.group_id}
                onChange={(e) => setForm({ ...form, group_id: e.target.value })}
              >
                <option value="">{t('none')}</option>
                {(appData?.groups ?? []).map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('category')}>
              <Select
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value as CaseCategory })}
              >
                <option value="dropout">{t('dropout')}</option>
                <option value="returning">{t('returning')}</option>
                <option value="needs_help">{t('needs_help')}</option>
              </Select>
            </Field>
          </div>

          <Field label={t('outcome')}>
            <Select
              value={form.outcome}
              onChange={(e) => setForm({ ...form, outcome: e.target.value as CaseOutcome })}
            >
              <option value="case_open">{t('case_open')}</option>
              <option value="case_in_progress">{t('case_in_progress')}</option>
              <option value="case_resolved">{t('case_resolved')}</option>
            </Select>
          </Field>

          <Field label={t('details')}>
            <Textarea
              rows={3}
              required
              value={form.details}
              onChange={(e) => setForm({ ...form, details: e.target.value })}
            />
          </Field>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setCaseModal(false)}>
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={busy}>
              {t('save')}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(notesCase)}
        onClose={() => setNotesCase(null)}
        title={`${t('caseNotes')} — ${notesCase?.student_name ?? ''}`}
        maxWidth="max-w-xl"
      >
        {notesCase && (
          <div className="space-y-4">
            <p className="rounded-lg bg-muted/40 p-3 text-sm text-foreground">
              {notesCase.details}
            </p>

            {canCreate && (
              <form onSubmit={handleAddNote} className="space-y-3 border-b border-border pb-4">
                <Field label={t('contactMethod')}>
                  <Select
                    value={noteForm.contact_method}
                    onChange={(e) =>
                      setNoteForm({
                        ...noteForm,
                        contact_method: e.target.value as CaseNote['contact_method'],
                      })
                    }
                  >
                    {(['call', 'visit', 'message', 'meeting', 'other'] as const).map((m) => (
                      <option key={m} value={m}>
                        {t(`cm_${m}`)}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label={t('note')}>
                  <Textarea
                    rows={2}
                    required
                    value={noteForm.note}
                    onChange={(e) => setNoteForm({ ...noteForm, note: e.target.value })}
                  />
                </Field>
                <div className="flex justify-end">
                  <Button type="submit" size="sm" disabled={busy}>
                    {t('addNote')}
                  </Button>
                </div>
              </form>
            )}

            <div className="space-y-2">
              {activeNotes.length === 0 ? (
                <EmptyState message={t('noNotes')} />
              ) : (
                activeNotes.map((n) => (
                  <div
                    key={n.id}
                    className="rounded-lg border border-border bg-card p-3 text-sm"
                  >
                    <div className="flex items-center justify-between text-xs text-muted-foreground">
                      <span>
                        {nameOf(n.author_id)} · {t(`cm_${n.contact_method}`)}
                      </span>
                      <span className="font-mono">{formatDateTime(n.created_at)}</span>
                    </div>
                    <p className="mt-1 text-foreground">{n.note}</p>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </Modal>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title={t('confirmDelete')}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDeleteCase}
        busy={busy}
      />
    </div>
  );
}
