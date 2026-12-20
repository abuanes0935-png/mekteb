import { resolveApiUrl } from './api.tsx';

export interface LiveWsSignalPayload {
  id: string;
  fromId: string;
  fromUserId?: string;
  fromName: string;
  fromPubKey?: JsonWebKey;
  type:
    | 'viewer-join'
    | 'offer'
    | 'answer'
    | 'ice'
    | 'viewer-leave'
    | 'host-stopped'
    | 'stage-offer'
    | 'stage-answer'
    | 'stage-ice'
    | 'stage-stop';
  payload?: unknown;
  ts: number;
}

export interface LiveWsPollData {
  id: string;
  question: string;
  isOpen: boolean;
  createdAt: string;
  totalVotes: number;
  myVote: string | null;
  options: Array<{ id: string; text: string; votes: number }>;
}

export interface LiveWsCaptionEntry {
  id: string;
  text: string;
  ts: number;
}

export interface LiveWsCaptionState {
  active: boolean;
  language: string;
  interimText: string;
  entries: LiveWsCaptionEntry[];
  engine?: 'gemini' | 'browser' | null;
}

export type LiveWsIncomingMessage =
  | { type: 'pong' }
  | { type: 'av-demand'; requested: boolean }
  | { type: 'relay-need-keyframe' }
  | { type: 'signal'; signal: LiveWsSignalPayload }
  | { type: 'poll-state'; activePoll: LiveWsPollData | null }
  | { type: 'caption-state'; captions: LiveWsCaptionState }
  | { type: 'caption-error'; code?: string; message: string }
  | {
      type: 'host-state';
      hostActive: boolean;
      sessionId: string;
      mode?: 'camera' | 'screen' | 'audio';
      hostName?: string;
      hostPubKey?: JsonWebKey | null;
      hostFingerprint?: string;
      hostMicMuted?: boolean;
      startedAt?: number;
    }
  | {
      type: 'relay-chunk';
      sessionId: string;
      epoch: number;
      mimeType: string;
      seq: number;
      initB64?: string;
      b64?: string;
    }
  | {
      type: 'av-frame';
      sessionId: string;
      mode?: 'camera' | 'screen' | 'audio';
      frameSeq: number;
      frameMime?: string;
      frameB64?: string;
      latestAudioSeq: number;
      audioChunk?: { seq: number; sampleRate: number; b64: string };
    }
  | {
      type: 'annotations';
      revision: number;
      annotations: Array<{
        id: string;
        color: string;
        width: number;
        points: Array<{ x: number; y: number }>;
      }>;
    };

export function buildLiveWsUrl(params: {
  peerId: string;
  token?: string | null;
  role?: string | null;
  roomId?: string | null;
  stealth?: boolean;
  guestName?: string | null;
  hostKey?: string | null;
}): string {
  const httpUrl = resolveApiUrl('/ws/live');
  let wsBase: string;
  if (/^https:\/\//i.test(httpUrl)) {
    wsBase = `wss://${httpUrl.slice('https://'.length)}`;
  } else if (/^http:\/\//i.test(httpUrl)) {
    wsBase = `ws://${httpUrl.slice('http://'.length)}`;
  } else {
    const proto = typeof window !== 'undefined' && window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const host = typeof window !== 'undefined' ? window.location.host : 'localhost:3000';
    wsBase = `${proto}//${host}${httpUrl.startsWith('/') ? httpUrl : `/${httpUrl}`}`;
  }
  const qs = new URLSearchParams();
  qs.set('peerId', params.peerId);
  if (params.roomId) qs.set('roomId', params.roomId);
  if (params.stealth) qs.set('stealth', '1');
  if (params.guestName && params.guestName.trim()) qs.set('name', params.guestName.trim().slice(0, 80));
  if (params.hostKey) qs.set('hostKey', params.hostKey);
  if (params.token) {
    qs.set('token', params.token);
    if (params.role) qs.set('role', params.role);
  }
  return `${wsBase}?${qs.toString()}`;
}

export class LiveSocketClient {
  private ws: WebSocket | null = null;
  private disposed = false;
  private reconnectTimer = 0;
  private pingTimer = 0;
  private reconnectDelayMs = 400;
  private readonly url: string;
  private onMessage: (msg: LiveWsIncomingMessage) => void;
  private onOpenChange?: (open: boolean) => void;

  constructor(opts: {
    peerId: string;
    token?: string | null;
    role?: string | null;
    roomId?: string | null;
    stealth?: boolean;
    guestName?: string | null;
    hostKey?: string | null;
    onMessage: (msg: LiveWsIncomingMessage) => void;
    onOpenChange?: (open: boolean) => void;
  }) {
    this.url = buildLiveWsUrl(opts);
    this.onMessage = opts.onMessage;
    this.onOpenChange = opts.onOpenChange;
    this.connect();
  }

  public isOpen(): boolean {
    return Boolean(this.ws && this.ws.readyState === WebSocket.OPEN);
  }

  public getBufferedAmount(): number {
    return this.ws ? this.ws.bufferedAmount : 0;
  }

  public send(payload: Record<string, unknown>): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    try {
      this.ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  public close(): void {
    this.disposed = true;
    if (this.reconnectTimer) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = 0;
    }
    if (this.pingTimer) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = 0;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.onOpenChange?.(false);
  }

  private connect(): void {
    if (this.disposed || typeof WebSocket === 'undefined') return;
    try {
      const ws = new WebSocket(this.url);
      this.ws = ws;

      ws.onopen = () => {
        if (this.disposed || this.ws !== ws) {
          try {
            ws.close();
          } catch {
            // ignore
          }
          return;
        }
        this.reconnectDelayMs = 400;
        this.onOpenChange?.(true);
        if (this.pingTimer) window.clearInterval(this.pingTimer);
        this.pingTimer = window.setInterval(() => {
          this.send({ type: 'ping' });
        }, 10_000);
      };

      ws.onmessage = (ev) => {
        if (this.disposed || typeof ev.data !== 'string') return;
        try {
          const parsed = JSON.parse(ev.data) as LiveWsIncomingMessage;
          if (parsed && typeof parsed.type === 'string') {
            this.onMessage(parsed);
          }
        } catch {
          // ignore malformed WS frame
        }
      };

      const scheduleReconnect = () => {
        if (this.pingTimer) {
          window.clearInterval(this.pingTimer);
          this.pingTimer = 0;
        }
        if (this.ws === ws) {
          this.ws = null;
        }
        this.onOpenChange?.(false);
        if (this.disposed) return;
        if (!this.reconnectTimer) {
          const wait = this.reconnectDelayMs;
          this.reconnectDelayMs = Math.min(2500, Math.round(this.reconnectDelayMs * 1.5));
          this.reconnectTimer = window.setTimeout(() => {
            this.reconnectTimer = 0;
            this.connect();
          }, wait);
        }
      };

      ws.onerror = () => {
        // close event follows
      };
      ws.onclose = scheduleReconnect;
    } catch {
      if (!this.disposed && !this.reconnectTimer) {
        this.reconnectTimer = window.setTimeout(() => {
          this.reconnectTimer = 0;
          this.connect();
        }, 1000);
      }
    }
  }
}
