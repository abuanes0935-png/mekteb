import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bell,
  BellRing,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  Flame,
  Loader2,
  Moon,
  Plus,
  RotateCcw,
  Sparkles,
  Square,
  Sun,
  Volume2,
} from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  readLocalAdhkarReminder,
  triggerAdhkarReminderAlert,
  writeLocalAdhkarReminder,
  type LocalAdhkarReminderSettings,
} from '../components/AdhkarReminderScheduler.tsx';
import { CelebrationOverlay } from '../components/CelebrationOverlay.tsx';
import { PWAInstallButton } from '../components/PWAControls.tsx';
import { Button, Input, LanguageSwitch, cn } from '../components/ui.tsx';
import {
  getAdhkarForPeriod,
  type AdhkarPeriod,
  type DhikrItem,
} from '../data/adhkarData.ts';
import { apiFetch, getClientLocalClock, getStoredToken, useToast } from '../lib/api.tsx';
import { CENTER_LOGO_URL } from '../lib/centerAssets.ts';
import { useI18n } from '../lib/i18n.tsx';
import {
  getExistingPushSubscription,
  isEmbeddedIframe,
  isIosBrowserNeedsInstallForPush,
  isPushSupported,
  subscribeDevicePush,
} from '../lib/pushNotifications.ts';
import { playStudyBellChime, speakBrowserFallback } from '../lib/quranUtils.ts';
import { usePageSeo } from '../lib/seo.ts';
import type { AdhkarReminderConfig } from '../shared/types.ts';

interface AdhkarProgressStore {
  date: string;
  morning: Record<string, number>;
  evening: Record<string, number>;
  streak: number;
  lastCompletedDate: string;
}

const PROGRESS_STORAGE_KEY = 'alfalah_adhkar_progress_v1';

function getTodayDateString(): string {
  return getClientLocalClock().localDate;
}

function getYesterdayDateString(todayStr: string): string {
  const d = new Date(`${todayStr}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

function loadAdhkarProgress(): AdhkarProgressStore {
  const today = getTodayDateString();
  const empty: AdhkarProgressStore = {
    date: today,
    morning: {},
    evening: {},
    streak: 0,
    lastCompletedDate: '',
  };
  if (typeof window === 'undefined') return empty;
  try {
    const raw = window.localStorage.getItem(PROGRESS_STORAGE_KEY);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<AdhkarProgressStore>;
    const streak = typeof parsed.streak === 'number' ? parsed.streak : 0;
    const lastCompletedDate =
      typeof parsed.lastCompletedDate === 'string' ? parsed.lastCompletedDate : '';
    if (parsed.date !== today) {
      return {
        date: today,
        morning: {},
        evening: {},
        streak,
        lastCompletedDate,
      };
    }
    return {
      date: today,
      morning: parsed.morning && typeof parsed.morning === 'object' ? parsed.morning : {},
      evening: parsed.evening && typeof parsed.evening === 'object' ? parsed.evening : {},
      streak,
      lastCompletedDate,
    };
  } catch {
    return empty;
  }
}

function saveAdhkarProgress(next: AdhkarProgressStore): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
}

function splitArabicTtsChunks(text: string, maxLen = 360): string[] {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];
  if (cleaned.length <= maxLen) return [cleaned];
  const segments = cleaned.split(/(?<=[۝ۗۚۖۗ\.،\n])\s*/);
  const chunks: string[] = [];
  let buf = '';
  for (const seg of segments) {
    if (!seg) continue;
    if ((buf + ' ' + seg).trim().length <= maxLen) {
      buf = (buf + ' ' + seg).trim();
    } else {
      if (buf) chunks.push(buf);
      if (seg.length <= maxLen) {
        buf = seg;
      } else {
        const words = seg.split(' ');
        let wBuf = '';
        for (const w of words) {
          if ((wBuf + ' ' + w).trim().length <= maxLen) {
            wBuf = (wBuf + ' ' + w).trim();
          } else {
            if (wBuf) chunks.push(wBuf);
            wBuf = w;
          }
        }
        buf = wBuf;
      }
    }
  }
  if (buf) chunks.push(buf);
  return chunks;
}

export function PublicAdhkarPage({ embedded = false }: { embedded?: boolean }) {
  const { lang } = useI18n();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  usePageSeo({
    title:
      lang === 'ar'
        ? 'أذكار الصباح والمساء مع التذكير | مركز الفلاح'
        : lang === 'am'
          ? 'አዝካሩ ሶባህ ወል መሳእ (ከማስታወሻ ጋር) | አል-ፈላህ ማዕከል'
          : 'Morning & Evening Adhkar with Daily Reminders | Al-Falah Center',
    description:
      'Authentic Morning & Evening Adhkar (Hisnul Muslim) with Arabic Tashkeel, Amharic & English transliteration, translations, interactive tasbih repeat counters, audio playback, and scheduled daily reminders.',
    path: '/adhkar',
  });

  const initialPeriod: AdhkarPeriod = useMemo(() => {
    const qp = searchParams.get('period');
    if (qp === 'morning' || qp === 'evening') return qp;
    const hr = new Date().getHours();
    return hr >= 15 || hr < 3 ? 'evening' : 'morning';
  }, [searchParams]);

  const [period, setPeriod] = useState<AdhkarPeriod>(initialPeriod);
  const [paperTheme, setPaperTheme] = useState<'parchment' | 'white' | 'night'>('parchment');
  const [arabicFontPx, setArabicFontPx] = useState<number>(28);
  const [showTranslit, setShowTranslit] = useState(true);
  const [showTranslation, setShowTranslation] = useState(true);
  const [showVirtue, setShowVirtue] = useState(true);
  const [hideCompleted, setHideCompleted] = useState(false);

  const [progress, setProgress] = useState<AdhkarProgressStore>(() => loadAdhkarProgress());
  const [celebrationBurstId, setCelebrationBurstId] = useState(0);
  const periodCelebratedRef = useRef<Record<string, boolean>>({});

  // Reminder configuration state (collapsed by default on mobile so Adhkar cards lead)
  const [reminderOpen, setReminderOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true
  );
  const [reminder, setReminder] = useState<LocalAdhkarReminderSettings>(() =>
    readLocalAdhkarReminder()
  );
  const [savingReminder, setSavingReminder] = useState(false);
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);

  // Audio playback state
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [loadingAudioId, setLoadingAudioId] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const playbackCancelRef = useRef(0);
  const audioCacheRef = useRef<Map<string, string>>(new Map());

  const hasSession = Boolean(getStoredToken());

  useEffect(() => {
    const qp = searchParams.get('period');
    if (qp === 'morning' || qp === 'evening') {
      setPeriod(qp);
    }
  }, [searchParams]);

  useEffect(() => {
    let active = true;
    const local = readLocalAdhkarReminder();
    apiFetch<{ reminder: AdhkarReminderConfig | null }>(
      `/api/adhkar/reminders?device_key=${encodeURIComponent(local.device_key)}`
    )
      .then((res) => {
        if (!active || !res?.reminder) return;
        const merged: LocalAdhkarReminderSettings = {
          id: res.reminder.id,
          device_key: res.reminder.device_key || local.device_key,
          display_name: res.reminder.display_name || local.display_name || '',
          morning_enabled: res.reminder.morning_enabled,
          morning_time: res.reminder.morning_time,
          evening_enabled: res.reminder.evening_enabled,
          evening_time: res.reminder.evening_time,
          voice_enabled: res.reminder.voice_enabled,
        };
        setReminder(merged);
        writeLocalAdhkarReminder(merged);
      })
      .catch(() => {});

    if (isPushSupported()) {
      getExistingPushSubscription()
        .then((sub) => {
          if (active) setPushSubscribed(Boolean(sub));
        })
        .catch(() => {});
    }

    return () => {
      active = false;
    };
  }, []);

  const stopAudio = useCallback(() => {
    playbackCancelRef.current += 1;
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    setPlayingId(null);
    setLoadingAudioId(null);
  }, []);

  useEffect(() => {
    return () => {
      stopAudio();
    };
  }, [stopAudio]);

  const items = useMemo(() => getAdhkarForPeriod(period), [period]);
  const countsMap = period === 'morning' ? progress.morning : progress.evening;

  const completedItemsCount = useMemo(
    () => items.filter((item) => (countsMap[item.id] ?? 0) >= item.repeat).length,
    [countsMap, items]
  );

  const visibleItems = useMemo(
    () =>
      hideCompleted
        ? items.filter((item) => (countsMap[item.id] ?? 0) < item.repeat)
        : items,
    [countsMap, hideCompleted, items]
  );

  const handleSelectPeriod = (nextPeriod: AdhkarPeriod) => {
    stopAudio();
    setPeriod(nextPeriod);
    setSearchParams({ period: nextPeriod }, { replace: true });
  };

  const handleIncrementDhikr = (item: DhikrItem, step = 1) => {
    const today = getTodayDateString();
    setProgress((prev) => {
      const base =
        prev.date === today
          ? prev
          : {
              date: today,
              morning: {},
              evening: {},
              streak: prev.streak,
              lastCompletedDate: prev.lastCompletedDate,
            };

      const currentMap = period === 'morning' ? { ...base.morning } : { ...base.evening };
      const curVal = currentMap[item.id] ?? 0;
      const nextVal = Math.min(item.repeat, curVal + step);
      currentMap[item.id] = nextVal;

      const updatedStore: AdhkarProgressStore = {
        ...base,
        morning: period === 'morning' ? currentMap : base.morning,
        evening: period === 'evening' ? currentMap : base.evening,
      };

      const doneAll = items.every((entry) => (currentMap[entry.id] ?? 0) >= entry.repeat);
      if (doneAll) {
        const yesterday = getYesterdayDateString(today);
        if (updatedStore.lastCompletedDate !== today) {
          updatedStore.streak =
            updatedStore.lastCompletedDate === yesterday ? updatedStore.streak + 1 : 1;
          updatedStore.lastCompletedDate = today;
        }
        const key = `${today}:${period}`;
        if (!periodCelebratedRef.current[key]) {
          periodCelebratedRef.current[key] = true;
          window.setTimeout(() => {
            setCelebrationBurstId((n) => n + 1);
            playStudyBellChime();
            toast.success(
              lang === 'ar'
                ? period === 'morning'
                  ? 'ما شاء الله! أتممت أذكار الصباح لهذا اليوم.'
                  : 'ما شاء الله! أتممت أذكار المساء لهذا اليوم.'
                : lang === 'en'
                  ? `MashaAllah! You completed all ${period === 'morning' ? 'Morning' : 'Evening'} Adhkar today.`
                  : `ማሻአላህ! የዛሬውን ${period === 'morning' ? 'የጠዋት' : 'የማታ'} አዝካር በሙሉ አጠናቀዋል።`
            );
          }, 80);
        }
      }

      saveAdhkarProgress(updatedStore);
      return updatedStore;
    });
  };

  const handleResetItem = (itemId: string) => {
    const today = getTodayDateString();
    setProgress((prev) => {
      const base =
        prev.date === today
          ? prev
          : {
              date: today,
              morning: {},
              evening: {},
              streak: prev.streak,
              lastCompletedDate: prev.lastCompletedDate,
            };
      const currentMap = period === 'morning' ? { ...base.morning } : { ...base.evening };
      delete currentMap[itemId];
      const next: AdhkarProgressStore = {
        ...base,
        morning: period === 'morning' ? currentMap : base.morning,
        evening: period === 'evening' ? currentMap : base.evening,
      };
      saveAdhkarProgress(next);
      return next;
    });
  };

  const handleResetPeriod = () => {
    const today = getTodayDateString();
    setProgress((prev) => {
      const next: AdhkarProgressStore = {
        ...prev,
        date: today,
        morning: period === 'morning' ? {} : prev.morning,
        evening: period === 'evening' ? {} : prev.evening,
      };
      saveAdhkarProgress(next);
      return next;
    });
  };

  const getArabicText = (item: DhikrItem): string =>
    period === 'evening' && item.arabic_evening ? item.arabic_evening : item.arabic_morning;

  const getAmharicTranslit = (item: DhikrItem): string =>
    period === 'evening' && item.translit_am_evening
      ? item.translit_am_evening
      : item.translit_am_morning;

  const getEnglishTranslit = (item: DhikrItem): string =>
    period === 'evening' && item.translit_en_evening
      ? item.translit_en_evening
      : item.translit_en_morning;

  const getTranslation = (item: DhikrItem): string => {
    if (lang === 'en') {
      return period === 'evening' && item.translation_en_evening
        ? item.translation_en_evening
        : item.translation_en_morning;
    }
    return period === 'evening' && item.translation_am_evening
      ? item.translation_am_evening
      : item.translation_am_morning;
  };

  const handlePlayDhikr = async (item: DhikrItem) => {
    if (playingId === item.id || loadingAudioId === item.id) {
      stopAudio();
      return;
    }
    stopAudio();
    const token = playbackCancelRef.current;
    const arabicText = getArabicText(item);
    const chunks = splitArabicTtsChunks(arabicText, 350);
    if (chunks.length === 0) return;

    setLoadingAudioId(item.id);
    try {
      for (let i = 0; i < chunks.length; i++) {
        if (playbackCancelRef.current !== token) return;
        const chunk = chunks[i];
        let src = audioCacheRef.current.get(chunk);
        if (!src) {
          const res = await apiFetch<{ audioBase64?: string; mimeType?: string }>(
            '/api/quran/coach-tts',
            {
              method: 'POST',
              body: JSON.stringify({
                text: chunk,
                lang: 'ar',
                voice: 'Charon',
              }),
            }
          );
          if (res?.audioBase64) {
            src = `data:${res.mimeType || 'audio/wav'};base64,${res.audioBase64}`;
            audioCacheRef.current.set(chunk, src);
          }
        }
        if (playbackCancelRef.current !== token) return;
        if (!src) throw new Error('Audio unavailable');

        setLoadingAudioId(null);
        setPlayingId(item.id);

        await new Promise<void>((resolve, reject) => {
          const audio = new Audio(src);
          audioRef.current = audio;
          audio.onended = () => resolve();
          audio.onerror = () => reject(new Error('Playback failed'));
          audio.play().catch(reject);
        });
      }
      if (playbackCancelRef.current === token) {
        setPlayingId(null);
      }
    } catch {
      if (playbackCancelRef.current !== token) return;
      setLoadingAudioId(null);
      setPlayingId(item.id);
      speakBrowserFallback(arabicText, 'ar', (didSpeak) => {
        if (playbackCancelRef.current === token) {
          setPlayingId(null);
          if (!didSpeak) {
            toast.error(
              lang === 'ar'
                ? 'تعذّر تشغيل الصوت حالياً، يرجى القراءة نصياً.'
                : lang === 'en'
                  ? 'Audio could not start on this browser; please recite from text.'
                  : 'ድምጹን ማጫወት አልተቻለም፤ እባክዎ ከጽሑፉ ያንብቡ።'
            );
          }
        }
      });
    }
  };

  const handleSaveReminder = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setSavingReminder(true);
    try {
      writeLocalAdhkarReminder(reminder);
      const res = await apiFetch<{ ok: boolean; reminder: AdhkarReminderConfig }>(
        '/api/adhkar/reminders',
        {
          method: 'POST',
          body: JSON.stringify({
            device_key: reminder.device_key,
            display_name: reminder.display_name,
            morning_enabled: reminder.morning_enabled,
            morning_time: reminder.morning_time,
            evening_enabled: reminder.evening_enabled,
            evening_time: reminder.evening_time,
            voice_enabled: reminder.voice_enabled,
          }),
        }
      );
      if (res?.reminder) {
        const updated: LocalAdhkarReminderSettings = {
          ...reminder,
          id: res.reminder.id,
        };
        setReminder(updated);
        writeLocalAdhkarReminder(updated);
      }
      if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
        try {
          await Notification.requestPermission();
        } catch {
          // ignore
        }
      }
      toast.success(
        lang === 'ar'
          ? 'تم حفظ منبه أذكار الصباح والمساء بنجاح.'
          : lang === 'en'
            ? 'Morning & Evening Adhkar reminder saved!'
            : 'የጠዋትና የማታ አዝካር ማስታወሻ ተቀምጧል!'
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save reminder');
    } finally {
      setSavingReminder(false);
    }
  };

  const handleEnableDevicePush = async () => {
    if (isIosBrowserNeedsInstallForPush()) {
      toast.error(
        lang === 'am'
          ? 'በአይፎን/iPad ማሳወቂያ ለማግኘት Share → Add to Home Screen ይጫኑ።'
          : 'On iPhone/iPad, tap Share → Add to Home Screen first to enable push notifications.'
      );
      return;
    }
    if (!isPushSupported()) {
      toast.error(
        lang === 'am'
          ? 'ይህ ብራውዘር Push notification አይደግፍም።'
          : 'Push notifications are not supported in this browser.'
      );
      return;
    }
    setPushBusy(true);
    try {
      const outcome = await subscribeDevicePush({ lang });
      if (outcome.ok) {
        setPushSubscribed(true);
        await handleSaveReminder();
        toast.success(
          lang === 'ar'
            ? 'تم تفعيل إشعارات الجهاز بنجاح!'
            : lang === 'en'
              ? 'Device notifications enabled for daily Adhkar!'
              : 'የስልክ/ብራውዘር አዝካር ማስታወሻ በርቷል!'
        );
      } else if (outcome.reason === 'denied') {
        const inIframe = isEmbeddedIframe();
        toast.error(
          inIframe
            ? lang === 'am'
              ? 'ማሳወቂያ ለማብራት ገጹን በአዲስ ብራውዘር ታብ ይክፈቱ።'
              : 'Open this page in a full browser tab to enable notifications.'
            : lang === 'am'
              ? 'በብራውዘር ቅንብር ውስጥ Notifications ወደ Allow ይቀይሩ።'
              : 'Please allow Notifications in your browser site settings.'
        );
      } else {
        toast.error(
          lang === 'am'
            ? 'የማሳወቂያ አገልግሎቱን ማብራት አልተቻለም። እባክዎ ገጹን በዋና ብራውዘር ይክፈቱ።'
            : lang === 'ar'
              ? 'تعذّر تفعيل الإشعارات، يرجى المحاولة من متصفح كامل.'
              : `Could not enable push alerts (${outcome.reason || 'failed'})`
        );
      }
    } finally {
      setPushBusy(false);
    }
  };

  const paperStyles =
    paperTheme === 'night'
      ? 'bg-[#12192B] text-[#F4F6FA] border-[#D4AF37]/30'
      : paperTheme === 'white'
        ? 'bg-white text-slate-900 border-stone-200'
        : 'bg-[#FCF7EB] text-[#1A2E28] border-[#D8C79D]';

  const L = {
    title:
      lang === 'ar'
        ? 'أذكار الصباح والمساء مع التذكير'
        : lang === 'en'
          ? 'Morning & Evening Adhkar'
          : 'አዝካሩ ሶባህ ወል መሳእ (ከማስታወሻ ጋር)',
    subtitle:
      lang === 'ar'
        ? 'أذكار حصن المسلم الصحيحة بالتشكيل والفضل والعداد التفاعلي والتذكير اليومي صباحاً ومساءً.'
        : lang === 'en'
          ? 'Authentic Prophetic remembrance for dawn and dusk with full Tashkeel, transliteration, translation, tap counters, voice audio, and scheduled daily reminders.'
          : 'ትክክለኛ የጠዋትና የማታ አዝካሮች ከተሽኪል፣ በአማርኛ አነባበብና ትርጉም፣ ከድምፅ ንባብ፣ ከተስቢሕ መቁጠሪያ እና ከዕለታዊ ማስታወሻ ጋር።',
    backHome: lang === 'ar' ? 'الرئيسية' : lang === 'en' ? 'Home' : 'ዋና ገጽ',
    morning: lang === 'ar' ? 'أذكار الصباح' : lang === 'en' ? 'Morning Adhkar' : 'የጠዋት አዝካር (ሶባህ)',
    evening: lang === 'ar' ? 'أذكار المساء' : lang === 'en' ? 'Evening Adhkar' : 'የማታ አዝካር (መሳእ)',
  };

  const progressPct = items.length > 0 ? Math.round((completedItemsCount / items.length) * 100) : 0;

  return (
    <div className={cn(embedded ? 'space-y-6' : 'min-h-screen bg-background text-foreground pb-24 md:pb-8')}>
      <CelebrationOverlay burstId={celebrationBurstId} lang={lang} />

      {!embedded && (
        <header className="border-b border-gold/25 bg-hero text-white">
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-3.5 py-2.5 sm:px-5 sm:py-4">
            <Link to="/" className="flex min-w-0 shrink items-center gap-2.5 sm:gap-3">
              <img
                src={CENTER_LOGO_URL}
                alt="Al-Falah Center"
                referrerPolicy="no-referrer"
                className="size-11 sm:size-20 shrink-0 rounded-xl sm:rounded-2xl bg-white p-1 object-contain shadow-md ring-2 ring-gold/80"
              />
              <span className="truncate font-display text-base sm:text-lg font-semibold tracking-tight">
                {L.title}
              </span>
            </Link>

            <nav className="hidden items-center gap-5 text-sm font-medium text-white/85 md:flex">
              <Link to="/" className="shrink-0 whitespace-nowrap underline-offset-4 hover:text-white hover:underline">
                {L.backHome}
              </Link>
              <Link to="/quran" className="shrink-0 whitespace-nowrap underline-offset-4 hover:text-white hover:underline">
                {lang === 'ar' ? 'القرآن للجميع' : lang === 'am' ? 'ቁርዓን ለሁሉም' : 'Quran for All'}
              </Link>
              <Link to="/nooraniya" className="shrink-0 whitespace-nowrap underline-offset-4 hover:text-white hover:underline">
                {lang === 'ar' ? 'النورانية' : lang === 'am' ? 'ኑራኒያ' : 'Al-Nooraniya'}
              </Link>
              <Link to="/kitab" className="shrink-0 whitespace-nowrap underline-offset-4 hover:text-white hover:underline">
                {lang === 'ar' ? 'سفينة النجاة' : lang === 'am' ? 'ሰፊና ኪታብ' : 'Safinat Kitab'}
              </Link>
            </nav>

            <div className="flex shrink-0 items-center gap-2">
              <PWAInstallButton tone="dark" compact />
              <LanguageSwitch tone="dark" />
              <Link
                to={hasSession ? '/app/student/adhkar' : '/'}
                className="hidden sm:inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#0284C7] px-3.5 text-xs font-semibold text-white shadow-soft transition-colors hover:bg-[#0369A1]"
              >
                <ArrowLeft className="size-3.5 rtl:rotate-180" />
                {L.backHome}
              </Link>
            </div>
          </div>

          <div className="mx-auto hidden max-w-7xl px-5 pb-7 pt-2 sm:block">
            <h1 className="font-display text-2xl font-semibold sm:text-3xl [text-wrap:balance]">
              {L.title}
            </h1>
            <p className="mt-1.5 max-w-3xl text-xs leading-relaxed text-white/85 sm:text-sm">
              {L.subtitle}
            </p>
          </div>
        </header>
      )}

      <div className={cn(embedded ? 'space-y-5' : 'mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6')}>
        {/* Morning / Evening Toggle & Daily Progress Summary */}
        <section className="rounded-2xl border border-gold/40 bg-card p-5 shadow-soft">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="inline-flex rounded-xl border border-border bg-muted/40 p-1">
              <button
                type="button"
                onClick={() => handleSelectPeriod('morning')}
                className={cn(
                  'inline-flex h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-4 text-xs font-semibold transition-colors sm:text-sm',
                  period === 'morning'
                    ? 'bg-[#0284C7] text-white shadow-soft'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                <Sun className="size-4" />
                {L.morning}
              </button>
              <button
                type="button"
                onClick={() => handleSelectPeriod('evening')}
                className={cn(
                  'inline-flex h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-4 text-xs font-semibold transition-colors sm:text-sm',
                  period === 'evening'
                    ? 'bg-[#0F1D36] text-white shadow-soft'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                <Moon className="size-4" />
                {L.evening}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs font-semibold">
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 font-mono tabular-nums text-foreground">
                <CheckCircle2 className="size-4 text-emerald-600" />
                {completedItemsCount} / {items.length} ({progressPct}%)
              </span>
              {progress.streak > 0 && (
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 font-mono tabular-nums text-amber-700 dark:text-amber-300">
                  <Flame className="size-4" />
                  {lang === 'ar'
                    ? `${progress.streak} أيام`
                    : lang === 'en'
                      ? `${progress.streak}d streak`
                      : `${progress.streak} ቀን ተከታታይ`}
                </span>
              )}
              <button
                type="button"
                onClick={() => setReminderOpen((v) => !v)}
                className={cn(
                  'inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 text-xs font-semibold transition-colors',
                  reminder.morning_enabled || reminder.evening_enabled
                    ? 'border-[#0284C7]/45 bg-[#E0F2FE]/60 text-[#0369A1]'
                    : 'border-border bg-background text-muted-foreground hover:text-foreground'
                )}
              >
                <BellRing className="size-3.5" />
                {lang === 'ar'
                  ? 'إعدادات التذكير'
                  : lang === 'en'
                    ? 'Reminder Settings'
                    : 'ማስታወሻ (ሰዓት መሙያ)'}
              </button>
            </div>
          </div>

          {/* Progress Bar */}
          <div className="mt-4 h-2 w-full overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-[#0284C7] transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>

          {/* Display Controls */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border/70 pt-3.5 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center rounded-lg border border-border bg-background p-0.5">
                {(['parchment', 'white', 'night'] as const).map((th) => (
                  <button
                    key={th}
                    type="button"
                    onClick={() => setPaperTheme(th)}
                    className={cn(
                      'rounded-md px-2.5 py-1 text-[11px] font-semibold capitalize transition-colors',
                      paperTheme === th
                        ? 'bg-[#0284C7] text-white'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {th === 'parchment'
                      ? lang === 'am'
                        ? 'ብራና'
                        : lang === 'ar'
                          ? 'ورق'
                          : 'Parchment'
                      : th === 'white'
                        ? lang === 'am'
                          ? 'ነጭ'
                          : lang === 'ar'
                            ? 'أبيض'
                            : 'Light'
                        : lang === 'am'
                          ? 'ሌሊት'
                          : lang === 'ar'
                            ? 'ليلي'
                            : 'Night'}
                  </button>
                ))}
              </div>

              <div className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2 py-1">
                <button
                  type="button"
                  onClick={() => setArabicFontPx((s) => Math.max(20, s - 2))}
                  className="px-1.5 font-mono text-xs font-bold hover:text-[#0284C7]"
                  aria-label="Decrease font size"
                >
                  A-
                </button>
                <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                  {arabicFontPx}px
                </span>
                <button
                  type="button"
                  onClick={() => setArabicFontPx((s) => Math.min(44, s + 2))}
                  className="px-1.5 font-mono text-xs font-bold hover:text-[#0284C7]"
                  aria-label="Increase font size"
                >
                  A+
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowTranslit((v) => !v)}
                className={cn(
                  'rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors',
                  showTranslit
                    ? 'border-[#0284C7]/45 bg-[#0284C7]/10 text-[#0369A1]'
                    : 'border-border text-muted-foreground'
                )}
              >
                {lang === 'ar' ? 'النطق' : lang === 'en' ? 'Transliteration' : 'አነባበብ'}
              </button>
              <button
                type="button"
                onClick={() => setShowTranslation((v) => !v)}
                className={cn(
                  'rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors',
                  showTranslation
                    ? 'border-[#0284C7]/45 bg-[#0284C7]/10 text-[#0369A1]'
                    : 'border-border text-muted-foreground'
                )}
              >
                {lang === 'ar' ? 'الترجمة' : lang === 'en' ? 'Meaning' : 'ትርጉም'}
              </button>
              <button
                type="button"
                onClick={() => setShowVirtue((v) => !v)}
                className={cn(
                  'rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors',
                  showVirtue
                    ? 'border-[#0284C7]/45 bg-[#0284C7]/10 text-[#0369A1]'
                    : 'border-border text-muted-foreground'
                )}
              >
                {lang === 'ar' ? 'الفضل' : lang === 'en' ? 'Virtue' : 'ትሩፋት'}
              </button>
              <button
                type="button"
                onClick={() => setHideCompleted((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-[11px] font-semibold text-muted-foreground hover:text-foreground"
              >
                {hideCompleted ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />}
                {lang === 'ar'
                  ? hideCompleted
                    ? 'إظهار الكل'
                    : 'إخفاء المكتمل'
                  : lang === 'en'
                    ? hideCompleted
                      ? 'Show All'
                      : 'Hide Done'
                    : hideCompleted
                      ? 'ሁሉንም አሳይ'
                      : 'የተጠናቀቁ ደብቅ'}
              </button>
              {completedItemsCount > 0 && (
                <button
                  type="button"
                  onClick={handleResetPeriod}
                  className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-[11px] font-semibold text-muted-foreground hover:text-foreground"
                >
                  <RotateCcw className="size-3.5" />
                  {lang === 'ar' ? 'تصفير الكل' : lang === 'en' ? 'Reset' : 'እንደገና ጀምር'}
                </button>
              )}
            </div>
          </div>
        </section>

        {/* Daily Morning & Evening Reminder Card */}
        {reminderOpen && (
          <form
            onSubmit={handleSaveReminder}
            className="rounded-2xl border border-[#0284C7]/35 bg-card p-5 shadow-soft"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-foreground">
                  <Bell className="size-5 text-[#0284C7]" />
                  {lang === 'ar'
                    ? 'منبه أذكار الصباح والمساء اليومي'
                    : lang === 'en'
                      ? 'Daily Morning & Evening Adhkar Reminder'
                      : 'የጠዋትና የማታ አዝካር ዕለታዊ ማስታወሻ'}
                </h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  {lang === 'ar'
                    ? 'حدد موعد التذكير صباحاً ومساءً ليصلك التنبيه بالصوت وإشعار الجهاز في وقته.'
                    : lang === 'en'
                      ? 'Choose your daily dawn and dusk reminder times to receive chime/voice alerts and device notifications.'
                      : 'በየቀኑ ጠዋትና ማታ የሚያስታውስዎትን ሰዓት ይምረጡ — በድምፅና በስልክ ማሳወቂያ እንዳይረሱ ያደርግዎታል።'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    triggerAdhkarReminderAlert({
                      period: 'morning',
                      scheduledTime: reminder.morning_time,
                      displayName: reminder.display_name,
                      voiceEnabled: reminder.voice_enabled,
                      lang,
                    })
                  }
                >
                  <Sun className="size-3.5 text-amber-500" />
                  {lang === 'ar' ? 'تجربة الصباح' : lang === 'en' ? 'Test Morning' : 'የጠዋት ሙከራ'}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    triggerAdhkarReminderAlert({
                      period: 'evening',
                      scheduledTime: reminder.evening_time,
                      displayName: reminder.display_name,
                      voiceEnabled: reminder.voice_enabled,
                      lang,
                    })
                  }
                >
                  <Moon className="size-3.5 text-sky-600" />
                  {lang === 'ar' ? 'تجربة المساء' : lang === 'en' ? 'Test Evening' : 'የማታ ሙከራ'}
                </Button>
              </div>
            </div>

            <div className="mt-4 grid gap-4 md:grid-cols-3">
              {/* Name */}
              <div className="rounded-xl border border-border bg-background p-3.5">
                <label className="block text-xs font-semibold text-foreground">
                  {lang === 'ar'
                    ? 'اسمك (اختياري للتذكير)'
                    : lang === 'en'
                      ? 'Your Name (Optional)'
                      : 'ስምዎ (በማስታወሻው እንዲጠራ - አማራጭ)'}
                </label>
                <Input
                  className="mt-2"
                  placeholder={lang === 'am' ? 'ምሳሌ፦ አብዱልከሪም' : 'e.g. Abdulkerim'}
                  value={reminder.display_name}
                  onChange={(e) =>
                    setReminder((prev) => ({ ...prev, display_name: e.target.value }))
                  }
                />
                <label className="mt-3 flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={reminder.voice_enabled}
                    onChange={(e) =>
                      setReminder((prev) => ({ ...prev, voice_enabled: e.target.checked }))
                    }
                    className="size-4 rounded border-border accent-[#0284C7]"
                  />
                  {lang === 'ar'
                    ? 'تفعيل صوت التذكير'
                    : lang === 'en'
                      ? 'Enable voice & bell alert'
                      : 'የድምፅና የደወል ማስታወሻ ይሰራ'}
                </label>
              </div>

              {/* Morning Reminder */}
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                    <Sun className="size-4 text-amber-500" />
                    {L.morning}
                  </span>
                  <input
                    type="checkbox"
                    checked={reminder.morning_enabled}
                    onChange={(e) =>
                      setReminder((prev) => ({ ...prev, morning_enabled: e.target.checked }))
                    }
                    aria-label="Enable morning reminder"
                    className="size-4 rounded accent-[#0284C7]"
                  />
                </div>
                <Input
                  type="time"
                  className="mt-2 font-mono"
                  disabled={!reminder.morning_enabled}
                  value={reminder.morning_time}
                  onChange={(e) =>
                    setReminder((prev) => ({ ...prev, morning_time: e.target.value }))
                  }
                />
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {[
                    { t: '05:30', label: lang === 'am' ? 'ፈጅር 05:30' : '05:30' },
                    { t: '06:00', label: '06:00' },
                    { t: '07:00', label: '07:00' },
                  ].map((p) => (
                    <button
                      key={p.t}
                      type="button"
                      onClick={() =>
                        setReminder((prev) => ({
                          ...prev,
                          morning_enabled: true,
                          morning_time: p.t,
                        }))
                      }
                      className={cn(
                        'rounded border px-2 py-0.5 font-mono text-[11px] font-medium transition-colors',
                        reminder.morning_time === p.t && reminder.morning_enabled
                          ? 'border-[#0284C7] bg-[#0284C7] text-white'
                          : 'border-border bg-background text-muted-foreground hover:text-foreground'
                      )}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Evening Reminder */}
              <div className="rounded-xl border border-sky-500/30 bg-sky-500/5 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                    <Moon className="size-4 text-sky-600" />
                    {L.evening}
                  </span>
                  <input
                    type="checkbox"
                    checked={reminder.evening_enabled}
                    onChange={(e) =>
                      setReminder((prev) => ({ ...prev, evening_enabled: e.target.checked }))
                    }
                    aria-label="Enable evening reminder"
                    className="size-4 rounded accent-[#0284C7]"
                  />
                </div>
                <Input
                  type="time"
                  className="mt-2 font-mono"
                  disabled={!reminder.evening_enabled}
                  value={reminder.evening_time}
                  onChange={(e) =>
                    setReminder((prev) => ({ ...prev, evening_time: e.target.value }))
                  }
                />
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {[
                    { t: '16:30', label: lang === 'am' ? 'ዐስር 16:30' : '16:30' },
                    { t: '17:30', label: '17:30' },
                    { t: '18:30', label: lang === 'am' ? 'መግሪብ 18:30' : '18:30' },
                  ].map((p) => (
                    <button
                      key={p.t}
                      type="button"
                      onClick={() =>
                        setReminder((prev) => ({
                          ...prev,
                          evening_enabled: true,
                          evening_time: p.t,
                        }))
                      }
                      className={cn(
                        'rounded border px-2 py-0.5 font-mono text-[11px] font-medium transition-colors',
                        reminder.evening_time === p.t && reminder.evening_enabled
                          ? 'border-[#0284C7] bg-[#0284C7] text-white'
                          : 'border-border bg-background text-muted-foreground hover:text-foreground'
                      )}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border/70 pt-3.5">
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" variant="outline" size="sm" disabled={pushBusy} onClick={handleEnableDevicePush}>
                  {pushBusy ? <Loader2 className="size-3.5 animate-spin" /> : <BellRing className="size-3.5 text-[#0284C7]" />}
                  {pushSubscribed
                    ? lang === 'ar'
                      ? 'إشعارات الجهاز مفعلة ✓'
                      : lang === 'en'
                        ? 'Device Push Active ✓'
                        : 'የስልክ ማሳወቂያ በርቷል ✓'
                    : lang === 'ar'
                      ? 'تفعيل إشعارات الجهاز'
                      : lang === 'en'
                        ? 'Enable Device Push Alerts'
                        : 'የስልክ/ብራውዘር ማስታወቂያ አብራ'}
                </Button>
              </div>
              <Button type="submit" disabled={savingReminder}>
                {savingReminder ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
                {lang === 'ar'
                  ? 'حفظ إعدادات التذكير'
                  : lang === 'en'
                    ? 'Save Reminder'
                    : 'ማስታወሻ አስቀምጥ'}
              </Button>
            </div>
          </form>
        )}

        {/* Adhkar Cards List */}
        {visibleItems.length === 0 ? (
          <div className="rounded-2xl border border-emerald-500/30 bg-card p-8 text-center shadow-soft">
            <Sparkles className="mx-auto size-8 text-emerald-600" />
            <p className="mt-3 font-display text-xl font-semibold text-foreground">
              {lang === 'ar'
                ? 'ما شاء الله! أكملت جميع الأذكار لهذا الوقت.'
                : lang === 'en'
                  ? 'MashaAllah! All Adhkar for this period are complete.'
                  : 'ማሻአላህ! የዚህን ክፍለ-ጊዜ አዝካር በሙሉ አጠናቀዋል።'}
            </p>
            <Button type="button" variant="outline" className="mt-4" onClick={() => setHideCompleted(false)}>
              {lang === 'ar' ? 'عرض جميع الأذكار' : lang === 'en' ? 'Show All Adhkar' : 'ሁሉንም አዝካሮች አሳይ'}
            </Button>
          </div>
        ) : (
          <div className="space-y-4">
            {visibleItems.map((item) => {
              const count = countsMap[item.id] ?? 0;
              const isDone = count >= item.repeat;
              const isPlaying = playingId === item.id;
              const isLoadingAudio = loadingAudioId === item.id;

              const title =
                lang === 'ar' ? item.title_ar : lang === 'en' ? item.title_en : item.title_am;
              const source =
                lang === 'ar' ? item.source_ar : lang === 'en' ? item.source_en : item.source_am;
              const virtue =
                lang === 'ar' ? item.virtue_ar : lang === 'en' ? item.virtue_en : item.virtue_am;

              return (
                <article
                  key={item.id}
                  className={cn(
                    'rounded-2xl border p-5 shadow-soft transition-all sm:p-6',
                    paperStyles,
                    isDone && 'ring-2 ring-emerald-500/50'
                  )}
                >
                  {/* Card Top Metadata & Audio Control */}
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-current/10 pb-3">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold opacity-75">
                        #{item.order} · {source} ·{' '}
                        <span className="font-mono">
                          {item.repeat}×
                        </span>
                      </p>
                      <h3 className="mt-0.5 font-display text-lg font-semibold sm:text-xl">
                        {title}
                      </h3>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handlePlayDhikr(item)}
                        className={cn(
                          'inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-xs font-semibold transition-colors',
                          isPlaying
                            ? 'bg-rose-600 text-white hover:bg-rose-700'
                            : 'bg-[#0284C7] text-white hover:bg-[#0369A1]'
                        )}
                      >
                        {isLoadingAudio ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : isPlaying ? (
                          <Square className="size-3.5" />
                        ) : (
                          <Volume2 className="size-3.5" />
                        )}
                        {isPlaying
                          ? lang === 'ar'
                            ? 'إيقاف'
                            : lang === 'en'
                              ? 'Stop'
                              : 'አቁም'
                          : lang === 'ar'
                            ? 'استماع'
                            : lang === 'en'
                              ? 'Listen'
                              : 'አድምጥ'}
                      </button>

                      {count > 0 && (
                        <button
                          type="button"
                          onClick={() => handleResetItem(item.id)}
                          aria-label="Reset item counter"
                          className="inline-flex size-9 items-center justify-center rounded-lg border border-current/20 opacity-75 transition-opacity hover:opacity-100"
                        >
                          <RotateCcw className="size-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Arabic Dhikr Text */}
                  <p
                    dir="rtl"
                    style={{ fontSize: `${arabicFontPx}px`, lineHeight: 2.05 }}
                    className="mt-4 whitespace-pre-line text-right font-arabic font-medium"
                  >
                    {getArabicText(item)}
                  </p>

                  {/* Transliteration */}
                  {showTranslit && (
                    <div className="mt-4 space-y-1 rounded-xl border border-current/10 bg-black/[0.03] px-4 py-3 dark:bg-white/[0.04]">
                      <p className="text-sm leading-relaxed font-medium">
                        {lang === 'en' ? getEnglishTranslit(item) : getAmharicTranslit(item)}
                      </p>
                      {lang === 'am' && (
                        <p className="text-xs leading-relaxed opacity-75">
                          {getEnglishTranslit(item)}
                        </p>
                      )}
                    </div>
                  )}

                  {/* Translation */}
                  {showTranslation && lang !== 'ar' && (
                    <p className="mt-3 text-sm leading-relaxed opacity-90">
                      {getTranslation(item)}
                    </p>
                  )}

                  {/* Virtue */}
                  {showVirtue && virtue && (
                    <p className="mt-3 border-t border-current/10 pt-2.5 text-xs leading-relaxed opacity-80">
                      <span className="font-semibold">
                        {lang === 'ar' ? 'الفضل: ' : lang === 'en' ? 'Virtue: ' : 'ትሩፋት፦ '}
                      </span>
                      {virtue}
                    </p>
                  )}

                  {/* Interactive Tasbih / Repeat Counter */}
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-current/15 pt-4">
                    <div className="flex items-center gap-2 text-xs font-mono font-semibold tabular-nums">
                      <span
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1',
                          isDone
                            ? 'bg-emerald-600 text-white'
                            : 'bg-black/10 dark:bg-white/10'
                        )}
                      >
                        {isDone && <Check className="size-3.5" />}
                        {count} / {item.repeat}
                      </span>
                      {isDone && (
                        <span className="text-xs font-sans font-semibold text-emerald-600 dark:text-emerald-400">
                          {lang === 'ar' ? 'مكتمل' : lang === 'en' ? 'Completed' : 'ተጠናቋል'}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      {item.repeat >= 100 && !isDone && (
                        <button
                          type="button"
                          onClick={() => handleIncrementDhikr(item, 10)}
                          className="inline-flex h-10 shrink-0 items-center gap-1 rounded-xl border border-[#0284C7]/45 px-3 font-mono text-xs font-bold text-[#0284C7] transition-colors hover:bg-[#0284C7]/10"
                        >
                          +10
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isDone}
                        onClick={() => handleIncrementDhikr(item, 1)}
                        className={cn(
                          'inline-flex h-10 min-w-[140px] shrink-0 items-center justify-center gap-2 rounded-xl px-4 text-xs font-semibold transition-all active:scale-95',
                          isDone
                            ? 'cursor-default bg-emerald-600 text-white'
                            : 'bg-[#0284C7] text-white shadow-soft hover:bg-[#0369A1]'
                        )}
                      >
                        {isDone ? (
                          <>
                            <CheckCircle2 className="size-4" />
                            {lang === 'ar' ? 'تم بحمد الله' : lang === 'en' ? 'Done' : 'ተጠናቋል'}
                          </>
                        ) : (
                          <>
                            <Plus className="size-4" />
                            {lang === 'ar'
                              ? `تسبيح (${count}/${item.repeat})`
                              : lang === 'en'
                                ? `Count (${count}/${item.repeat})`
                                : `ቁጠር (${count}/${item.repeat})`}
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
