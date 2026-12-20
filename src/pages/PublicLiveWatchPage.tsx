import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  Clock,
  GraduationCap,
  Headphones,
  Menu,
  Radio,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { AlFalahStudioShowcase } from '../components/AlFalahStudioShowcase.tsx';
import { PublicLivePlayer } from '../components/PublicLivePlayer.tsx';
import { PWAInstallButton, PushAlertsButton } from '../components/PWAControls.tsx';
import { SafinatAiAssistant } from '../components/SafinatAiAssistant.tsx';
import { Button, LanguageSwitch, Modal } from '../components/ui.tsx';
import { apiFetch } from '../lib/api.tsx';
import { CENTER_LOGO_URL, STREAM_HERO_BANNER_IMAGE } from '../lib/centerAssets.ts';
import { useI18n } from '../lib/i18n.tsx';
import { usePageSeo } from '../lib/seo.ts';

interface PublicLiveSnapshot {
  is_live?: boolean;
  title_en?: string;
  title_am?: string;
  viewerCount?: number;
  hostActive?: boolean;
}

interface LocalStudyProgress {
  quranPage?: number;
  quranSurah?: string;
  nooraniyaLesson?: number;
  safinatReadCount: number;
}

function readLocalStudyProgress(): LocalStudyProgress {
  const out: LocalStudyProgress = { safinatReadCount: 0 };
  if (typeof window === 'undefined') return out;
  try {
    const qRaw = window.localStorage.getItem('alfewz_quran_bookmark_v1');
    if (qRaw) {
      const qParsed = JSON.parse(qRaw) as { page_number?: number; surah_name_en?: string; surah_name_ar?: string };
      if (typeof qParsed.page_number === 'number') {
        out.quranPage = qParsed.page_number;
        out.quranSurah = qParsed.surah_name_ar || qParsed.surah_name_en;
      }
    }
  } catch {
    // ignore storage parse error
  }
  try {
    const nRaw = window.localStorage.getItem('alfewz_nooraniya_bookmark_v1');
    if (nRaw) {
      const nParsed = JSON.parse(nRaw) as { lesson_number?: number };
      if (typeof nParsed.lesson_number === 'number') {
        out.nooraniyaLesson = nParsed.lesson_number;
      }
    }
  } catch {
    // ignore storage parse error
  }
  try {
    const sRaw = window.localStorage.getItem('alfewz_public_safinat_read_v1');
    if (sRaw) {
      const sParsed = JSON.parse(sRaw);
      if (Array.isArray(sParsed)) out.safinatReadCount = sParsed.length;
    }
  } catch {
    // ignore storage parse error
  }
  return out;
}

export function PublicLiveWatchPage() {
  const { t, lang } = useI18n();
  const [aiOpen, setAiOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [liveSnapshot, setLiveSnapshot] = useState<PublicLiveSnapshot | null>(null);
  const [progress, setProgress] = useState<LocalStudyProgress>(() => readLocalStudyProgress());

  useEffect(() => {
    setProgress(readLocalStudyProgress());
    let active = true;
    const loadSnapshot = () => {
      apiFetch<PublicLiveSnapshot>('/api/public/live-stream')
        .then((d) => {
          if (active && d) setLiveSnapshot(d);
        })
        .catch(() => {});
    };
    loadSnapshot();
    const timer = window.setInterval(loadSnapshot, 12000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  usePageSeo({
    title:
      lang === 'ar'
        ? 'منصة البث التعليمي المباشر | مركز الفلاح'
        : lang === 'am'
        ? 'ቀጥታ የመማሪያ መድረክ | አል-ፈላህ የቁርዓን እና የኢስላማዊ እውቀት ማዕከል'
        : 'Live Learning Platform | Al-Falah Center',
    description:
      lang === 'ar'
        ? 'تابع البث المباشر لدروس مركز الفلاح مع الترجمة النصية الفورية والاستطلاعات التفاعلية.'
        : lang === 'am'
        ? 'የአል-ፈላህ ማዕከል የቀጥታ ድርስ፣ የቀጥታ ጽሁፍ (Speech-to-Text) እና ጥያቄና መልስ በቀጥታ ይከታተሉ።'
        : 'Watch Al-Falah Center live broadcasts with synchronized audio, live speech-to-text captions, and interactive polls.',
    path: '/live',
  });

  const isStreamLive = Boolean(liveSnapshot?.is_live);
  const liveViewers = typeof liveSnapshot?.viewerCount === 'number' ? liveSnapshot.viewerCount : 0;

  return (
    <div className="min-h-screen bg-background text-foreground pt-[56px] pb-8 md:pt-0">
      {/* Top Pearl-White Header matching main platform */}
      <div className="sticky top-[56px] md:top-0 z-40 border-b border-[#C89B26]/25 bg-white shadow-xs">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-3.5 py-2 sm:px-6 sm:py-3.5">
          <div className="flex shrink-0 items-center gap-2">
            <Link
              to="/"
              aria-label={t('back')}
              className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl border border-border bg-card text-foreground shadow-xs transition-colors hover:bg-muted"
            >
              <ArrowLeft className="size-4 rtl:rotate-180" />
            </Link>
            <Link to="/" className="flex shrink-0 items-center gap-2.5 sm:gap-3 whitespace-nowrap">
            <img
              src={CENTER_LOGO_URL}
              alt={t('appName')}
              referrerPolicy="no-referrer"
              className="size-11 sm:size-16 shrink-0 rounded-xl sm:rounded-2xl bg-white p-0 object-cover shadow-md ring-2 ring-[#C89B26]"
            />
            <span className="font-display text-base sm:text-lg font-semibold text-[#13223D] whitespace-nowrap">
              {t('appName')}
            </span>
          </Link>
          </div>

          <nav className="hidden items-center gap-4 text-xs font-medium text-[#4A5A78] xl:gap-5 xl:text-sm lg:flex">
            <Link to="/" className="shrink-0 whitespace-nowrap transition-colors hover:text-[#13223D]">
              {t('navHome')}
            </Link>
            <Link to="/#courses" className="shrink-0 whitespace-nowrap transition-colors hover:text-[#13223D]">
              {t('navCourses')}
            </Link>
            <Link to="/live" className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap font-semibold text-[#9C6F0C]">
              <Radio className="size-3.5 text-rose-500" />
              {t('navLive')}
            </Link>
            <Link to="/quran" className="shrink-0 whitespace-nowrap transition-colors hover:text-[#13223D]">
              {t('navQuran')}
            </Link>
            <Link to="/kitab" className="shrink-0 whitespace-nowrap transition-colors hover:text-[#13223D]">
              {t('navLibrary')}
            </Link>
            <Link to="/login/student" className="shrink-0 whitespace-nowrap transition-colors hover:text-[#13223D]">
              {t('navDashboard')}
            </Link>
          </nav>

          <div className="flex shrink-0 items-center gap-2">
            <PushAlertsButton tone="light" compact />
            <PWAInstallButton tone="light" compact />
            <LanguageSwitch tone="light" />
            <Link
              to="/#register"
              className="hidden h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#0284C7] px-3.5 text-xs font-semibold text-white shadow-soft transition-colors hover:bg-[#0369A1] sm:inline-flex"
            >
              {t('heroRegisterNow')}
              <ArrowRight className="size-3.5 rtl:rotate-180" />
            </Link>
            <button
              type="button"
              onClick={() => setMobileNavOpen((prev) => !prev)}
              aria-label="Menu"
              aria-expanded={mobileNavOpen}
              className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl border border-border bg-secondary text-[#13223D] lg:hidden"
            >
              {mobileNavOpen ? <X className="size-5" /> : <Menu className="size-5" />}
            </button>
          </div>
        </div>

        {mobileNavOpen && (
          <div className="border-t border-border bg-white px-4 py-3 lg:hidden">
            <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-2 text-xs font-semibold text-[#4A5A78]">
              <Link to="/" onClick={() => setMobileNavOpen(false)} className="rounded-lg px-2.5 py-1.5 hover:bg-secondary hover:text-[#13223D]">
                {t('navHome')}
              </Link>
              <Link to="/#courses" onClick={() => setMobileNavOpen(false)} className="rounded-lg px-2.5 py-1.5 hover:bg-secondary hover:text-[#13223D]">
                {t('navCourses')}
              </Link>
              <Link to="/quran" onClick={() => setMobileNavOpen(false)} className="rounded-lg px-2.5 py-1.5 text-[#9C6F0C] hover:bg-secondary">
                {t('navQuran')}
              </Link>
              <Link to="/nooraniya" onClick={() => setMobileNavOpen(false)} className="rounded-lg px-2.5 py-1.5 text-[#9C6F0C] hover:bg-secondary">
                {t('navNooraniya')}
              </Link>
              <Link to="/kitab" onClick={() => setMobileNavOpen(false)} className="rounded-lg px-2.5 py-1.5 hover:bg-secondary hover:text-[#13223D]">
                {t('navLibrary')}
              </Link>
              <Link to="/login/student" onClick={() => setMobileNavOpen(false)} className="rounded-lg px-2.5 py-1.5 hover:bg-secondary hover:text-[#13223D]">
                {t('navDashboard')}
              </Link>
            </div>
          </div>
        )}
      </div>

      {/* Luminous Royal Navy & Gold 3D/Glass Hero Live-Stream Banner */}
      <section className="relative overflow-hidden border-b border-[#D4AF37]/30 bg-hero">
        <img
          src={STREAM_HERO_BANNER_IMAGE}
          alt={t('streamHeroTitle')}
          className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-55"
        />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#111E3A]/95 via-[#182C54]/86 to-[#1E3460]/72" />
        <div className="relative mx-auto flex max-w-7xl flex-col justify-between gap-6 px-4 py-10 sm:px-6 lg:flex-row lg:items-center lg:py-12">
          <div className="max-w-2xl space-y-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <span
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-bold tracking-wide ${
                  isStreamLive
                    ? 'border-rose-300/60 bg-rose-600 text-white'
                    : 'border-[#F0CE68]/55 bg-[#142342]/90 text-[#F6D77B]'
                }`}
              >
                <Radio className={`size-3.5 ${isStreamLive ? 'animate-pulse text-white' : 'text-[#F6D77B]'}`} />
                {isStreamLive ? t('liveNowBadge') : t('streamStandbyBadge')}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-md border border-white/25 bg-[#142342]/70 px-2.5 py-1 text-xs font-semibold text-white backdrop-blur-xs tabular-nums">
                <Users className="size-3.5 text-[#F6D77B]" />
                {liveViewers} {t('viewersWatching')}
              </span>
            </div>

            <p className="text-xs font-semibold uppercase tracking-[0.15em] text-[#F6D77B]">
              {t('streamHeroEyebrow')}
            </p>
            <h1 className="font-display text-3xl font-semibold text-white sm:text-4xl [text-wrap:balance]">
              {t('streamHeroTitle')}
            </h1>
            <p className="text-sm leading-relaxed text-[#EAF0FA] sm:text-base">
              {t('streamHeroSub')}
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-3">
            <a
              href="#live-player"
              className="inline-flex h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-xl bg-[#0284C7] px-5 text-sm font-semibold text-white shadow-soft transition-colors hover:bg-[#0369A1]"
            >
              <Radio className="size-4 text-white" />
              {t('heroWatchLive')}
            </a>
            <Link
              to="/classroom"
              className="inline-flex h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-xl border border-white/30 bg-white/10 px-4 text-sm font-semibold text-white shadow-soft transition-colors hover:bg-white/20"
            >
              <GraduationCap className="size-4 text-[#F6D77B]" />
              {lang === 'am' ? 'Google Classroom (ያለ ሎጊን)' : 'Open Classroom (No Login)'}
            </Link>
            <button
              type="button"
              onClick={() => setAiOpen(true)}
              className="inline-flex h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-xl border border-[#38BDF8]/45 bg-[#0284C7] px-4 text-sm font-semibold text-white shadow-soft transition-colors hover:bg-[#0369A1]"
            >
              <Sparkles className="size-4 text-white" />
              {t('aiHelperOpenFloating')}
            </button>
          </div>
        </div>
      </section>

      <main className="mx-auto max-w-[1600px] space-y-6 px-0 py-0 sm:space-y-8 sm:px-6 sm:py-6">
        {/* Full-Width Theater Stream Player (edge-to-edge on phones, widescreen on desktop) */}
        <section id="live-player" className="w-full">
          <div className="min-w-0 w-full">
            <PublicLivePlayer />
          </div>
        </section>

        {/* Organized 3 Stream Cards: Featured Lesson, Upcoming Class, Study Material */}
        <section className="grid gap-4 px-4 sm:px-0 md:grid-cols-3">
          <article className="luxury-card flex flex-col justify-between rounded-2xl p-5">
            <div>
              <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-[#9A6D08]">
                <Headphones className="size-3.5" />
                <span>{t('streamFeaturedLabel')}</span>
              </p>
              <h2 className="mt-2 font-display text-lg font-semibold text-[#0F1D36]">
                {t('streamFeaturedTitle')}
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed text-[#3A4B6C]">
                {t('streamFeaturedDesc')}
              </p>
            </div>
            <Link
              to="/kitab?tab=audio"
              className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-[#9A6D08] hover:underline"
            >
              {t('streamFeaturedCta')}
              <ArrowRight className="size-3.5 rtl:rotate-180" />
            </Link>
          </article>

          <article className="luxury-card flex flex-col justify-between rounded-2xl p-5">
            <div>
              <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-[#9A6D08]">
                <CalendarClock className="size-3.5" />
                <span>{t('streamUpcomingLabel')}</span>
              </p>
              <h2 className="mt-2 font-display text-lg font-semibold text-[#0F1D36]">
                {t('streamUpcomingTitle')}
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed text-[#3A4B6C]">
                {t('streamUpcomingDesc')}
              </p>
            </div>
            <Link
              to="/#register"
              className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-[#9A6D08] hover:underline"
            >
              {t('streamUpcomingCta')}
              <ArrowRight className="size-3.5 rtl:rotate-180" />
            </Link>
          </article>

          <article className="luxury-card flex flex-col justify-between rounded-2xl p-5">
            <div>
              <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-[#9A6D08]">
                <BookOpen className="size-3.5" />
                <span>{t('streamMaterialLabel')}</span>
              </p>
              <h2 className="mt-2 font-display text-lg font-semibold text-[#0F1D36]">
                {t('streamMaterialTitle')}
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed text-[#3A4B6C]">
                {t('streamMaterialDesc')}
              </p>
            </div>
            <Link
              to="/quran"
              className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-[#9A6D08] hover:underline"
            >
              {t('streamMaterialCta')}
              <ArrowRight className="size-3.5 rtl:rotate-180" />
            </Link>
          </article>
        </section>

        {/* Upcoming Schedule & Study Progress Grid Below Player */}
        <section className="px-4 sm:px-0">
          <aside className="grid gap-5 md:grid-cols-2">
            {/* Upcoming Live Sessions Summary */}
            <div className="luxury-card rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-2 border-b border-[#C89B26]/20 pb-3">
                <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-[#13223D]">
                  <Clock className="size-4 text-[#9C6F0C]" />
                  {t('streamSideScheduleTitle')}
                </h2>
              </div>

              <ul className="space-y-3 text-xs">
                <li className="rounded-xl border border-[#C89B26]/30 bg-[#FDF9EE] p-3">
                  <p className="font-mono font-semibold text-[#9C6F0C]">{t('programWeekendTime')}</p>
                  <p className="mt-0.5 font-semibold text-[#13223D]">{t('programWeekendTitle')}</p>
                  <p className="mt-1 text-[#4A5A78]">{t('programWeekendDesc')}</p>
                </li>
                <li className="rounded-xl border border-border bg-[#F5F7FC] p-3">
                  <p className="font-mono font-semibold text-[#9C6F0C]">{t('programMorningTime')}</p>
                  <p className="mt-0.5 font-semibold text-[#13223D]">{t('programMorningTitle')}</p>
                </li>
                <li className="rounded-xl border border-border bg-[#F5F7FC] p-3">
                  <p className="font-mono font-semibold text-[#9C6F0C]">{t('programEveningTime')}</p>
                  <p className="mt-0.5 font-semibold text-[#13223D]">{t('programEveningTitle')}</p>
                </li>
              </ul>

              <Link
                to="/#register"
                className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-[#0284C7] px-4 text-xs font-semibold text-white shadow-soft transition-colors hover:bg-[#0369A1]"
              >
                {t('heroRegisterNow')}
                <ArrowRight className="size-3.5 rtl:rotate-180" />
              </Link>
            </div>

            {/* Study Progress & Quick Resume Panel */}
            <div className="luxury-card rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-2 border-b border-[#C89B26]/20 pb-3">
                <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-[#13223D]">
                  <GraduationCap className="size-4 text-[#9C6F0C]" />
                  {t('streamSideProgressTitle')}
                </h2>
              </div>

              <div className="space-y-2.5 text-xs">
                <Link
                  to="/quran"
                  className="flex items-center justify-between gap-3 rounded-xl border border-border bg-[#F5F7FC] px-3.5 py-2.5 transition-colors hover:border-[#C89B26]/55 hover:bg-[#EDF2FA]"
                >
                  <div>
                    <p className="font-semibold text-[#13223D]">{t('navQuran')}</p>
                    <p className="text-[#4A5A78]">
                      {progress.quranPage
                        ? `${progress.quranSurah || ''} · ${progress.quranPage} / 604`
                        : lang === 'am'
                          ? '604 ከለር ገጾች · 10 ቃሪኦች'
                          : '604 Pages · 10 Qaris'}
                    </p>
                  </div>
                  <CheckCircle2 className={`size-4 shrink-0 ${progress.quranPage ? 'text-emerald-600' : 'text-[#C89B26]/55'}`} />
                </Link>

                <Link
                  to="/nooraniya"
                  className="flex items-center justify-between gap-3 rounded-xl border border-border bg-[#F5F7FC] px-3.5 py-2.5 transition-colors hover:border-[#C89B26]/55 hover:bg-[#EDF2FA]"
                >
                  <div>
                    <p className="font-semibold text-[#13223D]">{t('navNooraniya')}</p>
                    <p className="text-[#4A5A78]">
                      {progress.nooraniyaLesson
                        ? `${lang === 'am' ? 'ትምህርት' : 'Lesson'} ${progress.nooraniyaLesson} / 17`
                        : lang === 'am'
                          ? '17 የንባብ እና የፊደል ክፍሎች'
                          : '17 Phonetic Lessons'}
                    </p>
                  </div>
                  <CheckCircle2 className={`size-4 shrink-0 ${progress.nooraniyaLesson ? 'text-emerald-600' : 'text-[#C89B26]/55'}`} />
                </Link>

                <Link
                  to="/kitab"
                  className="flex items-center justify-between gap-3 rounded-xl border border-border bg-[#F5F7FC] px-3.5 py-2.5 transition-colors hover:border-[#C89B26]/55 hover:bg-[#EDF2FA]"
                >
                  <div>
                    <p className="font-semibold text-[#13223D]">{t('navKitab')}</p>
                    <p className="text-[#4A5A78]">
                      {t('sectionsRead', { n: `${progress.safinatReadCount}` })}
                    </p>
                  </div>
                  <CheckCircle2 className={`size-4 shrink-0 ${progress.safinatReadCount > 0 ? 'text-emerald-600' : 'text-[#C89B26]/55'}`} />
                </Link>
              </div>
            </div>
          </aside>
        </section>

        <div className="gold-divider" />

        <AlFalahStudioShowcase compact />
      </main>

      <Modal
        open={aiOpen}
        onClose={() => setAiOpen(false)}
        title={t('aiHelperTitle')}
        maxWidth="max-w-2xl"
      >
        <SafinatAiAssistant compact />
      </Modal>
    </div>
  );
}
