import React, { useEffect, useMemo, useState } from 'react';
import {
  Award,
  CheckCircle2,
  CreditCard,
  Eye,
  Lock,
  RefreshCw,
  RotateCw,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { Button, Card, EmptyState, Field, Input, PageHeader, Select, StatusTag, Textarea, cn } from '../components/ui.tsx';
import { SAFINAT_CHAPTERS } from '../data/safinatChapters.ts';
import { pickBalancedSample, type QuizQuestion } from '../data/safinatQuestions.ts';
import { apiFetch, formatDateTime, useAppData, useToast } from '../lib/api.tsx';
import { useFirebase } from '../lib/firebaseProvider.tsx';
import { useI18n } from '../lib/i18n.tsx';
import { useStudy } from '../lib/studyProgress.tsx';
import type { Role, SrsRating, StudyExamAttempt, StudyExamPayment } from '../shared/types.ts';

interface ResponseRecord {
  qId: string;
  selected?: string;
  correct: boolean;
}

export function StudyQuizPage() {
  const { role } = useParams<{ role: Role }>();
  const [searchParams] = useSearchParams();
  const initialChapter = searchParams.get('chapter') || 'all';

  const { t, lang } = useI18n();
  const { data } = useAppData();
  const toast = useToast();
  const { study, stats, refreshStudy, rateCard, recordAnswer, resolveQuestion } = useStudy();
  const { firebaseUser, syncCloudPayment, syncCloudAttempt } = useFirebase();

  const [mode, setMode] = useState<'practice' | 'full'>('practice');
  const [chapterFilter, setChapterFilter] = useState<string>(initialChapter);
  const [queueMode, setQueueMode] = useState<'all' | 'due'>('all');
  const [sessionSeed, setSessionSeed] = useState(1);

  const [idx, setIdx] = useState(0);
  const [selectedOption, setSelectedOption] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [selfMarked, setSelfMarked] = useState<boolean | null>(null);
  const [ratedThisCard, setRatedThisCard] = useState(false);
  const [responses, setResponses] = useState<ResponseRecord[]>([]);

  // Exam submission state
  const [examName, setExamName] = useState(data?.user.full_name || '');
  const [examPhone, setExamPhone] = useState(data?.user.phone || '');
  const [examFeedback, setExamFeedback] = useState('');
  const [submittingExam, setSubmittingExam] = useState(false);
  const [submittedAttempt, setSubmittedAttempt] = useState<StudyExamAttempt | null>(null);

  // Payment submission state
  const [payName, setPayName] = useState(data?.user.full_name || '');
  const [payPhone, setPayPhone] = useState(data?.user.phone || '');
  const [payRef, setPayRef] = useState('');
  const [submittingPay, setSubmittingPay] = useState(false);

  useEffect(() => {
    if (data?.user) {
      setExamName((prev) => prev || data.user.full_name || '');
      setExamPhone((prev) => prev || data.user.phone || '');
      setPayName((prev) => prev || data.user.full_name || '');
      setPayPhone((prev) => prev || data.user.phone || '');
    }
  }, [data?.user]);

  const hasFull = Boolean(study?.hasFullAccess);

  const deck = useMemo<QuizQuestion[]>(() => {
    void sessionSeed;
    let pool = (study?.questions ?? []).map(resolveQuestion);
    if (mode === 'practice' && chapterFilter !== 'all') {
      pool = pool.filter((q) => q.chapter === chapterFilter);
    }
    if (mode === 'practice' && queueMode === 'due') {
      const cards = study?.progress.cards ?? {};
      const now = Date.now();
      pool = pool.filter((q) => !cards[q.id] || cards[q.id].due <= now);
    }
    if (mode === 'practice') {
      return pickBalancedSample(pool, 15);
    }
    return pool;
  }, [chapterFilter, queueMode, mode, sessionSeed, resolveQuestion, study?.progress.cards, study?.questions]);

  useEffect(() => {
    setIdx(0);
    setSelectedOption(null);
    setRevealed(false);
    setSelfMarked(null);
    setRatedThisCard(false);
    setResponses([]);
    setSubmittedAttempt(null);
  }, [mode, chapterFilter, queueMode, sessionSeed]);

  const current = idx < deck.length ? deck[idx] : null;
  const chapterNameMap = useMemo(
    () => new Map(SAFINAT_CHAPTERS.map((c) => [c.id, c.title])),
    []
  );

  function chooseMcq(option: string) {
    if (!current || selectedOption !== null) return;
    const ok = option.trim() === current.answer.trim();
    setSelectedOption(option);
    setRevealed(true);
    recordAnswer(current.id, ok);
    setResponses((prev) => [...prev, { qId: current.id, selected: option, correct: ok }]);
  }

  function markFlashcard(ok: boolean) {
    if (!current || selfMarked !== null) return;
    setSelfMarked(ok);
    recordAnswer(current.id, ok);
    setResponses((prev) => [...prev, { qId: current.id, correct: ok }]);
  }

  function handleSrsRate(rating: SrsRating) {
    if (!current) return;
    rateCard(current.id, rating);
    setRatedThisCard(true);
    goNext();
  }

  function goNext() {
    setSelectedOption(null);
    setRevealed(false);
    setSelfMarked(null);
    setRatedThisCard(false);
    setIdx((prev) => prev + 1);
  }

  async function handlePaymentSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!role || !payName.trim() || !payPhone.trim() || !payRef.trim()) return;
    setSubmittingPay(true);
    try {
      const res = await apiFetch<{ payment?: StudyExamPayment }>('/api/study/payments', {
        method: 'POST',
        role,
        body: JSON.stringify({
          full_name: payName.trim(),
          phone: payPhone.trim(),
          transaction_ref: payRef.trim(),
          amount: study?.examSettings.price ?? 200,
        }),
      });
      if (res.payment && firebaseUser?.emailVerified) {
        void syncCloudPayment(res.payment);
      }
      setPayRef('');
      toast.success(t('paymentPendingNote'));
      await refreshStudy();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('error'));
    } finally {
      setSubmittingPay(false);
    }
  }

  async function handleSubmitExam(e: React.FormEvent) {
    e.preventDefault();
    if (!role || responses.length === 0) return;
    setSubmittingExam(true);
    try {
      const res = await apiFetch<{ attempt: StudyExamAttempt }>('/api/study/exam-attempts', {
        method: 'POST',
        role,
        body: JSON.stringify({
          full_name: examName.trim(),
          phone: examPhone.trim(),
          feedback: examFeedback.trim(),
          is_full: mode === 'full' && hasFull,
          responses,
        }),
      });
      if (firebaseUser?.emailVerified) {
        void syncCloudAttempt(res.attempt);
      }
      setSubmittedAttempt(res.attempt);
      toast.success(t('saved'));
      await refreshStudy();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('error'));
    } finally {
      setSubmittingExam(false);
    }
  }

  const latestPendingPay = study?.myPayments.find((p) => p.status === 'pending');

  return (
    <div className="space-y-6 pb-8">
      <PageHeader
        title={t('studyQuiz')}
        sub={
          hasFull
            ? t('paymentApprovedNote')
            : t('examFeeLabel', { price: study?.examSettings.price ?? 200 })
        }
        actions={
          <Button variant="outline" onClick={() => setSessionSeed((s) => s + 1)}>
            <RefreshCw className="size-4" />
            {t('retakeExam')}
          </Button>
        }
      />

      {/* Mode & filters bar */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex rounded-xl bg-muted p-1">
            <button
              type="button"
              onClick={() => setMode('practice')}
              className={cn(
                'whitespace-nowrap rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors',
                mode === 'practice'
                  ? 'bg-primary text-primary-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {t('practiceMode')}
            </button>
            <button
              type="button"
              onClick={() => setMode('full')}
              className={cn(
                'inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors',
                mode === 'full'
                  ? 'bg-primary text-primary-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {!hasFull && <Lock className="size-3.5" />}
              {t('fullExamMode', { n: study?.questions.length ?? 0 })}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={chapterFilter}
              onChange={(e) => setChapterFilter(e.target.value)}
              className="w-auto min-w-[180px]"
            >
              <option value="all">{t('all')}</option>
              {SAFINAT_CHAPTERS.map((ch) => (
                <option key={ch.id} value={ch.id}>
                  {ch.title}
                </option>
              ))}
            </Select>
            <Select
              value={queueMode}
              onChange={(e) => setQueueMode(e.target.value as 'all' | 'due')}
              className="w-auto"
            >
              <option value="all">{t('filterAll')}</option>
              <option value="due">
                {t('filterDue', { n: stats.dueQuestions.length + stats.newQuestions.length })}
              </option>
            </Select>
          </div>
        </div>
      </Card>

      {/* Locked paywall if user chose Full Exam without approved payment */}
      {mode === 'full' && !hasFull ? (
        <Card className="space-y-5 border-gold/45">
          <div className="flex items-start gap-3">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-accent text-accent-foreground">
              <CreditCard className="size-5" />
            </span>
            <div>
              <h2 className="font-display text-xl font-semibold text-foreground">
                {t('unlockFullExam')}
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {t('examFeeLabel', { price: study?.examSettings.price ?? 200 })}
              </p>
              <p className="mt-2 rounded-lg bg-muted/60 p-3 text-sm text-foreground">
                {study?.examSettings.payment_instructions}
              </p>
            </div>
          </div>

          {latestPendingPay ? (
            <div className="rounded-xl border border-warning/35 bg-warning/15 p-4 text-sm text-warning-foreground">
              <p className="font-semibold">{t('paymentPendingNote')}</p>
              <p className="mt-1 text-xs">
                {latestPendingPay.transaction_ref} · {latestPendingPay.amount} {t('birr')}
              </p>
            </div>
          ) : (
            <form onSubmit={handlePaymentSubmit} className="grid gap-3 md:grid-cols-3">
              <Field label={t('fullName')}>
                <Input value={payName} onChange={(e) => setPayName(e.target.value)} required />
              </Field>
              <Field label={t('phone')}>
                <Input value={payPhone} onChange={(e) => setPayPhone(e.target.value)} required />
              </Field>
              <Field label={t('transactionRef')}>
                <Input
                  value={payRef}
                  onChange={(e) => setPayRef(e.target.value)}
                  placeholder="e.g. TLB-829104"
                  required
                />
              </Field>
              <div className="md:col-span-3">
                <Button type="submit" disabled={submittingPay}>
                  {t('submitPayment')}
                </Button>
              </div>
            </form>
          )}
        </Card>
      ) : deck.length === 0 ? (
        <Card>
          <EmptyState
            message={
              lang === 'am'
                ? 'በዚህ ምርጫ ውስጥ የሚከለስ ጥያቄ አልተገኘም። ማጣሪያውን ወደ «ሁሉም ጥያቄዎች» ይቀይሩ።'
                : 'No questions matched this filter. Switch the filter back to All questions.'
            }
          />
        </Card>
      ) : current ? (
        <Card className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <span className="font-mono font-semibold text-primary">
                {idx + 1} / {deck.length}
              </span>
              <span>·</span>
              <span>{chapterNameMap.get(current.chapter) ?? current.chapter}</span>
              <span>·</span>
              <span>{current.type === 'mcq' ? 'MCQ' : 'Flashcard'}</span>
            </div>
            <span className="font-mono text-xs tabular-nums text-muted-foreground">
              {responses.filter((r) => r.correct).length}/{responses.length}
            </span>
          </div>

          <h2 className="font-display text-xl font-semibold leading-snug text-foreground md:text-2xl">
            {current.question}
          </h2>

          {current.type === 'mcq' && current.options ? (
            <div className="grid gap-2.5">
              {current.options.map((opt) => {
                const isPicked = selectedOption === opt;
                const isAnswer = opt.trim() === current.answer.trim();
                let style = 'border-border bg-card hover:bg-muted/60 text-foreground';
                if (revealed) {
                  if (isAnswer) style = 'border-success bg-success/12 text-foreground font-semibold';
                  else if (isPicked) style = 'border-destructive bg-destructive/12 text-destructive';
                  else style = 'border-border bg-card/50 opacity-70';
                }
                return (
                  <button
                    key={opt}
                    type="button"
                    disabled={revealed}
                    onClick={() => chooseMcq(opt)}
                    className={cn(
                      'flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left text-sm transition-colors',
                      style
                    )}
                  >
                    <span>{opt}</span>
                    {revealed && isAnswer && <CheckCircle2 className="size-4 shrink-0 text-success" />}
                    {revealed && isPicked && !isAnswer && (
                      <XCircle className="size-4 shrink-0 text-destructive" />
                    )}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="space-y-4">
              {!revealed ? (
                <Button variant="outline" onClick={() => setRevealed(true)}>
                  <Eye className="size-4" />
                  {t('showAnswer')}
                </Button>
              ) : (
                <div className="space-y-4 rounded-xl border border-primary/20 bg-secondary/40 p-4">
                  <p className="font-display text-lg font-semibold text-foreground">
                    {current.answer}
                  </p>
                  {selfMarked === null && (
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" onClick={() => markFlashcard(true)}>
                        <CheckCircle2 className="size-4" />
                        {t('correctAnswer')}
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => markFlashcard(false)}>
                        <XCircle className="size-4" />
                        {t('wrongAnswer')}
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {revealed && (
            <div className="space-y-4 rounded-xl border border-border bg-muted/45 p-4">
              <p className="text-sm leading-relaxed text-foreground">{current.explanation}</p>

              {(current.type === 'mcq' || selfMarked !== null) && (
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={ratedThisCard}
                      onClick={() => handleSrsRate('hard')}
                    >
                      {t('hardRating')}
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={ratedThisCard}
                      onClick={() => handleSrsRate('good')}
                    >
                      {t('goodRating')}
                    </Button>
                    <Button
                      size="sm"
                      disabled={ratedThisCard}
                      onClick={() => handleSrsRate('easy')}
                    >
                      <Sparkles className="size-3.5" />
                      {t('easyRating')}
                    </Button>
                  </div>
                  <Button size="sm" variant="ghost" onClick={goNext}>
                    <RotateCw className="size-3.5" />
                    {t('nextPage')}
                  </Button>
                </div>
              )}
            </div>
          )}
        </Card>
      ) : (
        <Card className="space-y-5">
          {(() => {
            const correctTotal = responses.filter((r) => r.correct).length;
            const total = responses.length || 1;
            const pct = Math.round((correctTotal / total) * 100);
            return (
              <>
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-4">
                  <div>
                    <h2 className="font-display text-2xl font-semibold text-foreground">
                      {lang === 'am' ? 'ክፍለ-ጊዜው ተጠናቋል!' : 'Session complete!'}
                    </h2>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {correctTotal} / {responses.length} ({pct}%)
                    </p>
                  </div>
                  <Button variant="outline" onClick={() => setSessionSeed((s) => s + 1)}>
                    {t('retakeExam')}
                  </Button>
                </div>

                {submittedAttempt ? (
                  <div className="space-y-3 rounded-xl border border-gold/45 bg-accent/35 p-4">
                    <p className="font-semibold text-foreground">
                      {lang === 'am'
                        ? `ውጤትዎ (${submittedAttempt.score_pct}%) ተመዝግቧል።`
                        : `Your result (${submittedAttempt.score_pct}%) has been recorded.`}
                    </p>
                    {submittedAttempt.certificate_issued_at && (
                      <Link to={`/app/${role}/study/certificate/${submittedAttempt.id}`}>
                        <Button>
                          <Award className="size-4" />
                          {t('viewCertificate')}
                        </Button>
                      </Link>
                    )}
                  </div>
                ) : (
                  <form onSubmit={handleSubmitExam} className="space-y-3">
                    <div className="grid gap-3 md:grid-cols-2">
                      <Field label={t('fullName')}>
                        <Input
                          value={examName}
                          onChange={(e) => setExamName(e.target.value)}
                          required
                        />
                      </Field>
                      <Field label={t('phone')}>
                        <Input
                          value={examPhone}
                          onChange={(e) => setExamPhone(e.target.value)}
                          required
                        />
                      </Field>
                    </div>
                    <Field label={t('yourFeedback')}>
                      <Textarea
                        rows={2}
                        value={examFeedback}
                        onChange={(e) => setExamFeedback(e.target.value)}
                        required
                      />
                    </Field>
                    <Button type="submit" disabled={submittingExam || responses.length === 0}>
                      <Award className="size-4" />
                      {t('submitExamScore')}
                    </Button>
                  </form>
                )}
              </>
            );
          })()}
        </Card>
      )}

      {/* Previous attempts & earned certificates */}
      {study && study.myAttempts.length > 0 && (
        <Card className="space-y-3">
          <h3 className="font-display text-lg font-semibold text-foreground">
            {t('issuedCertificates')}
          </h3>
          <div className="divide-y divide-border">
            {study.myAttempts.map((att) => (
              <div key={att.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm">
                <div>
                  <p className="font-medium text-foreground">
                    {att.correct_count}/{att.total_questions} ({att.score_pct}%) ·{' '}
                    {att.is_full ? (lang === 'am' ? 'ሙሉ ፈተና' : 'Full exam') : lang === 'am' ? 'ልምምድ' : 'Practice'}
                  </p>
                  <p className="text-xs text-muted-foreground">{formatDateTime(att.created_at)}</p>
                </div>
                <div className="flex items-center gap-2">
                  <StatusTag
                    status={att.certificate_issued_at ? 'passed' : 'draft'}
                    label={
                      att.certificate_issued_at
                        ? lang === 'am'
                          ? 'ሰርተፍኬት ተዘጋጅቷል'
                          : 'Certificate Ready'
                        : `${att.score_pct}%`
                    }
                  />
                  {att.certificate_issued_at && (
                    <Link to={`/app/${role}/study/certificate/${att.id}`}>
                      <Button size="sm" variant="outline">
                        <Award className="size-4" />
                        {t('viewCertificate')}
                      </Button>
                    </Link>
                  )}
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}
