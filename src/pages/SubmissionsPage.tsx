import React, { useCallback, useEffect, useState } from 'react';
import { Check, Eye, FileText, History, Pencil, Plus, RotateCcw, Send, Sparkles } from 'lucide-react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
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
  cn,
} from '../components/ui.tsx';
import {
  apiFetch,
  formatDate,
  formatDateTime,
  getClientLocalClock,
  useAppData,
  useToast,
} from '../lib/api.tsx';
import { useI18n } from '../lib/i18n.tsx';
import { isValidRole, perms, submissionTarget } from '../shared/roles.ts';
import type { Submission, SubmissionPeriod, SubmissionType } from '../shared/types.ts';

function defaultRange(period: SubmissionPeriod): { from: string; to: string } {
  const { localDate: today } = getClientLocalClock();
  if (period === 'day') return { from: today, to: today };
  if (period === 'week') {
    const d = new Date();
    d.setDate(d.getDate() - 6);
    const start = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return { from: start, to: today };
  }
  if (period === 'month') {
    return { from: `${today.slice(0, 7)}-01`, to: today };
  }
  if (period === 'year') {
    return { from: `${today.slice(0, 4)}-01-01`, to: today };
  }
  return { from: today, to: today };
}

export function SubmissionsPage() {
  const { role, id: routeSubId } = useParams<{ role: string; id?: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { t, roleLabel } = useI18n();
  const { data, nameOf, refresh } = useAppData();
  const toast = useToast();

  const activeRole = isValidRole(role) ? role : 'operator';
  const canSubmit = Boolean(submissionTarget(activeRole));
  const canReview = perms.reviewSubmissions(activeRole);

  const [mine, setMine] = useState<Submission[]>([]);
  const [toReview, setToReview] = useState<Submission[]>([]);
  const [loading, setLoading] = useState(true);
  const initialTabParam = searchParams.get('tab');
  const [activeTab, setActiveTab] = useState<'mine' | 'toReview'>(() => {
    if (initialTabParam === 'toReview' && canReview) return 'toReview';
    if (initialTabParam === 'mine' && canSubmit) return 'mine';
    return canReview ? 'toReview' : 'mine';
  });

  // Create/Edit modal
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<Submission | null>(null);
  const [formType, setFormType] = useState<SubmissionType>('report');
  const [title, setTitle] = useState('');
  const [period, setPeriod] = useState<SubmissionPeriod>('week');
  const [dateFrom, setDateFrom] = useState(() => defaultRange('week').from);
  const [dateTo, setDateTo] = useState(() => defaultRange('week').to);
  const [content, setContent] = useState('');
  const [busy, setBusy] = useState(false);

  // Detail / Review modal
  const [selected, setSelected] = useState<Submission | null>(null);
  const [reviewComment, setReviewComment] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ mine: Submission[]; toReview: Submission[] }>(
        '/api/submissions',
        { role: activeRole }
      );
      setMine(res.mine);
      setToReview(res.toReview);
      if (!canSubmit && canReview) setActiveTab('toReview');
      if (routeSubId) {
        const inReview = res.toReview.find((s) => s.id === routeSubId);
        const inMine = res.mine.find((s) => s.id === routeSubId);
        if (inReview) {
          setActiveTab('toReview');
          setSelected(inReview);
          setReviewComment('');
        } else if (inMine) {
          setActiveTab('mine');
          setSelected(inMine);
          setReviewComment('');
        } else {
          setSelected(null);
        }
      } else {
        setSelected(null);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [activeRole, canSubmit, canReview, routeSubId, toast]);

  useEffect(() => {
    const tabParam = searchParams.get('tab');
    if (tabParam === 'toReview' && canReview) setActiveTab('toReview');
    else if (tabParam === 'mine' && canSubmit) setActiveTab('mine');
    else if (canReview && !tabParam && !routeSubId) setActiveTab('toReview');
  }, [searchParams, canReview, canSubmit, routeSubId]);

  useEffect(() => {
    load();
  }, [load]);

  function openNew(type: SubmissionType) {
    const r = defaultRange('week');
    setEditing(null);
    setFormType(type);
    setTitle('');
    setPeriod('week');
    setDateFrom(r.from);
    setDateTo(r.to);
    setContent('');
    setEditorOpen(true);
  }

  function openEdit(sub: Submission) {
    setEditing(sub);
    setFormType(sub.type);
    setTitle(sub.title);
    setPeriod(sub.period);
    setDateFrom(sub.date_from);
    setDateTo(sub.date_to);
    setContent(sub.content);
    setEditorOpen(true);
  }

  function handlePeriodChange(next: SubmissionPeriod) {
    setPeriod(next);
    if (next !== 'custom') {
      const r = defaultRange(next);
      setDateFrom(r.from);
      setDateTo(r.to);
    }
  }

  async function handleInsertActivity() {
    try {
      const res = await apiFetch<{ summary: string; count: number }>(
        `/api/submissions/activity-summary?from=${encodeURIComponent(dateFrom)}&to=${encodeURIComponent(dateTo)}`,
        { role: activeRole }
      );
      if (!res.summary) {
        toast.error(t('noActivityForRange'));
        return;
      }
      setContent((prev) => (prev.trim() ? `${prev.trim()}\n\n${res.summary}` : res.summary));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }

  async function saveSubmission(action: 'draft' | 'submit') {
    if (!title.trim() || !content.trim()) {
      toast.error(t('error'));
      return;
    }
    setBusy(true);
    try {
      const payload = {
        type: formType,
        title,
        period,
        date_from: dateFrom,
        date_to: dateTo,
        content,
        action,
      };
      if (editing) {
        await apiFetch(`/api/submissions/${editing.id}`, {
          method: 'PATCH',
          role: activeRole,
          body: JSON.stringify(payload),
        });
      } else {
        await apiFetch('/api/submissions', {
          method: 'POST',
          role: activeRole,
          body: JSON.stringify(payload),
        });
      }
      toast.success(t('saved'));
      setEditorOpen(false);
      if (routeSubId) {
        navigate(`/app/${activeRole}/submissions`, { replace: true });
      }
      await load();
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  function closeDetailModal() {
    setSelected(null);
    setReviewComment('');
    if (routeSubId) {
      navigate(`/app/${activeRole}/submissions`, { replace: true });
    }
  }

  async function handleReview(decision: 'accepted' | 'returned') {
    if (!selected) return;
    setBusy(true);
    try {
      const res = await apiFetch<{ submission: Submission }>(
        `/api/submissions/${selected.id}/review`,
        {
          method: 'POST',
          role: activeRole,
          body: JSON.stringify({ decision, comment: reviewComment }),
        }
      );
      toast.success(t('saved'));
      setSelected(res.submission);
      setReviewComment('');
      await load();
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const rows = activeTab === 'mine' ? mine : toReview;

  return (
    <div>
      <PageHeader
        title={t('submissions')}
        sub={t('submissionsSub')}
        actions={
          canSubmit ? (
            <>
              <Button variant="outline" onClick={() => openNew('plan')}>
                <Plus className="size-4" />
                {t('newPlan')}
              </Button>
              <Button onClick={() => openNew('report')}>
                <Plus className="size-4" />
                {t('newReport')}
              </Button>
            </>
          ) : undefined
        }
      />

      {!canSubmit && !canReview && (
        <Card>
          <EmptyState message={t('cannotSubmit')} />
        </Card>
      )}

      {(canSubmit || canReview) && (
        <>
          <div className="mb-4 inline-flex rounded-lg bg-muted p-1">
            {canReview && (
              <button
                type="button"
                onClick={() => setActiveTab('toReview')}
                className={cn(
                  'rounded-md px-4 py-1.5 text-sm font-medium transition-colors',
                  activeTab === 'toReview'
                    ? 'bg-card text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {activeRole === 'admin' || activeRole === 'owner'
                  ? t('staffPlansReports')
                  : t('toReview')}{' '}
                ({toReview.length})
              </button>
            )}
            {canSubmit && (
              <button
                type="button"
                onClick={() => setActiveTab('mine')}
                className={cn(
                  'rounded-md px-4 py-1.5 text-sm font-medium transition-colors',
                  activeTab === 'mine'
                    ? 'bg-card text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {t('mine')} ({mine.length})
              </button>
            )}
          </div>

          <Card>
            {loading ? (
              <EmptyState message="…" />
            ) : (
              <DataTable
                rows={rows}
                cols={[
                  {
                    key: 'type',
                    label: t('type'),
                    value: (r) => t(r.type),
                  },
                  {
                    key: 'title',
                    label: t('title'),
                    value: (r) => r.title,
                    render: (r) => (
                      <button
                        type="button"
                        onClick={() => {
                          setSelected(r);
                          setReviewComment('');
                        }}
                        className="text-left group"
                      >
                        <p className="font-medium text-primary group-hover:underline">{r.title}</p>
                        <p className="text-xs text-muted-foreground">
                          {t(r.period)} · {r.date_from} → {r.date_to} · v{r.version}
                        </p>
                      </button>
                    ),
                  },
                  {
                    key: 'person',
                    label: activeTab === 'mine' ? t('submittedTo') : t('author'),
                    value: (r) =>
                      activeTab === 'mine' ? roleLabel(r.submitted_to_role) : nameOf(r.author_id),
                    render: (r) => (
                      <button
                        type="button"
                        onClick={() => {
                          setSelected(r);
                          setReviewComment('');
                        }}
                        className="font-medium text-foreground hover:text-primary hover:underline text-left"
                      >
                        {activeTab === 'mine' ? roleLabel(r.submitted_to_role) : nameOf(r.author_id)}
                      </button>
                    ),
                  },
                  {
                    key: 'status',
                    label: t('status'),
                    value: (r) => r.status,
                    render: (r) => <StatusTag status={r.status} />,
                  },
                  {
                    key: 'updated',
                    label: t('date'),
                    value: (r) => formatDate(r.updated_at),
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
                          onClick={() => {
                            setSelected(r);
                            setReviewComment('');
                          }}
                        >
                          <Eye className="size-3.5" />
                          {t('open')}
                        </Button>
                        {activeTab === 'mine' &&
                          (r.status === 'draft' || r.status === 'returned') && (
                            <Button size="sm" variant="secondary" onClick={() => openEdit(r)}>
                              {t('edit')}
                            </Button>
                          )}
                      </div>
                    ),
                  },
                ]}
              />
            )}
          </Card>
        </>
      )}

      {/* Editor Modal */}
      <Modal
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={editing ? `${t('edit')} — ${t(formType)}` : t(formType === 'plan' ? 'newPlan' : 'newReport')}
        maxWidth="max-w-2xl"
      >
        <div className="space-y-4">
          <p className="text-xs text-muted-foreground">{t('textOnly')}</p>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('type')}>
              <Select
                value={formType}
                onChange={(e) => setFormType(e.target.value as SubmissionType)}
              >
                <option value="plan">{t('plan')}</option>
                <option value="report">{t('report')}</option>
              </Select>
            </Field>
            <Field label={t('period')}>
              <Select
                value={period}
                onChange={(e) => handlePeriodChange(e.target.value as SubmissionPeriod)}
              >
                {(['day', 'week', 'month', 'year', 'custom'] as const).map((p) => (
                  <option key={p} value={p}>
                    {t(p)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('from')}>
              <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
            </Field>
            <Field label={t('to')}>
              <Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
            </Field>
          </div>

          <Field label={t('title')}>
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={formType === 'plan' ? 'Weekly work plan' : 'Weekly summary report'}
            />
          </Field>

          <Field label={t('content')}>
            <div className="mb-2 flex justify-end">
              <Button type="button" size="sm" variant="outline" onClick={handleInsertActivity}>
                <Sparkles className="size-3.5" />
                {t('insertActivity')}
              </Button>
            </div>
            <Textarea
              rows={7}
              value={content}
              onChange={(e) => setContent(e.target.value)}
            />
          </Field>

          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setEditorOpen(false)}>
              {t('cancel')}
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={() => saveSubmission('draft')}
            >
              {t('saveDraft')}
            </Button>
            <Button type="button" disabled={busy} onClick={() => saveSubmission('submit')}>
              <Send className="size-4" />
              {editing?.status === 'returned' ? t('resubmit') : t('submit')}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Detail / Review Modal */}
      <Modal
        open={Boolean(selected)}
        onClose={closeDetailModal}
        title={selected?.title ?? ''}
        maxWidth="max-w-2xl"
      >
        {selected && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>
                {t(selected.type)} · {nameOf(selected.author_id)} ({roleLabel(selected.author_role)}) →{' '}
                {roleLabel(selected.submitted_to_role)}
              </span>
              <StatusTag status={selected.status} />
            </div>

            <div className="text-xs text-muted-foreground">
              {t(selected.period)}: <span className="font-mono">{selected.date_from}</span> →{' '}
              <span className="font-mono">{selected.date_to}</span> · {t('version')} {selected.version}
            </div>

            <div className="whitespace-pre-wrap rounded-xl border border-border bg-muted/35 p-4 text-sm leading-relaxed text-foreground">
              {selected.content}
            </div>

            {selected.reviewer_comment && (
              <div className="rounded-xl border border-warning/40 bg-warning/10 p-3 text-sm">
                <p className="text-xs font-semibold text-warning-foreground">{t('comment')}</p>
                <p className="mt-1 text-foreground">{selected.reviewer_comment}</p>
              </div>
            )}

            {canReview &&
              selected.submitted_to_role === activeRole &&
              selected.status === 'submitted' && (
                <div className="space-y-3 border-t border-border pt-4">
                  <Field label={t('addComment')}>
                    <Textarea
                      rows={3}
                      value={reviewComment}
                      onChange={(e) => setReviewComment(e.target.value)}
                    />
                  </Field>
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={busy}
                      onClick={() => handleReview('returned')}
                    >
                      <RotateCcw className="size-4" />
                      {t('returnIt')}
                    </Button>
                    <Button
                      type="button"
                      disabled={busy}
                      onClick={() => handleReview('accepted')}
                    >
                      <Check className="size-4" />
                      {t('accept')}
                    </Button>
                  </div>
                </div>
              )}

            {canSubmit &&
              selected.author_id === data?.user.id &&
              (selected.status === 'draft' || selected.status === 'returned') && (
                <div className="flex justify-end border-t border-border pt-4">
                  <Button
                    type="button"
                    onClick={() => {
                      const target = selected;
                      closeDetailModal();
                      openEdit(target);
                    }}
                  >
                    {selected.status === 'returned' ? (
                      <Send className="size-4" />
                    ) : (
                      <Pencil className="size-4" />
                    )}
                    {selected.status === 'returned' ? t('editAndResubmit') : t('edit')}
                  </Button>
                </div>
              )}

            {selected.history.length > 0 && (
              <div className="border-t border-border pt-4">
                <h3 className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
                  <History className="size-3.5" />
                  {t('history')}
                </h3>
                <div className="space-y-2 text-xs">
                  {selected.history.map((h) => (
                    <div
                      key={h.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/40 px-3 py-2"
                    >
                      <span>
                        <strong className="font-medium text-foreground">{nameOf(h.actor_id)}</strong>{' '}
                        {t(`act_${h.action}`, { v: h.version })}
                        {h.comment ? ` — "${h.comment}"` : ''}
                      </span>
                      <span className="font-mono text-muted-foreground">
                        {formatDateTime(h.created_at)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {selected.versions.length > 1 && (
              <div className="border-t border-border pt-4">
                <h3 className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
                  <FileText className="size-3.5" />
                  {t('versions')} ({selected.versions.length})
                </h3>
                <div className="space-y-2">
                  {selected.versions.map((v) => (
                    <details
                      key={v.version}
                      className="rounded-lg border border-border bg-card px-3 py-2 text-xs"
                    >
                      <summary className="cursor-pointer font-medium text-foreground">
                        {t('version')} {v.version} · {formatDateTime(v.saved_at)}
                      </summary>
                      <p className="mt-2 whitespace-pre-wrap text-muted-foreground">{v.content}</p>
                    </details>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
