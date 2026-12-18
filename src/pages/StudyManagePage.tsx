import React, { useMemo, useState } from 'react';
import { Award, BookOpen, CheckCircle2, CreditCard, Printer, Users } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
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
  cn,
  type TableCol,
} from '../components/ui.tsx';
import { SAFINAT_CHAPTERS, type KitabSection } from '../data/safinatChapters.ts';
import type { QuizQuestion } from '../data/safinatQuestions.ts';
import { apiFetch, formatDateTime, useToast } from '../lib/api.tsx';
import { useI18n } from '../lib/i18n.tsx';
import { type LearnerSummaryRow, useStudy } from '../lib/studyProgress.tsx';
import { isAdminOrOwnerRole, perms } from '../shared/roles.ts';
import type { Role, StudyExamPayment } from '../shared/types.ts';

type AdminTab = 'content' | 'payments' | 'activity';

export function StudyManagePage() {
  const { role } = useParams<{ role: Role }>();
  const { t, lang } = useI18n();
  const toast = useToast();
  const { study, refreshStudy, resolveSection, resolveQuestion } = useStudy();

  const canContent = Boolean(role && perms.reviewStudyContent(role));
  const canPayments = Boolean(role && perms.manageStudyPayments(role));
  const canActivity = Boolean(role && perms.viewStudyActivity(role));

  const defaultTab: AdminTab = canContent ? 'content' : canPayments ? 'payments' : 'activity';
  const [tab, setTab] = useState<AdminTab>(defaultTab);

  // Content review state
  const [chapterFilter, setChapterFilter] = useState('all');
  const [kindFilter, setKindFilter] = useState<'sections' | 'questions'>('sections');
  const [editingSec, setEditingSec] = useState<KitabSection | null>(null);
  const [editingQ, setEditingQ] = useState<QuizQuestion | null>(null);
  const [creatingQuestion, setCreatingQuestion] = useState(false);
  const [editFields, setEditFields] = useState<Record<string, string>>({});
  const [noteInput, setNoteInput] = useState('');
  const [savingReview, setSavingReview] = useState(false);

  // Payment settings & approval state
  const [feePrice, setFeePrice] = useState<string>('');
  const [feeInstr, setFeeInstr] = useState<string>('');
  const [savingSettings, setSavingSettings] = useState(false);

  // Activity filter state
  const [range, setRange] = useState<'day' | 'week' | 'month' | 'year' | 'all'>('month');
  const [selectedLearner, setSelectedLearner] = useState<LearnerSummaryRow | null>(null);

  const sectionRows = useMemo(() => {
    const all: Array<{ chapterId: string; chapterTitle: string; sec: ReturnType<typeof resolveSection> }> = [];
    for (const ch of SAFINAT_CHAPTERS) {
      if (chapterFilter !== 'all' && ch.id !== chapterFilter) continue;
      for (const s of ch.sections) {
        all.push({ chapterId: ch.id, chapterTitle: ch.title, sec: resolveSection(s) });
      }
    }
    return all;
  }, [chapterFilter, resolveSection]);

  const questionRows = useMemo(() => {
    return (study?.questions ?? []).filter((q) => chapterFilter === 'all' || q.chapter === chapterFilter).map(
      resolveQuestion
    );
  }, [chapterFilter, resolveQuestion, study?.questions]);

  if (!study) {
    return (
      <Card>
        <p className="py-10 text-center text-sm text-muted-foreground">{t('studyAdmin')}…</p>
      </Card>
    );
  }

  function openSectionModal(sec: KitabSection) {
    const resolved = resolveSection(sec);
    setEditingQ(null);
    setEditingSec(resolved);
    setEditFields({
      title: resolved.title,
      phonetic: resolved.phonetic,
      translation: resolved.translation,
      explanation: resolved.explanation ?? '',
    });
    setNoteInput('');
  }

  function openQuestionModal(q: QuizQuestion) {
    const resolved = resolveQuestion(q);
    setEditingSec(null);
    setEditingQ(resolved);
    setEditFields({
      question: resolved.question,
      answer: resolved.answer,
      options: (resolved.options ?? []).join('\n'),
      explanation: resolved.explanation ?? '',
    });
    setNoteInput('');
  }

  function openNewQuestionModal() {
    setEditingSec(null);
    setEditingQ(null);
    setCreatingQuestion(true);
    setEditFields({
      chapter: SAFINAT_CHAPTERS[0]?.id ?? '',
      type: 'mcq',
      question: '',
      options: '',
      answer: '',
      explanation: '',
    });
    setNoteInput('');
  }

  async function createQuestion() {
    if (!role) return;
    const options = (editFields.options ?? '').split(/\\r?\\n/).map((value) => value.trim()).filter(Boolean);
    setSavingReview(true);
    try {
      await apiFetch('/api/study/questions', {
        method: 'POST',
        role,
        body: JSON.stringify({
          chapter: editFields.chapter,
          type: editFields.type,
          question: editFields.question,
          options,
          answer: editFields.answer,
          explanation: editFields.explanation,
        }),
      });
      toast.success('ጥያቄው ተመዝግቦ ለማረጋገጫ ተልኳል');
      await refreshStudy(range);
      setCreatingQuestion(false);
      setEditFields({});
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('error'));
    } finally {
      setSavingReview(false);
    }
  }

  async function saveContentReview(status: 'approved' | 'pending') {
    if (!role) return;
    const itemId = editingSec ? `sec:${editingSec.id}` : editingQ ? `q:${editingQ.id}` : null;
    if (!itemId) return;
    setSavingReview(true);
    try {
      const editedData = editingQ?.type === 'mcq'
        ? { ...editFields, options: (editFields.options ?? '').split(/\\r?\\n/).map((value) => value.trim()).filter(Boolean) }
        : editFields;
      await apiFetch(`/api/study/reviews/${encodeURIComponent(itemId)}`, {
        method: 'PUT',
        role,
        body: JSON.stringify({ status, edited_data: editedData }),
      });
      toast.success(t('saved'));
      await refreshStudy(range);
      setEditingSec(null);
      setEditingQ(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('error'));
    } finally {
      setSavingReview(false);
    }
  }

  async function addReviewerNote(e: React.FormEvent) {
    e.preventDefault();
    if (!role || !noteInput.trim()) return;
    const itemId = editingSec ? `sec:${editingSec.id}` : editingQ ? `q:${editingQ.id}` : null;
    if (!itemId) return;
    try {
      await apiFetch(`/api/study/reviews/${encodeURIComponent(itemId)}/notes`, {
        method: 'POST',
        role,
        body: JSON.stringify({ body: noteInput.trim() }),
      });
      setNoteInput('');
      await refreshStudy(range);
      toast.success(t('saved'));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('error'));
    }
  }

  function printPaymentReceipt(payment: StudyExamPayment) {
    if (!payment.receipt_no) return;
    const printWindow = window.open('', '_blank', 'width=720,height=800');
    if (!printWindow) {
      toast.error(t('popupBlocked'));
      return;
    }
    const htmlEscapes: Record<string, string> = {
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    };
    const escapeHtml = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, (char) => htmlEscapes[char] ?? char);
    const isAm = lang === 'am';
    const title = isAm ? 'የክፍያ ደረሰኝ' : 'Payment Receipt';
    const labels = isAm
      ? { receipt: 'ደረሰኝ ቁጥር', student: 'የተማሪ ስም', phone: 'ስልክ', amount: 'የተከፈለ መጠን', reference: 'የግብይት ማጣቀሻ', date: 'የተፈቀደበት ቀን', status: 'ሁኔታ', paid: 'ተከፍሏል' }
      : { receipt: 'Receipt No.', student: 'Student name', phone: 'Phone', amount: 'Amount paid', reference: 'Transaction reference', date: 'Approved date', status: 'Status', paid: 'PAID' };
    printWindow.document.write(`<!doctype html><html lang="${isAm ? 'am' : 'en'}"><head><meta charset="utf-8"><title>${title}</title><style>
      body{font-family:Arial,sans-serif;color:#172033;padding:36px;max-width:680px;margin:auto}
      header{text-align:center;border-bottom:2px solid #15803d;padding-bottom:18px;margin-bottom:24px}
      h1{font-size:26px;margin:0 0 8px} .sub{color:#64748b;font-size:13px}
      .number{font-size:18px;font-weight:700;color:#15803d;margin-top:12px}
      .row{display:flex;justify-content:space-between;gap:20px;padding:13px 0;border-bottom:1px solid #e2e8f0}
      .label{color:#64748b}.value{text-align:right;font-weight:600;overflow-wrap:anywhere}
      .paid{margin-top:24px;padding:12px;text-align:center;background:#f0fdf4;color:#166534;font-weight:700;border-radius:8px}
      footer{margin-top:38px;text-align:center;color:#64748b;font-size:12px}
      @media print{body{padding:0}}
    </style></head><body><header><h1>${title}</h1><div class="sub">Al-Falah Academy</div><div class="number">${escapeHtml(payment.receipt_no)}</div></header>
    <div class="row"><span class="label">${labels.student}</span><span class="value">${escapeHtml(payment.full_name)}</span></div>
    <div class="row"><span class="label">${labels.phone}</span><span class="value">${escapeHtml(payment.phone)}</span></div>
    <div class="row"><span class="label">${labels.amount}</span><span class="value">${escapeHtml(payment.amount)} ETB</span></div>
    <div class="row"><span class="label">${labels.reference}</span><span class="value">${escapeHtml(payment.transaction_ref)}</span></div>
    <div class="row"><span class="label">${labels.date}</span><span class="value">${escapeHtml(payment.reviewed_at ? formatDateTime(payment.reviewed_at) : '')}</span></div>
    <div class="paid">${labels.status}: ${labels.paid}</div><footer>Al-Falah Academy · ${escapeHtml(payment.receipt_no)}</footer></body></html>`);
    printWindow.document.close();
    printWindow.focus();
    printWindow.print();
  }

  async function decidePayment(payment: StudyExamPayment, status: 'approved' | 'rejected') {
    if (!role) return;
    try {
      await apiFetch(`/api/study/payments/${payment.id}`, {
        method: 'PATCH',
        role,
        body: JSON.stringify({ status }),
      });
      toast.success(t('saved'));
      await refreshStudy(range);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('error'));
    }
  }

  async function saveSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!role || !study || !isAdminOrOwnerRole(role)) return;
    setSavingSettings(true);
    try {
      await apiFetch('/api/study/settings', {
        method: 'PUT',
        role,
        body: JSON.stringify({
          price: feePrice !== '' ? Number(feePrice) : study.examSettings.price,
          payment_instructions: feeInstr !== '' ? feeInstr : study.examSettings.payment_instructions,
        }),
      });
      toast.success(t('saved'));
      await refreshStudy(range);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('error'));
    } finally {
      setSavingSettings(false);
    }
  }

  const learnerCols: TableCol<LearnerSummaryRow>[] = [
    {
      key: 'full_name',
      label: t('student'),
      value: (r) => r.full_name,
      render: (r) => (
        <button
          type="button"
          onClick={() => setSelectedLearner(r)}
          className="font-semibold text-primary underline-offset-4 hover:underline"
        >
          {r.full_name}
        </button>
      ),
    },
    { key: 'streak', label: 'Streak', numeric: true, value: (r) => r.streak },
    { key: 'read_count', label: t('studyLibrary'), numeric: true, value: (r) => r.read_count },
    { key: 'cards_studied', label: t('newCards'), numeric: true, value: (r) => r.cards_studied },
    { key: 'mastered_count', label: t('masteredCards'), numeric: true, value: (r) => r.mastered_count },
    { key: 'accuracy_pct', label: t('accuracyRate'), numeric: true, value: (r) => `${r.accuracy_pct}%` },
    { key: 'book_page', label: t('studyBook'), numeric: true, value: (r) => r.book_page },
    {
      key: 'best_score_pct',
      label: t('score'),
      numeric: true,
      value: (r) => (r.best_score_pct !== null ? `${r.best_score_pct}%` : '—'),
    },
  ];

  const activeItemId = editingSec ? `sec:${editingSec.id}` : editingQ ? `q:${editingQ.id}` : '';
  const activeNotes = study.reviewNotes.filter((n) => n.item_id === activeItemId);

  return (
    <div className="space-y-6">
      <PageHeader title={t('studyAdmin')} sub={t('alfewzCredit')} />

      {/* Console tab switcher */}
      <div className="flex flex-wrap gap-2">
        {canContent && (
          <Button variant={tab === 'content' ? 'primary' : 'outline'} onClick={() => setTab('content')}>
            <BookOpen className="size-4" />
            {t('contentReviewTab')}
          </Button>
        )}
        {canPayments && (
          <Button variant={tab === 'payments' ? 'primary' : 'outline'} onClick={() => setTab('payments')}>
            <CreditCard className="size-4" />
            {t('paymentsTab')}
          </Button>
        )}
        {canActivity && (
          <Button variant={tab === 'activity' ? 'primary' : 'outline'} onClick={() => setTab('activity')}>
            <Users className="size-4" />
            {t('learnerActivityTab')}
          </Button>
        )}
      </div>

      {/* TAB 1: CONTENT REVIEW (QA / Ustaz / Admin / Owner) */}
      {tab === 'content' && canContent && (
        <div className="space-y-4">
          <Card className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex rounded-xl bg-muted p-1">
              <button
                type="button"
                onClick={() => setKindFilter('sections')}
                className={cn(
                  'rounded-lg px-3 py-1.5 text-xs font-semibold',
                  kindFilter === 'sections' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'
                )}
              >
                {t('studyLibrary')} ({SAFINAT_CHAPTERS.reduce((a, c) => a + c.sections.length, 0)})
              </button>
              <button
                type="button"
                onClick={() => setKindFilter('questions')}
                className={cn(
                  'rounded-lg px-3 py-1.5 text-xs font-semibold',
                  kindFilter === 'questions' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'
                )}
              >
                {t('studyQuiz')} ({study.questions.length})
              </button>
            </div>

            {kindFilter === 'questions' && (
              <Button size="sm" onClick={openNewQuestionModal}>
                አዲስ ጥያቄ ጨምር
              </Button>
            )}

            <Select
              value={chapterFilter}
              onChange={(e) => setChapterFilter(e.target.value)}
              className="w-auto min-w-[200px]"
            >
              <option value="all">{t('all')}</option>
              {SAFINAT_CHAPTERS.map((ch) => (
                <option key={ch.id} value={ch.id}>
                  {ch.title}
                </option>
              ))}
            </Select>
          </Card>

          <Card className="divide-y divide-border p-0">
            {kindFilter === 'sections'
              ? sectionRows.map(({ chapterTitle, sec }) => (
                  <div key={sec.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-foreground">{sec.title}</span>
                        <StatusTag
                          status={sec.reviewStatus === 'approved' ? 'accepted' : 'pending'}
                          label={sec.reviewStatus === 'approved' ? t('reviewApproved') : t('reviewPending')}
                        />
                      </div>
                      <p className="mt-1 truncate text-xs text-muted-foreground">
                        {chapterTitle} · {sec.translation}
                      </p>
                    </div>
                    <Button size="sm" variant="outline" onClick={() => openSectionModal(sec)}>
                      {t('edit')}
                    </Button>
                  </div>
                ))
              : questionRows.map((q) => (
                  <div key={q.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs text-muted-foreground">{q.id}</span>
                        <span className="truncate font-semibold text-foreground">{q.question}</span>
                        <StatusTag
                          status={q.reviewStatus === 'approved' ? 'accepted' : 'pending'}
                          label={q.reviewStatus === 'approved' ? t('reviewApproved') : t('reviewPending')}
                        />
                      </div>
                      <p className="mt-1 truncate text-xs text-muted-foreground">{q.answer}</p>
                    </div>
                    <Button size="sm" variant="outline" onClick={() => openQuestionModal(q)}>
                      {t('edit')}
                    </Button>
                  </div>
                ))}
          </Card>
        </div>
      )}

      {/* TAB 2: EXAM PAYMENTS & SETTINGS & CERTIFICATES (Finance / Admin / Owner) */}
      {tab === 'payments' && canPayments && (
        <div className="space-y-6">
          <div className="grid gap-3 sm:grid-cols-3">
            <StatCard
              label={t('pending')}
              value={study.allPayments.filter((p) => p.status === 'pending').length}
              icon={CreditCard}
            />
            <StatCard
              label={t('approved')}
              value={study.allPayments.filter((p) => p.status === 'approved').length}
              icon={CheckCircle2}
            />
            <StatCard
              label={t('issuedCertificates')}
              value={study.allAttempts.filter((a) => a.certificate_issued_at).length}
              icon={Award}
            />
          </div>

          <Card className="space-y-4">
            <h2 className="font-display text-lg font-semibold text-foreground">
              {t('paymentsTab')}
            </h2>
            {study.allPayments.length === 0 ? (
              <EmptyState />
            ) : (
              <div className="divide-y divide-border">
                {study.allPayments.map((pay) => (
                  <div key={pay.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                    <div>
                      <p className="font-semibold text-foreground">
                        {pay.full_name} · <span className="font-mono">{pay.transaction_ref}</span>
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {pay.phone} · {pay.amount} {t('birr')} · {formatDateTime(pay.created_at)}
                      </p>
                      {pay.receipt_no && (
                        <p className="mt-1 text-xs font-semibold text-success">{t('receiptNumber')}: {pay.receipt_no}</p>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusTag status={pay.status} />
                      {pay.receipt_no && (
                        <Button size="sm" variant="outline" onClick={() => printPaymentReceipt(pay)}>
                          <Printer className="size-4" />
                          {t('printReceipt')}
                        </Button>
                      )}
                      {pay.status === 'pending' && (
                        <>
                          <Button size="sm" onClick={() => decidePayment(pay, 'approved')}>
                            {t('approve')}
                          </Button>
                          <Button size="sm" variant="danger" onClick={() => decidePayment(pay, 'rejected')}>
                            {t('reject')}
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          {isAdminOrOwnerRole(role) && (
          <Card className="space-y-4">
            <h2 className="font-display text-lg font-semibold text-foreground">
              {t('examSettingsTitle')}
            </h2>
            <form onSubmit={saveSettings} className="space-y-3">
              <div className="grid gap-3 md:grid-cols-3">
                <Field label={t('amount')}>
                  <Input
                    type="number"
                    value={feePrice !== '' ? feePrice : String(study.examSettings.price)}
                    onChange={(e) => setFeePrice(e.target.value)}
                  />
                </Field>
                <Field label={t('instructions')} className="md:col-span-2">
                  <Textarea
                    rows={2}
                    value={feeInstr !== '' ? feeInstr : study.examSettings.payment_instructions}
                    onChange={(e) => setFeeInstr(e.target.value)}
                  />
                </Field>
              </div>
              <Button type="submit" disabled={savingSettings}>
                {t('save')}
              </Button>
            </form>
          </Card>
          )}

          <Card className="space-y-3">
            <h2 className="font-display text-lg font-semibold text-foreground">
              {t('issuedCertificates')}
            </h2>
            {study.allAttempts.length === 0 ? (
              <EmptyState />
            ) : (
              <div className="divide-y divide-border">
                {study.allAttempts.map((att) => (
                  <div key={att.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm">
                    <div>
                      <p className="font-semibold text-foreground">
                        {att.full_name} — {att.score_pct}% ({att.correct_count}/{att.total_questions})
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {att.phone} · {formatDateTime(att.created_at)}
                      </p>
                    </div>
                    {att.certificate_issued_at ? (
                      <Link to={`/app/${role}/study/certificate/${att.id}`}>
                        <Button size="sm" variant="outline">
                          <Award className="size-4" />
                          {t('viewCertificate')}
                        </Button>
                      </Link>
                    ) : (
                      <StatusTag status="draft" label={`${att.score_pct}%`} />
                    )}
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* TAB 3: LEARNER ACTIVITY REPORT (Admin / Owner / Supervisor / Ustaz) */}
      {tab === 'activity' && canActivity && (
        <div className="space-y-6">
          <Card className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-lg font-semibold text-foreground">
              {t('learnerActivityTab')}
            </h2>
            <div className="flex items-center gap-2">
              {(['day', 'week', 'month', 'year', 'all'] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => {
                    setRange(r);
                    refreshStudy(r);
                  }}
                  className={cn(
                    'rounded-lg border px-3 py-1.5 text-xs font-medium',
                    range === r
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-border bg-card text-foreground hover:bg-muted'
                  )}
                >
                  {t(r)}
                </button>
              ))}
            </div>
          </Card>

          <Card className="space-y-3">
            <h3 className="font-display text-base font-semibold text-foreground">{t('students')}</h3>
            <DataTable rows={study.learnerSummaries} cols={learnerCols} searchable={false} />
          </Card>

          <Card className="space-y-3">
            <h3 className="font-display text-base font-semibold text-foreground">{t('activity')}</h3>
            {study.recentEvents.length === 0 ? (
              <EmptyState />
            ) : (
              <div className="divide-y divide-border text-sm">
                {study.recentEvents.slice(0, 50).map((ev) => (
                  <div key={ev.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <div>
                      <span className="font-semibold text-foreground">{ev.full_name}</span>
                      <span className="mx-1.5 text-muted-foreground">·</span>
                      <span className="font-mono text-xs text-primary">{ev.event_type}</span>
                      <span className="mx-1.5 text-muted-foreground">·</span>
                      <span className="text-xs text-foreground">{ev.target}</span>
                    </div>
                    <span className="text-xs text-muted-foreground">{formatDateTime(ev.created_at)}</span>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* Modal for editing & approving Kitab Section or Quiz Question */}
      <Modal
        open={Boolean(editingSec || editingQ || creatingQuestion)}
        onClose={() => {
          setEditingSec(null);
          setEditingQ(null);
          setCreatingQuestion(false);
        }}
        title={creatingQuestion ? 'አዲስ ጥያቄ መፍጠር' : editingSec ? editingSec.title : editingQ ? `${editingQ.id} — ${t('studyQuiz')}` : ''}
        maxWidth="max-w-2xl"
      >
        <div className="space-y-4">
                    {creatingQuestion && (
            <>
              <Field label="ምዕራፍ">
                <Select
                  value={editFields.chapter || ''}
                  onChange={(e) => setEditFields((p) => ({ ...p, chapter: e.target.value }))}
                >
                  {SAFINAT_CHAPTERS.map((chapter) => (
                    <option key={chapter.id} value={chapter.id}>{chapter.title}</option>
                  ))}
                </Select>
              </Field>
              <Field label="የጥያቄ ዓይነት">
                <Select
                  value={editFields.type || 'mcq'}
                  onChange={(e) => setEditFields((p) => ({ ...p, type: e.target.value }))}
                >
                  <option value="mcq">ምርጫ ያለው</option>
                  <option value="flashcard">ጥያቄና መልስ</option>
                </Select>
              </Field>
              <Field label="ጥያቄ">
                <Textarea rows={3} value={editFields.question || ''} onChange={(e) => setEditFields((p) => ({ ...p, question: e.target.value }))} />
              </Field>
              {editFields.type === 'mcq' && (
                <Field label="የምርጫ አማራጮች (እያንዳንዱን በተለየ መስመር)">
                  <Textarea rows={4} value={editFields.options || ''} onChange={(e) => setEditFields((p) => ({ ...p, options: e.target.value }))} />
                </Field>
              )}
              <Field label="ትክክለኛ መልስ">
                <Input value={editFields.answer || ''} onChange={(e) => setEditFields((p) => ({ ...p, answer: e.target.value }))} />
              </Field>
              <Field label="ማብራሪያ (ካለ)">
                <Textarea rows={3} value={editFields.explanation || ''} onChange={(e) => setEditFields((p) => ({ ...p, explanation: e.target.value }))} />
              </Field>
              <p className="text-xs text-muted-foreground">ጥያቄው በመጀመሪያ ለማረጋገጫ ይቀመጣል፤ ከተፈቀደ በኋላ ብቻ ለተማሪዎች ይታያል።</p>
            </>
          )}

{editingSec && (
            <>
              <div className="rounded-xl bg-muted/50 p-3">
                <p dir="rtl" className="font-arabic text-lg leading-loose text-foreground">
                  {editingSec.arabic}
                </p>
              </div>
              <Field label={t('title')}>
                <Input
                  value={editFields.title || ''}
                  onChange={(e) => setEditFields((p) => ({ ...p, title: e.target.value }))}
                />
              </Field>
              <Field label={t('amharicPhonetic')}>
                <Textarea
                  rows={2}
                  value={editFields.phonetic || ''}
                  onChange={(e) => setEditFields((p) => ({ ...p, phonetic: e.target.value }))}
                />
              </Field>
              <Field label={t('amharicTranslation')}>
                <Textarea
                  rows={3}
                  value={editFields.translation || ''}
                  onChange={(e) => setEditFields((p) => ({ ...p, translation: e.target.value }))}
                />
              </Field>
              <Field label={t('fiqhExplanation')}>
                <Textarea
                  rows={3}
                  value={editFields.explanation || ''}
                  onChange={(e) => setEditFields((p) => ({ ...p, explanation: e.target.value }))}
                />
              </Field>
            </>
          )}

          {editingQ && (
            <>
              <Field label={t('studyQuiz')}>
                <Textarea
                  rows={2}
                  value={editFields.question || ''}
                  onChange={(e) => setEditFields((p) => ({ ...p, question: e.target.value }))}
                />
              </Field>
              {editingQ.type === 'mcq' && (
                <Field label="የምርጫ አማራጮች (እያንዳንዱን በተለየ መስመር)">
                  <Textarea
                    rows={4}
                    value={editFields.options || ''}
                    onChange={(e) => setEditFields((p) => ({ ...p, options: e.target.value }))}
                  />
                </Field>
              )}
              <Field label={t('showAnswer')}>
                <Input
                  value={editFields.answer || ''}
                  onChange={(e) => setEditFields((p) => ({ ...p, answer: e.target.value }))}
                />
              </Field>
              <Field label={t('fiqhExplanation')}>
                <Textarea
                  rows={3}
                  value={editFields.explanation || ''}
                  onChange={(e) => setEditFields((p) => ({ ...p, explanation: e.target.value }))}
                />
              </Field>
            </>
          )}

          {creatingQuestion ? (
            <div className="flex flex-wrap gap-2">
              <Button disabled={savingReview} onClick={createQuestion}>ለማረጋገጫ አስቀምጥ</Button>
              <Button variant="outline" disabled={savingReview} onClick={() => setCreatingQuestion(false)}>ዝጋ</Button>
            </div>
          ) : (
          <div className="flex flex-wrap gap-2">
            <Button disabled={savingReview} onClick={() => saveContentReview('approved')}>
              {t('approveAndSave')}
            </Button>
            <Button variant="outline" disabled={savingReview} onClick={() => saveContentReview('pending')}>
              {t('savePending')}
            </Button>
          </div>
          )}

          {!creatingQuestion && <div className="space-y-3 border-t border-border pt-4">
            <h4 className="text-xs font-semibold text-muted-foreground">{t('reviewerNotes')}</h4>
            {activeNotes.length === 0 ? (
              <p className="text-xs text-muted-foreground">{t('noNotes')}</p>
            ) : (
              <ul className="space-y-2 text-xs">
                {activeNotes.map((n) => (
                  <li key={n.id} className="rounded-lg bg-muted/45 p-2.5">
                    <p className="font-semibold text-foreground">
                      {n.author_name} · <span className="font-normal text-muted-foreground">{formatDateTime(n.created_at)}</span>
                    </p>
                    <p className="mt-1 text-foreground">{n.body}</p>
                  </li>
                ))}
              </ul>
            )}
            <form onSubmit={addReviewerNote} className="flex gap-2">
              <Input
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
                placeholder={t('addNote')}
              />
              <Button type="submit" size="sm" variant="secondary">
                {t('add')}
              </Button>
            </form>
          </div>}
        </div>
      </Modal>

      <Modal
        open={selectedLearner !== null}
        onClose={() => setSelectedLearner(null)}
        title={selectedLearner?.full_name || ''}
        maxWidth="max-w-lg"
      >
        {selectedLearner && (
          <div className="space-y-3 text-sm">
            <div className="grid grid-cols-2 gap-3 rounded-xl bg-muted/45 p-3">
              <div>
                <p className="text-xs text-muted-foreground">{t('masteredCards')}</p>
                <p className="font-display text-lg font-semibold tabular-nums">
                  {selectedLearner.mastered_count} / {selectedLearner.cards_studied}
                </p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">{t('accuracyRate')}</p>
                <p className="font-display text-lg font-semibold tabular-nums">
                  {selectedLearner.accuracy_pct}%
                </p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">{t('studyLibrary')}</p>
                <p className="font-display text-lg font-semibold tabular-nums">
                  {selectedLearner.read_count}
                </p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">{t('studyBook')}</p>
                <p className="font-display text-lg font-semibold tabular-nums">
                  #{selectedLearner.book_page}
                </p>
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              {t('latestDate')}: {formatDateTime(selectedLearner.updated_at)}
            </p>
          </div>
        )}
      </Modal>
    </div>
  );
}
