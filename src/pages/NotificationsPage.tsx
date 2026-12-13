import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Bell, Lock, Mail, Megaphone, MessageSquarePlus, Reply, Send, ShieldCheck } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { E2eeVaultModal } from '../components/E2eeVaultModal.tsx';
import { PushAlertsButton } from '../components/PWAControls.tsx';
import {
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Modal,
  PageHeader,
  Select,
  StatusTag,
  Textarea,
  cn,
} from '../components/ui.tsx';
import { apiFetch, formatDate, formatDateTime, useAppData, useToast } from '../lib/api.tsx';
import { useE2ee } from '../lib/e2eeContext.tsx';
import { useFirebase } from '../lib/firebaseProvider.tsx';
import { useI18n } from '../lib/i18n.tsx';
import { isValidRole } from '../shared/roles.ts';
import type { NotificationItem, Role, StaffMessage } from '../shared/types.ts';

type UnifiedFeedItem =
  | { kind: 'message'; created_at: string; msg: StaffMessage }
  | { kind: 'alert'; created_at: string; alert: NotificationItem };

const ADMIN_RECIPIENT_ROLES: Role[] = [
  'supervisor',
  'ustaz',
  'operator',
  'finance',
  'media_officer',
  'qa',
  'owner',
  'admin',
];

export function NotificationsPage() {
  const { role } = useParams<{ role: string }>();
  const { t, lang, roleLabel } = useI18n();
  const { data, nameOf, refresh } = useAppData();
  const { firebaseUser, authReady, syncStaffMessageToCloud, subscribeStaffMessages } =
    useFirebase();
  const toast = useToast();

  const activeRole = isValidRole(role) ? role : 'student';
  const isAdminOrOwner = activeRole === 'admin' || activeRole === 'owner';
  const list = data?.notifications ?? [];
  const {
    ready: e2eeReady,
    fingerprint,
    peerKeys,
    getRecipientKeysForRole,
    encryptMessagePayload,
    decryptEnvelopeForMe,
    refreshKeys,
  } = useE2ee();

  const [messages, setMessages] = useState<StaffMessage[]>([]);
  const [loadingMsgs, setLoadingMsgs] = useState(true);
  const [tab, setTab] = useState<'all' | 'messages' | 'alerts'>('all');
  const [vaultOpen, setVaultOpen] = useState(false);
  const [decryptedMap, setDecryptedMap] = useState<
    Record<
      string,
      {
        subject?: string;
        body?: string;
        reply_body?: string;
        undecryptable?: boolean;
        replyUndecryptable?: boolean;
      }
    >
  >({});

  // Compose direct message modal
  const [composeOpen, setComposeOpen] = useState(false);
  const [targetRole, setTargetRole] = useState<Role>(isAdminOrOwner ? 'supervisor' : 'admin');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);

  // Reply modal
  const [replyTarget, setReplyTarget] = useState<StaffMessage | null>(null);
  const [replyBody, setReplyBody] = useState('');

  // Admin Push Broadcast modal
  const [broadcastOpen, setBroadcastOpen] = useState(false);
  const [broadcastAudience, setBroadcastAudience] = useState<'all' | 'students' | 'staff' | 'public'>('all');
  const [broadcastTitleAm, setBroadcastTitleAm] = useState('');
  const [broadcastBodyAm, setBroadcastBodyAm] = useState('');
  const [broadcastUrl, setBroadcastUrl] = useState('/');
  const [pushStats, setPushStats] = useState<{ total: number; staff: number; students: number; publicGuests: number } | null>(null);

  useEffect(() => {
    setTargetRole(isAdminOrOwner ? 'supervisor' : 'admin');
  }, [isAdminOrOwner]);

  useEffect(() => {
    if (composeOpen) {
      void refreshKeys();
    }
  }, [composeOpen, refreshKeys]);

  const loadMessages = useCallback(
    async (silent = false) => {
      if (!silent) setLoadingMsgs(true);
      try {
        const res = await apiFetch<{ messages: StaffMessage[] }>('/api/messages', {
          role: activeRole,
        });
        setMessages(res.messages);
      } catch (err) {
        if (!silent) {
          toast.error(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!silent) setLoadingMsgs(false);
      }
    },
    [activeRole, toast]
  );

  useEffect(() => {
    void loadMessages();
  }, [loadMessages]);

  useEffect(() => {
    if (!authReady || !firebaseUser || !firebaseUser.emailVerified) return;
    return subscribeStaffMessages(firebaseUser.uid, () => {
      void loadMessages(true);
      void refresh();
    });
  }, [authReady, firebaseUser, loadMessages, refresh, subscribeStaffMessages]);

  useEffect(() => {
    if (!e2eeReady) return;
    let cancelled = false;
    async function decryptAll() {
      const next: typeof decryptedMap = {};
      for (const m of messages) {
        const entry: (typeof next)[string] = {};
        if (m.e2ee) {
          const dec = await decryptEnvelopeForMe<{ subject: string; body: string }>(m.e2ee);
          if (dec) {
            entry.subject = dec.subject;
            entry.body = dec.body;
          } else {
            entry.undecryptable = true;
          }
        }
        if (m.reply_e2ee) {
          const decReply = await decryptEnvelopeForMe<{ reply_body: string }>(m.reply_e2ee);
          if (decReply) {
            entry.reply_body = decReply.reply_body;
          } else {
            entry.replyUndecryptable = true;
          }
        }
        if (m.e2ee || m.reply_e2ee) {
          next[m.id] = entry;
        }
      }
      if (!cancelled) setDecryptedMap(next);
    }
    void decryptAll();
    return () => {
      cancelled = true;
    };
  }, [decryptEnvelopeForMe, e2eeReady, fingerprint, messages]);

  async function syncMsg(msg: StaffMessage) {
    if (!firebaseUser) return;
    try {
      await syncStaffMessageToCloud(msg);
    } catch {
      // non-blocking cloud sync fallback
    }
  }

  async function markRead(id?: string) {
    try {
      await apiFetch('/api/notifications/mark-read', {
        method: 'POST',
        role: activeRole,
        body: JSON.stringify(id ? { id } : {}),
      });
      if (!id) {
        const unreadIncoming = messages.filter(
          (m) => !m.is_read && (m.target_role === activeRole || (activeRole === 'owner' && m.target_role === 'admin'))
        );
        if (unreadIncoming.length > 0) {
          await apiFetch('/api/messages/mark-all-read', {
            method: 'POST',
            role: activeRole,
          });
          await Promise.all(unreadIncoming.map((m) => syncMsg({ ...m, is_read: true })));
          await loadMessages();
        }
      }
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }

  async function markMsgRead(msg: StaffMessage) {
    const canMark = msg.target_role === activeRole || (activeRole === 'owner' && msg.target_role === 'admin');
    if (msg.is_read || !canMark) return;
    try {
      await apiFetch(`/api/messages/${msg.id}/read`, { method: 'POST', role: activeRole });
      await syncMsg({ ...msg, is_read: true });
      await loadMessages();
      await refresh();
    } catch {
      // ignore
    }
  }

  const recipientKeysForSelectedRole = useMemo(
    () => getRecipientKeysForRole(targetRole),
    [getRecipientKeysForRole, targetRole]
  );

  const otherRecipientKeyCount = useMemo(() => {
    const myId = data?.user?.id;
    return Object.keys(recipientKeysForSelectedRole).filter((uid) => uid !== myId).length;
  }, [data?.user?.id, recipientKeysForSelectedRole]);

  async function handleSendMessage(e: React.FormEvent) {
    e.preventDefault();
    if (!subject.trim() || !body.trim()) {
      toast.error(t('error'));
      return;
    }
    setBusy(true);
    try {
      const canEncrypt = e2eeReady && otherRecipientKeyCount > 0;
      const e2eeEnvelope = canEncrypt
        ? await encryptMessagePayload(
            { subject: subject.trim(), body: body.trim() },
            recipientKeysForSelectedRole
          )
        : undefined;
      const res = await apiFetch<{ message: StaffMessage }>('/api/messages', {
        method: 'POST',
        role: activeRole,
        body: JSON.stringify(
          e2eeEnvelope
            ? { target_role: targetRole, e2ee: e2eeEnvelope }
            : { subject: subject.trim(), body: body.trim(), target_role: targetRole }
        ),
      });
      await syncMsg(res.message);
      toast.success(isAdminOrOwner ? t('messageDelivered') : t('messageSentToAdmin'));
      setComposeOpen(false);
      setSubject('');
      setBody('');
      await loadMessages();
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSendReply(e: React.FormEvent) {
    e.preventDefault();
    if (!replyTarget || !replyBody.trim()) return;
    setBusy(true);
    try {
      const recKeys = getRecipientKeysForRole(replyTarget.sender_role, [replyTarget.sender_id]);
      const senderHasKey = Boolean(peerKeys[replyTarget.sender_id]?.public_key);
      const replyEnvelope =
        e2eeReady && senderHasKey
          ? await encryptMessagePayload({ reply_body: replyBody.trim() }, recKeys)
          : undefined;
      const res = await apiFetch<{ message: StaffMessage }>(
        `/api/messages/${replyTarget.id}/reply`,
        {
          method: 'POST',
          role: activeRole,
          body: JSON.stringify(
            replyEnvelope ? { reply_e2ee: replyEnvelope } : { reply_body: replyBody.trim() }
          ),
        }
      );
      await syncMsg(res.message);
      toast.success(t('replySent'));
      setReplyTarget(null);
      setReplyBody('');
      await loadMessages();
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function openBroadcastModal() {
    setBroadcastOpen(true);
    try {
      const stats = await apiFetch<{ total: number; staff: number; students: number; publicGuests: number }>(
        '/api/push/stats',
        { role: activeRole }
      );
      setPushStats(stats);
    } catch {
      setPushStats(null);
    }
  }

  async function handleSendBroadcast(e: React.FormEvent) {
    e.preventDefault();
    if (!broadcastBodyAm.trim()) return;
    setBusy(true);
    try {
      const res = await apiFetch<{ ok: boolean; sent: number; total: number }>(
        '/api/push/broadcast',
        {
          method: 'POST',
          role: activeRole,
          body: JSON.stringify({
            title_am: broadcastTitleAm.trim() || 'የአል-ፈላህ ማዕከል ማሳወቂያ',
            title_en: broadcastTitleAm.trim() || 'Al-Falah Center Notice',
            body_am: broadcastBodyAm.trim(),
            body_en: broadcastBodyAm.trim(),
            url: broadcastUrl,
            audience: broadcastAudience,
          }),
        }
      );
      toast.success(
        t('pushBroadcastSentToast', { sent: res.sent, total: res.total })
      );
      setBroadcastOpen(false);
      setBroadcastTitleAm('');
      setBroadcastBodyAm('');
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const unreadAlertsCount = list.filter((n) => !n.is_read).length;
  const unreadMessagesCount = messages.filter(
    (m) => !m.is_read && (m.target_role === activeRole || (activeRole === 'owner' && m.target_role === 'admin'))
  ).length;
  const totalUnread = unreadAlertsCount + unreadMessagesCount;

  const unifiedFeed = useMemo<UnifiedFeedItem[]>(() => {
    const items: UnifiedFeedItem[] = [
      ...messages.map((msg) => ({ kind: 'message' as const, created_at: msg.created_at, msg })),
      ...list.map((alert) => ({ kind: 'alert' as const, created_at: alert.created_at, alert })),
    ];
    items.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
    return items;
  }, [messages, list]);

  function renderMessageCard(m: StaffMessage) {
    const isIncoming =
      m.target_role === activeRole || (activeRole === 'owner' && m.target_role === 'admin');
    const unreadForMe = isIncoming && !m.is_read;
    const dec = decryptedMap[m.id];
    const displaySubject = m.e2ee
      ? dec?.subject ?? (dec?.undecryptable ? t('e2eeActiveBadge') : '…')
      : m.subject;
    const displayBody = m.e2ee
      ? dec?.body ?? (dec?.undecryptable ? t('e2eeDecryptPending') : '…')
      : m.body;
    const displayReply = m.reply_e2ee
      ? dec?.reply_body ?? (dec?.replyUndecryptable ? t('e2eeDecryptPending') : '…')
      : m.reply_body;

    return (
      <Card
        key={`msg-${m.id}`}
        className={cn(unreadForMe && 'border-primary/45 bg-primary/5')}
      >
        <div onClick={() => unreadForMe && markMsgRead(m)} className="space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                {m.e2ee ? (
                  <Lock className="size-4 shrink-0 text-primary" />
                ) : (
                  <Mail className="size-4 shrink-0 text-primary" />
                )}
                <h3 className="text-base font-semibold text-foreground">{displaySubject}</h3>
                {m.e2ee && (
                  <span className="inline-flex items-center gap-1 rounded bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary">
                    <ShieldCheck className="size-3" />
                    {t('e2eeActiveBadge')}
                  </span>
                )}
                {unreadForMe && <StatusTag status="pending" label={t('unread')} />}
                {(m.reply_body || m.reply_e2ee) && <StatusTag status="accepted" label={t('replied')} />}
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {nameOf(m.sender_id)} ({roleLabel(m.sender_role)}) →{' '}
                {roleLabel(m.target_role)} ·{' '}
                <span className="font-mono">{formatDateTime(m.created_at)}</span>
              </p>
            </div>
            {isIncoming && (
              <Button
                size="sm"
                variant="outline"
                onClick={(e) => {
                  e.stopPropagation();
                  if (unreadForMe) markMsgRead(m);
                  setReplyTarget(m);
                  setReplyBody(displayReply && !dec?.replyUndecryptable ? displayReply : '');
                }}
              >
                <Reply className="size-3.5" />
                {t('reply')}
              </Button>
            )}
          </div>

          <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground">{displayBody}</p>

          {(dec?.undecryptable || dec?.replyUndecryptable) && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setVaultOpen(true);
              }}
              className="text-xs font-semibold text-primary underline-offset-4 hover:underline"
            >
              {t('restoreE2eeBackup')}
            </button>
          )}

          {(m.reply_body || m.reply_e2ee) && (
            <div className="rounded-xl border border-primary/25 bg-card/80 p-3 text-sm">
              <p className="text-xs font-semibold text-primary">
                {t('reply')} · {nameOf(m.replied_by)}{' '}
                {m.replied_at ? `(${formatDateTime(m.replied_at)})` : ''}
              </p>
              <p className="mt-1 whitespace-pre-wrap text-foreground">{displayReply}</p>
            </div>
          )}
        </div>
      </Card>
    );
  }

  function renderAlertRow(n: NotificationItem, standalone = false) {
    const label = lang === 'en' ? n.title_en : n.title_am;
    const targetPath = n.link ? `/app/${activeRole}${n.link}` : null;
    const textCls = cn(
      'flex-1 text-sm',
      n.is_read ? 'text-muted-foreground' : 'font-semibold text-foreground'
    );
    const inner = (
      <div
        className={cn(
          'flex items-center gap-3',
          standalone ? 'px-4 py-3' : 'px-4 py-3.5',
          !n.is_read && standalone && 'bg-primary/5'
        )}
      >
        <Bell className={cn('size-4 shrink-0', n.is_read ? 'text-muted-foreground' : 'text-primary')} />
        {targetPath ? (
          <Link
            to={targetPath}
            onClick={() => !n.is_read && markRead(n.id)}
            className={cn(textCls, 'hover:text-primary')}
          >
            {label}
          </Link>
        ) : (
          <button
            type="button"
            onClick={() => !n.is_read && markRead(n.id)}
            className={cn(textCls, 'text-left')}
          >
            {label}
          </button>
        )}
        <span className="font-mono text-xs tabular-nums text-muted-foreground">
          {formatDate(n.created_at)}
        </span>
      </div>
    );
    if (standalone) {
      return (
        <div
          key={`alert-${n.id}`}
          className={cn(
            'rounded-xl border bg-card shadow-soft',
            !n.is_read ? 'border-primary/40' : 'border-border'
          )}
        >
          {inner}
        </div>
      );
    }
    return <React.Fragment key={`alert-${n.id}`}>{inner}</React.Fragment>;
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('notifications')}
        sub={t('directMessages')}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <PushAlertsButton role={activeRole} />
            {isAdminOrOwner && (
              <Button variant="secondary" onClick={openBroadcastModal}>
                <Megaphone className="size-4" />
                {t('sendAppPushBroadcastBtn')}
              </Button>
            )}
            <Button onClick={() => setComposeOpen(true)}>
              <MessageSquarePlus className="size-4" />
              {isAdminOrOwner ? t('sendDirectMessage') : t('sendMessageToAdmin')}
            </Button>
            <Button variant="outline" onClick={() => setVaultOpen(true)}>
              <ShieldCheck className="size-4 text-primary" />
              {t('e2eeSecurity')}
            </Button>
            {totalUnread > 0 && (
              <Button variant="outline" onClick={() => markRead()}>
                {t('markAllRead')}
              </Button>
            )}
          </div>
        }
      />

      <div className="inline-flex flex-wrap rounded-lg bg-muted p-1">
        <button
          type="button"
          onClick={() => setTab('all')}
          className={cn(
            'rounded-md px-4 py-1.5 text-sm font-medium transition-colors',
            tab === 'all'
              ? 'bg-card text-foreground shadow-sm'
              : 'text-muted-foreground hover:text-foreground'
          )}
        >
          {t('allAlertsAndMessages')} ({totalUnread > 0 ? `${totalUnread} / ` : ''}
          {unifiedFeed.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('messages')}
          className={cn(
            'rounded-md px-4 py-1.5 text-sm font-medium transition-colors',
            tab === 'messages'
              ? 'bg-card text-foreground shadow-sm'
              : 'text-muted-foreground hover:text-foreground'
          )}
        >
          {t('messagesTab')} ({unreadMessagesCount > 0 ? `${unreadMessagesCount} / ` : ''}
          {messages.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('alerts')}
          className={cn(
            'rounded-md px-4 py-1.5 text-sm font-medium transition-colors',
            tab === 'alerts'
              ? 'bg-card text-foreground shadow-sm'
              : 'text-muted-foreground hover:text-foreground'
          )}
        >
          {t('alertsTab')} ({unreadAlertsCount > 0 ? `${unreadAlertsCount} / ` : ''}
          {list.length})
        </button>
      </div>

      {tab === 'all' && (
        <div className="space-y-3">
          {loadingMsgs && unifiedFeed.length === 0 ? (
            <Card>
              <EmptyState message="…" />
            </Card>
          ) : unifiedFeed.length === 0 ? (
            <Card>
              <EmptyState />
            </Card>
          ) : (
            unifiedFeed.map((item) =>
              item.kind === 'message'
                ? renderMessageCard(item.msg)
                : renderAlertRow(item.alert, true)
            )
          )}
        </div>
      )}

      {tab === 'messages' && (
        <div className="space-y-3">
          {loadingMsgs ? (
            <Card>
              <EmptyState message="…" />
            </Card>
          ) : messages.length === 0 ? (
            <Card>
              <EmptyState />
            </Card>
          ) : (
            messages.map((m) => renderMessageCard(m))
          )}
        </div>
      )}

      {tab === 'alerts' && (
        <>
          {list.length === 0 ? (
            <Card>
              <EmptyState />
            </Card>
          ) : (
            <div className="divide-y divide-border rounded-xl border border-border bg-card shadow-soft">
              {list.map((n) => renderAlertRow(n, false))}
            </div>
          )}
        </>
      )}

      {/* Compose Direct Message Modal */}
      <Modal
        open={composeOpen}
        onClose={() => setComposeOpen(false)}
        title={isAdminOrOwner ? t('sendDirectMessage') : t('sendMessageToAdmin')}
      >
        <form onSubmit={handleSendMessage} className="space-y-4">
          <Field label={t('targetRecipient')}>
            <Select
              value={targetRole}
              onChange={(e) => setTargetRole(e.target.value as Role)}
            >
              {isAdminOrOwner ? (
                ADMIN_RECIPIENT_ROLES.filter((r) => r !== activeRole).map((r) => (
                  <option key={r} value={r}>
                    {roleLabel(r)}
                  </option>
                ))
              ) : (
                <>
                  <option value="admin">{t('recipientAdmin')}</option>
                  <option value="owner">{t('recipientOwner')}</option>
                </>
              )}
            </Select>
          </Field>

          <div className="rounded-xl border border-primary/25 bg-primary/5 px-3.5 py-2.5 text-xs text-foreground">
            <span className="inline-flex items-center gap-1.5 font-semibold text-primary">
              <Lock className="size-3.5" />
              {otherRecipientKeyCount > 0
                ? t('e2eeRecipientsReady', { count: otherRecipientKeyCount })
                : t('e2eeRecipientsWaiting')}
            </span>
          </div>

          <Field label={t('messageSubject')}>
            <Input
              required
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
            />
          </Field>

          <Field label={t('messageBody')}>
            <Textarea
              required
              rows={5}
              value={body}
              onChange={(e) => setBody(e.target.value)}
            />
          </Field>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setComposeOpen(false)}>
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={busy}>
              <Send className="size-4" />
              {t('sendMessage')}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Reply Modal */}
      <Modal
        open={Boolean(replyTarget)}
        onClose={() => setReplyTarget(null)}
        title={
          replyTarget
            ? `${t('reply')} — ${decryptedMap[replyTarget.id]?.subject ?? replyTarget.subject}`
            : t('reply')
        }
      >
        {replyTarget && (
          <form onSubmit={handleSendReply} className="space-y-4">
            <div className="rounded-lg bg-muted/40 p-3 text-xs text-muted-foreground">
              <p className="font-semibold text-foreground">{nameOf(replyTarget.sender_id)}</p>
              <p className="mt-1 whitespace-pre-wrap">
                {decryptedMap[replyTarget.id]?.body ?? replyTarget.body}
              </p>
            </div>

            <Field label={t('messageBody')}>
              <Textarea
                required
                rows={4}
                value={replyBody}
                onChange={(e) => setReplyBody(e.target.value)}
              />
            </Field>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setReplyTarget(null)}>
                {t('cancel')}
              </Button>
              <Button type="submit" disabled={busy}>
                <Send className="size-4" />
                {t('reply')}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Admin App Push Broadcast Modal */}
      <Modal
        open={broadcastOpen}
        onClose={() => setBroadcastOpen(false)}
        title={t('adminBroadcastModalTitle')}
      >
        <form onSubmit={handleSendBroadcast} className="space-y-4">
          <div className="rounded-xl border border-primary/25 bg-primary/5 p-3 text-xs leading-relaxed text-foreground">
            <p>{t('adminBroadcastSub')}</p>
            {pushStats && (
              <p className="mt-1.5 font-semibold text-primary">
                {t('pushStatsSummary', {
                  total: pushStats.total,
                  students: pushStats.students,
                  staff: pushStats.staff,
                  publicGuests: pushStats.publicGuests,
                })}
              </p>
            )}
          </div>

          <Field label={t('pushAudienceLabel')}>
            <Select
              value={broadcastAudience}
              onChange={(e) =>
                setBroadcastAudience(e.target.value as 'all' | 'students' | 'staff' | 'public')
              }
            >
              <option value="all">{t('pushAudienceAll')}</option>
              <option value="students">{t('pushAudienceStudents')}</option>
              <option value="staff">{t('pushAudienceStaff')}</option>
              <option value="public">{t('pushAudiencePublic')}</option>
            </Select>
          </Field>

          <Field label={t('pushOpenTargetLabel')}>
            <Select value={broadcastUrl} onChange={(e) => setBroadcastUrl(e.target.value)}>
              <option value="/">{t('pushTargetHome')}</option>
              <option value="/live">{t('navLive')}</option>
              <option value="/quran">{t('navQuran')}</option>
              <option value="/nooraniya">{t('navNooraniya')}</option>
              <option value="/kitab">{t('navKitab')}</option>
              <option value="/notifications">{t('notifications')}</option>
            </Select>
          </Field>

          <Field label={t('messageSubject')}>
            <Input
              placeholder={t('pushBroadcastTitlePlaceholder')}
              value={broadcastTitleAm}
              onChange={(e) => setBroadcastTitleAm(e.target.value)}
            />
          </Field>

          <Field label={t('messageBody')}>
            <Textarea
              required
              rows={4}
              placeholder={t('pushBroadcastBodyPlaceholder')}
              value={broadcastBodyAm}
              onChange={(e) => setBroadcastBodyAm(e.target.value)}
            />
          </Field>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setBroadcastOpen(false)}>
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={busy || !broadcastBodyAm.trim()}>
              <Send className="size-4" />
              {t('sendAppPushNowBtn')}
            </Button>
          </div>
        </form>
      </Modal>

      <E2eeVaultModal open={vaultOpen} onClose={() => setVaultOpen(false)} />
    </div>
  );
}
