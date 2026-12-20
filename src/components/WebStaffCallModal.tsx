import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Loader2,
  MessageSquare,
  Mic,
  MicOff,
  Phone,
  PhoneCall,
  PhoneOff,
  Send,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { apiFetch, useToast } from '../lib/api.tsx';
import { useI18n } from '../lib/i18n.tsx';
import {
  SupportVoiceBridge,
  buildSupportCallWsUrl,
  callTonePlayer,
  formatCallDuration,
} from '../lib/supportCall.ts';
import type { SupportCallMessage } from '../shared/types.ts';
import { Button, Field, Input, Modal, Textarea } from './ui.tsx';

type CallPhase = 'form' | 'ringing' | 'active' | 'missed' | 'ended' | 'callback-sent';

export function WebStaffCallModal({
  open,
  onClose,
  initialName = '',
  initialPhone = '',
  initialReferenceCode = '',
  initialTopic = '',
}: {
  open: boolean;
  onClose: () => void;
  initialName?: string;
  initialPhone?: string;
  initialReferenceCode?: string;
  initialTopic?: string;
}) {
  const { lang } = useI18n();
  const toast = useToast();

  const [callerName, setCallerName] = useState(initialName);
  const [callerPhone, setCallerPhone] = useState(initialPhone);
  const [refCode, setRefCode] = useState(initialReferenceCode);
  const [topic, setTopic] = useState(initialTopic);
  const [phase, setPhase] = useState<CallPhase>('form');
  const [onlineStaffCount, setOnlineStaffCount] = useState<number | null>(null);
  const [callId, setCallId] = useState<string | null>(null);
  const [answeredByName, setAnsweredByName] = useState('');
  const [durationSec, setDurationSec] = useState(0);
  const [micMuted, setMicMuted] = useState(false);
  const [speakerMuted, setSpeakerMuted] = useState(false);
  const [audioMode, setAudioMode] = useState<'connecting' | 'webrtc' | 'relay'>('connecting');
  const [micNote, setMicNote] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [busyCallback, setBusyCallback] = useState(false);
  const [messages, setMessages] = useState<SupportCallMessage[]>([]);
  const [chatText, setChatText] = useState('');

  const wsRef = useRef<WebSocket | null>(null);
  const bridgeRef = useRef<SupportVoiceBridge | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const callIdRef = useRef<string | null>(null);

  const tx = (am: string, en: string, ar: string) =>
    lang === 'am' ? am : lang === 'ar' ? ar : en;

  useEffect(() => {
    if (!open) return;
    if (initialName) setCallerName(initialName);
    if (initialPhone) setCallerPhone(initialPhone);
    if (initialReferenceCode) setRefCode(initialReferenceCode);
    if (initialTopic) setTopic(initialTopic);
  }, [open, initialName, initialPhone, initialReferenceCode, initialTopic]);

  // Fetch live server-side staff presence whenever modal opens
  useEffect(() => {
    if (!open) return;
    let active = true;
    apiFetch<{ ok: boolean; onlineStaffCount: number }>('/api/public/support-call/status')
      .then((res) => {
        if (active && typeof res.onlineStaffCount === 'number') {
          setOnlineStaffCount(res.onlineStaffCount);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [open]);

  // Active call duration timer
  useEffect(() => {
    if (phase !== 'active') return;
    const t = window.setInterval(() => setDurationSec((s) => s + 1), 1000);
    return () => window.clearInterval(t);
  }, [phase]);

  // Auto-scroll live chat
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const cleanupMediaAndSocket = (notifyHangup = false) => {
    callTonePlayer.stop();
    if (bridgeRef.current) {
      bridgeRef.current.stop();
      bridgeRef.current = null;
    }
    if (wsRef.current) {
      if (notifyHangup && callIdRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        try {
          wsRef.current.send(JSON.stringify({ type: 'call:end', callId: callIdRef.current }));
        } catch {
          // ignore
        }
      }
      try {
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
    callIdRef.current = null;
  };

  useEffect(() => {
    if (!open) {
      cleanupMediaAndSocket(true);
      setPhase('form');
      setCallId(null);
      setAnsweredByName('');
      setDurationSec(0);
      setMicMuted(false);
      setSpeakerMuted(false);
      setMicNote('');
      setErrorMsg('');
      setMessages([]);
      setChatText('');
    }
    return () => {
      cleanupMediaAndSocket(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  function startDirectCall(e?: React.FormEvent) {
    e?.preventDefault();
    setErrorMsg('');
    const cleanName = callerName.trim();
    const cleanPhone = callerPhone.trim();
    if (cleanName.length < 2 || cleanPhone.replace(/\D+/g, '').length < 6) {
      setErrorMsg(
        tx(
          'እባክዎ ስምዎን እና ትክክለኛ ስልክ ቁጥርዎን ያስገቡ።',
          'Please enter your name and a valid phone number.',
          'يرجى إدخال اسمك ورقم هاتف صحيح.'
        )
      );
      return;
    }
    cleanupMediaAndSocket(false);
    setPhase('ringing');
    setDurationSec(0);
    setMicMuted(false);
    setSpeakerMuted(false);
    setMicNote('');
    setMessages([]);
    callTonePlayer.startRingback();

    const wsUrl = buildSupportCallWsUrl({
      mode: refCode.trim() ? 'student' : 'caller',
      ref: refCode.trim() || undefined,
      phone: cleanPhone,
    });
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          type: 'call:start',
          callerName: cleanName,
          callerPhone: cleanPhone,
          referenceCode: refCode.trim() || undefined,
          topic: topic.trim() || undefined,
        })
      );
    };

    ws.onmessage = (ev) => {
      let msg: Record<string, unknown> | null = null;
      try {
        msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
      } catch {
        return;
      }
      if (!msg || typeof msg.type !== 'string') return;

      if (msg.type === 'presence' && typeof msg.onlineStaffCount === 'number') {
        setOnlineStaffCount(msg.onlineStaffCount);
        return;
      }
      if (msg.type === 'call:error') {
        callTonePlayer.stop();
        setErrorMsg(String(msg.error || 'Could not start call'));
        setPhase('form');
        return;
      }
      if (msg.type === 'call:ringing' && typeof msg.callId === 'string') {
        callIdRef.current = msg.callId;
        setCallId(msg.callId);
        if (typeof msg.onlineStaffCount === 'number') {
          setOnlineStaffCount(msg.onlineStaffCount);
        }
        const rec = msg.call as { messages?: SupportCallMessage[] } | undefined;
        if (Array.isArray(rec?.messages)) setMessages(rec.messages);
        return;
      }
      if (msg.type === 'call:accepted' && typeof msg.callId === 'string') {
        callTonePlayer.stop();
        callIdRef.current = msg.callId;
        setCallId(msg.callId);
        setAnsweredByName(String(msg.staffName || 'Al-Falah Staff'));
        setPhase('active');
        setDurationSec(0);
        const bridge = new SupportVoiceBridge({
          callId: msg.callId,
          isInitiator: true,
          sendSignal: (payload) => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify(payload));
            }
          },
          onStateChange: (st) => {
            setAudioMode(st.mode);
            if (st.micError) {
              setMicNote(
                tx(
                  'ማይክሮፎን አልተፈቀደም — መልዕክት በጽሁፍ መላክ ይችላሉ።',
                  'Microphone unavailable — you can still type messages below.',
                  'الميكروفون غير متاح — يمكنك الكتابة في الدردشة أدناه.'
                )
              );
            }
          },
        });
        bridgeRef.current = bridge;
        void bridge.start();
        return;
      }
      if (msg.type === 'rtc:offer' || msg.type === 'rtc:answer' || msg.type === 'rtc:ice' || msg.type === 'audio:pcm') {
        void bridgeRef.current?.handleSignal(msg);
        return;
      }
      if (msg.type === 'chat:message' && msg.message) {
        const m = msg.message as SupportCallMessage;
        setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
        if (m.sender === 'staff') {
          callTonePlayer.playReplyChime();
        }
        return;
      }
      if (msg.type === 'call:timeout') {
        callTonePlayer.stop();
        bridgeRef.current?.stop();
        bridgeRef.current = null;
        setPhase('missed');
        return;
      }
      if (msg.type === 'call:ended') {
        callTonePlayer.stop();
        bridgeRef.current?.stop();
        bridgeRef.current = null;
        const st = String(msg.status || 'ended');
        setPhase(st === 'declined' || st === 'missed' ? 'missed' : 'ended');
      }
    };

    ws.onerror = () => {
      callTonePlayer.stop();
      setErrorMsg(
        tx(
          'ግንኙነት አልተሳካም። እባክዎ መልዕክት ይተዉ ወይም እንደገና ይሞክሩ።',
          'Connection failed. Please leave a message or try again.',
          'فشل الاتصال. يرجى ترك رسالة أو المحاولة مرة أخرى.'
        )
      );
      setPhase('missed');
    };
  }

  async function handleSendCallback() {
    setErrorMsg('');
    const cleanName = callerName.trim();
    const cleanPhone = callerPhone.trim();
    if (cleanName.length < 2 || cleanPhone.replace(/\D+/g, '').length < 6) {
      setErrorMsg(
        tx(
          'እባክዎ ስምዎን እና ስልክ ቁጥርዎን ያስገቡ።',
          'Please enter your name and phone number.',
          'يرجى إدخال الاسم ورقم الهاتف.'
        )
      );
      return;
    }
    setBusyCallback(true);
    try {
      await apiFetch('/api/public/support-call/callback', {
        method: 'POST',
        body: JSON.stringify({
          caller_name: cleanName,
          caller_phone: cleanPhone,
          reference_code: refCode.trim() || undefined,
          message: topic.trim() || tx('የመልስ ጥሪ ጥያቄ', 'Please call me back', 'أرجو معاودة الاتصال'),
        }),
      });
      setPhase('callback-sent');
      toast.success(
        tx(
          'መልዕክትዎ ለስታፎች በቀጥታ ተልኳል!',
          'Your request was sent to our staff!',
          'تم إرسال طلبك إلى الفريق بنجاح!'
        )
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to send request');
    } finally {
      setBusyCallback(false);
    }
  }

  function handleSendChat(e: React.FormEvent) {
    e.preventDefault();
    const txt = chatText.trim();
    if (!txt || !callId || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    wsRef.current.send(
      JSON.stringify({
        type: 'chat:send',
        callId,
        text: txt,
      })
    );
    setChatText('');
  }

  function handleEndCall() {
    cleanupMediaAndSocket(true);
    setPhase('ended');
  }

  function toggleMute() {
    const next = !micMuted;
    setMicMuted(next);
    bridgeRef.current?.setMuted(next);
  }

  function toggleSpeaker() {
    const next = !speakerMuted;
    setSpeakerMuted(next);
    bridgeRef.current?.setSpeakerMuted(next);
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        cleanupMediaAndSocket(true);
        onClose();
      }}
      title={tx('በድረ-ገጹ ወደ ስታፍ በቀጥታ ደውል', 'Call Staff Directly on Website', 'اتصل بالإدارة مباشرة عبر الموقع')}
      maxWidth="max-w-md"
    >
      <div className="space-y-4">
        {/* Real Server-Backed Staff Presence Bar */}
        <div className="flex items-center justify-between rounded-xl border border-border bg-muted/40 px-3.5 py-2 text-xs">
          <span className="inline-flex items-center gap-2 font-medium text-foreground">
            <span
              className={`size-2.5 rounded-full ${
                onlineStaffCount && onlineStaffCount > 0 ? 'bg-[#16A34A] animate-pulse' : 'bg-amber-500'
              }`}
            />
            {onlineStaffCount === null
              ? tx('የስታፍ ሁኔታ እየታየ ነው...', 'Checking staff availability...', 'جارٍ التحقق من توفر الفريق...')
              : onlineStaffCount > 0
                ? tx(
                    `${onlineStaffCount} ስታፍ አሁን መስመር ላይ አሉ`,
                    `${onlineStaffCount} staff online now`,
                    `${onlineStaffCount} من الفريق متصلون الآن`
                  )
                : tx(
                    'አሁን መስመር ላይ ያለ ስታፍ የለም (ጥሪው ማሳወቂያ ይልካል)',
                    'No staff open right now (call sends alert & callback)',
                    'لا يوجد موظف متصل حالياً (سيُرسل تنبيه وطلب معاودة)'
                  )}
          </span>
          {refCode.trim() && (
            <span className="rounded bg-primary/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-primary">
              {refCode.trim().toUpperCase()}
            </span>
          )}
        </div>

        {errorMsg && (
          <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3.5 py-2 text-xs font-medium text-destructive">
            {errorMsg}
          </div>
        )}

        {phase === 'form' && (
          <form onSubmit={startDirectCall} className="space-y-3">
            <Field label={tx('ሙሉ ስምዎ', 'Your Name', 'الاسم الكامل')}>
              <Input
                required
                value={callerName}
                onChange={(e) => setCallerName(e.target.value)}
                placeholder={tx('ምሳሌ፦ አብዱረህማን', 'e.g. Abdurahman', 'مثال: عبدالرحمن')}
              />
            </Field>
            <Field label={tx('ስልክ ቁጥር', 'Phone Number', 'رقم الهاتف')}>
              <Input
                required
                value={callerPhone}
                onChange={(e) => setCallerPhone(e.target.value)}
                placeholder="09..."
              />
            </Field>
            <Field label={tx('የምዝገባ ኮድ (ካለዎት)', 'Registration Code (optional)', 'رمز التسجيل (اختياري)')}>
              <Input
                value={refCode}
                onChange={(e) => setRefCode(e.target.value)}
                placeholder="ST-..."
                className="font-mono uppercase"
              />
            </Field>
            <Field label={tx('አጭር መልዕክት / ጥያቄ (አማራጭ)', 'Short Note / Question (optional)', 'رسالة قصيرة (اختياري)')}>
              <Textarea
                rows={2}
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder={tx('ስለ ምዝገባ፣ ሰዓት ወይም ኮርስ...', 'About registration, schedule, or class...', 'بخصوص التسجيل أو الجدول...')}
              />
            </Field>
            <div className="grid gap-2.5 pt-1 sm:grid-cols-2">
              <Button type="submit" className="w-full">
                <PhoneCall className="size-4" />
                {tx('አሁን በድምፅ ደውል', 'Call Now', 'اتصل الآن')}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={busyCallback}
                onClick={handleSendCallback}
                className="w-full"
              >
                <MessageSquare className="size-4" />
                {tx('መልዕክት / ጥሪ ጠይቅ', 'Leave Callback', 'طلب معاودة')}
              </Button>
            </div>
          </form>
        )}

        {phase === 'ringing' && (
          <div className="space-y-4 py-4 text-center">
            <div className="mx-auto flex size-16 items-center justify-center rounded-full bg-primary/15 text-primary ring-8 ring-primary/10">
              <PhoneCall className="size-8 animate-pulse" />
            </div>
            <div className="space-y-1">
              <h3 className="font-display text-lg font-semibold text-foreground">
                {tx('ወደ ስታፎች እየተደወለ ነው...', 'Ringing Al-Falah Staff...', 'جارٍ الاتصال بفريق الفلاح...')}
              </h3>
              <p className="text-xs text-muted-foreground">
                {tx(
                  'እባክዎ ትንሽ ይጠብቁ — ስታፉ እንደተቀበለው በቀጥታ ይነጋገራሉ።',
                  'Please hold — you will connect as soon as a staff member answers.',
                  'يرجى الانتظار حتى يرد أحد الموظفين.'
                )}
              </p>
            </div>
            <Button type="button" variant="danger" onClick={handleEndCall}>
              <PhoneOff className="size-4" />
              {tx('ጥሪውን አቋርጥ', 'Cancel Call', 'إلغاء المكالمة')}
            </Button>
          </div>
        )}

        {phase === 'active' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between rounded-xl border border-[#16A34A]/35 bg-[#16A34A]/10 px-4 py-3">
              <div className="min-w-0">
                <p className="flex items-center gap-1.5 text-xs font-semibold text-[#15803D]">
                  <span className="size-2 rounded-full bg-[#16A34A] animate-pulse" />
                  {tx('በቀጥታ ተገናኝቷል', 'Connected', 'متصل الآن')}
                  {audioMode === 'connecting' && <Loader2 className="size-3 animate-spin" />}
                </p>
                <p className="truncate text-sm font-semibold text-foreground">{answeredByName}</p>
              </div>
              <span className="font-mono text-sm font-bold tabular-nums text-foreground">
                {formatCallDuration(durationSec)}
              </span>
            </div>

            {micNote && (
              <p className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
                {micNote}
              </p>
            )}

            <div className="flex items-center justify-center gap-3 py-1">
              <button
                type="button"
                onClick={toggleMute}
                className={`inline-flex h-11 items-center gap-1.5 rounded-xl border px-4 text-xs font-semibold transition-colors ${
                  micMuted
                    ? 'border-destructive/40 bg-destructive/10 text-destructive'
                    : 'border-border bg-card text-foreground hover:border-primary'
                }`}
              >
                {micMuted ? <MicOff className="size-4" /> : <Mic className="size-4" />}
                {micMuted ? tx('ድምፅ ተዘግቷል', 'Muted', 'مكتوم') : tx('ማይክ', 'Mic', 'مايك')}
              </button>
              <button
                type="button"
                onClick={toggleSpeaker}
                className={`inline-flex h-11 items-center gap-1.5 rounded-xl border px-4 text-xs font-semibold transition-colors ${
                  speakerMuted
                    ? 'border-amber-500/40 bg-amber-500/10 text-amber-700'
                    : 'border-border bg-card text-foreground hover:border-primary'
                }`}
              >
                {speakerMuted ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />}
                {tx('ስፒከር', 'Speaker', 'السماعة')}
              </button>
              <Button type="button" variant="danger" onClick={handleEndCall}>
                <PhoneOff className="size-4" />
                {tx('ዝጋ', 'End', 'إنهاء')}
              </Button>
            </div>

            {/* Live in-call chat synced with registered student's website reply */}
            <div className="space-y-2 rounded-xl border border-border bg-muted/30 p-3">
              <p className="text-[11px] font-semibold text-muted-foreground">
                {tx('የቀጥታ መልዕክት (ምላሾች እዚህ ይታያሉ)', 'Live Call Messages', 'رسائل المكالمة المباشرة')}
              </p>
              <div className="max-h-36 space-y-2 overflow-y-auto pr-1">
                {messages.map((m) => (
                  <div
                    key={m.id}
                    className={`rounded-lg px-3 py-1.5 text-xs ${
                      m.sender === 'student'
                        ? 'ml-6 bg-primary text-primary-foreground'
                        : 'mr-6 border border-border bg-card text-foreground'
                    }`}
                  >
                    <p className="font-semibold opacity-80">{m.sender_name}</p>
                    <p className="whitespace-pre-line">{m.text}</p>
                  </div>
                ))}
                <div ref={chatEndRef} />
              </div>
              <form onSubmit={handleSendChat} className="flex gap-2">
                <Input
                  value={chatText}
                  onChange={(e) => setChatText(e.target.value)}
                  placeholder={tx('መልዕክት ይጻፉ...', 'Type a message...', 'اكتب رسالة...')}
                  className="h-9 text-xs"
                />
                <Button type="submit" className="h-9 shrink-0 px-3">
                  <Send className="size-3.5" />
                </Button>
              </form>
            </div>
          </div>
        )}

        {(phase === 'missed' || phase === 'ended') && (
          <div className="space-y-4 py-2 text-center">
            <div className="mx-auto flex size-14 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <Phone className="size-6" />
            </div>
            <div className="space-y-1">
              <h3 className="font-display text-base font-semibold text-foreground">
                {phase === 'missed'
                  ? tx('ስታፉ አሁን መልስ አልሰጠም', 'Staff could not answer right now', 'لم يتمكن الفريق من الرد الآن')
                  : tx('ጥሪው ተጠናቅቋል', 'Call Ended', 'انتهت المكالمة')}
              </h3>
              <p className="text-xs text-muted-foreground">
                {tx(
                  'መልዕክትዎን ከታች ካስቀመጡ ስታፉ በድረ-ገጹ ላይ ምላሽ ይሰጥዎታል።',
                  'Leave your message below and staff will reply right here on the website.',
                  'اترك رسالتك وسيقوم الفريق بالرد عليك مباشرة عبر الموقع.'
                )}
              </p>
            </div>
            {messages.length > 0 && (
              <div className="space-y-1.5 rounded-xl border border-border bg-muted/30 p-3 text-start text-xs">
                {messages.slice(-4).map((m) => (
                  <div key={m.id}>
                    <span className="font-semibold text-foreground">{m.sender_name}: </span>
                    <span className="text-muted-foreground">{m.text}</span>
                  </div>
                ))}
              </div>
            )}
            <div className="flex flex-wrap justify-center gap-2">
              <Button type="button" onClick={() => setPhase('form')}>
                <PhoneCall className="size-4" />
                {tx('እንደገና ደውል', 'Call Again', 'اتصل مجدداً')}
              </Button>
              {phase === 'missed' && (
                <Button type="button" variant="outline" disabled={busyCallback} onClick={handleSendCallback}>
                  <MessageSquare className="size-4" />
                  {tx('መልስ ጥሪ ጠይቅ', 'Request Callback', 'طلب معاودة اتصال')}
                </Button>
              )}
            </div>
          </div>
        )}

        {phase === 'callback-sent' && (
          <div className="space-y-3 py-4 text-center">
            <CheckCircle2 className="mx-auto size-11 text-[#16A34A]" />
            <h3 className="font-display text-lg font-semibold text-foreground">
              {tx('ጥያቄዎ ተልኳል!', 'Callback Request Sent!', 'تم إرسال طلبك!')}
            </h3>
            <p className="mx-auto max-w-sm text-xs text-muted-foreground">
              {tx(
                'ስታፎቻችን ማሳወቂያ ደርሷቸዋል፤ ምላሻቸውን በዚህ ድረ-ገጽ «የምዝገባ ሁኔታ» ውስጥ ወዲያውኑ ያዩታል።',
                'Our staff received an alert and will reply right here in your registration status.',
                'تم إشعار فريقنا وسيظهر الرد مباشرة في حالة تسجيلك هنا.'
              )}
            </p>
            <Button type="button" variant="outline" onClick={onClose}>
              {tx('ዝጋ', 'Close', 'إغلاق')}
            </Button>
          </div>
        )}
      </div>
    </Modal>
  );
}
