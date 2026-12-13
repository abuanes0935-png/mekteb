import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Bot,
  ExternalLink,
  Loader2,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  User as UserIcon,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button, cn } from './ui.tsx';
import { SAFINAT_CHAPTERS } from '../data/safinatChapters.ts';
import { ApiError, apiFetch } from '../lib/api.tsx';
import { useI18n } from '../lib/i18n.tsx';

export interface CitedChapter {
  chapterId: string;
  title: string;
  sectionId?: string;
  reason?: string;
}

interface AssistantMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  citedChapters?: CitedChapter[];
  followUps?: string[];
}

export interface SafinatAiAssistantProps {
  activeChapterId?: string;
  initialPrompt?: string;
  onSelectChapter?: (chapterId: string, sectionId?: string) => void;
  compact?: boolean;
  className?: string;
}

export function SafinatAiAssistant({
  activeChapterId,
  initialPrompt,
  onSelectChapter,
  compact = false,
  className,
}: SafinatAiAssistantProps) {
  const { t, lang } = useI18n();
  const [answerLang, setAnswerLang] = useState<'auto' | 'am' | 'en' | 'ar'>('auto');
  const [input, setInput] = useState(initialPrompt ?? '');
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastQuestion, setLastQuestion] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (initialPrompt && initialPrompt.trim()) {
      setInput(initialPrompt);
    }
  }, [initialPrompt]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, busy]);

  const starters = [
    t('aiHelperStarter1'),
    t('aiHelperStarter2'),
    t('aiHelperStarter3'),
    t('aiHelperStarter4'),
  ];

  async function sendQuestion(questionText: string, options?: { skipUserAppend?: boolean }) {
    const clean = questionText.trim();
    if (!clean || busy) return;

    setErrorMsg(null);
    setLastQuestion(clean);

    let nextMessages = messages;
    if (!options?.skipUserAppend) {
      const userMsg: AssistantMessage = {
        id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        role: 'user',
        text: clean,
      };
      nextMessages = [...messages, userMsg];
      setMessages(nextMessages);
      setInput('');
    }
    setBusy(true);

    try {
      const resolvedLanguage = answerLang === 'auto' ? lang : answerLang;
      const historyPayload = nextMessages.slice(-7, -1).map((m) => ({
        role: m.role,
        text: m.text,
      }));

      const res = await apiFetch<{
        answer: string;
        citedChapters?: CitedChapter[];
        followUps?: string[];
      }>('/api/public/safinat-assistant', {
        method: 'POST',
        body: JSON.stringify({
          question: clean,
          chapterId: activeChapterId || undefined,
          language: resolvedLanguage,
          history: historyPayload,
        }),
      });

      const assistantMsg: AssistantMessage = {
        id: `a-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        role: 'assistant',
        text: res.answer || '',
        citedChapters: Array.isArray(res.citedChapters) ? res.citedChapters : [],
        followUps: Array.isArray(res.followUps) ? res.followUps : [],
      };
      setMessages((prev) => [...prev, assistantMsg]);
      setLastQuestion(null);
    } catch (err) {
      if (err instanceof ApiError) {
        const lower = err.message.toLowerCase();
        if (err.status === 403 || err.message.includes('AI_CREDITS')) {
          setErrorMsg(t('aiHelperNoKeyNotice'));
        } else if (
          err.status === 503 ||
          err.status === 429 ||
          err.message.includes('AI_BUSY') ||
          lower.includes('unavailable') ||
          lower.includes('high demand')
        ) {
          setErrorMsg(t('aiHelperBusyNotice'));
        } else {
          setErrorMsg(err.message);
        }
      } else {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setBusy(false);
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    void sendQuestion(input);
  }

  return (
    <div
      className={cn(
        'flex flex-col overflow-hidden rounded-2xl border border-primary/25 bg-card shadow-soft',
        className
      )}
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-secondary/45 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm">
            <Sparkles className="size-4" />
          </span>
          <div className="min-w-0">
            <h3 className="truncate font-display text-base font-semibold text-foreground">
              {t('aiHelperTitle')}
            </h3>
            {!compact && (
              <p className="line-clamp-1 text-xs text-muted-foreground">{t('aiHelperSub')}</p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <label className="sr-only" htmlFor="ai-lang-select">
            {t('aiHelperLanguage')}
          </label>
          <select
            id="ai-lang-select"
            value={answerLang}
            onChange={(e) => setAnswerLang(e.target.value as 'auto' | 'am' | 'en' | 'ar')}
            className="h-8 rounded-lg border border-border bg-background px-2 text-xs font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
          >
            <option value="auto">{t('aiHelperLangAuto')}</option>
            <option value="am">አማርኛ</option>
            <option value="en">English</option>
            <option value="ar">العربية</option>
          </select>

          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setMessages([]);
                setErrorMsg(null);
              }}
              title={t('aiHelperClearChat')}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-background px-2 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <Trash2 className="size-3.5" />
              {!compact && <span className="hidden sm:inline">{t('aiHelperClearChat')}</span>}
            </button>
          )}
        </div>
      </div>

      {/* Chat Viewport */}
      <div
        ref={scrollRef}
        className={cn(
          'flex-1 space-y-3 overflow-y-auto bg-background/50 p-4',
          compact ? 'min-h-[240px] max-h-[340px]' : 'min-h-[300px] max-h-[460px]'
        )}
      >
        {messages.length === 0 ? (
          <div className="space-y-3">
            <div className="flex items-start gap-2.5 rounded-xl border border-border bg-card p-3.5 text-xs leading-relaxed text-muted-foreground">
              <Bot className="mt-0.5 size-4 shrink-0 text-primary" />
              <p>{t('aiHelperSub')}</p>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {starters.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => void sendQuestion(prompt)}
                  disabled={busy}
                  className="rounded-xl border border-border bg-card px-3 py-2 text-start text-xs font-medium text-foreground transition-colors hover:border-primary/45 hover:bg-secondary/40"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((m) => (
            <div
              key={m.id}
              className={cn(
                'flex items-start gap-2.5',
                m.role === 'user' ? 'flex-row-reverse' : 'flex-row'
              )}
            >
              <span
                className={cn(
                  'flex size-7 shrink-0 items-center justify-center rounded-lg',
                  m.role === 'user'
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-secondary text-primary'
                )}
              >
                {m.role === 'user' ? (
                  <UserIcon className="size-3.5" />
                ) : (
                  <Bot className="size-3.5" />
                )}
              </span>

              <div
                className={cn(
                  'max-w-[85%] space-y-2.5 rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed',
                  m.role === 'user'
                    ? 'bg-primary text-primary-foreground'
                    : 'border border-border bg-card text-foreground'
                )}
              >
                <div className="whitespace-pre-line">{m.text}</div>

                {m.role === 'assistant' && m.citedChapters && m.citedChapters.length > 0 && (
                  <div className="space-y-1.5 border-t border-border/70 pt-2">
                    <p className="text-[11px] font-semibold text-muted-foreground">
                      {t('aiHelperCitedChapters')}:
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {m.citedChapters.map((c, idx) => {
                        const chapterObj = SAFINAT_CHAPTERS.find((ch) => ch.id === c.chapterId);
                        const label = chapterObj?.title || c.title || c.chapterId;
                        if (onSelectChapter) {
                          return (
                            <button
                              key={`${c.chapterId}-${idx}`}
                              type="button"
                              onClick={() => onSelectChapter(c.chapterId, c.sectionId)}
                              title={c.reason || label}
                              className="inline-flex items-center gap-1 rounded-lg border border-primary/30 bg-secondary/70 px-2.5 py-1 text-[11px] font-semibold text-primary transition-colors hover:bg-primary hover:text-primary-foreground"
                            >
                              <BookOpen className="size-3" />
                              <span>{label}</span>
                            </button>
                          );
                        }
                        return (
                          <Link
                            key={`${c.chapterId}-${idx}`}
                            to={`/kitab?chapter=${encodeURIComponent(c.chapterId)}${
                              c.sectionId ? `&section=${encodeURIComponent(c.sectionId)}` : ''
                            }`}
                            title={c.reason || label}
                            className="inline-flex items-center gap-1 rounded-lg border border-primary/30 bg-secondary/70 px-2.5 py-1 text-[11px] font-semibold text-primary transition-colors hover:bg-primary hover:text-primary-foreground"
                          >
                            <BookOpen className="size-3" />
                            <span>{label}</span>
                            <ExternalLink className="size-2.5 opacity-75" />
                          </Link>
                        );
                      })}
                    </div>
                  </div>
                )}

                {m.role === 'assistant' && m.followUps && m.followUps.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {m.followUps.slice(0, 3).map((fu) => (
                      <button
                        key={fu}
                        type="button"
                        onClick={() => void sendQuestion(fu)}
                        disabled={busy}
                        className="rounded-lg border border-border bg-background px-2.5 py-1 text-start text-[11px] font-medium text-foreground transition-colors hover:border-primary/40 hover:bg-muted"
                      >
                        {fu}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))
        )}

        {busy && (
          <div className="flex items-center gap-2 rounded-xl border border-border bg-card px-3.5 py-2.5 text-xs text-muted-foreground">
            <Loader2 className="size-4 animate-spin text-primary" />
            <span>{t('aiHelperThinking')}</span>
          </div>
        )}

        {errorMsg && (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-destructive/35 bg-destructive/10 px-3.5 py-2.5 text-xs font-medium text-destructive">
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 size-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
            {lastQuestion && !busy && (
              <button
                type="button"
                onClick={() => void sendQuestion(lastQuestion, { skipUserAppend: true })}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-destructive/30 bg-background px-2.5 py-1 text-[11px] font-semibold text-destructive transition-colors hover:bg-destructive/15"
              >
                <RefreshCw className="size-3" />
                <span>{t('retryBtn')}</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Prompt Composer */}
      <form
        onSubmit={handleSubmit}
        className="flex items-center gap-2 border-t border-border bg-card p-3"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={t('aiHelperPlaceholder')}
          disabled={busy}
          className="h-10 flex-1 rounded-xl border border-border bg-background px-3.5 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
        />
        <Button type="submit" size="sm" disabled={busy || input.trim().length < 2}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
          <span className="hidden sm:inline">{t('aiHelperSend')}</span>
        </Button>
      </form>
    </div>
  );
}
