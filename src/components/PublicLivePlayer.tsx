import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BarChart2,
  Captions,
  Check,
  Copy,
  Download,
  Gauge,
  Maximize2,
  MicOff,
  Minimize2,
  Radio,
  Scan,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { LivePenCanvas, type LiveAnnotationStroke } from './LivePenCanvas.tsx';
import { Card } from './ui.tsx';
import { CENTER_LOGO_URL } from '../lib/centerAssets.ts';
import { useI18n } from '../lib/i18n.tsx';
import { useHostBroadcastEchoGuard } from '../lib/liveHostGuard.ts';
import {
  LiveSocketClient,
  type LiveWsCaptionState,
  type LiveWsIncomingMessage,
  type LiveWsPollData,
} from '../lib/liveSocket.ts';
import { useLiveFullscreen } from '../lib/useLiveFullscreen.ts';

const PLAYBACK_SPEEDS = [0.75, 1, 1.25, 1.5, 2];

const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun3.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

function decodeBase64Bytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const buf = new ArrayBuffer(bin.length);
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

interface PublicStreamMeta {
  title_en: string;
  title_am: string;
  embed_url?: string;
  is_live: boolean;
  updated_at?: string;
}

interface PublicSignalMsg {
  id: string;
  fromId: string;
  type: 'offer' | 'ice' | 'host-stopped';
  payload?: unknown;
}

interface PublicPollResponse {
  liveStream: PublicStreamMeta;
  signals: PublicSignalMsg[];
  hostActive: boolean;
  sessionId?: string;
  hostName?: string;
  mode?: 'camera' | 'screen' | 'audio';
  hostMicMuted?: boolean;
  startedAt?: number;
  relayAvailable?: boolean;
  relaySessionId?: string;
  relayMimeType?: string;
  relayEpoch?: number;
  universalRelayAvailable?: boolean;
  viewerCount?: number;
  annotations?: LiveAnnotationStroke[];
  annotationRevision?: number;
  activePoll?: LiveWsPollData | null;
  captions?: LiveWsCaptionState;
}

function resolveEmbedPlayer(
  embedUrl?: string
): { src: string | null; kind: 'youtube' | 'streamyard_watch' | 'vimeo' | 'jitsi' | 'generic' | null } {
  const candidate = embedUrl?.trim();
  if (!candidate) return { src: null, kind: null };
  try {
    const u = new URL(candidate);
    const host = u.hostname.toLowerCase();
    if (host.includes('youtube.com') || host === 'youtu.be') {
      let videoId = '';
      if (host === 'youtu.be') {
        videoId = u.pathname.replace(/^\/+/, '').split('/')[0] ?? '';
      } else if (u.pathname.startsWith('/embed/') || u.pathname.startsWith('/live/')) {
        videoId = u.pathname.split('/')[2] ?? '';
      } else {
        videoId = u.searchParams.get('v') ?? '';
      }
      if (videoId) {
        return {
          src: `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?rel=0&autoplay=1`,
          kind: 'youtube',
        };
      }
    }
    if (host.includes('vimeo.com')) {
      const id = u.pathname.replace(/^\/+/, '').split('/')[0];
      if (id && /^\d+$/.test(id)) {
        return { src: `https://player.vimeo.com/video/${id}?autoplay=1`, kind: 'vimeo' };
      }
    }
    if (host.includes('meet.jit.si')) {
      const clean = candidate.includes('#')
        ? candidate
        : `${candidate}#config.prejoinPageEnabled=false&interfaceConfig.SHOW_JITSI_WATERMARK=false`;
      return { src: clean, kind: 'jitsi' };
    }
    if (host.includes('streamyard.com')) {
      return u.pathname.startsWith('/watch/') ? { src: candidate, kind: 'streamyard_watch' } : { src: null, kind: null };
    }
    return { src: candidate, kind: 'generic' };
  } catch {
    return { src: null, kind: null };
  }
}

export function PublicLivePlayer({
  compact = false,
  hideWhenOffline = false,
  fullViewTo = '/live',
  roomId = 'main',
  guestName = '',
  titleOverride = '',
}: {
  compact?: boolean;
  hideWhenOffline?: boolean;
  fullViewTo?: string;
  roomId?: string;
  guestName?: string;
  titleOverride?: string;
}) {
  const { t, lang } = useI18n();
  const safeRoomId = (roomId || 'main').trim() || 'main';
  const cleanGuestName = guestName.trim().slice(0, 80);
  const roomIdRef = useRef(safeRoomId);
  roomIdRef.current = safeRoomId;
  const guestNameRef = useRef(cleanGuestName);
  guestNameRef.current = cleanGuestName;
  const {
    stageRef,
    isFullscreen,
    fillScreen,
    toggleFullscreen,
    toggleFillScreen,
  } = useLiveFullscreen();

  const [streamMeta, setStreamMeta] = useState<PublicStreamMeta>({
    title_en: 'Al-Falah Direct Live Broadcast',
    title_am: 'የአል-ፈላህ ቀጥታ ስርጭት ክፍል',
    embed_url: '',
    is_live: false,
  });
  const [hostActive, setHostActive] = useState(false);
  const [hostMode, setHostMode] = useState<'camera' | 'screen' | 'audio'>('camera');
  const [hostMicMutedRemote, setHostMicMutedRemote] = useState(false);
  const [hostName, setHostName] = useState('');
  const [viewerCount, setViewerCount] = useState(0);
  const [annotations, setAnnotations] = useState<LiveAnnotationStroke[]>([]);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [remoteTrackVersion, setRemoteTrackVersion] = useState(0);
  const [relayPollInfo, setRelayPollInfo] = useState({
    available: false,
    sessionId: '',
    mimeType: '',
    epoch: 0,
  });
  const [relayActive, setRelayActive] = useState(false);
  const [relayUrl, setRelayUrl] = useState<string | null>(null);
  const [mseRestartNonce, setMseRestartNonce] = useState(0);
  const [universalActive, setUniversalActive] = useState(false);
  const [universalFrameUrl, setUniversalFrameUrl] = useState<string | null>(null);
  const [needsUnmute, setNeedsUnmute] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1);
  const [activePoll, setActivePoll] = useState<LiveWsPollData | null>(null);
  const [pollBusy, setPollBusy] = useState(false);
  const [captionState, setCaptionState] = useState<LiveWsCaptionState>({
    active: false,
    language: 'auto',
    interimText: '',
    entries: [],
  });
  const [showSubtitleOverlay, setShowSubtitleOverlay] = useState(true);
  const [copiedCaptions, setCopiedCaptions] = useState(false);
  const transcriptBoxRef = useRef<HTMLDivElement | null>(null);
  const [initialLoaded, setInitialLoaded] = useState(false);
  const hostInBrowser = useHostBroadcastEchoGuard();
  const [allowEchoPreview, setAllowEchoPreview] = useState(false);
  const viewerEchoGuarded = hostInBrowser && !allowEchoPreview;
  const viewerEchoGuardedRef = useRef(viewerEchoGuarded);
  viewerEchoGuardedRef.current = viewerEchoGuarded;

  const guestIdRef = useRef(
    `guest-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
  );
  const iceServersRef = useRef<RTCIceServer[]>(DEFAULT_ICE_SERVERS);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const lastAttachedMediaKeyRef = useRef('');
  const viewerPcRef = useRef<RTCPeerConnection | null>(null);
  const viewerRemoteStreamRef = useRef<MediaStream | null>(null);
  const viewerWebRtcFlowingRef = useRef(false);
  const viewerPendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const viewerJoinedRef = useRef(false);
  const viewerJoinedAtRef = useRef(0);
  const viewerPcCreatedAtRef = useRef(0);
  const viewerDisconnectedAtRef = useRef(0);
  const viewerWaitingSinceRef = useRef(0);
  const viewerHostSessionRef = useRef('');
  const mseFailedRef = useRef(false);
  const viewerRelayUrlRef = useRef<string | null>(null);
  const universalAudioCtxRef = useRef<AudioContext | null>(null);
  const universalNextPlayTimeRef = useRef(0);
  const lastAnnRevRef = useRef(-1);
  const viewerWsRef = useRef<LiveSocketClient | null>(null);
  const viewerRelayPushCbRef = useRef<
    ((msg: Extract<LiveWsIncomingMessage, { type: 'relay-chunk' }>) => void) | null
  >(null);
  const viewerAvPushCbRef = useRef<
    ((msg: Extract<LiveWsIncomingMessage, { type: 'av-frame' }>) => void) | null
  >(null);

  const resolvedEmbed = resolveEmbedPlayer(
    streamMeta.is_live && !hostActive ? streamMeta.embed_url : undefined
  );
  const isLive = streamMeta.is_live || hostActive;

  const isPcIceConnected = (pc: RTCPeerConnection | null): boolean =>
    Boolean(
      pc &&
        (pc.iceConnectionState === 'connected' ||
          pc.iceConnectionState === 'completed' ||
          pc.connectionState === 'connected')
    );

  const isPcFlowingMedia = (pc: RTCPeerConnection | null, ms: MediaStream | null): boolean => {
    if (!pc || !ms || !viewerWebRtcFlowingRef.current || !isPcIceConnected(pc)) return false;
    return ms.getTracks().some((tr) => tr.readyState !== 'ended');
  };

  const stopViewerRelay = useCallback(() => {
    setRelayActive(false);
    setRelayUrl(null);
    if (viewerRelayUrlRef.current) {
      try {
        URL.revokeObjectURL(viewerRelayUrlRef.current);
      } catch {
        // ignore
      }
      viewerRelayUrlRef.current = null;
    }
  }, []);

  const stopUniversalRelay = useCallback(() => {
    setUniversalActive(false);
    setUniversalFrameUrl(null);
    universalNextPlayTimeRef.current = 0;
    if (universalAudioCtxRef.current) {
      try {
        void universalAudioCtxRef.current.close().catch(() => {});
      } catch {
        // ignore
      }
      universalAudioCtxRef.current = null;
    }
  }, []);

  const cleanupViewerPeer = useCallback(() => {
    if (viewerPcRef.current) {
      try {
        viewerPcRef.current.close();
      } catch {
        // ignore
      }
      viewerPcRef.current = null;
    }
    viewerRemoteStreamRef.current = null;
    viewerWebRtcFlowingRef.current = false;
    viewerPendingIceRef.current = [];
    viewerJoinedRef.current = false;
    viewerJoinedAtRef.current = 0;
    viewerPcCreatedAtRef.current = 0;
    viewerDisconnectedAtRef.current = 0;
    lastAttachedMediaKeyRef.current = '';
    setRemoteStream(null);
    setRemoteTrackVersion((v) => v + 1);
    setNeedsUnmute(false);
  }, []);

  const handleUnmuteViewer = useCallback(() => {
    if (viewerEchoGuardedRef.current) return;
    const el = remoteVideoRef.current;
    if (el) {
      el.muted = false;
      el.volume = 1;
      el.play().catch(() => {});
    }
    const audioCtx = universalAudioCtxRef.current;
    if (audioCtx && audioCtx.state === 'suspended') {
      void audioCtx.resume().catch(() => {});
    }
    setNeedsUnmute(false);
  }, []);

  // Automatically unlock audio on the user's very first tap, click, or keypress anywhere on screen
  useEffect(() => {
    if (!needsUnmute || viewerEchoGuarded) return;
    const unlockOnFirstGesture = () => {
      handleUnmuteViewer();
    };
    window.addEventListener('pointerdown', unlockOnFirstGesture, { capture: true, passive: true });
    window.addEventListener('touchstart', unlockOnFirstGesture, { capture: true, passive: true });
    window.addEventListener('click', unlockOnFirstGesture, { capture: true, passive: true });
    window.addEventListener('keydown', unlockOnFirstGesture, { capture: true, passive: true });
    return () => {
      window.removeEventListener('pointerdown', unlockOnFirstGesture, { capture: true });
      window.removeEventListener('touchstart', unlockOnFirstGesture, { capture: true });
      window.removeEventListener('click', unlockOnFirstGesture, { capture: true });
      window.removeEventListener('keydown', unlockOnFirstGesture, { capture: true });
    };
  }, [handleUnmuteViewer, needsUnmute, viewerEchoGuarded]);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/live/public/ice-config')
      .then((r) => (r.ok ? r.json() : null))
      .then((res: { iceServers?: RTCIceServer[] } | null) => {
        if (!cancelled && res && Array.isArray(res.iceServers) && res.iceServers.length > 0) {
          iceServersRef.current = res.iceServers;
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const syncRemoteVideoAttachment = useCallback(
    (el: HTMLVideoElement | null) => {
      if (!el) return;
      const echoGuard = viewerEchoGuardedRef.current;
      if (remoteStream) {
        const mediaKey = `webrtc:${remoteStream.id}`;
        if (el.srcObject !== remoteStream || lastAttachedMediaKeyRef.current !== mediaKey) {
          el.removeAttribute('src');
          el.srcObject = remoteStream;
          lastAttachedMediaKeyRef.current = mediaKey;
          el.muted = echoGuard;
          el.volume = echoGuard ? 0 : 1;
          try {
            el.playbackRate = playbackSpeed;
          } catch {
            // ignore
          }
          el.play()
            .then(() => setNeedsUnmute(false))
            .catch(() => {
              el.muted = true;
              el.play().catch(() => {});
              setNeedsUnmute(!echoGuard);
            });
        }
      } else if (relayUrl) {
        const mediaKey = `relay:${relayUrl}`;
        if (lastAttachedMediaKeyRef.current !== mediaKey) {
          if (el.srcObject) el.srcObject = null;
          el.src = relayUrl;
          lastAttachedMediaKeyRef.current = mediaKey;
          el.muted = echoGuard;
          el.volume = echoGuard ? 0 : 1;
          try {
            el.playbackRate = playbackSpeed;
          } catch {
            // ignore
          }
          el.play()
            .then(() => setNeedsUnmute(false))
            .catch(() => {
              el.muted = true;
              el.play().catch(() => {});
              setNeedsUnmute(!echoGuard);
            });
        }
      } else {
        if (el.srcObject) el.srcObject = null;
        if (el.hasAttribute('src')) el.removeAttribute('src');
        lastAttachedMediaKeyRef.current = '';
      }
    },
    [playbackSpeed, relayUrl, remoteStream]
  );

  useEffect(() => {
    const el = remoteVideoRef.current;
    if (!el) return;
    if (viewerEchoGuarded) {
      el.muted = true;
      el.volume = 0;
      setNeedsUnmute(false);
    } else if (remoteStream || relayUrl) {
      el.muted = false;
      el.volume = 1;
    }
  }, [relayUrl, remoteStream, viewerEchoGuarded]);

  const attachRemoteVideoRef = useCallback(
    (el: HTMLVideoElement | null) => {
      remoteVideoRef.current = el;
      if (el) syncRemoteVideoAttachment(el);
    },
    [syncRemoteVideoAttachment]
  );

  useEffect(() => {
    syncRemoteVideoAttachment(remoteVideoRef.current);
  }, [hostActive, remoteTrackVersion, syncRemoteVideoAttachment]);

  useEffect(() => {
    const el = remoteVideoRef.current;
    if (el && (remoteStream || relayUrl)) {
      try {
        el.playbackRate = playbackSpeed;
      } catch {
        // ignore
      }
    }
  }, [playbackSpeed, relayUrl, remoteStream]);

  // Cleanup guest peer on unmount
  useEffect(() => {
    return () => {
      if (viewerJoinedRef.current) {
        void fetch('/api/live/public/signal', {
          method: 'POST',
          keepalive: true,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fromId: guestIdRef.current,
            toId: 'host',
            roomId: roomIdRef.current,
            name: guestNameRef.current || undefined,
            type: 'viewer-leave',
          }),
        }).catch(() => {});
      }
      stopViewerRelay();
      stopUniversalRelay();
      cleanupViewerPeer();
    };
  }, [cleanupViewerPeer, safeRoomId, stopUniversalRelay, stopViewerRelay]);

  // Public live broadcast polling & WebRTC negotiation loop
  useEffect(() => {
    let cancelled = false;
    const guestId = guestIdRef.current;

    const promoteWebRtcIfReady = (pc: RTCPeerConnection, ms: MediaStream) => {
      if (!isPcFlowingMedia(pc, ms)) return;
      viewerWebRtcFlowingRef.current = true;
      setRemoteStream(ms);
      setRemoteTrackVersion((v) => v + 1);
      stopViewerRelay();
      stopUniversalRelay();
    };

    const sendPublicSignal = async (type: 'viewer-join' | 'answer' | 'ice', payload?: unknown) => {
      const ws = viewerWsRef.current;
      if (
        ws &&
        ws.isOpen() &&
        ws.send({
          type: 'signal',
          toId: 'host',
          roomId: roomIdRef.current,
          signalType: type,
          ...(payload !== undefined ? { payload } : {}),
        })
      ) {
        return;
      }
      await fetch('/api/live/public/signal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fromId: guestId,
          toId: 'host',
          roomId: roomIdRef.current,
          name: guestNameRef.current || undefined,
          type,
          payload,
        }),
      });
    };

    const handleSignal = async (sig: PublicSignalMsg) => {
      if (sig.type === 'offer' && sig.payload && typeof sig.payload === 'object') {
        const offerPayload = sig.payload as RTCSessionDescriptionInit;
        if (!offerPayload.sdp || !offerPayload.type) return;

        if (viewerPcRef.current) {
          try {
            viewerPcRef.current.close();
          } catch {
            // ignore
          }
        }
        viewerPendingIceRef.current = [];
        viewerWebRtcFlowingRef.current = false;

        const pc = new RTCPeerConnection({
          iceServers: iceServersRef.current,
          iceCandidatePoolSize: 4,
        });
        viewerPcRef.current = pc;
        viewerPcCreatedAtRef.current = Date.now();
        viewerDisconnectedAtRef.current = 0;

        const remoteMs = new MediaStream();
        viewerRemoteStreamRef.current = remoteMs;

        pc.ontrack = (ev) => {
          const incoming = ev.streams?.[0]?.getTracks() ?? [ev.track];
          for (const tr of incoming) {
            if (tr.readyState !== 'ended' && !remoteMs.getTracks().some((t) => t.id === tr.id)) {
              remoteMs.addTrack(tr);
            }
          }
          ev.track.onunmute = () => {
            if (isPcIceConnected(pc)) viewerWebRtcFlowingRef.current = true;
            promoteWebRtcIfReady(pc, remoteMs);
          };
          ev.track.onended = () => setRemoteTrackVersion((v) => v + 1);
          promoteWebRtcIfReady(pc, remoteMs);
        };

        pc.onicecandidate = (ev) => {
          if (ev.candidate) {
            void sendPublicSignal('ice', ev.candidate.toJSON()).catch(() => {});
          }
        };

        const handleState = () => {
          if (pc.iceConnectionState === 'disconnected') {
            if (!viewerDisconnectedAtRef.current) viewerDisconnectedAtRef.current = Date.now();
            return;
          }
          if (
            pc.iceConnectionState === 'connected' ||
            pc.iceConnectionState === 'completed' ||
            pc.connectionState === 'connected'
          ) {
            viewerDisconnectedAtRef.current = 0;
            promoteWebRtcIfReady(pc, remoteMs);
            return;
          }
          if (
            pc.connectionState === 'failed' ||
            pc.connectionState === 'closed' ||
            pc.iceConnectionState === 'failed' ||
            pc.iceConnectionState === 'closed'
          ) {
            if (viewerPcRef.current === pc) {
              try {
                pc.close();
              } catch {
                // ignore
              }
              viewerPcRef.current = null;
              viewerRemoteStreamRef.current = null;
              viewerWebRtcFlowingRef.current = false;
              viewerJoinedRef.current = false;
              viewerJoinedAtRef.current = 0;
              viewerPcCreatedAtRef.current = 0;
              viewerDisconnectedAtRef.current = 0;
              setRemoteStream(null);
            }
          }
        };
        pc.onconnectionstatechange = handleState;
        pc.oniceconnectionstatechange = handleState;

        await pc.setRemoteDescription(new RTCSessionDescription(offerPayload));
        const queued = viewerPendingIceRef.current;
        viewerPendingIceRef.current = [];
        for (const cand of queued) {
          await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
        }

        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        await sendPublicSignal('answer', pc.localDescription ?? answer);
      } else if (sig.type === 'ice' && sig.payload && typeof sig.payload === 'object') {
        const cand = sig.payload as RTCIceCandidateInit;
        if (viewerPcRef.current?.remoteDescription) {
          await viewerPcRef.current.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
        } else {
          viewerPendingIceRef.current.push(cand);
        }
      } else if (sig.type === 'host-stopped') {
        stopViewerRelay();
        stopUniversalRelay();
        cleanupViewerPeer();
        mseFailedRef.current = false;
        viewerWaitingSinceRef.current = 0;
        viewerHostSessionRef.current = '';
        setHostActive(false);
      }
    };

    const tick = async () => {
      try {
        const pollQs = new URLSearchParams({
          peerId: guestId,
          roomId: roomIdRef.current,
        });
        if (guestNameRef.current) pollQs.set('name', guestNameRef.current);
        const resp = await fetch(`/api/live/public/poll?${pollQs.toString()}`);
        if (!resp.ok) return;
        const res = (await resp.json()) as PublicPollResponse;
        if (cancelled) return;

        setInitialLoaded(true);
        setStreamMeta(res.liveStream);

        const incomingSession = res.sessionId || (res.startedAt ? String(res.startedAt) : '');
        if (
          res.hostActive &&
          incomingSession &&
          viewerHostSessionRef.current &&
          viewerHostSessionRef.current !== incomingSession
        ) {
          stopViewerRelay();
          stopUniversalRelay();
          cleanupViewerPeer();
          mseFailedRef.current = false;
          viewerWaitingSinceRef.current = Date.now();
        }
        if (res.hostActive && incomingSession) {
          viewerHostSessionRef.current = incomingSession;
        }

        setHostActive(Boolean(res.hostActive));
        if (res.mode) setHostMode(res.mode);
        setHostMicMutedRemote(Boolean(res.hostMicMuted));
        setHostName(res.hostName ?? '');
        setViewerCount(res.viewerCount ?? 0);
        setRelayPollInfo({
          available: Boolean(res.relayAvailable),
          sessionId: res.relaySessionId ?? '',
          mimeType: res.relayMimeType ?? '',
          epoch: typeof res.relayEpoch === 'number' ? res.relayEpoch : 0,
        });
        if (
          typeof res.annotationRevision === 'number' &&
          res.annotationRevision !== lastAnnRevRef.current &&
          Array.isArray(res.annotations)
        ) {
          lastAnnRevRef.current = res.annotationRevision;
          setAnnotations(res.annotations);
        }
        if (res.activePoll !== undefined) {
          setActivePoll(res.activePoll);
        }
        if (res.captions) {
          setCaptionState(res.captions);
        }

        const effectiveLive = Boolean(res.liveStream?.is_live || res.hostActive);
        if (!effectiveLive || !res.hostActive || (Boolean(res.liveStream?.embed_url) && !res.hostActive)) {
          viewerWaitingSinceRef.current = 0;
          viewerHostSessionRef.current = '';
          mseFailedRef.current = false;
          if (viewerJoinedRef.current || viewerPcRef.current) {
            stopViewerRelay();
            stopUniversalRelay();
            cleanupViewerPeer();
          } else {
            stopViewerRelay();
            stopUniversalRelay();
          }
          return;
        }

        if (!viewerWaitingSinceRef.current) {
          viewerWaitingSinceRef.current = Date.now();
        }

        for (const sig of res.signals ?? []) {
          await handleSignal(sig).catch(() => {});
        }

        const pc = viewerPcRef.current;
        const remoteMs = viewerRemoteStreamRef.current;
        if (pc && remoteMs && isPcIceConnected(pc) && !viewerWebRtcFlowingRef.current) {
          const stats = await pc.getStats().catch(() => null);
          if (stats) {
            stats.forEach((rep) => {
              if (
                rep.type === 'inbound-rtp' &&
                ((typeof rep.bytesReceived === 'number' && rep.bytesReceived > 0) ||
                  (typeof rep.packetsReceived === 'number' && rep.packetsReceived > 0))
              ) {
                viewerWebRtcFlowingRef.current = true;
              }
            });
          }
          if (viewerWebRtcFlowingRef.current) {
            promoteWebRtcIfReady(pc, remoteMs);
          }
        }

        const hasLiveWebRtc = isPcFlowingMedia(pc, remoteMs);
        const now = Date.now();
        const pcStalled =
          Boolean(pc) &&
          !hasLiveWebRtc &&
          viewerPcCreatedAtRef.current > 0 &&
          now - viewerPcCreatedAtRef.current > 4500;
        const pcDisconnected =
          Boolean(pc) &&
          viewerDisconnectedAtRef.current > 0 &&
          now - viewerDisconnectedAtRef.current > 2500;
        const joinTimedOut =
          viewerJoinedRef.current &&
          !viewerPcRef.current &&
          now - viewerJoinedAtRef.current > 3000;

        if (pcStalled || pcDisconnected) {
          cleanupViewerPeer();
        } else if (joinTimedOut) {
          viewerJoinedRef.current = false;
        }

        if (!viewerJoinedRef.current) {
          viewerJoinedRef.current = true;
          viewerJoinedAtRef.current = Date.now();
          await sendPublicSignal('viewer-join').catch(() => {
            viewerJoinedRef.current = false;
            viewerJoinedAtRef.current = 0;
          });
        }

        if (hasLiveWebRtc) {
          stopViewerRelay();
          stopUniversalRelay();
        } else if (now - viewerWaitingSinceRef.current > 300) {
          const canUseMse = Boolean(
            res.relayAvailable &&
              res.relaySessionId &&
              res.relayMimeType &&
              typeof MediaSource !== 'undefined' &&
              MediaSource.isTypeSupported(res.relayMimeType) &&
              !mseFailedRef.current
          );
          if (canUseMse) {
            setRelayActive(true);
            setUniversalActive(false);
          } else {
            stopViewerRelay();
            setUniversalActive(true);
          }
        }
      } catch {
        // ignore transient poll failure
      }
    };

    const wsClient = new LiveSocketClient({
      peerId: guestId,
      roomId: safeRoomId,
      guestName: cleanGuestName || undefined,
      onMessage: (msg) => {
        if (cancelled) return;
        if (msg.type === 'signal' && msg.signal) {
          void handleSignal(msg.signal as PublicSignalMsg).catch(() => {});
        } else if (msg.type === 'host-state') {
          if (!msg.hostActive) {
            stopViewerRelay();
            stopUniversalRelay();
            cleanupViewerPeer();
            mseFailedRef.current = false;
            viewerWaitingSinceRef.current = 0;
            viewerHostSessionRef.current = '';
            setHostActive(false);
            return;
          }
          if (
            msg.sessionId &&
            viewerHostSessionRef.current &&
            viewerHostSessionRef.current !== msg.sessionId
          ) {
            stopViewerRelay();
            stopUniversalRelay();
            cleanupViewerPeer();
            mseFailedRef.current = false;
            viewerWaitingSinceRef.current = Date.now();
          }
          if (msg.sessionId) viewerHostSessionRef.current = msg.sessionId;
          if (!viewerWaitingSinceRef.current) viewerWaitingSinceRef.current = Date.now();
          setInitialLoaded(true);
          setStreamMeta((prev) => ({ ...prev, is_live: true, embed_url: '' }));
          setHostActive(true);
          if (msg.mode) setHostMode(msg.mode);
          if (msg.hostName !== undefined) setHostName(msg.hostName);
          if (typeof msg.hostMicMuted === 'boolean') setHostMicMutedRemote(msg.hostMicMuted);
          if (!viewerJoinedRef.current) {
            viewerJoinedRef.current = true;
            viewerJoinedAtRef.current = Date.now();
            void sendPublicSignal('viewer-join').catch(() => {
              viewerJoinedRef.current = false;
              viewerJoinedAtRef.current = 0;
            });
          }
        } else if (msg.type === 'annotations') {
          if (
            typeof msg.revision === 'number' &&
            msg.revision !== lastAnnRevRef.current &&
            Array.isArray(msg.annotations)
          ) {
            lastAnnRevRef.current = msg.revision;
            setAnnotations(msg.annotations);
          }
        } else if (msg.type === 'relay-chunk') {
          if (!isPcFlowingMedia(viewerPcRef.current, viewerRemoteStreamRef.current)) {
            setRelayPollInfo((prev) =>
              prev.available && prev.sessionId === msg.sessionId && prev.epoch === msg.epoch
                ? prev
                : {
                    available: true,
                    sessionId: msg.sessionId,
                    mimeType: msg.mimeType,
                    epoch: msg.epoch,
                  }
            );
            if (
              typeof MediaSource !== 'undefined' &&
              MediaSource.isTypeSupported(msg.mimeType) &&
              !mseFailedRef.current
            ) {
              setRelayActive(true);
              setUniversalActive(false);
            }
          }
          viewerRelayPushCbRef.current?.(msg);
        } else if (msg.type === 'av-frame') {
          viewerAvPushCbRef.current?.(msg);
        } else if (msg.type === 'poll-state') {
          setActivePoll(msg.activePoll);
        } else if (msg.type === 'caption-state') {
          setCaptionState(msg.captions);
        }
      },
    });
    viewerWsRef.current = wsClient;

    void tick();
    let lastTickAt = Date.now();
    const timer = window.setInterval(() => {
      const now = Date.now();
      const intervalMs = wsClient.isOpen() ? 3500 : 450;
      if (now - lastTickAt >= intervalMs) {
        lastTickAt = now;
        void tick();
      }
    }, 450);

    return () => {
      cancelled = true;
      viewerWsRef.current = null;
      wsClient.close();
      window.clearInterval(timer);
    };
  }, [cleanGuestName, cleanupViewerPeer, safeRoomId, stopUniversalRelay, stopViewerRelay]);

  // MSE Relay player
  useEffect(() => {
    if (
      !relayActive ||
      !hostActive ||
      !isLive ||
      resolvedEmbed.src ||
      !relayPollInfo.available ||
      !relayPollInfo.sessionId ||
      !relayPollInfo.mimeType ||
      typeof MediaSource === 'undefined' ||
      !MediaSource.isTypeSupported(relayPollInfo.mimeType)
    ) {
      return;
    }

    let cancelled = false;
    const sessionId = relayPollInfo.sessionId;
    const mimeType = relayPollInfo.mimeType;
    const ms = new MediaSource();
    const objectUrl = URL.createObjectURL(ms);
    if (viewerRelayUrlRef.current) {
      try {
        URL.revokeObjectURL(viewerRelayUrlRef.current);
      } catch {
        // ignore
      }
    }
    viewerRelayUrlRef.current = objectUrl;
    setRelayUrl(objectUrl);

    let sourceBuffer: SourceBuffer | null = null;
    const appendQueue: Uint8Array<ArrayBuffer>[] = [];
    let afterSeq = -1;
    let activeEpoch = -1;
    let initLoaded = false;
    let appendFailures = 0;
    const mseStartedAt = Date.now();

    const flushQueue = () => {
      if (cancelled || !sourceBuffer || sourceBuffer.updating || appendQueue.length === 0) return;
      if (ms.readyState !== 'open') return;
      const next = appendQueue.shift();
      if (!next) return;
      try {
        sourceBuffer.appendBuffer(next);
        appendFailures = 0;
      } catch {
        appendFailures += 1;
        if (appendFailures >= 4) {
          mseFailedRef.current = true;
          stopViewerRelay();
          setUniversalActive(true);
        }
      }
    };

    const advanceToLiveEdge = () => {
      const el = remoteVideoRef.current;
      if (!el || !el.buffered || el.buffered.length === 0) return;
      if (sourceBuffer && !sourceBuffer.updating && el.buffered.length > 0) {
        const oldestStart = el.buffered.start(0);
        if (el.currentTime - oldestStart > 22) {
          try {
            sourceBuffer.remove(oldestStart, el.currentTime - 10);
          } catch {
            // ignore pruning error while decoder is busy
          }
        }
      }
      const lastIdx = el.buffered.length - 1;
      const start = el.buffered.start(lastIdx);
      const end = el.buffered.end(lastIdx);
      const behind = end - el.currentTime;
      if (el.currentTime < start - 0.1 || behind > 2.8) {
        try {
          el.currentTime = Math.max(start, end - 0.85);
          el.playbackRate = playbackSpeed;
        } catch {
          // ignore
        }
      } else if (playbackSpeed === 1) {
        try {
          el.playbackRate = behind > 1.5 ? 1.04 : 1;
        } catch {
          // ignore
        }
      }
      if (el.paused) {
        const echoGuard = viewerEchoGuardedRef.current;
        if (echoGuard) {
          el.muted = true;
          el.volume = 0;
        }
        el.play()
          .then(() => setNeedsUnmute(!echoGuard && el.muted))
          .catch(() => {
            el.muted = true;
            el.play().catch(() => {});
            setNeedsUnmute(!echoGuard);
          });
      }
    };

    ms.addEventListener('sourceopen', () => {
      if (cancelled) return;
      try {
        sourceBuffer = ms.addSourceBuffer(mimeType);
        sourceBuffer.addEventListener('updateend', () => {
          advanceToLiveEdge();
          flushQueue();
        });
        flushQueue();
      } catch {
        mseFailedRef.current = true;
        stopViewerRelay();
        setUniversalActive(true);
      }
    });

    viewerRelayPushCbRef.current = (msg) => {
      if (cancelled || msg.sessionId !== sessionId) return;
      if (typeof msg.epoch === 'number') {
        if (activeEpoch >= 0 && msg.epoch !== activeEpoch) {
          setMseRestartNonce((n) => n + 1);
          return;
        }
        activeEpoch = msg.epoch;
      }
      if (!initLoaded && msg.initB64) {
        appendQueue.push(decodeBase64Bytes(msg.initB64));
        initLoaded = true;
      }
      if (msg.seq === 0 && afterSeq < 0) {
        afterSeq = 0;
      }
      if (msg.b64 && msg.seq > afterSeq) {
        appendQueue.push(decodeBase64Bytes(msg.b64));
        afterSeq = msg.seq;
      }
      flushQueue();
    };

    const pullLoop = async () => {
      if (cancelled) return;
      try {
        const epochParam = activeEpoch >= 0 ? `&epoch=${activeEpoch}` : '';
        const resp = await fetch(
          `/api/live/public/relay/pull?peerId=${encodeURIComponent(guestIdRef.current)}&roomId=${encodeURIComponent(roomIdRef.current)}&sessionId=${encodeURIComponent(sessionId)}&afterSeq=${afterSeq}${epochParam}`
        );
        if (!resp.ok) return;
        const res = (await resp.json()) as {
          active: boolean;
          sessionId: string;
          epoch?: number;
          latestSeq: number;
          initB64?: string;
          chunks: Array<{ seq: number; b64: string }>;
        };
        if (cancelled || !res.active || res.sessionId !== sessionId) return;

        if (typeof res.epoch === 'number') {
          if (activeEpoch >= 0 && res.epoch !== activeEpoch) {
            setMseRestartNonce((n) => n + 1);
            return;
          }
          activeEpoch = res.epoch;
        }
        if (!initLoaded && res.initB64) {
          appendQueue.push(decodeBase64Bytes(res.initB64));
          initLoaded = true;
        }
        for (const ch of res.chunks) {
          if (ch.seq > afterSeq) {
            appendQueue.push(decodeBase64Bytes(ch.b64));
            afterSeq = ch.seq;
          }
        }
        if (afterSeq < 0 && typeof res.latestSeq === 'number' && res.latestSeq >= 0) {
          afterSeq = res.latestSeq;
        }
        flushQueue();

        const el = remoteVideoRef.current;
        if (
          Date.now() - mseStartedAt > 4500 &&
          (!el || !el.buffered || el.buffered.length === 0)
        ) {
          mseFailedRef.current = true;
          stopViewerRelay();
          setUniversalActive(true);
        }
      } catch {
        // ignore transient relay pull error
      }
    };

    void pullLoop();
    let lastPullAt = Date.now();
    const timer = window.setInterval(() => {
      if (cancelled) return;
      const el = remoteVideoRef.current;
      if (
        Date.now() - mseStartedAt > 4500 &&
        (!el || !el.buffered || el.buffered.length === 0)
      ) {
        mseFailedRef.current = true;
        stopViewerRelay();
        setUniversalActive(true);
        return;
      }
      const wsOpen = Boolean(viewerWsRef.current?.isOpen());
      const intervalMs = wsOpen && initLoaded ? 3500 : 400;
      if (Date.now() - lastPullAt >= intervalMs) {
        lastPullAt = Date.now();
        void pullLoop();
      }
    }, 350);

    return () => {
      cancelled = true;
      viewerRelayPushCbRef.current = null;
      window.clearInterval(timer);
      if (viewerRelayUrlRef.current === objectUrl) {
        try {
          URL.revokeObjectURL(objectUrl);
        } catch {
          // ignore
        }
        viewerRelayUrlRef.current = null;
      }
      setRelayUrl((prev) => (prev === objectUrl ? null : prev));
      try {
        if (ms.readyState === 'open') ms.endOfStream();
      } catch {
        // ignore
      }
    };
  }, [
    hostActive,
    isLive,
    mseRestartNonce,
    relayActive,
    relayPollInfo.available,
    relayPollInfo.mimeType,
    relayPollInfo.sessionId,
    resolvedEmbed.src,
    stopViewerRelay,
  ]);

  // Universal AV Fallback Player
  useEffect(() => {
    if (!universalActive || !hostActive || !isLive || resolvedEmbed.src) return;

    let cancelled = false;
    let inFlight = false;
    let activeSession = '';
    let afterFrameSeq = 0;
    let afterAudioSeq = -1;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (AudioCtx && !universalAudioCtxRef.current) {
      try {
        universalAudioCtxRef.current = new AudioCtx();
      } catch {
        universalAudioCtxRef.current = null;
      }
    }
    const audioCtx = universalAudioCtxRef.current;
    if (audioCtx) {
      universalNextPlayTimeRef.current = audioCtx.currentTime + 0.16;
      if (!viewerEchoGuardedRef.current && audioCtx.state === 'suspended') {
        void audioCtx
          .resume()
          .then(() => {
            if (!cancelled && audioCtx.state === 'running') setNeedsUnmute(false);
          })
          .catch(() => {
            if (!cancelled && !viewerEchoGuardedRef.current) setNeedsUnmute(true);
          });
        window.setTimeout(() => {
          if (!cancelled && !viewerEchoGuardedRef.current && audioCtx.state === 'suspended') {
            setNeedsUnmute(true);
          }
        }, 200);
      }
    }

    const schedulePcmChunk = (b64: string, sampleRate: number) => {
      if (viewerEchoGuardedRef.current) return;
      const ctx = universalAudioCtxRef.current;
      if (!ctx || cancelled) return;
      try {
        const bytes = decodeBase64Bytes(b64);
        if (bytes.byteLength < 2) return;
        const sampleCount = Math.floor(bytes.byteLength / 2);
        const int16 = new Int16Array(bytes.buffer, bytes.byteOffset, sampleCount);
        const safeRate =
          Number.isFinite(sampleRate) && sampleRate >= 8000 && sampleRate <= 48000
            ? sampleRate
            : 16000;
        const audioBuf = ctx.createBuffer(1, sampleCount, safeRate);
        const chan = audioBuf.getChannelData(0);
        for (let i = 0; i < sampleCount; i++) {
          chan[i] = int16[i] / 0x8000;
        }
        if (ctx.state === 'suspended') {
          setNeedsUnmute(true);
        }
        const nowTime = ctx.currentTime;
        const underrun = universalNextPlayTimeRef.current < nowTime + 0.02;
        const overrun = universalNextPlayTimeRef.current - nowTime > 1.4;
        if (underrun || overrun) {
          universalNextPlayTimeRef.current = nowTime + (overrun ? 0.22 : 0.16);
          const rampSamples = Math.min(32, Math.floor(sampleCount / 4));
          for (let i = 0; i < rampSamples; i++) {
            chan[i] *= i / rampSamples;
          }
        }
        const srcNode = ctx.createBufferSource();
        srcNode.buffer = audioBuf;
        srcNode.connect(ctx.destination);
        srcNode.start(universalNextPlayTimeRef.current);
        universalNextPlayTimeRef.current += audioBuf.duration;
      } catch {
        // ignore
      }
    };

    viewerAvPushCbRef.current = (msg) => {
      if (cancelled) return;
      if (msg.sessionId && msg.sessionId !== activeSession) {
        activeSession = msg.sessionId;
        afterFrameSeq = 0;
        afterAudioSeq = -1;
      }
      if (typeof msg.frameSeq === 'number' && msg.frameSeq > afterFrameSeq) {
        afterFrameSeq = msg.frameSeq;
      }
      if (msg.frameB64 && /^[A-Za-z0-9+/=]+$/.test(msg.frameB64)) {
        const safeMime =
          msg.frameMime === 'image/webp' || msg.frameMime === 'image/png'
            ? msg.frameMime
            : 'image/jpeg';
        setUniversalFrameUrl(`data:${safeMime};base64,${msg.frameB64}`);
      }
      if (msg.audioChunk && msg.audioChunk.seq > afterAudioSeq) {
        afterAudioSeq = msg.audioChunk.seq;
        schedulePcmChunk(msg.audioChunk.b64, msg.audioChunk.sampleRate);
      }
    };

    const pullAvLoop = async () => {
      if (cancelled || inFlight) return;
      inFlight = true;
      try {
        const resp = await fetch(
          `/api/live/public/relay/av?peerId=${encodeURIComponent(guestIdRef.current)}&roomId=${encodeURIComponent(roomIdRef.current)}&sessionId=${encodeURIComponent(activeSession)}&afterFrameSeq=${afterFrameSeq}&afterAudioSeq=${afterAudioSeq}`
        );
        if (!resp.ok) return;
        const res = (await resp.json()) as {
          active: boolean;
          sessionId: string;
          frameSeq: number;
          frameMime?: string;
          frameB64?: string;
          latestAudioSeq: number;
          audioChunks: Array<{ seq: number; sampleRate: number; b64: string }>;
        };
        if (cancelled || !res.active) return;

        if (res.sessionId && res.sessionId !== activeSession) {
          activeSession = res.sessionId;
          afterFrameSeq = 0;
          afterAudioSeq = -1;
        }
        if (typeof res.frameSeq === 'number' && res.frameSeq > afterFrameSeq) {
          afterFrameSeq = res.frameSeq;
        }
        if (res.frameB64 && /^[A-Za-z0-9+/=]+$/.test(res.frameB64)) {
          const safeMime =
            res.frameMime === 'image/webp' || res.frameMime === 'image/png'
              ? res.frameMime
              : 'image/jpeg';
          setUniversalFrameUrl(`data:${safeMime};base64,${res.frameB64}`);
        }
        for (const ch of res.audioChunks ?? []) {
          if (ch.seq > afterAudioSeq) {
            afterAudioSeq = ch.seq;
            schedulePcmChunk(ch.b64, ch.sampleRate);
          }
        }
        if (afterAudioSeq < 0 && typeof res.latestAudioSeq === 'number' && res.latestAudioSeq > 0) {
          afterAudioSeq = res.latestAudioSeq;
        }
      } catch {
        // ignore
      } finally {
        inFlight = false;
      }
    };

    viewerWsRef.current?.send({ type: 'av-subscribe' });
    void pullAvLoop();
    let lastSubAt = Date.now();
    let lastPullAt = Date.now();
    const timer = window.setInterval(() => {
      if (cancelled) return;
      const now = Date.now();
      const ws = viewerWsRef.current;
      if (ws && ws.isOpen()) {
        if (now - lastSubAt >= 8000) {
          lastSubAt = now;
          ws.send({ type: 'av-subscribe' });
        }
        if (now - lastPullAt >= 3500) {
          lastPullAt = now;
          void pullAvLoop();
        }
      } else if (now - lastPullAt >= 160) {
        lastPullAt = now;
        void pullAvLoop();
      }
    }, 160);

    return () => {
      cancelled = true;
      viewerAvPushCbRef.current = null;
      window.clearInterval(timer);
      setUniversalFrameUrl(null);
      universalNextPlayTimeRef.current = 0;
      if (universalAudioCtxRef.current) {
        try {
          void universalAudioCtxRef.current.close().catch(() => {});
        } catch {
          // ignore
        }
        universalAudioCtxRef.current = null;
      }
    };
  }, [hostActive, isLive, resolvedEmbed.src, universalActive]);

  const handleVotePoll = async (optionId: string) => {
    if (pollBusy) return;
    setPollBusy(true);
    try {
      const resp = await fetch('/api/live/public/poll-vote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          peerId: guestIdRef.current,
          roomId: roomIdRef.current,
          optionId,
        }),
      });
      if (resp.ok) {
        const data = (await resp.json()) as { activePoll?: LiveWsPollData | null };
        if (data.activePoll !== undefined) setActivePoll(data.activePoll);
      }
    } catch {
      // ignore transient vote failure
    } finally {
      setPollBusy(false);
    }
  };

  useEffect(() => {
    const el = transcriptBoxRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [captionState.entries.length, captionState.interimText]);

  const handleCopyTranscript = async () => {
    const text = captionState.entries.map((e) => e.text).join('\n');
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCaptions(true);
      window.setTimeout(() => setCopiedCaptions(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleDownloadTranscript = () => {
    const text = captionState.entries
      .map(
        (e) =>
          `[${new Date(e.ts).toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          })}] ${e.text}`
      )
      .join('\n');
    if (!text) return;
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `alfewz-live-transcript-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const isStreamShowing = Boolean(
    resolvedEmbed.src ||
      (isLive && hostActive) ||
      activePoll ||
      captionState.active ||
      captionState.entries.length > 0
  );
  if (hideWhenOffline && (!initialLoaded || !isStreamShowing)) {
    return null;
  }

  const latestSubtitle =
    captionState.interimText ||
    captionState.entries[captionState.entries.length - 1]?.text ||
    '';

  const title =
    titleOverride.trim() ||
    (lang === 'am'
      ? streamMeta.title_am
      : lang === 'ar'
      ? streamMeta.title_am === 'የአል-ፈላህ ቀጥታ ስርጭት ክፍል' || streamMeta.title_am === 'የአል-ፈውዝ ቀጥታ ስርጭት ክፍል'
        ? 'البث المباشر | مركز الفلاح'
        : streamMeta.title_en
      : streamMeta.title_en);

  return (
    <Card className={compact ? 'overflow-hidden border-[#C89B26]/35 bg-card p-0 shadow-lift' : 'overflow-hidden border-[#C89B26]/25 bg-card p-0 shadow-soft'}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#D4AF37]/30 bg-[#1B2E54] px-4 py-3 text-white">
        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          <span
            className={`inline-flex items-center gap-1.5 rounded px-2.5 py-0.5 font-bold tracking-wide text-white ${
              isLive ? 'bg-rose-600' : 'bg-white/15 text-[#E4ECF8]'
            }`}
          >
            <Radio className={`size-3 ${isLive ? 'animate-pulse' : ''}`} />
            {isLive ? t('liveNowBadge') : t('streamOfflineAdminOnly')}
          </span>
          <h2 className="font-display text-sm font-semibold text-white md:text-base">{title}</h2>
          {hostActive && (
            <span className="inline-flex items-center gap-1 rounded border border-rose-300/40 bg-rose-500/20 px-2 py-0.5 font-semibold text-rose-100 tabular-nums">
              <Users className="size-3.5" />
              {viewerCount} {t('viewersWatching')}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(resolvedEmbed.src || ((remoteStream || relayUrl || universalActive) && hostActive)) && (
            <button
              type="button"
              onClick={toggleFullscreen}
              aria-label={
                isFullscreen
                  ? lang === 'am'
                    ? 'ከሙሉ ስክሪን ውጣ'
                    : lang === 'ar'
                      ? 'إنهاء ملء الشاشة'
                      : 'Exit Fullscreen'
                  : lang === 'am'
                    ? 'ሙሉ ስክሪን'
                    : lang === 'ar'
                      ? 'ملء الشاشة'
                      : 'Fullscreen'
              }
              className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#0284C7] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#0369A1]"
            >
              {isFullscreen ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
              <span>
                {isFullscreen
                  ? lang === 'am'
                    ? 'ውጣ'
                    : lang === 'ar'
                      ? 'إنهاء'
                      : 'Exit'
                  : lang === 'am'
                    ? 'ሙሉ ስክሪን'
                    : lang === 'ar'
                      ? 'ملء الشاشة'
                      : 'Fullscreen'}
              </span>
            </button>
          )}
          {compact && (
            <Link
              to={fullViewTo}
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/25 bg-white/10 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-white/20"
            >
              <Maximize2 className="size-3.5" />
              {t('openFullLivePage')}
            </Link>
          )}
        </div>
      </div>

      {resolvedEmbed.src ? (
        <div
          ref={stageRef}
          className={
            isFullscreen
              ? 'fixed inset-0 z-[90] h-[100dvh] w-[100dvw] bg-black'
              : 'relative aspect-video w-full bg-black'
          }
        >
          <iframe
            key={resolvedEmbed.src}
            src={resolvedEmbed.src}
            title={title}
            allow="camera; microphone; fullscreen; display-capture; autoplay; picture-in-picture"
            allowFullScreen
            className="h-full w-full border-0"
          />
          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
            style={
              isFullscreen
                ? { top: 'max(12px, env(safe-area-inset-top))', right: 'max(12px, env(safe-area-inset-right))' }
                : undefined
            }
            className="absolute right-3 top-3 z-30 inline-flex min-h-[40px] min-w-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-black/70 px-3 text-xs font-semibold text-white backdrop-blur transition-colors hover:bg-black/90"
          >
            {isFullscreen ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
            <span>
              {isFullscreen
                ? lang === 'am'
                  ? 'ውጣ'
                  : lang === 'ar'
                    ? 'إنهاء'
                    : 'Exit'
                : lang === 'am'
                  ? 'ሙሉ ስክሪን'
                  : lang === 'ar'
                    ? 'ملء الشاشة'
                    : 'Fullscreen'}
            </span>
          </button>
        </div>
      ) : (remoteStream || relayUrl || universalActive) && hostActive ? (
        <div>
          <div
            ref={stageRef}
            onClick={() => {
              if (needsUnmute) handleUnmuteViewer();
            }}
            className={
              isFullscreen
                ? 'fixed inset-0 z-[90] flex h-[100dvh] w-[100dvw] items-center justify-center bg-black'
                : 'relative aspect-video w-full bg-black'
            }
          >
            {(remoteStream || relayUrl) && (
              <video
                ref={attachRemoteVideoRef}
                autoPlay
                playsInline
                controls
                className={`h-full w-full ${fillScreen ? 'object-cover' : 'object-contain'}`}
              />
            )}
            {!remoteStream && !relayUrl && universalActive && hostMode !== 'audio' && universalFrameUrl && (
              <img
                src={universalFrameUrl}
                alt={title}
                className={`h-full w-full ${fillScreen ? 'object-cover' : 'object-contain'}`}
              />
            )}
            {((remoteStream && remoteStream.getVideoTracks().every((tr) => tr.readyState === 'ended')) ||
              (!remoteStream && Boolean(relayUrl) && hostMode === 'audio') ||
              (!remoteStream && !relayUrl && universalActive && (hostMode === 'audio' || !universalFrameUrl))) && (
              <div className="bg-hero pointer-events-none absolute inset-x-0 top-0 bottom-12 flex flex-col items-center justify-center px-6 text-center text-white">
                <img
                  src={CENTER_LOGO_URL}
                  alt={t('appName')}
                  referrerPolicy="no-referrer"
                  className="mb-4 size-24 sm:size-28 rounded-2xl bg-white p-0 object-cover shadow-lift ring-2 ring-[#D4AF37]"
                />
                <span className="inline-flex items-center gap-2 rounded-lg bg-emerald-600/95 px-3 py-1 text-xs font-bold text-white">
                  <Volume2 className="size-3.5" />
                  {hostMode === 'audio' ? t('audioLiveFallback') : t('viewerAudioReady')}
                </span>
                <h3 className="mt-3 font-display text-xl font-semibold text-white">{title}</h3>
              </div>
            )}
            <LivePenCanvas
              strokes={annotations}
              interactive={false}
              color="#ef4444"
              strokeWidth={0.005}
              className="pointer-events-none absolute inset-x-0 top-0 bottom-12 h-[calc(100%-3rem)] w-full"
            />
            <div className="pointer-events-none absolute left-4 top-4 flex flex-wrap items-center gap-2">
              {hostName && (
                <span className="inline-flex items-center gap-2 rounded-lg bg-black/70 px-3 py-1.5 text-xs font-semibold text-white backdrop-blur">
                  <Radio className="size-3.5 animate-pulse text-rose-500" />
                  {hostName}
                </span>
              )}
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600/85 px-2.5 py-1 text-[11px] font-semibold text-white">
                {remoteStream ? t('viewerDirectP2pBadge') : t('viewerRelayBadge')}
              </span>
              {hostMicMutedRemote && (
                <span className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600/90 px-2.5 py-1 text-xs font-semibold text-white">
                  <MicOff className="size-3.5" />
                  {t('hostMicMutedNotice')}
                </span>
              )}
            </div>
            {showSubtitleOverlay && captionState.active && latestSubtitle && (
              <div className="pointer-events-none absolute inset-x-4 bottom-14 z-10 flex justify-center">
                <p className="max-w-[92%] rounded-xl bg-black/80 px-3.5 py-2 text-center text-xs font-medium leading-relaxed text-white shadow-lift backdrop-blur md:text-sm">
                  {latestSubtitle}
                </p>
              </div>
            )}
            {needsUnmute && !viewerEchoGuarded && (
              <button
                type="button"
                onClick={handleUnmuteViewer}
                className="absolute bottom-14 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-xl bg-rose-600/95 px-4 py-2.5 text-xs font-semibold text-white shadow-lift transition-colors hover:bg-rose-700 md:text-sm"
              >
                <Volume2 className="size-4" />
                {t('viewerPlayAudioButton')}
              </button>
            )}
            <div
              style={
                isFullscreen
                  ? { top: 'max(12px, env(safe-area-inset-top))', right: 'max(12px, env(safe-area-inset-right))' }
                  : undefined
              }
              className="absolute right-3 top-3 z-30 flex items-center gap-2"
            >
              {isFullscreen && hostMode !== 'audio' && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleFillScreen();
                  }}
                  title={fillScreen ? 'Fit' : 'Fill'}
                  className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-xl bg-black/70 px-3 text-xs font-semibold text-white backdrop-blur transition-colors hover:bg-black/90"
                >
                  <Scan className="size-4" />
                  <span>
                    {fillScreen
                      ? lang === 'am'
                        ? 'መጥን'
                        : lang === 'ar'
                          ? 'احتواء'
                          : 'Fit'
                      : lang === 'am'
                        ? 'ሙላ'
                        : lang === 'ar'
                          ? 'ملء'
                          : 'Fill'}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleFullscreen();
                }}
                aria-label={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
                className="inline-flex min-h-[40px] min-w-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-black/70 px-3 text-xs font-semibold text-white backdrop-blur transition-colors hover:bg-black/90"
              >
                {isFullscreen ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
                <span>
                  {isFullscreen
                    ? lang === 'am'
                      ? 'ውጣ'
                      : lang === 'ar'
                        ? 'إنهاء'
                        : 'Exit'
                    : lang === 'am'
                      ? 'ሙሉ ስክሪን'
                      : lang === 'ar'
                        ? 'ملء الشاشة'
                        : 'Fullscreen'}
                </span>
              </button>
            </div>
          </div>
          {viewerEchoGuarded && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-amber-300 bg-amber-50 px-4 py-2 text-xs">
              <span className="inline-flex items-center gap-1.5 font-medium text-amber-900">
                <VolumeX className="size-4 shrink-0" />
                {t('hostSelfMutedEchoNotice')}
              </span>
              <button
                type="button"
                onClick={() => {
                  setAllowEchoPreview(true);
                  const el = remoteVideoRef.current;
                  if (el) {
                    el.muted = false;
                    el.volume = 1;
                    el.play().catch(() => {});
                  }
                }}
                className="rounded-lg border border-amber-600/35 bg-card px-2.5 py-1 text-xs font-semibold text-foreground hover:bg-muted"
              >
                {t('unmutePreviewBtn')}
              </button>
            </div>
          )}
          {(remoteStream || relayUrl) && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/30 px-4 py-2 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <Gauge className="size-3.5 text-primary" />
                <span className="font-semibold text-foreground">{t('playbackSpeed')}:</span>
                {PLAYBACK_SPEEDS.map((spd) => (
                  <button
                    key={spd}
                    type="button"
                    onClick={() => setPlaybackSpeed(spd)}
                    className={`rounded-md px-2 py-0.5 font-semibold transition-colors ${
                      playbackSpeed === spd
                        ? 'bg-primary text-primary-foreground'
                        : 'bg-card text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {spd}x
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="bg-hero flex flex-col items-center justify-center px-6 py-14 text-center text-white">
          <img
            src={CENTER_LOGO_URL}
            alt={t('appName')}
            referrerPolicy="no-referrer"
            className="mb-4 size-24 rounded-2xl bg-white p-0 object-cover shadow-lift ring-2 ring-[#D4AF37]"
          />
          <span className="inline-flex items-center gap-2 rounded-lg border border-white/25 bg-white/15 px-3 py-1 text-xs font-bold tracking-wider text-white backdrop-blur-xs">
            <Radio className={`size-3.5 ${hostActive ? 'animate-pulse text-rose-300' : 'text-[#F0CE68]'}`} />
            {hostActive ? t('liveNowBadge') : t('waitingForHostCamera')}
          </span>
          <h3 className="mt-3 font-display text-xl font-semibold text-white md:text-2xl">{title}</h3>
          <p className="mt-1.5 max-w-md text-xs text-[#E4ECF8] md:text-sm">
            {hostActive ? t('viewerConnectingStream') : t('publicLiveOfflineNote')}
          </p>
        </div>
      )}
      {activePoll && (
        <div className="space-y-3 border-t border-border bg-muted/20 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BarChart2 className="size-4 text-primary" />
              <span className="font-display text-sm font-semibold text-foreground">
                {t('livePollTitle')}
              </span>
            </div>
            <span className="rounded bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary">
              {activePoll.totalVotes} {t('pollVotes')}
              {!activePoll.isOpen ? ` · ${t('pollClosed')}` : ''}
            </span>
          </div>
          <p className="text-sm font-semibold text-foreground">{activePoll.question}</p>
          <div className="space-y-2">
            {activePoll.options.map((opt) => {
              const pct =
                activePoll.totalVotes > 0
                  ? Math.round((opt.votes / activePoll.totalVotes) * 100)
                  : 0;
              const isMine = activePoll.myVote === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={pollBusy || !activePoll.isOpen}
                  onClick={() => void handleVotePoll(opt.id)}
                  className={`relative w-full overflow-hidden rounded-xl border px-3.5 py-2.5 text-start text-sm transition-colors ${
                    isMine
                      ? 'border-primary bg-primary/10 font-semibold'
                      : 'border-border bg-card hover:bg-muted/60'
                  } disabled:cursor-default`}
                >
                  <div
                    className="pointer-events-none absolute inset-y-0 start-0 bg-primary/15 transition-all duration-300"
                    style={{ width: `${pct}%` }}
                  />
                  <div className="relative flex items-center justify-between gap-2">
                    <span>
                      {opt.text}
                      {isMine && (
                        <span className="ms-2 rounded bg-primary px-1.5 py-0.5 text-[10px] font-bold text-primary-foreground">
                          {t('votedBadge')}
                        </span>
                      )}
                    </span>
                    <span className="text-xs font-semibold text-muted-foreground">
                      {pct}% ({opt.votes})
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
      {(captionState.active || captionState.entries.length > 0) && (
        <div className="space-y-3 border-t border-border bg-muted/15 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Captions className="size-4 text-primary" />
              <span className="font-display text-sm font-semibold text-foreground">
                {t('liveCaptionsTitle')}
              </span>
              {captionState.active && (
                <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 border border-emerald-200">
                  <span className="size-1.5 animate-pulse rounded-full bg-emerald-600" />
                  LIVE
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowSubtitleOverlay((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  showSubtitleOverlay
                    ? 'border-primary/40 bg-primary/10 text-primary'
                    : 'border-border bg-card text-muted-foreground hover:text-foreground'
                }`}
              >
                <Captions className="size-3.5" />
                {showSubtitleOverlay ? t('captionShowSubtitles') : t('captionHideSubtitles')}
              </button>
              {captionState.entries.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => void handleCopyTranscript()}
                    className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1 text-[11px] font-semibold text-foreground hover:bg-muted"
                  >
                    {copiedCaptions ? <Check className="size-3.5 text-emerald-600" /> : <Copy className="size-3.5" />}
                    {copiedCaptions ? t('captionCopiedNotice') : t('captionCopyBtn')}
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadTranscript}
                    className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1 text-[11px] font-semibold text-foreground hover:bg-muted"
                  >
                    <Download className="size-3.5" />
                    {t('captionDownloadBtn')}
                  </button>
                </>
              )}
            </div>
          </div>
          <div
            ref={transcriptBoxRef}
            className="max-h-56 space-y-2 overflow-y-auto rounded-xl border border-border bg-card p-3.5 text-sm leading-relaxed"
          >
            {captionState.entries.length === 0 && !captionState.interimText ? (
              <p className="text-xs italic text-muted-foreground">
                {captionState.active ? t('captionListeningNote') : t('captionEmptyNote')}
              </p>
            ) : (
              <>
                {captionState.entries.map((entry) => (
                  <p key={entry.id} className="text-foreground">
                    <span className="me-2 font-mono text-[11px] text-muted-foreground">
                      {new Date(entry.ts).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })}
                    </span>
                    <span>{entry.text}</span>
                  </p>
                ))}
                {captionState.interimText && (
                  <p className="italic text-primary">
                    {captionState.interimText}
                  </p>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}
