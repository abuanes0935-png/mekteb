import { useMemo, useState } from 'react';
import {
  Award,
  BookOpen,
  CheckCircle2,
  FileText,
  Flame,
  Headphones,
  HelpCircle,
  Sparkles,
  Target,
} from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { SafinatAiAssistant } from '../components/SafinatAiAssistant.tsx';
import { Button, Card, EmptyState, Modal, PageHeader, StatCard, StatusTag } from '../components/ui.tsx';
import { SAFINAT_CHAPTERS } from '../data/safinatChapters.ts';
import type { QuizQuestion } from '../data/safinatQuestions.ts';
import { useI18n } from '../lib/i18n.tsx';
import { useStudy } from '../lib/studyProgress.tsx';
import type { Role } from '../shared/types.ts';

type KpiBucket = 'due' | 'new' | 'mastered' | 'accuracy' | null;

export function StudyHomePage() {
  const { role } = useParams<{ role: Role }>();
  const { t, lang } = useI18n();
  const { study, stats, loading } = useStudy();
  const navigate = useNavigate();
  const [modalBucket, setModalBucket] = useState<KpiBucket>(null);

  const chapterTitleMap = useMemo(
    () => new Map(SAFINAT_CHAPTERS.map((c) => [c.id, c.title])),
    []
  );

  if (loading || !study) {
    return (
      <Card>
        <p className="py-10 text-center text-sm text-muted-foreground">{t('studyHome')}…</p>
      </Card>
    );
  }

  const streak = study.progress.streak ?? 0;
  const readCount = study.progress.read.length;
  const masteryPct =
    stats.totalQuestions > 0
      ? Math.round((stats.studiedCount / stats.totalQuestions) * 100)
      : 0;
  const certAttempt = study.myAttempts.find((a) => a.certificate_issued_at);

  const modalQuestions: QuizQuestion[] =
    modalBucket === 'due'
      ? stats.dueQuestions
      : modalBucket === 'new'
      ? stats.newQuestions
      : modalBucket === 'mastered'
      ? stats.masteredQuestions
      : [];

  const modalTitle =
    modalBucket === 'due'
      ? t('dueToday')
      : modalBucket === 'new'
      ? t('newCards')
      : modalBucket === 'mastered'
      ? t('masteredCards')
      : t('accuracyRate');

  const shortcuts = [
    {
      to: `/app/${role}/study/library`,
      icon: BookOpen,
      title: t('studyLibrary'),
      meta: `${t('chapterCount', { n: SAFINAT_CHAPTERS.length })} · ${t('sectionsRead', { n: readCount })}`,
      desc:
        lang === 'am'
          ? '10 ምዕራፎች (ዘካ እና ሐጅ ተጨምረው) — የዐረብኛ መትን፣ በአማርኛ አነባበብ፣ ትርጉም እና ማብራሪያ።'
          : '10 complete chapters including Zakah & Hajj with Arabic Matn, Amharic phonetics, translation, and explanation.',
    },
    {
      to: `/app/${role}/study/book`,
      icon: FileText,
      title: t('studyBook'),
      meta: lang === 'am' ? 'PDF በትልቁ · 65 ገጾች' : 'Large PDF · 65 pages',
      desc:
        lang === 'am'
          ? 'ሙሉውን የሰፊና ኪታብ PDF በትልቁ ይክፈቱ ወይም ገጽ በገጽ ከአማርኛ አነባበብ ጋር ያንብቡ።'
          : 'Open the full Kitab PDF in large view or browse 65 scanned pages with line-by-line Amharic reading.',
    },
    {
      to: `/app/${role}/study/audio`,
      icon: Headphones,
      title: t('studyAudio'),
      meta: t('listenLessons'),
      desc:
        lang === 'am'
          ? 'በኡስታዝ አህመድ ኡመር የተሰጡ 10 የድምፅ ትምህርቶች (01–10) እና ሙሉ ድምፅ ከPDF ገጾች ጋር የተመሳሰሉ።'
          : '10 audio lessons (01–10) plus full audio by Ustaz Ahmed Umer, compactly organized and synced with the PDF.',
    },
    {
      to: `/app/${role}/study/quiz`,
      icon: HelpCircle,
      title: t('studyQuiz'),
      meta: lang === 'am' ? `${stats.totalQuestions} ጥያቄዎች · SM-2` : `${stats.totalQuestions} questions · SM-2`,
      desc:
        lang === 'am'
          ? 'በነፃ 15 ጥያቄዎች ይለማመዱ ወይም ሙሉ ፈተናውን ወስደው 80%+ ሲያመጡ ሰርተፍኬት ያግኙ።'
          : 'Practice 15 free balanced questions or unlock the full exam and earn your certificate at 80%+.',
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('studyHome')}
        sub={t('studyHeroSub')}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link to={`/app/${role}/study/library`}>
              <Button variant="outline">
                <BookOpen className="size-4" />
                {t('openKitab')}
              </Button>
            </Link>
            <Link to={`/app/${role}/study/quiz`}>
              <Button>
                <Sparkles className="size-4" />
                {t('startSrsQuiz')}
              </Button>
            </Link>
          </div>
        }
      />

      <section className="overflow-hidden rounded-2xl border border-gold/35 bg-hero p-6 text-white shadow-lift md:p-8">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-2">
            <p className="text-xs font-semibold tracking-[0.12em] text-[#F0CE68]">
              سَفِينَةُ النَّجَاةِ · SAFINAT AL-NAJA
            </p>
            <h2 className="font-display text-2xl font-semibold md:text-3xl">
              {lang === 'am'
                ? 'ሰፊነቱ አነ-ነጃ የፊቅህ ጥናት ማዕከል'
                : 'Safinat al-Naja Mastery & Review Hub'}
            </h2>
            <p className="max-w-2xl text-sm opacity-90">{t('alfewzCredit')}</p>
          </div>
          <div className="flex items-center gap-3 rounded-xl border border-white/15 bg-black/20 px-4 py-3">
            <Flame className="size-5 text-[#F0CE68]" />
            <div>
              <p className="font-display text-xl font-bold tabular-nums">{streak}</p>
              <p className="text-xs opacity-80">{t('studyStreak', { n: streak })}</p>
            </div>
          </div>
        </div>

        <div className="mt-6 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="opacity-90">
              {lang === 'am'
                ? `የተጠኑ ጥያቄዎች፦ ${stats.studiedCount} / ${stats.totalQuestions} (${masteryPct}%)`
                : `Studied questions: ${stats.studiedCount} / ${stats.totalQuestions} (${masteryPct}%)`}
            </span>
            <span className="font-mono tabular-nums opacity-90">
              {t('sectionsRead', { n: `${readCount} / ${stats.totalSections}` })}
            </span>
          </div>
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-white/15">
            <div
              className="h-full rounded-full bg-[#F0CE68] transition-all"
              style={{ width: `${Math.min(100, masteryPct)}%` }}
            />
          </div>
        </div>
      </section>

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label={t('dueToday')}
          value={stats.dueQuestions.length}
          icon={Target}
          hint={t('viewDetails')}
          onClick={() => setModalBucket('due')}
        />
        <StatCard
          label={t('newCards')}
          value={stats.newQuestions.length}
          icon={Sparkles}
          hint={t('viewDetails')}
          onClick={() => setModalBucket('new')}
        />
        <StatCard
          label={t('masteredCards')}
          value={stats.masteredQuestions.length}
          icon={CheckCircle2}
          hint={t('viewDetails')}
          onClick={() => setModalBucket('mastered')}
        />
        <StatCard
          label={t('accuracyRate')}
          value={`${stats.accuracyPct}%`}
          icon={Award}
          hint={t('viewDetails')}
          onClick={() => setModalBucket('accuracy')}
        />
      </section>

      {certAttempt && (
        <Card className="flex flex-wrap items-center justify-between gap-4 border-gold/45 bg-accent/40">
          <div className="flex items-center gap-3">
            <span className="flex size-11 items-center justify-center rounded-xl bg-gold-gradient text-gold-foreground">
              <Award className="size-6" />
            </span>
            <div>
              <h3 className="font-display text-lg font-semibold text-foreground">
                {lang === 'am'
                  ? `እንኳን ደስ አለዎት! ${certAttempt.score_pct}% በማምጣት ሰርተፍኬት አግኝተዋል`
                  : `Certificate Earned — ${certAttempt.score_pct}% on Full Exam`}
              </h3>
              <p className="text-xs text-muted-foreground">
                {certAttempt.full_name} · {certAttempt.correct_count}/{certAttempt.total_questions}
              </p>
            </div>
          </div>
          <Link to={`/app/${role}/study/certificate/${certAttempt.id}`}>
            <Button>
              <Award className="size-4" />
              {t('viewCertificate')}
            </Button>
          </Link>
        </Card>
      )}

      <section className="grid gap-4 md:grid-cols-2">
        {shortcuts.map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.to}
              to={item.to}
              className="group rounded-2xl border border-border bg-card p-5 shadow-soft transition-all hover:-translate-y-0.5 hover:border-primary/45 hover:shadow-lift"
            >
              <div className="flex items-start gap-4">
                <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-secondary text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                  <Icon className="size-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-display text-lg font-semibold text-foreground">
                      {item.title}
                    </h3>
                    <span className="text-xs font-medium text-primary">{item.meta}</span>
                  </div>
                  <p className="mt-1.5 text-sm text-muted-foreground">{item.desc}</p>
                </div>
              </div>
            </Link>
          );
        })}
      </section>

      <section>
        <SafinatAiAssistant
          onSelectChapter={(chId) => navigate(`/app/${role}/study/library?chapter=${chId}`)}
        />
      </section>

      <Modal
        open={modalBucket !== null}
        onClose={() => setModalBucket(null)}
        title={modalTitle}
        maxWidth="max-w-2xl"
      >
        {modalBucket === 'accuracy' ? (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-3 rounded-xl bg-muted/50 p-3 text-center">
              <div>
                <p className="text-xs text-muted-foreground">{t('total')}</p>
                <p className="font-display text-xl font-semibold tabular-nums">
                  {study.progress.results.length}
                </p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">{t('passed')}</p>
                <p className="font-display text-xl font-semibold tabular-nums text-success">
                  {study.progress.results.filter((r) => r.correct).length}
                </p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">{t('accuracyRate')}</p>
                <p className="font-display text-xl font-semibold tabular-nums">
                  {stats.accuracyPct}%
                </p>
              </div>
            </div>
            {study.progress.results.length === 0 ? (
              <EmptyState />
            ) : (
              <ul className="max-h-72 divide-y divide-border overflow-y-auto text-sm">
                {[...study.progress.results]
                  .reverse()
                  .slice(0, 30)
                  .map((r, idx) => (
                    <li key={`${r.qId}-${idx}`} className="flex items-center justify-between gap-3 py-2">
                      <span className="font-mono text-xs text-muted-foreground">{r.qId}</span>
                      <StatusTag
                        status={r.correct ? 'accepted' : 'returned'}
                        label={r.correct ? t('correctAnswer') : t('wrongAnswer')}
                      />
                    </li>
                  ))}
              </ul>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {modalQuestions.length === 0 ? (
              <EmptyState />
            ) : (
              <ul className="max-h-80 divide-y divide-border overflow-y-auto text-sm">
                {modalQuestions.slice(0, 40).map((q) => (
                  <li key={q.id} className="flex items-start justify-between gap-3 py-2.5">
                    <div className="min-w-0">
                      <p className="font-medium text-foreground">{q.question}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {chapterTitleMap.get(q.chapter) ?? q.chapter}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setModalBucket(null);
                        navigate(`/app/${role}/study/quiz?chapter=${q.chapter}`);
                      }}
                    >
                      {t('open')}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
