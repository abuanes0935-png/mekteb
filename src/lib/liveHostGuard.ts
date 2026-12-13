import { useEffect, useState } from 'react';

const GUARD_STORAGE_KEY = 'alfewz_host_live_guard_v1';
const GUARD_CHANNEL_NAME = 'alfewz_live_host_channel';
const HEARTBEAT_STALE_MS = 5000;

interface HostGuardPayload {
  active: boolean;
  sessionId: string;
  tabId: string;
  ts: number;
}

const currentTabId = `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
let localHostBroadcasting = false;
let broadcastChan: BroadcastChannel | null = null;

function getChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return null;
  if (!broadcastChan) {
    try {
      broadcastChan = new BroadcastChannel(GUARD_CHANNEL_NAME);
    } catch {
      broadcastChan = null;
    }
  }
  return broadcastChan;
}

export function notifyHostBroadcastState(active: boolean, sessionId = ''): void {
  localHostBroadcasting = active;
  if (typeof window === 'undefined') return;
  const payload: HostGuardPayload = {
    active,
    sessionId,
    tabId: currentTabId,
    ts: Date.now(),
  };
  try {
    if (active) {
      window.localStorage.setItem(GUARD_STORAGE_KEY, JSON.stringify(payload));
    } else {
      const raw = window.localStorage.getItem(GUARD_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<HostGuardPayload>;
        if (!parsed.tabId || parsed.tabId === currentTabId) {
          window.localStorage.removeItem(GUARD_STORAGE_KEY);
        }
      }
    }
  } catch {
    // ignore storage restriction
  }
  try {
    getChannel()?.postMessage(payload);
  } catch {
    // ignore BroadcastChannel error
  }
}

export function isHostBroadcastingInBrowser(): boolean {
  if (localHostBroadcasting) return true;
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.localStorage.getItem(GUARD_STORAGE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as Partial<HostGuardPayload>;
    if (!parsed.active || typeof parsed.ts !== 'number') return false;
    return Date.now() - parsed.ts < HEARTBEAT_STALE_MS;
  } catch {
    return false;
  }
}

export function useHostBroadcastEchoGuard(): boolean {
  const [hostInBrowser, setHostInBrowser] = useState<boolean>(() => isHostBroadcastingInBrowser());

  useEffect(() => {
    const sync = () => {
      setHostInBrowser(isHostBroadcastingInBrowser());
    };
    sync();

    const ch = getChannel();
    const onMessage = (ev: MessageEvent<HostGuardPayload>) => {
      if (ev.data && typeof ev.data.active === 'boolean') {
        setHostInBrowser(ev.data.active || isHostBroadcastingInBrowser());
      }
    };
    if (ch) {
      ch.addEventListener('message', onMessage);
    }

    const onStorage = (ev: StorageEvent) => {
      if (ev.key === GUARD_STORAGE_KEY) sync();
    };
    window.addEventListener('storage', onStorage);
    const timer = window.setInterval(sync, 1500);

    return () => {
      if (ch) ch.removeEventListener('message', onMessage);
      window.removeEventListener('storage', onStorage);
      window.clearInterval(timer);
    };
  }, []);

  return hostInBrowser;
}
