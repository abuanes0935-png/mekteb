import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Award,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  Download,
  Eye,
  FileText,
  Headphones,
  HelpCircle,
  ImageOff,
  Link2,
  Link2Off,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  Volume2,
  X,
  XCircle,
} from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { CENTER_LOGO_URL } from '../lib/centerAssets.ts';
import { PdfCanvasViewer } from '../components/PdfCanvasViewer.tsx';
import { PWAInstallButton } from '../components/PWAControls.tsx';
import { SafinatAiAssistant } from '../components/SafinatAiAssistant.tsx';
import { Button, Card, EmptyState, LanguageSwitch, Modal, Select, cn } from '../components/ui.tsx';
import {
  SAFINAT_AUDIO_PARTS,
  SAFINAT_FULL_AUDIO,
  findAudioPartForPage,
  syncedPageForTrackTime,
  type AudioTrack,
} from '../data/safinatAudio.ts';
import {
  SAFINAT_BOOK_PAGES,
  SAFINAT_BOOK_TRANSLIT,
  SAFINAT_PDF_URL,
} from '../data/safinatBook.ts';
import { SAFINAT_CHAPTERS } from '../data/safinatChapters.ts';
import {
  SAFINAT_QUESTIONS,
  pickBalancedSample,
  type QuizQuestion,
} from '../data/safinatQuestions.ts';
import { useI18n } from '../lib/i18n.tsx';
import { usePageSeo } from '../lib/seo.ts';

type KitabTab = 'chapters' | 'audio' | 'book' | 'quiz' | 'ai';

const VALID_TABS: KitabTab[] = ['chapters', 'audio', 'book', 'quiz', 'ai'];
const PUBLIC_READ_KEY = 'alfewz_public_safinat_read_v1';

function fmtTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function pageToScannedIndex(pageNum: number): number {
  const idx = SAFINAT_BOOK_PAGES.findIndex((p) => p.number >= pageNum);
  return idx >= 0 ? idx : SAFINAT_BOOK_PAGES.length - 1;
}

export function PublicSafinatPage() {
  const { t, lang } = useI18n();
  const [searchParams, setSearchParams] = useSearchParams();

  const paramTab = searchParams.get('tab') as KitabTab | null;
  const initialTab: KitabTab = paramTab && VALID_TABS.includes(paramTab) ? paramTab : 'chapters';
  const paramChapter = searchParams.get('chapter');
  const initialChapterId =
    SAFINAT_CHAPTERS.find((c) => c.id === paramChapter)?.id ?? SAFINAT_CHAPTERS[0].id;
  const paramPage = Number(searchParams.get('page'));
  const initialPage =
    Number.isFinite(paramPage) && paramPage >= 1 && paramPage <= 78 ? Math.floor(paramPage) : 15;

  const [tab, setTab] = useState<KitabTab>(initialTab);
  const [activeChapterId, setActiveChapterId] = useState<string>(initialChapterId);
  const [searchQuery, setSearchQuery] = useState('');
  const [readIds, setReadIds] = useState<string[]>(() => {
    try {
      const raw = window.localStorage.getItem(PUBLIC_READ_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  });

  // AI Drawer + Seed Prompt
  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);
  const [aiPromptSeed, setAiPromptSeed] = useState('');

  // Standalone Public Audio Player State
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [activeTrack, setActiveTrack] = useState<AudioTrack | null>(null);
  const [audioPlaying, setAudioPlaying] = useState(false);
  const [audioTime, setAudioTime] = useState(0);
  const [audioDuration, setAudioDuration] = useState(0);
  const [audioRate, setAudioRate] = useState<number>(1);
  const [audioSync, setAudioSync] = useState(true);

  // PDF & Scanned Pages State
  const [bookViewMode, setBookViewMode] = useState<'pdf' | 'pages'>('pdf');
  const [pdfFullscreen, setPdfFullscreen] = useState(false);
  const [totalPdfPages, setTotalPdfPages] = useState(78);
  const [pdfPage, setPdfPage] = useState(initialPage);
  const [scannedIdx, setScannedIdx] = useState(() => pageToScannedIndex(initialPage));
  const [imgFailed, setImgFailed] = useState(false);
  const lastSyncedPageRef = useRef(initialPage);

  // Free Practice Quiz State
  const [quizChapter, setQuizChapter] = useState<string>('all');
  const [quizSeed, setQuizSeed] = useState(1);
  const [quizIdx, setQuizIdx] = useState(0);
  const [selectedOption, setSelectedOption] = useState<string | null>(null);
  const [shortRevealed, setShortRevealed] = useState(false);
  const [shortSelfScore, setShortSelfScore] = useState<boolean | null>(null);
  const [quizScore, setQuizScore] = useState<{ answered: number; correct: number }>({
    answered: 0,
    correct: 0,
  });

  useEffect(() => {
    if (paramTab && VALID_TABS.includes(paramTab)) {
      setTab(paramTab);
    }
  }, [paramTab]);

  useEffect(() => {
    if (paramChapter && SAFINAT_CHAPTERS.some((c) => c.id === paramChapter)) {
      setActiveChapterId(paramChapter);
    }
  }, [paramChapter]);

  const activeChapter =
    SAFINAT_CHAPTERS.find((c) => c.id === activeChapterId) ?? SAFINAT_CHAPTERS[0];

  // Dynamic SEO + JSON-LD for Safinat Digital Kitab
  const kitabSeoSchema = useMemo(
    () => ({
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'Book',
          name: 'Safinat al-Naja (سفينة النجاة) — Al-Falah Digital Kitab & Audio Companion',
          alternateName: 'ሰፊነቱ አነ-ነጃ ዲጂታል ኪታብ',
          author: {
            '@type': 'Person',
            name: 'Imam Salim ibn Sumayr al-Hadrami',
          },
          translator: {
            '@type': 'Person',
            name: 'Ustaz Ahmed Umer',
          },
          inLanguage: ['ar', 'am', 'en'],
          numberOfPages: 78,
          educationalUse: 'Shafi‘i Fiqh Study & Memorization',
          publisher: {
            '@type': 'EducationalOrganization',
            name: 'Al-Falah Center',
          },
        },
        {
          '@type': 'Course',
          name: `${activeChapter.title} — Safinat al-Naja`,
          description: activeChapter.summary,
          provider: {
            '@type': 'EducationalOrganization',
            name: 'Al-Falah Center',
          },
        },
      ],
    }),
    [activeChapter.title, activeChapter.summary]
  );

  usePageSeo({
    title:
      lang === 'ar'
        ? `${activeChapter.arabicTitle} | كتاب سفينة النجاة الرقمي — مركز الفلاح`
        : lang === 'am'
        ? `${activeChapter.title} | ሰፊነቱ አነ-ነጃ ዲጂታል ኪታብ — አል-ፈላህ`
        : `${activeChapter.title} | Safinat al-Naja Digital Kitab — Al-Falah`,
    description:
      lang === 'ar'
        ? 'متن سفينة النجاة كاملاً مع التوضيح والدروس الصوتية الـ10 والملف الكامل والاختبارات والمساعد الذكي.'
        : `${activeChapter.summary} Complete Arabic Matn, Amharic phonetics, translation, PDF, 10 audio lessons, practice quiz, and AI helper.`,
    path: `/kitab${activeChapterId ? `?chapter=${activeChapterId}` : ''}`,
    schema: kitabSeoSchema,
  });

  // Sync audio element listeners
  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.playbackRate = audioRate;
  }, [audioRate, activeTrack]);

  useEffect(() => {
    if (!audioSync || !activeTrack || !audioPlaying) return;
    const synced = syncedPageForTrackTime(activeTrack, audioTime);
    if (synced !== lastSyncedPageRef.current) {
      lastSyncedPageRef.current = synced;
      setPdfPage(synced);
      setScannedIdx(pageToScannedIndex(synced));
    }
  }, [audioSync, activeTrack, audioPlaying, audioTime]);

  function selectTab(nextTab: KitabTab) {
    setTab(nextTab);
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('tab', nextTab);
    setSearchParams(nextParams, { replace: true });
  }

  function selectChapter(chapterId: string) {
    if (!SAFINAT_CHAPTERS.some((c) => c.id === chapterId)) return;
    setActiveChapterId(chapterId);
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('chapter', chapterId);
    setSearchParams(nextParams, { replace: true });
  }

  function toggleReadSection(sectionId: string) {
    setReadIds((prev) => {
      const next = prev.includes(sectionId)
        ? prev.filter((id) => id !== sectionId)
        : [...prev, sectionId];
      try {
        window.localStorage.setItem(PUBLIC_READ_KEY, JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  }

  function handlePlayTrack(track: AudioTrack) {
    const el = audioRef.current;
    if (!el) return;
    if (activeTrack?.id === track.id) {
      if (el.paused) {
        void el.play().catch(() => {});
      } else {
        el.pause();
      }
      return;
    }
    setActiveTrack(track);
    setAudioTime(0);
    setAudioDuration(track.duration);
    el.src = track.src;
    el.playbackRate = audioRate;
    void el.play().catch(() => {});
    if (audioSync) {
      lastSyncedPageRef.current = track.startPage;
      setPdfPage(track.startPage);
      setScannedIdx(pageToScannedIndex(track.startPage));
    }
  }

  function cycleAudioRate() {
    const rates = [1, 1.25, 1.5, 2];
    const next = rates[(rates.indexOf(audioRate) + 1) % rates.length] ?? 1;
    setAudioRate(next);
  }

  function jumpToBookPage(pageNum: number) {
    const clamped = Math.max(1, Math.min(totalPdfPages, Math.floor(pageNum)));
    lastSyncedPageRef.current = clamped;
    setPdfPage(clamped);
    setScannedIdx(pageToScannedIndex(clamped));
    setImgFailed(false);
  }

  function openAudioTrackInBook(track: AudioTrack) {
    jumpToBookPage(track.startPage);
    if (activeTrack?.id !== track.id) {
      handlePlayTrack(track);
    }
    selectTab('book');
  }

  function askAiAboutSection(sectionTitle: string, arabicText: string) {
    const prompt =
      lang === 'am'
        ? `ስለ "${activeChapter.title}" (${sectionTitle}) የሚለውን የሰፊና ክፍል በግልጽ አብራራልኝ፦ ${arabicText.slice(0, 140)}`
        : lang === 'ar'
        ? `اشرح لي هذا القسم من كتاب سفينة النجاة (${activeChapter.arabicTitle}): ${arabicText.slice(0, 140)}`
        : `Please explain the Safinat al-Naja section "${sectionTitle}" (${activeChapter.title}): ${arabicText.slice(0, 140)}`;
    setAiPromptSeed(prompt);
    if (tab !== 'ai') {
      setAiDrawerOpen(true);
    }
  }

  // Filtered chapters/sections when user enters a search query
  const searchTerm = searchQuery.trim().toLowerCase();
  const visibleSections = useMemo(() => {
    if (!searchTerm) return activeChapter.sections;
    const matches: Array<{
      chapterId: string;
      chapterTitle: string;
      section: (typeof SAFINAT_CHAPTERS)[number]['sections'][number];
    }> = [];
    for (const ch of SAFINAT_CHAPTERS) {
      for (const sec of ch.sections) {
        const haystack = `${ch.title} ${ch.arabicTitle} ${sec.title} ${sec.arabic} ${sec.phonetic} ${sec.translation} ${sec.explanation}`.toLowerCase();
        if (haystack.includes(searchTerm)) {
          matches.push({ chapterId: ch.id, chapterTitle: ch.title, section: sec });
        }
      }
    }
    return matches;
  }, [activeChapter, searchTerm]);

  // Quiz deck
  const quizDeck = useMemo<QuizQuestion[]>(() => {
    void quizSeed;
    const pool =
      quizChapter === 'all'
        ? SAFINAT_QUESTIONS
        : SAFINAT_QUESTIONS.filter((q) => q.chapter === quizChapter);
    return pickBalancedSample(pool, 15);
  }, [quizChapter, quizSeed]);

  useEffect(() => {
    setQuizIdx(0);
    setSelectedOption(null);
    setShortRevealed(false);
    setShortSelfScore(null);
    setQuizScore({ answered: 0, correct: 0 });
  }, [quizChapter, quizSeed]);

  const currentQuestion = quizIdx < quizDeck.length ? quizDeck[quizIdx] : null;
  const scannedPage = SAFINAT_BOOK_PAGES[scannedIdx] ?? SAFINAT_BOOK_PAGES[0];
  const currentViewPage = bookViewMode === 'pdf' ? pdfPage : scannedPage.number;
  const translitLines =
    SAFINAT_BOOK_TRANSLIT[currentViewPage] ?? SAFINAT_BOOK_TRANSLIT[scannedPage.number] ?? [];
  const matchingAudioPart = findAudioPartForPage(currentViewPage);
  const allTracks: AudioTrack[] = [...SAFINAT_AUDIO_PARTS, SAFINAT_FULL_AUDIO];
  const sameOriginPdfUrl = '/api/study/pdf';
  const sameOriginDownloadUrl = '/api/study/pdf?download=1';
  const readSet = new Set(readIds);
  const totalSections = SAFINAT_CHAPTERS.reduce((acc, ch) => acc + ch.sections.length, 0);

  return (
    <div className="min-h-screen bg-background text-foreground pt-[56px] pb-8 md:pt-0">
      {/* Persistent hidden audio element for public playback */}
      <audio
        ref={audioRef}
        preload="none"
        onPlay={() => setAudioPlaying(true)}
        onPause={() => setAudioPlaying(false)}
        onEnded={() => setAudioPlaying(false)}
        onTimeUpdate={(e) => setAudioTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => {
          if (Number.isFinite(e.currentTarget.duration)) {
            setAudioDuration(e.currentTarget.duration);
          }
        }}
      />

      {/* Top Hero Header */}
      <header className="bg-hero text-white border-b border-gold/25">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-3.5 py-2.5 sm:px-5 sm:py-4 md:px-6">
          <Link to="/" className="flex min-w-0 items-center gap-2.5 sm:gap-3">
            <img
              src={CENTER_LOGO_URL}
              alt={t('appName')}
              referrerPolicy="no-referrer"
              className="size-11 sm:size-16 shrink-0 rounded-xl sm:rounded-2xl bg-white p-0 object-cover shadow-md ring-2 ring-gold"
            />
            <span className="truncate font-display text-base sm:text-lg font-semibold">
              {t('appName')}
            </span>
          </Link>

          <nav className="hidden items-center gap-5 text-xs font-semibold text-white/85 md:flex">
            <Link to="/" className="hover:text-white">
              {t('choosePortal')}
            </Link>
            <Link to="/live" className="hover:text-white">
              {t('navLive')}
            </Link>
            <Link to="/#register" className="hover:text-white">
              {t('navRegister')}
            </Link>
          </nav>

          <div className="flex shrink-0 items-center gap-2">
            <PWAInstallButton tone="dark" compact />
            <LanguageSwitch tone="dark" />
            <Link
              to="/#register"
              className="hidden sm:inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#0284C7] px-3.5 text-xs font-semibold text-white shadow-soft transition-colors hover:bg-[#0369A1]"
            >
              {t('trialHeroCta')}
              <ArrowRight className="size-3.5 rtl:rotate-180" />
            </Link>
          </div>
        </div>

        <div className="mx-auto max-w-6xl px-4 pb-5 pt-2 sm:px-5 sm:pb-8 sm:pt-4 md:px-6">
          <div>
            <Link
              to="/"
              aria-label={t('back')}
              className="inline-flex size-9 items-center justify-center rounded-lg bg-white/10 text-white transition-colors hover:bg-white/20"
            >
              <ArrowLeft className="size-4 rtl:rotate-180" />
            </Link>
          </div>

          <div className="mt-1 sm:mt-3 flex flex-wrap items-end justify-between gap-3">
            <div className="max-w-3xl">
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#F0CE68]">
                سَفِينَةُ النَّجَاةِ · SAFINAT AL-NAJA
              </p>
              <h1 className="mt-1 font-display text-2xl font-semibold sm:text-3xl md:text-4xl [text-wrap:balance]">
                {t('publicKitabTitle')}
              </h1>
              <p className="mt-2 hidden text-sm leading-relaxed text-white/85 sm:block">{t('publicKitabSub')}</p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-xl border border-white/20 bg-black/20 px-3 py-1.5 font-mono text-xs tabular-nums">
                {t('sectionsRead', { n: `${readIds.length}/${totalSections}` })}
              </span>
              <button
                type="button"
                onClick={() => setAiDrawerOpen(true)}
                className="inline-flex min-h-[40px] items-center gap-2 whitespace-nowrap rounded-lg border border-[#38BDF8]/45 bg-[#0284C7] px-3 text-xs font-semibold text-white shadow-soft transition-colors hover:bg-[#0369A1]"
              >
                <Sparkles className="size-4 text-white" />
                {t('aiHelperOpenFloating')}
              </button>
            </div>
          </div>

          {/* 5 Public Kitab Tabs (horizontal single-line on mobile) */}
          <div className="mt-4 flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar sm:mt-6 sm:flex-wrap sm:overflow-visible">
            {(
              [
                { id: 'chapters', icon: BookOpen, label: t('kitabTabChapters') },
                { id: 'audio', icon: Headphones, label: t('kitabTabAudio') },
                { id: 'book', icon: FileText, label: t('kitabTabBook') },
                { id: 'quiz', icon: HelpCircle, label: t('kitabTabQuiz') },
                { id: 'ai', icon: Sparkles, label: t('kitabTabAi') },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => selectTab(item.id)}
                  className={cn(
                    'inline-flex min-h-[42px] shrink-0 items-center gap-2 whitespace-nowrap rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors sm:px-4',
                    active
                      ? 'bg-card text-foreground shadow-soft'
                      : 'border border-white/20 bg-white/10 text-white hover:bg-white/20'
                  )}
                >
                  <Icon className="size-4" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-6xl space-y-6 px-5 py-8 md:px-6">
        {/* Persistent mini audio bar whenever an audio lesson is loaded */}
        {activeTrack && (
          <Card className="border-primary/30 bg-secondary/35 p-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => handlePlayTrack(activeTrack)}
                  className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-[#0284C7] text-white shadow-sm transition-colors hover:bg-[#0369A1]"
                >
                  {audioPlaying ? <Pause className="size-4" /> : <Play className="size-4" />}
                </button>
                <div>
                  <p className="text-xs font-semibold text-foreground">
                    {lang === 'am' ? activeTrack.title : activeTrack.titleEn}
                  </p>
                  <p className="font-mono text-[11px] tabular-nums text-muted-foreground">
                    {fmtTime(audioTime)} / {fmtTime(audioDuration || activeTrack.duration)} ·{' '}
                    {t('syncedToPage', { p: `${activeTrack.startPage}–${activeTrack.endPage}` })}
                  </p>
                </div>
              </div>

              <div className="flex flex-1 items-center gap-2 sm:max-w-md">
                <input
                  type="range"
                  min={0}
                  max={Math.max(1, Math.floor(audioDuration || activeTrack.duration))}
                  value={Math.floor(audioTime)}
                  onChange={(e) => {
                    const sec = Number(e.target.value);
                    if (audioRef.current) {
                      audioRef.current.currentTime = sec;
                      setAudioTime(sec);
                    }
                  }}
                  aria-label="Audio progress"
                  className="h-1.5 flex-1 cursor-pointer accent-[var(--primary)]"
                />
                <button
                  type="button"
                  onClick={cycleAudioRate}
                  className="h-7 rounded-md border border-border bg-card px-2 font-mono text-[11px] font-semibold"
                >
                  {audioRate}×
                </button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => openAudioTrackInBook(activeTrack)}
                >
                  <FileText className="size-3.5 text-[#0284C7]" />
                  <span className="hidden sm:inline">{t('openInPdf', { p: activeTrack.startPage })}</span>
                </Button>
              </div>
            </div>
          </Card>
        )}

        {/* TAB 1: 10 KITAB CHAPTERS */}
        {tab === 'chapters' && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="relative min-w-[240px] flex-1 sm:max-w-md">
                <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t('searchKitabPlaceholder')}
                  className="h-10 w-full rounded-xl border border-border bg-card ps-9 pe-3 text-sm text-foreground placeholder:text-muted-foreground focus:border-[#0284C7] focus:outline-none"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" size="sm" onClick={() => selectTab('book')}>
                  <FileText className="size-4 text-[#0284C7]" />
                  {t('kitabTabBook')}
                </Button>
                <Button variant="outline" size="sm" onClick={() => selectTab('audio')}>
                  <Headphones className="size-4 text-[#0284C7]" />
                  {t('kitabTabAudio')}
                </Button>
              </div>
            </div>

            {!searchTerm && (
              <>
                <div className="flex flex-wrap gap-2">
                  {SAFINAT_CHAPTERS.map((ch, idx) => {
                    const chReadCount = ch.sections.filter((s) => readSet.has(s.id)).length;
                    const active = ch.id === activeChapter.id;
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => selectChapter(ch.id)}
                        className={cn(
                          'inline-flex items-center gap-2 whitespace-nowrap rounded-xl border px-3 py-2 text-xs font-medium transition-colors',
                          active
                            ? 'border-[#0284C7] bg-[#0284C7] text-white shadow-sm'
                            : 'border-[#0284C7]/25 bg-card text-foreground hover:border-[#0284C7]/60 hover:bg-[#E0F2FE]/55 hover:text-[#0369A1]'
                        )}
                      >
                        <span className="font-mono opacity-75">{idx + 1}.</span>
                        <span>{ch.title}</span>
                        <span
                          className={cn(
                            'font-mono text-[11px] tabular-nums',
                            active ? 'opacity-90' : 'text-muted-foreground'
                          )}
                        >
                          {chReadCount}/{ch.sections.length}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <Card className="bg-muted/35">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <p className="text-xs font-semibold text-primary">
                        {activeChapter.sections.length}{' '}
                        {lang === 'am' ? 'ክፍሎች' : lang === 'ar' ? 'أقسام' : 'sections'} ·{' '}
                        {t('alfewzCredit')}
                      </p>
                      <h2 className="mt-1 font-display text-2xl font-semibold text-foreground">
                        {activeChapter.title}
                      </h2>
                      <p className="mt-1 text-sm text-muted-foreground">{activeChapter.summary}</p>
                    </div>
                    <p dir="rtl" className="font-arabic text-2xl font-bold text-primary">
                      {activeChapter.arabicTitle}
                    </p>
                  </div>
                </Card>
              </>
            )}

            <div className="space-y-4">
              {visibleSections.length === 0 ? (
                <Card>
                  <EmptyState
                    message={
                      lang === 'am'
                        ? 'በዚህ ፍለጋ የሚዛመድ የኪታብ ክፍል አልተገኘም።'
                        : lang === 'ar'
                        ? 'لم يتم العثور على قسم مطابق في كتاب سفينة النجاة.'
                        : 'No matching Safinat Kitab section found.'
                    }
                  />
                </Card>
              ) : (
                visibleSections.map((item) => {
                  const sec = 'section' in item ? item.section : item;
                  const chLabel = 'chapterTitle' in item ? item.chapterTitle : activeChapter.title;
                  const isRead = readSet.has(sec.id);
                  return (
                    <Card key={sec.id} className="space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <BookOpen className="size-4 shrink-0 text-primary" />
                          <h3 className="font-display text-lg font-semibold text-foreground">
                            {sec.title}
                          </h3>
                          {searchTerm && (
                            <span className="rounded-md bg-secondary px-2 py-0.5 text-[11px] font-semibold text-secondary-foreground">
                              {chLabel}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => askAiAboutSection(sec.title, sec.arabic)}
                          >
                            <Sparkles className="size-3.5 text-[#0284C7]" />
                            {t('askAiAboutSection')}
                          </Button>
                          <Button
                            size="sm"
                            variant={isRead ? 'secondary' : 'outline'}
                            onClick={() => toggleReadSection(sec.id)}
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
                          <p className="text-sm leading-relaxed text-foreground">
                            {sec.translation}
                          </p>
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
                })
              )}
            </div>
          </div>
        )}

        {/* TAB 2: AUDIO LESSONS (10 PARTS + FULL AUDIO) */}
        {tab === 'audio' && (
          <div className="space-y-4">
            <Card className="p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-secondary text-primary">
                    <Volume2 className="size-5" />
                  </span>
                  <div>
                    <h2 className="font-display text-lg font-semibold text-foreground">
                      {lang === 'am' ? SAFINAT_FULL_AUDIO.title : SAFINAT_FULL_AUDIO.titleEn}
                    </h2>
                    <p className="text-xs text-muted-foreground">
                      {lang === 'am'
                        ? SAFINAT_FULL_AUDIO.subtitle
                        : SAFINAT_FULL_AUDIO.subtitleEn}{' '}
                      · {t('alfewzCredit')}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => openAudioTrackInBook(SAFINAT_FULL_AUDIO)}
                  >
                    <FileText className="size-3.5" />
                    {t('openInPdf', { p: SAFINAT_FULL_AUDIO.startPage })}
                  </Button>
                  <Button size="sm" onClick={() => handlePlayTrack(SAFINAT_FULL_AUDIO)}>
                    {activeTrack?.id === SAFINAT_FULL_AUDIO.id && audioPlaying ? (
                      <Pause className="size-4" />
                    ) : (
                      <Play className="size-4" />
                    )}
                    <span>{SAFINAT_FULL_AUDIO.shortLabel}</span>
                  </Button>
                </div>
              </div>
            </Card>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
              {SAFINAT_AUDIO_PARTS.map((part) => {
                const isActive = activeTrack?.id === part.id;
                const isPlaying = isActive && audioPlaying;
                return (
                  <Card
                    key={part.id}
                    className={cn(
                      'flex flex-col justify-between gap-2.5 p-3.5 transition-colors',
                      isActive && 'border-primary bg-secondary/25 ring-1 ring-primary/20'
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-base font-bold text-primary">
                        {part.shortLabel}
                      </span>
                      <button
                        type="button"
                        onClick={() => handlePlayTrack(part)}
                        aria-label={part.title}
                        className={cn(
                          'flex size-8 items-center justify-center rounded-lg transition-colors',
                          isPlaying
                            ? 'bg-[#0284C7] text-white'
                            : 'border border-[#0284C7]/30 bg-white text-[#0284C7] hover:bg-[#0284C7] hover:text-white'
                        )}
                      >
                        {isPlaying ? <Pause className="size-4" /> : <Play className="size-4" />}
                      </button>
                    </div>
                    <div>
                      <p className="truncate text-xs font-semibold text-foreground">
                        {lang === 'am' ? part.title : part.titleEn}
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        {lang === 'am' ? part.subtitle : part.subtitleEn}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => openAudioTrackInBook(part)}
                      className="w-full text-xs"
                    >
                      <FileText className="size-3.5" />
                      {t('openInPdf', { p: part.startPage })}
                    </Button>
                  </Card>
                );
              })}
            </div>
          </div>
        )}

        {/* TAB 3: FULL 78-PAGE PDF + 65 SCANNED PAGES + AMHARIC READING */}
        {tab === 'book' && (
          <div className="space-y-4">
            <Card className="p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex items-center gap-1.5 pr-1 text-xs font-semibold text-foreground">
                    <Headphones className="size-3.5 text-primary" />
                  </span>
                  {allTracks.map((part) => {
                    const isSelected = activeTrack?.id === part.id;
                    const isPlayingThis = isSelected && audioPlaying;
                    const isPageMatch = part.partNumber !== null && matchingAudioPart.id === part.id;
                    return (
                      <button
                        key={part.id}
                        type="button"
                        onClick={() => handlePlayTrack(part)}
                        title={`${lang === 'am' ? part.title : part.titleEn} (${part.startPage}–${part.endPage})`}
                        className={cn(
                          'inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border px-2.5 font-mono text-xs font-semibold transition-colors',
                          isSelected
                            ? 'border-[#0284C7] bg-[#0284C7] text-white shadow-sm'
                            : isPageMatch
                            ? 'border-[#0284C7]/50 bg-[#E0F2FE]/65 text-[#0369A1]'
                            : 'border-[#0284C7]/25 bg-card text-foreground hover:border-[#0284C7]/60 hover:bg-[#E0F2FE]/55 hover:text-[#0369A1]'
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
                      'inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium',
                      audioSync
                        ? 'border-primary/40 bg-secondary text-secondary-foreground'
                        : 'border-border bg-card text-muted-foreground'
                    )}
                  >
                    {audioSync ? <Link2 className="size-3.5" /> : <Link2Off className="size-3.5" />}
                    {audioSync ? t('audioSyncOn') : t('audioSyncOff')}
                  </button>
                  <Button size="sm" onClick={() => setPdfFullscreen(true)}>
                    <Maximize2 className="size-3.5" />
                    {t('openLargePdf')}
                  </Button>
                  <a
                    href={sameOriginDownloadUrl}
                    download="safinat-al-naja.pdf"
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 text-xs font-medium text-foreground hover:bg-muted"
                  >
                    <Download className="size-3.5" />
                    {t('downloadPdf')}
                  </a>
                </div>
              </div>
            </Card>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex rounded-xl bg-muted p-1">
                <button
                  type="button"
                  onClick={() => setBookViewMode('pdf')}
                  className={cn(
                    'inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-colors',
                    bookViewMode === 'pdf'
                      ? 'bg-primary text-primary-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  <FileText className="size-4" />
                  {t('largePdfView')}
                </button>
                <button
                  type="button"
                  onClick={() => setBookViewMode('pages')}
                  className={cn(
                    'rounded-lg px-4 py-2 text-xs font-semibold transition-colors',
                    bookViewMode === 'pages'
                      ? 'bg-primary text-primary-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {t('scannedPagesView')}
                </button>
              </div>
            </div>

            {bookViewMode === 'pdf' ? (
              <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
                <PdfCanvasViewer
                  url={sameOriginPdfUrl}
                  fallbackUrl={SAFINAT_PDF_URL}
                  page={pdfPage}
                  onPageChange={jumpToBookPage}
                  onTotalPages={setTotalPdfPages}
                  className="min-h-[80vh]"
                />
                <Card className="h-fit p-4">
                  <div className="mb-3 flex items-center justify-between gap-2 border-b border-border pb-2">
                    <h2 className="font-display text-base font-semibold text-foreground">
                      {t('pageTranslit', { n: pdfPage })}
                    </h2>
                    <span className="font-mono text-xs font-semibold text-primary">
                      {matchingAudioPart.shortLabel}
                    </span>
                  </div>
                  {translitLines.length === 0 ? (
                    <EmptyState
                      message={
                        lang === 'am'
                          ? 'ይህ የሽፋን / የማውጫ ገጽ ነው። ከገጽ 15–71 የአማርኛ አነባበብ ከPDFው ጋር አብሮ ይታያል።'
                          : lang === 'ar'
                          ? 'صفحة الغلاف أو الفهرس. تعرض الصفحات ١٥ إلى ٧١ النص المتزامن مع ملف PDF.'
                          : 'Cover or TOC page. Pages 15–71 display synchronized Arabic & Amharic reading.'
                      }
                    />
                  ) : (
                    <ol className="max-h-[70vh] divide-y divide-border overflow-y-auto pr-1 text-sm">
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
                      onClick={() => {
                        const prev = Math.max(0, scannedIdx - 1);
                        jumpToBookPage(SAFINAT_BOOK_PAGES[prev]?.number ?? 1);
                      }}
                      disabled={scannedIdx === 0}
                    >
                      <ChevronLeft className="size-4 rtl:rotate-180" />
                      {t('prevPage')}
                    </Button>
                    <span className="px-2 font-mono text-xs font-semibold tabular-nums text-muted-foreground">
                      #{scannedPage.number} ({scannedIdx + 1}/{SAFINAT_BOOK_PAGES.length})
                    </span>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        const next = Math.min(SAFINAT_BOOK_PAGES.length - 1, scannedIdx + 1);
                        jumpToBookPage(SAFINAT_BOOK_PAGES[next]?.number ?? 1);
                      }}
                      disabled={scannedIdx >= SAFINAT_BOOK_PAGES.length - 1}
                    >
                      {t('nextPage')}
                      <ChevronRight className="size-4 rtl:rotate-180" />
                    </Button>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={SAFINAT_BOOK_PAGES.length - 1}
                    value={scannedIdx}
                    onChange={(e) => {
                      const next = Number(e.target.value);
                      jumpToBookPage(SAFINAT_BOOK_PAGES[next]?.number ?? 1);
                    }}
                    aria-label="Kitab scanned page slider"
                    className="w-44 cursor-pointer accent-[var(--primary)] sm:w-56"
                  />
                </div>

                <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
                  <div className="flex min-h-[580px] items-center justify-center overflow-hidden rounded-xl border border-border bg-muted/30 p-3">
                    {imgFailed ? (
                      <div className="flex flex-col items-center gap-2 py-12 text-center text-sm text-muted-foreground">
                        <ImageOff className="size-8 opacity-60" />
                        <p>
                          {lang === 'am'
                            ? 'የገጹን ምስል መጫን አልተቻለም። PDF በትልቁ ወይም አማርኛ አነባበቡን ይመልከቱ።'
                            : lang === 'ar'
                            ? 'تعذر تحميل صورة الصفحة حالياً. استخدم عرض PDF الكبير.'
                            : 'Unable to load the scanned image right now. Use Large PDF view.'}
                        </p>
                      </div>
                    ) : (
                      <img
                        src={scannedPage.url}
                        alt={`Safinat al-Naja page ${scannedPage.number}`}
                        referrerPolicy="no-referrer"
                        onError={() => setImgFailed(true)}
                        className="max-h-[82vh] w-full rounded-lg object-contain shadow-sm"
                      />
                    )}
                  </div>

                  <div className="rounded-xl border border-border bg-background/70 p-4">
                    <h2 className="mb-3 border-b border-border pb-2 font-display text-base font-semibold text-foreground">
                      {t('pageTranslit', { n: scannedPage.number })}
                    </h2>
                    {translitLines.length === 0 ? (
                      <EmptyState
                        message={
                          lang === 'am'
                            ? 'ይህ የመጽሐፉ ሽፋን ገጽ ነው። ወደ ገጽ 15 ሲሄዱ የአማርኛ አነባበቡ ይታያል።'
                            : lang === 'ar'
                            ? 'صفحة الغلاف — انتقل إلى الصفحة ١٥ لعرض النص المتزامن.'
                            : 'Cover page — turn to page 15 to view synchronized Arabic & Amharic reading.'
                        }
                      />
                    ) : (
                      <ol className="max-h-[540px] divide-y divide-border overflow-y-auto pr-1 text-sm">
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
              </Card>
            )}
          </div>
        )}

        {/* TAB 4: FREE PRACTICE QUIZ (15 BALANCED QUESTIONS) */}
        {tab === 'quiz' && (
          <div className="space-y-5">
            <Card className="p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-xl font-semibold text-foreground">
                    {t('practiceQuizTitle')}
                  </h2>
                  <p className="text-xs text-muted-foreground">{t('quizFullAccessNote')}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Select
                    value={quizChapter}
                    onChange={(e) => setQuizChapter(e.target.value)}
                    className="h-9 w-auto min-w-[180px] text-xs"
                  >
                    <option value="all">{t('filterAll')}</option>
                    {SAFINAT_CHAPTERS.map((ch) => (
                      <option key={ch.id} value={ch.id}>
                        {ch.title}
                      </option>
                    ))}
                  </Select>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setQuizSeed((s) => s + 1)}
                  >
                    <RefreshCw className="size-3.5" />
                    {t('quizRestartBtn')}
                  </Button>
                </div>
              </div>
            </Card>

            {currentQuestion ? (
              <Card className="space-y-5 p-6">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3 text-xs">
                  <span className="font-mono font-semibold text-primary">
                    {quizIdx + 1} / {quizDeck.length}
                  </span>
                  <span className="font-mono font-semibold tabular-nums text-muted-foreground">
                    {t('passed')}: {quizScore.correct} / {quizScore.answered}
                  </span>
                </div>

                <h3 className="font-display text-xl font-semibold leading-snug text-foreground">
                  {currentQuestion.question}
                </h3>

                {currentQuestion.type === 'mcq' && currentQuestion.options ? (
                  <div className="grid gap-2.5">
                    {currentQuestion.options.map((opt) => {
                      const chosen = selectedOption === opt;
                      const isRight = opt.trim() === currentQuestion.answer.trim();
                      const showResult = selectedOption !== null;
                      return (
                        <button
                          key={opt}
                          type="button"
                          disabled={showResult}
                          onClick={() => {
                            if (selectedOption !== null) return;
                            setSelectedOption(opt);
                            setQuizScore((prev) => ({
                              answered: prev.answered + 1,
                              correct: prev.correct + (isRight ? 1 : 0),
                            }));
                          }}
                          className={cn(
                            'flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-start text-sm font-medium transition-colors',
                            showResult && isRight
                              ? 'border-success bg-success/10 text-foreground'
                              : showResult && chosen && !isRight
                              ? 'border-destructive bg-destructive/10 text-destructive'
                              : 'border-border bg-card text-foreground hover:border-primary/45 hover:bg-muted/50'
                          )}
                        >
                          <span>{opt}</span>
                          {showResult && isRight && <CheckCircle2 className="size-4 text-success" />}
                          {showResult && chosen && !isRight && (
                            <XCircle className="size-4 text-destructive" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {!shortRevealed ? (
                      <Button onClick={() => setShortRevealed(true)}>
                        <Eye className="size-4" />
                        {t('showAnswer')}
                      </Button>
                    ) : (
                      <div className="space-y-3 rounded-xl border border-primary/25 bg-secondary/35 p-4">
                        <p className="text-sm font-semibold text-foreground">
                          {currentQuestion.answer}
                        </p>
                        {shortSelfScore === null && (
                          <div className="flex flex-wrap gap-2">
                            <Button
                              size="sm"
                              onClick={() => {
                                setShortSelfScore(true);
                                setQuizScore((prev) => ({
                                  answered: prev.answered + 1,
                                  correct: prev.correct + 1,
                                }));
                              }}
                            >
                              <CheckCircle2 className="size-4" />
                              {t('correctAnswer')}
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setShortSelfScore(false);
                                setQuizScore((prev) => ({
                                  answered: prev.answered + 1,
                                  correct: prev.correct,
                                }));
                              }}
                            >
                              <XCircle className="size-4" />
                              {t('wrongAnswer')}
                            </Button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {(selectedOption !== null || shortRevealed) && currentQuestion.explanation && (
                  <div className="rounded-xl border border-border bg-muted/45 p-4 text-sm text-foreground">
                    {currentQuestion.explanation}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setAiPromptSeed(
                        lang === 'am'
                          ? `ይህን የሰፊና ጥያቄ አብራራልኝ፦ "${currentQuestion.question}"`
                          : lang === 'ar'
                          ? `اشرح لي هذا السؤال من كتاب سفينة النجاة: "${currentQuestion.question}"`
                          : `Explain this Safinat quiz question: "${currentQuestion.question}"`
                      );
                      setAiDrawerOpen(true);
                    }}
                  >
                    <Sparkles className="size-3.5 text-primary" />
                    {t('askAiAboutSection')}
                  </Button>

                  <Button
                    disabled={
                      currentQuestion.type === 'mcq'
                        ? selectedOption === null
                        : shortSelfScore === null
                    }
                    onClick={() => {
                      setQuizIdx((i) => i + 1);
                      setSelectedOption(null);
                      setShortRevealed(false);
                      setShortSelfScore(null);
                    }}
                  >
                    {t('nextQuestionBtn')}
                    <ArrowRight className="size-4 rtl:rotate-180" />
                  </Button>
                </div>
              </Card>
            ) : (
              <Card className="space-y-4 p-8 text-center">
                <Award className="mx-auto size-12 text-gold" />
                <h3 className="font-display text-2xl font-semibold text-foreground">
                  {quizScore.correct} / {quizDeck.length} (
                  {quizDeck.length > 0 ? Math.round((quizScore.correct / quizDeck.length) * 100) : 0}
                  %)
                </h3>
                <p className="mx-auto max-w-lg text-sm text-muted-foreground">
                  {t('quizFullAccessNote')}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-3">
                  <Button onClick={() => setQuizSeed((s) => s + 1)}>
                    <RefreshCw className="size-4" />
                    {t('quizRestartBtn')}
                  </Button>
                  <Link
                    to="/#register"
                    className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#0284C7] px-5 text-sm font-semibold text-white shadow-soft transition-colors hover:bg-[#0369A1]"
                  >
                    {t('heroRegisterNow')}
                    <ArrowRight className="size-4 rtl:rotate-180" />
                  </Link>
                </div>
              </Card>
            )}
          </div>
        )}

        {/* TAB 5: FULL AI ASSISTANT VIEW */}
        {tab === 'ai' && (
          <SafinatAiAssistant
            activeChapterId={activeChapterId}
            initialPrompt={aiPromptSeed}
            onSelectChapter={(chId) => {
              selectChapter(chId);
              selectTab('chapters');
            }}
          />
        )}
      </main>

      {/* Floating AI Assistant Drawer Toggle on Tabs 1-4 */}
      {tab !== 'ai' && (
        <button
          type="button"
          onClick={() => setAiDrawerOpen(true)}
          className="fixed bottom-5 end-5 z-40 inline-flex items-center gap-2 rounded-2xl border border-[#38BDF8]/45 bg-[#0284C7] px-4 py-3 text-xs font-semibold text-white shadow-lift transition-all hover:scale-[1.02] hover:bg-[#0369A1]"
        >
          <Sparkles className="size-4 text-white" />
          <span>{t('aiHelperOpenFloating')}</span>
        </button>
      )}

      {/* AI Helper Drawer Modal */}
      <Modal
        open={aiDrawerOpen}
        onClose={() => setAiDrawerOpen(false)}
        title={t('aiHelperTitle')}
        maxWidth="max-w-2xl"
      >
        <SafinatAiAssistant
          activeChapterId={activeChapterId}
          initialPrompt={aiPromptSeed}
          compact
          onSelectChapter={(chId) => {
            selectChapter(chId);
            selectTab('chapters');
            setAiDrawerOpen(false);
          }}
        />
      </Modal>

      {/* Fullscreen Large PDF Modal */}
      {pdfFullscreen && (
        <div className="fixed inset-0 z-50 flex flex-col bg-foreground/75 p-2 backdrop-blur-sm md:p-4">
          <div className="flex flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-lift">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-2.5">
              <h2 className="font-display text-base font-semibold text-foreground">
                {t('largePdfView')} · سفينة النجاة · {t('syncedToPage', { p: pdfPage })}
              </h2>
              <div className="flex items-center gap-2">
                <a
                  href={sameOriginDownloadUrl}
                  download="safinat-al-naja.pdf"
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-muted"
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
                  className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted"
                >
                  <X className="size-4" />
                </button>
              </div>
            </div>
            <PdfCanvasViewer
              url={sameOriginPdfUrl}
              fallbackUrl={SAFINAT_PDF_URL}
              page={pdfPage}
              onPageChange={jumpToBookPage}
              onTotalPages={setTotalPdfPages}
              className="flex-1 rounded-none border-0"
            />
          </div>
        </div>
      )}
    </div>
  );
}
