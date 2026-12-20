import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { SAFINAT_CHAPTERS, type KitabSection } from '../data/safinatChapters.ts';
import type { QuizQuestion } from '../data/safinatQuestions.ts';
import { apiFetch } from './api.tsx';
import { useFirebase } from './firebaseProvider.tsx';
import {
  buildApiCacheKey,
  getCachedApiResponse,
  onOfflineSyncComplete,
  setCachedApiResponse,
} from './offlineStore.ts';
import type {
  LearnerStudyEvent,
  Role,
  SrsCardState,
  SrsRating,
  StudentSrsProgress,
  StudyContentReviewItem,
  StudyEventType,
  StudyExamAttempt,
  StudyExamPayment,
  StudyExamSettings,
  StudyReviewNoteItem,
} from '../shared/types.ts';

export interface LearnerSummaryRow {
  user_id: string;
  full_name: string;
  streak: number;
  read_count: number;
  cards_studied: number;
  mastered_count: number;
  accuracy_pct: number;
  book_page: number;
  attempts_count: number;
  best_score_pct: number | null;
  updated_at: string;
}

export interface StudyBootstrapPayload {
  progress: StudentSrsProgress;
  contentReviews: Record<string, StudyContentReviewItem>;
  questions: QuizQuestion[];
  reviewNotes: StudyReviewNoteItem[];
  examSettings: StudyExamSettings;
  myPayments: StudyExamPayment[];
  myAttempts: StudyExamAttempt[];
  hasFullAccess: boolean;
  allPayments: StudyExamPayment[];
  allAttempts: StudyExamAttempt[];
  recentEvents: LearnerStudyEvent[];
  learnerSummaries: LearnerSummaryRow[];
}

export function applySrsRating(prev: SrsCardState | undefined, rating: SrsRating): SrsCardState {
  const now = Date.now();
  let ease = prev?.ease ?? 2.5;
  let interval = prev?.interval ?? 0;
  let reps = prev?.reps ?? 0;

  if (rating === 'hard') {
    ease = Math.max(1.3, ease - 0.2);
    interval = 1;
    reps = 0;
  } else if (rating === 'good') {
    reps += 1;
    interval = reps === 1 ? 1 : reps === 2 ? 3 : Math.round(Math.max(interval, 1) * ease);
  } else {
    ease = Math.min(3.2, ease + 0.15);
    reps += 1;
    interval = reps === 1 ? 4 : Math.round(Math.max(interval, 1) * ease * 1.3);
  }

  return {
    ease: Number(ease.toFixed(2)),
    interval,
    reps,
    due: now + interval * 86400000,
    lastRated: now,
  };
}

interface StudyCtx {
  study: StudyBootstrapPayload | null;
  loading: boolean;
  refreshStudy: (range?: string) => Promise<void>;
  rateCard: (qId: string, rating: SrsRating) => void;
  recordAnswer: (qId: string, correct: boolean) => void;
  toggleRead: (secId: string, chapterId?: string) => void;
  setBookPage: (page: number) => void;
  setAudioPos: (trackId: string, sec: number) => void;
  logEvent: (event_type: StudyEventType, target: string, meta?: Record<string, unknown>) => void;
  resolveSection: (sec: KitabSection) => KitabSection & { reviewStatus: 'approved' | 'pending' };
  resolveQuestion: (q: QuizQuestion) => QuizQuestion & { reviewStatus: 'approved' | 'pending' };
  stats: {
    dueQuestions: QuizQuestion[];
    newQuestions: QuizQuestion[];
    masteredQuestions: QuizQuestion[];
    studiedCount: number;
    accuracyPct: number;
    totalSections: number;
    totalQuestions: number;
  };
}

const StudyContext = createContext<StudyCtx | null>(null);

export function StudyProvider({ children }: { children: React.ReactNode }) {
  const { role } = useParams<{ role: Role }>();
  const { firebaseUser, authReady, syncStudyProgressToCloud, subscribeStudyProgress, logCloudStudyEvent } =
    useFirebase();
  const [study, setStudy] = useState<StudyBootstrapPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const saveTimerRef = useRef<number | null>(null);
  const cloudTimerRef = useRef<number | null>(null);
  const latestProgressRef = useRef<StudentSrsProgress | null>(null);

  const refreshStudy = useCallback(
    async (range = 'month') => {
      if (!role) return;
      const path = `/api/study/bootstrap?range=${encodeURIComponent(range)}`;
      const cacheKey = buildApiCacheKey(path, role);
      try {
        const cached = await getCachedApiResponse<StudyBootstrapPayload>(cacheKey);
        if (cached && cached.progress) {
          if (!latestProgressRef.current) {
            latestProgressRef.current = cached.progress;
          }
          setStudy((prev) => prev ?? cached);
          setLoading(false);
        }
        const res = await apiFetch<StudyBootstrapPayload>(path, { role });
        if (res && res.progress) {
          latestProgressRef.current = res.progress;
          setStudy(res);
          void setCachedApiResponse(cacheKey, res);
        }
      } catch {
        // Silent if unauthenticated on public views
      } finally {
        setLoading(false);
      }
    },
    [role]
  );

  useEffect(() => {
    void refreshStudy();
    const unsubSync = onOfflineSyncComplete(({ synced }) => {
      if (synced > 0) {
        void refreshStudy();
      }
    });
    return () => {
      unsubSync();
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      if (cloudTimerRef.current) window.clearTimeout(cloudTimerRef.current);
    };
  }, [refreshStudy]);

  // Real-time Firestore listener when user has an active verified Firebase session
  useEffect(() => {
    if (!authReady || !firebaseUser || !firebaseUser.emailVerified) return;
    const unsub = subscribeStudyProgress(firebaseUser.uid, (cloudProg) => {
      const local = latestProgressRef.current;
      const cloudNewer =
        !local ||
        Object.keys(cloudProg.cards).length > Object.keys(local.cards).length ||
        cloudProg.read.length > local.read.length ||
        (cloudProg.updated_at && local.updated_at && cloudProg.updated_at > local.updated_at);
      if (cloudNewer) {
        const merged: StudentSrsProgress = {
          ...(local ?? cloudProg),
          ...cloudProg,
          user_id: local?.user_id ?? cloudProg.user_id,
          cards: { ...(local?.cards ?? {}), ...cloudProg.cards },
          read: Array.from(new Set([...(local?.read ?? []), ...cloudProg.read])),
          audioPos: { ...(local?.audioPos ?? {}), ...cloudProg.audioPos },
          bookPage: cloudProg.bookPage || local?.bookPage || 1,
        };
        latestProgressRef.current = merged;
        setStudy((prev) => (prev ? { ...prev, progress: merged } : prev));
      }
    });
    return () => unsub();
  }, [authReady, firebaseUser, subscribeStudyProgress]);

  const flushProgress = useCallback(
    (next: StudentSrsProgress) => {
      latestProgressRef.current = next;
      setStudy((prev) => {
        if (!prev) return prev;
        const updated = { ...prev, progress: next };
        if (role) {
          void setCachedApiResponse(
            buildApiCacheKey('/api/study/bootstrap?range=month', role),
            updated
          );
        }
        return updated;
      });
      if (firebaseUser && firebaseUser.emailVerified) {
        if (cloudTimerRef.current) window.clearTimeout(cloudTimerRef.current);
        cloudTimerRef.current = window.setTimeout(() => {
          void syncStudyProgressToCloud(next);
        }, 650);
      }
      if (!role) return;
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => {
        apiFetch('/api/study/progress', {
          method: 'PUT',
          role,
          offlineDedupeKey: `study-progress-${role}`,
          body: JSON.stringify(latestProgressRef.current),
        }).catch(() => {});
      }, 280);
    },
    [role, firebaseUser, syncStudyProgressToCloud]
  );

  const logEvent = useCallback(
    (event_type: StudyEventType, target: string, meta?: Record<string, unknown>) => {
      if (firebaseUser && firebaseUser.emailVerified) {
        void logCloudStudyEvent(firebaseUser.displayName || 'Learner', event_type, target);
      }
      if (!role) return;
      apiFetch('/api/study/events', {
        method: 'POST',
        role,
        body: JSON.stringify({ event_type, target, meta }),
      }).catch(() => {});
    },
    [role, firebaseUser, logCloudStudyEvent]
  );

  const touchStreak = useCallback((prog: StudentSrsProgress): Pick<StudentSrsProgress, 'streak' | 'lastStudyDay'> => {
    const today = new Date().toISOString().slice(0, 10);
    if (prog.lastStudyDay === today) {
      return { streak: Math.max(1, prog.streak), lastStudyDay: today };
    }
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    return {
      streak: prog.lastStudyDay === yesterday ? prog.streak + 1 : 1,
      lastStudyDay: today,
    };
  }, []);

  const rateCard = useCallback(
    (qId: string, rating: SrsRating) => {
      const cur = latestProgressRef.current;
      if (!cur) return;
      const nextCard = applySrsRating(cur.cards[qId], rating);
      const streakPatch = touchStreak(cur);
      flushProgress({
        ...cur,
        ...streakPatch,
        cards: { ...cur.cards, [qId]: nextCard },
        updated_at: new Date().toISOString(),
      });
    },
    [flushProgress, touchStreak]
  );

  const recordAnswer = useCallback(
    (qId: string, correct: boolean) => {
      const cur = latestProgressRef.current;
      if (!cur) return;
      const streakPatch = touchStreak(cur);
      flushProgress({
        ...cur,
        ...streakPatch,
        results: [...cur.results.slice(-499), { qId, correct, ts: Date.now() }],
        updated_at: new Date().toISOString(),
      });
      logEvent('quiz_answer', qId, { correct });
    },
    [flushProgress, touchStreak, logEvent]
  );

  const toggleRead = useCallback(
    (secId: string, chapterId?: string) => {
      const cur = latestProgressRef.current;
      if (!cur) return;
      const exists = cur.read.includes(secId);
      const nextRead = exists ? cur.read.filter((id) => id !== secId) : [...cur.read, secId];
      flushProgress({
        ...cur,
        ...(exists ? {} : touchStreak(cur)),
        read: nextRead,
        updated_at: new Date().toISOString(),
      });
      if (!exists) {
        logEvent('section_read', secId, chapterId ? { chapter: chapterId } : undefined);
      }
    },
    [flushProgress, touchStreak, logEvent]
  );

  const setBookPage = useCallback(
    (page: number) => {
      const cur = latestProgressRef.current;
      if (!cur || cur.bookPage === page) return;
      flushProgress({ ...cur, bookPage: page, updated_at: new Date().toISOString() });
    },
    [flushProgress]
  );

  const setAudioPos = useCallback(
    (trackId: string, sec: number) => {
      const cur = latestProgressRef.current;
      if (!cur) return;
      const rounded = Math.max(0, Math.floor(sec));
      if (Math.abs((cur.audioPos[trackId] ?? 0) - rounded) < 2) return;
      flushProgress({
        ...cur,
        audioPos: { ...cur.audioPos, [trackId]: rounded },
        updated_at: new Date().toISOString(),
      });
    },
    [flushProgress]
  );

  const resolveSection = useCallback(
    (sec: KitabSection) => {
      const rev = study?.contentReviews[`sec:${sec.id}`];
      const ed = (rev?.edited_data ?? {}) as Partial<KitabSection>;
      return {
        ...sec,
        title: ed.title || sec.title,
        arabic: ed.arabic || sec.arabic,
        phonetic: ed.phonetic || sec.phonetic,
        translation: ed.translation || sec.translation,
        explanation: ed.explanation || sec.explanation,
        reviewStatus: rev?.status ?? 'pending',
      };
    },
    [study?.contentReviews]
  );

  const resolveQuestion = useCallback(
    (q: QuizQuestion) => {
      const rev = study?.contentReviews[`q:${q.id}`];
      const ed = (rev?.edited_data ?? {}) as Partial<QuizQuestion>;
      return {
        ...q,
        question: ed.question || q.question,
        answer: ed.answer || q.answer,
        explanation: ed.explanation || q.explanation,
        options: Array.isArray(ed.options) && ed.options.length > 0 ? ed.options : q.options,
        reviewStatus: rev?.status ?? 'pending',
      };
    },
    [study?.contentReviews]
  );

  const stats = useMemo(() => {
    const cards = study?.progress.cards ?? {};
    const results = study?.progress.results ?? [];
    const now = Date.now();
    const dueQuestions: QuizQuestion[] = [];
    const newQuestions: QuizQuestion[] = [];
    const masteredQuestions: QuizQuestion[] = [];

    for (const q of study?.questions ?? []) {
      const card = cards[q.id];
      if (!card) {
        newQuestions.push(q);
      } else {
        if (card.due <= now) dueQuestions.push(q);
        if (card.interval >= 21) masteredQuestions.push(q);
      }
    }

    const correctCount = results.filter((r) => r.correct).length;
    const accuracyPct = results.length > 0 ? Math.round((correctCount / results.length) * 100) : 0;
    const totalSections = SAFINAT_CHAPTERS.reduce((acc, c) => acc + c.sections.length, 0);

    return {
      dueQuestions,
      newQuestions,
      masteredQuestions,
      studiedCount: Object.keys(cards).length,
      accuracyPct,
      totalSections,
      totalQuestions: study?.questions.length ?? 0,
    };
  }, [study?.progress, study?.questions]);

  const value = useMemo<StudyCtx>(
    () => ({
      study,
      loading,
      refreshStudy,
      rateCard,
      recordAnswer,
      toggleRead,
      setBookPage,
      setAudioPos,
      logEvent,
      resolveSection,
      resolveQuestion,
      stats,
    }),
    [
      study,
      loading,
      refreshStudy,
      rateCard,
      recordAnswer,
      toggleRead,
      setBookPage,
      setAudioPos,
      logEvent,
      resolveSection,
      resolveQuestion,
      stats,
    ]
  );

  return <StudyContext.Provider value={value}>{children}</StudyContext.Provider>;
}

export function useStudy(): StudyCtx {
  const ctx = useContext(StudyContext);
  if (!ctx) throw new Error('useStudy must be used inside StudyProvider');
  return ctx;
}
