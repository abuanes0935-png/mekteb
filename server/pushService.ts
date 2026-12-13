import { createRequire } from 'module';
import type webpushTypes from 'web-push';
import {
  loadDb,
  saveDb,
  type DatabaseState,
  type PushSubscriptionRecord,
} from './store.ts';
import type { NotificationItem, Role } from '../src/shared/types.ts';

const require = createRequire(import.meta.url);
const webpush = require('web-push') as typeof webpushTypes;

let configuredSignature = '';

export function isValidPushEndpoint(raw?: string | null): boolean {
  if (!raw || typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (trimmed.length < 16 || trimmed.length > 1000) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '0.0.0.0' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

const DEFAULT_VAPID_SUBJECT = 'mailto:abuanes0935@gmail.com';

function stripOuterQuotes(raw?: string | null): string {
  if (!raw || typeof raw !== 'string') return '';
  return raw.trim().replace(/^["'`]+|["'`]+$/g, '').trim();
}

export function normalizeVapidSubject(raw?: string | null): string {
  const cleaned = stripOuterQuotes(raw);
  if (!cleaned) return DEFAULT_VAPID_SUBJECT;

  if (!/[\s<>"]/.test(cleaned)) {
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol === 'https:' && parsed.hostname) {
        return cleaned;
      }
      if (parsed.protocol === 'mailto:' && parsed.pathname.includes('@')) {
        return cleaned;
      }
    } catch {
      // Fall through to email / URL extraction
    }
  }

  const emailMatch = cleaned.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  if (emailMatch) {
    return `mailto:${emailMatch[0].toLowerCase()}`;
  }

  const httpsMatch = cleaned.match(/https:\/\/[^\s<>"']+/i);
  if (httpsMatch) {
    try {
      const parsed = new URL(httpsMatch[0]);
      if (parsed.protocol === 'https:' && parsed.hostname) {
        return parsed.toString();
      }
    } catch {
      // Fall back to default
    }
  }

  return DEFAULT_VAPID_SUBJECT;
}

function normalizeVapidKey(raw?: string | null): string {
  const cleaned = stripOuterQuotes(raw)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '')
    .replace(/\s+/g, '');
  if (!cleaned || /placeholder|your_|my_vapid/i.test(cleaned)) return '';
  return cleaned;
}

function isValidVapidKeyPair(publicKey: string, privateKey: string): boolean {
  if (!publicKey || !privateKey) return false;
  if (!/^[A-Za-z0-9_-]+$/.test(publicKey) || !/^[A-Za-z0-9_-]+$/.test(privateKey)) {
    return false;
  }
  try {
    const pubBuf = Buffer.from(publicKey, 'base64url');
    const privBuf = Buffer.from(privateKey, 'base64url');
    return pubBuf.length === 65 && privBuf.length === 32;
  } catch {
    return false;
  }
}

export function ensureVapidConfig(db: DatabaseState = loadDb()): {
  publicKey: string;
  privateKey: string;
  subject: string;
} {
  const envPub = normalizeVapidKey(process.env.VAPID_PUBLIC_KEY);
  const envPriv = normalizeVapidKey(process.env.VAPID_PRIVATE_KEY);
  const envSubject = normalizeVapidSubject(process.env.VAPID_SUBJECT);

  let publicKey = isValidVapidKeyPair(envPub, envPriv) ? envPub : '';
  let privateKey = isValidVapidKeyPair(envPub, envPriv) ? envPriv : '';
  let subject = envSubject;

  if (!publicKey || !privateKey) {
    const storedPub = normalizeVapidKey(db.pushConfig?.vapidPublicKey);
    const storedPriv = normalizeVapidKey(db.pushConfig?.vapidPrivateKey);
    if (isValidVapidKeyPair(storedPub, storedPriv)) {
      publicKey = storedPub;
      privateKey = storedPriv;
      subject = normalizeVapidSubject(db.pushConfig?.subject || envSubject);
      if (
        db.pushConfig?.vapidPublicKey !== publicKey ||
        db.pushConfig?.vapidPrivateKey !== privateKey ||
        db.pushConfig?.subject !== subject
      ) {
        db.pushConfig = { vapidPublicKey: publicKey, vapidPrivateKey: privateKey, subject };
        saveDb();
      }
    } else {
      const keys = webpush.generateVAPIDKeys();
      publicKey = normalizeVapidKey(keys.publicKey);
      privateKey = normalizeVapidKey(keys.privateKey);
      subject = envSubject;
      db.pushConfig = {
        vapidPublicKey: publicKey,
        vapidPrivateKey: privateKey,
        subject,
      };
      saveDb();
    }
  }

  const sig = `${subject}:${publicKey}:${privateKey.slice(0, 8)}`;
  if (configuredSignature !== sig) {
    try {
      webpush.setVapidDetails(subject, publicKey, privateKey);
      configuredSignature = sig;
    } catch {
      subject = DEFAULT_VAPID_SUBJECT;
      const keys = webpush.generateVAPIDKeys();
      publicKey = normalizeVapidKey(keys.publicKey);
      privateKey = normalizeVapidKey(keys.privateKey);
      db.pushConfig = {
        vapidPublicKey: publicKey,
        vapidPrivateKey: privateKey,
        subject,
      };
      saveDb();
      webpush.setVapidDetails(subject, publicKey, privateKey);
      configuredSignature = `${subject}:${publicKey}:${privateKey.slice(0, 8)}`;
    }
  }

  return { publicKey, privateKey, subject };
}

function resolveNotificationTargetUrl(rawLink: string | null | undefined, role?: Role | null): string {
  const clean = (rawLink ?? '').trim();
  if (!clean || !clean.startsWith('/') || clean.startsWith('//')) {
    return role ? `/app/${role}` : '/';
  }
  if (
    clean === '/live' ||
    clean === '/quran' ||
    clean === '/nooraniya' ||
    clean === '/kitab' ||
    clean.startsWith('/app/') ||
    clean.startsWith('/login/')
  ) {
    return clean;
  }
  return role ? `/app/${role}${clean}` : clean;
}

export interface LocalizedPushContent {
  title_am: string;
  title_en: string;
  title_ar?: string;
  body_am: string;
  body_en: string;
  body_ar?: string;
  url?: string | null;
  tag?: string;
  urgent?: boolean;
}

export async function sendWebPushToTargets(
  db: DatabaseState,
  targets: PushSubscriptionRecord[],
  content: LocalizedPushContent
): Promise<{ sent: number; failed: number; removed: number }> {
  if (targets.length === 0) {
    return { sent: 0, failed: 0, removed: 0 };
  }
  ensureVapidConfig(db);

  const deadEndpoints = new Set<string>();
  const nowIso = new Date().toISOString();
  let sent = 0;
  let failed = 0;

  await Promise.allSettled(
    targets.map(async (sub) => {
      const lang = sub.lang ?? 'am';
      const title =
        lang === 'ar'
          ? content.title_ar || content.title_en
          : lang === 'en'
          ? content.title_en
          : content.title_am || content.title_en;
      const body =
        lang === 'ar'
          ? content.body_ar || content.body_en
          : lang === 'en'
          ? content.body_en
          : content.body_am || content.body_en;
      const url = resolveNotificationTargetUrl(content.url, sub.role);

      const payload = JSON.stringify({
        title: title.slice(0, 120),
        body: body.slice(0, 260),
        url,
        tag: content.tag || 'alfalah-push',
        icon: '/pwa-192x192.png',
        badge: '/pwa-192x192.png',
        urgent: Boolean(content.urgent),
      });

      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: {
              p256dh: sub.keys.p256dh,
              auth: sub.keys.auth,
            },
          },
          payload,
          { TTL: 3600 }
        );
        sub.last_sent_at = nowIso;
        sent += 1;
      } catch (err) {
        failed += 1;
        const statusCode =
          err && typeof err === 'object' && 'statusCode' in err
            ? Number((err as { statusCode?: unknown }).statusCode)
            : 0;
        if (statusCode === 404 || statusCode === 410) {
          deadEndpoints.add(sub.endpoint);
        }
      }
    })
  );

  if (deadEndpoints.size > 0 && Array.isArray(db.pushSubscriptions)) {
    db.pushSubscriptions = db.pushSubscriptions.filter((s) => !deadEndpoints.has(s.endpoint));
  }
  if (sent > 0 || deadEndpoints.size > 0) {
    saveDb();
  }

  return { sent, failed, removed: deadEndpoints.size };
}

export async function dispatchPushForNotification(
  db: DatabaseState,
  item: NotificationItem
): Promise<void> {
  const subs = db.pushSubscriptions ?? [];
  if (subs.length === 0) return;

  let targets: PushSubscriptionRecord[] = [];
  if (item.user_id) {
    // Private user alert: send only to subscriptions bound to this authenticated user
    targets = subs.filter((s) => s.user_id && s.user_id === item.user_id);
  } else if (item.target_role) {
    // Role-scoped alert: send only to subscriptions bound to that role (owner also receives admin alerts)
    targets = subs.filter(
      (s) =>
        s.role &&
        (s.role === item.target_role || (item.target_role === 'admin' && s.role === 'owner'))
    );
  } else {
    // Public center-wide alert (e.g. Live Broadcast open)
    targets = subs;
  }

  if (targets.length === 0) return;

  await sendWebPushToTargets(db, targets, {
    title_am: 'አል-ፈላህ የቁርዓን ማዕከል',
    title_en: 'Al-Falah Center',
    title_ar: 'مركز الفلاح',
    body_am: item.title_am || item.title_en,
    body_en: item.title_en || item.title_am,
    url: item.link || '/',
    tag: item.target_role ? `role-${item.target_role}` : item.user_id ? 'user-alert' : 'center-live',
    urgent: !item.user_id && !item.target_role,
  });
}

export type PushBroadcastAudience = 'all' | 'public' | 'staff' | 'students';

export function filterSubscriptionsByAudience(
  db: DatabaseState,
  audience: PushBroadcastAudience
): PushSubscriptionRecord[] {
  const subs = db.pushSubscriptions ?? [];
  if (audience === 'all') return subs;
  if (audience === 'students') return subs.filter((s) => s.role === 'student');
  if (audience === 'staff') return subs.filter((s) => Boolean(s.role) && s.role !== 'student');
  if (audience === 'public') return subs.filter((s) => !s.role || s.role === 'student');
  return subs;
}
