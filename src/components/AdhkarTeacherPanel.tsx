import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronRight,
  Loader2,
  Mic,
  RotateCcw,
  Square,
  Volume2,
  X,
} from 'lucide-react';
import { Button, cn } from './ui.tsx';
import type { DhikrItem } from '../data/adhkarData.ts';
import { apiFetch } from '../lib/api.tsx';
import { attachPcmWavCapture, type PcmWavCapture } from '../lib/audioWavRecorder.ts';
import {
  normalizeArabicQuran,
  playStudyBellChime,
  speakBrowserFallback,
  wordsRoughlyMatch,
} from '../lib/quranUtils.ts';

interface BrowserSpeechRecEvent {
  results: {
    length: number;
    [idx: number]: {
      isFinal: boolean;
      0: { transcript: string };
    };
  };
}

interface BrowserSpeechRec {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: BrowserSpeechRecEvent) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

function getSpeechRecCtor(): (new () => BrowserSpeechRec) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => BrowserSpeechRec;
    webkitSpeechRecognition?: new () => BrowserSpeechRec;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function tokenizeArabicClean(text: string): string[] {
  return normalizeArabicQuran(text.replace(/۝/g, ' ').replace(/[.,;:!?،؛؟()[\]{}"'«»]/g, ' '))
    .split(/\s+/)
    .filter((w) => w.length > 0);
}

function evaluateDhikrLocal(expectedArabic: string, spokenArabic: string): {
  passed: boolean;
  coverage: number;
  spokenCount: number;
  expectedCount: number;
  firstMissingWord: string | null;
} {
  const expTokens = tokenizeArabicClean(expectedArabic);
  const spkTokens = tokenizeArabicClean(spokenArabic);
  if (expTokens.length === 0 || spkTokens.length === 0) {
    return {
      passed: false,
      coverage: 0,
      spokenCount: spkTokens.length,
      expectedCount: expTokens.length,
      firstMissingWord: expTokens[0] ?? null,
    };
  }

  let matched = 0;
  let searchFrom = 0;
  let firstMissingWord: string | null = null;
  const rawExpWords = expectedArabic
    .replace(/۝/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  for (let i = 0; i < expTokens.length; i++) {
    const exp = expTokens[i];
    let foundIdx = -1;
    const lookAheadLimit = Math.min(spkTokens.length, searchFrom + 5);
    for (let j = searchFrom; j < lookAheadLimit; j++) {
      if (wordsRoughlyMatch(exp, spkTokens[j])) {
        foundIdx = j;
        break;
      }
    }
    if (foundIdx === -1) {
      for (let j = 0; j < spkTokens.length; j++) {
        if (wordsRoughlyMatch(exp, spkTokens[j])) {
          foundIdx = j;
          break;
        }
      }
    }
    if (foundIdx >= 0) {
      matched += 1;
      searchFrom = Math.max(searchFrom, foundIdx + 1);
    } else if (!firstMissingWord) {
      firstMissingWord = rawExpWords[i] ?? exp;
    }
  }

  const coverage = matched / expTokens.length;
  const lengthOk = spkTokens.length >= Math.max(1, Math.floor(expTokens.length * 0.68));
  const passThreshold = expTokens.length <= 4 ? 0.99 : expTokens.length <= 10 ? 0.85 : 0.78;
  return {
    passed: coverage >= passThreshold && lengthOk,
    coverage,
    spokenCount: spkTokens.length,
    expectedCount: expTokens.length,
    firstMissingWord,
  };
}

export type TeacherVerdict = 'idle' | 'listening' | 'checking' | 'passed' | 'repeat';

interface AdhkarTeacherPanelProps {
  active: boolean;
  item: DhikrItem | null;
  arabicText: string;
  currentCount: number;
  lang: 'am' | 'ar' | 'en';
  onClose: () => void;
  onPassItem: (item: DhikrItem) => void;
  onNextItem: () => void;
  onPlayReference?: (item: DhikrItem) => void;
}

export function AdhkarTeacherPanel({
  active,
  item,
  arabicText,
  currentCount,
  lang,
  onClose,
  onPassItem,
  onNextItem,
  onPlayReference,
}: AdhkarTeacherPanelProps) {
  const [verdict, setVerdict] = useState<TeacherVerdict>('idle');
  const [micLevel, setMicLevel] = useState(0);
  const [transcript, setTranscript] = useState('');
  const [feedbackText, setFeedbackText] = useState('');
  const [mistakeWords, setMistakeWords] = useState<string[]>([]);
  const [errorMsg, setErrorMsg] = useState('');
  const [latencyMs, setLatencyMs] = useState<number | null>(null);

  const activeRef = useRef(active);
  const itemRef = useRef(item);
  const arabicTextRef = useRef(arabicText);
  const langRef = useRef(lang);
  const currentCountRef = useRef(currentCount);
  const onPassItemRef = useRef(onPassItem);
  const onNextItemRef = useRef(onNextItem);

  activeRef.current = active;
  itemRef.current = item;
  arabicTextRef.current = arabicText;
  langRef.current = lang;
  currentCountRef.current = currentCount;
  onPassItemRef.current = onPassItem;
  onNextItemRef.current = onNextItem;

  const streamRef = useRef<MediaStream | null>(null);
  const vadCtxRef = useRef<AudioContext | null>(null);
  const pcmRef = useRef<PcmWavCapture | null>(null);
  const speechRecRef = useRef<BrowserSpeechRec | null>(null);
  const vadTimerRef = useRef<number | null>(null);
  const monitorTimerRef = useRef<number | null>(null);
  const resumeTimerRef = useRef<number | null>(null);
  const speechRestartTimerRef = useRef<number | null>(null);
  const voiceAudioRef = useRef<HTMLAudioElement | null>(null);
  const passedClipUrlRef = useRef<string | null>(null);

  const listeningRef = useRef(false);
  const checkingRef = useRef(false);
  const lastSoundAtRef = useRef(0);
  const speechStartAtRef = useRef(0);
  const liveTranscriptRef = useRef('');
  const lastHandledTranscriptRef = useRef('');
  const startListeningRef = useRef<() => Promise<void>>(async () => {});

  const stopFeedbackAudio = useCallback(() => {
    try {
      if (voiceAudioRef.current) {
        voiceAudioRef.current.pause();
        voiceAudioRef.current.currentTime = 0;
      }
    } catch {
      // ignore
    }
    try {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    } catch {
      // ignore
    }
  }, []);

  const cleanupCapture = useCallback(() => {
    listeningRef.current = false;
    if (vadTimerRef.current !== null) {
      window.clearInterval(vadTimerRef.current);
      vadTimerRef.current = null;
    }
    if (monitorTimerRef.current !== null) {
      window.clearInterval(monitorTimerRef.current);
      monitorTimerRef.current = null;
    }
    if (resumeTimerRef.current !== null) {
      window.clearTimeout(resumeTimerRef.current);
      resumeTimerRef.current = null;
    }
    if (speechRestartTimerRef.current !== null) {
      window.clearTimeout(speechRestartTimerRef.current);
      speechRestartTimerRef.current = null;
    }
    try {
      speechRecRef.current?.stop();
    } catch {
      // ignore
    }
    speechRecRef.current = null;
    try {
      pcmRef.current?.dispose();
    } catch {
      // ignore
    }
    pcmRef.current = null;
    if (vadCtxRef.current) {
      void vadCtxRef.current.close().catch(() => {});
      vadCtxRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    }
    setMicLevel(0);
  }, []);

  // Pre-warm the snappy "passed / correct" coach audio clip once
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const targetLang = langRef.current;
    fetch(`/api/quran/coach-clip?kind=completed_next&lang=${encodeURIComponent(targetLang)}&voice=Charon&v=6`)
      .then((res) => (res.ok ? res.blob() : null))
      .then((blob) => {
        if (!cancelled && blob && blob.size > 400) {
          if (passedClipUrlRef.current) URL.revokeObjectURL(passedClipUrlRef.current);
          passedClipUrlRef.current = URL.createObjectURL(blob);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [active, lang]);

  const speakShortFeedback = useCallback(
    (kind: 'passed' | 'repeat', text: string, onDone: () => void) => {
      stopFeedbackAudio();
      let finished = false;
      const done = () => {
        if (finished) return;
        finished = true;
        onDone();
      };
      const safety = window.setTimeout(done, kind === 'passed' ? 1600 : 2800);
      const wrappedDone = () => {
        window.clearTimeout(safety);
        done();
      };

      if (kind === 'passed' && passedClipUrlRef.current) {
        try {
          if (!voiceAudioRef.current) voiceAudioRef.current = new Audio();
          const audio = voiceAudioRef.current;
          audio.src = passedClipUrlRef.current;
          audio.playbackRate = 1.12;
          audio.onended = wrappedDone;
          audio.onerror = () => {
            speakBrowserFallback(text, langRef.current, wrappedDone);
          };
          void audio.play().catch(() => {
            speakBrowserFallback(text, langRef.current, wrappedDone);
          });
          return;
        } catch {
          // fall through to browser speech
        }
      }

      speakBrowserFallback(text, langRef.current, wrappedDone);
    },
    [stopFeedbackAudio]
  );

  const scheduleRestart = useCallback((delayMs: number) => {
    if (resumeTimerRef.current !== null) {
      window.clearTimeout(resumeTimerRef.current);
    }
    resumeTimerRef.current = window.setTimeout(() => {
      resumeTimerRef.current = null;
      if (activeRef.current && itemRef.current && !listeningRef.current && !checkingRef.current) {
        void startListeningRef.current();
      }
    }, delayMs);
  }, []);

  const handleVerdict = useCallback(
    (result: {
      passed: boolean;
      feedback: string;
      transcribed?: string;
      mistakeWords?: string[];
      elapsedMs: number;
    }) => {
      const curItem = itemRef.current;
      if (!activeRef.current || !curItem) return;
      cleanupCapture();
      setLatencyMs(result.elapsedMs);
      if (result.transcribed) {
        setTranscript(result.transcribed);
      }

      const activeLang = langRef.current;
      if (result.passed) {
        const msg =
          activeLang === 'ar'
            ? 'ممتاز! أُجزت، انتقل للتالي.'
            : activeLang === 'en'
              ? 'Passed! Correct.'
              : 'አልፈዋል! ትክክል ነው።';
        setVerdict('passed');
        setFeedbackText(msg);
        setMistakeWords([]);
        playStudyBellChime();

        const nextCount = currentCountRef.current + 1;
        const willComplete = nextCount >= curItem.repeat;
        onPassItemRef.current(curItem);

        speakShortFeedback('passed', msg, () => {
          if (!activeRef.current) return;
          if (willComplete) {
            onNextItemRef.current();
          }
          scheduleRestart(180);
        });
        return;
      }

      const fallbackRepeat =
        activeLang === 'ar'
          ? 'أعد القراءة من فضلك.'
          : activeLang === 'en'
            ? 'Repeat please.'
            : 'ይድገሙ፦ እባክዎ ትክክለኛውን ያንብቡ።';
      const msg = result.feedback?.trim() || fallbackRepeat;
      setVerdict('repeat');
      setFeedbackText(msg);
      setMistakeWords(result.mistakeWords ?? []);

      speakShortFeedback('repeat', msg, () => {
        if (!activeRef.current) return;
        scheduleRestart(160);
      });
    },
    [cleanupCapture, scheduleRestart, speakShortFeedback]
  );

  const verifyCurrentUtterance = useCallback(async () => {
    const curItem = itemRef.current;
    if (!curItem || checkingRef.current || !activeRef.current) return;

    const spokenText = liveTranscriptRef.current.trim();
    const expectedText = arabicTextRef.current.trim();
    const startedAt = performance.now();

    // 1. ULTRA-FAST PATH (< 120ms): instant local match when SpeechRecognition clearly heard the Dhikr!
    if (spokenText && spokenText !== lastHandledTranscriptRef.current) {
      const localEval = evaluateDhikrLocal(expectedText, spokenText);
      if (localEval.passed) {
        lastHandledTranscriptRef.current = spokenText;
        handleVerdict({
          passed: true,
          feedback: '',
          transcribed: spokenText,
          elapsedMs: Math.round(performance.now() - startedAt),
        });
        return;
      }
    }

    // Grab clean 16kHz PCM WAV snapshot and reset buffer for next utterance
    const wav = pcmRef.current?.exportWavBase64({ maxSeconds: 22, minSeconds: 0.3, minRms: 0.0008 }) ?? null;
    pcmRef.current?.reset();

    // Reset utterance window immediately so no duplicate trigger fires
    speechStartAtRef.current = 0;
    lastSoundAtRef.current = 0;
    liveTranscriptRef.current = '';

    // 2. FAST GEMINI AUDIO CHECK (~0.6–1.1s with gemini-3.5-flash-lite + MINIMAL thinking)
    if (wav && wav.audioBase64) {
      checkingRef.current = true;
      setVerdict('checking');
      try {
        const res = await apiFetch<{
          matched: boolean;
          hasMistake: boolean;
          transcribedArabic: string;
          mistakeWords: string[];
          feedback: string;
        }>('/api/adhkar/check-recitation', {
          method: 'POST',
          disableOfflineQueue: true,
          body: JSON.stringify({
            audioBase64: wav.audioBase64,
            mimeType: wav.mimeType,
            expectedArabic: expectedText,
            title: curItem.title_ar,
            lang: langRef.current,
          }),
        });
        if (!activeRef.current) return;
        const elapsedMs = Math.round(performance.now() - startedAt);
        if (!res.transcribedArabic?.trim()) {
          // Quiet pause or breath — stay smoothly listening
          setVerdict('listening');
          return;
        }
        handleVerdict({
          passed: res.matched && !res.hasMistake,
          feedback: res.feedback,
          transcribed: res.transcribedArabic,
          mistakeWords: res.mistakeWords,
          elapsedMs,
        });
        return;
      } catch {
        // Offline / AI unavailable fallback: evaluate local SpeechRecognition text if present!
        if (spokenText) {
          const localEval = evaluateDhikrLocal(expectedText, spokenText);
          const activeLang = langRef.current;
          const localMsg = localEval.firstMissingWord
            ? activeLang === 'ar'
              ? `أعد: «${localEval.firstMissingWord}»`
              : activeLang === 'en'
                ? `Repeat: "${localEval.firstMissingWord}"`
                : `ይድገሙ፦ «${localEval.firstMissingWord}»`
            : activeLang === 'ar'
              ? 'أعد القراءة.'
              : activeLang === 'en'
                ? 'Please repeat.'
                : 'ይድገሙ።';
          handleVerdict({
            passed: localEval.passed,
            feedback: localMsg,
            transcribed: spokenText,
            mistakeWords: localEval.firstMissingWord ? [localEval.firstMissingWord] : [],
            elapsedMs: Math.round(performance.now() - startedAt),
          });
          return;
        }
        setVerdict('listening');
      } finally {
        checkingRef.current = false;
      }
      return;
    }

    // 3. No WAV snapshot (fallback pure SpeechRecognition browser)
    if (spokenText) {
      const localEval = evaluateDhikrLocal(expectedText, spokenText);
      const activeLang = langRef.current;
      const localMsg = localEval.firstMissingWord
        ? activeLang === 'ar'
          ? `أعد: «${localEval.firstMissingWord}»`
          : activeLang === 'en'
            ? `Repeat: "${localEval.firstMissingWord}"`
            : `ይድገሙ፦ «${localEval.firstMissingWord}»`
        : '';
      handleVerdict({
        passed: localEval.passed,
        feedback: localMsg,
        transcribed: spokenText,
        mistakeWords: localEval.firstMissingWord ? [localEval.firstMissingWord] : [],
        elapsedMs: Math.round(performance.now() - startedAt),
      });
    }
  }, [handleVerdict]);

  const startListening = useCallback(async () => {
    if (!activeRef.current || !itemRef.current) return;
    cleanupCapture();
    setErrorMsg('');
    setTranscript('');
    liveTranscriptRef.current = '';
    lastHandledTranscriptRef.current = '';
    speechStartAtRef.current = 0;
    lastSoundAtRef.current = 0;

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch {
      setErrorMsg(
        langRef.current === 'ar'
          ? 'يلزم السماح بالميكروفون لتفعيل المعلم.'
          : langRef.current === 'en'
            ? 'Microphone permission is required for the teacher.'
            : 'አስጠኚውን ለመጠቀም የማይክሮፎን ፍቃድ ያስፈልጋል።'
      );
      setVerdict('idle');
      return;
    }

    if (!activeRef.current) {
      stream.getTracks().forEach((tr) => tr.stop());
      return;
    }
    streamRef.current = stream;

    // Fast 50ms VAD + clean 16kHz PCM WAV capture
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        if (ctx.state === 'suspended') {
          await ctx.resume().catch(() => {});
        }
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        source.connect(analyser);
        vadCtxRef.current = ctx;
        pcmRef.current = attachPcmWavCapture(ctx, source);

        const buf = new Uint8Array(analyser.fftSize);
        vadTimerRef.current = window.setInterval(() => {
          if (!listeningRef.current) return;
          analyser.getByteTimeDomainData(buf);
          let sumSq = 0;
          for (let i = 0; i < buf.length; i++) {
            const norm = (buf[i] - 128) / 128;
            sumSq += norm * norm;
          }
          const rms = Math.sqrt(sumSq / buf.length);
          setMicLevel(Math.min(100, Math.round(rms * 560)));
          if (rms > 0.008) {
            const now = Date.now();
            lastSoundAtRef.current = now;
            if (speechStartAtRef.current === 0) {
              speechStartAtRef.current = now;
            }
          }
        }, 50);
      }
    } catch {
      // continue with SpeechRecognition fallback
    }

    listeningRef.current = true;
    setVerdict('listening');

    // Real-time Arabic SpeechRecognition for instant zero-latency pass checks!
    const SpeechCtor = getSpeechRecCtor();
    const launchRec = () => {
      if (!SpeechCtor || !listeningRef.current) return;
      try {
        const rec = new SpeechCtor();
        rec.lang = 'ar-SA';
        rec.continuous = true;
        rec.interimResults = true;
        rec.onresult = (ev) => {
          if (!listeningRef.current) return;
          let full = '';
          let hasFinal = false;
          for (let i = 0; i < ev.results.length; i++) {
            full += ' ' + (ev.results[i][0]?.transcript ?? '');
            if (ev.results[i].isFinal) hasFinal = true;
          }
          const clean = full.trim();
          if (!clean) return;
          liveTranscriptRef.current = clean;
          setTranscript(clean);
          const now = Date.now();
          if (speechStartAtRef.current === 0) speechStartAtRef.current = now - 350;
          lastSoundAtRef.current = now;

          // Instant pass as soon as the entire Dhikr is spoken cleanly — zero waiting!
          const quickEval = evaluateDhikrLocal(arabicTextRef.current, clean);
          if (quickEval.passed && (hasFinal || quickEval.coverage >= 0.92)) {
            void verifyCurrentUtterance();
          }
        };
        rec.onerror = () => {
          // ignore transient recognition errors; PCM VAD check handles everything
        };
        rec.onend = () => {
          if (!listeningRef.current) return;
          if (speechRestartTimerRef.current !== null) {
            window.clearTimeout(speechRestartTimerRef.current);
          }
          speechRestartTimerRef.current = window.setTimeout(() => {
            speechRestartTimerRef.current = null;
            if (listeningRef.current) launchRec();
          }, 80);
        };
        rec.start();
        speechRecRef.current = rec;
      } catch {
        // ignore if unavailable
      }
    };
    launchRec();

    // Instant voice-end trigger: fires the moment the speaker stops (>= 420ms silence)!
    monitorTimerRef.current = window.setInterval(() => {
      if (!listeningRef.current || checkingRef.current) return;
      if (speechStartAtRef.current === 0 || lastSoundAtRef.current === 0) return;
      const now = Date.now();
      const spokenMs = now - speechStartAtRef.current;
      const silenceMs = now - lastSoundAtRef.current;
      if (spokenMs >= 320 && silenceMs >= 420) {
        void verifyCurrentUtterance();
      }
    }, 60);
  }, [cleanupCapture, verifyCurrentUtterance]);

  useEffect(() => {
    startListeningRef.current = startListening;
  }, [startListening]);

  // Start/restart cleanly whenever active or active item changes
  const activeItemId = item?.id ?? '';
  useEffect(() => {
    if (!active || !item) {
      cleanupCapture();
      stopFeedbackAudio();
      setVerdict('idle');
      return;
    }
    setFeedbackText('');
    setMistakeWords([]);
    setLatencyMs(null);
    void startListening();
    return () => {
      cleanupCapture();
      stopFeedbackAudio();
    };
  }, [active, activeItemId, cleanupCapture, startListening, stopFeedbackAudio]);

  useEffect(() => {
    return () => {
      cleanupCapture();
      stopFeedbackAudio();
      if (passedClipUrlRef.current) {
        URL.revokeObjectURL(passedClipUrlRef.current);
        passedClipUrlRef.current = null;
      }
    };
  }, [cleanupCapture, stopFeedbackAudio]);

  if (!active || !item) return null;

  const title = lang === 'ar' ? item.title_ar : lang === 'en' ? item.title_en : item.title_am;

  return (
    <section
      className={cn(
        'sticky top-2 z-30 rounded-2xl border p-4 shadow-lift backdrop-blur transition-colors',
        verdict === 'passed'
          ? 'border-emerald-500/60 bg-emerald-50/95 text-emerald-950 dark:bg-emerald-950/90 dark:text-emerald-100'
          : verdict === 'repeat'
            ? 'border-amber-500/60 bg-amber-50/95 text-amber-950 dark:bg-amber-950/90 dark:text-amber-100'
            : 'border-[#0284C7]/45 bg-card/95 text-foreground'
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            className={cn(
              'flex size-10 shrink-0 items-center justify-center rounded-xl text-white transition-colors',
              verdict === 'passed'
                ? 'bg-emerald-600'
                : verdict === 'repeat'
                  ? 'bg-amber-600'
                  : verdict === 'checking'
                    ? 'bg-sky-600'
                    : 'bg-[#0284C7]'
            )}
          >
            {verdict === 'checking' ? (
              <Loader2 className="size-5 animate-spin" />
            ) : verdict === 'passed' ? (
              <CheckCircle2 className="size-5" />
            ) : verdict === 'repeat' ? (
              <RotateCcw className="size-5" />
            ) : (
              <Mic className={cn('size-5', verdict === 'listening' && 'animate-pulse')} />
            )}
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-bold">
              {lang === 'ar'
                ? `المعلم الذكي · ${title}`
                : lang === 'en'
                  ? `Teacher · ${title}`
                  : `አስጠኚ · ${title}`}
            </p>
            <p className="flex flex-wrap items-center gap-2 text-xs font-medium opacity-80">
              <span>
                {verdict === 'listening'
                  ? lang === 'ar'
                    ? 'جارٍ الاستماع… اقرأ الآن'
                    : lang === 'en'
                      ? 'Listening… recite now'
                      : 'በማዳመጥ ላይ… አሁን ያንብቡ'
                  : verdict === 'checking'
                    ? lang === 'ar'
                      ? 'جارٍ الفحص السريع…'
                      : lang === 'en'
                        ? 'Checking…'
                        : 'በፍጥነት በመፈተሽ ላይ…'
                    : verdict === 'passed'
                      ? lang === 'ar'
                        ? 'أُجزت! صحيح'
                        : lang === 'en'
                          ? 'Passed!'
                          : 'አልፈዋል!'
                      : verdict === 'repeat'
                        ? lang === 'ar'
                          ? 'أعد من فضلك'
                          : lang === 'en'
                            ? 'Repeat please'
                            : 'ይድገሙ'
                        : ''}
              </span>
              <span className="font-mono text-[11px]">
                {currentCount}/{item.repeat}
              </span>
              {latencyMs !== null && (
                <span className="font-mono text-[10px] opacity-65">
                  {latencyMs < 1000 ? `${latencyMs}ms` : `${(latencyMs / 1000).toFixed(1)}s`}
                </span>
              )}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {onPlayReference && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => onPlayReference(item)}
              aria-label="Listen"
            >
              <Volume2 className="size-3.5" />
              <span className="hidden sm:inline">
                {lang === 'ar' ? 'استماع' : lang === 'en' ? 'Listen' : 'አድምጥ'}
              </span>
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              if (verdict === 'listening') {
                void verifyCurrentUtterance();
              } else {
                void startListening();
              }
            }}
          >
            {verdict === 'listening' ? (
              <>
                <CheckCircle2 className="size-3.5 text-[#0284C7]" />
                {lang === 'ar' ? 'تحقق' : lang === 'en' ? 'Check' : 'ፈትሽ'}
              </>
            ) : (
              <>
                <Mic className="size-3.5" />
                {lang === 'ar' ? 'أعد' : lang === 'en' ? 'Retry' : 'ድገም'}
              </>
            )}
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={onNextItem}>
            {lang === 'ar' ? 'التالي' : lang === 'en' ? 'Next' : 'ቀጣይ'}
            <ChevronRight className="size-3.5" />
          </Button>
          <button
            type="button"
            onClick={() => {
              cleanupCapture();
              stopFeedbackAudio();
              onClose();
            }}
            aria-label="Stop teacher"
            className="inline-flex size-8 items-center justify-center rounded-lg border border-border bg-background/80 text-muted-foreground hover:text-foreground"
          >
            {verdict === 'listening' ? <Square className="size-3.5" /> : <X className="size-4" />}
          </button>
        </div>
      </div>

      {/* Live voice meter */}
      {verdict === 'listening' && (
        <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
          <div
            className="h-full rounded-full bg-[#0284C7] transition-all duration-75"
            style={{ width: `${Math.max(4, micLevel)}%` }}
          />
        </div>
      )}

      {errorMsg && (
        <p className="mt-2 text-xs font-semibold text-rose-600 dark:text-rose-400">{errorMsg}</p>
      )}

      {feedbackText && (
        <div
          className={cn(
            'mt-2.5 rounded-xl px-3 py-2 text-sm font-semibold',
            verdict === 'passed'
              ? 'bg-emerald-600/15 text-emerald-900 dark:text-emerald-100'
              : 'bg-amber-600/15 text-amber-950 dark:text-amber-100'
          )}
        >
          {feedbackText}
          {mistakeWords.length > 0 && (
            <span dir="rtl" className="ms-2 inline-block font-arabic text-base">
              ({mistakeWords.join(' · ')})
            </span>
          )}
        </div>
      )}

      {transcript && (
        <p
          dir="rtl"
          className="mt-2 truncate text-right font-arabic text-sm opacity-75"
        >
          {transcript}
        </p>
      )}
    </section>
  );
}
