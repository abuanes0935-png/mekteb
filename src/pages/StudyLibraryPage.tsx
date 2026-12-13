import { useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Circle,
  FileText,
  Headphones,
  HelpCircle,
  Pause,
  Play,
  Sparkles,
} from 'lucide-react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { SafinatAiAssistant } from '../components/SafinatAiAssistant.tsx';
import { Button, Card, Modal, PageHeader, cn } from '../components/ui.tsx';
import { SAFINAT_AUDIO_PARTS, SAFINAT_FULL_AUDIO } from '../data/safinatAudio.ts';
import { SAFINAT_CHAPTERS } from '../data/safinatChapters.ts';
import { useI18n } from '../lib/i18n.tsx';
import { fmtAudioTime, useStudyAudio } from '../lib/studyAudio.tsx';
import { useStudy } from '../lib/studyProgress.tsx';
import type { Role } from '../shared/types.ts';

export function StudyLibraryPage() {
  const { role } = useParams<{ role: Role }>();
  const [searchParams] = useSearchParams();
  const { t, lang } = useI18n();
  const { study, toggleRead, resolveSection } = useStudy();
  const { track, playing, currentTime, duration, playTrack } = useStudyAudio();

  const paramChapter = searchParams.get('chapter');
  const [activeChapterId, setActiveChapterId] = useState(
    SAFINAT_CHAPTERS.find((c) => c.id === paramChapter)?.id ?? SAFINAT_CHAPTERS[0].id
  );
  const [aiOpen, setAiOpen] = useState(false);
  const [aiSeed, setAiSeed] = useState('');

  const chapter = SAFINAT_CHAPTERS.find((c) => c.id === activeChapterId) ?? SAFINAT_CHAPTERS[0];
  const readSet = new Set(study?.progress.read ?? []);
  const allTracks = [...SAFINAT_AUDIO_PARTS, SAFINAT_FULL_AUDIO];
  const activePart = track ?? SAFINAT_AUDIO_PARTS[0];

  return (
    <div className="space-y-5 pb-8">
      <PageHeader
        title={t('studyLibrary')}
        sub={t('alfewzCredit')}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link to={`/app/${role}/study/book?page=${activePart.startPage}&part=${activePart.id}`}>
              <Button variant="outline">
                <FileText className="size-4" />
                {t('openInPdf', { p: activePart.startPage })}
              </Button>
            </Link>
            <Link to={`/app/${role}/study/quiz?chapter=${chapter.id}`}>
              <Button>
                <HelpCircle className="size-4" />
                {t('chapterQuiz')}
              </Button>
            </Link>
            <Button variant="outline" onClick={() => setAiOpen(true)}>
              <Sparkles className="size-4 text-primary" />
              {t('aiHelperOpenFloating')}
            </Button>
          </div>
        }
      />

      {/* Compact single-row 10-Audio + Full selector strip */}
      <Card className="p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1.5 pr-1 text-xs font-semibold text-foreground">
              <Headphones className="size-3.5 text-primary" />
              {t('listenLessons')}
            </span>
            {allTracks.map((part) => {
              const isSelected = track?.id === part.id;
              const isPlaying = isSelected && playing;
              return (
                <button
                  key={part.id}
                  type="button"
                  onClick={() => playTrack(part)}
                  title={`${lang === 'am' ? part.title : part.titleEn} (${part.startPage}–${part.endPage})`}
                  className={cn(
                    'inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border px-2.5 font-mono text-xs font-semibold transition-colors',
                    isSelected
                      ? 'border-primary bg-primary text-primary-foreground shadow-sm'
                      : 'border-border bg-card text-foreground hover:bg-muted'
                  )}
                >
                  {isPlaying ? (
                    <Pause className="size-3 shrink-0" />
                  ) : isSelected ? (
                    <Play className="size-3 shrink-0" />
                  ) : null}
                  <span>{part.shortLabel}</span>
                </button>
              );
            })}
          </div>
          <Link
            to={`/app/${role}/study/book?page=${activePart.startPage}&part=${activePart.id}`}
            className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-primary hover:underline"
          >
            <FileText className="size-3.5" />
            {t('syncedToPage', { p: `${activePart.startPage}–${activePart.endPage}` })}
            {track && ` · ${fmtAudioTime(currentTime)}/${fmtAudioTime(duration || track.duration)}`}
          </Link>
        </div>
      </Card>

      {/* 10-chapter selector */}
      <div className="flex flex-wrap gap-2">
        {SAFINAT_CHAPTERS.map((ch, idx) => {
          const chReadCount = ch.sections.filter((s) => readSet.has(s.id)).length;
          const active = ch.id === chapter.id;
          return (
            <button
              key={ch.id}
              type="button"
              onClick={() => setActiveChapterId(ch.id)}
              className={cn(
                'inline-flex items-center gap-2 whitespace-nowrap rounded-lg border px-3 py-2 text-xs font-medium transition-colors',
                active
                  ? 'border-primary bg-primary text-primary-foreground shadow-sm'
                  : 'border-border bg-card text-foreground hover:bg-muted'
              )}
            >
              <span className="font-mono opacity-75">{idx + 1}.</span>
              <span>{ch.title}</span>
              <span className={cn('font-mono text-[11px] tabular-nums', active ? 'opacity-90' : 'text-muted-foreground')}>
                {chReadCount}/{ch.sections.length}
              </span>
            </button>
          );
        })}
      </div>

      {/* Chapter header card */}
      <Card className="bg-muted/35">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-semibold text-primary">
              {chapter.sections.length} {lang === 'am' ? 'ክፍሎች' : 'sections'}
            </p>
            <h2 className="mt-1 font-display text-2xl font-semibold text-foreground">
              {chapter.title}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">{chapter.summary}</p>
          </div>
          <p dir="rtl" className="font-arabic text-2xl font-bold text-primary">
            {chapter.arabicTitle}
          </p>
        </div>
      </Card>

      {/* Sections */}
      <div className="space-y-4">
        {chapter.sections.map((rawSec) => {
          const sec = resolveSection(rawSec);
          const isRead = readSet.has(sec.id);
          return (
            <Card key={sec.id} className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
                <div className="flex items-center gap-2.5">
                  <BookOpen className="size-4 shrink-0 text-primary" />
                  <h3 className="font-display text-lg font-semibold text-foreground">
                    {sec.title}
                  </h3>
                  <span
                    className={cn(
                      'text-xs font-medium',
                      sec.reviewStatus === 'approved' ? 'text-success' : 'text-muted-foreground'
                    )}
                  >
                    · {sec.reviewStatus === 'approved' ? t('reviewApproved') : t('reviewPending')}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setAiSeed(
                        lang === 'am'
                          ? `ስለ "${chapter.title}" (${sec.title}) በግልጽ አብራራልኝ፦ ${sec.arabic.slice(0, 120)}`
                          : `Explain "${sec.title}" (${chapter.title}): ${sec.arabic.slice(0, 120)}`
                      );
                      setAiOpen(true);
                    }}
                  >
                    <Sparkles className="size-3.5 text-primary" />
                    {t('askAiAboutSection')}
                  </Button>
                  <Button
                    size="sm"
                    variant={isRead ? 'secondary' : 'outline'}
                    onClick={() => toggleRead(sec.id, chapter.id)}
                  >
                    {isRead ? (
                      <CheckCircle2 className="size-4 text-success" />
                    ) : (
                      <Circle className="size-4" />
                    )}
                    {isRead ? t('markedRead') : t('markAsRead')}
                  </Button>
                </div>
              </div>

              <div className="rounded-xl bg-muted/45 p-4">
                <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  {t('arabicMatn')}
                </p>
                <p dir="rtl" className="font-arabic text-xl leading-[2.25] text-foreground md:text-2xl">
                  {sec.arabic}
                </p>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="rounded-xl border border-border bg-background/60 p-4">
                  <p className="mb-1.5 text-xs font-semibold text-primary">
                    {t('amharicPhonetic')}
                  </p>
                  <p className="text-sm leading-relaxed text-foreground">{sec.phonetic}</p>
                </div>

                <div className="rounded-xl border border-border bg-background/60 p-4">
                  <p className="mb-1.5 text-xs font-semibold text-primary">
                    {t('amharicTranslation')}
                  </p>
                  <p className="text-sm leading-relaxed text-foreground">{sec.translation}</p>
                </div>
              </div>

              <div className="rounded-xl border border-primary/15 bg-secondary/45 p-4">
                <p className="mb-1 text-xs font-semibold text-secondary-foreground">
                  {t('fiqhExplanation')}
                </p>
                <p className="text-sm leading-relaxed text-foreground">{sec.explanation}</p>
              </div>
            </Card>
          );
        })}
      </div>

      <Modal
        open={aiOpen}
        onClose={() => setAiOpen(false)}
        title={t('aiHelperTitle')}
        maxWidth="max-w-2xl"
      >
        <SafinatAiAssistant
          activeChapterId={chapter.id}
          initialPrompt={aiSeed}
          compact
          onSelectChapter={(chId) => {
            setActiveChapterId(chId);
            setAiOpen(false);
          }}
        />
      </Modal>
    </div>
  );
}
