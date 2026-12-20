import React, { useEffect, useState } from 'react';
import { Banknote, CheckCircle2, Clock, MessageSquare, PhoneCall, Search, Send, Sparkles } from 'lucide-react';
import { Button, Field, Input, Select, Textarea } from './ui.tsx';
import { WebStaffCallModal } from './WebStaffCallModal.tsx';
import { apiFetch, useToast } from '../lib/api.tsx';
import { useI18n } from '../lib/i18n.tsx';
import { buildSupportCallWsUrl, callTonePlayer } from '../lib/supportCall.ts';

export interface PublicCourseOption {
  id: string;
  title: string;
  level: string;
  description: string;
  monthly_fee_etb?: number;
}

export function PublicRegisterForm({
  courses,
  compact = false,
  onSwitchToCheckStatus,
}: {
  courses: PublicCourseOption[];
  compact?: boolean;
  onSwitchToCheckStatus?: (referenceCode: string, phone: string) => void;
}) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [enrollmentType, setEnrollmentType] = useState<'trial' | 'regular'>('trial');
  const [courseId, setCourseId] = useState(courses[0]?.id ?? '');
  const [paidMonths, setPaidMonths] = useState('1');
  const [preferredNote, setPreferredNote] = useState('');
  const [remainingLessons, setRemainingLessons] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [callModalOpen, setCallModalOpen] = useState(false);
  const [liveReply, setLiveReply] = useState<string | null>(null);
  const [success, setSuccess] = useState<{
    referenceCode: string;
    studentName: string;
    phone: string;
    enrollmentType: 'trial' | 'regular';
    feeAmountEtb: number;
  } | null>(null);

  useEffect(() => {
    if (!courseId && courses.length > 0) {
      setCourseId(courses[0].id);
    }
  }, [courses, courseId]);

  useEffect(() => {
    if (!success) {
      setLiveReply(null);
      return;
    }
    let cancelled = false;
    let ws: WebSocket | null = null;
    void (async () => {
      try {
        const ticketResponse = await apiFetch<{ ticket?: string }>('/api/public/students/support-watch-ticket', {
          method: 'POST',
          body: JSON.stringify({ reference_code: success.referenceCode, phone: success.phone }),
        });
        if (cancelled || !ticketResponse.ticket) return;
        ws = new WebSocket(buildSupportCallWsUrl({ mode: 'student', ticket: ticketResponse.ticket }));
        ws.onmessage = (ev) => {
          try {
            const msg = JSON.parse(String(ev.data)) as {
              type?: string;
              websiteReply?: string | null;
            };
            if (msg.type === 'student:reply' && msg.websiteReply) {
              setLiveReply((prev) => {
                if (prev !== msg.websiteReply) {
                  callTonePlayer.playReplyChime();
                  toast.success(
                    lang === 'am'
                      ? 'ከማዕከሉ አዲስ ምላሽ ደርሶዎታል!'
                      : lang === 'ar'
                        ? 'وصل رد جديد من المركز!'
                        : 'New reply received from Al-Falah staff!'
                  );
                }
                return msg.websiteReply || null;
              });
            }
          } catch {
            // ignore
          }
        };
      } catch {
        // Live updates are optional; the registration remains available through status lookup.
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
  }, [success, lang, toast]);

  const selectedCourse = courses.find((c) => c.id === courseId) ?? courses[0];
  const monthlyFeeEtb = selectedCourse?.monthly_fee_etb ?? 1500;
  const parsedMonths = Math.max(1, Math.min(60, Math.trunc(Number(paidMonths) || 1)));
  const estimatedTotalEtb = enrollmentType === 'trial' ? 0 : monthlyFeeEtb * parsedMonths;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg('');
    if (fullName.trim().length < 2 || phone.trim().length < 6) {
      setErrorMsg(
        lang === 'am'
          ? 'እባክዎ ሙሉ ስምዎን እና ስልክ ቁጥርዎን ያስገቡ።'
          : lang === 'ar'
          ? 'يرجى إدخال الاسم الكامل ورقم الهاتف.'
          : 'Please enter your full name and phone number.'
      );
      return;
    }
    setBusy(true);
    try {
      const submittedPhone = phone.trim();
      const json = await apiFetch<{
        ok?: boolean;
        referenceCode?: string;
        studentName?: string;
        enrollmentType?: 'trial' | 'regular';
        feeAmountEtb?: number;
        error?: string;
      }>('/api/public/students/register', {
        method: 'POST',
        body: JSON.stringify({
          full_name: fullName.trim(),
          phone: submittedPhone,
          enrollment_type: enrollmentType,
          course_id: courseId || undefined,
          paid_months: enrollmentType === 'trial' ? 0 : parsedMonths,
          preferred_time_note: preferredNote.trim() || undefined,
          remaining_lessons: remainingLessons.trim() || undefined,
        }),
      });
      if (!json.ok) {
        throw new Error(json.error || 'Registration failed');
      }
      setSuccess({
        referenceCode: json.referenceCode || 'REG',
        studentName: json.studentName || fullName.trim(),
        phone: submittedPhone,
        enrollmentType: json.enrollmentType === 'trial' ? 'trial' : enrollmentType,
        feeAmountEtb: typeof json.feeAmountEtb === 'number' ? json.feeAmountEtb : estimatedTotalEtb,
      });
      setFullName('');
      setPhone('');
      setPreferredNote('');
      setRemainingLessons('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  if (success) {
    return (
      <div className="rounded-xl border border-primary/30 bg-primary/5 p-6 text-center space-y-3">
        <CheckCircle2 className="mx-auto size-10 text-primary" />
        <h3 className="font-display text-xl font-semibold text-foreground">
          {t('publicRegSuccessTitle')}
        </h3>
        <p className="mx-auto max-w-md text-sm text-muted-foreground">
          {t('publicRegSuccessDesc', {
            code: success.referenceCode,
            name: success.studentName,
          })}
        </p>
        <div className="mx-auto flex max-w-md flex-wrap items-center justify-center gap-3 rounded-lg border border-border bg-card px-4 py-2.5 text-xs">
          <span>
            {t('regRefCodeLabel')}:{' '}
            <strong className="font-mono text-primary">{success.referenceCode}</strong>
          </span>
          <span className="text-muted-foreground">·</span>
          <span>
            {success.enrollmentType === 'trial' ? t('trialClassShort') : t('regularClassShort')}:{' '}
            <strong className="font-mono text-foreground">
              {success.feeAmountEtb.toLocaleString()} {t('etbCurrency')}
            </strong>
          </span>
        </div>
        <p className="mx-auto max-w-md text-xs text-muted-foreground">{t('saveCodeNotice')}</p>
        {liveReply && (
          <div className="mx-auto max-w-md rounded-xl border border-[#16A34A]/40 bg-[#16A34A]/10 p-4 text-start space-y-1.5">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-[#15803D]">
              <MessageSquare className="size-3.5" />
              {lang === 'am'
                ? 'ከማዕከሉ የቀጥታ ምላሽ'
                : lang === 'ar'
                  ? 'رد مباشر من المركز'
                  : 'Live Staff Reply'}
            </p>
            <p className="whitespace-pre-line text-sm text-foreground">{liveReply}</p>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
          <Button type="button" onClick={() => setCallModalOpen(true)}>
            <PhoneCall className="size-4" />
            {lang === 'am'
              ? 'አሁን ወደ ስታፍ ደውል'
              : lang === 'ar'
                ? 'اتصل بالإدارة الآن'
                : 'Call Staff Directly'}
          </Button>
          {onSwitchToCheckStatus && (
            <Button
              type="button"
              variant="outline"
              onClick={() => onSwitchToCheckStatus(success.referenceCode, success.phone)}
            >
              <Search className="size-4" />
              {t('goToCheckReplyBtn')}
            </Button>
          )}
          <Button type="button" variant="outline" onClick={() => setSuccess(null)}>
            {t('registerAnotherStudent')}
          </Button>
        </div>
        <WebStaffCallModal
          open={callModalOpen}
          onClose={() => setCallModalOpen(false)}
          initialName={success.studentName}
          initialPhone={success.phone}
          initialReferenceCode={success.referenceCode}
        />
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {errorMsg && (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs font-medium text-destructive">
          {errorMsg}
        </div>
      )}

      {/* Class Type: Free Trial Class vs Regular Paid Plan in ETB */}
      <div className="space-y-2">
        <p className="text-xs font-semibold text-foreground">{t('enrollmentTypeLabel')}</p>
        <div className="grid gap-2.5 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => setEnrollmentType('trial')}
            className={`rounded-xl border p-3.5 text-start transition-colors ${
              enrollmentType === 'trial'
                ? 'border-primary bg-primary/10 ring-1 ring-primary'
                : 'border-border bg-background hover:border-primary/40'
            }`}
          >
            <span className="flex items-center justify-between gap-2 text-xs font-semibold text-foreground">
              <span className="inline-flex items-center gap-1.5">
                <Sparkles className="size-3.5 text-primary" />
                {t('trialClassShort')}
              </span>
              <span className="rounded-md bg-primary px-2 py-0.5 font-mono text-[11px] text-primary-foreground">
                0 {t('etbCurrency')}
              </span>
            </span>
            <span className="mt-1 block text-[11px] leading-snug text-muted-foreground">
              {t('trialClassDesc')}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setEnrollmentType('regular')}
            className={`rounded-xl border p-3.5 text-start transition-colors ${
              enrollmentType === 'regular'
                ? 'border-primary bg-primary/10 ring-1 ring-primary'
                : 'border-border bg-background hover:border-primary/40'
            }`}
          >
            <span className="flex items-center justify-between gap-2 text-xs font-semibold text-foreground">
              <span className="inline-flex items-center gap-1.5">
                <Banknote className="size-3.5 text-primary" />
                {t('regularClassShort')}
              </span>
              <span className="rounded-md bg-secondary px-2 py-0.5 font-mono text-[11px] text-foreground">
                {monthlyFeeEtb.toLocaleString()} {t('etbCurrency')}/{t('monthsUnit')}
              </span>
            </span>
            <span className="mt-1 block text-[11px] leading-snug text-muted-foreground">
              {t('regularClassDesc')}
            </span>
          </button>
        </div>
      </div>

      <div className={compact ? 'space-y-3' : 'grid gap-4 sm:grid-cols-2'}>
        <Field label={t('studentName')}>
          <Input
            required
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="e.g. Abdurahman Jemal"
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

      <div className={compact || enrollmentType === 'trial' ? 'space-y-3' : 'grid gap-4 sm:grid-cols-2'}>
        <Field label={t('publicRegCourseLabel')}>
          <Select value={courseId} onChange={(e) => setCourseId(e.target.value)}>
            <option value="">{t('none')}</option>
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title} · {c.level} ({(c.monthly_fee_etb ?? 1500).toLocaleString()} {t('etbCurrency')})
              </option>
            ))}
          </Select>
        </Field>
        {enrollmentType === 'regular' && (
          <Field label={t('paidMonths')}>
            <Input
              type="number"
              min={1}
              max={60}
              value={paidMonths}
              onChange={(e) => setPaidMonths(e.target.value)}
            />
          </Field>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/25 bg-primary/5 px-3.5 py-2.5 text-xs">
        <span className="font-medium text-foreground">{t('estimatedTotalEtb')}:</span>
        <span className="font-mono text-sm font-bold text-primary">
          {estimatedTotalEtb === 0
            ? `0 ${t('etbCurrency')} (${t('trialClassShort')})`
            : `${estimatedTotalEtb.toLocaleString()} ${t('etbCurrency')}`}
        </span>
      </div>

      <div className="rounded-lg border border-border bg-muted/30 p-3 space-y-2.5">
        <p className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
          <Clock className="size-3.5 text-primary" />
          {t('studentScheduleManagedByRegistrar')}
        </p>
        <Field label={t('preferredTimeNote')}>
          <Input
            value={preferredNote}
            onChange={(e) => setPreferredNote(e.target.value)}
            placeholder={t('preferredTimeNotePlaceholder')}
          />
        </Field>
      </div>

      <Field label={t('remainingLessons')}>
        <Textarea
          rows={2}
          value={remainingLessons}
          onChange={(e) => setRemainingLessons(e.target.value)}
          placeholder={t('remainingLessonsPlaceholder')}
        />
      </Field>

      <Button type="submit" disabled={busy} className="w-full sm:w-auto">
        <Send className="size-4" />
        {t('publicRegSubmitBtn')}
      </Button>
    </form>
  );
}
