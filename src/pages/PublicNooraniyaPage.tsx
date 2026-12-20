import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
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
  Play,
  Repeat,
  RotateCcw,
  Sparkles,
  Square,
  Sun,
  Volume2,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { CelebrationOverlay } from '../components/CelebrationOverlay.tsx';
import { PWAInstallButton } from '../components/PWAControls.tsx';
import { Button, LanguageSwitch, Select, cn } from '../components/ui.tsx';
import {
  NOORANIYA_LESSONS,
  NOORANIYA_RULE_META,
  colorizeNooraniyaWord,
  type NooraniyaItem,
  type NooraniyaRuleTag,
} from '../data/nooraniyaLessons.ts';
import { apiFetch, getStoredToken, useToast } from '../lib/api.tsx';
import {
  attachPcmWavCapture,
  pickSupportedAudioMimeType,
  type PcmWavCapture,
} from '../lib/audioWavRecorder.ts';
import { CENTER_LOGO_URL } from '../lib/centerAssets.ts';
import { useI18n } from '../lib/i18n.tsx';
import {
  buildHowToFixGuidance,
  detectNooraniyaSequentialProgress,
  normalizeArabicQuran,
  playOver3LimitChime,
  playTirrAlertSound,
  speakBrowserFallback,
} from '../lib/quranUtils.ts';
import { usePageSeo } from '../lib/seo.ts';

const LOCAL_NOORANIYA_BOOKMARK_KEY = 'alfalah_nooraniya_bookmark_v1';

interface NooraniyaBookmark {
  lesson_number: number;
  item_id: string;
  item_arabic: string;
  repeat_count: number;
  saved_at: string;
}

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

function ColoredNooraniyaGlyphs({
  arabic,
  colorEnabled,
  nightMode,
}: {
  arabic: string;
  colorEnabled: boolean;
  nightMode: boolean;
}) {
  const clusters = useMemo(
    () => (colorEnabled ? colorizeNooraniyaWord(arabic) : []),
    [arabic, colorEnabled]
  );

  if (!colorEnabled) {
    return <span>{arabic}</span>;
  }

  return (
    <span>
      {clusters.map((c, idx) => (
        <span key={idx} style={{ color: nightMode ? c.darkColor : c.color }}>
          {c.text}
        </span>
      ))}
    </span>
  );
}

interface NooraniyaAudioEntry {
  src: string;
  arrayBuffer?: ArrayBuffer;
  decodedBuffer?: AudioBuffer;
}

const SILENT_WAV_URI =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

const unlockedAudioElements = new WeakSet<HTMLAudioElement>();
let sharedNooraniyaAudioCtx: AudioContext | null = null;

function getNooraniyaAudioCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (sharedNooraniyaAudioCtx && sharedNooraniyaAudioCtx.state !== 'closed') {
    return sharedNooraniyaAudioCtx;
  }
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  try {
    sharedNooraniyaAudioCtx = new Ctx();
    return sharedNooraniyaAudioCtx;
  } catch {
    return null;
  }
}

function unlockNooraniyaAudioCtx(): void {
  const ctx = getNooraniyaAudioCtx();
  if (!ctx) return;
  try {
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    const silentBuf = ctx.createBuffer(1, 1, 22050);
    const src = ctx.createBufferSource();
    src.buffer = silentBuf;
    src.connect(ctx.destination);
    src.start(0);
  } catch {
    // ignore Web Audio unlock failure
  }
}

function unlockAudioElement(el: HTMLAudioElement | null): void {
  unlockNooraniyaAudioCtx();
  if (!el || unlockedAudioElements.has(el)) return;
  try {
    unlockedAudioElements.add(el);
    el.muted = false;
    el.volume = 1;
    if (el.paused) {
      el.src = SILENT_WAV_URI;
      const p = el.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          if (el.src === SILENT_WAV_URI) {
            el.pause();
            try {
              el.currentTime = 0;
            } catch {
              // ignore
            }
          }
        }).catch(() => {
          unlockedAudioElements.delete(el);
        });
      }
    }
  } catch {
    unlockedAudioElements.delete(el);
  }
}

function decodeBase64ToArrayBuffer(b64: string): ArrayBuffer | undefined {
  try {
    const bin = window.atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes.buffer;
  } catch {
    return undefined;
  }
}

const NOORANIYA_DISK_CACHE_NAME = 'nooraniya-audio-v4';

async function openNooraniyaBrowserCache(): Promise<Cache | null> {
  if (typeof window === 'undefined' || !('caches' in window)) return null;
  try {
    return await window.caches.open(NOORANIYA_DISK_CACHE_NAME);
  } catch {
    return null;
  }
}

function preDecodeIntoEntry(entry: NooraniyaAudioEntry): void {
  if (entry.decodedBuffer || !entry.arrayBuffer) return;
  const ctx = getNooraniyaAudioCtx();
  if (!ctx || ctx.state !== 'running') return;
  try {
    void ctx
      .decodeAudioData(entry.arrayBuffer.slice(0))
      .then((buf) => {
        entry.decodedBuffer = buf;
      })
      .catch(() => {});
  } catch {
    // decode lazily on play if context not yet unlocked
  }
}

function isValidAudioBinary(buf: ArrayBuffer, mimeType: string): boolean {
  const lowerMime = (mimeType || '').toLowerCase();
  if (lowerMime.includes('text/html') || lowerMime.includes('application/json') || buf.byteLength < 100) {
    return false;
  }
  const b = new Uint8Array(buf, 0, Math.min(4, buf.byteLength));
  if (b.length < 4) return false;
  const isRiff = b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46;
  const isOgg = b[0] === 0x4f && b[1] === 0x67 && b[2] === 0x67 && b[3] === 0x53;
  const isId3 = b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33;
  const isFlac = b[0] === 0x66 && b[1] === 0x4c && b[2] === 0x61 && b[3] === 0x43;
  const isMp3Sync = b[0] === 0xff && (b[1] & 0xe0) === 0xe0;
  return isRiff || isOgg || isId3 || isFlac || isMp3Sync;
}

export function PublicNooraniyaPage({ embedded = false }: { embedded?: boolean }) {
  const { lang } = useI18n();
  const toast = useToast();

  usePageSeo({
    title:
      lang === 'ar'
        ? 'القاعدة النورانية بالصوت والألوان والمصحح الذكي | مركز الفلاح'
        : lang === 'am'
          ? 'አል-ቃዒዳ አን-ኑራኒያ — በከለር፣ በድምጽ እና ስህተት አራሚ | አል-ፈላህ'
          : 'Al-Qaida Al-Nooraniya — Colored Letters, Teacher Voice & Error Coach | Al-Falah',
    description:
      'Learn all 17 Al-Qaida Al-Nooraniya lessons with color-coded Tajweed & Makharij letters, consistent teacher pronunciation audio (1x–20x repeat), warm voice mentor, and study bookmarks.',
    path: '/nooraniya',
  });

  // Bookmark state
  const [bookmark, setBookmark] = useState<NooraniyaBookmark | null>(() => {
    try {
      const raw = window.localStorage.getItem(LOCAL_NOORANIYA_BOOKMARK_KEY);
      return raw ? (JSON.parse(raw) as NooraniyaBookmark) : null;
    } catch {
      return null;
    }
  });

  // Active lesson & selected tile
  const [lessonNumber, setLessonNumber] = useState<number>(() => {
    try {
      const raw = window.localStorage.getItem(LOCAL_NOORANIYA_BOOKMARK_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<NooraniyaBookmark>;
        if (parsed.lesson_number && parsed.lesson_number >= 1 && parsed.lesson_number <= 17) {
          return parsed.lesson_number;
        }
      }
    } catch {
      // ignore
    }
    return 1;
  });

  const activeLesson = useMemo(
    () => NOORANIYA_LESSONS.find((l) => l.number === lessonNumber) ?? NOORANIYA_LESSONS[0],
    [lessonNumber]
  );

  const [selectedItemId, setSelectedItemId] = useState<string>(() => activeLesson.items[0]?.id ?? 'l1-1');

  useEffect(() => {
    const exists = activeLesson.items.some((i) => i.id === selectedItemId);
    if (!exists && activeLesson.items[0]) {
      setSelectedItemId(activeLesson.items[0].id);
    }
  }, [activeLesson, selectedItemId]);

  const activeItem = useMemo(
    () => activeLesson.items.find((i) => i.id === selectedItemId) ?? activeLesson.items[0],
    [activeLesson, selectedItemId]
  );

  // Visual Preferences
  const [paperTheme, setPaperTheme] = useState<'parchment' | 'white' | 'night'>('parchment');
  const [colorEnabled, setColorEnabled] = useState(true);
  const [showPhonetics, setShowPhonetics] = useState(true);
  const [fontSizePx, setFontSizePx] = useState(36);
  const [mobileOptionsOpen, setMobileOptionsOpen] = useState(false);

type NooraniyaVoice = 'Charon' | 'Fenrir' | 'Zephyr';

type NooraniyaTimingMode =
  | 'letter'
  | 'harakah'
  | 'madd2'
  | 'madd6'
  | 'sukoon'
  | 'shaddah'
  | 'tajweed'
  | 'spelling';

function getTimingModeForItem(
  item: NooraniyaItem,
  lessonNum: number,
  readingMode: 'direct' | 'spelling'
): NooraniyaTimingMode {
  if (readingMode === 'spelling' && item.spellingArabic) return 'spelling';
  if (lessonNum === 3 || lessonNum === 16) return 'madd6';
  if (lessonNum === 17) return 'tajweed';
  if (lessonNum <= 2) return 'letter';
  if (lessonNum >= 4 && lessonNum <= 6) return 'harakah';
  if (lessonNum >= 7 && lessonNum <= 9) return 'madd2';
  if (lessonNum === 10 || lessonNum === 11) return 'sukoon';
  if (lessonNum >= 12 && lessonNum <= 15) return 'shaddah';
  if (item.rule === 'madd') return 'madd2';
  if (item.rule === 'sukoon' || item.rule === 'qalqalah') return 'sukoon';
  if (item.rule === 'shaddah' || item.rule === 'ghunnah') return 'shaddah';
  return 'harakah';
}

const NOORANIYA_VOICES: Array<{ id: NooraniyaVoice; label_am: string; label_en: string; label_ar: string }> = [
  { id: 'Charon', label_am: 'ኡስታዝ ዓብዱርረሕማን (ግልጽ ወንድ)', label_en: 'Ustaz Abdulrahman (Clear Male)', label_ar: 'الأستاذ عبد الرحمن' },
  { id: 'Fenrir', label_am: 'ቃሪእ ኻሊድ (ወፍራም ወንድ)', label_en: 'Qari Khalid (Deep Male)', label_ar: 'القارئ خالد' },
  { id: 'Zephyr', label_am: 'ኡስታዛ መርየም (ለስላሳ)', label_en: 'Ustaza Maryam (Gentle)', label_ar: 'الأستاذة مريم' },
];

  // Audio & Repeat Studio (1x for full play-through without repeats, or 3x–20x drill)
  const [reciterVoice, setReciterVoice] = useState<NooraniyaVoice>('Charon');
  const [readingMode, setReadingMode] = useState<'direct' | 'spelling'>('spelling');
  const [repeatTarget, setRepeatTarget] = useState<number>(3);
  const [repeatScope, setRepeatScope] = useState<'item' | 'lesson_each'>('item');
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1);
  const [isPlaying, setIsPlaying] = useState(false);
  const [audioLoading, setAudioLoading] = useState(false);
  const [audioError, setAudioError] = useState('');
  const [currentRepeatDone, setCurrentRepeatDone] = useState(1);

  const ttsCacheRef = useRef<Map<string, NooraniyaAudioEntry>>(new Map());
  const inflightAudioFetchRef = useRef<Map<string, Promise<NooraniyaAudioEntry | null>>>(new Map());
  const interactiveFetchCountRef = useRef(0);
  const audioRef = useRef<HTMLAudioElement | null>(typeof Audio !== 'undefined' ? new Audio() : null);
  const activeBufferSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const playbackSeqRef = useRef(0);
  const loopSessionRef = useRef(0);
  const loopTimerRef = useRef<number | null>(null);
  const playbackRef = useRef({
    isPlaying: false,
    repeatTarget: 3,
    currentRepeatDone: 1,
    repeatScope: 'item' as 'item' | 'lesson_each',
    playbackSpeed: 1,
    reciterVoice: 'Charon' as NooraniyaVoice,
    readingMode: 'spelling' as 'direct' | 'spelling',
    lessonNumber,
    selectedItemId: activeItem?.id ?? 'l1-1',
    items: activeLesson.items,
  });

  // Sync ONLY configuration/data props from React state — never overwrite active loop control flags
  useEffect(() => {
    playbackRef.current.repeatTarget = repeatTarget;
    playbackRef.current.playbackSpeed = playbackSpeed;
    playbackRef.current.reciterVoice = reciterVoice;
    playbackRef.current.readingMode = readingMode;
    playbackRef.current.lessonNumber = lessonNumber;
    playbackRef.current.items = activeLesson.items;
    if (!playbackRef.current.isPlaying) {
      playbackRef.current.selectedItemId = activeItem?.id ?? '';
    }
  }, [
    activeItem?.id,
    activeLesson.items,
    lessonNumber,
    playbackSpeed,
    readingMode,
    reciterVoice,
    repeatTarget,
  ]);

  // Keep live website language synced for async voice callbacks
  const langRef = useRef<'am' | 'ar' | 'en'>(lang);
  useEffect(() => {
    langRef.current = lang;
  }, [lang]);

  // Live Pronunciation Listener State
  const [isListening, setIsListening] = useState(false);
  const [aiChecking, setAiChecking] = useState(false);
  const [spokenTranscript, setSpokenTranscript] = useState('');
  const [matchedItemIds, setMatchedItemIds] = useState<string[]>([]);
  const [mistakeCount, setMistakeCount] = useState(0);
  const [mistakeNotes, setMistakeNotes] = useState<string[]>([]);
  const [over3Blocked, setOver3Blocked] = useState(false);
  const [celebrationBurstId, setCelebrationBurstId] = useState(0);
  const [aiCoachFeedback, setAiCoachFeedback] = useState('');
  const [stopAlert, setStopAlert] = useState<{
    kind: 'rule' | 'skipped' | 'over3' | 'retry';
    attemptNum?: number;
    title: string;
    detail: string;
    expectedArabic: string;
    expectedPhonetic: string;
    rules?: string[];
    jumpedToArabic?: string | null;
  } | null>(null);

  const [micLevel, setMicLevel] = useState(0);

  const speechRecRef = useRef<BrowserSpeechRecognition | null>(null);
  const mediaRecRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const headerChunkRef = useRef<Blob | null>(null);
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
  const coachAudioRef = useRef<HTMLAudioElement | null>(typeof Audio !== 'undefined' ? new Audio() : null);
  const coachSpeechSeqRef = useRef(0);
  const coachPresetCacheRef = useRef<Map<string, string>>(new Map());
  const coachPresetWarmingRef = useRef<Set<string>>(new Set());
  const dynamicCoachTtsCacheRef = useRef<Map<string, string>>(new Map());
  const autoPracticeRef = useRef(false);
  const autoResumeTimerRef = useRef<number | null>(null);
  const recitationWsRef = useRef<WebSocket | null>(null);
  const wsTranscriptRef = useRef('');
  const startListeningRef = useRef<() => Promise<void>>(async () => {});
  const lastSkipSigRef = useRef('');
  const liveItemIdxRef = useRef(0);
  const lastCompletedNooraniyaIdRef = useRef<string | null>(null);
  const activeItemRef = useRef<NooraniyaItem | null>(activeItem ?? null);
  activeItemRef.current = activeItem ?? null;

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
    playbackSeqRef.current += 1;
    loopSessionRef.current += 1;
    if (loopTimerRef.current !== null) {
      window.clearTimeout(loopTimerRef.current);
      loopTimerRef.current = null;
    }
    playbackRef.current.isPlaying = false;
    setIsPlaying(false);
    setAudioLoading(false);
    if (activeBufferSourceRef.current) {
      try {
        activeBufferSourceRef.current.onended = null;
        activeBufferSourceRef.current.stop();
        activeBufferSourceRef.current.disconnect();
      } catch {
        // ignore already stopped source
      }
      activeBufferSourceRef.current = null;
    }
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.onended = null;
      audioRef.current.onerror = null;
      try {
        audioRef.current.currentTime = 0;
      } catch {
        // ignore InvalidStateError before metadata loads
      }
    }
  }, []);

  useEffect(() => {
    const cache = ttsCacheRef.current;
    return () => {
      autoPracticeRef.current = false;
      clearLiveMonitor();
      stopAudio();
      stopCoachSpeech();
      for (const entry of cache.values()) {
        if (entry.src.startsWith('blob:')) URL.revokeObjectURL(entry.src);
      }
      cache.clear();
      if (speechRecRef.current) {
        try {
          speechRecRef.current.stop();
        } catch {
          // ignore
        }
      }
      if (mediaRecRef.current && mediaRecRef.current.state !== 'inactive') {
        try {
          mediaRecRef.current.stream?.getTracks().forEach((tr) => tr.stop());
          mediaRecRef.current.stop();
        } catch {
          // ignore
        }
      }
    };
  }, [clearLiveMonitor, stopAudio, stopCoachSpeech]);

  const getSpokenTextForItem = useCallback((item: NooraniyaItem, modeOverride?: 'direct' | 'spelling') => {
    const mode = modeOverride ?? playbackRef.current.readingMode;
    return (mode === 'spelling' && item.spellingArabic ? item.spellingArabic : item.ttsArabic) ?? '';
  }, []);

  // Unlock Web Audio silently on first pointer touch so audio starts immediately without gesture stalls
  useEffect(() => {
    const onFirstGesture = () => {
      unlockNooraniyaAudioCtx();
    };
    window.addEventListener('pointerdown', onFirstGesture, { once: true, passive: true });
    window.addEventListener('keydown', onFirstGesture, { once: true, passive: true });
    return () => {
      window.removeEventListener('pointerdown', onFirstGesture);
      window.removeEventListener('keydown', onFirstGesture);
    };
  }, []);

  const fetchOrGetTileAudioSrc = useCallback(
    async (
      ttsText: string,
      voiceOverride?: NooraniyaVoice,
      modeOverride?: NooraniyaTimingMode,
      opts?: { isPrewarm?: boolean }
    ): Promise<NooraniyaAudioEntry | null> => {
      const clean = ttsText.trim();
      const voice = voiceOverride ?? playbackRef.current.reciterVoice;
      const timingMode = modeOverride ?? 'letter';
      if (!clean) return null;
      const cacheKey = `${voice}|${timingMode}|${clean}`;
      const cached = ttsCacheRef.current.get(cacheKey);
      if (cached) {
        preDecodeIntoEntry(cached);
        return cached;
      }

      const existingInflight = inflightAudioFetchRef.current.get(cacheKey);
      if (existingInflight) return existingInflight;

      const isPrewarm = Boolean(opts?.isPrewarm);
      const audioUrl = `/api/nooraniya/audio?text=${encodeURIComponent(clean)}&voice=${encodeURIComponent(voice)}&mode=${encodeURIComponent(timingMode)}&v=10`;

      const fetchPromise = (async (): Promise<NooraniyaAudioEntry | null> => {
        // 1) Instant persistent browser CacheStorage check (<5ms across reloads)
        const browserCache = await openNooraniyaBrowserCache();
        if (browserCache) {
          try {
            const diskHit = await browserCache.match(audioUrl);
            if (diskHit) {
              const mime = diskHit.headers.get('content-type') || 'audio/wav';
              const arrayBuffer = await diskHit.arrayBuffer();
              if (isValidAudioBinary(arrayBuffer, mime)) {
                const blob = new Blob([arrayBuffer], { type: mime });
                const objUrl = URL.createObjectURL(blob);
                const entry: NooraniyaAudioEntry = { src: objUrl, arrayBuffer };
                ttsCacheRef.current.set(cacheKey, entry);
                preDecodeIntoEntry(entry);
                return entry;
              }
            }
          } catch {
            // proceed to network
          }
        }

        const maxAttempts = isPrewarm ? 1 : 2;
        for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
          if (attempt > 0) {
            await new Promise((r) => window.setTimeout(r, 120));
          }
          const controller = new AbortController();
          const timeoutId = window.setTimeout(() => controller.abort(), isPrewarm ? 8500 : 10000);
          try {
            const res = await fetch(audioUrl, {
              signal: controller.signal,
              headers: isPrewarm ? { 'x-nooraniya-prewarm': '1' } : undefined,
            });
            if (res.ok) {
              const mime = res.headers.get('content-type') || 'audio/wav';
              const arrayBuffer = await res.arrayBuffer();
              if (isValidAudioBinary(arrayBuffer, mime)) {
                if (browserCache) {
                  void browserCache
                    .put(
                      audioUrl,
                      new Response(arrayBuffer.slice(0), {
                        status: 200,
                        headers: { 'Content-Type': mime || 'audio/wav' },
                      })
                    )
                    .catch(() => {});
                }
                const blob = new Blob([arrayBuffer], { type: mime || 'audio/wav' });
                const objUrl = URL.createObjectURL(blob);
                const entry: NooraniyaAudioEntry = { src: objUrl, arrayBuffer };
                ttsCacheRef.current.set(cacheKey, entry);
                preDecodeIntoEntry(entry);
                return entry;
              }
            }
          } catch (err) {
            if (err instanceof DOMException && err.name === 'AbortError' && isPrewarm) {
              return null;
            }
          } finally {
            window.clearTimeout(timeoutId);
          }
        }

        if (isPrewarm) return null;

        try {
          const res = await apiFetch<{ audioBase64?: string; mimeType?: string }>('/api/nooraniya/speak', {
            method: 'POST',
            body: JSON.stringify({ text: clean, voice, mode: timingMode, prewarm: false }),
          });
          if (res.audioBase64) {
            const mime = res.mimeType || 'audio/wav';
            const arrayBuffer = decodeBase64ToArrayBuffer(res.audioBase64);
            if (arrayBuffer && isValidAudioBinary(arrayBuffer, mime)) {
              if (browserCache) {
                void browserCache
                  .put(
                    audioUrl,
                    new Response(arrayBuffer.slice(0), {
                      status: 200,
                      headers: { 'Content-Type': mime },
                    })
                  )
                  .catch(() => {});
              }
              const src = `data:${mime};base64,${res.audioBase64}`;
              const entry: NooraniyaAudioEntry = { src, arrayBuffer };
              ttsCacheRef.current.set(cacheKey, entry);
              preDecodeIntoEntry(entry);
              return entry;
            }
          }
        } catch {
          // handled by caller
        }
        return null;
      })();

      inflightAudioFetchRef.current.set(cacheKey, fetchPromise);
      try {
        return await fetchPromise;
      } finally {
        inflightAudioFetchRef.current.delete(cacheKey);
      }
    },
    []
  );

  // Gentle 2-lane deferred pre-warm for first 6 tiles when lesson opens (never blocks clicks or startup)
  useEffect(() => {
    let cancelled = false;
    const windowItems = activeLesson.items.slice(0, 6);

    const warmGentle = async () => {
      let nextIdx = 0;
      const runWorker = async () => {
        while (!cancelled && nextIdx < windowItems.length) {
          const item = windowItems[nextIdx];
          nextIdx += 1;
          while (interactiveFetchCountRef.current > 0) {
            if (cancelled) return;
            await new Promise((r) => window.setTimeout(r, 80));
          }
          const spoken = getSpokenTextForItem(item, readingMode).trim();
          const timingMode = getTimingModeForItem(item, lessonNumber, readingMode);
          const key = `${reciterVoice}|${timingMode}|${spoken}`;
          if (!spoken || ttsCacheRef.current.has(key)) continue;
          const t0 = performance.now();
          await fetchOrGetTileAudioSrc(spoken, reciterVoice, timingMode, { isPrewarm: true });
          if (cancelled) return;
          const elapsed = performance.now() - t0;
          await new Promise((r) => window.setTimeout(r, elapsed < 80 ? 15 : 80));
        }
      };
      await Promise.all([runWorker(), runWorker()]);
    };

    const timer = window.setTimeout(() => {
      if (!cancelled) void warmGentle();
    }, 450);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activeLesson.items, fetchOrGetTileAudioSrc, getSpokenTextForItem, lessonNumber, readingMode, reciterVoice]);

  // Pre-warm next 3 upcoming items in parallel during sequential lesson playback
  const prewarmUpcomingItems = useCallback(
    (currentItemId: string) => {
      if (!playbackRef.current.isPlaying || playbackRef.current.repeatScope !== 'lesson_each') {
        return;
      }
      const { items, lessonNumber: curLesson, readingMode: curReadingMode, reciterVoice: curVoice } =
        playbackRef.current;
      const idx = items.findIndex((i) => i.id === currentItemId);
      if (idx < 0) return;
      for (let offset = 1; offset <= 3; offset += 1) {
        const next = items[idx + offset];
        if (!next) break;
        const spoken = getSpokenTextForItem(next, curReadingMode).trim();
        const timingMode = getTimingModeForItem(next, curLesson, curReadingMode);
        const key = `${curVoice}|${timingMode}|${spoken}`;
        if (spoken && !ttsCacheRef.current.has(key)) {
          void fetchOrGetTileAudioSrc(spoken, curVoice, timingMode, { isPrewarm: true });
        }
      }
    },
    [fetchOrGetTileAudioSrc, getSpokenTextForItem]
  );

  const playSingleItemOnce = useCallback(
    async (item: NooraniyaItem, speedOverride?: number, onFinished?: () => void) => {
      const mySeq = ++playbackSeqRef.current;
      const rate = speedOverride ?? playbackRef.current.playbackSpeed;
      const spokenText = getSpokenTextForItem(item);
      const timingMode = getTimingModeForItem(
        item,
        playbackRef.current.lessonNumber,
        playbackRef.current.readingMode
      );
      setAudioError('');
      const cacheKey = `${playbackRef.current.reciterVoice}|${timingMode}|${spokenText.trim()}`;
      const alreadyCached = ttsCacheRef.current.has(cacheKey);
      if (!alreadyCached) {
        setAudioLoading(true);
      }
      interactiveFetchCountRef.current += 1;
      let entry: NooraniyaAudioEntry | null = null;
      try {
        entry = await fetchOrGetTileAudioSrc(spokenText, playbackRef.current.reciterVoice, timingMode, {
          isPrewarm: false,
        });
      } finally {
        interactiveFetchCountRef.current = Math.max(0, interactiveFetchCountRef.current - 1);
      }
      if (playbackSeqRef.current !== mySeq) {
        setAudioLoading(false);
        return;
      }
      setAudioLoading(false);
      prewarmUpcomingItems(item.id);

      const handleAudioFailure = () => {
        if (playbackSeqRef.current !== mySeq) return;
        const broken = ttsCacheRef.current.get(cacheKey);
        if (broken) {
          if (broken.src.startsWith('blob:')) URL.revokeObjectURL(broken.src);
          ttsCacheRef.current.delete(cacheKey);
        }
        // Do not switch to mismatched device OS speechSynthesis voice — ask user to tap again if offline/busy
        const errMsg =
          langRef.current === 'ar'
            ? 'تعذر تشغيل الصوت الآن. اضغط مرة أخرى للمحاولة.'
            : langRef.current === 'en'
              ? 'Could not play audio for this box. Tap the box again to retry.'
              : 'ድምጹ አልተጫወተም — እባክዎ ሳጥኑን ደግመው ይጫኑ።';
        setAudioError(errMsg);
        toast.error(errMsg);
        stopAudio();
      };

      if (!entry) {
        handleAudioFailure();
        return;
      }

      let finished = false;
      const finishSafely = () => {
        if (finished || playbackSeqRef.current !== mySeq) return;
        finished = true;
        onFinished?.();
      };

      // Fast zero-latency path: Web Audio API when decoded buffer is already warm and context is running
      const ctx = getNooraniyaAudioCtx();
      if (ctx && entry.decodedBuffer) {
        try {
          if (ctx.state === 'suspended') {
            void ctx.resume().catch(() => {});
          }
          if (ctx.state === 'running') {
            if (activeBufferSourceRef.current) {
              try {
                activeBufferSourceRef.current.onended = null;
                activeBufferSourceRef.current.stop();
                activeBufferSourceRef.current.disconnect();
              } catch {
                // ignore
              }
              activeBufferSourceRef.current = null;
            }
            const source = ctx.createBufferSource();
            source.buffer = entry.decodedBuffer;
            source.playbackRate.value = rate;
            source.connect(ctx.destination);
            source.onended = () => {
              if (activeBufferSourceRef.current === source) {
                activeBufferSourceRef.current = null;
              }
              finishSafely();
            };
            activeBufferSourceRef.current = source;
            source.start(0);
            return;
          }
        } catch {
          // Fall back to immediate HTMLAudioElement below
        }
      }

      // Immediate HTMLAudioElement playback (no blocking 600ms resume/decode wait)
      preDecodeIntoEntry(entry);
      const audio = audioRef.current ?? new Audio();
      audioRef.current = audio;
      audio.pause();
      audio.onended = finishSafely;
      audio.onerror = () => {
        if (playbackSeqRef.current === mySeq) {
          handleAudioFailure();
        }
      };
      audio.src = entry.src;
      audio.playbackRate = rate;
      try {
        await audio.play();
      } catch {
        handleAudioFailure();
      }
    },
    [fetchOrGetTileAudioSrc, getSpokenTextForItem, prewarmUpcomingItems, stopAudio, toast]
  );

  const playLoopStep = useCallback(
    async (item: NooraniyaItem, repIndex: number, scope: 'item' | 'lesson_each', sessionId: number) => {
      if (loopSessionRef.current !== sessionId) return;
      if (loopTimerRef.current !== null) {
        window.clearTimeout(loopTimerRef.current);
        loopTimerRef.current = null;
      }
      playbackRef.current.isPlaying = true;
      playbackRef.current.selectedItemId = item.id;
      playbackRef.current.currentRepeatDone = repIndex;
      playbackRef.current.repeatScope = scope;
      setSelectedItemId(item.id);
      setCurrentRepeatDone(repIndex);
      setRepeatScope(scope);
      setIsPlaying(true);

      await playSingleItemOnce(item, undefined, () => {
        const state = playbackRef.current;
        if (!state.isPlaying || loopSessionRef.current !== sessionId) return;

        if (repIndex < state.repeatTarget) {
          loopTimerRef.current = window.setTimeout(() => {
            loopTimerRef.current = null;
            if (playbackRef.current.isPlaying && loopSessionRef.current === sessionId) {
              void playLoopStep(item, repIndex + 1, scope, sessionId);
            }
          }, 90);
          return;
        }

        if (scope === 'lesson_each') {
          const idx = state.items.findIndex((i) => i.id === item.id);
          if (idx >= 0 && idx + 1 < state.items.length) {
            const nextItem = state.items[idx + 1];
            loopTimerRef.current = window.setTimeout(() => {
              loopTimerRef.current = null;
              if (playbackRef.current.isPlaying && loopSessionRef.current === sessionId) {
                void playLoopStep(nextItem, 1, scope, sessionId);
              }
            }, 140);
            return;
          }
        }

        stopAudio();
      });
    },
    [playSingleItemOnce, stopAudio]
  );

  // Quick click on a Nooraniya box: unlocks Web Audio synchronously & plays teacher pronunciation clearly
  const handleSelectAndSpeakBox = useCallback(
    (item: NooraniyaItem) => {
      autoPracticeRef.current = false;
      stopAudio();
      stopCoachSpeech();
      unlockNooraniyaAudioCtx();
      setRepeatScope('item');
      setCurrentRepeatDone(1);
      setSelectedItemId(item.id);
      setStopAlert(null);
      setOver3Blocked(false);
      void playSingleItemOnce(item, playbackSpeed);
    },
    [playSingleItemOnce, playbackSpeed, stopAudio, stopCoachSpeech]
  );

  const warmCoachPresets = useCallback(async (targetLang: 'am' | 'ar' | 'en', isCancelled?: () => boolean) => {
    const kinds = [
      'retry_please',
      'start_practice',
      'listen_correct',
      'completed_next',
      'nooraniya_rule',
      'nooraniya_skipped',
    ] as const;
    const browserCache = await openNooraniyaBrowserCache();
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
              if (blob.size > 100) {
                coachPresetCacheRef.current.set(key, URL.createObjectURL(blob));
                continue;
              }
            }
          }
          const resp = await fetch(clipUrl);
          if (resp.ok && !isCancelled?.()) {
            const blob = await resp.blob();
            if (blob.type.toLowerCase().startsWith('audio/') && blob.size > 100) {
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
          // retry on demand
        } finally {
          coachPresetWarmingRef.current.delete(key);
        }
      }
    };
    await Promise.all([worker(), worker()]);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (!cancelled) void warmCoachPresets(lang, () => cancelled);
    }, 1000);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [lang, warmCoachPresets]);

  // Play crisp clear model correction for active (or overridden skipped) box & invoke onFinished when done
  const playSlowModelCorrection = useCallback(
    (overrideItem?: NooraniyaItem, onFinished?: () => void) => {
      const target = overrideItem ?? activeItemRef.current ?? activeItem;
      if (!target) {
        onFinished?.();
        return;
      }
      stopAudio();
      unlockAudioElement(audioRef.current);
      let doneCalled = false;
      let timer: number | null = null;
      const doneSafely = () => {
        if (doneCalled) return;
        doneCalled = true;
        if (timer !== null) window.clearTimeout(timer);
        onFinished?.();
      };
      timer = window.setTimeout(doneSafely, 12_000);
      void playSingleItemOnce(target, 1.0, doneSafely);
    },
    [activeItem, playSingleItemOnce, stopAudio]
  );

  // Play cached preset clip cleanly (retry_please / listen_correct / start_practice / completed_next)
  const playCachedCoachClip = useCallback(
    async (
      kind:
        | 'retry_please'
        | 'listen_correct'
        | 'start_practice'
        | 'completed_next'
        | 'nooraniya_rule'
        | 'nooraniya_skipped',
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

  // Speak practical "how to fix" guidance via cached Gemini TTS with graceful preset/browser fallback
  const playCoachGuidanceVoice = useCallback(
    async (
      spokenText: string,
      targetLang: 'am' | 'ar' | 'en',
      onFinished?: () => void,
      fallbackKind: 'retry_please' | 'nooraniya_rule' | 'nooraniya_skipped' = 'retry_please'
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
            new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 6000)),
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

  // Full guided teacher correction sequence: "እባክዎ ትክክለኛውን ንባብ ያድምጡ" -> teacher audio -> "እባክዎ ልምምድ ይጀምሩ"
  const playGuidedTeacherWithPracticePrompt = useCallback(
    async (opts?: {
      targetLang?: 'am' | 'ar' | 'en';
      overrideItem?: NooraniyaItem;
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
        playSlowModelCorrection(opts?.overrideItem, playStartPromptStep);
      };

      setAiCoachFeedback(listenPrompt);
      await playCachedCoachClip('listen_correct', targetLang, listenPrompt, playModelStep);
    },
    [playCachedCoachClip, playSlowModelCorrection, stopCoachSpeech]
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
  // After 3 failed attempts (> 3) -> say "እባክዎ ትክክለኛውን ንባብ ያድምጡ" -> teacher speaks -> say "እባክዎ ልምምድ ይጀምሩ" -> reset & auto-resume mic!
  const triggerImmediateStop = useCallback(
    (opts: {
      kind: 'rule' | 'skipped' | 'over3' | 'word';
      rules?: string[];
      jumpedToArabic?: string | null;
      detailOverride?: string;
      expectedItemOverride?: NooraniyaItem;
      forceTeacherNow?: boolean;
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

      const attempt = opts.forceTeacherNow ? 4 : mistakeRetryCountRef.current + 1;
      mistakeRetryCountRef.current = attempt;
      setMistakeCount(Math.min(3, attempt));

      playTirrAlertSound();

      const targetItem = opts.expectedItemOverride ?? activeItem;
      if (targetItem && targetItem.id !== activeItem?.id) {
        setSelectedItemId(targetItem.id);
      }

      const expectedArabic = targetItem?.arabic ?? '';
      const expectedPhonetic = targetItem?.phonetic ?? '';
      const rulesList = opts.rules?.filter(Boolean) ?? [];

      const howToFixGuidance =
        opts.detailOverride?.trim() ||
        buildHowToFixGuidance({
          ruleHint: rulesList[0] || activeLesson.ruleFocus || '',
          targetText: expectedArabic,
          phoneticHint: expectedPhonetic,
          skipped: opts.kind === 'skipped',
          lang: activeLang,
        });

      if (attempt <= 3) {
        setOver3Blocked(false);
        const retryTitle =
          activeLang === 'ar'
            ? `تصحيح النطق (${attempt}/3)`
            : activeLang === 'en'
              ? `Correction (${attempt}/3)`
              : `ትክክል አይደለም — ደግመው ይሞክሩ (${attempt}/3)`;

        setStopAlert({
          kind: 'retry',
          attemptNum: attempt,
          title: retryTitle,
          detail: howToFixGuidance,
          expectedArabic,
          expectedPhonetic,
          rules: rulesList,
          jumpedToArabic: opts.jumpedToArabic ?? null,
        });
        setAiCoachFeedback(howToFixGuidance);

        const fallbackKind =
          opts.kind === 'skipped'
            ? 'nooraniya_skipped'
            : opts.kind === 'rule'
              ? 'nooraniya_rule'
              : 'retry_please';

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
            howToFixGuidance,
            activeLang,
            () => {
              if (!shouldResumeAfter || !autoPracticeRef.current) return;
              if (targetItem) {
                playSlowModelCorrection(targetItem, scheduleResumeAfterCorrection);
              } else {
                scheduleResumeAfterCorrection();
              }
            },
            fallbackKind
          );
        }, 90);
        return;
      }

      // Attempt > 3: Calmly play "እባክዎ ትክክለኛውን ንባብ ያድምጡ" -> teacher -> "እባክዎ ልምምድ ይጀምሩ"
      setOver3Blocked(true);
      window.setTimeout(() => playOver3LimitChime(), 130);

      const title =
        activeLang === 'ar'
          ? 'من فضلك استمع إلى التلاوة الصحيحة بهدوء'
          : activeLang === 'en'
            ? 'Let us listen calmly to the teacher together'
            : 'እባክዎ ትክክለኛውን ንባብ ያድምጡ';

      const detail =
        opts.detailOverride?.trim() ||
        `${howToFixGuidance} — «${expectedArabic}» (${expectedPhonetic})`;

      setStopAlert({
        kind: 'over3',
        title,
        detail,
        expectedArabic,
        expectedPhonetic,
        rules: rulesList,
        jumpedToArabic: opts.jumpedToArabic ?? null,
      });
      setAiCoachFeedback(detail);

      window.setTimeout(() => {
        void playGuidedTeacherWithPracticePrompt({
          targetLang: activeLang,
          overrideItem: targetItem,
          onAllFinished: () => {
            mistakeRetryCountRef.current = 0;
            setMistakeCount(0);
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
      activeItem,
      activeLesson.ruleFocus,
      clearLiveMonitor,
      playCoachGuidanceVoice,
      playGuidedTeacherWithPracticePrompt,
      playSlowModelCorrection,
      stopCoachSpeech,
    ]
  );

  const registerMistake = useCallback(
    (label: string) => {
      setMistakeNotes((prev) => [label, ...prev].slice(0, 6));
      triggerImmediateStop({ kind: 'word', detailOverride: label });
    },
    [triggerImmediateStop]
  );

  const buildOtherItemsPayload = useCallback(
    (overrideItem?: NooraniyaItem | null) => {
      const target = overrideItem ?? activeItemRef.current ?? activeItem;
      if (!target) return [];
      const curIdx = activeLesson.items.findIndex((it) => it.id === target.id);
      if (curIdx < 0) return [];
      return activeLesson.items
        .slice(curIdx + 1, curIdx + 17)
        .map((it) => ({
          id: it.id,
          arabic: it.arabic,
          phonetic: it.phonetic,
        }));
    },
    [activeItem, activeLesson.items]
  );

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

  const handleMatchedItemProgress = useCallback(
    (completedItem: NooraniyaItem, transcribedArabic?: string) => {
      if (lastCompletedNooraniyaIdRef.current === completedItem.id) return;
      lastCompletedNooraniyaIdRef.current = completedItem.id;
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
      setOver3Blocked(false);
      setStopAlert(null);
      setCelebrationBurstId((b) => b + 1);

      const curIdx = activeLesson.items.findIndex((i) => i.id === completedItem.id);
      const nextItem = curIdx >= 0 ? activeLesson.items[curIdx + 1] : undefined;
      setMatchedItemIds((prev) => (prev.includes(completedItem.id) ? prev : [...prev, completedItem.id]));
      if (nextItem) {
        activeItemRef.current = nextItem;
        setSelectedItemId(nextItem.id);
      }
      const activeLang = langRef.current;
      const successMsg =
        activeLang === 'ar'
          ? 'صحيح، اقرأ التالي.'
          : activeLang === 'en'
            ? 'Correct, read the next one.'
            : 'ትክክል ነው፣ ቀጣዩን ያንብቡ።';
      setAiCoachFeedback(successMsg);
      toast.success(successMsg);
      void playCompletedNextClip(activeLang, successMsg, () => {
        if (nextItem) {
          playSlowModelCorrection(nextItem, () => {
            if (shouldResume && autoPracticeRef.current) {
              scheduleActiveResume(150);
            } else {
              autoPracticeRef.current = false;
            }
          });
        } else {
          autoPracticeRef.current = false;
        }
      });
    },
    [activeLesson.items, clearLiveMonitor, playCompletedNextClip, playSlowModelCorrection, scheduleActiveResume, toast]
  );

  const stopListeningAndVerify = useCallback(
    async (verifyWithAi: boolean) => {
      if (!verifyWithAi) {
        autoPracticeRef.current = false;
      }
      const wavSnapshot = verifyWithAi
        ? pcmCaptureRef.current?.exportWavBase64({ maxSeconds: 22, minSeconds: 0.35, minRms: 0.0008 }) ?? null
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

      const currentItem = activeItemRef.current ?? activeItem;
      if (!verifyWithAi || !currentItem) return;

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
        if (autoPracticeRef.current) scheduleActiveResume(200);
        return;
      }

      setAiChecking(true);
      try {
        const activeLang = langRef.current;
        const lessonTitle =
          activeLang === 'ar'
            ? activeLesson.title_ar
            : activeLang === 'en'
              ? activeLesson.title_en
              : activeLesson.title_am;

        const res = await apiFetch<{
          matched: boolean;
          hasMistake: boolean;
          ruleViolated?: boolean;
          violatedRules?: string[];
          itemSkipped?: boolean;
          jumpedToItemArabic?: string | null;
          transcribedArabic: string;
          mistakeCountEstimate: number;
          feedback: string;
        }>('/api/nooraniya/check-recitation', {
          method: 'POST',
          body: JSON.stringify({
            audioBase64: base64,
            mimeType,
            lessonTitle,
            ruleFocus: activeLesson.ruleFocus,
            expectedArabic: currentItem.arabic,
            expectedPhonetic: currentItem.phonetic,
            expectedSpelling:
              playbackRef.current.readingMode === 'spelling' ? currentItem.spellingArabic : undefined,
            readingMode: playbackRef.current.readingMode,
            followingItems: buildOtherItemsPayload(currentItem),
            lang: activeLang,
          }),
        });

        if (res.transcribedArabic) {
          setSpokenTranscript(res.transcribedArabic);
        }

        if (!res.transcribedArabic?.trim()) {
          // Stay smoothly active rather than stopping on quiet sound
          if (autoPracticeRef.current) {
            scheduleActiveResume(180);
          }
          return;
        }

        if (res.feedback) {
          setAiCoachFeedback(res.feedback);
        }

        if (res.itemSkipped) {
          triggerImmediateStop({
            kind: 'skipped',
            jumpedToArabic: res.jumpedToItemArabic ?? null,
            detailOverride: res.feedback,
            expectedItemOverride: currentItem,
          });
          return;
        }

        if (res.ruleViolated) {
          if (res.violatedRules?.length) {
            setMistakeNotes((prev) => [...res.violatedRules!, ...prev].slice(0, 6));
          }
          triggerImmediateStop({
            kind: 'rule',
            rules: res.violatedRules,
            detailOverride: res.feedback,
            expectedItemOverride: currentItem,
          });
          return;
        }

        if (res.hasMistake) {
          setMistakeNotes((prev) => [res.feedback || currentItem.arabic, ...prev].slice(0, 6));
          triggerImmediateStop({
            kind: 'word',
            detailOverride: res.feedback,
            expectedItemOverride: currentItem,
          });
        } else if (res.matched) {
          handleMatchedItemProgress(currentItem, res.transcribedArabic);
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
      activeItem,
      activeLesson.ruleFocus,
      activeLesson.title_am,
      activeLesson.title_ar,
      activeLesson.title_en,
      buildOtherItemsPayload,
      clearLiveMonitor,
      handleMatchedItemProgress,
      scheduleActiveResume,
      triggerImmediateStop,
    ]
  );

  const startListening = useCallback(async () => {
    const startItem = activeItemRef.current ?? activeItem;
    if (!startItem) return;
    stopAudio();
    stopCoachSpeech();
    clearLiveMonitor();
    if (!coachAudioRef.current) {
      coachAudioRef.current = new Audio();
    }
    if (!audioRef.current) {
      audioRef.current = new Audio();
    }
    unlockAudioElement(coachAudioRef.current);
    unlockAudioElement(audioRef.current);
    void warmCoachPresets(langRef.current);
    setOver3Blocked(false);
    setStopAlert(null);
    setAiCoachFeedback('');
    setSpokenTranscript('');
    lastSkipSigRef.current = '';
    lastCompletedNooraniyaIdRef.current = null;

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
          lang === 'ar'
            ? 'يلزم السماح بالميكروفون للاستماع إلى نطقك.'
            : lang === 'en'
              ? 'Microphone permission is needed to listen to your pronunciation.'
              : 'አነባበብዎን ለማዳመጥ የማይክሮፎን ፍቃድ ያስፈልጋል።'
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

    const startItemIdx = Math.max(0, activeLesson.items.findIndex((it) => it.id === startItem.id));
    liveItemIdxRef.current = startItemIdx;
    const activeLangInit = langRef.current;
    const lessonTitleInit =
      activeLangInit === 'ar'
        ? activeLesson.title_ar
        : activeLangInit === 'en'
          ? activeLesson.title_en
          : activeLesson.title_am;

    // Open real-time Gemini Live transcription WebSocket for instant voice sync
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
          if (msg.type === 'final') {
            const curItem = activeItemRef.current ?? startItem;
            const curIdxNow = Math.max(
              0,
              activeLesson.items.findIndex((i) => i.id === curItem.id)
            );
            const seq = detectNooraniyaSequentialProgress(curIdxNow, activeLesson.items, combined);
            if (seq.skipped && seq.skippedItemIndex !== null && seq.jumpedToItemIndex !== null) {
              const skippedItemObj = activeLesson.items[seq.skippedItemIndex];
              const jumpedItemObj = activeLesson.items[seq.jumpedToItemIndex];
              const sig = `${skippedItemObj?.id ?? ''}:${jumpedItemObj?.id ?? ''}`;
              if (jumpedItemObj && sig !== lastSkipSigRef.current) {
                lastSkipSigRef.current = sig;
                triggerImmediateStop({
                  kind: 'skipped',
                  jumpedToArabic: jumpedItemObj.arabic,
                  expectedItemOverride: skippedItemObj,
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

    // Fast VAD-triggered rolling Gemini coach: sends clean 16kHz PCM WAV (never truncated WebM slices)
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
        if (sinceSpeechStart < 260) return;
        // Verify right when the student stops speaking (400ms silence) without mid-utterance stalls
        if (sinceLastSound < 400 && sinceSpeechStart < 4500) return;
        if (pcm && currentTotalSamples <= lastCheckedSamplesRef.current + 1800) return;
      } else {
        if (chunks.length < 4 || chunks.length === lastMonitorChunkCountRef.current) return;
        lastMonitorChunkCountRef.current = chunks.length;
      }

      let base64 = '';
      let mimeType = recorderMime;

      if (pcm) {
        const wav = pcm.exportWavBase64({ maxSeconds: 22, minSeconds: 0.35, minRms: 0.0008 });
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

      const expectedItemNow =
        activeLesson.items[liveItemIdxRef.current] ?? activeItemRef.current ?? startItem;
      const followingNow = buildOtherItemsPayload(expectedItemNow);

      const checkSoundMark = lastSoundAtRef.current;
      const checkSampleMark = currentTotalSamples;
      liveCheckInFlightRef.current = true;
      try {
        const res = await apiFetch<{
          matched: boolean;
          hasMistake: boolean;
          ruleViolated?: boolean;
          violatedRules?: string[];
          itemSkipped?: boolean;
          jumpedToItemArabic?: string | null;
          transcribedArabic: string;
          mistakeCountEstimate?: number;
          feedback: string;
        }>('/api/nooraniya/check-recitation', {
          method: 'POST',
          body: JSON.stringify({
            audioBase64: base64,
            mimeType,
            lessonTitle: lessonTitleInit,
            ruleFocus: activeLesson.ruleFocus,
            expectedArabic: expectedItemNow.arabic,
            expectedPhonetic: expectedItemNow.phonetic,
            expectedSpelling:
              playbackRef.current.readingMode === 'spelling'
                ? expectedItemNow.spellingArabic
                : undefined,
            readingMode: playbackRef.current.readingMode,
            followingItems: followingNow,
            isInProgress: true,
            lang: langRef.current,
          }),
        });

        if (!listeningActiveRef.current) return;
        lastCheckedSoundAtRef.current = Math.max(lastCheckedSoundAtRef.current, checkSoundMark);
        lastCheckedSamplesRef.current = Math.max(lastCheckedSamplesRef.current, checkSampleMark);
        speechDetectedAtRef.current = lastSoundAtRef.current > checkSoundMark ? Date.now() : 0;

        // Never complain or stop when quiet/noise-only
        if (!res.transcribedArabic || !res.transcribedArabic.trim()) return;

        const curIdxNow = Math.max(
          0,
          activeLesson.items.findIndex((i) => i.id === expectedItemNow.id)
        );
        const seqLive = detectNooraniyaSequentialProgress(
          curIdxNow,
          activeLesson.items,
          res.transcribedArabic
        );
        setSpokenTranscript(res.transcribedArabic);

        if (res.itemSkipped || seqLive?.skipped) {
          const skippedIdx =
            seqLive?.skipped && seqLive.skippedItemIndex !== null
              ? seqLive.skippedItemIndex
              : curIdxNow;
          const skippedItemObj = activeLesson.items[skippedIdx];
          triggerImmediateStop({
            kind: 'skipped',
            jumpedToArabic:
              res.jumpedToItemArabic ??
              (seqLive?.jumpedToItemIndex !== null && seqLive?.jumpedToItemIndex !== undefined
                ? activeLesson.items[seqLive.jumpedToItemIndex]?.arabic ?? null
                : null),
            detailOverride: res.feedback,
            expectedItemOverride: skippedItemObj,
          });
          return;
        }

        if (res.ruleViolated) {
          if (res.violatedRules?.length) {
            setMistakeNotes((prev) => [...res.violatedRules!, ...prev].slice(0, 6));
          }
          triggerImmediateStop({
            kind: 'rule',
            rules: res.violatedRules,
            detailOverride: res.feedback,
            expectedItemOverride: expectedItemNow,
          });
          return;
        }

        if (res.hasMistake) {
          setMistakeNotes((prev) => [res.feedback || expectedItemNow.arabic, ...prev].slice(0, 6));
          triggerImmediateStop({
            kind: 'word',
            detailOverride: res.feedback,
            expectedItemOverride: expectedItemNow,
          });
          return;
        }

        const expectedParts = expectedItemNow.arabic.trim().split(/\s+/).filter(Boolean).length;
        const spokenParts = normalizeArabicQuran(res.transcribedArabic).split(/\s+/).filter(Boolean).length;
        const expectedCompactLen = normalizeArabicQuran(expectedItemNow.arabic).replace(/\s+/g, '').length;
        const spokenCompactLen = normalizeArabicQuran(res.transcribedArabic).replace(/\s+/g, '').length;
        const completedMultiPartBox =
          expectedParts < 2 ||
          spokenParts >= expectedParts ||
          spokenCompactLen >= expectedCompactLen;

        if (res.matched && completedMultiPartBox) {
          handleMatchedItemProgress(expectedItemNow, res.transcribedArabic);
        }
      } catch {
        // Keep active listening seamlessly on transient errors
      } finally {
        liveCheckInFlightRef.current = false;
      }
    }, 100);

    // Real-time sequential 1 -> 2 -> 3 tracker & resilient auto-restart SpeechRecognition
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
          let fullDisplay = '';
          let finalOnly = '';
          for (let i = 0; i < ev.results.length; i++) {
            const seg = ev.results[i][0]?.transcript ?? '';
            fullDisplay += ' ' + seg;
            if (ev.results[i].isFinal) {
              finalOnly += ' ' + seg;
            }
          }
          setSpokenTranscript(fullDisplay.trim());

          const cleanFinal = finalOnly.trim();
          if (!cleanFinal) return;

          const seq = detectNooraniyaSequentialProgress(startItemIdx, activeLesson.items, cleanFinal);
          if (seq.skipped && seq.skippedItemIndex !== null && seq.jumpedToItemIndex !== null) {
            const skippedItemObj = activeLesson.items[seq.skippedItemIndex];
            const jumpedItemObj = activeLesson.items[seq.jumpedToItemIndex];
            const sig = `${skippedItemObj?.id ?? ''}:${jumpedItemObj?.id ?? ''}`;
            if (jumpedItemObj && sig !== lastSkipSigRef.current) {
              lastSkipSigRef.current = sig;
              triggerImmediateStop({
                kind: 'skipped',
                jumpedToArabic: jumpedItemObj.arabic,
                expectedItemOverride: skippedItemObj,
              });
            }
            return;
          }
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
        // MediaRecorder + VAD Gemini monitor keeps tracking actively
      }
    };
    launchSpeechRec();
  }, [
    activeItem,
    activeLesson.items,
    activeLesson.ruleFocus,
    activeLesson.title_am,
    activeLesson.title_ar,
    activeLesson.title_en,
    buildOtherItemsPayload,
    clearLiveMonitor,
    handleMatchedItemProgress,
    lang,
    stopAudio,
    stopCoachSpeech,
    toast,
    triggerImmediateStop,
    warmCoachPresets,
  ]);

  useEffect(() => {
    startListeningRef.current = startListening;
  }, [startListening]);

  const handleSaveBookmark = () => {
    if (!activeItem) return;
    const saved: NooraniyaBookmark = {
      lesson_number: activeLesson.number,
      item_id: activeItem.id,
      item_arabic: activeItem.arabic,
      repeat_count: repeatTarget,
      saved_at: new Date().toISOString(),
    };
    setBookmark(saved);
    try {
      window.localStorage.setItem(LOCAL_NOORANIYA_BOOKMARK_KEY, JSON.stringify(saved));
    } catch {
      // ignore
    }
    toast.success(
      lang === 'ar'
        ? `تم حفظ علامة التوقف عند الدرس ${activeLesson.number}: «${activeItem.arabic}»`
        : lang === 'en'
          ? `Study marker saved at Lesson ${activeLesson.number}: «${activeItem.arabic}»`
          : `ያቆሙበት ምልክት በትምህርት ${activeLesson.number} («${activeItem.arabic}») ተቀምጧል!`
    );
  };

  const paperStyles =
    paperTheme === 'night'
      ? 'bg-[#12192B] text-white border-[#D4AF37]/30'
      : paperTheme === 'white'
        ? 'bg-white text-slate-900 border-stone-200'
        : 'bg-[#FCF7EB] text-[#1A2E28] border-[#D8C79D]';

  const hasSession = Boolean(getStoredToken());

  const L = {
    title:
      lang === 'ar'
        ? 'القاعدة النورانية بالصوت والألوان'
        : lang === 'en'
          ? 'Al-Qaida Al-Nooraniya — Color, Audio & Live Coach'
          : 'አል-ቃዒዳ አን-ኑራኒያ — በከለር፣ በድምጽ እና ስህተት አራሚ',
    subtitle:
      lang === 'ar'
        ? '١٧ درساً كاملاً ملوناً حسب أحكام المخارج والتجويد، بصوت معلم موحد (مرة واحدة دون تكرار أو ٣ إلى ٢٠ مرة)، ومدرب نطق لطيف ومشجع.'
        : lang === 'en'
          ? 'All 17 classic lessons color-coded by Makharij & Tajweed rules, one consistent teacher voice (1x without repeat or 3x–20x loops), warm encouraging mentor, and bookmarks.'
          : '17ቱም የኑራኒያ ትምህርቶች በቀለም የተከፋፈሉ፣ አንድ ወጥና ግልጽ የአረብኛ መምህር ድምጽ (መደጋገም ለማይፈልግ ከ1x ወይም ከ3x–20x)، በፍቅር የሚያርም አጋዥ እና ያቆሙበት ምልክት።',
    backHome: lang === 'ar' ? 'الرئيسية' : lang === 'en' ? 'Home' : 'ወደ ዋና ገጽ',
    quranLink: lang === 'ar' ? 'القرآن للجميع' : lang === 'en' ? 'Quran for All' : 'ቁርዓን ለሁሉም',
    resumeTitle: lang === 'ar' ? 'علامة التوقف:' : lang === 'en' ? 'Last Study Spot:' : 'ያቆሙበት ምልክት፦',
    resumeBtn: lang === 'ar' ? 'استئناف التوقف' : lang === 'en' ? 'Resume Spot' : 'ካቆሙበት ቀጥል',
    markStopBtn: lang === 'ar' ? 'ضع علامة التوقف هنا' : lang === 'en' ? 'Mark Stop Here' : 'እዚህ ጋር አቁሜያለሁ',
    lessonLabel: lang === 'ar' ? 'الدرس' : lang === 'en' ? 'Lesson' : 'ትምህርት',
    listenOne: lang === 'ar' ? 'استمع مرة' : lang === 'en' ? 'Hear Once' : 'አንዴ አዳምጥ',
    playRepeat: lang === 'ar' ? 'تكرار الخانة' : lang === 'en' ? 'Repeat Box' : 'ደጋግሞ አጫውት',
    playLesson: lang === 'ar' ? 'تشغيل الدرس كاملاً' : lang === 'en' ? 'Play Full Lesson' : 'ሙሉ ትምህርቱን አጫውት',
    stopLabel: lang === 'ar' ? 'إيقاف' : lang === 'en' ? 'Stop' : 'አቁም',
    startMic: lang === 'ar' ? 'ابدأ القراءة والمصحح' : lang === 'en' ? 'Start Mic Corrector' : 'ማይክ ከፍተህ ቅራ',
    stopVerify: lang === 'ar' ? 'إيقاف وفحص' : lang === 'en' ? 'Stop & AI Verify' : 'አቁም እና በAI አረጋግጥ',
    resetMistakes: lang === 'ar' ? 'تصفير الأخطاء' : lang === 'en' ? 'Reset Counter' : 'ስህተት አጽዳ',
  };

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
              <Link to="/quran" className="shrink-0 whitespace-nowrap text-[#F0CE68] hover:text-white hover:underline underline-offset-4">
                {L.quranLink}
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
                to={hasSession ? '/app/student/nooraniya' : '/'}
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
        {/* Bookmark Banner */}
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-gold/50 bg-card px-4 py-3.5 shadow-soft">
          <div className="flex items-center gap-3">
            <BookmarkCheck className="size-5 shrink-0 text-primary" />
            <div>
              <p className="text-xs font-medium text-muted-foreground">{L.resumeTitle}</p>
              {bookmark ? (
                <p className="text-sm font-semibold text-foreground">
                  {L.lessonLabel} {bookmark.lesson_number} ·{' '}
                  <span dir="rtl" className="font-arabic text-base text-primary">
                    {bookmark.item_arabic}
                  </span>
                </p>
              ) : (
                <p className="text-xs text-muted-foreground">
                  {lang === 'ar'
                    ? 'اختر أي مربع ثم اضغط "ضع علامة التوقف هنا" لحفظ موضعك.'
                    : lang === 'en'
                      ? 'Select any lesson box and click "Mark Stop Here" to save your position.'
                      : 'ማንኛውንም የኑራኒያ ሳጥን መርጠው "እዚህ ጋር አቁሜያለሁ" ሲጫኑ ያቆሙበት ይቀመጣል።'}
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
                  setLessonNumber(bookmark.lesson_number);
                  setSelectedItemId(bookmark.item_id);
                  setRepeatTarget(Math.max(1, bookmark.repeat_count || 3));
                  toast.success(L.resumeBtn);
                }}
              >
                <BookOpen className="size-3.5 text-primary" />
                {L.resumeBtn}
              </Button>
            )}
            <Button type="button" size="sm" onClick={handleSaveBookmark} disabled={!activeItem}>
              <Bookmark className="size-3.5" />
              {L.markStopBtn}
            </Button>
          </div>
        </div>

        {/* Two-Zone Studio: Left Interactive Colored Nooraniya Stage + Right Voice Corrector Deck */}
        <div className="grid items-start gap-6 lg:grid-cols-[1.45fr_1fr]">
          {/* ZONE 1: Colored Al-Qaida Al-Nooraniya Stage */}
          <section className="space-y-4">
            {/* Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card p-3.5 shadow-soft">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={lessonNumber <= 1}
                  onClick={() => {
                    stopAudio();
                    setLessonNumber((n) => Math.max(1, n - 1));
                  }}
                >
                  <ChevronLeft className="size-4 rtl:rotate-180" />
                </Button>
                <Select
                  value={String(lessonNumber)}
                  onChange={(e) => {
                    stopAudio();
                    setLessonNumber(Number(e.target.value) || 1);
                  }}
                  className="h-9 min-w-[230px] max-w-[300px] text-xs font-semibold"
                >
                  {NOORANIYA_LESSONS.map((l) => (
                    <option key={l.number} value={l.number}>
                      {l.number}. {lang === 'ar' ? l.title_ar : lang === 'en' ? l.title_en : l.title_am}
                    </option>
                  ))}
                </Select>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={lessonNumber >= NOORANIYA_LESSONS.length}
                  onClick={() => {
                    stopAudio();
                    setLessonNumber((n) => Math.min(NOORANIYA_LESSONS.length, n + 1));
                  }}
                >
                  <ChevronRight className="size-4 rtl:rotate-180" />
                </Button>
              </div>

              <div className="flex w-full items-center justify-between gap-2 sm:hidden">
                <button
                  type="button"
                  onClick={() => setMobileOptionsOpen((v) => !v)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-border bg-background px-3 text-xs font-semibold text-foreground"
                >
                  <Palette className="size-3.5 text-primary" />
                  <span>
                    {mobileOptionsOpen
                      ? lang === 'en'
                        ? 'Hide Options'
                        : 'ቅንብር ደብቅ'
                      : lang === 'en'
                        ? 'Colors & Sound Guide'
                        : 'ከለር · አነባበብ · መጠን'}
                  </span>
                </button>
                <span className="font-mono text-xs font-semibold text-primary tabular-nums">
                  {L.lessonLabel} {activeLesson.number}/17
                </span>
              </div>

              <div className={cn('flex-wrap items-center gap-2', mobileOptionsOpen ? 'flex w-full pt-1 sm:w-auto sm:pt-0' : 'hidden sm:flex')}>
                {/* Paper Themes */}
                <div className="flex items-center rounded-lg border border-border bg-background p-0.5">
                  <button
                    type="button"
                    onClick={() => setPaperTheme('parchment')}
                    className={cn(
                      'rounded-md px-2.5 py-1 text-xs font-medium',
                      paperTheme === 'parchment' ? 'bg-[#FCF7EB] text-[#1A2E28] shadow-soft' : 'text-muted-foreground'
                    )}
                    title="Parchment"
                  >
                    {lang === 'en' ? 'Mushaf' : lang === 'ar' ? 'ورقي' : 'ብራና'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaperTheme('white')}
                    className={cn(
                      'rounded-md px-2 py-1 text-xs',
                      paperTheme === 'white' ? 'bg-white text-slate-900 shadow-soft' : 'text-muted-foreground'
                    )}
                    title="White"
                  >
                    <Sun className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaperTheme('night')}
                    className={cn(
                      'rounded-md px-2 py-1 text-xs',
                      paperTheme === 'night' ? 'bg-slate-900 text-white shadow-soft' : 'text-muted-foreground'
                    )}
                    title="Night"
                  >
                    <Moon className="size-3.5" />
                  </button>
                </div>

                {/* Color Rule Toggle */}
                <Button
                  type="button"
                  size="sm"
                  variant={colorEnabled ? 'primary' : 'outline'}
                  onClick={() => setColorEnabled((v) => !v)}
                >
                  <Palette className="size-3.5" />
                  {lang === 'ar' ? 'ألوان' : lang === 'en' ? 'Colors' : 'ከለር'}
                </Button>

                {/* Phonetics Toggle */}
                <Button
                  type="button"
                  size="sm"
                  variant={showPhonetics ? 'secondary' : 'outline'}
                  onClick={() => setShowPhonetics((v) => !v)}
                >
                  {lang === 'ar' ? 'النطق' : lang === 'en' ? 'Sound Guide' : 'አነባበብ'}
                </Button>

                {/* Font Size */}
                <div className="flex items-center rounded-lg border border-border bg-background px-1">
                  <button
                    type="button"
                    onClick={() => setFontSizePx((s) => Math.max(24, s - 3))}
                    className="px-2 py-1 text-xs font-bold hover:text-primary"
                  >
                    A-
                  </button>
                  <button
                    type="button"
                    onClick={() => setFontSizePx((s) => Math.min(54, s + 3))}
                    className="px-2 py-1 text-xs font-bold hover:text-primary"
                  >
                    A+
                  </button>
                </div>
              </div>
            </div>

            {/* Mobile 1-Tap Quick Action Strip above Nooraniya tiles */}
            <div className="space-y-2.5 rounded-2xl border border-primary/25 bg-card p-3 shadow-soft lg:hidden">
              {activeItem && (
                <div className="flex items-center justify-between gap-3 px-1">
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold text-primary">
                      {L.lessonLabel} {activeLesson.number} · {activeItem.phonetic}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {lang === 'ar' ? activeItem.note_ar : lang === 'en' ? activeItem.note_en : activeItem.note_am}
                    </p>
                  </div>
                  <span dir="rtl" className="shrink-0 font-arabic text-2xl font-bold text-primary">
                    {activeItem.arabic}
                  </span>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  variant={isPlaying ? 'danger' : 'outline'}
                  className="min-h-[46px] w-full text-xs font-semibold"
                  disabled={!activeItem}
                  onClick={() => {
                    if (isPlaying) {
                      stopAudio();
                    } else if (activeItem) {
                      stopAudio();
                      unlockAudioElement(audioRef.current);
                      void playSingleItemOnce(activeItem, playbackSpeed);
                    }
                  }}
                >
                  {isPlaying ? <Square className="size-4 fill-current" /> : <Volume2 className="size-4 text-primary" />}
                  {isPlaying ? `${L.stopLabel} (${currentRepeatDone}/${repeatTarget})` : L.listenOne}
                </Button>

                {!isListening ? (
                  <Button
                    type="button"
                    className="min-h-[46px] w-full text-xs font-semibold"
                    disabled={!activeItem || aiChecking}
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
                    {L.stopVerify}
                  </Button>
                )}
              </div>

              {isListening && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-900">
                  <span className="truncate">
                    {lang === 'ar'
                      ? 'المدرب نشط الآن… اقرأ الآن'
                      : lang === 'en'
                        ? 'AI Coach Active… Read aloud'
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

            {/* Colored Nooraniya Board */}
            <div className={cn('rounded-3xl border-2 p-5 shadow-lift sm:p-7', paperStyles)}>
              {/* Lesson Title Header */}
              <div className="mb-5 border-b border-current/15 pb-4 text-center">
                <p
                  className={cn(
                    'text-xs font-semibold uppercase tracking-wider',
                    paperTheme === 'night' ? 'text-[#F0CE68]' : 'text-primary'
                  )}
                >
                  {L.lessonLabel} {activeLesson.number} / {NOORANIYA_LESSONS.length}
                </p>
                <h2 dir="rtl" className="mt-1 font-arabic text-2xl font-bold sm:text-3xl">
                  {activeLesson.title_ar}
                </h2>
                <p className="mt-1 text-sm font-semibold">
                  {lang === 'en' ? activeLesson.title_en : lang === 'am' ? activeLesson.title_am : activeLesson.title_ar}
                </p>
                <p className="mx-auto mt-1 max-w-2xl text-xs opacity-80">
                  {lang === 'ar'
                    ? activeLesson.desc_ar
                    : lang === 'en'
                      ? activeLesson.desc_en
                      : activeLesson.desc_am}
                </p>
              </div>

              {/* Interactive RTL Tile Grid */}
              <div dir="rtl" className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                {activeLesson.items.map((item) => {
                  const isSelected = activeItem?.id === item.id;
                  const isVerified = matchedItemIds.includes(item.id);
                  const ruleMeta = item.rule ? NOORANIYA_RULE_META[item.rule] : undefined;
                  const ruleColor = ruleMeta
                    ? paperTheme === 'night' ? ruleMeta.darkColor : ruleMeta.color
                    : undefined;
                  const note =
                    lang === 'ar' ? item.note_ar : lang === 'en' ? item.note_en : item.note_am;

                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleSelectAndSpeakBox(item)}
                      className={cn(
                        'group relative flex flex-col items-center justify-between rounded-2xl border p-3.5 text-center transition-all hover:-translate-y-0.5',
                        isSelected
                          ? paperTheme === 'night'
                            ? 'border-amber-400 bg-amber-500/15 ring-2 ring-amber-400 shadow-soft'
                            : 'border-primary bg-primary/10 ring-2 ring-primary shadow-soft'
                          : paperTheme === 'night'
                            ? 'border-slate-800 bg-slate-900/70 hover:border-slate-600'
                            : 'border-current/15 bg-white/55 hover:border-primary/50 hover:bg-white/90'
                      )}
                    >
                      {/* Top row: Rule dot + status */}
                      <div className="flex w-full items-center justify-between gap-1 text-[10px]">
                        <span
                          className="inline-flex items-center gap-1 font-semibold"
                          style={{ color: ruleColor }}
                        >
                          <span
                            className="size-2 shrink-0 rounded-full"
                            style={{ backgroundColor: ruleColor }}
                          />
                          {lang === 'ar'
                            ? ruleMeta?.label_ar?.split(' ')[0] ?? ''
                            : lang === 'en'
                              ? ruleMeta?.label_en?.split(' ')[0] ?? ''
                              : ruleMeta?.label_am?.split(' ')[0] ?? ''}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          {isVerified && (
                            <CheckCircle2
                              className={cn(
                                'size-3.5',
                                paperTheme === 'night' ? 'text-emerald-300' : 'text-emerald-600'
                              )}
                            />
                          )}
                          <span
                            aria-hidden="true"
                            className={cn(
                              'inline-flex size-6 items-center justify-center rounded-lg border transition-colors',
                              isSelected && isPlaying
                                ? paperTheme === 'night'
                                  ? 'border-amber-400/70 bg-amber-400/20 text-[#F0CE68]'
                                  : 'border-primary/40 bg-primary/15 text-primary'
                                : paperTheme === 'night'
                                  ? 'border-slate-700 bg-slate-800/80 text-slate-300 group-hover:border-amber-400/50 group-hover:text-[#F0CE68]'
                                  : 'border-current/15 bg-white/80 text-muted-foreground group-hover:border-primary/40 group-hover:text-primary'
                            )}
                          >
                            <Volume2
                              className={cn(
                                'size-3.5',
                                isSelected && isPlaying && 'animate-pulse'
                              )}
                            />
                          </span>
                        </span>
                      </div>

                      {/* Large Colored Arabic Glyph */}
                      <div
                        className="my-2 font-arabic font-bold leading-snug"
                        style={{ fontSize: `${fontSizePx}px` }}
                      >
                        <ColoredNooraniyaGlyphs
                          arabic={item.arabic}
                          colorEnabled={colorEnabled}
                          nightMode={paperTheme === 'night'}
                        />
                      </div>

                      {/* Phonetic & Rule Note */}
                      <div className="w-full space-y-0.5" dir="ltr">
                        {showPhonetics && (
                          <p className="text-xs font-semibold opacity-90">{item.phonetic}</p>
                        )}
                        <p className="line-clamp-2 text-[10px] leading-tight opacity-75" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
                          {note}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Color Rule Legend */}
              <div className="mt-6 border-t border-current/15 pt-4">
                <p className="mb-2.5 text-xs font-semibold opacity-80">
                  {lang === 'ar'
                    ? 'دليل ألوان النورانية والتجويد:'
                    : lang === 'en'
                      ? 'Nooraniya & Tajweed Color Guide:'
                      : 'የኑራኒያ እና ተጅዊድ ከለር መመሪያ፦'}
                </p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {(Object.keys(NOORANIYA_RULE_META) as NooraniyaRuleTag[]).map((ruleKey) => {
                    const meta = NOORANIYA_RULE_META[ruleKey];
                    const clr = paperTheme === 'night' ? meta.darkColor : meta.color;
                    return (
                      <div
                        key={ruleKey}
                        className="flex items-center gap-2 rounded-lg border border-current/10 px-2.5 py-1.5 text-[11px]"
                        style={{ backgroundColor: meta.bgTint }}
                      >
                        <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: clr }} />
                        <span className="font-medium leading-tight">
                          {lang === 'ar' ? meta.label_ar : lang === 'en' ? meta.label_en : meta.label_am}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </section>

          {/* ZONE 2: Teacher Audio Repetition (>=7x) + Live Pronunciation Corrector */}
          <aside className="space-y-5 lg:sticky lg:top-5">
            {/* Teacher Voice & >=7x Repeat Card */}
            <div className="rounded-3xl border border-border bg-card p-5 shadow-soft space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-foreground">
                  <Headphones className="size-5 text-primary" />
                  {lang === 'ar'
                    ? 'صوت المعلم والتكرار (١–٢٠ مرة)'
                    : lang === 'en'
                      ? 'Teacher Voice & Repeat (1x–20x)'
                      : 'የመምህር ድምጽ እና መደጋገም (1x–20x)'}
                </h2>
                {audioLoading && (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-primary">
                    <Loader2 className="size-3.5 animate-spin" />
                    {lang === 'ar' ? 'جاري التحميل…' : lang === 'en' ? 'Preparing…' : 'ድምጽ እየተዘጋጀ…'}
                  </span>
                )}
              </div>

              {/* Active Box Spotlight */}
              {activeItem && (
                <div className="space-y-2 rounded-2xl border border-primary/30 bg-muted/40 p-3.5">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-primary">
                        {L.lessonLabel} {activeLesson.number} · {activeItem.phonetic}
                      </p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {lang === 'ar'
                          ? activeItem.note_ar
                          : lang === 'en'
                            ? activeItem.note_en
                            : activeItem.note_am}
                      </p>
                    </div>
                    <div dir="rtl" className="shrink-0 font-arabic text-3xl font-bold text-primary">
                      <ColoredNooraniyaGlyphs
                        arabic={activeItem.arabic}
                        colorEnabled={colorEnabled}
                        nightMode={false}
                      />
                    </div>
                  </div>
                  {readingMode === 'spelling' && activeItem.spellingArabic && (
                    <p
                      dir="rtl"
                      className="rounded-xl border border-border/70 bg-background/70 px-3 py-1.5 font-arabic text-sm leading-relaxed text-foreground/90"
                    >
                      {activeItem.spellingArabic}
                    </p>
                  )}
                </div>
              )}

              {/* Reciter Voice & Reading Mode Selector */}
              <div className="space-y-2.5">
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground">
                    {lang === 'ar'
                      ? 'القارئ / المعلم (الأصوات)'
                      : lang === 'en'
                        ? 'Reciter / Teacher Voice'
                        : 'አንባቢ መምህር (ድምጽ)'}
                  </label>
                  <Select
                    value={reciterVoice}
                    onChange={(e) => {
                      const nextVoice = e.target.value as NooraniyaVoice;
                      stopAudio();
                      playbackRef.current.reciterVoice = nextVoice;
                      setReciterVoice(nextVoice);
                    }}
                    className="h-9 text-xs font-semibold"
                  >
                    {NOORANIYA_VOICES.map((v) => (
                      <option key={v.id} value={v.id}>
                        {lang === 'ar' ? v.label_ar : lang === 'en' ? v.label_en : v.label_am}
                      </option>
                    ))}
                  </Select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground">
                    {lang === 'ar' ? 'طريقة القراءة' : lang === 'en' ? 'Reading Style' : 'የአነባበብ ዘዴ'}
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        stopAudio();
                        playbackRef.current.readingMode = 'direct';
                        setReadingMode('direct');
                      }}
                      className={cn(
                        'rounded-lg border px-2 py-1.5 text-xs font-semibold transition-colors',
                        readingMode === 'direct'
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-border bg-background text-foreground hover:bg-muted'
                      )}
                    >
                      {lang === 'ar' ? 'نطق مباشر' : lang === 'en' ? 'Direct Sound' : 'ቀጥታ ንባብ'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        stopAudio();
                        playbackRef.current.readingMode = 'spelling';
                        setReadingMode('spelling');
                      }}
                      className={cn(
                        'rounded-lg border px-2 py-1.5 text-xs font-semibold transition-colors',
                        readingMode === 'spelling'
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-border bg-background text-foreground hover:bg-muted'
                      )}
                    >
                      {lang === 'ar' ? 'التهجّي النوراني' : lang === 'en' ? 'Nooraniya Spelling' : 'በተሐጂ (ቃዒዳ)'}
                    </button>
                  </div>
                </div>
              </div>

              {/* Repeat count selector (1x full no-repeat, or 3x–20x drill) & Speed */}
              <div className="space-y-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground">
                    {lang === 'ar'
                      ? 'عدد التكرار (١ بدون تكرار، ٣ فأكثر)'
                      : lang === 'en'
                        ? 'Repeats (1x = No Repeat, 3x+)'
                        : 'ድግግሞሽ (1x ያለ ድግግሞሽ / ከ3x ጀምሮ)'}
                  </label>
                  <div className="grid grid-cols-6 gap-1">
                    {[1, 3, 5, 7, 10, 20].map((cnt) => (
                      <button
                        key={cnt}
                        type="button"
                        onClick={() => setRepeatTarget(cnt)}
                        className={cn(
                          'rounded-lg border py-1.5 text-xs font-semibold transition-colors',
                          repeatTarget === cnt
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'border-border bg-background text-foreground hover:bg-muted'
                        )}
                      >
                        {cnt}x
                      </button>
                    ))}
                  </div>
                  {repeatTarget === 1 && (
                    <p className="mt-1 text-[11px] font-medium text-primary">
                      {lang === 'ar'
                        ? 'تم اختيار ١× — يمكنك الآن تشغيل الدرس كاملاً بالتتابع مرة واحدة دون تكرار.'
                        : lang === 'en'
                          ? '1x selected — click "Play Full Lesson" to listen straight through once without repeating.'
                          : '1x ተመርጧል — «ሙሉ ትምህርቱን አጫውት»ን በመጫን ያለ ድግግሞሽ ሙሉውን ማዳመጥ ይችላሉ።'}
                    </p>
                  )}
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground">
                    {lang === 'ar' ? 'السرعة' : lang === 'en' ? 'Speed' : 'ፍጥነት'}
                  </label>
                  <div className="grid grid-cols-3 gap-1">
                    {[0.75, 1, 1.25].map((sp) => (
                      <button
                        key={sp}
                        type="button"
                        onClick={() => setPlaybackSpeed(sp)}
                        className={cn(
                          'rounded-lg border py-1.5 text-xs font-semibold transition-colors',
                          playbackSpeed === sp
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'border-border bg-background text-foreground hover:bg-muted'
                        )}
                      >
                        {sp}x
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Playback Actions */}
              <div className="grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!activeItem}
                  onClick={() => {
                    if (!activeItem) return;
                    stopAudio();
                    unlockAudioElement(audioRef.current);
                    void playSingleItemOnce(activeItem, playbackSpeed);
                  }}
                >
                  <Volume2 className="size-3.5 text-primary" />
                  {L.listenOne}
                </Button>

                {isPlaying ? (
                  <Button type="button" size="sm" variant="danger" onClick={stopAudio}>
                    <Square className="size-3.5 fill-current" />
                    {L.stopLabel} ({currentRepeatDone}/{repeatTarget})
                  </Button>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    disabled={!activeItem}
                    onClick={() => {
                      if (!activeItem) return;
                      stopAudio();
                      unlockAudioElement(audioRef.current);
                      const sessionId = ++loopSessionRef.current;
                      void playLoopStep(activeItem, 1, 'item', sessionId);
                    }}
                  >
                    <Repeat className="size-3.5" />
                    {L.playRepeat} ({repeatTarget}x)
                  </Button>
                )}
              </div>

              <Button
                type="button"
                size="sm"
                variant="secondary"
                className="w-full"
                disabled={isPlaying || activeLesson.items.length === 0}
                onClick={() => {
                  const first = activeLesson.items[0];
                  if (!first) return;
                  stopAudio();
                  unlockAudioElement(audioRef.current);
                  const sessionId = ++loopSessionRef.current;
                  void playLoopStep(first, 1, 'lesson_each', sessionId);
                }}
              >
                <Play className="size-3.5" />
                {L.playLesson} ({repeatTarget}x)
              </Button>

              {audioError && (
                <p className="rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                  {audioError}
                </p>
              )}

              {isPlaying && (
                <div className="rounded-xl border border-primary/30 bg-primary/5 px-3 py-2 text-xs">
                  <div className="flex items-center justify-between font-semibold text-primary">
                    <span>
                      {repeatScope === 'lesson_each'
                        ? lang === 'ar'
                          ? 'تشغيل الدرس بالتتابع'
                          : lang === 'en'
                            ? 'Playing Full Lesson'
                            : 'ሙሉ ትምህርቱ እየተጫወተ ነው'
                        : lang === 'ar'
                          ? 'تكرار الخانة'
                          : lang === 'en'
                            ? 'Repeating Selected Box'
                            : 'የተመረጠው ሳጥን እየተደጋገመ ነው'}
                    </span>
                    <span className="tabular-nums">
                      {currentRepeatDone} / {repeatTarget}
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* Live Voice Pronunciation Listener & Corrector */}
            <div className="rounded-3xl border border-border bg-card p-5 shadow-soft space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-foreground">
                  <Mic className="size-5 text-primary" />
                  {lang === 'ar'
                    ? 'المدرب الصوتي اللطيف'
                    : lang === 'en'
                      ? 'Friendly Pronunciation Coach'
                      : 'ለስላሳ የድምጽ አጋዥ እና ስህተት አራሚ'}
                </h2>
                <span
                  className={cn(
                    'rounded-lg border px-2.5 py-1 text-xs font-bold tabular-nums',
                    mistakeCount > 3
                      ? 'border-amber-300 bg-amber-50 text-amber-900'
                      : mistakeCount > 0
                        ? 'border-amber-200 bg-amber-50 text-amber-800'
                        : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  )}
                >
                  {mistakeCount} / 3 {lang === 'en' ? 'tips' : lang === 'ar' ? 'توجيهات' : 'እርማት'}
                </span>
              </div>

              <p className="text-xs leading-relaxed text-muted-foreground">
                {lang === 'ar'
                  ? 'اقرأ الخانة المحددة بصوت هادئ وواضح. سيرافقك المعلم بلطف وتشجيع لتصحيح المخارج خطوة بخطوة حتى تحب الاستمرار.'
                  : lang === 'en'
                    ? 'Read the selected Nooraniya box aloud comfortably. Your coach listens warmly, affirms your progress, and guides you gently whenever a letter needs polish.'
                    : 'የተመረጠውን የኑራኒያ ሳጥን በነፃነት ይቅሩ። አጋዥዎ በትዕግሥት እያዳመጠ ጥረትዎን እያበረታታ ማስተካከያ ሲኖር በለስላሳና ማራኪ ቃላት ይመራዎታል።'}
              </p>

              {/* Warm Guiding Intervention Banner */}
              {stopAlert && (
                <div
                  className={cn(
                    'space-y-2.5 rounded-2xl border-2 p-3.5',
                    over3Blocked
                      ? 'border-amber-300 bg-amber-50/90'
                      : 'border-sky-300 bg-sky-50/80'
                  )}
                >
                  <div className="flex items-start gap-2.5">
                    <Volume2
                      className={cn(
                        'mt-0.5 size-5 shrink-0',
                        over3Blocked ? 'text-amber-800' : 'text-[#0284C7]'
                      )}
                    />
                    <div className="min-w-0 space-y-1">
                      <p
                        className={cn(
                          'text-sm font-bold',
                          over3Blocked ? 'text-amber-900' : 'text-[#0369A1]'
                        )}
                      >
                        {stopAlert.title}
                      </p>
                      <div className="rounded-lg border border-sky-200/80 bg-white/85 px-2.5 py-1.5">
                        <p className="text-[11px] font-semibold text-[#0284C7]">
                          {lang === 'ar'
                            ? 'كيف نضبط النطق برفق:'
                            : lang === 'en'
                              ? 'How to adjust smoothly:'
                              : 'እንዴት ማስተካከል እንደሚቻል፦'}
                        </p>
                        <p className="mt-0.5 text-xs leading-relaxed text-foreground">
                          {stopAlert.detail}
                        </p>
                      </div>
                    </div>
                  </div>

                  {stopAlert.rules && stopAlert.rules.length > 0 && (
                    <div className="rounded-lg border border-sky-200 bg-white px-2.5 py-2 text-xs text-[#0369A1]">
                      {stopAlert.rules.map((r, i) => (
                        <p key={i}>• {r}</p>
                      ))}
                    </div>
                  )}

                  {stopAlert.expectedArabic && (
                    <div className="rounded-xl border border-primary/30 bg-background p-2.5">
                      <p className="text-[11px] font-semibold text-primary">
                        {lang === 'ar'
                          ? 'هيا نجرب هذه الخانة معاً:'
                          : lang === 'en'
                            ? 'Let us practice this box together:'
                            : 'ይህንን አብረን እንለማመድ፦'}
                      </p>
                      <p dir="rtl" className="mt-1 text-center font-arabic text-2xl font-bold text-foreground">
                        {stopAlert.expectedArabic}
                      </p>
                      <p className="text-center text-xs text-muted-foreground">
                        {stopAlert.expectedPhonetic}
                      </p>
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => void playGuidedTeacherWithPracticePrompt({ targetLang: lang })}
                    >
                      <Volume2 className="size-3.5" />
                      {lang === 'ar' ? 'اسمع الصحيح ببطء' : lang === 'en' ? 'Hear Gentle Teacher' : 'ትክክለኛውን በዝግታ ስማ'}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        autoPracticeRef.current = false;
                        stopCoachSpeech();
                        mistakeRetryCountRef.current = 0;
                        setStopAlert(null);
                        setOver3Blocked(false);
                        setMistakeCount(0);
                      }}
                    >
                      <RotateCcw className="size-3.5" />
                      {lang === 'ar' ? 'جرب مرة أخرى' : lang === 'en' ? 'Try Again Smoothly' : 'በደስታ እንደገና ሞክር'}
                    </Button>
                  </div>
                </div>
              )}

              {/* Mic Controls */}
              <div className="flex flex-wrap gap-2">
                {!isListening ? (
                  <Button type="button" size="sm" onClick={() => void startListening()} disabled={!activeItem}>
                    <Mic className="size-3.5" />
                    {L.startMic}
                  </Button>
                ) : (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      variant="danger"
                      onClick={() => void stopListeningAndVerify(true)}
                    >
                      <MicOff className="size-3.5" />
                      {L.stopVerify}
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
                  onClick={() => {
                    autoPracticeRef.current = false;
                    stopCoachSpeech();
                    mistakeRetryCountRef.current = 0;
                    setMistakeCount(0);
                    setMistakeNotes([]);
                    setOver3Blocked(false);
                    setStopAlert(null);
                    setAiCoachFeedback('');
                    setSpokenTranscript('');
                  }}
                >
                  <RotateCcw className="size-3.5" />
                  {L.resetMistakes}
                </Button>
              </div>

              {isListening && (
                <div className="space-y-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2">
                      <span className="size-2.5 shrink-0 animate-pulse rounded-full bg-emerald-600" />
                      {lang === 'ar'
                        ? 'المدرب نشط الآن — يتابع نطقك باستمرار'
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
                    ? 'جاري تحليل النطق بالذكاء الاصطناعي...'
                    : lang === 'en'
                      ? 'Analyzing Arabic pronunciation...'
                      : 'አነባበብዎን በAI እየመረመረ ነው...'}
                </div>
              )}

              {spokenTranscript && (
                <div className="rounded-xl border border-border bg-muted/40 p-2.5">
                  <p className="text-[11px] font-medium text-muted-foreground">
                    {lang === 'ar' ? 'ما تم سماعه:' : lang === 'en' ? 'Heard speech:' : 'የተሰማው ድምጽ፦'}
                  </p>
                  <p dir="rtl" className="mt-1 font-arabic text-base text-foreground">
                    {spokenTranscript}
                  </p>
                </div>
              )}

              {aiCoachFeedback && !stopAlert && (
                <div className="rounded-xl border border-primary/30 bg-primary/5 p-3 text-xs leading-relaxed text-foreground">
                  {aiCoachFeedback}
                </div>
              )}

              {mistakeNotes.length > 0 && (
                <div className="space-y-1">
                  <p className="text-[11px] font-medium text-muted-foreground">
                    {lang === 'ar' ? 'ملاحظات لطيفة:' : lang === 'en' ? 'Helpful tips:' : 'የልምምድ ማስታወሻዎች፦'}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {mistakeNotes.map((n, idx) => (
                      <span
                        key={idx}
                        className="rounded-md border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-900"
                      >
                        {n}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Quick Coaching Preview Bar */}
              <div className="border-t border-border pt-3">
                <p className="mb-2 text-[11px] font-medium text-muted-foreground">
                  {lang === 'ar'
                    ? 'تجربة صوت التوجيه اللطيف:'
                    : lang === 'en'
                      ? 'Preview Friendly Coach:'
                      : 'ለስላሳውን የድምጽ አጋዥ ሞክር፦'}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => playTirrAlertSound()}
                    className="rounded-lg border border-border bg-background px-2.5 py-1 text-[11px] font-medium hover:bg-muted"
                  >
                    {lang === 'ar' ? 'نغمة لطيفة' : lang === 'en' ? 'Gentle Chime' : 'ለስላሳ ምልክት'}
                  </button>
                  <button
                    type="button"
                    onClick={() => registerMistake(activeItem?.arabic ?? 'حرف')}
                    className="rounded-lg border border-border bg-background px-2.5 py-1 text-[11px] font-medium hover:bg-muted"
                  >
                    +1 {lang === 'en' ? 'Tip' : lang === 'ar' ? 'ملاحظة' : 'ምክር'}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      triggerImmediateStop({
                        kind: 'rule',
                        rules: [
                          lang === 'ar'
                            ? 'تحسين مخرج التفخيم والترقيق أو المد'
                            : lang === 'en'
                              ? 'Polishing heavy/light letter or Madd flow'
                              : 'ወፍራም/ቀጭን ፊደል ወይም መድ ማሳመር',
                        ],
                      })
                    }
                    className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
                  >
                    {lang === 'ar' ? 'تجربة توجيه النطق' : lang === 'en' ? 'Try Pronunciation Coach' : 'መልካም እርማት ሞክር'}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      triggerImmediateStop({
                        kind: 'skipped',
                        jumpedToArabic:
                          activeLesson.items[1]?.arabic && activeLesson.items[1]?.id !== activeItem?.id
                            ? activeLesson.items[1].arabic
                            : activeLesson.items[0]?.arabic,
                      })
                    }
                    className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
                  >
                    {lang === 'ar' ? 'تجربة تنبيه التخطي' : lang === 'en' ? 'Try Skip Guidance' : 'መዝለል እርማት ሞክር'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setCelebrationBurstId((b) => b + 1)}
                    className="inline-flex items-center gap-1 rounded-lg border border-sky-300 bg-sky-50 px-2.5 py-1 text-[11px] font-semibold text-[#0369A1] hover:bg-sky-100"
                  >
                    <Sparkles className="size-3" />
                    {lang === 'ar' ? 'احتفال الأزهار' : lang === 'en' ? 'Preview Flowers' : 'አበባ እና ርችት ሞክር'}
                  </button>
                </div>
              </div>

              {over3Blocked && (
                <p className="text-[11px] font-medium text-amber-800">
                  {lang === 'ar'
                    ? 'توقفنا بلطف للاستماع معاً — اضغط «جرب مرة أخرى» متى شئت.'
                    : lang === 'en'
                      ? 'Paused warmly to listen together — tap Try Again Smoothly whenever ready.'
                      : 'አብረን እንድናዳምጥ ረጋ ብለናል — ሲዘጋጁ «በደስታ እንደገና ሞክር»ን ይጫኑ።'}
                </p>
              )}
            </div>

            {/* Transition Card to Quran for All */}
            <div className="rounded-3xl border border-gold/50 bg-hero p-5 text-white shadow-soft">
              <p className="text-xs font-semibold text-[#F0CE68]">
                {lang === 'ar'
                  ? 'الخطوة التالية بعد النورانية'
                  : lang === 'en'
                    ? 'Ready for the Mushaf?'
                    : 'ከኑራኒያ ቀጥሎ ወደ ቁርዓን'}
              </p>
              <h3 className="mt-1 font-display text-lg font-semibold">
                {L.quranLink}
              </h3>
              <p className="mt-1 text-xs text-white/85">
                {lang === 'ar'
                  ? 'انتقل إلى صفحات المصحف الملون بالتجويد مع ١٠ قراء ومصحح التلاوة المباشر.'
                  : lang === 'en'
                    ? 'Continue to 604 color-coded Mushaf pages, 10 Qaris with 7x+ loops, and live Tajweed feedback.'
                    : 'ወደ ከለር የቁርዓን ገጾች፣ 10 ታዋቂ ቃሪኦች እና የቀጥታ ተጅዊድ አራሚ ይሸጋገሩ።'}
              </p>
              <Link
                to="/quran"
                className="mt-3.5 inline-flex h-9 items-center gap-2 rounded-xl bg-[#0284C7] px-4 text-xs font-semibold text-white shadow-soft transition-colors hover:bg-[#0369A1]"
              >
                <BookOpen className="size-3.5" />
                {L.quranLink}
                <ArrowRight className="size-3.5 rtl:rotate-180" />
              </Link>
            </div>
          </aside>
        </div>
      </div>
      <audio ref={audioRef} playsInline preload="auto" className="hidden" />
    </div>
  );
}
