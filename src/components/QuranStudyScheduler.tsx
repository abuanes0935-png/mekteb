import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, BookOpen, Volume2, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { apiFetch, getClientLocalClock } from '../lib/api.tsx';
import { useI18n } from '../lib/i18n.tsx';
import { playStudyBellChime, speakBrowserFallback } from '../lib/quranUtils.ts';
import type { QuranStudentSchedule } from '../shared/types.ts';

interface ActiveCallAlert {
  scheduleId: string;
  studentName: string;
  slotIndex: number;
  slotLabel: string;
  scheduledTime: string;
  scriptText: string;
}

const LOCAL_CALLED_CACHE_KEY = 'alfalah_quran_daily_calls_v1';

function readCalledCache(): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(LOCAL_CALLED_CACHE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function writeCalledCache(map: Record<string, string>): void {
  try {
    window.localStorage.setItem(LOCAL_CALLED_CACHE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

export async function triggerVoiceStudyCall(opts: {
  studentName: string;
  slotLabel: string;
  lang: 'am' | 'ar' | 'en';
}): Promise<string> {
  playStudyBellChime();
  const fallbackText =
    opts.lang === 'ar'
      ? `يا ${opts.studentName}، لقد حان وقت دراسة القرآن الكريم!`
      : opts.lang === 'en'
        ? `${opts.studentName}, your Quran study time has arrived!`
        : `${opts.studentName}፣ የቁርዓን ጥናት ሰዓት ደርሷል!`;

  try {
    const res = await apiFetch<{ audioBase64?: string; mimeType?: string; scriptText?: string }>(
      '/api/quran/study-call-tts',
      {
        method: 'POST',
        body: JSON.stringify(opts),
      }
    );
    if (res.audioBase64) {
      const audio = new Audio(`data:${res.mimeType || 'audio/wav'};base64,${res.audioBase64}`);
      await audio.play().catch(() => {
        speakBrowserFallback(res.scriptText || fallbackText, opts.lang);
      });
      return res.scriptText || fallbackText;
    }
    speakBrowserFallback(res.scriptText || fallbackText, opts.lang);
    return res.scriptText || fallbackText;
  } catch {
    speakBrowserFallback(fallbackText, opts.lang);
    return fallbackText;
  }
}

export function QuranStudyScheduler() {
  const { lang } = useI18n();
  const navigate = useNavigate();
  const [schedules, setSchedules] = useState<QuranStudentSchedule[]>([]);
  const [activeCall, setActiveCall] = useState<ActiveCallAlert | null>(null);
  const busyRef = useRef(false);

  const fetchSchedules = useCallback(async () => {
    try {
      const res = await apiFetch<{ schedules: QuranStudentSchedule[] }>('/api/quran/schedules');
      if (Array.isArray(res.schedules)) {
        setSchedules(res.schedules);
      }
    } catch {
      // ignore transient network failure
    }
  }, []);

  useEffect(() => {
    void fetchSchedules();
    const refreshId = window.setInterval(fetchSchedules, 90_000);
    const onUpdated = () => void fetchSchedules();
    window.addEventListener('alfalah-quran-schedules-updated', onUpdated);
    return () => {
      window.clearInterval(refreshId);
      window.removeEventListener('alfalah-quran-schedules-updated', onUpdated);
    };
  }, [fetchSchedules]);

  useEffect(() => {
    if (schedules.length === 0) return;

    const checkDue = async () => {
      if (busyRef.current) return;
      const { localTime, localDate } = getClientLocalClock();
      const [hh, mm] = localTime.split(':').map(Number);
      const nowMins = (hh || 0) * 60 + (mm || 0);
      const localCalled = readCalledCache();

      const slotNames =
        lang === 'ar'
          ? ['الفترة الصباحية', 'فترة العصر', 'الفترة المسائية']
          : lang === 'en'
            ? ['Morning Session', 'Afternoon Session', 'Evening Session']
            : ['የጠዋት ጥናት', 'የከሰዓት ጥናት', 'የማታ ጥናት'];

      for (const sch of schedules) {
        if (!sch.enabled) continue;
        for (let idx = 0; idx < 3; idx++) {
          const targetTime = sch.times[idx];
          if (!targetTime || !/^\d{2}:\d{2}$/.test(targetTime)) continue;
          const [th, tm] = targetTime.split(':').map(Number);
          const targetMins = (th || 0) * 60 + (tm || 0);
          const diff = nowMins - targetMins;
          const dedupeKey = `${sch.id}|${idx}`;
          const serverCalled = sch.last_called_slots?.[`slot_${idx}`] === localDate;
          const clientCalled = localCalled[dedupeKey] === localDate;

          // Due within 5-minute window and not yet called today
          if (diff >= 0 && diff <= 5 && !serverCalled && !clientCalled) {
            busyRef.current = true;
            localCalled[dedupeKey] = localDate;
            writeCalledCache(localCalled);

            const slotLabel = slotNames[idx] ?? String(idx + 1);
            const scriptText = await triggerVoiceStudyCall({
              studentName: sch.full_name,
              slotLabel,
              lang,
            });

            setActiveCall({
              scheduleId: sch.id,
              studentName: sch.full_name,
              slotIndex: idx,
              slotLabel,
              scheduledTime: targetTime,
              scriptText,
            });

            if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
              try {
                new Notification(
                  lang === 'ar'
                    ? `وقت القرآن: ${sch.full_name}`
                    : lang === 'en'
                      ? `Quran Study Time: ${sch.full_name}`
                      : `የቁርዓን ጥናት ሰዓት: ${sch.full_name}`,
                  { body: scriptText, icon: '/assets/aistudio/alfalah-logo.png' }
                );
              } catch {
                // ignore notification restrictions
              }
            }

            apiFetch('/api/quran/schedules/mark-called', {
              method: 'POST',
              body: JSON.stringify({ id: sch.id, slotIndex: idx, localDate }),
            }).catch(() => {});

            busyRef.current = false;
            return;
          }
        }
      }
    };

    void checkDue();
    const timer = window.setInterval(checkDue, 25_000);
    return () => window.clearInterval(timer);
  }, [schedules, lang]);

  if (!activeCall) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 right-4 z-50 max-w-sm rounded-2xl border border-gold/60 bg-card p-4 shadow-lift animate-rise"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2 text-primary">
          <Bell className="size-4 shrink-0" />
          <span className="text-xs font-semibold">
            {activeCall.slotLabel} · {activeCall.scheduledTime}
          </span>
        </div>
        <button
          type="button"
          onClick={() => setActiveCall(null)}
          aria-label="Close reminder"
          className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="size-4" />
        </button>
      </div>
      <p className="mt-2 font-display text-base font-semibold text-foreground">
        {activeCall.studentName}
      </p>
      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
        {activeCall.scriptText}
      </p>
      <div className="mt-3 flex items-center gap-2">
        <button
          type="button"
          onClick={() => {
            setActiveCall(null);
            navigate('/quran');
          }}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground hover:opacity-95"
        >
          <BookOpen className="size-3.5" />
          {lang === 'ar' ? 'ابدأ القراءة' : lang === 'en' ? 'Start Studying' : 'ጥናት ጀምር'}
        </button>
        <button
          type="button"
          onClick={() =>
            void triggerVoiceStudyCall({
              studentName: activeCall.studentName,
              slotLabel: activeCall.slotLabel,
              lang,
            })
          }
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-medium text-foreground hover:bg-muted"
        >
          <Volume2 className="size-3.5" />
          {lang === 'ar' ? 'إعادة النداء' : lang === 'en' ? 'Repeat Call' : 'ድጋሚ ጥራ'}
        </button>
      </div>
    </div>
  );
}
