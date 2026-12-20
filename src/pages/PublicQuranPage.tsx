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
  Sparkles,
  Square,
  Sun,
  UserPlus,
  Volume2,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { CelebrationOverlay } from '../components/CelebrationOverlay.tsx';
import { PWAInstallButton } from '../components/PWAControls.tsx';
import { triggerVoiceStudyCall } from '../components/QuranStudyScheduler.tsx';
import { Button, Input, LanguageSwitch, Select, cn } from '../components/ui.tsx';
import { apiFetch, getStoredToken, useToast } from '../lib/api.tsx';
import {
  attachPcmWavCapture,
  pickSupportedAudioMimeType,
  type PcmWavCapture,
} from '../lib/audioWavRecorder.ts';
import { CENTER_LOGO_URL } from '../lib/centerAssets.ts';
import { useI18n } from '../lib/i18n.tsx';
import {
  TAJWEED_RULES,
  buildAyahAudioUrl,
  buildHowToFixGuidance,
  detectSkippedAyahInSpeech,
  evaluateSpokenAgainstAyah,
  extractAyahTajweedRules,
  getOrCreateGuestLearnerKey,
  normalizeArabicQuran,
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

interface TajweedWordToken {
  wordIdx: number;
  cleanWord: string;
  segments: Array<{ text: string; code: string | null }>;
}

function buildTajweedWordTokens(
  textTajweed: string,
  textClean: string,
  colorEnabled: boolean
): TajweedWordToken[] {
  const rawSegments = colorEnabled
    ? parseTajweedSegments(textTajweed)
    : [{ text: textClean, code: null }];
  const words: TajweedWordToken[] = [];
  let currentSegs: Array<{ text: string; code: string | null }> = [];

  const flushWord = () => {
    if (currentSegs.length === 0) return;
    const rawJoined = currentSegs.map((s) => s.text).join('');
    const cleanWord = rawJoined
      .replace(/[\u06D6-\u06DC\u06DF-\u06E8\u06EA-\u06ED]/g, '')
      .trim();
    if (rawJoined.trim().length > 0) {
      words.push({
        wordIdx: words.length,
        cleanWord: cleanWord || rawJoined.trim(),
        segments: currentSegs,
      });
    }
    currentSegs = [];
  };

  for (const seg of rawSegments) {
    const pieces = seg.text.split(/(\s+)/);
    for (const piece of pieces) {
      if (!piece) continue;
      if (/^\s+$/.test(piece)) {
        flushWord();
      } else {
        currentSegs.push({ text: piece, code: seg.code });
      }
    }
  }
  flushWord();
  return words;
}

function TajweedSpanText({
  ayahNumber,
  textTajweed,
  textClean,
  colorEnabled,
  nightMode,
  activeWordRange,
  loadingPhraseKey,
  playingPhraseKey,
  onWordTap,
}: {
  ayahNumber: number;
  textTajweed: string;
  textClean: string;
  colorEnabled: boolean;
  nightMode: boolean;
  activeWordRange?: { startIdx: number; endIdx: number } | null;
  loadingPhraseKey?: string | null;
  playingPhraseKey?: string | null;
  onWordTap?: (wordText: string, wordIdx: number) => void;
}) {
  const wordTokens = useMemo(
    () => buildTajweedWordTokens(textTajweed, textClean, colorEnabled),
    [colorEnabled, textClean, textTajweed]
  );

  return (
    <span>
      {wordTokens.map((token, idx) => {
        const wKey = `ayah:${ayahNumber}:w:${token.wordIdx}`;
        const inRange =
          activeWordRange &&
          token.wordIdx >= activeWordRange.startIdx &&
          token.wordIdx <= activeWordRange.endIdx;
        const isPlayingWord = playingPhraseKey === wKey;
        const isLoadingWord = loadingPhraseKey === wKey;

        return (
          <React.Fragment key={token.wordIdx}>
            {idx > 0 && ' '}
            <span
              role="button"
              tabIndex={0}
              onClick={(e) => {
                e.stopPropagation();
                onWordTap?.(token.cleanWord, token.wordIdx);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  e.stopPropagation();
                  onWordTap?.(token.cleanWord, token.wordIdx);
                }
              }}
              title={token.cleanWord}
              className={cn(
                'inline-block cursor-pointer rounded-lg px-0.5 transition-colors',
                isPlayingWord || inRange
                  ? nightMode
                    ? 'bg-sky-500/30 ring-1 ring-sky-400'
                    : 'bg-sky-100 ring-1 ring-[#0284C7]'
                  : isLoadingWord
                    ? 'bg-amber-100/70 ring-1 ring-amber-400'
                    : nightMode
                      ? 'hover:bg-white/10'
                      : 'hover:bg-sky-50'
              )}
            >
              {token.segments.map((seg, sIdx) => {
                const rule = colorEnabled && seg.code ? TAJWEED_RULES[seg.code] : undefined;
                if (!rule) return <span key={sIdx}>{seg.text}</span>;
                return (
                  <span
                    key={sIdx}
                    style={{ color: nightMode ? rule.darkColor : rule.color }}
                    title={`${rule.label_ar} · ${rule.label_am} · ${rule.label_en}`}
                  >
                    {seg.text}
                  </span>
                );
              })}
            </span>
          </React.Fragment>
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

  // Metadata & Page State (hydrated immediately from local/session cache for 0ms open)
  const [reciters, setReciters] = useState<QuranReciter[]>(FALLBACK_RECITERS);
  const [meta, setMeta] = useState<QuranMetaPayload | null>(() => {
    try {
      const raw = window.localStorage.getItem('alfalah_quran_meta_v1');
      if (raw) {
        const parsed = JSON.parse(raw) as QuranMetaPayload;
        if (Array.isArray(parsed.surahs) && Array.isArray(parsed.juzPages)) return parsed;
      }
    } catch {
      // ignore
    }
    return null;
  });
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
  const [pageData, setPageData] = useState<QuranPagePayload | null>(() => {
    try {
      const saved = window.localStorage.getItem(LOCAL_BOOKMARK_KEY);
      const initPage = saved ? (JSON.parse(saved) as Partial<QuranBookmark>).page_number || 1 : 1;
      const rawPage = window.sessionStorage.getItem(`alfalah_quran_page_v1_${initPage}`);
      return rawPage ? (JSON.parse(rawPage) as QuranPagePayload) : null;
    } catch {
      return null;
    }
  });
  const [pageLoading, setPageLoading] = useState(() => !pageData);
  const [pageError, setPageError] = useState('');

  // Visual Mushaf Settings
  const [paperTheme, setPaperTheme] = useState<'parchment' | 'white' | 'night'>('parchment');
  const [colorTajweed, setColorTajweed] = useState(true);
  const [translationMode, setTranslationMode] = useState<'am' | 'en' | 'off'>(
    lang === 'en' ? 'en' : lang === 'ar' ? 'off' : 'am'
  );
  const [fontSizePx, setFontSizePx] = useState(30);
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false);
  const [mobileScheduleOpen, setMobileScheduleOpen] = useState(false);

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
  const [celebrationBurstId, setCelebrationBurstId] = useState(0);
  const [selectedPhraseDrill, setSelectedPhraseDrill] = useState<{
    ayahNumber: number;
    startIdx: number;
    endIdx: number;
    text: string;
    practiceActive: boolean;
  } | null>(null);
  const [loadingPhraseKey, setLoadingPhraseKey] = useState<string | null>(null);
  const [playingPhraseKey, setPlayingPhraseKey] = useState<string | null>(null);
  const [stopAlert, setStopAlert] = useState<{
    kind: 'tajweed' | 'ayah_skipped' | 'over3' | 'retry';
    attemptNum?: number;
    title: string;
    detail: string;
    expectedAyahText?: string;
    skippedPhrase?: string | null;
    rules?: string[];
    skippedAyahNumbers?: number[];
    jumpedToAyahNumber?: number | null;
  } | null>(null);
  const [aiCoachFeedback, setAiCoachFeedback] = useState('');
  const [micLevel, setMicLevel] = useState(0);
  const speechRecRef = useRef<BrowserSpeechRecognition | null>(null);
  const mediaRecRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const headerChunkRef = useRef<Blob | null>(null);
  const lastSpokenErrSigRef = useRef('');
  const lastCompletedToastAyahRef = useRef<number | null>(null);
  const liveUiIdxRef = useRef(0);
  const listeningActiveRef = useRef(false);
  const monitorTimerRef = useRef<number | null>(null);
  const vadTimerRef = useRef<number | null>(null);
  const vadAnalyserRef = useRef<{ ctx: AudioContext; source: MediaStreamAudioSourceNode } | null>(null);
  const pcmCaptureRef = useRef<PcmWavCapture | null>(null);
  const speechDetectedAtRef = useRef(0);
  const lastSoundAtRef = useRef(0);
  const lastCheckedSoundAtRef = useRef(0);
  const lastCheckedSamplesRef = useRef(0);
  const speechRecRestartTimerRef = useRef<number | null>(null);
  const coachSafetyTimerRef = useRef<number | null>(null);
  const liveCheckInFlightRef = useRef(false);
  const lastMonitorChunkCountRef = useRef(0);
  const mistakeRetryCountRef = useRef(0);
  const coachAudioRef = useRef<HTMLAudioElement | null>(null);
  const coachSpeechSeqRef = useRef(0);
  const coachPresetCacheRef = useRef<Map<string, string>>(new Map());
  const coachPresetWarmingRef = useRef<Set<string>>(new Set());
  const dynamicCoachTtsCacheRef = useRef<Map<string, string>>(new Map());
  const phraseAudioCacheRef = useRef<Map<string, string>>(new Map());
  const autoPracticeRef = useRef(false);
  const autoResumeTimerRef = useRef<number | null>(null);
  const recitationWsRef = useRef<WebSocket | null>(null);
  const wsTranscriptRef = useRef('');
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
          const nextMeta = { surahs: res.surahs, juzPages: res.juzPages };
          setMeta(nextMeta);
          try {
            window.localStorage.setItem('alfalah_quran_meta_v1', JSON.stringify(nextMeta));
          } catch {
            // ignore
          }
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

    const schedTimer = window.setTimeout(() => {
      if (!active) return;
      apiFetch<{ schedules: QuranStudentSchedule[] }>('/api/quran/schedules')
        .then((res) => {
          if (active && Array.isArray(res.schedules)) {
            setSchedules(res.schedules);
          }
        })
        .catch(() => {});
    }, 800);

    return () => {
      active = false;
      window.clearTimeout(schedTimer);
    };
  }, [learnerKey]);

  // Fetch selected Mushaf page (1..604) with instant cache hydration
  useEffect(() => {
    let active = true;
    let hadCached = false;
    try {
      const cachedRaw = window.sessionStorage.getItem(`alfalah_quran_page_v1_${currentPageNum}`);
      if (cachedRaw) {
        const cached = JSON.parse(cachedRaw) as QuranPagePayload;
        if (cached && Array.isArray(cached.ayahs) && cached.ayahs.length > 0) {
          hadCached = true;
          setPageData(cached);
          setPageLoading(false);
          setSelectedAyahNumber((prev) =>
            cached.ayahs.some((a) => a.number === prev) ? prev : cached.ayahs[0].number
          );
        }
      }
    } catch {
      // ignore
    }
    if (!hadCached) setPageLoading(true);
    setPageError('');
    apiFetch<QuranPagePayload>(`/api/quran/page/${currentPageNum}`)
      .then((data) => {
        if (!active) return;
        setPageData(data);
        setPageLoading(false);
        try {
          window.sessionStorage.setItem(`alfalah_quran_page_v1_${currentPageNum}`, JSON.stringify(data));
        } catch {
          // ignore
        }
        if (data.ayahs.length > 0) {
          setSelectedAyahNumber((prev) =>
            data.ayahs.some((a) => a.number === prev) ? prev : data.ayahs[0].number
          );
        }
      })
      .catch((err) => {
        if (!active || hadCached) return;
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
  const activeAyahRef = useRef<QuranAyahItem | null>(activeAyah);
  activeAyahRef.current = activeAyah;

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

  const qariPrefetchUrlsRef = useRef<Set<string>>(new Set());
  const qariPrefetchElsRef = useRef<HTMLAudioElement[]>([]);

  const preloadAyahAudioUrls = useCallback((urls: string[]) => {
    if (typeof window === 'undefined') return;
    for (const url of urls) {
      if (!url || qariPrefetchUrlsRef.current.has(url)) continue;
      qariPrefetchUrlsRef.current.add(url);
      if (qariPrefetchUrlsRef.current.size > 48) {
        const first = qariPrefetchUrlsRef.current.values().next().value;
        if (first) qariPrefetchUrlsRef.current.delete(first);
      }
      try {
        const el = new Audio();
        el.preload = 'auto';
        el.src = url;
        el.load();
        qariPrefetchElsRef.current.push(el);
        if (qariPrefetchElsRef.current.length > 6) {
          const old = qariPrefetchElsRef.current.shift();
          if (old) old.src = '';
        }
      } catch {
        // ignore prefetch failure
      }
    }
  }, []);

  useEffect(() => {
    if (!pageData?.ayahs?.length || !activeAyah) return;
    const idx = pageData.ayahs.findIndex((a) => a.number === activeAyah.number);
    const slice = idx >= 0 ? pageData.ayahs.slice(idx, idx + 3) : pageData.ayahs.slice(0, 3);
    preloadAyahAudioUrls(
      slice.map((a) => buildAyahAudioUrl(selectedReciter.id, selectedReciter.bitrate, a.number))
    );
  }, [activeAyah, pageData?.ayahs, preloadAyahAudioUrls, selectedReciter.bitrate, selectedReciter.id]);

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
      audio.preload = 'auto';
      audio.src = url;
      audio.playbackRate = playbackStateRef.current.playbackSpeed;
      setSelectedAyahNumber(globalAyah);
      setCurrentRepeatDone(repNum);
      setIsPlaying(true);

      // Prefetch upcoming Ayah right away so transitions have zero buffering pause
      const curList = playbackStateRef.current.ayahs;
      const curIdx = curList.findIndex((a) => a.number === globalAyah);
      if (curIdx >= 0 && curIdx + 1 < curList.length) {
        preloadAyahAudioUrls([buildAyahAudioUrl(rec.id, rec.bitrate, curList[curIdx + 1].number)]);
      }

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
    [preloadAyahAudioUrls, reciters, selectedReciter]
  );

  const stopCoachSpeech = useCallback(() => {
    coachSpeechSeqRef.current += 1;
    if (autoResumeTimerRef.current !== null) {
      window.clearTimeout(autoResumeTimerRef.current);
      autoResumeTimerRef.current = null;
    }
    if (coachSafetyTimerRef.current !== null) {
      window.clearTimeout(coachSafetyTimerRef.current);
      coachSafetyTimerRef.current = null;
    }
    if (coachAudioRef.current) {
      coachAudioRef.current.pause();
      coachAudioRef.current.onended = null;
      coachAudioRef.current.onerror = null;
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
    if (vadTimerRef.current !== null) {
      window.clearInterval(vadTimerRef.current);
      vadTimerRef.current = null;
    }
    if (speechRecRestartTimerRef.current !== null) {
      window.clearTimeout(speechRecRestartTimerRef.current);
      speechRecRestartTimerRef.current = null;
    }
    if (pcmCaptureRef.current) {
      pcmCaptureRef.current.dispose();
      pcmCaptureRef.current = null;
    }
    if (vadAnalyserRef.current) {
      try {
        vadAnalyserRef.current.source.disconnect();
        void vadAnalyserRef.current.ctx.close().catch(() => {});
      } catch {
        // ignore
      }
      vadAnalyserRef.current = null;
    }
    if (recitationWsRef.current) {
      try {
        if (
          recitationWsRef.current.readyState === WebSocket.OPEN ||
          recitationWsRef.current.readyState === WebSocket.CONNECTING
        ) {
          recitationWsRef.current.close();
        }
      } catch {
        // ignore
      }
      recitationWsRef.current = null;
    }
    wsTranscriptRef.current = '';
    liveCheckInFlightRef.current = false;
    lastMonitorChunkCountRef.current = 0;
    speechDetectedAtRef.current = 0;
    lastSoundAtRef.current = 0;
    lastCheckedSoundAtRef.current = 0;
    lastCheckedSamplesRef.current = 0;
    setMicLevel(0);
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
    const silent = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
    const unlockEl = (el: HTMLAudioElement | null, assign: (a: HTMLAudioElement) => void) => {
      const audio = el ?? new Audio();
      assign(audio);
      if (audio.src && !audio.paused) return;
      try {
        audio.muted = false;
        audio.volume = 1;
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
    };
    unlockEl(coachAudioRef.current, (a) => {
      coachAudioRef.current = a;
    });
    unlockEl(audioRef.current, (a) => {
      audioRef.current = a;
    });
  }, []);

  const openQuranAudioBrowserCache = useCallback(async (): Promise<Cache | null> => {
    if (typeof window === 'undefined' || !('caches' in window)) return null;
    try {
      return await window.caches.open('alfalah-quran-audio-v1');
    } catch {
      return null;
    }
  }, []);

  const warmCoachPresets = useCallback(
    async (targetLang: 'am' | 'ar' | 'en', isCancelled?: () => boolean) => {
      const kinds = [
        'retry_please',
        'start_practice',
        'listen_correct',
        'completed_next',
        'tajweed',
        'ayah_skipped',
      ] as const;
      const browserCache = await openQuranAudioBrowserCache();
      let idx = 0;
      const worker = async () => {
        while (idx < kinds.length) {
          if (isCancelled?.()) return;
          const kind = kinds[idx++];
          const key = `${targetLang}:${kind}:v6`;
          if (coachPresetCacheRef.current.has(key) || coachPresetWarmingRef.current.has(key)) continue;
          coachPresetWarmingRef.current.add(key);
          const clipUrl = `/api/quran/coach-clip?kind=${encodeURIComponent(kind)}&lang=${encodeURIComponent(targetLang)}&voice=Charon&v=6`;
          try {
            if (browserCache) {
              const hit = await browserCache.match(clipUrl);
              if (hit) {
                const blob = await hit.blob();
                if (blob.size > 44) {
                  coachPresetCacheRef.current.set(key, URL.createObjectURL(blob));
                  continue;
                }
              }
            }
            const resp = await fetch(clipUrl);
            if (resp.ok && !isCancelled?.()) {
              const blob = await resp.blob();
              if (blob.size > 44) {
                if (browserCache) {
                  void browserCache
                    .put(
                      clipUrl,
                      new Response(blob.slice(0), {
                        status: 200,
                        headers: { 'Content-Type': blob.type || 'audio/wav' },
                      })
                    )
                    .catch(() => {});
                }
                coachPresetCacheRef.current.set(key, URL.createObjectURL(blob));
              }
            }
          } catch {
            // retry on demand later
          } finally {
            coachPresetWarmingRef.current.delete(key);
          }
        }
      };
      await Promise.all([worker(), worker()]);
    },
    [openQuranAudioBrowserCache]
  );

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (!cancelled) void warmCoachPresets(lang, () => cancelled);
    }, 1100);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [lang, warmCoachPresets]);

  // Play cached preset clip cleanly (retry_please / listen_correct / start_practice / completed_next)
  const playCachedCoachClip = useCallback(
    async (
      kind: 'retry_please' | 'listen_correct' | 'start_practice' | 'completed_next' | 'tajweed' | 'ayah_skipped',
      targetLang: 'am' | 'ar' | 'en',
      fallbackText: string,
      onFinished?: () => void
    ) => {
      const mySeq = coachSpeechSeqRef.current;
      let settled = false;
      const doneSafely = () => {
        if (settled) return;
        settled = true;
        if (coachSafetyTimerRef.current !== null) {
          window.clearTimeout(coachSafetyTimerRef.current);
          coachSafetyTimerRef.current = null;
        }
        if (coachSpeechSeqRef.current === mySeq) {
          onFinished?.();
        }
      };

      const armSafety = (ms = 7500) => {
        if (coachSafetyTimerRef.current !== null) {
          window.clearTimeout(coachSafetyTimerRef.current);
        }
        coachSafetyTimerRef.current = window.setTimeout(doneSafely, ms);
      };

      const key = `${targetLang}:${kind}:v6`;
      let clipSrc = coachPresetCacheRef.current.get(key) ?? '';
      if (!clipSrc) {
        try {
          const resp = await fetch(
            `/api/quran/coach-clip?kind=${encodeURIComponent(kind)}&lang=${encodeURIComponent(targetLang)}&voice=Charon&v=6`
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
        armSafety(7500);
        const audio = coachAudioRef.current ?? new Audio();
        coachAudioRef.current = audio;
        audio.pause();
        audio.src = clipSrc;
        audio.playbackRate = 1.02;
        audio.onended = doneSafely;
        audio.onerror = () => speakBrowserFallback(fallbackText, targetLang, doneSafely);
        audio.play().catch(() => {
          if (coachSpeechSeqRef.current === mySeq) {
            speakBrowserFallback(fallbackText, targetLang, doneSafely);
          }
        });
        return;
      }

      try {
        const ttsPromise = apiFetch<{ audioBase64?: string; mimeType?: string }>('/api/quran/coach-tts', {
          method: 'POST',
          body: JSON.stringify({ text: fallbackText, lang: targetLang, voice: 'Charon' }),
        });
        const res = await Promise.race([
          ttsPromise,
          new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 6000)),
        ]);
        if (coachSpeechSeqRef.current !== mySeq) return;
        if (res?.audioBase64) {
          armSafety(7500);
          const audio = coachAudioRef.current ?? new Audio();
          coachAudioRef.current = audio;
          audio.pause();
          audio.src = `data:${res.mimeType || 'audio/wav'};base64,${res.audioBase64}`;
          audio.onended = doneSafely;
          audio.onerror = () => speakBrowserFallback(fallbackText, targetLang, doneSafely);
          await audio.play().catch(() => speakBrowserFallback(fallbackText, targetLang, doneSafely));
          return;
        }
      } catch {
        // fallback below
      }
      if (coachSpeechSeqRef.current === mySeq) {
        armSafety(5500);
        speakBrowserFallback(fallbackText, targetLang, doneSafely);
      }
    },
    []
  );

  // Speak custom, warm "how to fix" guidance via cached Gemini TTS with graceful preset/browser fallback
  const playCoachGuidanceVoice = useCallback(
    async (
      spokenText: string,
      targetLang: 'am' | 'ar' | 'en',
      onFinished?: () => void,
      fallbackKind: 'retry_please' | 'tajweed' | 'ayah_skipped' = 'retry_please'
    ) => {
      const clean = spokenText.trim();
      if (!clean) {
        await playCachedCoachClip(fallbackKind, targetLang, spokenText, onFinished);
        return;
      }
      const mySeq = coachSpeechSeqRef.current;
      let settled = false;
      const doneSafely = () => {
        if (settled) return;
        settled = true;
        if (coachSafetyTimerRef.current !== null) {
          window.clearTimeout(coachSafetyTimerRef.current);
          coachSafetyTimerRef.current = null;
        }
        if (coachSpeechSeqRef.current === mySeq) {
          onFinished?.();
        }
      };

      const cacheKey = `${targetLang}|${clean}`;
      let src = dynamicCoachTtsCacheRef.current.get(cacheKey) ?? '';

      if (!src) {
        try {
          const ttsPromise = apiFetch<{ audioBase64?: string; mimeType?: string }>('/api/quran/coach-tts', {
            method: 'POST',
            body: JSON.stringify({ text: clean.slice(0, 400), lang: targetLang, voice: 'Charon' }),
          });
          const res = await Promise.race([
            ttsPromise,
            new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 3500)),
          ]);
          if (coachSpeechSeqRef.current !== mySeq) return;
          if (res?.audioBase64) {
            src = `data:${res.mimeType || 'audio/wav'};base64,${res.audioBase64}`;
            if (dynamicCoachTtsCacheRef.current.size > 60) {
              const oldest = dynamicCoachTtsCacheRef.current.keys().next().value;
              if (oldest) dynamicCoachTtsCacheRef.current.delete(oldest);
            }
            dynamicCoachTtsCacheRef.current.set(cacheKey, src);
          }
        } catch {
          // fall back cleanly below
        }
      }

      if (coachSpeechSeqRef.current !== mySeq) return;

      if (src) {
        if (coachSafetyTimerRef.current !== null) {
          window.clearTimeout(coachSafetyTimerRef.current);
        }
        coachSafetyTimerRef.current = window.setTimeout(doneSafely, 9000);
        const audio = coachAudioRef.current ?? new Audio();
        coachAudioRef.current = audio;
        audio.pause();
        audio.src = src;
        audio.playbackRate = 1.0;
        audio.onended = doneSafely;
        audio.onerror = () => speakBrowserFallback(clean, targetLang, doneSafely);
        audio.play().catch(() => {
          if (coachSpeechSeqRef.current === mySeq) {
            speakBrowserFallback(clean, targetLang, doneSafely);
          }
        });
        return;
      }

      await playCachedCoachClip(fallbackKind, targetLang, clean, doneSafely);
    },
    [playCachedCoachClip]
  );

  // Play crisp single Arabic word or phrase (e.g. "قَالَ" or "ٱلْحَمْدُ") via cached /api/quran/phrase-audio
  const playArabicPhrase = useCallback(
    async (arabicText: string, highlightKey?: string, onFinished?: () => void) => {
      const clean = arabicText
        .replace(/[\u06D6-\u06DC\u06DF-\u06E8\u06EA-\u06ED]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (!clean) {
        onFinished?.();
        return;
      }
      stopCoachSpeech();
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
        setIsPlaying(false);
      }
      const mySeq = coachSpeechSeqRef.current;
      const cacheKey = `Charon|${clean}`;
      let src = phraseAudioCacheRef.current.get(cacheKey) ?? '';

      if (!src && highlightKey) {
        setLoadingPhraseKey(highlightKey);
        setPlayingPhraseKey(null);
      }

      const doneSafely = () => {
        setLoadingPhraseKey(null);
        setPlayingPhraseKey(null);
        if (coachSpeechSeqRef.current === mySeq) {
          onFinished?.();
        }
      };

      if (!src) {
        const phraseUrl = `/api/quran/phrase-audio?text=${encodeURIComponent(clean)}&voice=Charon`;
        const browserCache = await openQuranAudioBrowserCache();
        if (browserCache) {
          try {
            const hit = await browserCache.match(phraseUrl);
            if (hit) {
              const blob = await hit.blob();
              if (blob.size > 44) {
                src = URL.createObjectURL(blob);
                phraseAudioCacheRef.current.set(cacheKey, src);
              }
            }
          } catch {
            // proceed to network
          }
        }
        if (!src) {
          try {
            const resp = await fetch(phraseUrl);
            if (resp.ok) {
              const blob = await resp.blob();
              if (blob.size > 44) {
                if (browserCache) {
                  void browserCache
                    .put(
                      phraseUrl,
                      new Response(blob.slice(0), {
                        status: 200,
                        headers: { 'Content-Type': blob.type || 'audio/wav' },
                      })
                    )
                    .catch(() => {});
                }
                src = URL.createObjectURL(blob);
                phraseAudioCacheRef.current.set(cacheKey, src);
              }
            }
          } catch {
            // fallback below
          }
        }
      }

      if (coachSpeechSeqRef.current !== mySeq) {
        setLoadingPhraseKey(null);
        return;
      }
      setLoadingPhraseKey(null);

      if (src) {
        if (highlightKey) setPlayingPhraseKey(highlightKey);
        const audio = coachAudioRef.current ?? new Audio();
        coachAudioRef.current = audio;
        audio.pause();
        audio.src = src;
        audio.playbackRate = 1.0;
        audio.onended = doneSafely;
        audio.onerror = () => speakBrowserFallback(clean, 'ar', doneSafely);
        audio.play().catch(() => {
          if (coachSpeechSeqRef.current === mySeq) {
            speakBrowserFallback(clean, 'ar', doneSafely);
          }
        });
        return;
      }

      if (highlightKey) setPlayingPhraseKey(highlightKey);
      speakBrowserFallback(clean, 'ar', doneSafely);
    },
    [openQuranAudioBrowserCache, stopCoachSpeech]
  );

  // Quietly prewarm clickable words of the active Ayah so word/phrase taps play instantly
  useEffect(() => {
    const rawText = activeAyah?.textClean?.trim();
    if (!rawText) return;
    let cancelled = false;
    const words = Array.from(
      new Set(
        rawText
          .split(/\s+/)
          .map((w) => w.replace(/[\u06D6-\u06DC\u06DF-\u06E8\u06EA-\u06ED]/g, '').trim())
          .filter(Boolean)
      )
    ).slice(0, 10);
    if (words.length === 0) return;

    const warmWords = async () => {
      const browserCache = await openQuranAudioBrowserCache();
      let idx = 0;
      const worker = async () => {
        while (!cancelled && idx < words.length) {
          const clean = words[idx];
          idx += 1;
          const cacheKey = `Charon|${clean}`;
          if (phraseAudioCacheRef.current.has(cacheKey)) continue;
          const exactUrl = `/api/quran/phrase-audio?text=${encodeURIComponent(clean)}&voice=Charon`;
          const prewarmUrl = `${exactUrl}&prewarm=1`;
          try {
            if (browserCache) {
              const hit = await browserCache.match(exactUrl);
              if (hit) {
                const blob = await hit.blob();
                if (blob.size > 44) {
                  phraseAudioCacheRef.current.set(cacheKey, URL.createObjectURL(blob));
                  continue;
                }
              }
            }
            const resp = await fetch(prewarmUrl);
            if (resp.ok && !cancelled) {
              const blob = await resp.blob();
              if (blob.size > 44) {
                if (browserCache) {
                  void browserCache
                    .put(
                      exactUrl,
                      new Response(blob.slice(0), {
                        status: 200,
                        headers: { 'Content-Type': blob.type || 'audio/wav' },
                      })
                    )
                    .catch(() => {});
                }
                phraseAudioCacheRef.current.set(cacheKey, URL.createObjectURL(blob));
              }
            }
          } catch {
            // ignore background prewarm miss
          }
        }
      };
      await Promise.all([worker(), worker(), worker()]);
    };
    const timer = window.setTimeout(() => {
      void warmWords();
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activeAyah?.number, activeAyah?.textClean, openQuranAudioBrowserCache]);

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
      let qariWatchdog: number | null = null;
      const doneSafely = () => {
        if (settled) return;
        settled = true;
        if (qariWatchdog !== null) {
          window.clearTimeout(qariWatchdog);
          qariWatchdog = null;
        }
        setIsPlaying(false);
        if (coachSpeechSeqRef.current === mySeq) {
          onFinished?.();
        }
      };
      qariWatchdog = window.setTimeout(doneSafely, 24_000);
      const rec = selectedReciter;
      const audio = audioRef.current ?? new Audio();
      audioRef.current = audio;
      audio.pause();
      audio.preload = 'auto';
      audio.src = buildAyahAudioUrl(rec.id, rec.bitrate, targetGlobalAyah);
      audio.playbackRate = 1.0;
      audio.onloadedmetadata = () => {
        if (settled || !Number.isFinite(audio.duration) || audio.duration <= 0) return;
        if (qariWatchdog !== null) window.clearTimeout(qariWatchdog);
        qariWatchdog = window.setTimeout(
          doneSafely,
          Math.min(45_000, Math.max(8_000, audio.duration * 1000 + 2000))
        );
      };
      audio.onended = doneSafely;
      audio.onerror = doneSafely;
      setIsPlaying(true);
      audio.play().catch(doneSafely);
    },
    [activeAyah?.number, selectedReciter, stopCoachSpeech]
  );

  // Full guided Qari sequence: "እባክዎ ትክክለኛውን ንባብ ያድምጡ" -> Qari (or Phrase) -> "እባክዎ ልምምድ ይጀምሩ"
  const playGuidedQariWithPracticePrompt = useCallback(
    async (opts?: {
      targetLang?: 'am' | 'ar' | 'en';
      overrideGlobalAyah?: number;
      phraseText?: string;
      onAllFinished?: () => void;
    }) => {
      stopCoachSpeech();
      const targetLang = opts?.targetLang ?? langRef.current;
      const mySeq = coachSpeechSeqRef.current;

      const listenPrompt =
        targetLang === 'ar'
          ? 'من فضلك استمع إلى التلاوة الصحيحة.'
          : targetLang === 'en'
            ? 'Please listen to the correct recitation.'
            : 'እባክዎ ትክክለኛውን ንባብ ያድምጡ።';
      const startPrompt =
        targetLang === 'ar'
          ? 'من فضلك ابدأ التدريب.'
          : targetLang === 'en'
            ? 'Please start practicing.'
            : 'እባክዎ ልምምድ ይጀምሩ።';

      const playStartPromptStep = () => {
        if (coachSpeechSeqRef.current !== mySeq) return;
        setAiCoachFeedback(startPrompt);
        void playCachedCoachClip('start_practice', targetLang, startPrompt, opts?.onAllFinished);
      };

      const playModelStep = () => {
        if (coachSpeechSeqRef.current !== mySeq) return;
        if (opts?.phraseText) {
          void playArabicPhrase(opts.phraseText, undefined, playStartPromptStep);
        } else {
          playActiveQariCorrection(opts?.overrideGlobalAyah, playStartPromptStep);
        }
      };

      setAiCoachFeedback(listenPrompt);
      await playCachedCoachClip('listen_correct', targetLang, listenPrompt, playModelStep);
    },
    [playActiveQariCorrection, playArabicPhrase, playCachedCoachClip, stopCoachSpeech]
  );

  // Play cached "በሚገባ ልምምድዎን ጨርሰዋል! ወደ ቀጣዩ ይሸጋገሩ፣ ቀጣዩን ይለማመዱ።" praise clip & invoke callback
  const playCompletedNextClip = useCallback(
    async (targetLang: 'am' | 'ar' | 'en', fallbackMsg: string, onFinished?: () => void) => {
      stopCoachSpeech();
      await playCachedCoachClip('completed_next', targetLang, fallbackMsg, onFinished);
    },
    [playCachedCoachClip, stopCoachSpeech]
  );

  // Unified 3-Attempt Guided Correction:
  // Attempts 1, 2, 3 -> pause mic cleanly, say "እባክዎ ደግመው በትክክል ያንብቡ", and auto-resume listening for 3 retries.
  // After 3 failed attempts (> 3) -> say "እባክዎ ትክክለኛውን ንባብ ያድምጡ" -> Qari recites -> say "እባክዎ ልምምድ ይጀምሩ" -> reset & auto-resume mic!
  const triggerImmediateStop = useCallback(
    (opts: {
      kind: 'tajweed' | 'ayah_skipped' | 'over3' | 'word';
      reasonWord?: string;
      rules?: string[];
      skippedAyahNumbers?: number[];
      jumpedToAyahNumber?: number | null;
      skippedPhrase?: string | null;
      detailOverride?: string;
      overrideTargetAyahNumber?: number;
      forceQariNow?: boolean;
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

      const attempt = opts.forceQariNow ? 4 : mistakeRetryCountRef.current + 1;
      mistakeRetryCountRef.current = attempt;
      setMistakeCount(Math.min(3, attempt));

      playTirrAlertSound();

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

      const activePhraseOverride =
        selectedPhraseDrill &&
        selectedPhraseDrill.practiceActive &&
        selectedPhraseDrill.ayahNumber === (targetAyah?.number ?? activeAyah?.number)
          ? selectedPhraseDrill.text
          : undefined;

      const targetAyahNum = targetAyah?.numberInSurah ?? activeAyah?.numberInSurah ?? 1;
      const expectedText = activePhraseOverride || targetAyah?.textClean?.trim() || '';
      const skippedList =
        opts.skippedAyahNumbers && opts.skippedAyahNumbers.length > 0
          ? opts.skippedAyahNumbers
          : [targetAyahNum];
      const skippedPhraseClean = opts.skippedPhrase?.trim() || null;
      const rulesList = opts.rules?.filter(Boolean) ?? [];

      const howToFixGuidance =
        opts.detailOverride?.trim() ||
        buildHowToFixGuidance({
          ruleHint: rulesList[0] || opts.reasonWord || '',
          targetText: skippedPhraseClean || opts.reasonWord || expectedText.split(/\s+/).slice(0, 4).join(' '),
          skipped: opts.kind === 'ayah_skipped',
          lang: activeLang,
        });

      const spokenGuidanceLine =
        activeLang === 'ar'
          ? howToFixGuidance
          : activeLang === 'en'
            ? howToFixGuidance
            : howToFixGuidance;

      // Attempts 1, 2, 3: Speak concise Qira'at-only fix, play model Arabic word, and resume listening quickly
      if (attempt <= 3) {
        setOver3Blocked(false);
        const retryTitle =
          activeLang === 'ar'
            ? `تصحيح التلاوة (${attempt}/3)`
            : activeLang === 'en'
              ? `Correction (${attempt}/3)`
              : `ትክክል አይደለም — ደግመው ይሞክሩ (${attempt}/3)`;

        setStopAlert({
          kind: 'retry',
          attemptNum: attempt,
          title: retryTitle,
          detail: howToFixGuidance,
          expectedAyahText: expectedText || undefined,
          skippedPhrase: skippedPhraseClean,
          rules: rulesList,
          skippedAyahNumbers: opts.kind === 'ayah_skipped' ? skippedList : undefined,
          jumpedToAyahNumber: opts.jumpedToAyahNumber ?? null,
        });
        setAiCoachFeedback(howToFixGuidance);

        const fallbackKind =
          opts.kind === 'ayah_skipped'
            ? 'ayah_skipped'
            : opts.kind === 'tajweed'
              ? 'tajweed'
              : 'retry_please';

        const modelWord =
          opts.kind === 'ayah_skipped'
            ? ''
            : (opts.reasonWord || expectedText.split(/\s+/).filter(Boolean)[0] || '').trim();

        const scheduleResumeAfterCorrection = () => {
          if (!shouldResumeAfter || !autoPracticeRef.current) return;
          if (autoResumeTimerRef.current !== null) {
            window.clearTimeout(autoResumeTimerRef.current);
          }
          autoResumeTimerRef.current = window.setTimeout(() => {
            autoResumeTimerRef.current = null;
            if (autoPracticeRef.current && !listeningActiveRef.current) {
              void startListeningRef.current();
            }
          }, 120);
        };

        window.setTimeout(() => {
          stopCoachSpeech();
          void playCoachGuidanceVoice(
            spokenGuidanceLine,
            activeLang,
            () => {
              if (!shouldResumeAfter || !autoPracticeRef.current) return;
              if (modelWord) {
                void playArabicPhrase(modelWord, undefined, scheduleResumeAfterCorrection);
              } else {
                scheduleResumeAfterCorrection();
              }
            },
            fallbackKind
          );
        }, 90);
        return;
      }

      // Attempt > 3: Calmly play "እባክዎ ትክክለኛውን ንባብ ያድምጡ" -> Qari -> "እባክዎ ልምምድ ይጀምሩ"
      setOver3Blocked(true);
      window.setTimeout(() => playOver3LimitChime(), 110);

      const qariTitle =
        activeLang === 'ar'
          ? 'من فضلك استمع إلى التلاوة الصحيحة بهدوء'
          : activeLang === 'en'
            ? 'Let us listen calmly to the Qari together'
            : 'እባክዎ ትክክለኛውን ንባብ ያድምጡ';

      const detail =
        opts.detailOverride?.trim() ||
        `${howToFixGuidance} — «${expectedText}»`;

      setStopAlert({
        kind: 'over3',
        title: qariTitle,
        detail,
        expectedAyahText: expectedText || undefined,
        skippedPhrase: skippedPhraseClean,
        rules: rulesList,
        skippedAyahNumbers: opts.kind === 'ayah_skipped' ? skippedList : undefined,
        jumpedToAyahNumber: opts.jumpedToAyahNumber ?? null,
      });
      setAiCoachFeedback(detail);

      window.setTimeout(() => {
        void playGuidedQariWithPracticePrompt({
          targetLang: activeLang,
          overrideGlobalAyah: targetAyah?.number,
          phraseText: activePhraseOverride,
          onAllFinished: () => {
            mistakeRetryCountRef.current = 0;
            setMistakeCount(0);
            setUncorrectedStreak(0);
            setOver3Blocked(false);
            setStopAlert(null);
            if (!shouldResumeAfter || !autoPracticeRef.current) return;
            if (autoResumeTimerRef.current !== null) {
              window.clearTimeout(autoResumeTimerRef.current);
            }
            autoResumeTimerRef.current = window.setTimeout(() => {
              autoResumeTimerRef.current = null;
              if (!autoPracticeRef.current || listeningActiveRef.current) return;
              void startListeningRef.current();
            }, 300);
          },
        });
      }, 120);
    },
    [
      activeAyah,
      clearLiveMonitor,
      pageData?.ayahs,
      playArabicPhrase,
      playCoachGuidanceVoice,
      playGuidedQariWithPracticePrompt,
      selectedPhraseDrill,
      stopCoachSpeech,
    ]
  );

  // Trigger Over-3 / Qari intervention directly when requested
  const triggerOver3Intervention = useCallback(
    (reasonWord?: string, overrideTargetAyahNumber?: number) => {
      triggerImmediateStop({
        kind: 'over3',
        reasonWord,
        overrideTargetAyahNumber,
        forceQariNow: true,
      });
    },
    [triggerImmediateStop]
  );

  const registerMistake = useCallback(
    (wordLabel: string, overrideTargetAyahNumber?: number) => {
      setMistakeNotes((prev) => [wordLabel, ...prev].slice(0, 6));
      setUncorrectedStreak((s) => s + 1);
      triggerImmediateStop({
        kind: 'word',
        reasonWord: wordLabel,
        overrideTargetAyahNumber,
      });
    },
    [triggerImmediateStop]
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

  const scheduleActiveResume = useCallback((delayMs = 140) => {
    if (!autoPracticeRef.current || listeningActiveRef.current) return;
    if (autoResumeTimerRef.current !== null) {
      window.clearTimeout(autoResumeTimerRef.current);
    }
    autoResumeTimerRef.current = window.setTimeout(() => {
      autoResumeTimerRef.current = null;
      if (autoPracticeRef.current && !listeningActiveRef.current) {
        void startListeningRef.current();
      }
    }, delayMs);
  }, []);

  const handleMatchedAyahProgress = useCallback(
    (completedAyah: QuranAyahItem, nextAyahOverride?: QuranAyahItem) => {
      if (lastCompletedToastAyahRef.current === completedAyah.number) return;
      lastCompletedToastAyahRef.current = completedAyah.number;

      const shouldResume = autoPracticeRef.current;
      listeningActiveRef.current = false;
      clearLiveMonitor();
      setIsListening(false);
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

      mistakeRetryCountRef.current = 0;
      setMistakeCount(0);
      setUncorrectedStreak(0);
      setOver3Blocked(false);
      setStopAlert(null);
      setCelebrationBurstId((b) => b + 1);

      const phrasePracticeActive =
        selectedPhraseDrill &&
        selectedPhraseDrill.practiceActive &&
        selectedPhraseDrill.ayahNumber === completedAyah.number;

      let nextAyahOnPage = nextAyahOverride;
      if (!phrasePracticeActive && !nextAyahOnPage && pageData?.ayahs) {
        const curIdx = pageData.ayahs.findIndex((a) => a.number === completedAyah.number);
        if (curIdx >= 0) {
          nextAyahOnPage = pageData.ayahs[curIdx + 1];
        }
      }
      if (nextAyahOnPage && !phrasePracticeActive) {
        const nextIdx = pageData?.ayahs.findIndex((a) => a.number === nextAyahOnPage!.number) ?? -1;
        if (nextIdx >= 0) liveUiIdxRef.current = nextIdx;
        activeAyahRef.current = nextAyahOnPage;
        setSelectedAyahNumber(nextAyahOnPage.number);
        setMatchedWordIndices([]);
      }

      const activeL = langRef.current;
      const successMsg =
        activeL === 'ar'
          ? 'صحيح، اقرأ التالي.'
          : activeL === 'en'
            ? 'Correct, read the next one.'
            : 'ትክክል ነው፣ ቀጣዩን ያንብቡ።';
      setAiCoachFeedback(successMsg);
      toast.success(successMsg);
      void playCompletedNextClip(activeL, successMsg, () => {
        if (nextAyahOnPage && !phrasePracticeActive) {
          playActiveQariCorrection(nextAyahOnPage.number, () => {
            if (shouldResume && autoPracticeRef.current) {
              scheduleActiveResume(150);
            } else {
              autoPracticeRef.current = false;
            }
          });
        } else if (phrasePracticeActive && shouldResume && autoPracticeRef.current) {
          scheduleActiveResume(150);
        } else {
          autoPracticeRef.current = false;
        }
      });
    },
    [clearLiveMonitor, pageData?.ayahs, playActiveQariCorrection, playCompletedNextClip, scheduleActiveResume, selectedPhraseDrill, toast]
  );

  // Stop Mic & send audio to Gemini for full AI Tajweed + Skip + Word verification
  const stopListeningAndVerify = useCallback(
    async (verifyWithAi: boolean) => {
      if (!verifyWithAi) {
        autoPracticeRef.current = false;
      }
      const wavSnapshot = verifyWithAi
        ? pcmCaptureRef.current?.exportWavBase64({ maxSeconds: 28, minSeconds: 0.35, minRms: 0.0008 }) ?? null
        : null;

      listeningActiveRef.current = false;
      clearLiveMonitor();
      setIsListening(false);
      try {
        speechRecRef.current?.stop();
      } catch {
        // ignore
      }

      const mr = mediaRecRef.current;
      let fallbackBlob = new Blob();
      if (mr && mr.state !== 'inactive') {
        fallbackBlob = await new Promise((resolve) => {
          mr.onstop = () => {
            const allChunks = headerChunkRef.current
              ? [headerChunkRef.current, ...audioChunksRef.current]
              : audioChunksRef.current;
            const joined = new Blob(allChunks, { type: mr.mimeType || 'audio/webm' });
            mr.stream?.getTracks().forEach((tr) => tr.stop());
            resolve(joined);
          };
          try {
            if (mr.state === 'recording') {
              try {
                mr.requestData();
              } catch {
                // ignore
              }
            }
            mr.stop();
          } catch {
            resolve(new Blob());
          }
        });
      } else {
        mr?.stream?.getTracks().forEach((tr) => tr.stop());
      }

      const currentAyah = activeAyahRef.current ?? activeAyah;
      if (!verifyWithAi || !currentAyah) return;

      let base64 = wavSnapshot?.audioBase64 ?? '';
      let mimeType = wavSnapshot?.mimeType ?? (fallbackBlob.type || 'audio/webm');

      if (!base64) {
        if (fallbackBlob.size < 1600) {
          if (autoPracticeRef.current) {
            scheduleActiveResume(180);
          }
          return;
        }
        base64 = await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onloadend = () => {
            const raw = typeof reader.result === 'string' ? reader.result : '';
            resolve(raw.includes(',') ? raw.split(',')[1] : '');
          };
          reader.readAsDataURL(fallbackBlob);
        });
      }

      if (!base64) {
        if (autoPracticeRef.current) {
          scheduleActiveResume(180);
        }
        return;
      }

      setAiChecking(true);
      try {
        const activeLang = langRef.current;
        const phrasePracticeTarget =
          selectedPhraseDrill &&
          selectedPhraseDrill.practiceActive &&
          selectedPhraseDrill.ayahNumber === currentAyah.number
            ? selectedPhraseDrill.text
            : null;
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
            mimeType,
            expectedArabic: phrasePracticeTarget || currentAyah.textClean,
            expectedTajweed: phrasePracticeTarget ? undefined : currentAyah.textTajweed,
            ayahNumber: currentAyah.numberInSurah,
            followingAyahs: phrasePracticeTarget ? [] : buildFollowingAyahsPayload(),
            lang: activeLang,
          }),
        });

        const activeIdx = pageData?.ayahs.findIndex((a) => a.number === currentAyah.number) ?? -1;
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
          const evalRes = evaluateSpokenAgainstAyah(
            phrasePracticeTarget || currentAyah.textClean,
            result.transcribedArabic
          );
          setMatchedWordIndices(evalRes.matchedIndices);
          if (!phrasePracticeTarget && pageData?.ayahs && activeIdx >= 0) {
            clientSkipDetected = detectSkippedAyahInSpeech(activeIdx, pageData.ayahs, result.transcribedArabic);
          }
        }

        // Never stop or say "didn't hear your voice" on quiet pauses; keep active seamlessly
        if (!result.transcribedArabic?.trim()) {
          if (autoPracticeRef.current) {
            scheduleActiveResume(180);
          }
          return;
        }

        if (result.feedback) {
          setAiCoachFeedback(result.feedback);
        }

        if (!phrasePracticeTarget && (result.ayahSkipped || clientSkipDetected.skipped)) {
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
          !phrasePracticeTarget && pageData?.ayahs && clientSkipDetected.currentAyahIndex > activeIdx
            ? pageData.ayahs[clientSkipDetected.currentAyahIndex]
            : undefined;

        if (result.tajweedViolated) {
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
          setMistakeNotes((prev) => [...result.mistakeWords, ...prev].slice(0, 6));
          triggerImmediateStop({
            kind: 'word',
            reasonWord: result.mistakeWords[0],
            detailOverride: result.feedback,
            overrideTargetAyahNumber: progressedAyahObj?.number,
          });
        } else if (result.matched) {
          const nextAyahOnPage =
            !phrasePracticeTarget && pageData?.ayahs && activeIdx >= 0
              ? pageData.ayahs[
                  clientSkipDetected.currentAyahIndex > activeIdx
                    ? clientSkipDetected.currentAyahIndex
                    : activeIdx + 1
                ]
              : undefined;
          handleMatchedAyahProgress(currentAyah, nextAyahOnPage);
        } else if (autoPracticeRef.current) {
          scheduleActiveResume(200);
        }
      } catch {
        if (autoPracticeRef.current) {
          scheduleActiveResume(280);
        }
      } finally {
        setAiChecking(false);
      }
    },
    [
      activeAyah,
      buildFollowingAyahsPayload,
      clearLiveMonitor,
      handleMatchedAyahProgress,
      pageData?.ayahs,
      scheduleActiveResume,
      selectedPhraseDrill,
      triggerImmediateStop,
    ]
  );

  // Start Mic Listening (Web Speech Arabic real-time skip/word check + fast VAD rolling Gemini monitor)
  const startListening = useCallback(async () => {
    const startAyah = activeAyahRef.current ?? activeAyah;
    if (!startAyah) return;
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
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch {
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
    }

    audioChunksRef.current = [];
    headerChunkRef.current = null;
    speechDetectedAtRef.current = 0;
    lastSoundAtRef.current = 0;
    lastCheckedSoundAtRef.current = 0;
    lastCheckedSamplesRef.current = 0;
    const preferredMime = pickSupportedAudioMimeType();
    let recorderMime = preferredMime || 'audio/webm';
    try {
      let mr: MediaRecorder;
      try {
        mr = new MediaRecorder(
          stream,
          preferredMime
            ? { mimeType: preferredMime, audioBitsPerSecond: 32_000 }
            : { audioBitsPerSecond: 32_000 }
        );
      } catch {
        mr = new MediaRecorder(stream);
      }
      recorderMime = mr.mimeType || preferredMime || 'audio/webm';
      mr.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          if (!headerChunkRef.current) {
            headerChunkRef.current = ev.data;
          } else if (audioChunksRef.current.length < 150) {
            audioChunksRef.current.push(ev.data);
          }
        }
      };
      mr.start(300);
      mediaRecRef.current = mr;
    } catch {
      // ignore if MediaRecorder unsupported; PCM WAV capture handles audio
    }

    const activeIdx = pageData?.ayahs.findIndex((a) => a.number === startAyah.number) ?? -1;
    liveUiIdxRef.current = Math.max(0, activeIdx);
    const activePhrasePractice =
      selectedPhraseDrill &&
      selectedPhraseDrill.practiceActive &&
      selectedPhraseDrill.ayahNumber === startAyah.number
        ? selectedPhraseDrill.text
        : null;
    const followingAyahs = activePhrasePractice ? [] : buildFollowingAyahsPayload();

    // Open real-time Gemini Live transcription WebSocket for instant word-by-word voice sync
    try {
      const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${wsProto}//${window.location.host}/ws/recitation-live`);
      wsTranscriptRef.current = '';
      ws.onmessage = (evt) => {
        if (!listeningActiveRef.current) return;
        try {
          const msg = JSON.parse(String(evt.data)) as { type?: string; text?: string };
          const seg = msg.text?.trim();
          if (!seg) return;
          if (msg.type === 'final') {
            wsTranscriptRef.current = `${wsTranscriptRef.current} ${seg}`.trim();
          }
          const combined =
            msg.type === 'final'
              ? wsTranscriptRef.current
              : `${wsTranscriptRef.current} ${seg}`.trim();
          if (!combined) return;
          setSpokenTranscript(combined);
          const curTarget = activeAyahRef.current ?? startAyah;
          const liveEval = evaluateSpokenAgainstAyah(
            activePhrasePractice || curTarget.textClean,
            combined
          );
          if (liveEval.matchedIndices.length > 0) {
            setMatchedWordIndices(liveEval.matchedIndices);
          }
          if (msg.type === 'final' && !activePhrasePractice && pageData?.ayahs) {
            const baseIdx = pageData.ayahs.findIndex((a) => a.number === curTarget.number);
            if (baseIdx >= 0) {
              const skipCheck = detectSkippedAyahInSpeech(baseIdx, pageData.ayahs, combined);
              if (skipCheck.skipped) {
                triggerImmediateStop({
                  kind: 'ayah_skipped',
                  skippedAyahNumbers: skipCheck.skippedAyahNumbers.length
                    ? skipCheck.skippedAyahNumbers
                    : skipCheck.skippedAyahNumber
                      ? [skipCheck.skippedAyahNumber]
                      : undefined,
                  jumpedToAyahNumber: skipCheck.jumpedToAyahNumber,
                  skippedPhrase: skipCheck.skippedPhrase,
                  overrideTargetAyahNumber: curTarget.number,
                });
              }
            }
          }
        } catch {
          // ignore malformed WS event
        }
      };
      ws.onerror = () => {
        // REST audio monitor & Web Speech API continue seamlessly
      };
      recitationWsRef.current = ws;
    } catch {
      recitationWsRef.current = null;
    }

    // Real-time Web Audio Voice Activity Detection (VAD) + clean 16kHz PCM WAV ring-buffer capture
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        const vadCtx = new AudioCtx();
        if (vadCtx.state === 'suspended') {
          await vadCtx.resume().catch(() => {});
        }
        const source = vadCtx.createMediaStreamSource(stream);
        const analyser = vadCtx.createAnalyser();
        analyser.fftSize = 512;
        source.connect(analyser);
        vadAnalyserRef.current = { ctx: vadCtx, source };
        pcmCaptureRef.current = attachPcmWavCapture(vadCtx, source, {
          onPcmChunk: (pcmBase64) => {
            const ws = recitationWsRef.current;
            if (ws && ws.readyState === WebSocket.OPEN && listeningActiveRef.current) {
              ws.send(JSON.stringify({ audio: pcmBase64 }));
            }
          },
        });
        const samples = new Uint8Array(analyser.fftSize);
        vadTimerRef.current = window.setInterval(() => {
          if (!listeningActiveRef.current) return;
          analyser.getByteTimeDomainData(samples);
          let sumSq = 0;
          for (let i = 0; i < samples.length; i++) {
            const norm = (samples[i] - 128) / 128;
            sumSq += norm * norm;
          }
          const rms = Math.sqrt(sumSq / samples.length);
          const levelPct = Math.min(100, Math.round(rms * 520));
          setMicLevel(levelPct);
          if (rms > 0.0045) {
            const now = Date.now();
            lastSoundAtRef.current = now;
            if (speechDetectedAtRef.current === 0) {
              speechDetectedAtRef.current = now;
            }
          }
        }, 50);
      }
    } catch {
      // ignore VAD unavailable; fallback checks will still run
    }

    listeningActiveRef.current = true;
    autoPracticeRef.current = true;
    setIsListening(true);

    // Fast VAD-triggered rolling Gemini guard: sends clean 16kHz PCM WAV (never truncated WebM slices)
    monitorTimerRef.current = window.setInterval(async () => {
      if (!listeningActiveRef.current || liveCheckInFlightRef.current) return;

      const pcm = pcmCaptureRef.current;
      const chunks = audioChunksRef.current;
      const header = headerChunkRef.current;
      const hasPcm = Boolean(pcm && pcm.hasSamples());
      if (!hasPcm && (!header || chunks.length < 2)) return;

      const now = Date.now();
      const vadRunning = vadAnalyserRef.current !== null;
      const currentTotalSamples = pcm ? pcm.getTotalSamplesRecorded() : 0;
      if (vadRunning) {
        if (lastSoundAtRef.current <= lastCheckedSoundAtRef.current) return;
        if (speechDetectedAtRef.current === 0) {
          speechDetectedAtRef.current = lastSoundAtRef.current;
        }
        const sinceSpeechStart = now - speechDetectedAtRef.current;
        const sinceLastSound = now - lastSoundAtRef.current;
        if (sinceSpeechStart < 300) return;
        // Wait for the speaker to stop/pause (420ms) so we respond immediately at voice end
        // without blocking the lock mid-sentence; fallback check only after 5.5s of continuous recitation.
        if (sinceLastSound < 420 && sinceSpeechStart < 5500) return;
        if (pcm && currentTotalSamples <= lastCheckedSamplesRef.current + 1800) return;
      } else {
        if (chunks.length < 4 || chunks.length === lastMonitorChunkCountRef.current) return;
        lastMonitorChunkCountRef.current = chunks.length;
      }

      let base64 = '';
      let mimeType = recorderMime;

      if (pcm) {
        const wav = pcm.exportWavBase64({ maxSeconds: 28, minSeconds: 0.35, minRms: 0.0008 });
        if (!wav) return;
        base64 = wav.audioBase64;
        mimeType = wav.mimeType;
      } else {
        if (!header || chunks.length < 2) return;
        const snapshotBlob = new Blob([header, ...chunks], { type: recorderMime });
        if (snapshotBlob.size < 2000 || snapshotBlob.size > 6_000_000) return;
        mimeType = snapshotBlob.type || recorderMime;
        base64 = await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onloadend = () => {
            const raw = typeof reader.result === 'string' ? reader.result : '';
            resolve(raw.includes(',') ? raw.split(',')[1] : '');
          };
          reader.readAsDataURL(snapshotBlob);
        });
      }

      if (!base64 || !listeningActiveRef.current) return;

      const expectedAyahNow =
        (!activePhrasePractice && pageData?.ayahs?.[liveUiIdxRef.current]) ||
        activeAyahRef.current ||
        startAyah;
      const curIdxNow = pageData?.ayahs.findIndex((a) => a.number === expectedAyahNow.number) ?? activeIdx;

      const checkSoundMark = lastSoundAtRef.current;
      const checkSampleMark = currentTotalSamples;
      liveCheckInFlightRef.current = true;
      try {
        const res = await apiFetch<{
          matched: boolean;
          hasMistake: boolean;
          tajweedViolated?: boolean;
          violatedTajweedRules?: string[];
          ayahSkipped?: boolean;
          skippedAyahNumbers?: number[];
          jumpedToAyahNumber?: number | null;
          transcribedArabic: string;
          mistakeCountEstimate?: number;
          mistakeWords?: string[];
          feedback: string;
        }>('/api/quran/check-recitation', {
          method: 'POST',
          body: JSON.stringify({
            audioBase64: base64,
            mimeType,
            expectedArabic: activePhrasePractice || expectedAyahNow.textClean,
            expectedTajweed: activePhrasePractice ? undefined : expectedAyahNow.textTajweed,
            ayahNumber: expectedAyahNow.numberInSurah,
            followingAyahs: activePhrasePractice
              ? followingAyahs
              : pageData?.ayahs
                  ?.slice(Math.max(0, curIdxNow) + 1, Math.max(0, curIdxNow) + 21)
                  .map((a) => ({ numberInSurah: a.numberInSurah, textClean: a.textClean })) ?? followingAyahs,
            isInProgress: true,
            lang: langRef.current,
          }),
        });

        if (!listeningActiveRef.current) return;
        lastCheckedSoundAtRef.current = Math.max(lastCheckedSoundAtRef.current, checkSoundMark);
        lastCheckedSamplesRef.current = Math.max(lastCheckedSamplesRef.current, checkSampleMark);
        speechDetectedAtRef.current = lastSoundAtRef.current > checkSoundMark ? Date.now() : 0;

        // Never interrupt or complain on quiet pauses
        if (!res.transcribedArabic || !res.transcribedArabic.trim()) return;

        let clientSkip: {
          skipped: boolean;
          skippedAyahNumber: number | null;
          skippedAyahNumbers: number[];
          jumpedToAyahNumber: number | null;
          skippedPhrase: string | null;
          currentAyahIndex: number;
        } = {
          skipped: false,
          skippedAyahNumber: null,
          skippedAyahNumbers: [],
          jumpedToAyahNumber: null,
          skippedPhrase: null,
          currentAyahIndex: Math.max(0, curIdxNow),
        };
        setSpokenTranscript(res.transcribedArabic);
        const evalRes = evaluateSpokenAgainstAyah(
          activePhrasePractice || expectedAyahNow.textClean,
          res.transcribedArabic
        );
        setMatchedWordIndices(evalRes.matchedIndices);
        if (!activePhrasePractice && pageData?.ayahs && curIdxNow >= 0) {
          clientSkip = detectSkippedAyahInSpeech(curIdxNow, pageData.ayahs, res.transcribedArabic);
        }

        const genuineLiveSkip =
          !activePhrasePractice &&
          (clientSkip.skipped ||
            (res.ayahSkipped &&
              res.jumpedToAyahNumber !== null &&
              res.jumpedToAyahNumber !== undefined &&
              res.jumpedToAyahNumber !== expectedAyahNow.numberInSurah));

        if (genuineLiveSkip) {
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
            overrideTargetAyahNumber: expectedAyahNow.number,
          });
          return;
        }
        if (res.tajweedViolated) {
          if (res.violatedTajweedRules?.length) {
            setMistakeNotes((prev) => [...res.violatedTajweedRules!, ...prev].slice(0, 6));
          }
          triggerImmediateStop({
            kind: 'tajweed',
            rules: res.violatedTajweedRules,
            detailOverride: res.feedback,
            overrideTargetAyahNumber: expectedAyahNow.number,
          });
          return;
        }
        if (res.hasMistake) {
          if (res.mistakeWords?.length) {
            setMistakeNotes((prev) => [...res.mistakeWords!, ...prev].slice(0, 6));
          }
          triggerImmediateStop({
            kind: 'word',
            reasonWord: res.mistakeWords?.[0],
            detailOverride: res.feedback,
            overrideTargetAyahNumber: expectedAyahNow.number,
          });
          return;
        }
        const expectedWordsCount = (activePhrasePractice || expectedAyahNow.textClean)
          .trim()
          .split(/\s+/)
          .filter(Boolean).length;
        const completedAyahOnClient =
          expectedWordsCount <= 1 || evalRes.completedAyah || clientSkip.currentAyahIndex > curIdxNow;
        if (res.matched && !res.hasMistake && !res.tajweedViolated && !res.ayahSkipped && completedAyahOnClient) {
          const nextAyahOnPage =
            !activePhrasePractice && pageData?.ayahs && curIdxNow >= 0
              ? pageData.ayahs[curIdxNow + 1]
              : undefined;
          handleMatchedAyahProgress(expectedAyahNow, nextAyahOnPage);
        }
      } catch {
        // Keep active listening seamlessly on transient errors
      } finally {
        liveCheckInFlightRef.current = false;
      }
    }, 100);

    const SpeechCtor = getSpeechRecCtor();
    const launchSpeechRec = () => {
      if (!SpeechCtor || !listeningActiveRef.current) return;
      try {
        const rec = new SpeechCtor();
        rec.lang = 'ar-SA';
        rec.continuous = true;
        rec.interimResults = true;
        rec.onresult = (ev) => {
          if (!listeningActiveRef.current) return;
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

          const currentUiAyah = activeAyahRef.current ?? startAyah;
          const cleanFinal = finalOnly.trim();
          if (!cleanFinal) {
            const liveEval = evaluateSpokenAgainstAyah(
              activePhrasePractice || currentUiAyah.textClean,
              cleanTranscript
            );
            if (liveEval.matchedIndices.length > 0) {
              setMatchedWordIndices(liveEval.matchedIndices);
            }
            return;
          }

          let currentSegment = cleanFinal;
          const baseIdx = pageData?.ayahs.findIndex((a) => a.number === currentUiAyah.number) ?? activeIdx;
          if (!activePhrasePractice && pageData?.ayahs && baseIdx >= 0) {
            const skipCheck = detectSkippedAyahInSpeech(baseIdx, pageData.ayahs, cleanFinal);
            if (skipCheck.skipped) {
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
            if (skipCheck.currentAyahStartWordOffset > 0 && skipCheck.currentAyahIndex === baseIdx) {
              const spokenTokens = normalizeArabicQuran(cleanFinal).split(/\s+/).filter(Boolean);
              currentSegment = spokenTokens.slice(skipCheck.currentAyahStartWordOffset).join(' ');
            }
          }

          const evaluation = evaluateSpokenAgainstAyah(
            activePhrasePractice || currentUiAyah.textClean,
            currentSegment
          );
          setMatchedWordIndices(evaluation.matchedIndices);
        };
        rec.onerror = (ev) => {
          if (ev?.error === 'not-allowed' || ev?.error === 'service-not-allowed') {
            return;
          }
          // Ignore 'no-speech' / 'aborted' / 'audio-capture' / 'network'; keep active tracker running
        };
        rec.onend = () => {
          if (!listeningActiveRef.current) return;
          if (speechRecRestartTimerRef.current !== null) {
            window.clearTimeout(speechRecRestartTimerRef.current);
          }
          speechRecRestartTimerRef.current = window.setTimeout(() => {
            speechRecRestartTimerRef.current = null;
            if (listeningActiveRef.current) {
              launchSpeechRec();
            }
          }, 100);
        };
        rec.start();
        speechRecRef.current = rec;
      } catch {
        // MediaRecorder + VAD Gemini monitor remains active seamlessly
      }
    };
    launchSpeechRec();
  }, [
    activeAyah,
    buildFollowingAyahsPayload,
    clearLiveMonitor,
    handleMatchedAyahProgress,
    lang,
    pageData?.ayahs,
    selectedPhraseDrill,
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
            .map((w) => ({
              raw: w.replace(/[\u06D6-\u06DC\u06DF-\u06E8\u06EA-\u06ED]/g, '').trim() || w,
              norm: normalizeArabicQuran(w),
            }))
            .filter((w) => w.norm.length > 0)
        : [],
    [activeAyah]
  );

  const handleWordTap = useCallback(
    (ayah: QuranAyahItem, wordClean: string, wordIdx: number) => {
      setSelectedAyahNumber(ayah.number);
      const tokens = ayah.textClean
        .split(/\s+/)
        .map((w) => w.replace(/[\u06D6-\u06DC\u06DF-\u06E8\u06EA-\u06ED]/g, '').trim())
        .filter(Boolean);
      const spokenText = wordClean || tokens[wordIdx] || '';
      setSelectedPhraseDrill((prev) => ({
        ayahNumber: ayah.number,
        startIdx: wordIdx,
        endIdx: wordIdx,
        text: spokenText,
        practiceActive: prev?.ayahNumber === ayah.number ? prev.practiceActive : false,
      }));
      void playArabicPhrase(spokenText, `ayah:${ayah.number}:w:${wordIdx}`);
    },
    [playArabicPhrase]
  );

  const expandSelectedPhraseWord = useCallback(
    (delta: number) => {
      if (!activeAyah || !selectedPhraseDrill || selectedPhraseDrill.ayahNumber !== activeAyah.number) {
        return;
      }
      const tokens = expectedWordsForActive.map((w) => w.raw);
      if (tokens.length === 0) return;
      const newEnd = Math.max(
        selectedPhraseDrill.startIdx,
        Math.min(tokens.length - 1, selectedPhraseDrill.endIdx + delta)
      );
      const phrase = tokens.slice(selectedPhraseDrill.startIdx, newEnd + 1).join(' ');
      setSelectedPhraseDrill({
        ...selectedPhraseDrill,
        endIdx: newEnd,
        text: phrase,
      });
      void playArabicPhrase(phrase, `phrase:${activeAyah.number}`);
    },
    [activeAyah, expectedWordsForActive, playArabicPhrase, selectedPhraseDrill]
  );

  // Check authentication status solely to hint personalized name
  const hasSession = Boolean(getStoredToken());

  return (
    <div className={cn(embedded ? 'space-y-6' : 'min-h-screen bg-background text-foreground pt-[56px] pb-8 md:pt-0')}>
      <CelebrationOverlay burstId={celebrationBurstId} lang={lang} />
      {!embedded && (
        <header className="bg-hero text-white border-b border-gold/25">
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-3.5 py-2.5 sm:px-5 sm:py-4">
            <Link to="/" className="flex min-w-0 shrink items-center gap-2.5 sm:gap-3">
              <img
                src={CENTER_LOGO_URL}
                alt="Al-Falah Center"
                referrerPolicy="no-referrer"
                className="size-11 sm:size-16 shrink-0 rounded-xl sm:rounded-2xl bg-white p-0 object-cover shadow-md ring-2 ring-gold"
              />
              <span className="truncate font-display text-base sm:text-lg font-semibold tracking-tight">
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
              <Link to="/adhkar" className="shrink-0 whitespace-nowrap hover:text-white hover:underline underline-offset-4">
                {lang === 'ar' ? 'الأذكار' : lang === 'am' ? 'አዝካር' : 'Adhkar'}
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
                aria-label={L.backHome}
                className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-[#0284C7] text-white shadow-soft transition-colors hover:bg-[#0369A1]"
              >
                <ArrowLeft className="size-4 rtl:rotate-180" />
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

              <div className="flex w-full items-center justify-between gap-2 sm:w-auto sm:hidden">
                <button
                  type="button"
                  onClick={() => setMobileToolsOpen((v) => !v)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-border bg-background px-3 text-xs font-semibold text-foreground"
                >
                  <Palette className="size-3.5 text-primary" />
                  <span>
                    {mobileToolsOpen
                      ? lang === 'en'
                        ? 'Hide Display Settings'
                        : 'ቅንብር ደብቅ'
                      : lang === 'en'
                        ? 'Display & Translation'
                        : 'ቀለም · ትርጉም · መጠን'}
                  </span>
                </button>
                <span className="font-mono text-xs font-semibold text-primary tabular-nums">
                  {L.pageLabel} {currentPageNum}/604
                </span>
              </div>

              <div className={cn('flex-wrap items-center gap-1.5', mobileToolsOpen ? 'flex w-full pt-1 sm:w-auto sm:pt-0' : 'hidden sm:flex')}>
                <button
                  type="button"
                  onClick={() => setColorTajweed((v) => !v)}
                  className={cn(
                    'inline-flex h-9 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium transition-colors',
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
                  className="h-9 w-28 text-xs"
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
                    className="size-8 rounded-md border border-border hover:bg-muted"
                  >
                    A-
                  </button>
                  <button
                    type="button"
                    onClick={() => setFontSizePx((f) => Math.min(44, f + 2))}
                    className="size-8 rounded-md border border-border hover:bg-muted"
                  >
                    A+
                  </button>
                </div>
              </div>
            </div>

            {/* Mobile 1-Tap Quick Actions (Audio & AI Mic Coach above Mushaf) */}
            <div className="space-y-2.5 rounded-2xl border border-primary/25 bg-card p-3 shadow-soft lg:hidden">
              <div className="grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  className="min-h-[46px] w-full text-xs font-semibold"
                  variant={isPlaying ? 'danger' : 'outline'}
                  disabled={!activeAyah}
                  onClick={() => {
                    if (isPlaying) {
                      stopAudio();
                    } else if (activeAyah) {
                      playGlobalAyah(activeAyah.number, 1);
                    }
                  }}
                >
                  {isPlaying ? <Square className="size-4" /> : <Play className="size-4 text-primary" />}
                  {isPlaying
                    ? `${lang === 'en' ? 'Stop' : 'አቁም'} (${currentRepeatDone}/${Math.max(7, repeatTarget)})`
                    : lang === 'en'
                      ? `Listen ${Math.max(7, repeatTarget)}x`
                      : `${Math.max(7, repeatTarget)}x አዳምጥ`}
                </Button>

                {!isListening ? (
                  <Button
                    type="button"
                    className="min-h-[46px] w-full text-xs font-semibold"
                    disabled={!activeAyah || aiChecking}
                    onClick={() => void startListening()}
                  >
                    {aiChecking ? <Loader2 className="size-4 animate-spin" /> : <Mic className="size-4" />}
                    {L.startMic}
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="danger"
                    className="min-h-[46px] w-full text-xs font-semibold"
                    onClick={() => void stopListeningAndVerify(true)}
                  >
                    <MicOff className="size-4" />
                    {L.stopAndVerify}
                  </Button>
                )}
              </div>

              {isListening && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-900">
                  <span className="truncate">
                    {lang === 'ar'
                      ? 'المدرب نشط الآن… اقرأ الآن'
                      : lang === 'en'
                        ? 'AI Coach Active… Recite now'
                        : 'AI አጋዥ ንቁ ነው — አሁን ይቅሩ'}
                  </span>
                  <span className="font-mono text-[10px] font-bold text-emerald-700 tabular-nums">
                    {micLevel > 8 ? 'LIVE' : 'READY'}
                  </span>
                </div>
              )}

              {(stopAlert || aiCoachFeedback) && (
                <div className="rounded-xl border border-sky-200 bg-sky-50/85 px-3 py-2 text-xs text-foreground">
                  <p className="font-semibold text-[#0369A1]">
                    {stopAlert?.title || (lang === 'en' ? 'Coach Note' : 'የአጋዥ መልእክት')}
                  </p>
                  <p className="mt-0.5 leading-relaxed">{stopAlert?.detail || aiCoachFeedback}</p>
                </div>
              )}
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
                                  ayahNumber={ayah.number}
                                  textTajweed={ayah.textTajweed}
                                  textClean={ayah.textClean}
                                  colorEnabled={colorTajweed}
                                  nightMode={paperTheme === 'night'}
                                  activeWordRange={
                                    selectedPhraseDrill?.ayahNumber === ayah.number
                                      ? {
                                          startIdx: selectedPhraseDrill.startIdx,
                                          endIdx: selectedPhraseDrill.endIdx,
                                        }
                                      : null
                                  }
                                  loadingPhraseKey={loadingPhraseKey}
                                  playingPhraseKey={playingPhraseKey}
                                  onWordTap={(wordText, wordIdx) =>
                                    handleWordTap(ayah, wordText, wordIdx)
                                  }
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
                    'rounded-lg border px-2 py-0.5 font-mono text-xs font-semibold tabular-nums',
                    over3Blocked || mistakeCount > 3
                      ? 'border-amber-300 bg-amber-50 text-amber-800'
                      : mistakeCount > 0
                        ? 'border-sky-200 bg-sky-50 text-[#0369A1]'
                        : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  )}
                >
                  {lang === 'ar'
                    ? `توجيه: ${mistakeCount}/3`
                    : lang === 'en'
                      ? `Gentle tries: ${mistakeCount}/3`
                      : `መሞከሪያ: ${mistakeCount}/3`}
                </span>
              </div>

              <div className="rounded-xl border border-sky-200 bg-sky-50/70 px-3 py-2 text-[11px] leading-relaxed text-foreground">
                <span className="font-semibold text-[#0369A1]">
                  {lang === 'ar'
                    ? 'توجيه لطيف وكيفية التعديل:'
                    : lang === 'en'
                      ? 'Stress-Free Coach & How-to-Fix Tips:'
                      : 'ለስላሳ እርማት እና እንዴት ማስተካከል እንደሚቻል፦'}
                </span>{' '}
                {lang === 'ar'
                  ? 'اقرأ بهدوء وبلا توتر — عند الحاجة يشرح لك المعلم كيف تصحح المخرج أو المد بلطف، وبعد ٣ محاولات تسمع القارئ، وعند الصواب تنثر الأزهار والألعاب النارية!'
                  : lang === 'en'
                    ? 'Read comfortably without pressure — whenever helpful, your coach talks you through how to adjust your pronunciation calmly, plays the Qari after 3 tries, and celebrates with flowers & fireworks!'
                    : 'ሳይጨነቁ ረጋ ብለው ያንብቡ — ማስተካከያ ሲያስፈልግ AIው እንዴት አድርገው ማስተካከል እንዳለብዎ በድምጽ ያስረዳዎታል፤ 3 ጊዜ ከሞከሩ በኋላ ቃሪኡን ያሰማዎታል፣ በትክክል ሲሉ አበባና ርችት ይረጫል!'}
              </div>

              {activeAyah && (
                <div className="rounded-xl border border-border bg-muted/40 p-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[11px] font-medium text-muted-foreground">
                      {activeAyah.surahNameEn} · Ayah {activeAyah.numberInSurah}
                    </p>
                    <span className="text-[11px] font-semibold text-[#0284C7]">
                      {lang === 'ar'
                        ? 'اضغط أي كلمة لسماع نطقها'
                        : lang === 'en'
                          ? 'Tap any word to hear it'
                          : 'ቃል ሲነኩ ድምፁን ይሰማሉ (ምሳሌ قَالَ / ٱلْحَمْدُ)'}
                    </span>
                  </div>
                  <p dir="rtl" className="font-arabic text-right text-xl leading-loose">
                    {expectedWordsForActive.map((w, idx) => {
                      const wKey = `ayah:${activeAyah.number}:w:${idx}`;
                      const isInSelectedPhrase =
                        selectedPhraseDrill?.ayahNumber === activeAyah.number &&
                        idx >= selectedPhraseDrill.startIdx &&
                        idx <= selectedPhraseDrill.endIdx;
                      const isPlayingChip = playingPhraseKey === wKey;
                      const isLoadingChip = loadingPhraseKey === wKey;
                      return (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => handleWordTap(activeAyah, w.raw, idx)}
                          className={cn(
                            'mx-0.5 inline-flex items-center gap-1 rounded-lg px-1.5 py-0.5 transition-colors',
                            isPlayingChip || isInSelectedPhrase
                              ? 'bg-[#0284C7] text-white shadow-soft'
                              : isLoadingChip
                                ? 'bg-amber-100 text-amber-900'
                                : matchedWordIndices.includes(idx)
                                  ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200/80'
                                  : 'hover:bg-sky-100/80 hover:text-slate-900'
                          )}
                        >
                          {isLoadingChip && <Loader2 className="size-3 animate-spin" />}
                          <span>{w.raw}</span>
                        </button>
                      );
                    })}
                  </p>

                  {/* Interactive Phrase / Word Drill Bar ("የሀረግ ልምምድ") */}
                  {selectedPhraseDrill && selectedPhraseDrill.ayahNumber === activeAyah.number && (
                    <div className="rounded-xl border border-sky-200 bg-sky-50/80 p-2.5 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-bold text-[#0369A1]">
                          {lang === 'ar'
                            ? 'تدريب الكلمة / العبارة:'
                            : lang === 'en'
                              ? 'Word / Phrase Drill:'
                              : 'የቃል / የሀረግ ልምምድ፦'}
                        </span>
                        <span dir="rtl" className="font-arabic text-lg font-bold text-slate-900">
                          {selectedPhraseDrill.text}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          onClick={() =>
                            void playArabicPhrase(
                              selectedPhraseDrill.text,
                              `phrase:${activeAyah.number}`
                            )
                          }
                        >
                          <Volume2 className="size-3.5" />
                          {lang === 'ar' ? 'اسمع' : lang === 'en' ? 'Hear Phrase' : 'ሀረጉን ስማ'}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={selectedPhraseDrill.endIdx >= expectedWordsForActive.length - 1}
                          onClick={() => expandSelectedPhraseWord(1)}
                        >
                          <Plus className="size-3.5" />
                          {lang === 'ar' ? 'أضف كلمة' : lang === 'en' ? 'Add Next Word' : 'ቀጣይ ቃል ጨምር'}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant={selectedPhraseDrill.practiceActive ? 'primary' : 'outline'}
                          onClick={() => {
                            mistakeRetryCountRef.current = 0;
                            setMistakeCount(0);
                            setSelectedPhraseDrill((prev) =>
                              prev ? { ...prev, practiceActive: !prev.practiceActive } : null
                            );
                          }}
                        >
                          <Mic className="size-3.5" />
                          {selectedPhraseDrill.practiceActive
                            ? lang === 'ar'
                              ? 'وضع تدريب العبارة مفعّل'
                              : lang === 'en'
                                ? 'Drilling Phrase (On)'
                                : 'በዚህ ሀረግ ልምምድ (በርቷል)'
                            : lang === 'ar'
                              ? 'تدرب على هذه العبارة'
                              : lang === 'en'
                                ? 'Practice This Phrase'
                                : 'ይህን ሀረግ ተለማመድ'}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => setSelectedPhraseDrill(null)}
                        >
                          {lang === 'ar' ? 'الآية كاملة' : lang === 'en' ? 'Full Ayah' : 'ሙሉ አንቀጽ'}
                        </Button>
                      </div>
                    </div>
                  )}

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
                <div
                  className={cn(
                    'rounded-xl border-2 p-3.5 text-xs text-foreground space-y-2',
                    over3Blocked
                      ? 'border-amber-300 bg-amber-50/90'
                      : 'border-sky-300 bg-sky-50/80'
                  )}
                >
                  <p
                    className={cn(
                      'flex items-center gap-1.5 text-sm font-bold',
                      over3Blocked ? 'text-amber-900' : 'text-[#0369A1]'
                    )}
                  >
                    <Volume2 className={cn('size-4 shrink-0', over3Blocked ? 'text-amber-800' : 'text-[#0284C7]')} />
                    {stopAlert?.title || L.over3Title}
                  </p>
                  {stopAlert?.rules && stopAlert.rules.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {stopAlert.rules.map((r, i) => (
                        <span
                          key={i}
                          className="inline-flex items-center rounded border border-sky-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-[#0369A1]"
                        >
                          {r}
                        </span>
                      ))}
                    </div>
                  )}
                  {stopAlert?.skippedAyahNumbers && stopAlert.skippedAyahNumbers.length > 0 && (
                    <p className="font-semibold text-[#0369A1]">
                      {lang === 'ar'
                        ? `الآية التي نعود إليها: ${stopAlert.skippedAyahNumbers.join('، ')}${stopAlert.jumpedToAyahNumber ? ` (بعد الانتقال إلى ${stopAlert.jumpedToAyahNumber})` : ''}`
                        : lang === 'en'
                          ? `Ayah to revisit: #${stopAlert.skippedAyahNumbers.join(', ')}${stopAlert.jumpedToAyahNumber ? ` (stepped ahead to #${stopAlert.jumpedToAyahNumber})` : ''}`
                          : `አብረን የምንመለስበት አንቀጽ፦ ${stopAlert.skippedAyahNumbers.join('፣ ')}${stopAlert.jumpedToAyahNumber ? ` (ወደ አንቀጽ ${stopAlert.jumpedToAyahNumber} ቀድመው ነበር)` : ''}`}
                    </p>
                  )}
                  {stopAlert?.skippedPhrase && (
                    <p dir="rtl" className="rounded border border-sky-200 bg-white px-2 py-1 font-arabic text-right text-base text-[#0369A1]">
                      {stopAlert.skippedPhrase}
                    </p>
                  )}
                  {(stopAlert?.detail || aiCoachFeedback) && (
                    <div className="rounded-lg border border-sky-200/80 bg-white/85 px-2.5 py-2 space-y-0.5">
                      <p className="text-[11px] font-semibold text-[#0284C7]">
                        {lang === 'ar'
                          ? 'كيف نضبطها برفق:'
                          : lang === 'en'
                            ? 'How to adjust smoothly:'
                            : 'እንዴት ማስተካከል እንደሚቻል፦'}
                      </p>
                      <p className="leading-relaxed text-foreground">
                        {stopAlert?.detail || aiCoachFeedback}
                      </p>
                    </div>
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
                      onClick={() =>
                        void playGuidedQariWithPracticePrompt({
                          targetLang: lang,
                          phraseText:
                            selectedPhraseDrill?.practiceActive &&
                            selectedPhraseDrill.ayahNumber === activeAyah?.number
                              ? selectedPhraseDrill.text
                              : undefined,
                        })
                      }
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
                        mistakeRetryCountRef.current = 0;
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
                  onClick={() => {
                    autoPracticeRef.current = true;
                    registerMistake(activeAyah?.textClean.split(/\s+/)[0] || 'كلمة');
                  }}
                  title={L.simMistake}
                >
                  +1 {lang === 'en' ? 'Hint' : lang === 'ar' ? 'ملاحظة' : 'ምክር'}
                </Button>
              </div>

              {isListening && (
                <div className="space-y-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2">
                      <span className="size-2.5 shrink-0 animate-pulse rounded-full bg-emerald-600" />
                      {lang === 'ar'
                        ? 'المدرب نشط الآن — يتابع تلاوتك باستمرار'
                        : lang === 'en'
                          ? 'AI Coach Active — Listening continuously'
                          : 'AI አጋዥ ንቁ ነው — በቀጥታ እየተከታተለዎት ነው'}
                    </span>
                    <span className="font-mono text-[10px] font-semibold text-emerald-700 tabular-nums">
                      {micLevel > 8 ? 'LIVE' : 'READY'}
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-emerald-200/80">
                    <div
                      className="h-full rounded-full bg-emerald-600 transition-all duration-100"
                      style={{ width: `${Math.max(8, micLevel)}%` }}
                    />
                  </div>
                </div>
              )}

              {aiChecking && (
                <div className="flex items-center gap-2 text-xs text-primary">
                  <Loader2 className="size-4 animate-spin" />
                  {lang === 'ar'
                    ? 'جاري مراجعة التلاوة بالذكاء الاصطناعي...'
                    : lang === 'en'
                      ? 'Checking recitation with AI...'
                      : 'ንባብዎን በAI እየመረመረ ነው...'}
                </div>
              )}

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

              <Button
                type="button"
                size="sm"
                variant="outline"
                className="w-full"
                onClick={() => setCelebrationBurstId((b) => b + 1)}
              >
                <Sparkles className="size-3.5 text-amber-500" />
                {lang === 'ar'
                  ? 'تجربة احتفال التلاوة الصحيحة'
                  : lang === 'en'
                    ? 'Preview Flowers & Fireworks Reward'
                    : 'የትክክለኛ ንባብ አበባ እና ርችት ሞክር'}
              </Button>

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
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setMobileScheduleOpen((v) => !v)}
                    className="inline-flex min-h-[38px] items-center rounded-lg border border-border bg-background px-2.5 text-xs font-semibold text-foreground lg:hidden"
                  >
                    {mobileScheduleOpen ? (lang === 'en' ? 'Hide' : 'ዝጋ') : (lang === 'en' ? 'Open' : 'ክፈት')}
                  </button>
                  {(notifPerm === 'default' || notifPerm === 'denied') && (
                    <Button type="button" size="sm" variant="outline" onClick={() => void requestDesktopNotifs()}>
                      {lang === 'am' ? 'ማሳወቂያ አብራ' : 'Enable Alerts'}
                    </Button>
                  )}
                </div>
              </div>

              <div className={cn('space-y-4', mobileScheduleOpen ? 'block' : 'hidden lg:block')}>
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
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
