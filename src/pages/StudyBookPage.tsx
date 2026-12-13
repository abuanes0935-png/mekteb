import { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  Headphones,
  ImageOff,
  Link2,
  Link2Off,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  X,
} from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { PdfCanvasViewer } from '../components/PdfCanvasViewer.tsx';
import { Button, Card, EmptyState, PageHeader, cn } from '../components/ui.tsx';
import {
  SAFINAT_AUDIO_PARTS,
  SAFINAT_FULL_AUDIO,
  findAudioPartForPage,
  findAudioTrack,
  syncedPageForTrackTime,
  type AudioTrack,
} from '../data/safinatAudio.ts';
import {
  SAFINAT_BOOK_PAGES,
  SAFINAT_BOOK_TRANSLIT,
  SAFINAT_PDF_URL,
} from '../data/safinatBook.ts';
import { useI18n } from '../lib/i18n.tsx';
import { fmtAudioTime, useStudyAudio } from '../lib/studyAudio.tsx';
import { useStudy } from '../lib/studyProgress.tsx';

function pageToIndex(pageNum: number): number {
  const idx = SAFINAT_BOOK_PAGES.findIndex((p) => p.number >= pageNum);
  return idx >= 0 ? idx : SAFINAT_BOOK_PAGES.length - 1;
}

export function StudyBookPage() {
  const { t, lang } = useI18n();
  const [searchParams] = useSearchParams();
  const { study, setBookPage, logEvent } = useStudy();
  const { track, playing, currentTime, duration, playTrack } = useStudyAudio();

  const paramPartId = searchParams.get('part');
  const paramPart = paramPartId ? findAudioTrack(paramPartId) : undefined;
  const paramPageRaw = Number(searchParams.get('page'));
  const savedPage = study?.progress.bookPage ?? 15;
  const startingPage =
    Number.isFinite(paramPageRaw) && paramPageRaw >= 1
      ? Math.min(78, Math.max(1, Math.floor(paramPageRaw)))
      : paramPart
      ? paramPart.startPage
      : savedPage > 1
      ? savedPage
      : 15;

  const [viewMode, setViewMode] = useState<'pdf' | 'pages'>('pdf');
  const [pdfFullscreen, setPdfFullscreen] = useState(false);
  const [totalPdfPages, setTotalPdfPages] = useState<number>(78);
  const [pdfTargetPage, setPdfTargetPage] = useState<number>(startingPage);
  const [index, setIndex] = useState<number>(() => pageToIndex(startingPage));
  const [audioSync, setAudioSync] = useState<boolean>(true);
  const [imgFailed, setImgFailed] = useState(false);

  const lastSyncedPageRef = useRef<number>(startingPage);
  const didAutoplayParamRef = useRef<boolean>(false);

  const page = SAFINAT_BOOK_PAGES[index] ?? SAFINAT_BOOK_PAGES[0];
  const currentViewPage = viewMode === 'pdf' ? pdfTargetPage : page.number;
  const translitLines = SAFINAT_BOOK_TRANSLIT[currentViewPage] ?? SAFINAT_BOOK_TRANSLIT[page.number] ?? [];
  const matchingPart = findAudioPartForPage(currentViewPage);

  // Apply URL ?page= / ?part= / ?autoplay=1
  useEffect(() => {
    if (didAutoplayParamRef.current) return;
    if (paramPart) {
      didAutoplayParamRef.current = true;
      const target =
        Number.isFinite(paramPageRaw) && paramPageRaw >= 1 ? paramPageRaw : paramPart.startPage;
      lastSyncedPageRef.current = target;
      setPdfTargetPage(target);
      setIndex(pageToIndex(target));
      if (searchParams.get('autoplay') === '1' && track?.id !== paramPart.id) {
        playTrack(paramPart);
      }
    }
  }, [paramPart, paramPageRaw, searchParams, track?.id, playTrack]);

  // Continuous Audio -> PDF & Scanned Pages synchronization
  useEffect(() => {
    if (!audioSync || !track || !playing) return;
    const syncedPage = syncedPageForTrackTime(track, currentTime);
    if (syncedPage !== lastSyncedPageRef.current) {
      lastSyncedPageRef.current = syncedPage;
      setPdfTargetPage(syncedPage);
      setIndex(pageToIndex(syncedPage));
    }
  }, [audioSync, track, playing, currentTime]);

  useEffect(() => {
    setImgFailed(false);
    setBookPage(currentViewPage);
    logEvent('book_page', String(currentViewPage));
  }, [currentViewPage, setBookPage, logEvent]);

  function jumpToPage(nextPage: number) {
    const clamped = Math.max(1, Math.min(totalPdfPages, nextPage));
    lastSyncedPageRef.current = clamped;
    setPdfTargetPage(clamped);
    setIndex(pageToIndex(clamped));
  }

  function goScannedIndex(nextIdx: number) {
    const clamped = Math.max(0, Math.min(SAFINAT_BOOK_PAGES.length - 1, nextIdx));
    const pgNum = SAFINAT_BOOK_PAGES[clamped]?.number ?? 1;
    lastSyncedPageRef.current = pgNum;
    setIndex(clamped);
    setPdfTargetPage(pgNum);
  }

  function handleSelectAudioTrack(targetTrack: AudioTrack) {
    const isAlreadyCurrent = track?.id === targetTrack.id;
    playTrack(targetTrack);
    if (audioSync && !isAlreadyCurrent) {
      jumpToPage(targetTrack.startPage);
    } else if (audioSync && isAlreadyCurrent) {
      const synced = syncedPageForTrackTime(targetTrack, currentTime);
      jumpToPage(synced);
    }
  }

  const allTracks: AudioTrack[] = [...SAFINAT_AUDIO_PARTS, SAFINAT_FULL_AUDIO];
  const sameOriginPdfUrl = '/api/study/pdf';
  const sameOriginDownloadUrl = '/api/study/pdf?download=1';

  function renderCompactAudioSyncStrip(compact = false) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1.5 pr-1 text-xs font-semibold text-foreground">
            <Headphones className="size-3.5 text-primary" />
            {!compact && <span className="hidden sm:inline">{t('listenLessons')}</span>}
          </span>
          {allTracks.map((part) => {
            const isSelected = track?.id === part.id;
            const isPlayingThis = isSelected && playing;
            const isPageMatch = part.partNumber !== null && matchingPart.id === part.id;
            return (
              <button
                key={part.id}
                type="button"
                onClick={() => handleSelectAudioTrack(part)}
                title={`${lang === 'am' ? part.title : part.titleEn} (${part.startPage}–${part.endPage})`}
                className={cn(
                  'inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border px-2.5 font-mono text-xs font-semibold transition-colors',
                  isSelected
                    ? 'border-primary bg-primary text-primary-foreground shadow-sm'
                    : isPageMatch
                    ? 'border-primary/60 bg-secondary text-secondary-foreground hover:bg-primary/15'
                    : 'border-border bg-card text-foreground hover:bg-muted'
                )}
              >
                {isPlayingThis ? (
                  <Pause className="size-3 shrink-0" />
                ) : isSelected ? (
                  <Play className="size-3 shrink-0" />
                ) : null}
                <span>{part.shortLabel}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setAudioSync((prev) => !prev)}
            className={cn(
              'inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 text-xs font-medium transition-colors',
              audioSync
                ? 'border-primary/40 bg-secondary text-secondary-foreground'
                : 'border-border bg-card text-muted-foreground hover:text-foreground'
            )}
          >
            {audioSync ? <Link2 className="size-3.5" /> : <Link2Off className="size-3.5" />}
            {audioSync ? t('audioSyncOn') : t('audioSyncOff')}
          </button>

          <span className="inline-flex h-8 items-center rounded-lg border border-border bg-muted/50 px-2.5 font-mono text-xs font-semibold tabular-nums text-foreground">
            {t('syncedToPage', { p: currentViewPage })}
            {track && ` · ${fmtAudioTime(currentTime)}/${fmtAudioTime(duration || track.duration)}`}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 pb-8">
      <PageHeader
        title={t('studyBook')}
        sub={
          viewMode === 'pdf'
            ? `${t('largePdfView')} · ${t('syncedToPage', { p: pdfTargetPage })}`
            : t('pageOf', { n: index + 1, total: SAFINAT_BOOK_PAGES.length })
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => setPdfFullscreen(true)}>
              <Maximize2 className="size-4" />
              {t('openLargePdf')}
            </Button>
            <a
              href={sameOriginDownloadUrl}
              download="safinat-al-naja.pdf"
              className="inline-flex h-10 items-center gap-2 whitespace-nowrap rounded-lg border border-border bg-card px-4 text-sm font-medium text-foreground hover:bg-muted"
            >
              <Download className="size-4" />
              {t('downloadPdf')}
            </a>
          </div>
        }
      />

      {/* Compact 10 Audio + Full Audio strip synced bidirectionally with PDF/Pages */}
      <Card className="p-3">{renderCompactAudioSyncStrip()}</Card>

      {/* Switch between Large PDF Canvas and 65 Scanned Pages + Amharic Transliteration */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl bg-muted p-1">
          <button
            type="button"
            onClick={() => setViewMode('pdf')}
            className={cn(
              'inline-flex items-center gap-2 whitespace-nowrap rounded-lg px-4 py-2 text-xs font-semibold transition-colors',
              viewMode === 'pdf'
                ? 'bg-primary text-primary-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            <FileText className="size-4" />
            {t('largePdfView')}
          </button>
          <button
            type="button"
            onClick={() => setViewMode('pages')}
            className={cn(
              'whitespace-nowrap rounded-lg px-4 py-2 text-xs font-semibold transition-colors',
              viewMode === 'pages'
                ? 'bg-primary text-primary-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {t('scannedPagesView')}
          </button>
        </div>
      </div>

      {viewMode === 'pdf' ? (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
          <PdfCanvasViewer
            url={sameOriginPdfUrl}
            fallbackUrl={SAFINAT_PDF_URL}
            page={pdfTargetPage}
            onPageChange={jumpToPage}
            onTotalPages={setTotalPdfPages}
            className="min-h-[82vh]"
          />

          {/* Synchronized Amharic Transliteration alongside Large PDF */}
          <Card className="h-fit p-4">
            <div className="mb-3 flex items-center justify-between gap-2 border-b border-border pb-2">
              <h2 className="font-display text-base font-semibold text-foreground">
                {t('pageTranslit', { n: pdfTargetPage })}
              </h2>
              <span className="font-mono text-xs font-semibold text-primary">
                {matchingPart.shortLabel}
              </span>
            </div>
            {translitLines.length === 0 ? (
              <EmptyState
                message={
                  lang === 'am'
                    ? 'ይህ የሽፋን / የማውጫ ገጽ ነው። ከገጽ 15–71 የአማርኛ አነባበብ ከPDFው ጋር አብሮ ይታያል።'
                    : 'Cover or table of contents page. Pages 15–71 display synchronized Arabic & Amharic lines.'
                }
              />
            ) : (
              <ol className="max-h-[72vh] divide-y divide-border overflow-y-auto pr-1 text-sm">
                {translitLines.map((line, i) => (
                  <li key={i} className="space-y-1 py-2.5">
                    <p dir="rtl" className="font-arabic text-lg leading-loose text-foreground">
                      {line.ar}
                    </p>
                    <p className="text-xs leading-relaxed text-primary">{line.am}</p>
                  </li>
                ))}
              </ol>
            )}
          </Card>
        </div>
      ) : (
        <Card className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => goScannedIndex(index - 1)}
                disabled={index === 0}
              >
                <ChevronLeft className="size-4" />
                {t('prevPage')}
              </Button>
              <span className="px-2 font-mono text-xs font-semibold tabular-nums text-muted-foreground">
                #{page.number} ({index + 1}/{SAFINAT_BOOK_PAGES.length})
              </span>
              <Button
                variant="outline"
                size="sm"
                onClick={() => goScannedIndex(index + 1)}
                disabled={index >= SAFINAT_BOOK_PAGES.length - 1}
              >
                {t('nextPage')}
                <ChevronRight className="size-4" />
              </Button>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Button
                size="sm"
                variant={track?.id === matchingPart.id ? 'secondary' : 'outline'}
                onClick={() => handleSelectAudioTrack(matchingPart)}
              >
                {track?.id === matchingPart.id && playing ? (
                  <Pause className="size-3.5" />
                ) : (
                  <Play className="size-3.5" />
                )}
                <span>
                  {matchingPart.shortLabel} ({matchingPart.startPage}–{matchingPart.endPage})
                </span>
              </Button>

              <input
                type="range"
                min={0}
                max={SAFINAT_BOOK_PAGES.length - 1}
                value={index}
                onChange={(e) => goScannedIndex(Number(e.target.value))}
                aria-label="Kitab page slider"
                className="w-44 cursor-pointer accent-[var(--primary)] sm:w-56"
              />
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
            <div className="flex min-h-[640px] items-center justify-center overflow-hidden rounded-xl border border-border bg-muted/30 p-3">
              {imgFailed ? (
                <div className="flex flex-col items-center gap-2 py-12 text-center text-sm text-muted-foreground">
                  <ImageOff className="size-8 opacity-60" />
                  <p>
                    {lang === 'am'
                      ? 'የገጹን ምስል መጫን አልተቻለም። PDF በትልቁ ወይም አማርኛ አነባበቡን መመልከት ይችላሉ።'
                      : 'Unable to load the scanned image right now. You can read the transliteration or open the Large PDF.'}
                  </p>
                </div>
              ) : (
                <img
                  src={page.url}
                  alt={`Safinat al-Naja page ${page.number}`}
                  referrerPolicy="no-referrer"
                  onError={() => setImgFailed(true)}
                  className="max-h-[86vh] w-full rounded-lg object-contain shadow-sm"
                />
              )}
            </div>

            <div className="space-y-4">
              <div className="rounded-xl border border-border bg-background/70 p-4">
                <div className="mb-3 flex items-center justify-between gap-2 border-b border-border pb-2">
                  <h2 className="font-display text-base font-semibold text-foreground">
                    {t('pageTranslit', { n: page.number })}
                  </h2>
                  <span className="text-[11px] font-medium text-muted-foreground">
                    {translitLines.length}
                  </span>
                </div>

                {translitLines.length === 0 ? (
                  <EmptyState
                    message={
                      lang === 'am'
                        ? 'ይህ የመጽሐፉ ሽፋን / መግቢያ ገጽ ነው። ወደ ገጽ 15 ሲሄዱ የአማርኛ አነባበቡ ይታያል።'
                        : 'Cover page — turn to page 15 to view synchronized Arabic & Amharic reading.'
                    }
                  />
                ) : (
                  <ol className="max-h-[560px] divide-y divide-border overflow-y-auto pr-1 text-sm">
                    {translitLines.map((line, i) => (
                      <li key={i} className="space-y-1 py-2.5">
                        <p dir="rtl" className="font-arabic text-lg leading-loose text-foreground">
                          {line.ar}
                        </p>
                        <p className="text-xs leading-relaxed text-primary">{line.am}</p>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </div>
          </div>
        </Card>
      )}

      {/* Fullscreen Large PDF Overlay Modal using Canvas (zero Chrome blocking) */}
      {pdfFullscreen && (
        <div className="fixed inset-0 z-50 flex flex-col bg-foreground/75 p-2 backdrop-blur-sm md:p-4">
          <div className="flex flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-lift">
            <div className="space-y-2 border-b border-border px-4 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="font-display text-base font-semibold text-foreground">
                  {t('largePdfView')} · سفينة النجاة · {t('syncedToPage', { p: pdfTargetPage })}
                </h2>
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={sameOriginDownloadUrl}
                    download="safinat-al-naja.pdf"
                    className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-muted"
                  >
                    <Download className="size-4" />
                    {t('downloadPdf')}
                  </a>
                  <Button size="sm" variant="outline" onClick={() => setPdfFullscreen(false)}>
                    <Minimize2 className="size-4" />
                    {t('closeFullscreen')}
                  </Button>
                  <button
                    type="button"
                    onClick={() => setPdfFullscreen(false)}
                    aria-label="Close"
                    className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <X className="size-4" />
                  </button>
                </div>
              </div>
              {renderCompactAudioSyncStrip(true)}
            </div>
            <PdfCanvasViewer
              url={sameOriginPdfUrl}
              fallbackUrl={SAFINAT_PDF_URL}
              page={pdfTargetPage}
              onPageChange={jumpToPage}
              onTotalPages={setTotalPdfPages}
              className="flex-1 rounded-none border-0"
            />
          </div>
        </div>
      )}
    </div>
  );
}
