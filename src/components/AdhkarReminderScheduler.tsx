import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlarmClock, Bell, BookOpen, Moon, Sun, Volume2, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import type { AdhkarPeriod } from '../data/adhkarData.ts';
import { apiFetch, getClientLocalClock } from '../lib/api.tsx';
import { useI18n } from '../lib/i18n.tsx';
import { getOrCreateGuestLearnerKey, playStudyBellChime, speakBrowserFallback } from '../lib/quranUtils.ts';
import type { AdhkarReminderConfig } from '../shared/types.ts';

export interface LocalAdhkarReminderSettings {
  id?: string;
  device_key: string;
  display_name: string;
  morning_enabled: boolean;
  morning_time: string;
  evening_enabled: boolean;
  evening_time: string;
  voice_enabled: boolean;
}

interface ActiveAdhkarAlert {
  period: AdhkarPeriod;
  scheduledTime: string;
  title: string;
  message: string;
  displayName: string;
}

const LOCAL_CONFIG_KEY = 'alfalah_adhkar_reminder_v1';
const LOCAL_SENT_KEY = 'alfalah_adhkar_sent_v1';
const LOCAL_SNOOZE_KEY = 'alfalah_adhkar_snooze_v1';

export function getDefaultLocalAdhkarReminder(): LocalAdhkarReminderSettings {
  return {
    device_key: getOrCreateGuestLearnerKey(),
    display_name: '',
    morning_enabled: true,
    morning_time: '06:00',
    evening_enabled: true,
    evening_time: '17:30',
    voice_enabled: true,
  };
}

export function readLocalAdhkarReminder(): LocalAdhkarReminderSettings {
  const fallback = getDefaultLocalAdhkarReminder();
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(LOCAL_CONFIG_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<LocalAdhkarReminderSettings>;
    return {
      id: typeof parsed.id === 'string' ? parsed.id : undefined,
      device_key:
        typeof parsed.device_key === 'string' && parsed.device_key.trim()
          ? parsed.device_key.trim()
          : fallback.device_key,
      display_name: typeof parsed.display_name === 'string' ? parsed.display_name : '',
      morning_enabled:
        typeof parsed.morning_enabled === 'boolean'
          ? parsed.morning_enabled
          : fallback.morning_enabled,
      morning_time:
        typeof parsed.morning_time === 'string' && /^\d{2}:\d{2}$/.test(parsed.morning_time)
          ? parsed.morning_time
          : fallback.morning_time,
      evening_enabled:
        typeof parsed.evening_enabled === 'boolean'
          ? parsed.evening_enabled
          : fallback.evening_enabled,
      evening_time:
        typeof parsed.evening_time === 'string' && /^\d{2}:\d{2}$/.test(parsed.evening_time)
          ? parsed.evening_time
          : fallback.evening_time,
      voice_enabled:
        typeof parsed.voice_enabled === 'boolean' ? parsed.voice_enabled : fallback.voice_enabled,
    };
  } catch {
    return fallback;
  }
}

export function writeLocalAdhkarReminder(settings: LocalAdhkarReminderSettings): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOCAL_CONFIG_KEY, JSON.stringify(settings));
    window.dispatchEvent(new CustomEvent('alfalah-adhkar-reminder-updated'));
  } catch {
    // ignore storage errors
  }
}

function readSentCache(): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(LOCAL_SENT_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function writeSentCache(map: Record<string, string>): void {
  try {
    window.localStorage.setItem(LOCAL_SENT_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

function readSnoozeUntil(): Record<string, number> {
  try {
    const raw = window.localStorage.getItem(LOCAL_SNOOZE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, number>) : {};
  } catch {
    return {};
  }
}

function writeSnoozeUntil(map: Record<string, number>): void {
  try {
    window.localStorage.setItem(LOCAL_SNOOZE_KEY, JSON.stringify(map));
  } catch {
    // ignore
  }
}

export function triggerAdhkarReminderAlert(opts: {
  period: AdhkarPeriod;
  scheduledTime: string;
  displayName?: string;
  voiceEnabled?: boolean;
  lang?: 'am' | 'ar' | 'en';
}): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent('alfalah-adhkar-trigger-alert', {
      detail: opts,
    })
  );
}

function buildAlertCopy(
  period: AdhkarPeriod,
  scheduledTime: string,
  displayName: string,
  lang: 'am' | 'ar' | 'en'
): { title: string; message: string; voiceScript: string } {
  const cleanName = displayName.trim();
  if (lang === 'ar') {
    const title = period === 'morning' ? 'تذكير أذكار الصباح' : 'تذكير أذكار المساء';
    const message =
      period === 'morning'
        ? `${cleanName ? `يا ${cleanName}، ` : ''}حان الآن موعد قراءة أذكار الصباح (${scheduledTime}).`
        : `${cleanName ? `يا ${cleanName}، ` : ''}حان الآن موعد قراءة أذكار المساء (${scheduledTime}).`;
    return { title, message, voiceScript: message };
  }
  if (lang === 'en') {
    const title = period === 'morning' ? 'Morning Adhkar Reminder' : 'Evening Adhkar Reminder';
    const message =
      period === 'morning'
        ? `${cleanName ? `${cleanName}, ` : ''}it is time for your Morning Adhkar (${scheduledTime}).`
        : `${cleanName ? `${cleanName}, ` : ''}it is time for your Evening Adhkar (${scheduledTime}).`;
    return { title, message, voiceScript: message };
  }
  const title =
    period === 'morning'
      ? 'የጠዋት አዝካር ማስታወሻ (አዝካሩ ሶባህ)'
      : 'የማታ አዝካር ማስታወሻ (አዝካሩል መሳእ)';
  const message =
    period === 'morning'
      ? `${cleanName ? `${cleanName}፣ ` : ''}የጠዋት አዝካርዎን (${scheduledTime}) የሚያነቡበት ሰዓት ደርሷል!`
      : `${cleanName ? `${cleanName}፣ ` : ''}የማታ አዝካርዎን (${scheduledTime}) የሚያነቡበት ሰዓት ደርሷል!`;
  return { title, message, voiceScript: message };
}

export function AdhkarReminderScheduler() {
  const { lang } = useI18n();
  const navigate = useNavigate();
  const [config, setConfig] = useState<LocalAdhkarReminderSettings>(() =>
    readLocalAdhkarReminder()
  );
  const [activeAlert, setActiveAlert] = useState<ActiveAdhkarAlert | null>(null);
  const busyRef = useRef(false);

  const syncFromServer = useCallback(async () => {
    const local = readLocalAdhkarReminder();
    setConfig(local);
    try {
      const res = await apiFetch<{ reminder: AdhkarReminderConfig | null }>(
        `/api/adhkar/reminders?device_key=${encodeURIComponent(local.device_key)}`
      );
      if (res?.reminder) {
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
        setConfig(merged);
        try {
          window.localStorage.setItem(LOCAL_CONFIG_KEY, JSON.stringify(merged));
        } catch {
          // ignore
        }
      }
    } catch {
      // keep local config when offline
    }
  }, []);

  const fireAlert = useCallback(
    async (opts: {
      period: AdhkarPeriod;
      scheduledTime: string;
      displayName?: string;
      voiceEnabled?: boolean;
      overrideLang?: 'am' | 'ar' | 'en';
    }) => {
      const effectiveLang = opts.overrideLang ?? lang;
      const copy = buildAlertCopy(
        opts.period,
        opts.scheduledTime,
        opts.displayName ?? config.display_name ?? '',
        effectiveLang
      );

      playStudyBellChime();
      setActiveAlert({
        period: opts.period,
        scheduledTime: opts.scheduledTime,
        title: copy.title,
        message: copy.message,
        displayName: opts.displayName ?? config.display_name ?? '',
      });

      if (opts.voiceEnabled !== false) {
        try {
          const ttsRes = await apiFetch<{ audioBase64?: string; mimeType?: string }>(
            '/api/quran/coach-tts',
            {
              method: 'POST',
              body: JSON.stringify({
                text: copy.voiceScript,
                lang: effectiveLang,
                voice: 'Charon',
                stylePreset: 'madinah_adhkar',
              }),
            }
          );
          if (ttsRes?.audioBase64) {
            const audio = new Audio(
              `data:${ttsRes.mimeType || 'audio/wav'};base64,${ttsRes.audioBase64}`
            );
            await audio.play().catch(() => {
              speakBrowserFallback(copy.voiceScript, effectiveLang);
            });
          } else {
            speakBrowserFallback(copy.voiceScript, effectiveLang);
          }
        } catch {
          speakBrowserFallback(copy.voiceScript, effectiveLang);
        }
      }

      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        try {
          new Notification(copy.title, {
            body: copy.message,
            icon: '/assets/aistudio/alfalah-logo.png',
          });
        } catch {
          // ignore notification error
        }
      }
    },
    [config.display_name, lang]
  );

  useEffect(() => {
    void syncFromServer();
    const onUpdated = () => setConfig(readLocalAdhkarReminder());
    const onTrigger = (ev: Event) => {
      const detail = (ev as CustomEvent<{
        period: AdhkarPeriod;
        scheduledTime: string;
        displayName?: string;
        voiceEnabled?: boolean;
        lang?: 'am' | 'ar' | 'en';
      }>).detail;
      if (!detail) return;
      void fireAlert({
        period: detail.period,
        scheduledTime: detail.scheduledTime,
        displayName: detail.displayName,
        voiceEnabled: detail.voiceEnabled,
        overrideLang: detail.lang,
      });
    };
    window.addEventListener('alfalah-adhkar-reminder-updated', onUpdated);
    window.addEventListener('alfalah-adhkar-trigger-alert', onTrigger);
    return () => {
      window.removeEventListener('alfalah-adhkar-reminder-updated', onUpdated);
      window.removeEventListener('alfalah-adhkar-trigger-alert', onTrigger);
    };
  }, [fireAlert, syncFromServer]);

  useEffect(() => {
    const checkDue = async () => {
      if (busyRef.current) return;
      const { localTime, localDate } = getClientLocalClock();
      const [hh, mm] = localTime.split(':').map(Number);
      const nowMins = (hh || 0) * 60 + (mm || 0);
      const sentMap = readSentCache();
      const snoozeMap = readSnoozeUntil();
      const nowTs = Date.now();

      for (const period of ['morning', 'evening'] as const) {
        const enabled = period === 'morning' ? config.morning_enabled : config.evening_enabled;
        const targetTime = period === 'morning' ? config.morning_time : config.evening_time;
        if (!enabled || !targetTime || !/^\d{2}:\d{2}$/.test(targetTime)) continue;

        const snoozeUntil = snoozeMap[period] ?? 0;
        const isSnoozeDue = snoozeUntil > 0 && nowTs >= snoozeUntil;

        const [th, tm] = targetTime.split(':').map(Number);
        const targetMins = (th || 0) * 60 + (tm || 0);
        const diff = nowMins - targetMins;
        const alreadySentToday = sentMap[period] === localDate;

        if ((diff >= 0 && diff <= 5 && !alreadySentToday) || isSnoozeDue) {
          busyRef.current = true;
          if (isSnoozeDue) {
            delete snoozeMap[period];
            writeSnoozeUntil(snoozeMap);
          }
          sentMap[period] = localDate;
          writeSentCache(sentMap);

          await fireAlert({
            period,
            scheduledTime: targetTime,
            displayName: config.display_name,
            voiceEnabled: config.voice_enabled,
          });

          if (config.id) {
            apiFetch('/api/adhkar/reminders/mark-sent', {
              method: 'POST',
              body: JSON.stringify({ id: config.id, period, localDate }),
            }).catch(() => {});
          }

          busyRef.current = false;
          return;
        }
      }
    };

    void checkDue();
    const timer = window.setInterval(checkDue, 25_000);
    return () => window.clearInterval(timer);
  }, [config, fireAlert]);

  if (!activeAlert) return null;

  const isMorning = activeAlert.period === 'morning';

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 left-4 z-50 max-w-sm rounded-2xl border border-gold/60 bg-card p-4 shadow-lift animate-rise"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2 text-primary">
          {isMorning ? <Sun className="size-4 shrink-0 text-amber-500" /> : <Moon className="size-4 shrink-0 text-sky-600" />}
          <span className="text-xs font-semibold">
            {activeAlert.title} · {activeAlert.scheduledTime}
          </span>
        </div>
        <button
          type="button"
          onClick={() => setActiveAlert(null)}
          aria-label="Close reminder"
          className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="size-4" />
        </button>
      </div>

      <p className="mt-2 text-sm font-medium leading-relaxed text-foreground">
        {activeAlert.message}
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => {
            const p = activeAlert.period;
            setActiveAlert(null);
            navigate(`/adhkar?period=${p}`);
          }}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#0284C7] px-3 text-xs font-semibold text-white hover:bg-[#0369A1]"
        >
          <BookOpen className="size-3.5" />
          {lang === 'ar'
            ? isMorning
              ? 'افتح أذكار الصباح'
              : 'افتح أذكار المساء'
            : lang === 'en'
              ? isMorning
                ? 'Open Morning Adhkar'
                : 'Open Evening Adhkar'
              : isMorning
                ? 'የጠዋት አዝካር ክፈት'
                : 'የማታ አዝካር ክፈት'}
        </button>
        <button
          type="button"
          onClick={() => {
            const snoozeMap = readSnoozeUntil();
            snoozeMap[activeAlert.period] = Date.now() + 15 * 60_000;
            writeSnoozeUntil(snoozeMap);
            setActiveAlert(null);
          }}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-2.5 text-xs font-medium text-foreground hover:bg-muted"
        >
          <AlarmClock className="size-3.5" />
          {lang === 'ar' ? 'تأجيل ١٥د' : lang === 'en' ? 'Snooze 15m' : 'ከ15 ደቂቃ በኋላ'}
        </button>
        <button
          type="button"
          onClick={() =>
            void fireAlert({
              period: activeAlert.period,
              scheduledTime: activeAlert.scheduledTime,
              displayName: activeAlert.displayName,
              voiceEnabled: true,
            })
          }
          className="inline-flex h-8 items-center gap-1 rounded-lg border border-border px-2.5 text-xs font-medium text-foreground hover:bg-muted"
          aria-label="Replay sound"
        >
          <Volume2 className="size-3.5" />
        </button>
      </div>
    </div>
  );
}

export { Bell };
