import { useEffect, useState } from 'react';
import { ArrowLeft, Award, Printer } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { Button, Card, EmptyState } from '../components/ui.tsx';
import { apiFetch, formatDate } from '../lib/api.tsx';
import { useI18n } from '../lib/i18n.tsx';
import type { Role, StudyExamAttempt } from '../shared/types.ts';

export function StudyCertificatePage() {
  const { role, attemptId } = useParams<{ role: Role; attemptId: string }>();
  const { t, lang } = useI18n();
  const [attempt, setAttempt] = useState<StudyExamAttempt | null>(null);
  const [loading, setLoading] = useState(true);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!role || !attemptId) return;
    setLoading(true);
    apiFetch<{ attempt: StudyExamAttempt }>(`/api/study/attempts/${attemptId}`, { role })
      .then((res) => {
        setAttempt(res.attempt);
        setErrMsg(null);
      })
      .catch((err) => setErrMsg(err instanceof Error ? err.message : t('error')))
      .finally(() => setLoading(false));
  }, [role, attemptId, t]);

  if (loading) {
    return (
      <Card>
        <p className="py-12 text-center text-sm text-muted-foreground">{t('viewCertificate')}…</p>
      </Card>
    );
  }

  if (errMsg || !attempt || !attempt.certificate_issued_at) {
    return (
      <Card className="space-y-4">
        <EmptyState message={errMsg || t('noData')} />
        <Link to={`/app/${role}/study/quiz`} aria-label={t('back')}>
          <Button variant="outline" size="sm" className="size-10 p-0" aria-label={t('back')}>
            <ArrowLeft className="size-5 rtl:rotate-180" />
          </Button>
        </Link>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link to={`/app/${role}/study/quiz`} aria-label={t('back')}>
          <Button variant="outline" size="sm" className="size-10 p-0" aria-label={t('back')}>
            <ArrowLeft className="size-5 rtl:rotate-180" />
          </Button>
        </Link>
        <Button onClick={() => window.print()}>
          <Printer className="size-4" />
          {t('printCertificate')}
        </Button>
      </div>

      <section className="mx-auto max-w-3xl rounded-3xl border-4 border-double border-gold bg-card p-8 text-center shadow-lift md:p-12">
        <div className="space-y-2 border-b border-border pb-6">
          <span className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-gold-gradient text-gold-foreground">
            <Award className="size-8" />
          </span>
          <p className="font-arabic text-2xl font-bold text-primary">
            شَهَادَةُ إِتْمَامِ مَتْنِ سَفِينَةِ النَّجَاةِ
          </p>
          <h1 className="font-display text-3xl font-bold text-foreground">
            {lang === 'am' ? 'የምስክር ወረቀት (Certificate of Completion)' : 'Certificate of Mastery'}
          </h1>
          <p className="text-sm text-muted-foreground">{t('alfewzCredit')}</p>
        </div>

        <div className="space-y-4 py-8">
          <p className="text-sm text-muted-foreground">
            {lang === 'am'
              ? 'ይህ የምስክር ወረቀት የተሰጠው ለ፦'
              : 'This certifies that'}
          </p>
          <p className="font-display text-3xl font-bold text-primary md:text-4xl">
            {attempt.full_name}
          </p>
          <p className="mx-auto max-w-xl text-sm leading-relaxed text-foreground">
            {lang === 'am'
              ? `የሰፊነቱ ነጃህ የፊቅህ ትምህርት ሙሉ ፈተናን በማጠናቀቅ ${attempt.score_pct}% (${attempt.correct_count}/${attempt.total_questions}) ውጤት ስላስመዘገቡ ይህ ሰርተፍኬት ተሰጥቷቸዋል።`
              : `has successfully completed the full Safinat al-Naja assessment with a verified score of ${attempt.score_pct}% (${attempt.correct_count}/${attempt.total_questions}).`}
          </p>
        </div>

        <div className="grid gap-6 border-t border-border pt-6 text-xs text-muted-foreground sm:grid-cols-3">
          <div>
            <p className="font-semibold text-foreground">{formatDate(attempt.certificate_issued_at)}</p>
            <p className="mt-0.5">{t('date')}</p>
          </div>
          <div>
            <p className="font-mono font-semibold text-foreground">{attempt.score_pct}%</p>
            <p className="mt-0.5">{t('score')}</p>
          </div>
          <div>
            <p className="font-semibold text-foreground">Ustaz Abu Anas</p>
            <p className="mt-0.5">Al-Falah Quran Center</p>
          </div>
        </div>
      </section>
    </div>
  );
}
