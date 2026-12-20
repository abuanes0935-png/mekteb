import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Mic,
  MicOff,
  Phone,
  PhoneCall,
  PhoneIncoming,
  PhoneOff,
  Send,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { apiFetch, formatDate, getStoredToken, useToast } from '../lib/api.tsx';
import { useI18n } from '../lib/i18n.tsx';
import {
  SupportVoiceBridge,
  buildSupportCallWsUrl,
  callTonePlayer,
  formatCallDuration,
} from '../lib/supportCall.ts';
import type { Role, SupportCallMessage, SupportCallRecord } from '../shared/types.ts';
import { Button, Input, Modal } from './ui.tsx';

const STAFF_CALL_ROLES: Role[] = ['owner', 'admin', 'operator', 'supervisor', 'finance'];

export function StaffSupportCallDock({ role }: { role: Role }) {
  const { lang } = useI18n();
  const toast = useToast();
  const isSupportRole = STAFF_CALL_ROLES.includes(role);

  const [wsConnected, setWsConnected] = useState(false);
  const [calls, setCalls] = useState<SupportCallRecord[]>([]);
  const [incomingCall, setIncomingCall] = useState<SupportCallRecord | null>(null);
  const [activeCall, setActiveCall] = useState<SupportCallRecord | null>(null);
  const [activeMessages, setActiveMessages] = useState<SupportCallMessage[]>([]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [durationSec, setDurationSec] = useState(0);
  const [micMuted, setMicMuted] = useState(false);
  const [speakerMuted, setSpeakerMuted] = useState(false);
  const [chatText, setChatText] = useState('');
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [sendingReplyId, setSendingReplyId] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const bridgeRef = useRef<SupportVoiceBridge | null>(null);
  const activeCallRef = useRef<SupportCallRecord | null>(null);
  const incomingCallRef = useRef<SupportCallRecord | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  activeCallRef.current = activeCall;
  incomingCallRef.current = incomingCall;

  const tx = (am: string, en: string, ar: string) =>
    lang === 'am' ? am : lang === 'ar' ? ar : en;

  const upsertCall = (incoming: SupportCallRecord) => {
    setCalls((prev) => {
      const exists = prev.some((c) => c.id === incoming.id);
      if (exists) return prev.map((c) => (c.id === incoming.id ? incoming : c));
      return [incoming, ...prev].slice(0, 60);
    });
  };

  const stopBridge = () => {
    if (bridgeRef.current) {
      bridgeRef.current.stop();
      bridgeRef.current = null;
    }
  };

  useEffect(() => {
    if (!isSupportRole) return;
    let disposed = false;
    let reconnectTimer: number | null = null;
    let pingTimer: number | null = null;

    const connect = () => {
      if (disposed) return;
      const token = getStoredToken();
      if (!token) {
        reconnectTimer = window.setTimeout(connect, 3000);
        return;
      }
      const ws = new WebSocket(buildSupportCallWsUrl({ mode: 'staff', token, role }));
      wsRef.current = ws;

      ws.onopen = () => {
        if (disposed) {
          ws.close();
          return;
        }
        setWsConnected(true);
        if (pingTimer !== null) window.clearInterval(pingTimer);
        pingTimer = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 25_000);
      };

      ws.onmessage = (ev) => {
        let msg: Record<string, unknown> | null = null;
        try {
          msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
        } catch {
          return;
        }
        if (!msg || typeof msg.type !== 'string') return;

        if (msg.type === 'staff:init') {
          const list = Array.isArray(msg.calls) ? (msg.calls as SupportCallRecord[]) : [];
          setCalls(list);
          const actives = Array.isArray(msg.activeCalls) ? (msg.activeCalls as SupportCallRecord[]) : [];
          const ringing = actives.find((c) => c.status === 'ringing');
          if (ringing && !activeCallRef.current) {
            setIncomingCall(ringing);
            callTonePlayer.startIncomingRing();
          }
          return;
        }

        if (msg.type === 'call:incoming' && msg.call) {
          const rec = msg.call as SupportCallRecord;
          upsertCall(rec);
          if (!activeCallRef.current) {
            setIncomingCall(rec);
            callTonePlayer.startIncomingRing();
          } else {
            toast.success(
              tx(
                `ሌላ ጥሪ እየመጣ ነው፦ ${rec.caller_name}`,
                `Another call incoming: ${rec.caller_name}`,
                `مكالمة أخرى واردة: ${rec.caller_name}`
              )
            );
          }
          return;
        }

        if (msg.type === 'call:log-updated' && msg.call) {
          const rec = msg.call as SupportCallRecord;
          upsertCall(rec);
          if (activeCallRef.current?.id === rec.id) {
            setActiveCall(rec);
          }
          return;
        }

        if (msg.type === 'call:connected' && msg.call) {
          const rec = msg.call as SupportCallRecord;
          callTonePlayer.stop();
          setIncomingCall(null);
          setActiveCall(rec);
          setActiveMessages(rec.messages ?? []);
          setDurationSec(0);
          setMicMuted(false);
          setSpeakerMuted(false);
          stopBridge();
          const bridge = new SupportVoiceBridge({
            callId: rec.id,
            isInitiator: false,
            sendSignal: (payload) => {
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify(payload));
              }
            },
          });
          bridgeRef.current = bridge;
          void bridge.start();
          return;
        }

        if (msg.type === 'call:claimed') {
          const cid = String(msg.callId || '');
          if (incomingCallRef.current?.id === cid) {
            callTonePlayer.stop();
            setIncomingCall(null);
            toast.success(
              tx(
                `ጥሪውን ${String(msg.answeredByName || 'ሌላ ስታፍ')} ተቀብሎታል።`,
                `Call answered by ${String(msg.answeredByName || 'another staff member')}.`,
                `تم الرد على المكالمة بواسطة ${String(msg.answeredByName || 'موظف آخر')}.`
              )
            );
          }
          return;
        }

        if (msg.type === 'call:ended') {
          const cid = String(msg.callId || '');
          if (incomingCallRef.current?.id === cid) {
            callTonePlayer.stop();
            setIncomingCall(null);
          }
          if (activeCallRef.current?.id === cid) {
            callTonePlayer.stop();
            stopBridge();
            setActiveCall(null);
            setActiveMessages([]);
          }
          return;
        }

        if (msg.type === 'rtc:offer' || msg.type === 'rtc:answer' || msg.type === 'rtc:ice' || msg.type === 'audio:pcm') {
          void bridgeRef.current?.handleSignal(msg);
          return;
        }

        if (msg.type === 'chat:message' && msg.message) {
          const cid = String(msg.callId || '');
          const m = msg.message as SupportCallMessage;
          if (activeCallRef.current?.id === cid) {
            setActiveMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
            if (m.sender === 'student') callTonePlayer.playReplyChime();
          }
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        if (pingTimer !== null) {
          window.clearInterval(pingTimer);
          pingTimer = null;
        }
        if (!disposed) {
          reconnectTimer = window.setTimeout(connect, 3500);
        }
      };
    };

    connect();

    return () => {
      disposed = true;
      callTonePlayer.stop();
      stopBridge();
      if (pingTimer !== null) window.clearInterval(pingTimer);
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // ignore
        }
        wsRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSupportRole, role]);

  useEffect(() => {
    if (!activeCall) return;
    const t = window.setInterval(() => setDurationSec((s) => s + 1), 1000);
    return () => window.clearInterval(t);
  }, [activeCall]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeMessages.length]);

  if (!isSupportRole) return null;

  const unrepliedCount = calls.filter(
    (c) => (c.status === 'missed' || c.status === 'callback' || c.status === 'ringing') && !c.reply_message
  ).length;

  function handleAnswer(call: SupportCallRecord) {
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    callTonePlayer.stop();
    wsRef.current.send(JSON.stringify({ type: 'call:answer', callId: call.id }));
  }

  function handleDecline(call: SupportCallRecord) {
    callTonePlayer.stop();
    setIncomingCall(null);
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'call:decline', callId: call.id }));
    }
  }

  function handleEndActive() {
    const cur = activeCall;
    callTonePlayer.stop();
    stopBridge();
    setActiveCall(null);
    setActiveMessages([]);
    if (cur && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'call:end', callId: cur.id }));
    }
  }

  function handleSendChat(e: React.FormEvent) {
    e.preventDefault();
    const txt = chatText.trim();
    if (!txt || !activeCall || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    wsRef.current.send(
      JSON.stringify({
        type: 'chat:send',
        callId: activeCall.id,
        text: txt,
      })
    );
    setChatText('');
  }

  async function handleSendWrittenReply(call: SupportCallRecord) {
    const text = (replyDrafts[call.id] ?? '').trim();
    if (!text) return;
    setSendingReplyId(call.id);
    try {
      const res = await apiFetch<{ ok: boolean; call: SupportCallRecord; studentUpdated: boolean }>(
        `/api/support-calls/${encodeURIComponent(call.id)}/reply`,
        {
          method: 'POST',
          role,
          body: JSON.stringify({ reply_message: text }),
        }
      );
      if (res.call) upsertCall(res.call);
      setReplyDrafts((prev) => ({ ...prev, [call.id]: '' }));
      toast.success(
        res.studentUpdated
          ? tx(
              'ምላሹ ለተማሪው በድረ-ገጹ ላይ በቀጥታ ተልኳል!',
              'Reply sent directly to the student on the website!',
              'تم إرسال الرد مباشرة للطالب على الموقع!'
            )
          : tx('ምላሹ ተቀምጧል!', 'Reply saved!', 'تم حفظ الرد!')
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to send reply');
    } finally {
      setSendingReplyId(null);
    }
  }

  return (
    <>
      {/* Subtle floating Call Inbox button on bottom-left (never conflicts with bottom-right bot) */}
      <button
        type="button"
        onClick={() => setDrawerOpen(true)}
        aria-label={tx('የድረ-ገጽ ጥሪዎች', 'Website Calls', 'مكالمات الموقع')}
        className="fixed bottom-20 left-4 z-40 inline-flex h-11 items-center gap-2 rounded-full border border-border bg-card px-3.5 text-xs font-semibold text-foreground shadow-lift transition-transform hover:scale-105 md:bottom-5 md:left-5"
      >
        <span
          className={`size-2 rounded-full ${wsConnected ? 'bg-[#16A34A]' : 'bg-amber-500'}`}
        />
        <Phone className="size-4 text-primary" />
        <span className="hidden sm:inline">{tx('ጥሪዎች', 'Calls', 'المكالمات')}</span>
        {unrepliedCount > 0 && (
          <span className="inline-flex min-w-[20px] items-center justify-center rounded-full bg-rose-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
            {unrepliedCount}
          </span>
        )}
      </button>

      {/* Incoming Call Floating Banner */}
      {incomingCall && !activeCall && (
        <div className="fixed inset-x-3 top-4 z-50 mx-auto max-w-md rounded-2xl border-2 border-[#0284C7] bg-card p-4 shadow-lift sm:inset-x-auto sm:right-5 sm:w-96">
          <div className="flex items-start gap-3">
            <div className="flex size-12 shrink-0 items-center justify-center rounded-full bg-[#0284C7]/15 text-[#0284C7] ring-4 ring-[#0284C7]/10">
              <PhoneIncoming className="size-6 animate-pulse" />
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <p className="text-[11px] font-bold uppercase tracking-wide text-[#0284C7]">
                {tx('ከድረ-ገጽ የቀጥታ ጥሪ!', 'Incoming Website Call!', 'مكالمة واردة من الموقع!')}
              </p>
              <p className="truncate font-display text-base font-semibold text-foreground">
                {incomingCall.caller_name}
              </p>
              <p dir="ltr" className="font-mono text-xs text-muted-foreground">
                {incomingCall.caller_phone}
                {incomingCall.reference_code ? ` · ${incomingCall.reference_code}` : ''}
              </p>
              {incomingCall.topic && (
                <p className="line-clamp-2 text-xs text-muted-foreground">{incomingCall.topic}</p>
              )}
            </div>
          </div>
          <div className="mt-3.5 grid grid-cols-2 gap-2.5">
            <Button type="button" variant="danger" onClick={() => handleDecline(incomingCall)}>
              <PhoneOff className="size-4" />
              {tx('አልቀበልም', 'Decline', 'رفض')}
            </Button>
            <Button
              type="button"
              className="bg-[#16A34A] text-white hover:bg-[#15803D]"
              onClick={() => handleAnswer(incomingCall)}
            >
              <PhoneCall className="size-4" />
              {tx('ተቀበል / መልስ', 'Answer', 'رد')}
            </Button>
          </div>
        </div>
      )}

      {/* Active Call Dock */}
      {activeCall && (
        <div className="fixed inset-x-3 bottom-20 z-50 mx-auto max-w-md rounded-2xl border border-[#16A34A]/50 bg-card p-4 shadow-lift sm:inset-x-auto sm:bottom-5 sm:left-5 sm:w-96">
          <div className="flex items-center justify-between gap-2 border-b border-border pb-2.5">
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-[11px] font-semibold text-[#15803D]">
                <span className="size-2 rounded-full bg-[#16A34A] animate-pulse" />
                {tx('በቀጥታ ጥሪ ላይ', 'Active Call', 'مكالمة نشطة')}
              </p>
              <p className="truncate text-sm font-semibold text-foreground">
                {activeCall.caller_name}{' '}
                {activeCall.reference_code && (
                  <span className="font-mono text-xs text-primary">({activeCall.reference_code})</span>
                )}
              </p>
              <p dir="ltr" className="font-mono text-[11px] text-muted-foreground">
                {activeCall.caller_phone}
              </p>
            </div>
            <span className="font-mono text-sm font-bold tabular-nums text-foreground">
              {formatCallDuration(durationSec)}
            </span>
          </div>

          <div className="mt-2.5 max-h-32 space-y-1.5 overflow-y-auto pr-1">
            {activeMessages.map((m) => (
              <div
                key={m.id}
                className={`rounded-lg px-2.5 py-1.5 text-xs ${
                  m.sender === 'staff'
                    ? 'ml-6 bg-primary text-primary-foreground'
                    : 'mr-6 border border-border bg-muted/60 text-foreground'
                }`}
              >
                <p className="whitespace-pre-line">{m.text}</p>
              </div>
            ))}
            <div ref={chatEndRef} />
          </div>

          <form onSubmit={handleSendChat} className="mt-2.5 flex gap-2">
            <Input
              value={chatText}
              onChange={(e) => setChatText(e.target.value)}
              placeholder={tx('ምላሽ በጽሁፍ ላክ...', 'Send reply to student...', 'أرسل رداً للطالب...')}
              className="h-9 text-xs"
            />
            <Button type="submit" className="h-9 shrink-0 px-3">
              <Send className="size-3.5" />
            </Button>
          </form>

          <div className="mt-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const next = !micMuted;
                  setMicMuted(next);
                  bridgeRef.current?.setMuted(next);
                }}
                className={`inline-flex h-9 items-center gap-1 rounded-lg border px-2.5 text-xs font-semibold ${
                  micMuted ? 'border-destructive/40 bg-destructive/10 text-destructive' : 'border-border'
                }`}
              >
                {micMuted ? <MicOff className="size-3.5" /> : <Mic className="size-3.5" />}
                {micMuted ? tx('ድምፅ ዝግ', 'Muted', 'مكتوم') : tx('ማይክ', 'Mic', 'مايك')}
              </button>
              <button
                type="button"
                onClick={() => {
                  const next = !speakerMuted;
                  setSpeakerMuted(next);
                  bridgeRef.current?.setSpeakerMuted(next);
                }}
                className={`inline-flex h-9 items-center gap-1 rounded-lg border px-2.5 text-xs font-semibold ${
                  speakerMuted ? 'border-amber-500/40 bg-amber-500/10 text-amber-700' : 'border-border'
                }`}
              >
                {speakerMuted ? <VolumeX className="size-3.5" /> : <Volume2 className="size-3.5" />}
              </button>
            </div>
            <Button type="button" variant="danger" className="h-9 px-3 text-xs" onClick={handleEndActive}>
              <PhoneOff className="size-3.5" />
              {tx('ዝጋ', 'End', 'إنهاء')}
            </Button>
          </div>
        </div>
      )}

      {/* Call Inbox & Callback Reply Modal */}
      <Modal
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={tx('የድረ-ገጽ ጥሪዎች እና መልስ ጥያቄዎች', 'Website Calls & Callbacks', 'مكالمات الموقع وطلبات المعاودة')}
        maxWidth="max-w-xl"
      >
        <div className="space-y-3">
          {calls.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              {tx('እስካሁን የድረ-ገጽ ጥሪ የለም።', 'No website calls yet.', 'لا توجد مكالمات من الموقع بعد.')}
            </p>
          ) : (
            <div className="max-h-[60vh] space-y-3 overflow-y-auto pr-1">
              {calls.map((c) => (
                <div
                  key={c.id}
                  className="space-y-2.5 rounded-xl border border-border bg-muted/25 p-3.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold text-foreground">
                        {c.caller_name}{' '}
                        {c.reference_code && (
                          <span className="font-mono text-xs text-primary">({c.reference_code})</span>
                        )}
                      </p>
                      <p dir="ltr" className="font-mono text-xs text-muted-foreground">
                        <a href={`tel:${c.caller_phone}`} className="hover:text-primary hover:underline">
                          {c.caller_phone}
                        </a>{' '}
                        · {formatDate(c.created_at)}
                      </p>
                    </div>
                    <span
                      className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                        c.status === 'ringing'
                          ? 'bg-[#0284C7] text-white'
                          : c.status === 'active'
                            ? 'bg-[#16A34A] text-white'
                            : c.status === 'missed' || c.status === 'callback'
                              ? 'bg-amber-500/15 text-amber-800 dark:text-amber-200'
                              : 'bg-muted text-muted-foreground'
                      }`}
                    >
                      {c.status}
                    </span>
                  </div>

                  {c.topic && <p className="text-xs text-foreground">{c.topic}</p>}

                  {c.reply_message && (
                    <div className="rounded-lg border border-[#16A34A]/35 bg-[#16A34A]/10 px-3 py-2 text-xs">
                      <p className="flex items-center gap-1 font-semibold text-[#15803D]">
                        <CheckCircle2 className="size-3.5" />
                        {tx('የተላከ ምላሽ', 'Sent Reply', 'تم إرسال الرد')}{' '}
                        {c.replied_by_name ? `· ${c.replied_by_name}` : ''}
                      </p>
                      <p className="mt-0.5 text-foreground">{c.reply_message}</p>
                    </div>
                  )}

                  <div className="flex gap-2">
                    {c.status === 'ringing' && !activeCall && (
                      <Button
                        type="button"
                        className="h-9 shrink-0 bg-[#16A34A] px-3 text-xs text-white hover:bg-[#15803D]"
                        onClick={() => handleAnswer(c)}
                      >
                        <PhoneCall className="size-3.5" />
                        {tx('ተቀበል', 'Answer', 'رد')}
                      </Button>
                    )}
                    <Input
                      value={replyDrafts[c.id] ?? ''}
                      onChange={(e) =>
                        setReplyDrafts((prev) => ({ ...prev, [c.id]: e.target.value }))
                      }
                      placeholder={tx(
                        'ለተማሪው በድረ-ገጹ ላይ ምላሽ ላክ...',
                        'Send reply shown on student status page...',
                        'أرسل رداً يظهر للطالب في صفحة التسجيل...'
                      )}
                      className="h-9 text-xs"
                    />
                    <Button
                      type="button"
                      className="h-9 shrink-0 px-3 text-xs"
                      disabled={sendingReplyId === c.id || !(replyDrafts[c.id] ?? '').trim()}
                      onClick={() => handleSendWrittenReply(c)}
                    >
                      <Send className="size-3.5" />
                      {tx('ላክ', 'Send', 'إرسال')}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </Modal>
    </>
  );
}
