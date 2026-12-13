import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bell,
  Bookmark,
  BookmarkCheck,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Headphones,
  Loader2,
  Mic,
  MicOff,
  Moon,
  Palette,
  Pause,
  Play,
  Plus,
  Repeat,
  RotateCcw,
  Square,
  Sun,
  UserPlus,
  Volume2,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { PWAInstallButton } from '../components/PWAControls.tsx';
import { triggerVoiceStudyCall } from '../components/QuranStudyScheduler.tsx';
import { Button, Input, LanguageSwitch, Select, cn } from '../components/ui.tsx';
import { apiFetch, getStoredToken, useToast } from '../lib/api.tsx';
import { CENTER_LOGO_URL } from '../lib/centerAssets.ts';
import { useI18n } from '../lib/i18n.tsx';
import {
  TAJWEED_RULES,
  buildAyahAudioUrl,
  detectSkippedAyahInSpeech,
  evaluateSpokenAgainstAyah,
  extractAyahTajweedRules,
  getOrCreateGuestLearnerKey,
  normalizeArabicQuran,
  numberToAmharicWord,
  parseTajweedSegments,
  playOver3LimitChime,
  playTirrAlertSound,
  speakBrowserFallback,
  toArabicIndicNum,
} from '../lib/quranUtils.ts';
import { usePageSeo } from '../lib/seo.ts';
import type {
  QuranAyahItem,
  QuranBookmark,
  QuranMetaPayload,
  QuranPagePayload,
  QuranReciter,
  QuranStudentSchedule,
} from '../shared/types.ts';

const FALLBACK_RECITERS: QuranReciter[] = [
  { id: 'ar.alafasy', name_en: 'Mishary Rashid Alafasy', name_am: 'ሚሻሪ ራሺድ አል-ዓፋሲ', name_ar: 'مشاري راشد العفاسي', style: 'Murattal', bitrate: 128 },
  { id: 'ar.husary', name_en: 'Mahmoud Khalil Al-Husary', name_am: 'ማህሙድ ኸሊል አል-ሑሶሪ', name_ar: 'محمود خليل الحصري', style: 'Murattal', bitrate: 128 },
  { id: 'ar.minshawi', name_en: 'Muhammad Siddiq Al-Minshawi', name_am: 'ሙሐመድ ሲዲቅ አል-ሚንሻዊ', name_ar: 'محمد صديق المنشاوي', style: 'Murattal', bitrate: 128 },
  { id: 'ar.abdulsamad', name_en: 'Abdul Basit Abdul Samad', name_am: 'ዓብዱል ባሲጥ ዓብዱስ-ሶመድ', name_ar: 'عبد الباسط عبد الصمد', style: 'Murattal', bitrate: 64 },
  { id: 'ar.mahermuaiqly', name_en: 'Maher Al-Muaiqly', name_am: 'ማሂር አል-ሙዓይቅሊ', name_ar: 'ماهر المعيقلي', style: 'Murattal', bitrate: 128 },
  { id: 'ar.abdurrahmaansudais', name_en: 'Abdul Rahman Al-Sudais', name_am: 'ዓብዱር-ረሕማን አስ-ሱደይስ', name_ar: 'عبد الرحمن السديس', style: 'Haramain', bitrate: 64 },
  { id: 'ar.saoodshuraym', name_en: 'Saud Al-Shuraim', name_am: 'ሰዑድ አሽ-ሹረይም', name_ar: 'سعود الشريم', style: 'Haramain', bitrate: 64 },
  { id: 'ar.shaatree', name_en: 'Abu Bakr Al-Shatri', name_am: 'አቡ በክር አሽ-ሻጥሪ', name_ar: 'أبو بكر الشاطري', style: 'Murattal', bitrate: 128 },
  { id: 'ar.ahmedajamy', name_en: 'Ahmed Al-Ajmi', name_am: 'አሕመድ ቢን ዓሊ አል-ዓጀሚ', name_ar: 'أحمد بن علي العجمي', style: 'Murattal', bitrate: 128 },
  { id: 'ar.hudhaify', name_en: 'Ali Al-Hudhaify', name_am: 'ዓሊ አል-ሑዘይፊ', name_ar: 'علي بن عبد الرحمن الحذيفي', style: 'Madinah', bitrate: 128 },
];

const LOCAL_BOOKMARK_KEY = 'alfalah_quran_bookmark_v1';

interface SpeechRecResult {
  isFinal: boolean;
  0: { transcript: string };
}
interface SpeechRecEvent {
  resultIndex: number;
  results: ArrayLike<SpeechRecResult>;
}
interface BrowserSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: SpeechRecEvent) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

function getSpeechRecCtor(): (new () => BrowserSpeechRecognition) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => BrowserSpeechRecognition;
    webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function TajweedSpanText({
  textTajweed,
  textClean,
  colorEnabled,
  nightMode,
}: {
  textTajweed: string;
  textClean: string;
  colorEnabled: boolean;
  nightMode: boolean;
}) {
  const segments = useMemo(
    () => (colorEnabled ? parseTajweedSegments(textTajweed) : []),
    [colorEnabled, textTajweed]
  );
  if (!colorEnabled) {
    return <span>{textClean}</span>;
  }
  return (
    <span>
      {segments.map((seg, idx) => {
        const rule = seg.code ? TAJWEED_RULES[seg.code] : undefined;
        if (!rule) return <span key={idx}>{seg.text}</span>;
        return (
          <span
            key={idx}
            style={{ color: nightMode ? rule.darkColor : rule.color }}
            title={`${rule.label_ar} · ${rule.label_am} · ${rule.label_en}`}
          >
            {seg.text}
          </span>
        );
      })}
    </span>
  );
}

export function PublicQuranPage({
  embedded = false,
  defaultStudentName = '',
}: {
  embedded?: boolean;
  defaultStudentName?: string;
}) {
  const { lang } = useI18n();
  const toast = useToast();
  const learnerKey = useMemo(() => getOrCreateGuestLearnerKey(), []);

  usePageSeo({
    title:
      lang === 'ar'
        ? 'القرآن للجميع | مركز الفلاح'
        : lang === 'am'
          ? 'ቁርዓን ለሁሉም — ድምጽ፣ ከለር ሙስሐፍ እና ተስሚዕ | አል-ፈላህ ማዕከል'
          : 'Quran for All — Colored Mushaf, 10 Qaris & Recitation Coach | Al-Falah',
    description:
      'Read colored Tajweed Quran pages (1-604), listen and repeat at least 7 times with 10 renowned Qaris, recite live with mistake detection, save bookmarks, and get 3x daily study reminders.',
    path: '/quran',
  });

  // Metadata & Page State
  const [reciters, setReciters] = useState<QuranReciter[]>(FALLBACK_RECITERS);
  const [meta, setMeta] = useState<QuranMetaPayload | null>(null);
  const [currentPageNum, setCurrentPageNum] = useState<number>(() => {
    try {
      const saved = window.localStorage.getItem(LOCAL_BOOKMARK_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<QuranBookmark>;
        if (parsed.page_number && parsed.page_number >= 1 && parsed.page_number <= 604) {
          return parsed.page_number;
        }
      }
    } catch {
      // ignore
    }
    return 1;
  });
  const [pageJumpInput, setPageJumpInput] = useState('1');
  const [pageReloadNonce, setPageReloadNonce] = useState(0);
  const [pageData, setPageData] = useState<QuranPagePayload | null>(null);
  const [pageLoading, setPageLoading] = useState(true);
  const [pageError, setPageError] = useState('');

  // Visual Mushaf Settings
  const [paperTheme, setPaperTheme] = useState<'parchment' | 'white' | 'night'>('parchment');
  const [colorTajweed, setColorTajweed] = useState(true);
  const [translationMode, setTranslationMode] = useState<'am' | 'en' | 'off'>(
    lang === 'en' ? 'en' : lang === 'ar' ? 'off' : 'am'
  );
  const [fontSizePx, setFontSizePx] = useState(30);

  // Selected Ayah & Qari & >=7x Repeat Audio Engine
  const [selectedAyahNumber, setSelectedAyahNumber] = useState<number>(1);
  const [selectedReciterId, setSelectedReciterId] = useState<string>(FALLBACK_RECITERS[0].id);
  const [repeatTarget, setRepeatTarget] = useState<number>(7); // minimum 7 repeats enforced
  const [repeatScope, setRepeatScope] = useState<'ayah' | 'page_each' | 'page_loop'>('ayah');
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentRepeatDone, setCurrentRepeatDone] = useState(1);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const playbackStateRef = useRef({
    isPlaying: false,
    repeatTarget: 7,
    currentRepeatDone: 1,
    repeatScope: 'ayah' as 'ayah' | 'page_each' | 'page_loop',
    selectedAyahNumber: 1,
    selectedReciterId: FALLBACK_RECITERS[0].id,
    playbackSpeed: 1,
    ayahs: [] as QuranAyahItem[],
  });

  // Bookmark ("እያጠኑ ያቆሙበትን ምልክት")
  const [bookmark, setBookmark] = useState<QuranBookmark | null>(() => {
    try {
      const raw = window.localStorage.getItem(LOCAL_BOOKMARK_KEY);
      return raw ? (JSON.parse(raw) as QuranBookmark) : null;
    } catch {
      return null;
    }
  });
  const [bookmarkSaving, setBookmarkSaving] = useState(false);

  // Live Recitation Listener ("እየሰማ ሲሳሳቱ ጢርር + >3 Intervention + Tajweed/Skip Immediate Stop")
  const [isListening, setIsListening] = useState(false);
  const [aiChecking, setAiChecking] = useState(false);
  const [spokenTranscript, setSpokenTranscript] = useState('');
  const [matchedWordIndices, setMatchedWordIndices] = useState<number[]>([]);
  const [mistakeCount, setMistakeCount] = useState(0);
  const [uncorrectedStreak, setUncorrectedStreak] = useState(0);
  const [mistakeNotes, setMistakeNotes] = useState<string[]>([]);
  const [over3Blocked, setOver3Blocked] = useState(false);
  const [stopAlert, setStopAlert] = useState<{
    kind: 'tajweed' | 'ayah_skipped' | 'over3';
    title: string;
    detail: string;
    expectedAyahText?: string;
    skippedPhrase?: string | null;
    rules?: string[];
    skippedAyahNumbers?: number[];
    jumpedToAyahNumber?: number | null;
  } | null>(null);
  const [aiCoachFeedback, setAiCoachFeedback] = useState('');
  const speechRecRef = useRef<BrowserSpeechRecognition | null>(null);
  const mediaRecRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const lastSpokenErrSigRef = useRef('');
  const lastCompletedToastAyahRef = useRef<number | null>(null);
  const liveUiIdxRef = useRef(0);
  const listeningActiveRef = useRef(false);
  const monitorTimerRef = useRef<number | null>(null);
  const liveCheckInFlightRef = useRef(false);
  const lastMonitorChunkCountRef = useRef(0);
  const coachAudioRef = useRef<HTMLAudioElement | null>(null);
  const coachSpeechSeqRef = useRef(0);
  const coachPresetCacheRef = useRef<Map<string, string>>(new Map());
  const coachPresetWarmingRef = useRef<Set<string>>(new Set());
  const autoPracticeRef = useRef(false);
  const autoResumeTimerRef = useRef<number | null>(null);
  const startListeningRef = useRef<() => Promise<void>>(async () => {});
  const langRef = useRef(lang);

  useEffect(() => {
    langRef.current = lang;
    setTranslationMode(lang === 'en' ? 'en' : lang === 'ar' ? 'off' : 'am');
  }, [lang]);

  // 3x Daily Study Reminders ("በቀን 3ጊዜ የጥናት ሰአት እንደደረሰ...")
  const [schedules, setSchedules] = useState<QuranStudentSchedule[]>([]);
  const [regName, setRegName] = useState(defaultStudentName);
  const [regPhone, setRegPhone] = useState('');
  const [regTime1, setRegTime1] = useState('06:30');
  const [regTime2, setRegTime2] = useState('16:00');
  const [regTime3, setRegTime3] = useState('20:00');
  const [regSaving, setRegSaving] = useState(false);
  const [testingCallId, setTestingCallId] = useState<string | null>(null);
  const [notifPerm, setNotifPerm] = useState<string>(
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'
  );

  // UI labels helper
  const L = useMemo(() => {
    const isAr = lang === 'ar';
    const isEn = lang === 'en';
    return {
      title: isAr ? 'القرآن للجميع' : isEn ? 'Quran for All' : 'ቁርዓን ለሁሉም',
      subtitle: isAr
        ? 'مصحف ملون بالتجويد، ١٠ قراء، تكرار ٧ مرات فأكثر، مدرب تلاوة لطيف بالذكاء الاصطناعي ومنبه ٣ مرات يومياً'
        : isEn
          ? 'Color-coded Tajweed Mushaf, 10 renowned Qaris, 7+ repetition memorization, encouraging AI recitation mentor, bookmark & 3x daily student voice calls'
          : 'ከለር የተቀባ ሙስሐፍ፣ 10 ታዋቂ ቃሪኦች (ቢያንስ 7x መደጋገም)፣ በፍቅር የሚያርም የቀጥታ ንባብ አጋዥ፣ ያቆሙበት ምልክት እና በቀን 3 ጊዜ ስም እየጠራ የሚቀሰቅስ',
      backHome: isAr ? 'الرئيسية' : isEn ? 'Home' : 'ዋና ገጽ',
      pageLabel: isAr ? 'الصفحة' : isEn ? 'Page' : 'ገጽ',
      juzLabel: isAr ? 'الجزء' : isEn ? 'Juz' : 'ጁዝእ',
      surahLabel: isAr ? 'السورة' : isEn ? 'Surah' : 'ሱራ',
      resumeTitle: isAr ? 'علامة التوقف' : isEn ? 'Where You Stopped' : 'ያቆሙበት ምልክት',
      resumeBtn: isAr ? 'أكمل من حيث توقفت' : isEn ? 'Resume Here' : 'ካቆሙበት ይቀጥሉ',
      markStopBtn: isAr ? 'ضع علامة التوقف هنا' : isEn ? 'Mark Stop Here' : 'እዚህ ጋር አቁሜያለሁ',
      qariSection: isAr ? '١٠ قراء والتكرار (٧+ مرات)' : isEn ? '10 Qaris & Repeat (Min 7x)' : '10 ታዋቂ ቃሪኦች እና መደጋገም (ቢያንስ 7x)',
      repeatMinNote: isAr ? 'الحد الأدنى للحفظ ٧ مرات' : isEn ? 'Minimum 7 repetitions' : 'ቢያንስ 7 ጊዜ ይደጋገማል',
      reciteSection: isAr ? 'مدرب التلاوة اللطيف بالذكاء الاصطناعي' : isEn ? 'Encouraging Recitation Coach' : 'ለስላሳ የንባብ አጋዥ እና ስህተት አራሚ',
      startMic: isAr ? 'ابدأ القراءة بالميكروفون' : isEn ? 'Start Reciting (Mic)' : 'ንባብ ጀምር (ማይክ)',
      stopAndVerify: isAr ? 'إيقاف وتحقق بالذكاء الاصطناعي' : isEn ? 'Stop & AI Verify' : 'አቁም እና በAI ፈትን',
      testTirr: isAr ? 'تجربة النغمة اللطيفة' : isEn ? 'Preview Gentle Chime' : 'ለስላሳ የምልክት ድምጽ ሞክር',
      simMistake: isAr ? 'تجربة التوجيه' : isEn ? 'Practice Hint' : 'ምክር ሞክር',
      resetMistakes: isAr ? 'بداية جديدة' : isEn ? 'Fresh Start' : 'እንደገና ጀምር',
      over3Title: isAr
        ? 'تعديل بسيط فقط الآن — لنستمع معاً للتلاوة الصحيحة'
        : isEn
          ? 'Just a small adjustment now — let us listen together'
          : 'አሁን ትንሽ ማስተካከያ ብቻ — ትክክለኛውን አዳምጠን አብረን እንቀጥል',
      scheduleSection: isAr
        ? 'منبه الدراسة اليومي ٣ مرات بذكر الاسم'
        : isEn
          ? '3x Daily Student Study Voice Call'
          : 'በቀን 3 ጊዜ ስም እየጠራ የጥናት ሰዓት አስታዋሽ',
      scheduleSub: isAr
        ? 'يتم نداء الطلاب المسجلين بالاسم ٣ مرات يومياً عند حلول وقت الحفظ والمراجعة'
        : isEn
          ? 'Registered students are called aloud by name 3 times a day when study time arrives.'
          : 'ለተመዘገቡ ተማሪዎች በቀን 3 ጊዜ የጥናት ሰዓት ሲደርስ ስማቸውን እየጠራ "የጥናት ሰዓት ደርሷል" ይላቸዋል።',
      addStudentBtn: isAr ? 'حفظ وجدولة ٣ أوقات' : isEn ? 'Save 3 Daily Times' : '3 የጥናት ሰዓቶችን መዝግብ',
      callNowBtn: isAr ? 'نداء بالاسم الآن' : isEn ? 'Call Name Now' : 'አሁን ስም ጥራ',
    };
  }, [lang]);

  // Keep currentReciter object
  const selectedReciter = useMemo(
    () => reciters.find((r) => r.id === selectedReciterId) ?? reciters[0] ?? FALLBACK_RECITERS[0],
    [reciters, selectedReciterId]
  );

  // Sync pageJumpInput with currentPageNum
  useEffect(() => {
    setPageJumpInput(String(currentPageNum));
  }, [currentPageNum]);

  // Fetch Quran metadata + Bookmark + Registered Schedules on mount
  useEffect(() => {
    let active = true;
    apiFetch<{ reciters?: QuranReciter[] } & Partial<QuranMetaPayload>>('/api/quran/meta')
      .then((res) => {
        if (!active) return;
        if (Array.isArray(res.reciters) && res.reciters.length > 0) {
          setReciters(res.reciters);
        }
        if (Array.isArray(res.surahs) && Array.isArray(res.juzPages)) {
          setMeta({ surahs: res.surahs, juzPages: res.juzPages });
        }
      })
      .catch(() => {});

    apiFetch<{ bookmark: QuranBookmark | null }>(
      `/api/quran/bookmark?learnerKey=${encodeURIComponent(learnerKey)}`
    )
      .then((res) => {
        if (!active || !res.bookmark) return;
        setBookmark(res.bookmark);
        try {
          window.localStorage.setItem(LOCAL_BOOKMARK_KEY, JSON.stringify(res.bookmark));
        } catch {
          // ignore
        }
      })
      .catch(() => {});

    apiFetch<{ schedules: QuranStudentSchedule[] }>('/api/quran/schedules')
      .then((res) => {
        if (active && Array.isArray(res.schedules)) {
          setSchedules(res.schedules);
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [learnerKey]);

  // Fetch selected Mushaf page (1..604)
  useEffect(() => {
    let active = true;
    setPageLoading(true);
    setPageError('');
    apiFetch<QuranPagePayload>(`/api/quran/page/${currentPageNum}`)
      .then((data) => {
        if (!active) return;
        setPageData(data);
        setPageLoading(false);
        if (data.ayahs.length > 0) {
          setSelectedAyahNumber((prev) =>
            data.ayahs.some((a) => a.number === prev) ? prev : data.ayahs[0].number
          );
        }
      })
      .catch((err) => {
        if (!active) return;
        setPageLoading(false);
        setPageError(err instanceof Error ? err.message : 'Unable to load Quran page');
      });
    return () => {
      active = false;
    };
  }, [currentPageNum, pageReloadNonce]);

  const activeAyah = useMemo(
    () => pageData?.ayahs.find((a) => a.number === selectedAyahNumber) ?? pageData?.ayahs[0] ?? null,
    [pageData, selectedAyahNumber]
  );

  // Keep playback ref synchronized
  useEffect(() => {
    playbackStateRef.current = {
      isPlaying,
      repeatTarget: Math.max(7, repeatTarget),
      currentRepeatDone,
      repeatScope,
      selectedAyahNumber,
      selectedReciterId,
      playbackSpeed,
      ayahs: pageData?.ayahs ?? [],
    };
  }, [
    isPlaying,
    repeatTarget,
    currentRepeatDone,
    repeatScope,
    selectedAyahNumber,
    selectedReciterId,
    playbackSpeed,
    pageData?.ayahs,
  ]);

  // Audio playback helper for specific global Ayah
  const playGlobalAyah = useCallback(
    (globalAyah: number, repNum = 1) => {
      const rec = reciters.find((r) => r.id === playbackStateRef.current.selectedReciterId) ?? selectedReciter;
      const url = buildAyahAudioUrl(rec.id, rec.bitrate, globalAyah);

      if (!audioRef.current) {
        audioRef.current = new Audio();
      }
      const audio = audioRef.current;
      audio.pause();
      audio.src = url;
      audio.playbackRate = playbackStateRef.current.playbackSpeed;
      setSelectedAyahNumber(globalAyah);
      setCurrentRepeatDone(repNum);
      setIsPlaying(true);

      audio.onended = () => {
        const st = playbackStateRef.current;
        if (!st.isPlaying) return;

        if (st.repeatScope === 'ayah') {
          if (st.currentRepeatDone < st.repeatTarget) {
            playGlobalAyah(globalAyah, st.currentRepeatDone + 1);
          } else {
            setIsPlaying(false);
            setCurrentRepeatDone(1);
          }
          return;
        }

        if (st.repeatScope === 'page_each') {
          if (st.currentRepeatDone < st.repeatTarget) {
            playGlobalAyah(globalAyah, st.currentRepeatDone + 1);
            return;
          }
          const idx = st.ayahs.findIndex((a) => a.number === globalAyah);
          if (idx >= 0 && idx + 1 < st.ayahs.length) {
            playGlobalAyah(st.ayahs[idx + 1].number, 1);
          } else {
            setIsPlaying(false);
            setCurrentRepeatDone(1);
          }
          return;
        }

        // page_loop
        const idx = st.ayahs.findIndex((a) => a.number === globalAyah);
        if (idx >= 0 && idx + 1 < st.ayahs.length) {
          playGlobalAyah(st.ayahs[idx + 1].number, st.currentRepeatDone);
        } else if (st.currentRepeatDone < st.repeatTarget && st.ayahs.length > 0) {
          playGlobalAyah(st.ayahs[0].number, st.currentRepeatDone + 1);
        } else {
          setIsPlaying(false);
          setCurrentRepeatDone(1);
        }
      };

      audio.onerror = () => {
        // Fallback to Alafasy if a specific reciter file is unavailable
        if (rec.id !== 'ar.alafasy') {
          audio.src = buildAyahAudioUrl('ar.alafasy', 128, globalAyah);
          audio.play().catch(() => setIsPlaying(false));
        } else {
          setIsPlaying(false);
        }
      };

      audio.play().catch(() => {
        setIsPlaying(false);
      });
    },
    [reciters, selectedReciter]
  );

  const stopCoachSpeech = useCallback(() => {
    coachSpeechSeqRef.current += 1;
    if (autoResumeTimerRef.current !== null) {
      window.clearTimeout(autoResumeTimerRef.current);
      autoResumeTimerRef.current = null;
    }
    if (coachAudioRef.current) {
      coachAudioRef.current.pause();
      coachAudioRef.current.currentTime = 0;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
  }, []);

  const stopAudio = useCallback(() => {
    stopCoachSpeech();
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    setIsPlaying(false);
    setCurrentRepeatDone(1);
  }, [stopCoachSpeech]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = playbackSpeed;
    }
  }, [playbackSpeed]);

  const clearLiveMonitor = useCallback(() => {
    if (monitorTimerRef.current !== null) {
      window.clearInterval(monitorTimerRef.current);
      monitorTimerRef.current = null;
    }
    liveCheckInFlightRef.current = false;
    lastMonitorChunkCountRef.current = 0;
  }, []);

  useEffect(() => {
    return () => {
      autoPracticeRef.current = false;
      stopCoachSpeech();
      audioRef.current?.pause();
      listeningActiveRef.current = false;
      clearLiveMonitor();
      speechRecRef.current?.stop();
      if (mediaRecRef.current && mediaRecRef.current.state !== 'inactive') {
        mediaRecRef.current.stop();
      }
    };
  }, [clearLiveMonitor, stopCoachSpeech]);

  // Save Stop Marker ("እያጠኑ ያቆሙበትን ምልክት")
  const saveStopMarker = useCallback(
    async (ayahOverride?: QuranAyahItem) => {
      const target = ayahOverride ?? activeAyah;
      if (!target) return;
      setBookmarkSaving(true);
      const localBm: QuranBookmark = {
        learner_key: learnerKey,
        student_name: regName.trim() || defaultStudentName || undefined,
        surah_number: target.surahNumber,
        surah_name_ar: target.surahNameAr,
        surah_name_en: target.surahNameEn,
        ayah_number: target.numberInSurah,
        page_number: target.page,
        reciter_id: selectedReciterId,
        repeat_count: Math.max(7, repeatTarget),
        updated_at: new Date().toISOString(),
      };
      setBookmark(localBm);
      try {
        window.localStorage.setItem(LOCAL_BOOKMARK_KEY, JSON.stringify(localBm));
      } catch {
        // ignore
      }

      try {
        const res = await apiFetch<{ ok?: boolean; bookmark?: QuranBookmark }>('/api/quran/bookmark', {
          method: 'POST',
          body: JSON.stringify({ ...localBm, learnerKey }),
        });
        if (res.bookmark) setBookmark(res.bookmark);
        toast.success(
          lang === 'ar'
            ? `تم حفظ علامة التوقف: ${target.surahNameAr} آية ${target.numberInSurah}`
            : lang === 'en'
              ? `Stop marker saved: ${target.surahNameEn} Ayah ${target.numberInSurah} (Page ${target.page})`
              : `ያቆሙበት ምልክት ተቀምጧል፦ ${target.surahNameEn} አንቀጽ ${target.numberInSurah} (ገጽ ${target.page})`
        );
      } catch {
        toast.success(
          lang === 'en' ? 'Bookmark saved on this device.' : 'ያቆሙበት ምልክት በመሳሪያዎ ላይ ተቀምጧል።'
        );
      } finally {
        setBookmarkSaving(false);
      }
    },
    [activeAyah, defaultStudentName, lang, learnerKey, regName, repeatTarget, selectedReciterId, toast]
  );

  const unlockCoachAudio = useCallback(() => {
    if (typeof window === 'undefined') return;
    const audio = coachAudioRef.current ?? new Audio();
    coachAudioRef.current = audio;
    if (audio.src && !audio.paused) return;
    try {
      audio.muted = false;
      audio.volume = 1;
      const silent = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
      if (!audio.src || audio.paused) {
        audio.src = silent;
        audio.play()
          .then(() => {
            if (audio.src === silent) {
              audio.pause();
              audio.currentTime = 0;
            }
          })
          .catch(() => {});
      }
    } catch {
      // ignore
    }
  }, []);

  const warmCoachPresets = useCallback(async (targetLang: 'am' | 'ar' | 'en') => {
    const kinds = ['ayah_skipped', 'tajweed', 'over3', 'phrase_skipped', 'completed_next'] as const;
    for (const kind of kinds) {
      const key = `${targetLang}:${kind}:v3`;
      if (coachPresetCacheRef.current.has(key) || coachPresetWarmingRef.current.has(key)) continue;
      coachPresetWarmingRef.current.add(key);
      try {
        const resp = await fetch(
          `/api/quran/coach-clip?kind=${encodeURIComponent(kind)}&lang=${encodeURIComponent(targetLang)}&voice=Charon&v=3`
        );
        if (resp.ok) {
          const blob = await resp.blob();
          if (blob.size > 44) {
            coachPresetCacheRef.current.set(key, URL.createObjectURL(blob));
          }
        }
      } catch {
        // retry on demand later
      } finally {
        coachPresetWarmingRef.current.delete(key);
      }
    }
  }, []);

  // Play 0.85x slow Qari correction for the active (or specified target) Ayah
  const playActiveQariCorrection = useCallback(
    (overrideGlobalAyah?: number, onFinished?: () => void) => {
      stopCoachSpeech();
      const mySeq = coachSpeechSeqRef.current;
      const targetGlobalAyah = overrideGlobalAyah ?? activeAyah?.number;
      if (!targetGlobalAyah) {
        onFinished?.();
        return;
      }
      let settled = false;
      const doneSafely = () => {
        if (settled) return;
        settled = true;
        setIsPlaying(false);
        if (coachSpeechSeqRef.current === mySeq) {
          onFinished?.();
        }
      };
      const rec = selectedReciter;
      const audio = audioRef.current ?? new Audio();
      audioRef.current = audio;
      audio.pause();
      audio.src = buildAyahAudioUrl(rec.id, rec.bitrate, targetGlobalAyah);
      audio.playbackRate = 0.85;
      audio.onended = doneSafely;
      audio.onerror = doneSafely;
      setIsPlaying(true);
      audio.play().catch(doneSafely);
    },
    [activeAyah?.number, selectedReciter, stopCoachSpeech]
  );

  // Instant 2-part gentle male coach correction -> slow Qari recitation -> optional hands-free resume
  const playInstantStopCoachSequence = useCallback(
    async (opts: {
      presetKind: 'ayah_skipped' | 'phrase_skipped' | 'tajweed' | 'over3';
      followUpText: string;
      targetLang: 'am' | 'ar' | 'en';
      overrideGlobalAyah?: number;
      onAllFinished?: () => void;
    }) => {
      stopCoachSpeech();
      const mySeq = coachSpeechSeqRef.current;
      const cleanFollowUp = opts.followUpText.trim();

      const proceedToQari = () => {
        if (coachSpeechSeqRef.current !== mySeq) return;
        playActiveQariCorrection(opts.overrideGlobalAyah, opts.onAllFinished);
      };

      const followUpPromise = cleanFollowUp
        ? apiFetch<{ audioBase64?: string; mimeType?: string }>('/api/quran/coach-tts', {
            method: 'POST',
            body: JSON.stringify({ text: cleanFollowUp, lang: opts.targetLang, voice: 'Charon' }),
          }).catch(() => null)
        : Promise.resolve(null);

      const playAudioSrc = (src: string, onDone: () => void) => {
        if (coachSpeechSeqRef.current !== mySeq) return;
        const audio = coachAudioRef.current ?? new Audio();
        coachAudioRef.current = audio;
        audio.pause();
        audio.src = src;
        audio.playbackRate = 1.02;
        audio.onended = () => {
          if (coachSpeechSeqRef.current === mySeq) onDone();
        };
        audio.onerror = () => {
          if (coachSpeechSeqRef.current === mySeq) onDone();
        };
        audio.play().catch(() => {
          if (coachSpeechSeqRef.current === mySeq) onDone();
        });
      };

      const playFollowUpOrQari = async () => {
        if (coachSpeechSeqRef.current !== mySeq) return;
        const res = await followUpPromise;
        if (coachSpeechSeqRef.current !== mySeq) return;
        if (res?.audioBase64) {
          playAudioSrc(`data:${res.mimeType || 'audio/wav'};base64,${res.audioBase64}`, proceedToQari);
          return;
        }
        if (cleanFollowUp) {
          speakBrowserFallback(cleanFollowUp, opts.targetLang, proceedToQari);
        } else {
          proceedToQari();
        }
      };

      const key = `${opts.targetLang}:${opts.presetKind}:v3`;
      let leadSrc = coachPresetCacheRef.current.get(key) ?? '';

      if (!leadSrc) {
        try {
          const resp = await fetch(
            `/api/quran/coach-clip?kind=${encodeURIComponent(opts.presetKind)}&lang=${encodeURIComponent(opts.targetLang)}&voice=Charon&v=3`
          );
          if (resp.ok) {
            const blob = await resp.blob();
            if (blob.size > 44) {
              leadSrc = URL.createObjectURL(blob);
              coachPresetCacheRef.current.set(key, leadSrc);
            }
          }
        } catch {
          // ignore and try Part 2 / fallback
        }
      }

      if (coachSpeechSeqRef.current !== mySeq) return;

      if (leadSrc) {
        playAudioSrc(leadSrc, () => {
          void playFollowUpOrQari();
        });
        return;
      }

      void playFollowUpOrQari();
    },
    [playActiveQariCorrection, stopCoachSpeech]
  );

  // Speak correction/coach message in the exact language the page was opened in, then optionally play slow Qari correction
  const speakCoachCorrection = useCallback(
    async (
      spokenText: string,
      targetLang: 'am' | 'ar' | 'en',
      playQariAfter: boolean,
      overrideGlobalAyah?: number,
      onFinished?: () => void
    ) => {
      stopCoachSpeech();
      const mySeq = coachSpeechSeqRef.current;
      const clean = spokenText.trim();
      if (!clean) {
        if (playQariAfter) {
          playActiveQariCorrection(overrideGlobalAyah, onFinished);
        } else {
          onFinished?.();
        }
        return;
      }

      const proceedAfter = () => {
        if (coachSpeechSeqRef.current !== mySeq) return;
        if (playQariAfter) {
          playActiveQariCorrection(overrideGlobalAyah, onFinished);
        } else {
          onFinished?.();
        }
      };

      try {
        const res = await apiFetch<{ audioBase64?: string; mimeType?: string }>('/api/quran/coach-tts', {
          method: 'POST',
          body: JSON.stringify({ text: clean, lang: targetLang, voice: 'Charon' }),
        });
        if (coachSpeechSeqRef.current !== mySeq) return;
        if (res.audioBase64) {
          const audio = coachAudioRef.current ?? new Audio();
          coachAudioRef.current = audio;
          audio.pause();
          audio.src = `data:${res.mimeType || 'audio/wav'};base64,${res.audioBase64}`;
          audio.onended = proceedAfter;
          audio.onerror = () => speakBrowserFallback(clean, targetLang, proceedAfter);
          await audio.play().catch(() => {
            if (coachSpeechSeqRef.current === mySeq) {
              speakBrowserFallback(clean, targetLang, proceedAfter);
            }
          });
          return;
        }
      } catch {
        // fallback below
      }
      if (coachSpeechSeqRef.current !== mySeq) return;
      speakBrowserFallback(clean, targetLang, proceedAfter);
    },
    [playActiveQariCorrection, stopCoachSpeech]
  );

  // Play cached "በሚገባ ልምምድዎን ጨርሰዋል! ወደ ቀጣዩ ይሸጋገሩ፣ ቀጣዩን ይለማመዱ።" praise clip & invoke callback
  const playCompletedNextClip = useCallback(
    async (targetLang: 'am' | 'ar' | 'en', fallbackMsg: string, onFinished?: () => void) => {
      stopCoachSpeech();
      const mySeq = coachSpeechSeqRef.current;
      const doneSafely = () => {
        if (coachSpeechSeqRef.current === mySeq) {
          onFinished?.();
        }
      };

      const key = `${targetLang}:completed_next:v3`;
      let clipSrc = coachPresetCacheRef.current.get(key) ?? '';
      if (!clipSrc) {
        try {
          const resp = await fetch(
            `/api/quran/coach-clip?kind=completed_next&lang=${encodeURIComponent(targetLang)}&voice=Charon&v=3`
          );
          if (resp.ok) {
            const blob = await resp.blob();
            if (blob.size > 44) {
              clipSrc = URL.createObjectURL(blob);
              coachPresetCacheRef.current.set(key, clipSrc);
            }
          }
        } catch {
          // fallback below
        }
      }

      if (coachSpeechSeqRef.current !== mySeq) return;

      if (clipSrc) {
        const audio = coachAudioRef.current ?? new Audio();
        coachAudioRef.current = audio;
        audio.pause();
        audio.src = clipSrc;
        audio.playbackRate = 1.0;
        audio.onended = doneSafely;
        audio.onerror = () => speakBrowserFallback(fallbackMsg, targetLang, doneSafely);
        audio.play().catch(() => {
          if (coachSpeechSeqRef.current === mySeq) {
            speakBrowserFallback(fallbackMsg, targetLang, doneSafely);
          }
        });
        return;
      }

      void speakCoachCorrection(fallbackMsg, targetLang, false, undefined, onFinished);
    },
    [speakCoachCorrection, stopCoachSpeech]
  );

  // Unified Gentle Adjustment Intervention: pauses mic during coach tip + Qari recitation, then auto-resumes listening hands-free
  const triggerImmediateStop = useCallback(
    (opts: {
      kind: 'tajweed' | 'ayah_skipped' | 'over3';
      reasonWord?: string;
      rules?: string[];
      skippedAyahNumbers?: number[];
      jumpedToAyahNumber?: number | null;
      skippedPhrase?: string | null;
      detailOverride?: string;
      overrideTargetAyahNumber?: number;
    }) => {
      const activeLang = langRef.current;
      const shouldResumeAfter = autoPracticeRef.current;
      listeningActiveRef.current = false;
      clearLiveMonitor();
      try {
        speechRecRef.current?.stop();
      } catch {
        // ignore
      }
      if (mediaRecRef.current && mediaRecRef.current.state !== 'inactive') {
        try {
          mediaRecRef.current.stream?.getTracks().forEach((tr) => tr.stop());
          mediaRecRef.current.stop();
        } catch {
          // ignore
        }
      }
      setIsListening(false);
      setOver3Blocked(true);

      playTirrAlertSound();
      if (opts.kind === 'over3') {
        window.setTimeout(() => playOver3LimitChime(), 110);
      }

      const pageAyahs = pageData?.ayahs ?? [];
      const activeIdx = activeAyah ? pageAyahs.findIndex((a) => a.number === activeAyah.number) : -1;
      const firstSkippedNum = opts.skippedAyahNumbers?.[0];
      const targetAyah =
        opts.kind === 'ayah_skipped' && firstSkippedNum
          ? (activeIdx >= 0
              ? pageAyahs.slice(activeIdx).find((a) => a.numberInSurah === firstSkippedNum)
              : undefined) ??
            pageAyahs.find((a) => a.numberInSurah === firstSkippedNum) ??
            activeAyah
          : opts.overrideTargetAyahNumber
            ? pageAyahs.find((a) => a.number === opts.overrideTargetAyahNumber) ?? activeAyah
            : activeAyah;

      if (targetAyah && targetAyah.number !== activeAyah?.number) {
        setSelectedAyahNumber(targetAyah.number);
      }

      const targetAyahNum = targetAyah?.numberInSurah ?? activeAyah?.numberInSurah ?? 1;
      const expectedText = targetAyah?.textClean?.trim() ?? '';
      const skippedList =
        opts.skippedAyahNumbers && opts.skippedAyahNumbers.length > 0
          ? opts.skippedAyahNumbers
          : [targetAyahNum];
      const skippedPhraseClean = opts.skippedPhrase?.trim() || null;
      const rulesList = opts.rules?.filter(Boolean) ?? [];

      let title = '';
      let detail = '';

      if (opts.kind === 'tajweed') {
        title =
          activeLang === 'ar'
            ? 'تعديل بسيط فقط الآن — لنجوّد هذا معاً'
            : activeLang === 'en'
              ? 'Just a small adjustment now — let us polish this Tajweed'
              : 'አሁን ትንሽ ማስተካከያ ብቻ — ተጅዊዱን አብረን እናስተካክል';
        const rulesStr = rulesList.join('፣ ');
        const defaultTajweedDetail =
          activeLang === 'ar'
            ? `تعديل بسيط فقط الآن${rulesStr ? ` (${rulesStr})` : ''} في الآية رقم ${targetAyahNum}: ${expectedText}`
            : activeLang === 'en'
              ? `Just a small adjustment now${rulesStr ? ` (${rulesStr})` : ''} on Ayah #${targetAyahNum}: ${expectedText}`
              : `አሁን ትንሽ ማስተካከያ ብቻ${rulesStr ? ` (${rulesStr})` : ''} — አንቀጽ ${targetAyahNum}ን አብረን እንበለው፦ «${expectedText}»`;
        detail = opts.detailOverride?.trim()
          ? `${opts.detailOverride.trim()}${
              expectedText && !opts.detailOverride.includes(expectedText.slice(0, 12))
                ? activeLang === 'ar'
                  ? ` — لنجرب معاً: ${expectedText}`
                  : activeLang === 'en'
                    ? ` — Let us read: ${expectedText}`
                    : ` — አብረን እንበለው፦ «${expectedText}»`
                : ''
            }`
          : defaultTajweedDetail;
      } else if (opts.kind === 'ayah_skipped') {
        title =
          activeLang === 'ar'
            ? 'تعديل بسيط فقط الآن — لنقرأ هذه الآية معاً'
            : activeLang === 'en'
              ? 'Just a small adjustment now — let us read this Ayah together'
              : 'አሁን ትንሽ ማስተካከያ ብቻ — ይህን አንቀጽ አብረን እንቅራ';
        const skippedLabel = skippedList.join(', ');
        const jumpedNoteAr = opts.jumpedToAyahNumber ? ` (انتقلت إلى الآية ${opts.jumpedToAyahNumber})` : '';
        const jumpedNoteEn = opts.jumpedToAyahNumber ? ` (jumped ahead to Ayah #${opts.jumpedToAyahNumber})` : '';
        const jumpedNoteAm = opts.jumpedToAyahNumber ? ` (ወደ አንቀጽ ${opts.jumpedToAyahNumber} ቀድመዋል)` : '';
        const defaultSkipDetail = skippedPhraseClean && !opts.jumpedToAyahNumber
          ? activeLang === 'ar'
            ? `تعديل بسيط فقط الآن — لنقرأ أيضاً «${skippedPhraseClean}» من الآية ${targetAyahNum}: «${expectedText}».`
            : activeLang === 'en'
              ? `Just a small adjustment now — let us include «${skippedPhraseClean}» in Ayah #${targetAyahNum}: «${expectedText}».`
              : `አሁን ትንሽ ማስተካከያ ብቻ — ከአንቀጽ ${targetAyahNum} «${skippedPhraseClean}»ን ጨምረን አብረን እንበለው፦ «${expectedText}»`
          : activeLang === 'ar'
            ? `تعديل بسيط فقط الآن — لنقرأ الآية ${skippedLabel}${jumpedNoteAr} معاً: «${expectedText}».`
            : activeLang === 'en'
              ? `Just a small adjustment now — let us read Ayah #${skippedLabel}${jumpedNoteEn} together: «${expectedText}».`
              : `አሁን ትንሽ ማስተካከያ ብቻ — አንቀጽ ${skippedLabel}${jumpedNoteAm} እንዳያልፈን አብረን እንቅራው፦ «${expectedText}»`;
        const mustSaySegment = skippedPhraseClean || expectedText;
        detail = opts.detailOverride?.trim()
          ? `${opts.detailOverride.trim()}${
              mustSaySegment && !opts.detailOverride.includes(mustSaySegment.slice(0, 12))
                ? activeLang === 'ar'
                  ? ` لنقرأها معاً: «${mustSaySegment}»`
                  : activeLang === 'en'
                    ? ` Let us read together: «${mustSaySegment}»`
                    : ` አብረን እንቅራው፦ «${mustSaySegment}»`
                : ''
            }`
          : defaultSkipDetail;
      } else {
        title =
          activeLang === 'ar'
            ? 'تعديل بسيط فقط الآن — لنستمع معاً للتلاوة الصحيحة'
            : activeLang === 'en'
              ? 'Just a small adjustment now — let us hear the right recitation'
              : 'አሁን ትንሽ ማስተካከያ ብቻ — ትክክለኛውን አዳምጠን እንቀጥል';
        detail =
          opts.detailOverride?.trim() ||
          (activeLang === 'ar'
            ? `تعديل بسيط فقط الآن${opts.reasonWord ? ` عند "${opts.reasonWord}"` : ''}. نستمع للتلاوة ثم نكمل الآية ${targetAyahNum}: «${expectedText}».`
            : activeLang === 'en'
              ? `Just a small adjustment now${opts.reasonWord ? ` on "${opts.reasonWord}"` : ''}. Listen to Ayah #${targetAyahNum} and continue: «${expectedText}».`
              : `አሁን ትንሽ ማስተካከያ ብቻ${opts.reasonWord ? ` ("${opts.reasonWord}")` : ''} — ትክክለኛውን አዳምጠን አንቀጽ ${targetAyahNum}ን እንቀጥል፦ «${expectedText}»`);
      }

      setStopAlert({
        kind: opts.kind,
        title,
        detail,
        expectedAyahText: expectedText || undefined,
        skippedPhrase: skippedPhraseClean,
        rules: rulesList,
        skippedAyahNumbers: opts.kind === 'ayah_skipped' ? skippedList : undefined,
        jumpedToAyahNumber: opts.jumpedToAyahNumber ?? null,
      });
      setAiCoachFeedback(detail);

      const presetKind: 'ayah_skipped' | 'phrase_skipped' | 'tajweed' | 'over3' =
        opts.kind === 'tajweed'
          ? 'tajweed'
          : opts.kind === 'ayah_skipped'
            ? skippedPhraseClean && !opts.jumpedToAyahNumber
              ? 'phrase_skipped'
              : 'ayah_skipped'
            : 'over3';

      const amNum = numberToAmharicWord(targetAyahNum);
      const followUpText =
        presetKind === 'ayah_skipped'
          ? activeLang === 'ar'
            ? `اقرأ الآن الآية ${targetAyahNum}.`
            : activeLang === 'en'
              ? `Read Ayah ${targetAyahNum} now.`
              : `አሁን አንቀጽ ${amNum}ን ይቅሩ።`
          : presetKind === 'phrase_skipped'
            ? activeLang === 'ar'
              ? `اقرأ الآية ${targetAyahNum} كاملة.`
              : activeLang === 'en'
                ? `Read all of Ayah ${targetAyahNum}.`
                : `አንቀጽ ${amNum}ን ሳይዘሉ ይቅሩ።`
            : presetKind === 'tajweed'
              ? activeLang === 'ar'
                ? `استمع للآية ${targetAyahNum}.`
                : activeLang === 'en'
                  ? `Listen to Ayah ${targetAyahNum}.`
                  : `አንቀጽ ${amNum}ን ያዳምጡ።`
              : activeLang === 'ar'
                ? `استمع للآية ${targetAyahNum}.`
                : activeLang === 'en'
                  ? `Listen to Ayah ${targetAyahNum}.`
                  : `አንቀጽ ${amNum}ን ያዳምጡ።`;

      window.setTimeout(() => {
        void playInstantStopCoachSequence({
          presetKind,
          followUpText,
          targetLang: activeLang,
          overrideGlobalAyah: targetAyah?.number,
          onAllFinished: () => {
            if (!shouldResumeAfter || !autoPracticeRef.current) return;
            if (autoResumeTimerRef.current !== null) {
              window.clearTimeout(autoResumeTimerRef.current);
            }
            autoResumeTimerRef.current = window.setTimeout(() => {
              autoResumeTimerRef.current = null;
              if (!autoPracticeRef.current || listeningActiveRef.current) return;
              setOver3Blocked(false);
              setStopAlert(null);
              if (opts.kind === 'over3') {
                setMistakeCount(0);
                setUncorrectedStreak(0);
              }
              void startListeningRef.current();
            }, 240);
          },
        });
      }, 140);
    },
    [activeAyah, clearLiveMonitor, pageData?.ayahs, playInstantStopCoachSequence]
  );

  // Trigger Over-3 Mistakes Intervention (delegates to unified stop handler)
  const triggerOver3Intervention = useCallback(
    (reasonWord?: string, overrideTargetAyahNumber?: number) => {
      triggerImmediateStop({ kind: 'over3', reasonWord, overrideTargetAyahNumber });
    },
    [triggerImmediateStop]
  );

  const registerMistake = useCallback(
    (wordLabel: string, overrideTargetAyahNumber?: number) => {
      playTirrAlertSound();
      setMistakeNotes((prev) => [wordLabel, ...prev].slice(0, 6));
      setUncorrectedStreak((s) => s + 1);
      setMistakeCount((prev) => {
        const next = prev + 1;
        if (next > 3) {
          window.setTimeout(
            () => triggerOver3Intervention(wordLabel, overrideTargetAyahNumber),
            180
          );
        }
        return next;
      });
    },
    [triggerOver3Intervention]
  );

  const buildFollowingAyahsPayload = useCallback(() => {
    if (!pageData || !activeAyah) return [];
    const idx = pageData.ayahs.findIndex((a) => a.number === activeAyah.number);
    if (idx < 0) return [];
    return pageData.ayahs
      .slice(idx + 1, idx + 21)
      .map((a) => ({
        numberInSurah: a.numberInSurah,
        textClean: a.textClean,
      }));
  }, [activeAyah, pageData]);

  // Stop Mic & send audio to Gemini for full AI Tajweed + Skip + Word verification
  const stopListeningAndVerify = useCallback(
    async (verifyWithAi: boolean) => {
      if (!verifyWithAi) {
        autoPracticeRef.current = false;
      }
      listeningActiveRef.current = false;
      clearLiveMonitor();
      setIsListening(false);
      try {
        speechRecRef.current?.stop();
      } catch {
        // ignore
      }

      const mr = mediaRecRef.current;
      if (!mr || mr.state === 'inactive') {
        return;
      }

      const blob: Blob = await new Promise((resolve) => {
        mr.onstop = () => {
          const joined = new Blob(audioChunksRef.current, { type: mr.mimeType || 'audio/webm' });
          mr.stream?.getTracks().forEach((tr) => tr.stop());
          resolve(joined);
        };
        try {
          mr.stop();
        } catch {
          resolve(new Blob());
        }
      });

      if (!verifyWithAi || !activeAyah || blob.size < 1200) return;
      setAiChecking(true);
      try {
        const base64 = await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onloadend = () => {
            const raw = typeof reader.result === 'string' ? reader.result : '';
            resolve(raw.includes(',') ? raw.split(',')[1] : '');
          };
          reader.readAsDataURL(blob);
        });
        if (!base64) return;
        const activeLang = langRef.current;
        const result = await apiFetch<{
          matched: boolean;
          hasMistake: boolean;
          tajweedViolated?: boolean;
          violatedTajweedRules?: string[];
          ayahSkipped?: boolean;
          skippedAyahNumbers?: number[];
          jumpedToAyahNumber?: number | null;
          transcribedArabic: string;
          mistakeCountEstimate: number;
          mistakeWords: string[];
          feedback: string;
        }>('/api/quran/check-recitation', {
          method: 'POST',
          body: JSON.stringify({
            audioBase64: base64,
            mimeType: blob.type || 'audio/webm',
            expectedArabic: activeAyah.textClean,
            expectedTajweed: activeAyah.textTajweed,
            ayahNumber: activeAyah.numberInSurah,
            followingAyahs: buildFollowingAyahsPayload(),
            lang: activeLang,
          }),
        });

        const activeIdx = pageData?.ayahs.findIndex((a) => a.number === activeAyah.number) ?? -1;
        let clientSkipDetected: {
          skipped: boolean;
          skippedAyahNumber: number | null;
          skippedAyahNumbers: number[];
          jumpedToAyahNumber: number | null;
          skippedPhrase: string | null;
          currentAyahIndex: number;
          currentAyahWordIndex: number;
        } = {
          skipped: false,
          skippedAyahNumber: null,
          skippedAyahNumbers: [],
          jumpedToAyahNumber: null,
          skippedPhrase: null,
          currentAyahIndex: Math.max(0, activeIdx),
          currentAyahWordIndex: 0,
        };
        if (result.transcribedArabic) {
          setSpokenTranscript(result.transcribedArabic);
          const evalRes = evaluateSpokenAgainstAyah(activeAyah.textClean, result.transcribedArabic);
          setMatchedWordIndices(evalRes.matchedIndices);
          if (pageData?.ayahs && activeIdx >= 0) {
            clientSkipDetected = detectSkippedAyahInSpeech(activeIdx, pageData.ayahs, result.transcribedArabic);
          }
        }
        setAiCoachFeedback(result.feedback || '');

        if (result.ayahSkipped || clientSkipDetected.skipped) {
          setMistakeCount((prev) => prev + 1);
          triggerImmediateStop({
            kind: 'ayah_skipped',
            skippedAyahNumbers:
              result.skippedAyahNumbers?.length
                ? result.skippedAyahNumbers
                : clientSkipDetected.skippedAyahNumbers.length
                  ? clientSkipDetected.skippedAyahNumbers
                  : clientSkipDetected.skippedAyahNumber
                    ? [clientSkipDetected.skippedAyahNumber]
                    : undefined,
            jumpedToAyahNumber: result.jumpedToAyahNumber ?? clientSkipDetected.jumpedToAyahNumber ?? null,
            skippedPhrase: clientSkipDetected.skippedPhrase,
            detailOverride: result.feedback,
          });
          return;
        }

        const progressedAyahObj =
          pageData?.ayahs && clientSkipDetected.currentAyahIndex > activeIdx
            ? pageData.ayahs[clientSkipDetected.currentAyahIndex]
            : undefined;

        if (result.tajweedViolated) {
          setMistakeCount((prev) => prev + 1);
          if (result.violatedTajweedRules?.length) {
            setMistakeNotes((prev) => [...result.violatedTajweedRules!, ...prev].slice(0, 6));
          }
          triggerImmediateStop({
            kind: 'tajweed',
            rules: result.violatedTajweedRules,
            detailOverride: result.feedback,
            overrideTargetAyahNumber: progressedAyahObj?.number,
          });
          return;
        }

        if (result.hasMistake) {
          if (progressedAyahObj) {
            setSelectedAyahNumber(progressedAyahObj.number);
          }
          playTirrAlertSound();
          const added = Math.max(1, result.mistakeCountEstimate || result.mistakeWords.length || 1);
          setMistakeNotes((prev) => [...result.mistakeWords, ...prev].slice(0, 6));
          let exceededLimit = false;
          setMistakeCount((prev) => {
            const next = prev + added;
            if (next > 3) {
              exceededLimit = true;
              window.setTimeout(
                () => triggerOver3Intervention(result.mistakeWords[0], progressedAyahObj?.number),
                460
              );
            }
            return next;
          });
          if (!exceededLimit && result.feedback) {
            window.setTimeout(() => {
              void speakCoachCorrection(result.feedback, activeLang, false, undefined, () => {
                if (autoPracticeRef.current) {
                  autoResumeTimerRef.current = window.setTimeout(() => {
                    autoResumeTimerRef.current = null;
                    if (autoPracticeRef.current && !listeningActiveRef.current) {
                      void startListeningRef.current();
                    }
                  }, 220);
                }
              });
            }, 380);
          }
        } else if (result.matched) {
          setUncorrectedStreak(0);
          let nextAyahOnPage: typeof activeAyah | undefined;
          if (pageData?.ayahs && activeIdx >= 0) {
            const nextIdx =
              clientSkipDetected.currentAyahIndex > activeIdx
                ? clientSkipDetected.currentAyahIndex
                : activeIdx + 1;
            nextAyahOnPage = pageData.ayahs[nextIdx];
            if (nextAyahOnPage) {
              setSelectedAyahNumber(nextAyahOnPage.number);
              setMatchedWordIndices([]);
            }
          }
          const successMsg =
            activeLang === 'ar'
              ? 'ما شاء الله، أتممت تدريبك بنجاح! انتقل الآن وتدرّب على التالي.'
              : activeLang === 'en'
                ? 'You completed your practice well! Please move on and practice the next one.'
                : 'በሚገባ ልምምድዎን ጨርሰዋል! ወደ ቀጣዩ ይሸጋገሩ፣ ቀጣዩን ይለማመዱ።';
          setAiCoachFeedback(successMsg);
          toast.success(successMsg);
          void playCompletedNextClip(activeLang, successMsg, () => {
            if (nextAyahOnPage && autoPracticeRef.current) {
              autoResumeTimerRef.current = window.setTimeout(() => {
                autoResumeTimerRef.current = null;
                if (autoPracticeRef.current && !listeningActiveRef.current) {
                  void startListeningRef.current();
                }
              }, 240);
            } else {
              autoPracticeRef.current = false;
            }
          });
        }
      } catch (err) {
        setAiCoachFeedback(
          err instanceof Error ? err.message : 'Unable to verify recitation audio right now.'
        );
      } finally {
        setAiChecking(false);
      }
    },
    [
      activeAyah,
      buildFollowingAyahsPayload,
      clearLiveMonitor,
      pageData?.ayahs,
      playCompletedNextClip,
      speakCoachCorrection,
      toast,
      triggerImmediateStop,
      triggerOver3Intervention,
    ]
  );

  // Start Mic Listening (Web Speech Arabic real-time skip/word check + rolling Gemini Tajweed & skip monitor)
  const startListening = useCallback(async () => {
    if (!activeAyah) return;
    stopAudio();
    clearLiveMonitor();
    unlockCoachAudio();
    void warmCoachPresets(langRef.current);
    setOver3Blocked(false);
    setStopAlert(null);
    setAiCoachFeedback('');
    setSpokenTranscript('');
    setMatchedWordIndices([]);
    lastSpokenErrSigRef.current = '';
    lastCompletedToastAyahRef.current = null;

    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      toast.error(
        lang === 'en'
          ? 'Microphone permission is needed to listen to your recitation.'
          : 'ንባብዎን ለማዳመጥ የማይክሮፎን ፍቃድ ያስፈልጋል።'
      );
      return;
    }

    audioChunksRef.current = [];
    let recorderMime = 'audio/webm';
    try {
      let mr: MediaRecorder;
      try {
        mr = new MediaRecorder(stream, { audioBitsPerSecond: 32_000 });
      } catch {
        mr = new MediaRecorder(stream);
      }
      recorderMime = mr.mimeType || 'audio/webm';
      mr.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      mr.start(350);
      mediaRecRef.current = mr;
    } catch {
      stream.getTracks().forEach((tr) => tr.stop());
    }

    listeningActiveRef.current = true;
    autoPracticeRef.current = true;
    setIsListening(true);

    const activeIdx = pageData?.ayahs.findIndex((a) => a.number === activeAyah.number) ?? -1;
    liveUiIdxRef.current = Math.max(0, activeIdx);
    const followingAyahs = buildFollowingAyahsPayload();

    // Rolling Gemini live guard: checks cumulative valid WebM audio every 3.2s with in-progress guard so partial Ayahs are never stopped early
    monitorTimerRef.current = window.setInterval(async () => {
      if (!listeningActiveRef.current || liveCheckInFlightRef.current) return;
      const chunkCount = audioChunksRef.current.length;
      if (chunkCount < 5 || chunkCount <= lastMonitorChunkCountRef.current) return;
      const snapshotBlob = new Blob([...audioChunksRef.current], { type: recorderMime });
      if (snapshotBlob.size < 3800 || snapshotBlob.size > 9_000_000) return;

      liveCheckInFlightRef.current = true;
      lastMonitorChunkCountRef.current = chunkCount;
      try {
        const base64 = await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onloadend = () => {
            const raw = typeof reader.result === 'string' ? reader.result : '';
            resolve(raw.includes(',') ? raw.split(',')[1] : '');
          };
          reader.readAsDataURL(snapshotBlob);
        });
        if (!base64 || !listeningActiveRef.current) return;

        const res = await apiFetch<{
          matched: boolean;
          hasMistake: boolean;
          tajweedViolated?: boolean;
          violatedTajweedRules?: string[];
          ayahSkipped?: boolean;
          skippedAyahNumbers?: number[];
          jumpedToAyahNumber?: number | null;
          transcribedArabic: string;
          feedback: string;
        }>('/api/quran/check-recitation', {
          method: 'POST',
          body: JSON.stringify({
            audioBase64: base64,
            mimeType: snapshotBlob.type || recorderMime,
            expectedArabic: activeAyah.textClean,
            expectedTajweed: activeAyah.textTajweed,
            ayahNumber: activeAyah.numberInSurah,
            followingAyahs,
            isInProgress: true,
            lang: langRef.current,
          }),
        });

        if (!listeningActiveRef.current) return;

        let clientSkip: {
          skipped: boolean;
          skippedAyahNumber: number | null;
          skippedAyahNumbers: number[];
          jumpedToAyahNumber: number | null;
          skippedPhrase: string | null;
        } = {
          skipped: false,
          skippedAyahNumber: null,
          skippedAyahNumbers: [],
          jumpedToAyahNumber: null,
          skippedPhrase: null,
        };
        if (res.transcribedArabic) {
          setSpokenTranscript(res.transcribedArabic);
          const evalRes = evaluateSpokenAgainstAyah(activeAyah.textClean, res.transcribedArabic);
          setMatchedWordIndices(evalRes.matchedIndices);
          if (pageData?.ayahs && activeIdx >= 0) {
            clientSkip = detectSkippedAyahInSpeech(activeIdx, pageData.ayahs, res.transcribedArabic);
          }
        }

        const genuineLiveSkip =
          clientSkip.skipped ||
          (res.ayahSkipped &&
            res.jumpedToAyahNumber !== null &&
            res.jumpedToAyahNumber !== undefined &&
            res.jumpedToAyahNumber !== activeAyah.numberInSurah);

        if (genuineLiveSkip) {
          setMistakeCount((prev) => prev + 1);
          triggerImmediateStop({
            kind: 'ayah_skipped',
            skippedAyahNumbers:
              res.skippedAyahNumbers?.length
                ? res.skippedAyahNumbers
                : clientSkip.skippedAyahNumbers.length
                  ? clientSkip.skippedAyahNumbers
                  : clientSkip.skippedAyahNumber
                    ? [clientSkip.skippedAyahNumber]
                    : undefined,
            jumpedToAyahNumber: res.jumpedToAyahNumber ?? clientSkip.jumpedToAyahNumber ?? null,
            skippedPhrase: clientSkip.skippedPhrase,
            detailOverride: res.feedback,
          });
          return;
        }
        if (res.tajweedViolated) {
          setMistakeCount((prev) => prev + 1);
          if (res.violatedTajweedRules?.length) {
            setMistakeNotes((prev) => [...res.violatedTajweedRules!, ...prev].slice(0, 6));
          }
          const curAyahObj = pageData?.ayahs?.[liveUiIdxRef.current];
          triggerImmediateStop({
            kind: 'tajweed',
            rules: res.violatedTajweedRules,
            detailOverride: res.feedback,
            overrideTargetAyahNumber:
              liveUiIdxRef.current > activeIdx ? curAyahObj?.number : undefined,
          });
        }
      } catch {
        // silent background check error; final Stop & AI Verify remains available
      } finally {
        liveCheckInFlightRef.current = false;
      }
    }, 3200);

    const SpeechCtor = getSpeechRecCtor();
    if (SpeechCtor) {
      try {
        const rec = new SpeechCtor();
        rec.lang = 'ar-SA';
        rec.continuous = true;
        rec.interimResults = true;
        rec.onresult = (ev) => {
          if (!listeningActiveRef.current || !activeAyah) return;
          let full = '';
          let finalOnly = '';
          for (let i = 0; i < ev.results.length; i++) {
            const seg = ev.results[i][0]?.transcript ?? '';
            full += ' ' + seg;
            if (ev.results[i].isFinal) {
              finalOnly += ' ' + seg;
            }
          }
          const cleanTranscript = full.trim();
          setSpokenTranscript(cleanTranscript);

          const cleanFinal = finalOnly.trim();
          if (!cleanFinal) {
            // Update word highlight smoothly while still reciting without firing mid-Ayah skips
            const liveEval = evaluateSpokenAgainstAyah(activeAyah.textClean, cleanTranscript);
            if (liveEval.matchedIndices.length > 0) {
              setMatchedWordIndices(liveEval.matchedIndices);
            }
            return;
          }

          // 1. Sequential Ayah-Skip Check & Live 1 -> 2 -> 3 Auto-Advance (evaluated strictly on finalized utterances)
          let currentSegment = cleanFinal;
          let currentUiAyah = activeAyah;
          if (pageData?.ayahs && activeIdx >= 0) {
            const skipCheck = detectSkippedAyahInSpeech(activeIdx, pageData.ayahs, cleanFinal);
            if (skipCheck.skipped) {
              setMistakeCount((prev) => prev + 1);
              triggerImmediateStop({
                kind: 'ayah_skipped',
                skippedAyahNumbers: skipCheck.skippedAyahNumbers.length
                  ? skipCheck.skippedAyahNumbers
                  : skipCheck.skippedAyahNumber
                    ? [skipCheck.skippedAyahNumber]
                    : undefined,
                jumpedToAyahNumber: skipCheck.jumpedToAyahNumber,
                skippedPhrase: skipCheck.skippedPhrase,
              });
              return;
            }

            const targetUiIdx = Math.max(activeIdx, skipCheck.currentAyahIndex);
            const targetAyahObj = pageData.ayahs[targetUiIdx];
            if (targetAyahObj) {
              currentUiAyah = targetAyahObj;
            }
            if (targetUiIdx > liveUiIdxRef.current && targetAyahObj) {
              const justFinishedAyah = pageData.ayahs[targetUiIdx - 1];
              liveUiIdxRef.current = targetUiIdx;
              lastSpokenErrSigRef.current = '';
              setUncorrectedStreak(0);
              setSelectedAyahNumber(targetAyahObj.number);
              if (justFinishedAyah && lastCompletedToastAyahRef.current !== justFinishedAyah.number) {
                lastCompletedToastAyahRef.current = justFinishedAyah.number;
                const activeL = langRef.current;
                const nextMsg =
                  activeL === 'ar'
                    ? 'ما شاء الله، أتممت تدريبك بنجاح! انتقل الآن وتدرّب على التالي.'
                    : activeL === 'en'
                      ? 'You completed your practice well! Please move on and practice the next one.'
                      : 'በሚገባ ልምምድዎን ጨርሰዋል! ወደ ቀጣዩ ይሸጋገሩ፣ ቀጣዩን ይለማመዱ።';
                toast.success(nextMsg);
              }
            }
            if (skipCheck.currentAyahStartWordOffset > 0) {
              const spokenTokens = normalizeArabicQuran(cleanFinal).split(/\s+/).filter(Boolean);
              currentSegment = spokenTokens.slice(skipCheck.currentAyahStartWordOffset).join(' ');
            }
          }

          // 2. Word-by-Word Comparison against current active Ayah in sequence
          const evaluation = evaluateSpokenAgainstAyah(currentUiAyah.textClean, currentSegment);
          setMatchedWordIndices(evaluation.matchedIndices);

          if (evaluation.newMistakeDetected && evaluation.latestMistakeWord) {
            const sig = `${currentUiAyah.number}:${evaluation.matchedIndices.length}:${evaluation.latestMistakeWord}`;
            if (sig !== lastSpokenErrSigRef.current) {
              lastSpokenErrSigRef.current = sig;
              registerMistake(evaluation.latestMistakeWord, currentUiAyah.number);
            }
          } else if (
            evaluation.completedAyah &&
            lastCompletedToastAyahRef.current !== currentUiAyah.number
          ) {
            lastCompletedToastAyahRef.current = currentUiAyah.number;
            setUncorrectedStreak(0);
            const curIdxOnPage = pageData?.ayahs.findIndex((a) => a.number === currentUiAyah.number) ?? -1;
            const nextAyahObj = curIdxOnPage >= 0 ? pageData?.ayahs[curIdxOnPage + 1] : undefined;
            if (nextAyahObj) {
              liveUiIdxRef.current = curIdxOnPage + 1;
              setSelectedAyahNumber(nextAyahObj.number);
              setMatchedWordIndices([]);
            }
            const activeL = langRef.current;
            const successMsg =
              activeL === 'ar'
                ? 'ما شاء الله، أتممت تدريبك بنجاح! انتقل الآن وتدرّب على التالي.'
                : activeL === 'en'
                  ? 'You completed your practice well! Please move on and practice the next one.'
                  : 'በሚገባ ልምምድዎን ጨርሰዋል! ወደ ቀጣዩ ይሸጋገሩ፣ ቀጣዩን ይለማመዱ።';
            setAiCoachFeedback(successMsg);
            toast.success(successMsg);

            // Pause mic cleanly while coach celebrates & invites next Ayah, then auto-resume hands-free
            const shouldResume = autoPracticeRef.current;
            listeningActiveRef.current = false;
            clearLiveMonitor();
            setIsListening(false);
            try {
              rec.stop();
            } catch {
              // ignore
            }
            if (mediaRecRef.current && mediaRecRef.current.state !== 'inactive') {
              try {
                mediaRecRef.current.stream?.getTracks().forEach((tr) => tr.stop());
                mediaRecRef.current.stop();
              } catch {
                // ignore
              }
            }
            void playCompletedNextClip(activeL, successMsg, () => {
              if (nextAyahObj && shouldResume && autoPracticeRef.current) {
                autoResumeTimerRef.current = window.setTimeout(() => {
                  autoResumeTimerRef.current = null;
                  if (autoPracticeRef.current && !listeningActiveRef.current) {
                    void startListeningRef.current();
                  }
                }, 220);
              } else {
                autoPracticeRef.current = false;
              }
            });
          }
        };
        rec.onerror = () => {
          // MediaRecorder fallback remains active for AI check
        };
        rec.onend = () => {
          if (listeningActiveRef.current) {
            try {
              rec.start();
            } catch {
              // ignore restart race
            }
          }
        };
        rec.start();
        speechRecRef.current = rec;
      } catch {
        // fallback to AI MediaRecorder only
      }
    }
  }, [
    activeAyah,
    buildFollowingAyahsPayload,
    clearLiveMonitor,
    pageData?.ayahs,
    playCompletedNextClip,
    registerMistake,
    stopAudio,
    toast,
    triggerImmediateStop,
    unlockCoachAudio,
    warmCoachPresets,
  ]);

  useEffect(() => {
    startListeningRef.current = startListening;
  }, [startListening]);

  // Register/Update 3x daily schedule for a student
  const handleSaveSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (regName.trim().length < 2) {
      toast.error(lang === 'en' ? 'Enter student full name' : 'እባክዎ የተማሪውን ሙሉ ስም ያስገቡ');
      return;
    }
    setRegSaving(true);
    try {
      const res = await apiFetch<{ ok?: boolean; schedule?: QuranStudentSchedule }>(
        '/api/quran/schedules',
        {
          method: 'POST',
          body: JSON.stringify({
            full_name: regName.trim(),
            phone: regPhone.trim(),
            times: [regTime1, regTime2, regTime3],
            enabled: true,
          }),
        }
      );
      if (res.schedule) {
        setSchedules((prev) => {
          const rest = prev.filter((s) => s.id !== res.schedule!.id);
          return [res.schedule!, ...rest];
        });
        window.dispatchEvent(new Event('alfalah-quran-schedules-updated'));
        toast.success(
          lang === 'ar'
            ? `تم حفظ أوقات الدراسة الثلاثة للطالب ${res.schedule.full_name}`
            : lang === 'en'
              ? `Saved 3 daily study calls for ${res.schedule.full_name}`
              : `ለ${res.schedule.full_name} በቀን 3 ጊዜ የጥናት ሰዓት ጥሪ ተመዝግቧል`
        );
        setRegName('');
        setRegPhone('');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to save schedule');
    } finally {
      setRegSaving(false);
    }
  };

  const handleTestVoiceCall = async (sch: QuranStudentSchedule) => {
    setTestingCallId(sch.id);
    const slotLabel =
      lang === 'ar' ? 'الدراسة' : lang === 'en' ? 'Study Session' : 'የጥናት ሰዓት';
    await triggerVoiceStudyCall({
      studentName: sch.full_name,
      slotLabel,
      lang,
    });
    setTestingCallId(null);
  };

  const requestDesktopNotifs = async () => {
    if (typeof Notification === 'undefined') return;
    let res = Notification.permission;
    if (res === 'default') {
      res = await Notification.requestPermission();
    }
    setNotifPerm(res);
    if (res !== 'granted') {
      const inIframe = (() => {
        try {
          return window.self !== window.top;
        } catch {
          return true;
        }
      })();
      toast.error(
        inIframe
          ? lang === 'am'
            ? 'ማሳወቂያ ለማብራት ገጹን በአዲስ ብራውዘር ታብ ይክፈቱ።'
            : 'Open this page in a full browser tab to allow notification prompts.'
          : lang === 'am'
            ? 'ከላይ ከአድራሻው ጎን ባለው የቅንብር ምልክት Notifications ወደ Allow ይቀይሩት።'
            : 'Allow Notifications in your browser address-bar site settings, then try again.'
      );
    }
  };

  const paperStyles =
    paperTheme === 'night'
      ? 'bg-[#12192B] text-[#F4F6FA] border-[#D4AF37]/30'
      : paperTheme === 'white'
        ? 'bg-white text-slate-900 border-stone-200'
        : 'bg-[#FCF7EB] text-[#1A2E28] border-[#D8C79D]';

  const expectedWordsForActive = useMemo(
    () =>
      activeAyah
        ? activeAyah.textClean
            .split(/\s+/)
            .map((w) => ({ raw: w, norm: normalizeArabicQuran(w) }))
            .filter((w) => w.norm.length > 0)
        : [],
    [activeAyah]
  );

  // Check authentication status solely to hint personalized name
  const hasSession = Boolean(getStoredToken());

  return (
    <div className={cn(embedded ? 'space-y-6' : 'min-h-screen bg-background text-foreground')}>
      {!embedded && (
        <header className="bg-hero text-white border-b border-gold/25">
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-5 py-4">
            <Link to="/" className="flex shrink-0 items-center gap-3 whitespace-nowrap">
              <img
                src={CENTER_LOGO_URL}
                alt="Al-Falah Center"
                referrerPolicy="no-referrer"
                className="size-11 shrink-0 rounded-xl bg-white p-1 object-contain shadow-soft ring-2 ring-gold/60"
              />
              <span className="font-display text-lg font-semibold tracking-tight whitespace-nowrap shrink-0">
                {L.title}
              </span>
            </Link>

            <nav className="hidden items-center gap-6 text-sm font-medium text-white/85 md:flex">
              <Link to="/" className="shrink-0 whitespace-nowrap hover:text-white hover:underline underline-offset-4">
                {L.backHome}
              </Link>
              <Link to="/nooraniya" className="shrink-0 whitespace-nowrap text-[#F0CE68] hover:text-white hover:underline underline-offset-4">
                {lang === 'ar' ? 'القاعدة النورانية' : lang === 'am' ? 'ኑራኒያ' : 'Al-Nooraniya'}
              </Link>
              <Link to="/kitab" className="shrink-0 whitespace-nowrap hover:text-white hover:underline underline-offset-4">
                {lang === 'ar' ? 'سفينة النجاة' : lang === 'am' ? 'ሰፊና ኪታብ' : 'Safinat Kitab'}
              </Link>
              <Link to="/live" className="shrink-0 whitespace-nowrap hover:text-white hover:underline underline-offset-4">
                {lang === 'ar' ? 'البث المباشر' : lang === 'am' ? 'ቀጥታ ስርጭት' : 'Live Stream'}
              </Link>
            </nav>

            <div className="flex shrink-0 items-center gap-2">
              <PWAInstallButton tone="dark" compact />
              <LanguageSwitch tone="dark" />
              <Link
                to={hasSession ? '/app/student/quran' : '/'}
                className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-[#0284C7] px-3.5 text-xs font-semibold text-white whitespace-nowrap shadow-soft transition-colors hover:bg-[#0369A1]"
              >
                <ArrowLeft className="size-3.5 rtl:rotate-180" />
                {L.backHome}
              </Link>
            </div>
          </div>

          <div className="mx-auto max-w-7xl px-5 pb-7 pt-2">
            <h1 className="font-display text-2xl font-semibold sm:text-3xl [text-wrap:balance]">
              {L.title}
            </h1>
            <p className="mt-1.5 max-w-3xl text-xs leading-relaxed text-white/85 sm:text-sm">
              {L.subtitle}
            </p>
          </div>
        </header>
      )}

      <div className={cn(embedded ? '' : 'mx-auto max-w-7xl px-4 py-6 sm:px-6')}>
        {/* Bookmark / Resume Banner ("ያቆሙበት ምልክት") */}
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-gold/50 bg-card px-4 py-3.5 shadow-soft">
          <div className="flex items-center gap-3">
            <BookmarkCheck className="size-5 shrink-0 text-primary" />
            <div>
              <p className="text-xs font-medium text-muted-foreground">{L.resumeTitle}</p>
              {bookmark ? (
                <p className="text-sm font-semibold text-foreground">
                  <span className="font-arabic text-base">{bookmark.surah_name_ar}</span> ·{' '}
                  {bookmark.surah_name_en} ({L.pageLabel} {bookmark.page_number}, Ayah{' '}
                  {bookmark.ayah_number})
                </p>
              ) : (
                <p className="text-xs text-muted-foreground">
                  {lang === 'ar'
                    ? 'اختر أي آية واضغط "ضع علامة التوقف هنا" لحفظ موضع قراءتك.'
                    : lang === 'en'
                      ? 'Select any Ayah and click "Mark Stop Here" to save your study spot.'
                      : 'ማንኛውንም አንቀጽ መርጠው "እዚህ ጋር አቁሜያለሁ" ሲጫኑ ያቆሙበት ቦታ ይቀመጣል።'}
                </p>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {bookmark && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  setCurrentPageNum(bookmark.page_number);
                  setSelectedReciterId(bookmark.reciter_id || FALLBACK_RECITERS[0].id);
                  setRepeatTarget(Math.max(7, bookmark.repeat_count || 7));
                  toast.success(L.resumeBtn);
                }}
              >
                <BookOpen className="size-3.5 text-primary" />
                {L.resumeBtn}
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              disabled={!activeAyah || bookmarkSaving}
              onClick={() => void saveStopMarker()}
            >
              <Bookmark className="size-3.5" />
              {L.markStopBtn}
            </Button>
          </div>
        </div>

        {/* Two-Zone Sandbox Layout: Colored Mushaf Stage (Left/Top) + Controls Deck (Right) */}
        <div className="grid items-start gap-6 lg:grid-cols-[1.45fr_1fr]">
          {/* ZONE 1: Colored Tajweed Mushaf Stage */}
          <section className="space-y-4">
            {/* Navigation & Visual Controls Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-border bg-card p-3 shadow-soft">
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  aria-label={L.surahLabel}
                  value={String(pageData?.surahs[0]?.number ?? 1)}
                  onChange={(e) => {
                    const num = Number(e.target.value);
                    const found = meta?.surahs.find((s) => s.number === num);
                    if (found) setCurrentPageNum(found.startPage);
                  }}
                  className="h-9 w-44 text-xs"
                >
                  {(meta?.surahs ?? [{ number: 1, nameAr: 'الفاتحة', nameEn: 'Al-Faatiha', startPage: 1 }]).map(
                    (s) => (
                      <option key={s.number} value={String(s.number)}>
                        {s.number}. {s.nameEn} ({s.nameAr})
                      </option>
                    )
                  )}
                </Select>

                <Select
                  aria-label={L.juzLabel}
                  value={String(pageData?.juz ?? 1)}
                  onChange={(e) => {
                    const j = Number(e.target.value);
                    const p = meta?.juzPages[j - 1];
                    if (p) setCurrentPageNum(p);
                  }}
                  className="h-9 w-28 text-xs"
                >
                  {Array.from({ length: 30 }, (_, i) => i + 1).map((j) => (
                    <option key={j} value={String(j)}>
                      {L.juzLabel} {j}
                    </option>
                  ))}
                </Select>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const n = Math.max(1, Math.min(604, Math.floor(Number(pageJumpInput) || 1)));
                    setCurrentPageNum(n);
                  }}
                  className="flex items-center gap-1"
                >
                  <Input
                    type="number"
                    min={1}
                    max={604}
                    value={pageJumpInput}
                    onChange={(e) => setPageJumpInput(e.target.value)}
                    aria-label={L.pageLabel}
                    className="h-9 w-16 text-center text-xs tabular-nums"
                  />
                  <span className="text-xs text-muted-foreground tabular-nums">/ 604</span>
                </form>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setColorTajweed((v) => !v)}
                  className={cn(
                    'inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium transition-colors',
                    colorTajweed
                      ? 'border-primary/40 bg-primary/10 text-primary'
                      : 'border-border text-muted-foreground hover:text-foreground'
                  )}
                >
                  <Palette className="size-3.5" />
                  {lang === 'ar' ? 'ألوان التجويد' : lang === 'en' ? 'Tajweed Colors' : 'ከለር ተጅዊድ'}
                </button>

                <Select
                  value={translationMode}
                  onChange={(e) => setTranslationMode(e.target.value as 'am' | 'en' | 'off')}
                  aria-label="Translation"
                  className="h-8 w-28 text-xs"
                >
                  <option value="am">አማርኛ ትርጉም</option>
                  <option value="en">English</option>
                  <option value="off">Mushaf Only</option>
                </Select>

                <div className="flex items-center rounded-lg border border-border p-0.5">
                  <button
                    type="button"
                    onClick={() => setPaperTheme('parchment')}
                    title="Mushaf Parchment"
                    className={cn(
                      'rounded-md px-2 py-1 text-xs',
                      paperTheme === 'parchment' ? 'bg-amber-100 text-amber-950 font-semibold' : 'text-muted-foreground'
                    )}
                  >
                    <BookOpen className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaperTheme('white')}
                    title="Day Paper"
                    className={cn(
                      'rounded-md px-2 py-1 text-xs',
                      paperTheme === 'white' ? 'bg-slate-100 text-slate-900 font-semibold' : 'text-muted-foreground'
                    )}
                  >
                    <Sun className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaperTheme('night')}
                    title="Night Mode"
                    className={cn(
                      'rounded-md px-2 py-1 text-xs',
                      paperTheme === 'night' ? 'bg-slate-800 text-white font-semibold' : 'text-muted-foreground'
                    )}
                  >
                    <Moon className="size-3.5" />
                  </button>
                </div>

                <div className="flex items-center gap-1 text-xs">
                  <button
                    type="button"
                    onClick={() => setFontSizePx((f) => Math.max(22, f - 2))}
                    className="size-7 rounded-md border border-border hover:bg-muted"
                  >
                    A-
                  </button>
                  <button
                    type="button"
                    onClick={() => setFontSizePx((f) => Math.min(44, f + 2))}
                    className="size-7 rounded-md border border-border hover:bg-muted"
                  >
                    A+
                  </button>
                </div>
              </div>
            </div>

            {/* Colored Mushaf Page Sheet */}
            <div className={cn('rounded-3xl border-2 p-5 shadow-lift sm:p-7 transition-colors', paperStyles)}>
              {/* Mushaf Top Ornamental Meta Bar */}
              <div className="mb-4 flex items-center justify-between border-b border-amber-500/25 pb-2.5 text-xs font-medium opacity-85">
                <span className="font-arabic text-sm">
                  {pageData?.surahs.map((s) => s.nameAr).join(' · ')}
                </span>
                <span className="tabular-nums">
                  {L.juzLabel} {pageData?.juz ?? 1} · {L.pageLabel} {currentPageNum} / 604
                </span>
              </div>

              {pageLoading ? (
                <div className="flex min-h-[380px] flex-col items-center justify-center gap-2 text-sm opacity-85">
                  <Loader2 className={cn('size-6 animate-spin', paperTheme === 'night' ? 'text-[#F0CE68]' : 'text-primary')} />
                  <span>{lang === 'en' ? 'Loading Mushaf page…' : 'የቁርዓን ገጽ በመጫን ላይ…'}</span>
                </div>
              ) : pageError ? (
                <div className="flex min-h-[280px] flex-col items-center justify-center gap-3 text-center">
                  <p className="text-sm text-destructive">{pageError}</p>
                  <Button type="button" size="sm" onClick={() => setPageReloadNonce((n) => n + 1)}>
                    Retry
                  </Button>
                </div>
              ) : (
                <div className="space-y-4">
                  {pageData?.ayahs.map((ayah, idx) => {
                    const prevAyah = idx > 0 ? pageData.ayahs[idx - 1] : null;
                    const startsSurah =
                      ayah.numberInSurah === 1 && (!prevAyah || prevAyah.surahNumber !== ayah.surahNumber);
                    const isSelected = activeAyah?.number === ayah.number;
                    const showBismillah =
                      startsSurah && ayah.surahNumber !== 1 && ayah.surahNumber !== 9;

                    return (
                      <React.Fragment key={ayah.number}>
                        {startsSurah && (
                          <div
                            className={cn(
                              'my-4 rounded-2xl border px-4 py-3 text-center',
                              paperTheme === 'night'
                                ? 'border-[#D4AF37]/40 bg-gradient-to-r from-[#0F1420] via-[#1A2338] to-[#0F1420]'
                                : 'border-amber-600/35 bg-gradient-to-r from-emerald-900/10 via-amber-500/15 to-emerald-900/10'
                            )}
                          >
                            <p
                              className={cn(
                                'font-arabic text-2xl font-bold tracking-wide',
                                paperTheme === 'night' ? 'text-[#F0CE68]' : 'text-emerald-800'
                              )}
                            >
                              {ayah.surahNameAr}
                            </p>
                            <p className="mt-0.5 text-xs opacity-75">
                              {ayah.surahNameEn} · {ayah.surahRevelationType}
                            </p>
                            {showBismillah && (
                              <p dir="rtl" className="mt-2 font-arabic text-xl opacity-90">
                                بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ
                              </p>
                            )}
                          </div>
                        )}

                        <div
                          role="button"
                          tabIndex={0}
                          onClick={() => setSelectedAyahNumber(ayah.number)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setSelectedAyahNumber(ayah.number);
                            }
                          }}
                          className={cn(
                            'group cursor-pointer rounded-2xl border px-4 py-3 transition-colors',
                            isSelected
                              ? paperTheme === 'night'
                                ? 'border-[#D4AF37]/70 bg-[#1A2338]'
                                : 'border-amber-700/45 bg-amber-500/10'
                              : 'border-transparent hover:border-[#D4AF37]/30 hover:bg-[#D4AF37]/5'
                          )}
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex shrink-0 flex-col items-center gap-1.5 pt-1">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (isPlaying && isSelected) {
                                    stopAudio();
                                  } else {
                                    playGlobalAyah(ayah.number, 1);
                                  }
                                }}
                                aria-label={`Play Ayah ${ayah.numberInSurah}`}
                                className={cn(
                                  'flex size-8 items-center justify-center rounded-full border text-xs transition-colors',
                                  isPlaying && isSelected
                                    ? 'border-primary bg-primary text-primary-foreground'
                                    : 'border-amber-600/35 hover:bg-primary hover:text-primary-foreground'
                                )}
                              >
                                {isPlaying && isSelected ? (
                                  <Pause className="size-3.5" />
                                ) : (
                                  <Play className="size-3.5" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void saveStopMarker(ayah);
                                }}
                                title={L.markStopBtn}
                                className={cn(
                                  'flex size-7 items-center justify-center rounded-full text-xs opacity-75 hover:opacity-100',
                                  bookmark?.surah_number === ayah.surahNumber &&
                                    bookmark?.ayah_number === ayah.numberInSurah
                                    ? paperTheme === 'night'
                                      ? 'text-[#F0CE68] opacity-100'
                                      : 'text-primary opacity-100'
                                    : ''
                                )}
                              >
                                {bookmark?.surah_number === ayah.surahNumber &&
                                bookmark?.ayah_number === ayah.numberInSurah ? (
                                  <BookmarkCheck className="size-3.5" />
                                ) : (
                                  <Bookmark className="size-3.5" />
                                )}
                              </button>
                            </div>

                            <div className="min-w-0 flex-1">
                              <p
                                dir="rtl"
                                style={{ fontSize: `${fontSizePx}px`, lineHeight: 2.15 }}
                                className="font-arabic text-right"
                              >
                                <TajweedSpanText
                                  textTajweed={ayah.textTajweed}
                                  textClean={ayah.textClean}
                                  colorEnabled={colorTajweed}
                                  nightMode={paperTheme === 'night'}
                                />{' '}
                                <span
                                  className={cn(
                                    'inline-block px-1 text-[0.75em]',
                                    paperTheme === 'night' ? 'text-[#F0CE68]' : 'text-amber-700'
                                  )}
                                >
                                  ﴿{toArabicIndicNum(ayah.numberInSurah)}﴾
                                </span>
                              </p>

                              {translationMode === 'am' && ayah.textAm && (
                                <p className="mt-2 border-t border-current/10 pt-2 text-sm leading-relaxed opacity-85">
                                  <span className="font-mono text-xs opacity-60">{ayah.numberInSurah}.</span>{' '}
                                  {ayah.textAm}
                                </p>
                              )}
                              {translationMode === 'en' && ayah.textEn && (
                                <p className="mt-2 border-t border-current/10 pt-2 text-sm leading-relaxed opacity-85">
                                  <span className="font-mono text-xs opacity-60">{ayah.numberInSurah}.</span>{' '}
                                  {ayah.textEn}
                                </p>
                              )}
                            </div>
                          </div>
                        </div>
                      </React.Fragment>
                    );
                  })}
                </div>
              )}

              {/* Page Footer Prev/Next */}
              <div className="mt-6 flex items-center justify-between border-t border-amber-500/25 pt-4">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={currentPageNum <= 1}
                  onClick={() => setCurrentPageNum((p) => Math.max(1, p - 1))}
                >
                  <ChevronLeft className="size-4 rtl:rotate-180" />
                  {lang === 'ar' ? 'السابقة' : lang === 'en' ? 'Prev Page' : 'ቀዳሚ ገጽ'}
                </Button>
                <span className="text-xs font-medium tabular-nums opacity-75">
                  {L.pageLabel} {currentPageNum} / 604
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={currentPageNum >= 604}
                  onClick={() => setCurrentPageNum((p) => Math.min(604, p + 1))}
                >
                  {lang === 'ar' ? 'التالية' : lang === 'en' ? 'Next Page' : 'ቀጣይ ገጽ'}
                  <ChevronRight className="size-4 rtl:rotate-180" />
                </Button>
              </div>
            </div>

            {/* Compact Color Tajweed Legend */}
            {colorTajweed && (
              <div className="rounded-2xl border border-border bg-card p-4 shadow-soft">
                <p className="mb-2.5 text-xs font-semibold text-foreground">
                  {lang === 'ar'
                    ? 'دليل ألوان التجويد'
                    : lang === 'en'
                      ? 'Color-Coded Tajweed Guide'
                      : 'የተጅዊድ ቀለማት መመሪያ'}
                </p>
                <div className="grid gap-2 text-xs sm:grid-cols-2 md:grid-cols-3">
                  {['g', 'q', 'n', 'p', 'm', 'f', 'i', 'w', 'h'].map((code) => {
                    const r = TAJWEED_RULES[code];
                    return (
                      <div key={code} className="flex items-center gap-2">
                        <span
                          className="size-3 shrink-0 rounded-sm"
                          style={{ backgroundColor: r.color }}
                        />
                        <span className="truncate text-muted-foreground">
                          {lang === 'ar' ? r.label_ar : lang === 'en' ? r.label_en : r.label_am}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </section>

          {/* ZONE 2: Control Deck (10 Qaris >=7x Repeat, Live Mistake Listener, 3x Daily Reminders) */}
          <aside className="space-y-5">
            {/* 1. 10 Qaris + Minimum 7x Repeat Audio Studio */}
            <div className="rounded-2xl border border-border bg-card p-5 shadow-soft space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-foreground">
                  <Headphones className="size-5 text-primary" />
                  {L.qariSection}
                </h2>
                <span className="text-xs font-semibold tabular-nums text-primary">
                  {isPlaying ? `${currentRepeatDone} / ${Math.max(7, repeatTarget)}` : `>= 7x`}
                </span>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-muted-foreground">
                  {lang === 'ar' ? 'اختر القارئ (١٠ قراء مشهورين)' : lang === 'en' ? 'Choose Reciter (10 Famous Qaris)' : 'ቃሪዕ ይምረጡ (10 ታዋቂ ቃሪኦች)'}
                </label>
                <div className="grid max-h-48 grid-cols-1 gap-1.5 overflow-y-auto pr-1">
                  {reciters.map((r, i) => {
                    const active = r.id === selectedReciterId;
                    return (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => {
                          setSelectedReciterId(r.id);
                          if (isPlaying && activeAyah) {
                            playGlobalAyah(activeAyah.number, 1);
                          }
                        }}
                        className={cn(
                          'flex items-center justify-between rounded-xl border px-3 py-2 text-start text-xs transition-colors',
                          active
                            ? 'border-primary bg-primary/10 font-semibold text-primary'
                            : 'border-border bg-background hover:bg-muted/60 text-foreground'
                        )}
                      >
                        <span className="truncate">
                          <span className="font-mono opacity-60">{i + 1}.</span>{' '}
                          {lang === 'ar' ? r.name_ar : lang === 'en' ? r.name_en : r.name_am}
                        </span>
                        <span className="shrink-0 font-arabic text-xs opacity-75">{r.name_ar}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Repeat Count (Min 7x) & Scope */}
              <div className="space-y-2.5 border-t border-border pt-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-1.5 font-medium text-foreground">
                    <Repeat className="size-3.5 text-primary" />
                    {L.repeatMinNote}
                  </span>
                  <span className="font-mono font-semibold text-primary tabular-nums">
                    {Math.max(7, repeatTarget)}x
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {[7, 10, 14, 20, 30].map((cnt) => (
                    <button
                      key={cnt}
                      type="button"
                      onClick={() => setRepeatTarget(cnt)}
                      className={cn(
                        'rounded-lg px-3 py-1.5 text-xs font-semibold tabular-nums transition-colors',
                        repeatTarget === cnt
                          ? 'bg-primary text-primary-foreground'
                          : 'border border-border bg-background text-foreground hover:bg-muted'
                      )}
                    >
                      {cnt}x
                    </button>
                  ))}
                  <Input
                    type="number"
                    min={7}
                    max={99}
                    value={repeatTarget}
                    onChange={(e) => setRepeatTarget(Math.max(7, Math.min(99, Number(e.target.value) || 7)))}
                    aria-label="Custom repeat count (min 7)"
                    className="h-8 w-16 text-center text-xs tabular-nums"
                  />
                </div>

                <div className="grid grid-cols-3 gap-1.5 text-xs">
                  <Select
                    value={repeatScope}
                    onChange={(e) => setRepeatScope(e.target.value as 'ayah' | 'page_each' | 'page_loop')}
                    className="col-span-2 h-9 text-xs"
                  >
                    <option value="ayah">
                      {lang === 'ar' ? 'تكرار الآية المحددة' : lang === 'en' ? 'Repeat Selected Ayah' : 'የተመረጠውን አንቀጽ ደጋግም'}
                    </option>
                    <option value="page_each">
                      {lang === 'ar' ? 'تكرار كل آية في الصفحة' : lang === 'en' ? 'Repeat Each Ayah on Page' : 'በገጹ ሁሉንም አንቀጽ 7+ ጊዜ'}
                    </option>
                    <option value="page_loop">
                      {lang === 'ar' ? 'تكرار الصفحة كاملة' : lang === 'en' ? 'Loop Entire Page' : 'ሙሉውን ገጽ ደጋግም'}
                    </option>
                  </Select>
                  <Select
                    value={String(playbackSpeed)}
                    onChange={(e) => setPlaybackSpeed(Number(e.target.value) || 1)}
                    className="h-9 text-xs"
                  >
                    <option value="0.75">0.75x</option>
                    <option value="1">1.0x</option>
                    <option value="1.25">1.25x</option>
                  </Select>
                </div>

                {/* Progress Bar & Transport */}
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full bg-primary transition-all duration-200"
                    style={{
                      width: isPlaying
                        ? `${Math.min(100, Math.round((currentRepeatDone / Math.max(7, repeatTarget)) * 100))}%`
                        : '0%',
                    }}
                  />
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <Button
                    type="button"
                    className="flex-1"
                    disabled={!activeAyah}
                    onClick={() => {
                      if (isPlaying) {
                        stopAudio();
                      } else if (activeAyah) {
                        playGlobalAyah(activeAyah.number, 1);
                      }
                    }}
                  >
                    {isPlaying ? <Square className="size-4" /> : <Play className="size-4" />}
                    {isPlaying
                      ? lang === 'en'
                        ? `Stop (${currentRepeatDone}/${Math.max(7, repeatTarget)})`
                        : `አቁም (${currentRepeatDone}/${Math.max(7, repeatTarget)})`
                      : lang === 'ar'
                        ? `استمع ${Math.max(7, repeatTarget)} مرات`
                        : lang === 'en'
                          ? `Listen ${Math.max(7, repeatTarget)}x`
                          : `${Math.max(7, repeatTarget)} ጊዜ አዳምጥ`}
                  </Button>
                </div>
              </div>
            </div>

            {/* 2. Live Recitation Listener & Immediate Stop Guard ("ጢርር" + Tajweed + Skip Ayah) */}
            <div className="rounded-2xl border border-border bg-card p-5 shadow-soft space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-foreground">
                  <Mic className="size-5 text-primary" />
                  {L.reciteSection}
                </h2>
                <span
                  className={cn(
                    'font-mono text-xs font-bold tabular-nums',
                    over3Blocked || mistakeCount > 3
                      ? 'text-rose-700'
                      : mistakeCount > 0
                        ? 'text-amber-700'
                        : 'text-emerald-700'
                  )}
                >
                  {lang === 'en' ? `Mistakes: ${mistakeCount}/3` : `ስህተት: ${mistakeCount}/3`}
                </span>
              </div>

              <div className="rounded-xl border border-emerald-500/30 bg-emerald-50 px-3 py-2 text-[11px] leading-relaxed text-foreground">
                <span className="font-semibold text-emerald-800">
                  {lang === 'ar'
                    ? 'مرافقة لطيفة في التلاوة:'
                    : lang === 'en'
                      ? 'Friendly Ustaz Companion:'
                      : 'ለስላሳ የኡስታዝ አጋዥ፦'}
                </span>{' '}
                {lang === 'ar'
                  ? 'يستمع إليك بلطف ويرشدك خطوة بخطوة عند الحاجة لتصحيح التجويد أو تدارك آية سُهيت عنها.'
                  : lang === 'en'
                    ? 'Listens warmly and guides you gently step by step whenever a Tajweed point or skipped Ayah needs a loving touch.'
                    : 'ንባብዎን በትዕግሥትና በፍቅር እየተከታተለ ተጅዊድ ወይም አንቀጽ ሲያስፈልግ በለስላሳ ምክር ይመራዎታል።'}
              </div>

              {activeAyah && (
                <div className="rounded-xl border border-border bg-muted/40 p-3 space-y-2">
                  <p className="text-[11px] font-medium text-muted-foreground">
                    {activeAyah.surahNameEn} · Ayah {activeAyah.numberInSurah}
                  </p>
                  <p dir="rtl" className="font-arabic text-right text-xl leading-loose">
                    {expectedWordsForActive.map((w, idx) => (
                      <span
                        key={idx}
                        className={cn(
                          'mx-0.5 inline-block rounded px-1 transition-colors',
                          matchedWordIndices.includes(idx)
                            ? 'bg-emerald-100 text-emerald-800'
                            : ''
                        )}
                      >
                        {w.raw}
                      </span>
                    ))}
                  </p>
                  {(() => {
                    const rulesInAyah = extractAyahTajweedRules(activeAyah.textTajweed);
                    if (rulesInAyah.length === 0) return null;
                    return (
                      <div className="flex flex-wrap gap-x-3 gap-y-1 border-t border-border/60 pt-2 text-[11px]">
                        {rulesInAyah.slice(0, 5).map((r) => (
                          <span key={r.code} className="inline-flex items-center gap-1.5 text-muted-foreground">
                            <span
                              className="size-2 shrink-0 rounded-full"
                              style={{ backgroundColor: r.color }}
                            />
                            <span>
                              {lang === 'ar' ? r.label_ar : lang === 'en' ? r.label_en : r.label_am}
                            </span>
                          </span>
                        ))}
                      </div>
                    );
                  })()}
                </div>
              )}

              {(over3Blocked || stopAlert) && (
                <div className="rounded-xl border-2 border-amber-300 bg-amber-50 p-3.5 text-xs text-foreground space-y-2">
                  <p className="flex items-center gap-1.5 text-sm font-bold text-amber-900">
                    <Volume2 className="size-4 shrink-0 text-amber-800" />
                    {stopAlert?.title || L.over3Title}
                  </p>
                  {stopAlert?.rules && stopAlert.rules.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {stopAlert.rules.map((r, i) => (
                        <span
                          key={i}
                          className="inline-flex items-center rounded border border-amber-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-amber-900"
                        >
                          {r}
                        </span>
                      ))}
                    </div>
                  )}
                  {stopAlert?.skippedAyahNumbers && stopAlert.skippedAyahNumbers.length > 0 && (
                    <p className="font-semibold text-amber-900">
                      {lang === 'ar'
                        ? `الآية التي نعود إليها: ${stopAlert.skippedAyahNumbers.join('، ')}${stopAlert.jumpedToAyahNumber ? ` (بعد الانتقال إلى ${stopAlert.jumpedToAyahNumber})` : ''}`
                        : lang === 'en'
                          ? `Ayah to revisit: #${stopAlert.skippedAyahNumbers.join(', ')}${stopAlert.jumpedToAyahNumber ? ` (stepped ahead to #${stopAlert.jumpedToAyahNumber})` : ''}`
                          : `አብረን የምንመለስበት አንቀጽ፦ ${stopAlert.skippedAyahNumbers.join('፣ ')}${stopAlert.jumpedToAyahNumber ? ` (ወደ አንቀጽ ${stopAlert.jumpedToAyahNumber} ቀድመው ነበር)` : ''}`}
                    </p>
                  )}
                  {stopAlert?.skippedPhrase && (
                    <p dir="rtl" className="rounded border border-amber-300 bg-white px-2 py-1 font-arabic text-right text-base text-amber-900">
                      {stopAlert.skippedPhrase}
                    </p>
                  )}
                  {(stopAlert?.detail || aiCoachFeedback) && (
                    <p className="leading-relaxed text-foreground">
                      {stopAlert?.detail || aiCoachFeedback}
                    </p>
                  )}
                  {stopAlert?.expectedAyahText && (
                    <div className="rounded-lg border border-primary/30 bg-background p-2.5">
                      <p className="text-[11px] font-semibold text-primary">
                        {lang === 'ar'
                          ? 'ما يجب عليك قراءته الآن:'
                          : lang === 'en'
                            ? 'What you should recite now:'
                            : 'አሁን ማለት ያለብዎት አንቀጽ፦'}
                      </p>
                      <p dir="rtl" className="mt-1 font-arabic text-right text-lg leading-loose text-foreground">
                        {stopAlert.expectedAyahText}
                      </p>
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2 pt-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="primary"
                      onClick={() => playActiveQariCorrection()}
                    >
                      <Volume2 className="size-3.5" />
                      {lang === 'ar'
                        ? 'استمع للتصحيح'
                        : lang === 'en'
                          ? 'Hear Qari Correction'
                          : 'ትክክለኛውን ንባብ ስማ'}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        autoPracticeRef.current = false;
                        stopCoachSpeech();
                        stopAudio();
                        setMistakeCount(0);
                        setUncorrectedStreak(0);
                        setOver3Blocked(false);
                        setStopAlert(null);
                        setMistakeNotes([]);
                        setAiCoachFeedback('');
                      }}
                    >
                      <RotateCcw className="size-3.5" />
                      {L.resetMistakes}
                    </Button>
                  </div>
                </div>
              )}

              {!over3Blocked && !stopAlert && aiCoachFeedback && (
                <div className="rounded-xl border border-border bg-primary/5 p-3 text-xs text-foreground">
                  <p className="flex items-center gap-1.5 font-medium text-primary">
                    <CheckCircle2 className="size-3.5 shrink-0" />
                    {aiCoachFeedback}
                  </p>
                </div>
              )}

              {spokenTranscript && (
                <div className="rounded-xl border border-border bg-background p-2.5 text-xs">
                  <p className="text-[11px] text-muted-foreground">
                    {lang === 'en' ? 'Heard recitation:' : 'የተሰማው ንባብ፦'}
                  </p>
                  <p dir="rtl" className="mt-1 font-arabic text-base text-foreground">
                    {spokenTranscript}
                  </p>
                </div>
              )}

              {mistakeNotes.length > 0 && (
                <p className="text-xs text-amber-800">
                  {lang === 'en' ? 'Mistake flags:' : 'የተሳሳቱ ቃላት / ህጎች፦'}{' '}
                  <span className="font-arabic font-semibold">{mistakeNotes.join(' ، ')}</span>
                </p>
              )}

              <div className="flex flex-wrap items-center gap-2">
                {!isListening ? (
                  <Button
                    type="button"
                    className="flex-1"
                    disabled={!activeAyah || aiChecking}
                    onClick={() => void startListening()}
                  >
                    {aiChecking ? <Loader2 className="size-4 animate-spin" /> : <Mic className="size-4" />}
                    {L.startMic}
                  </Button>
                ) : (
                  <>
                    <Button
                      type="button"
                      variant="danger"
                      className="flex-1"
                      onClick={() => void stopListeningAndVerify(true)}
                    >
                      <MicOff className="size-4" />
                      {L.stopAndVerify}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void stopListeningAndVerify(false)}
                    >
                      <Square className="size-3.5" />
                      {lang === 'ar' ? 'إنهاء' : lang === 'en' ? 'End' : 'ዝጋ'}
                    </Button>
                  </>
                )}

                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => playTirrAlertSound()}
                  title={L.testTirr}
                >
                  <Volume2 className="size-3.5" />
                  {lang === 'en' ? 'Chime' : lang === 'ar' ? 'نغمة' : 'ለስላሳ ምልክት'}
                </Button>

                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => registerMistake(activeAyah?.textClean.split(/\s+/)[0] || 'كلمة')}
                  title={L.simMistake}
                >
                  +1 {lang === 'en' ? 'Hint' : lang === 'ar' ? 'ملاحظة' : 'ምክር'}
                </Button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!activeAyah}
                  onClick={() => {
                    if (!activeAyah) return;
                    const rules = extractAyahTajweedRules(activeAyah.textTajweed);
                    const topRule = rules[0];
                    const ruleLabel = topRule
                      ? lang === 'ar'
                        ? topRule.label_ar
                        : lang === 'en'
                          ? topRule.label_en
                          : topRule.label_am
                      : lang === 'en'
                        ? 'Madd / Ghunnah'
                        : 'መድ / ጉናህ';
                    setMistakeCount((prev) => prev + 1);
                    setMistakeNotes((prev) => [ruleLabel, ...prev].slice(0, 6));
                    triggerImmediateStop({
                      kind: 'tajweed',
                      rules: [ruleLabel],
                    });
                  }}
                >
                  <Volume2 className="size-3.5 text-emerald-600" />
                  {lang === 'ar' ? 'تجربة توجيه التجويد' : lang === 'en' ? 'Try Tajweed Coach' : 'ተጅዊድ እርማት ሞክር'}
                </Button>

                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!activeAyah}
                  onClick={() => {
                    if (!activeAyah) return;
                    const activeIdx = pageData?.ayahs.findIndex((a) => a.number === activeAyah.number) ?? -1;
                    const nextAyah = activeIdx >= 0 ? pageData?.ayahs[activeIdx + 1] : undefined;
                    setMistakeCount((prev) => prev + 1);
                    triggerImmediateStop({
                      kind: 'ayah_skipped',
                      skippedAyahNumbers: [activeAyah.numberInSurah],
                      jumpedToAyahNumber: nextAyah?.numberInSurah ?? null,
                    });
                  }}
                >
                  <Volume2 className="size-3.5 text-amber-600" />
                  {lang === 'ar' ? 'تجربة تنبيه التخطي' : lang === 'en' ? 'Try Skip Guidance' : 'መዝለል እርማት ሞክር'}
                </Button>
              </div>

              {uncorrectedStreak > 0 && !over3Blocked && (
                <p className="text-[11px] text-muted-foreground">
                  {lang === 'en'
                    ? `Your gentle coach is listening warmly along with you.`
                    : lang === 'ar'
                      ? `مدربك يتابع تلاوتك بكل لطف وتشجيع.`
                      : `ለስላሳው አጋዥ በፍቅር እያዳመጠዎት ነው።`}
                </p>
              )}
            </div>

            {/* 3. 3x Daily Study-Time Voice Call Registry */}
            <div className="rounded-2xl border border-border bg-card p-5 shadow-soft space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-foreground">
                    <Bell className="size-5 text-primary" />
                    {L.scheduleSection}
                  </h2>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    {L.scheduleSub}
                  </p>
                </div>
                {(notifPerm === 'default' || notifPerm === 'denied') && (
                  <Button type="button" size="sm" variant="outline" onClick={() => void requestDesktopNotifs()}>
                    {lang === 'am' ? 'ማሳወቂያ አብራ' : 'Enable Alerts'}
                  </Button>
                )}
              </div>

              <form onSubmit={handleSaveSchedule} className="space-y-2.5 rounded-xl border border-border bg-muted/30 p-3">
                <div className="grid gap-2 sm:grid-cols-2">
                  <Input
                    required
                    value={regName}
                    onChange={(e) => setRegName(e.target.value)}
                    placeholder={lang === 'ar' ? 'اسم الطالب' : lang === 'en' ? 'Student full name' : 'የተማሪ ሙሉ ስም'}
                    className="h-9 text-xs"
                  />
                  <Input
                    value={regPhone}
                    onChange={(e) => setRegPhone(e.target.value)}
                    placeholder={lang === 'en' ? 'Phone (optional)' : 'ስልክ (አማራጭ)'}
                    className="h-9 text-xs"
                  />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="mb-1 block text-[11px] text-muted-foreground">
                      {lang === 'ar' ? 'صباحاً' : lang === 'en' ? '1. Morning' : '1. ጠዋት'}
                    </label>
                    <Input type="time" value={regTime1} onChange={(e) => setRegTime1(e.target.value)} className="h-8 text-xs tabular-nums" />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-muted-foreground">
                      {lang === 'ar' ? 'عصراً' : lang === 'en' ? '2. Afternoon' : '2. ከሰዓት'}
                    </label>
                    <Input type="time" value={regTime2} onChange={(e) => setRegTime2(e.target.value)} className="h-8 text-xs tabular-nums" />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-muted-foreground">
                      {lang === 'ar' ? 'مساءً' : lang === 'en' ? '3. Evening' : '3. ማታ'}
                    </label>
                    <Input type="time" value={regTime3} onChange={(e) => setRegTime3(e.target.value)} className="h-8 text-xs tabular-nums" />
                  </div>
                </div>
                <Button type="submit" size="sm" disabled={regSaving} className="w-full">
                  <UserPlus className="size-3.5" />
                  {L.addStudentBtn}
                </Button>
              </form>

              <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
                {schedules.slice(0, 20).map((sch) => (
                  <div
                    key={sch.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-border bg-background px-3 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-foreground">{sch.full_name}</p>
                      <p className="mt-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
                        {sch.times.join(' · ')}
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={testingCallId === sch.id}
                      onClick={() => void handleTestVoiceCall(sch)}
                      className="shrink-0 text-xs"
                    >
                      {testingCallId === sch.id ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <Volume2 className="size-3.5 text-primary" />
                      )}
                      {L.callNowBtn}
                    </Button>
                  </div>
                ))}
                {schedules.length === 0 && (
                  <p className="text-center text-xs text-muted-foreground py-3">
                    {lang === 'en'
                      ? 'No scheduled students yet. Add your name above!'
                      : 'ገና የተመዘገበ የለም፤ ከላይ ስምዎን እና 3 ሰዓቶችን ያስገቡ!'}
                  </p>
                )}
              </div>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
