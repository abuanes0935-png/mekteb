import React, { useEffect, useState } from 'react';
import { Banknote, CheckCircle2, Clock, ExternalLink, Link2, MessageSquare, PhoneCall, Search, Sparkles } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button, Field, Input, StatusTag } from './ui.tsx';
import { WebStaffCallModal } from './WebStaffCallModal.tsx';
import { apiFetch, formatDate, useToast } from '../lib/api.tsx';
import { useI18n } from '../lib/i18n.tsx';
import { buildSupportCallWsUrl, callTonePlayer } from '../lib/supportCall.ts';
import { buildPublicPortalUrl, isAiStudioDevHost } from '../shared/publicUrl.ts';
import type { StudentStatus } from '../shared/types.ts';

export interface PublicStatusResult {
  referenceCode: string;
  studentName: string;
  status: StudentStatus;
  enrollmentType: 'trial' | 'regular';
  feeAmountEtb: number;
  paidMonths: number;
  courseTitle: string;
  preferredStartTime: string | null;
  preferredEndTime: string | null;
  websiteReply: string | null;
  websiteRepliedAt: string | null;
  websiteTrialLink: string | null;
  createdAt: string;
}

export function PublicRegistrationLookup({
  initialCode = '',
  initialPhone = '',
}: {
  initialCode?: string;
  initialPhone?: string;
}) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const [refCode, setRefCode] = useState(initialCode);
  const [phone, setPhone] = useState(initialPhone);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [result, setResult] = useState<PublicStatusResult | null>(null);
  const [publicAppUrl, setPublicAppUrl] = useState('');
  const [callModalOpen, setCallModalOpen] = useState(false);
  const [liveConnected, setLiveConnected] = useState(false);

  async function runLookup(codeVal: string, phoneVal: string) {
    setErrorMsg('');
    if (codeVal.trim().length < 3 || phoneVal.replace(/\D+/g, '').length < 6) {
      setErrorMsg(
        lang === 'am'
          ? 'እባክዎ የምዝገባ ኮድዎን እና ስልክ ቁጥርዎን ያስገቡ።'
          : lang === 'ar'
          ? 'يرجى إدخال رمز التسجيل ورقم الهاتف.'
          : 'Please enter your registration code and phone number.'
      );
      return;
    }
    setBusy(true);
    try {
      const json = await apiFetch<{
        ok?: boolean;
        publicAppUrl?: string;
        registration?: PublicStatusResult;
        error?: string;
      }>('/api/public/students/check-status', {
        method: 'POST',
        body: JSON.stringify({
          reference_code: codeVal.trim(),
          phone: phoneVal.trim(),
        }),
      });
      if (!json.ok || !json.registration) {
        throw new Error(json.error || t('statusCheckNotFound'));
      }
      setPublicAppUrl(json.publicAppUrl || '');
      setResult(json.registration);
    } catch (err) {
      setResult(null);
      setErrorMsg(err instanceof Error ? err.message : t('statusCheckNotFound'));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (initialCode && initialPhone) {
      setRefCode(initialCode);
      setPhone(initialPhone);
      runLookup(initialCode, initialPhone);
    }
  }, [initialCode, initialPhone]);

  // Use a short-lived one-time ticket so student identity details never appear in the WebSocket URL.
  useEffect(() => {
    const activeRef = result?.referenceCode;
    const activePhone = phone.trim();
    if (!activeRef || activePhone.replace(/\D+/g, '').length < 6) {
      setLiveConnected(false);
      return;
    }
    let cancelled = false;
    let ws: WebSocket | null = null;
    void (async () => {
      try {
        const ticketResponse = await apiFetch<{ ticket?: string }>('/api/public/students/support-watch-ticket', {
          method: 'POST',
          body: JSON.stringify({ reference_code: activeRef, phone: activePhone }),
        });
        if (cancelled || !ticketResponse.ticket) return;
        ws = new WebSocket(buildSupportCallWsUrl({ mode: 'student', ticket: ticketResponse.ticket }));
        ws.onopen = () => setLiveConnected(true);
        ws.onclose = () => setLiveConnected(false);
        ws.onmessage = (ev) => {
          try {
            const msg = JSON.parse(String(ev.data)) as {
              type?: string;
              referenceCode?: string;
              status?: StudentStatus;
              websiteReply?: string | null;
              websiteRepliedAt?: string | null;
              websiteTrialLink?: string | null;
            };
            if (msg.type === 'student:reply' && msg.referenceCode === activeRef) {
              setResult((prev) => {
                if (!prev) return prev;
                const changed =
                  msg.websiteReply !== prev.websiteReply ||
                  msg.websiteTrialLink !== prev.websiteTrialLink;
                if (changed && (msg.websiteReply || msg.websiteTrialLink)) {
                  callTonePlayer.playReplyChime();
                  toast.success(
                    lang === 'am'
                      ? 'ከማዕከሉ አዲስ ምላሽ ደርሶዎታል!'
                      : lang === 'ar'
                        ? 'وصل رد جديد من المركز!'
                        : 'New reply received from Al-Falah staff!'
                  );
                }
                return {
                  ...prev,
                  status: msg.status ?? prev.status,
                  websiteReply: msg.websiteReply ?? null,
                  websiteRepliedAt: msg.websiteRepliedAt ?? null,
                  websiteTrialLink: msg.websiteTrialLink ?? null,
                };
              });
            }
          } catch {
            // ignore
          }
        };
      } catch {
        if (!cancelled) setLiveConnected(false);
      }
    })();
    return () => {
      cancelled = true;
      try {
        ws?.close();
      } catch {
        // ignore
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result?.referenceCode, phone, lang]);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    runLookup(refCode, phone);
  }

  return (
    <div className="space-y-4">
      <p className="text-xs leading-relaxed text-muted-foreground">{t('checkStatusSub')}</p>

      <form onSubmit={handleSubmit} className="space-y-3">
        {errorMsg && (
          <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs font-medium text-destructive">
            {errorMsg}
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('regRefCodeLabel')}>
            <Input
              required
              value={refCode}
              onChange={(e) => setRefCode(e.target.value)}
              placeholder="ST-..."
              className="font-mono uppercase"
            />
          </Field>
          <Field label={t('phone')}>
            <Input
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+251 9..."
            />
          </Field>
        </div>

        <Button type="submit" disabled={busy}>
          <Search className="size-4" />
          {t('checkStatusBtn')}
        </Button>
      </form>

      {result && (
        <div className="rounded-xl border border-primary/30 bg-primary/5 p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/70 pb-3">
            <div>
              <p className="font-mono text-xs font-semibold text-primary">{result.referenceCode}</p>
              <h3 className="mt-0.5 font-display text-lg font-semibold text-foreground">
                {result.studentName}
              </h3>
            </div>
            <StatusTag status={result.status} />
          </div>

          <div className="grid gap-3 sm:grid-cols-2 text-xs">
            <div className="rounded-lg border border-border bg-card p-3">
              <p className="text-muted-foreground">{t('enrollmentTypeLabel')}</p>
              <p className="mt-1 flex items-center gap-1.5 font-semibold text-foreground">
                {result.enrollmentType === 'trial' ? (
                  <Sparkles className="size-3.5 text-primary" />
                ) : (
                  <Banknote className="size-3.5 text-primary" />
                )}
                {result.enrollmentType === 'trial' ? t('trialClassShort') : t('regularClassShort')}
              </p>
            </div>
            <div className="rounded-lg border border-border bg-card p-3">
              <p className="text-muted-foreground">{t('feeAmountEtbLabel')}</p>
              <p className="mt-1 font-mono text-sm font-bold text-foreground">
                {result.feeAmountEtb.toLocaleString()} {t('etbCurrency')}
              </p>
            </div>
            {result.courseTitle && (
              <div className="rounded-lg border border-border bg-card p-3">
                <p className="text-muted-foreground">{t('course')}</p>
                <p className="mt-1 font-semibold text-foreground">{result.courseTitle}</p>
              </div>
            )}
            {result.preferredStartTime && (
              <div className="rounded-lg border border-border bg-card p-3">
                <p className="text-muted-foreground">{t('preferredTimeLabel')}</p>
                <p className="mt-1 flex items-center gap-1.5 font-mono font-semibold text-foreground">
                  <Clock className="size-3.5 text-primary" />
                  {result.preferredStartTime}
                  {result.preferredEndTime ? `–${result.preferredEndTime}` : ''}
                </p>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-border bg-card p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <MessageSquare className="size-3.5 text-primary" />
                {t('centerReplyTitle')}
              </p>
              {result.websiteRepliedAt && (
                <span className="text-[11px] text-muted-foreground">
                  {formatDate(result.websiteRepliedAt)}
                </span>
              )}
            </div>

            {result.websiteReply || result.websiteTrialLink ? (
              <>
                {result.websiteReply && (
                  <p className="whitespace-pre-line text-sm leading-relaxed text-foreground">
                    {result.websiteReply}
                  </p>
                )}
                {result.websiteTrialLink && (() => {
                  const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';
                  const resolvedLink = buildPublicPortalUrl(result.websiteTrialLink, {
                    serverPublicUrl: publicAppUrl,
                    currentOrigin,
                  });
                  const canRouteLocally =
                    result.websiteTrialLink.startsWith('/') &&
                    !isAiStudioDevHost(currentOrigin) &&
                    (!publicAppUrl || resolvedLink.startsWith(currentOrigin));
                  return (
                    <div className="pt-1">
                      {canRouteLocally ? (
                        <Link
                          to={result.websiteTrialLink}
                          className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#0284C7] px-4 text-xs font-semibold text-white shadow-soft transition-colors hover:bg-[#0369A1]"
                        >
                          <Link2 className="size-4" />
                          {t('openAssignedLinkBtn')}
                        </Link>
                      ) : (
                        <a
                          href={resolvedLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#0284C7] px-4 text-xs font-semibold text-white shadow-soft transition-colors hover:bg-[#0369A1]"
                        >
                          <ExternalLink className="size-4" />
                          {t('openAssignedLinkBtn')}
                        </a>
                      )}
                    </div>
                  );
                })()}
              </>
            ) : (
              <div className="flex items-start gap-2 text-xs text-muted-foreground">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-primary" />
                <p>{t('noReplyYetNotice')}</p>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
              <span className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <span
                  className={`size-2 rounded-full ${
                    liveConnected ? 'bg-[#16A34A] animate-pulse' : 'bg-muted-foreground/40'
                  }`}
                />
                {liveConnected
                  ? lang === 'am'
                    ? 'ቀጥታ ምላሽ በመጠበቅ ላይ...'
                    : lang === 'ar'
                      ? 'متصل للرد الفوري'
                      : 'Live updates active'
                  : lang === 'am'
                    ? 'ምላሽ ሲላክ እዚህ ይታያል'
                    : lang === 'ar'
                      ? 'سيظهر الرد هنا'
                      : 'Replies appear here'}
              </span>
              <Button
                type="button"
                className="h-9 px-3.5 text-xs"
                onClick={() => setCallModalOpen(true)}
              >
                <PhoneCall className="size-3.5" />
                {lang === 'am'
                  ? 'ወደ ስታፍ በቀጥታ ደውል'
                  : lang === 'ar'
                    ? 'اتصل بالإدارة مباشرة'
                    : 'Call Staff Directly'}
              </Button>
            </div>
          </div>

          <WebStaffCallModal
            open={callModalOpen}
            onClose={() => setCallModalOpen(false)}
            initialName={result.studentName}
            initialPhone={phone.trim()}
            initialReferenceCode={result.referenceCode}
          />
        </div>
      )}
    </div>
  );
}
