import React, { useCallback, useEffect, useState } from 'react';
import { Copy, ExternalLink, ListChecks, Pencil, Plus, Trash2, Upload } from 'lucide-react';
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
  StatusTag,
  Textarea,
} from '../components/ui.tsx';
import { apiFetch, useAppData, useToast } from '../lib/api.tsx';
import { useI18n } from '../lib/i18n.tsx';
import { isValidRole, perms } from '../shared/roles.ts';
import type { Course, Exam, ExamResult, Student, StudentGroup } from '../shared/types.ts';

interface ExamsPayload {
  exams: Exam[];
  results: ExamResult[];
  students: Student[];
  groups: StudentGroup[];
  courses: Course[];
}

export function ExamsPage() {
  const { role } = useParams<{ role: string }>();
  const { t } = useI18n();
  const { refresh } = useAppData();
  const toast = useToast();

  const activeRole = isValidRole(role) ? role : 'admin';
  const canManage = perms.manageExams(activeRole);

  const [data, setData] = useState<ExamsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  // Exam create/edit modal
  const [examModal, setExamModal] = useState(false);
  const [editingExam, setEditingExam] = useState<Exam | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Exam | null>(null);
  const [examForm, setExamForm] = useState({
    title: '',
    course_id: '',
    total_points: '100',
    pass_mark: '50',
    instructions: '',
    form_link: '',
    assigned_group_ids: [] as string[],
    assigned_course_ids: [] as string[],
  });

  // Results modal
  const [resultsExam, setResultsExam] = useState<Exam | null>(null);
  const [scoreDrafts, setScoreDrafts] = useState<Record<string, string>>({});
  const [csvPaste, setCsvPaste] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<ExamsPayload>('/api/exams', { role: activeRole });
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

  function openNewExam() {
    setEditingExam(null);
    setExamForm({
      title: '',
      course_id: data?.courses[0]?.id ?? '',
      total_points: '100',
      pass_mark: '50',
      instructions: '',
      form_link: '',
      assigned_group_ids: [],
      assigned_course_ids: [],
    });
    setExamModal(true);
  }

  function openEditExam(ex: Exam) {
    setEditingExam(ex);
    setExamForm({
      title: ex.title,
      course_id: ex.course_id,
      total_points: String(ex.total_points),
      pass_mark: String(ex.pass_mark),
      instructions: ex.instructions,
      form_link: ex.form_link,
      assigned_group_ids: [...ex.assigned_group_ids],
      assigned_course_ids: [...ex.assigned_course_ids],
    });
    setExamModal(true);
  }

  async function handleSaveExam(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const payload = {
        ...examForm,
        total_points: Number(examForm.total_points),
        pass_mark: Number(examForm.pass_mark),
      };
      if (editingExam) {
        await apiFetch(`/api/exams/${editingExam.id}`, {
          method: 'PATCH',
          role: activeRole,
          body: JSON.stringify(payload),
        });
      } else {
        await apiFetch('/api/exams', {
          method: 'POST',
          role: activeRole,
          body: JSON.stringify(payload),
        });
      }
      toast.success(t('saved'));
      setExamModal(false);
      await load();
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteExam() {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await apiFetch(`/api/exams/${deleteTarget.id}`, {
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

  function getRecipients(ex: Exam): Student[] {
    if (!data) return [];
    return data.students.filter(
      (s) =>
        s.status === 'approved' &&
        ((s.group_id && ex.assigned_group_ids.includes(s.group_id)) ||
          (s.course_id && ex.assigned_course_ids.includes(s.course_id)))
    );
  }

  function openResults(ex: Exam) {
    setResultsExam(ex);
    setCsvPaste('');
    const drafts: Record<string, string> = {};
    const existing = data?.results.filter((r) => r.exam_id === ex.id) ?? [];
    for (const r of existing) {
      drafts[r.student_id] = String(r.score);
    }
    setScoreDrafts(drafts);
  }

  async function handleSaveResults() {
    if (!resultsExam) return;
    setBusy(true);
    try {
      const entries = Object.entries(scoreDrafts)
        .filter(([, val]) => val.trim() !== '' && !Number.isNaN(Number(val)))
        .map(([student_id, val]) => ({ student_id, score: Number(val) }));
      await apiFetch(`/api/exams/${resultsExam.id}/results`, {
        method: 'POST',
        role: activeRole,
        body: JSON.stringify({ entries }),
      });
      toast.success(t('saved'));
      await load();
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleImportCsv() {
    if (!resultsExam || !csvPaste.trim()) return;
    setBusy(true);
    try {
      const res = await apiFetch<{ imported: number; results: ExamResult[] }>(
        `/api/exams/${resultsExam.id}/import-results`,
        {
          method: 'POST',
          role: activeRole,
          body: JSON.stringify({ text: csvPaste }),
        }
      );
      toast.success(t('importedCount', { n: res.imported }));
      const nextDrafts = { ...scoreDrafts };
      for (const r of res.results) {
        nextDrafts[r.student_id] = String(r.score);
      }
      setScoreDrafts(nextDrafts);
      setCsvPaste('');
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const courseTitle = (id: string) => data?.courses.find((c) => c.id === id)?.title ?? '—';
  const groupName = (id: string) => data?.groups.find((g) => g.id === id)?.name ?? '—';

  const statsForExam = (ex: Exam) => {
    const scores = (data?.results ?? [])
      .filter((r) => r.exam_id === ex.id)
      .map((r) => r.score);
    if (scores.length === 0) return { avg: '—', high: '—', low: '—', passed: 0, count: 0 };
    const avg = (scores.reduce((s, x) => s + x, 0) / scores.length).toFixed(1);
    const high = Math.max(...scores);
    const low = Math.min(...scores);
    const passed = scores.filter((s) => s >= ex.pass_mark).length;
    return { avg, high, low, passed, count: scores.length };
  };

  return (
    <div>
      <PageHeader
        title={t('exams')}
        sub={canManage ? t('examsSub') : t('examsSubUstaz')}
        actions={
          canManage ? (
            <Button onClick={openNewExam}>
              <Plus className="size-4" />
              {t('newExam')}
            </Button>
          ) : undefined
        }
      />

      {loading || !data ? (
        <Card>
          <EmptyState message="…" />
        </Card>
      ) : (
        <div className="space-y-4">
          <p className="text-xs text-muted-foreground">{t('googleNote')}</p>
          <Card>
            <DataTable
              rows={data.exams}
              cols={[
                {
                  key: 'title',
                  label: t('title'),
                  value: (ex) => ex.title,
                  render: (ex) => (
                    <button
                      type="button"
                      onClick={() => openResults(ex)}
                      className="text-left group"
                    >
                      <p className="font-medium text-primary group-hover:underline">{ex.title}</p>
                      <p className="text-xs text-muted-foreground">{courseTitle(ex.course_id)}</p>
                    </button>
                  ),
                },
                {
                  key: 'assigned',
                  label: t('assignedTo'),
                  value: (ex) =>
                    [
                      ...ex.assigned_group_ids.map(groupName),
                      ...ex.assigned_course_ids.map(courseTitle),
                    ].join(', ') || t('none'),
                },
                {
                  key: 'points',
                  label: `${t('totalPoints')} / ${t('passMark')}`,
                  numeric: true,
                  value: (ex) => ex.total_points,
                  render: (ex) => `${ex.total_points} / ${ex.pass_mark}`,
                },
                {
                  key: 'stats',
                  label: t('average'),
                  numeric: true,
                  value: (ex) => statsForExam(ex).avg,
                  render: (ex) => {
                    const st = statsForExam(ex);
                    return (
                      <button
                        type="button"
                        onClick={() => openResults(ex)}
                        className="font-mono font-medium text-primary hover:underline tabular-nums"
                      >
                        {st.count > 0 ? `${st.avg} (${st.passed}/${st.count})` : '—'}
                      </button>
                    );
                  },
                },
                {
                  key: 'actions',
                  label: t('actions'),
                  value: () => '',
                  render: (ex) => (
                    <div className="flex flex-wrap items-center gap-1">
                      <Button size="sm" variant="secondary" onClick={() => openResults(ex)}>
                        <ListChecks className="size-3.5" />
                        {t('results')}
                      </Button>
                      {ex.form_link && (
                        <>
                          <a
                            href={ex.form_link}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex h-9 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-foreground hover:bg-muted"
                          >
                            <ExternalLink className="size-3.5" />
                          </a>
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={t('copyLink')}
                            onClick={() => {
                              navigator.clipboard?.writeText(ex.form_link);
                              toast.success(t('copied'));
                            }}
                          >
                            <Copy className="size-3.5" />
                          </Button>
                        </>
                      )}
                      {canManage && (
                        <>
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={t('edit')}
                            onClick={() => openEditExam(ex)}
                          >
                            <Pencil className="size-3.5" />
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={t('delete')}
                            onClick={() => setDeleteTarget(ex)}
                          >
                            <Trash2 className="size-3.5 text-destructive" />
                          </Button>
                        </>
                      )}
                    </div>
                  ),
                },
              ]}
            />
          </Card>
        </div>
      )}

      {/* Create/Edit Exam Modal */}
      <Modal
        open={examModal}
        onClose={() => setExamModal(false)}
        title={editingExam ? t('editExam') : t('newExam')}
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleSaveExam} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('title')}>
              <Input
                required
                value={examForm.title}
                onChange={(e) => setExamForm({ ...examForm, title: e.target.value })}
              />
            </Field>
            <Field label={t('course')}>
              <Select
                required
                value={examForm.course_id}
                onChange={(e) => setExamForm({ ...examForm, course_id: e.target.value })}
              >
                {(data?.courses ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('totalPoints')}>
              <Input
                type="number"
                min={1}
                required
                value={examForm.total_points}
                onChange={(e) => setExamForm({ ...examForm, total_points: e.target.value })}
              />
            </Field>
            <Field label={t('passMark')}>
              <Input
                type="number"
                min={0}
                required
                value={examForm.pass_mark}
                onChange={(e) => setExamForm({ ...examForm, pass_mark: e.target.value })}
              />
            </Field>
          </div>

          <Field label={t('formLink')}>
            <Input
              type="url"
              placeholder="https://docs.google.com/forms/..."
              value={examForm.form_link}
              onChange={(e) => setExamForm({ ...examForm, form_link: e.target.value })}
            />
          </Field>

          <Field label={t('instructions')}>
            <Textarea
              rows={3}
              value={examForm.instructions}
              onChange={(e) => setExamForm({ ...examForm, instructions: e.target.value })}
            />
          </Field>

          <div className="grid gap-4 border-t border-border pt-4 sm:grid-cols-2">
            <div>
              <p className="mb-2 text-xs font-semibold text-muted-foreground">{t('group')}</p>
              <div className="space-y-1.5">
                {(data?.groups ?? []).map((g) => (
                  <label key={g.id} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={examForm.assigned_group_ids.includes(g.id)}
                      onChange={(e) => {
                        const next = e.target.checked
                          ? [...examForm.assigned_group_ids, g.id]
                          : examForm.assigned_group_ids.filter((id) => id !== g.id);
                        setExamForm({ ...examForm, assigned_group_ids: next });
                      }}
                    />
                    {g.name}
                  </label>
                ))}
              </div>
            </div>
            <div>
              <p className="mb-2 text-xs font-semibold text-muted-foreground">{t('course')}</p>
              <div className="space-y-1.5">
                {(data?.courses ?? []).map((c) => (
                  <label key={c.id} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={examForm.assigned_course_ids.includes(c.id)}
                      onChange={(e) => {
                        const next = e.target.checked
                          ? [...examForm.assigned_course_ids, c.id]
                          : examForm.assigned_course_ids.filter((id) => id !== c.id);
                        setExamForm({ ...examForm, assigned_course_ids: next });
                      }}
                    />
                    {c.title}
                  </label>
                ))}
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setExamModal(false)}>
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={busy}>
              {t('save')}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Results & Stats Modal */}
      <Modal
        open={Boolean(resultsExam)}
        onClose={() => setResultsExam(null)}
        title={`${t('results')} — ${resultsExam?.title ?? ''}`}
        maxWidth="max-w-3xl"
      >
        {resultsExam && data && (
          <div className="space-y-5">
            {(() => {
              const st = statsForExam(resultsExam);
              return (
                <div className="grid gap-3 sm:grid-cols-4">
                  <StatCard label={t('average')} value={st.avg} />
                  <StatCard label={t('highest')} value={st.high} />
                  <StatCard label={t('lowest')} value={st.low} />
                  <StatCard label={t('passed')} value={`${st.passed}/${st.count}`} />
                </div>
              );
            })()}

            {canManage && (
              <div className="rounded-xl border border-border bg-muted/35 p-4">
                <Field label={t('importCsv')}>
                  <Textarea
                    rows={3}
                    value={csvPaste}
                    onChange={(e) => setCsvPaste(e.target.value)}
                    placeholder={'Abdurahman Jemal, 88\n+251 912 340 002, 74'}
                  />
                </Field>
                <div className="mt-2 flex justify-end">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={busy || !csvPaste.trim()}
                    onClick={handleImportCsv}
                  >
                    <Upload className="size-3.5" />
                    {t('importBtn')}
                  </Button>
                </div>
              </div>
            )}

            <div className="space-y-2">
              <p className="text-xs font-semibold text-muted-foreground">
                {t('recipients')} ({getRecipients(resultsExam).length})
              </p>
              {getRecipients(resultsExam).length === 0 ? (
                <EmptyState />
              ) : (
                <div className="overflow-x-auto rounded-lg border border-border">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-border bg-muted/60 text-xs font-semibold text-muted-foreground">
                        <th className="px-3 py-2 text-left">{t('student')}</th>
                        <th className="px-3 py-2 text-left">{t('group')}</th>
                        <th className="px-3 py-2 text-right">
                          {t('score')} ({resultsExam.total_points})
                        </th>
                        <th className="px-3 py-2 text-left">{t('status')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {getRecipients(resultsExam).map((st) => {
                        const raw = scoreDrafts[st.id] ?? '';
                        const num = raw.trim() === '' ? null : Number(raw);
                        const passed = num !== null && num >= resultsExam.pass_mark;
                        return (
                          <tr key={st.id}>
                            <td className="px-3 py-2 font-medium">{st.full_name}</td>
                            <td className="px-3 py-2 text-xs text-muted-foreground">
                              {st.group_id ? groupName(st.group_id) : '—'}
                            </td>
                            <td className="px-3 py-2 text-right">
                              {canManage ? (
                                <Input
                                  type="number"
                                  min={0}
                                  max={resultsExam.total_points}
                                  className="ml-auto h-8 w-24 text-right font-mono tabular-nums"
                                  value={raw}
                                  onChange={(e) =>
                                    setScoreDrafts({ ...scoreDrafts, [st.id]: e.target.value })
                                  }
                                />
                              ) : (
                                <span className="font-mono tabular-nums">{num ?? '—'}</span>
                              )}
                            </td>
                            <td className="px-3 py-2">
                              {num !== null ? (
                                <StatusTag status={passed ? 'passed' : 'failed'} />
                              ) : (
                                <StatusTag status="pending" />
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {canManage && (
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => setResultsExam(null)}>
                  {t('cancel')}
                </Button>
                <Button onClick={handleSaveResults} disabled={busy}>
                  {t('saveResults')}
                </Button>
              </div>
            )}
          </div>
        )}
      </Modal>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title={t('confirmDelete')}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDeleteExam}
        busy={busy}
      />
    </div>
  );
}
