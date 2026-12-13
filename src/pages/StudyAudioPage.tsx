import { FileText, Headphones, Pause, Play } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { Button, Card, PageHeader, cn } from '../components/ui.tsx';
import { SAFINAT_AUDIO_PARTS, SAFINAT_FULL_AUDIO } from '../data/safinatAudio.ts';
import { useI18n } from '../lib/i18n.tsx';
import { fmtAudioTime, useStudyAudio } from '../lib/studyAudio.tsx';
import { useStudy } from '../lib/studyProgress.tsx';
import type { Role } from '../shared/types.ts';

export function StudyAudioPage() {
  const { role } = useParams<{ role: Role }>();
  const { t, lang } = useI18n();
  const { study } = useStudy();
  const { track, playing, currentTime, duration, rate, playTrack, seekTo, cycleRate } =
    useStudyAudio();

  const fullSaved = study?.progress.audioPos[SAFINAT_FULL_AUDIO.id] ?? 0;
  const fullActive = track?.id === SAFINAT_FULL_AUDIO.id;

  return (
    <div className="space-y-5 pb-8">
      <PageHeader
        title={t('studyAudio')}
        sub={t('audioPartsTitle')}
        actions={
          <Link to={`/app/${role}/study/book`}>
            <Button variant="outline">
              <FileText className="size-4" />
              {t('openScannedBook')}
            </Button>
          </Link>
        }
      />

      {/* Compact Full Continuous Audio Bar (plays right inside this card) */}
      <Card
        className={cn(
          'space-y-2.5 p-4 transition-colors',
          fullActive && 'border-primary ring-2 ring-primary/15'
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-secondary text-primary">
              <Headphones className="size-5" />
            </span>
            <div>
              <p className="font-display text-base font-semibold text-foreground">
                {lang === 'am' ? SAFINAT_FULL_AUDIO.title : SAFINAT_FULL_AUDIO.titleEn}
              </p>
              <p className="text-xs text-muted-foreground">
                {lang === 'am' ? SAFINAT_FULL_AUDIO.subtitle : SAFINAT_FULL_AUDIO.subtitleEn}
                {fullActive
                  ? ` · ${fmtAudioTime(currentTime)} / ${fmtAudioTime(duration || SAFINAT_FULL_AUDIO.duration)}`
                  : fullSaved > 5
                  ? ` · ${t('resumeFrom', { t: fmtAudioTime(fullSaved) })}`
                  : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {fullActive && (
              <button
                type="button"
                onClick={cycleRate}
                className="h-9 rounded-lg border border-border px-2.5 font-mono text-xs font-semibold text-foreground hover:bg-muted"
              >
                {rate}×
              </button>
            )}
            <Link
              to={`/app/${role}/study/book?page=${SAFINAT_FULL_AUDIO.startPage}&part=${SAFINAT_FULL_AUDIO.id}`}
              className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-muted"
            >
              <FileText className="size-3.5 text-primary" />
              {t('openInPdf', { p: SAFINAT_FULL_AUDIO.startPage })}
            </Link>
            <Button size="sm" onClick={() => playTrack(SAFINAT_FULL_AUDIO)}>
              {fullActive && playing ? <Pause className="size-4" /> : <Play className="size-4" />}
              <span>{SAFINAT_FULL_AUDIO.shortLabel}</span>
            </Button>
          </div>
        </div>

        {fullActive && (
          <input
            type="range"
            min={0}
            max={Math.max(1, Math.floor(duration || SAFINAT_FULL_AUDIO.duration))}
            value={Math.floor(currentTime)}
            onChange={(e) => seekTo(Number(e.target.value))}
            aria-label="Full audio progress"
            className="h-1.5 w-full cursor-pointer accent-[var(--primary)]"
          />
        )}
      </Card>

      {/* Compact 10 Audio Tiles (01..10) — clicking play starts right inside the card */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
        {SAFINAT_AUDIO_PARTS.map((part) => {
          const isActive = track?.id === part.id;
          const isPlaying = isActive && playing;
          const saved = study?.progress.audioPos[part.id] ?? 0;
          const totalDur = isActive ? duration || part.duration : part.duration;
          return (
            <Card
              key={part.id}
              className={cn(
                'flex flex-col justify-between gap-2 p-3 transition-colors',
                isActive && 'border-primary bg-secondary/25 ring-1 ring-primary/20'
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-base font-bold text-primary">
                  {part.shortLabel}
                </span>
                <button
                  type="button"
                  onClick={() => playTrack(part)}
                  aria-label={part.title}
                  className={cn(
                    'flex size-8 items-center justify-center rounded-lg transition-colors',
                    isPlaying
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-secondary text-primary hover:bg-primary hover:text-primary-foreground'
                  )}
                >
                  {isPlaying ? <Pause className="size-4" /> : <Play className="size-4" />}
                </button>
              </div>

              <div className="space-y-0.5 text-[11px] text-muted-foreground">
                <p className="truncate font-medium text-foreground">
                  {lang === 'am' ? part.title : part.titleEn}
                </p>
                <p className="font-mono tabular-nums">
                  {isActive
                    ? `${fmtAudioTime(currentTime)} / ${fmtAudioTime(totalDur)}`
                    : `${t('syncedToPage', { p: `${part.startPage}–${part.endPage}` })}${
                        saved > 5 ? ` · ${fmtAudioTime(saved)}` : ''
                      }`}
                </p>
              </div>

              {isActive && (
                <input
                  type="range"
                  min={0}
                  max={Math.max(1, Math.floor(totalDur))}
                  value={Math.floor(currentTime)}
                  onChange={(e) => seekTo(Number(e.target.value))}
                  aria-label={`${part.title} progress`}
                  className="h-1 w-full cursor-pointer accent-[var(--primary)]"
                />
              )}

              <Link
                to={`/app/${role}/study/book?page=${part.startPage}&part=${part.id}&autoplay=1`}
                className="inline-flex items-center justify-center gap-1 whitespace-nowrap rounded-lg border border-border bg-background px-2 py-1 text-[11px] font-medium text-foreground hover:border-primary/40 hover:text-primary"
              >
                <FileText className="size-3" />
                {t('openInPdf', { p: part.startPage })}
              </Link>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
