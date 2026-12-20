import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart2,
  Camera,
  Captions,
  Check,
  CheckCircle2,
  CircleDot,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Gauge,
  Link2,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  MonitorUp,
  Pencil,
  PenTool,
  Play,
  Plus,
  Power,
  Radio,
  RefreshCw,
  RotateCcw,
  Scan,
  ShieldCheck,
  Sliders,
  Square,
  Trash2,
  Users,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useParams, useSearchParams } from 'react-router-dom';
import {
  LivePenCanvas,
  drawStrokesOnCanvas,
  type LiveAnnotationStroke,
} from '../components/LivePenCanvas.tsx';
import { Button, Card, Field, Input, Modal, PageHeader } from '../components/ui.tsx';
import { apiFetch, getStoredToken, useOptionalAppData, useToast } from '../lib/api.tsx';
import { CENTER_LOGO_URL } from '../lib/centerAssets.ts';
import { useOptionalE2ee } from '../lib/e2eeContext.tsx';
import { useI18n } from '../lib/i18n.tsx';
import { notifyHostBroadcastState, useHostBroadcastEchoGuard } from '../lib/liveHostGuard.ts';
import {
  LiveSocketClient,
  type LiveWsCaptionState,
  type LiveWsIncomingMessage,
} from '../lib/liveSocket.ts';
import { isValidRole } from '../shared/roles.ts';
import { useLiveFullscreen } from '../lib/useLiveFullscreen.ts';
import type { LiveStreamConfig, Role } from '../shared/types.ts';

const HOST_AUDIO_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
};

type CameraQuality = 'sd' | 'hd' | 'fhd';

const CAMERA_QUALITY_SPECS: Record<
  CameraQuality,
  {
    width: number;
    height: number;
    frameRate: number;
    webrtcBitrate: number;
    relayBitrate: number;
    labelKey: string;
  }
> = {
  sd: {
    width: 960,
    height: 540,
    frameRate: 24,
    webrtcBitrate: 900_000,
    relayBitrate: 700_000,
    labelKey: 'qualitySd',
  },
  hd: {
    width: 1280,
    height: 720,
    frameRate: 24,
    webrtcBitrate: 1_800_000,
    relayBitrate: 1_200_000,
    labelKey: 'qualityHd',
  },
  fhd: {
    width: 1920,
    height: 1080,
    frameRate: 30,
    webrtcBitrate: 3_200_000,
    relayBitrate: 2_200_000,
    labelKey: 'qualityFhd',
  },
};

function boostSdpVideoBandwidth(sdp: string | undefined, kbps: number): string | undefined {
  if (!sdp || !Number.isFinite(kbps) || kbps <= 0) return sdp;
  const lines = sdp.split(/\r?\n/);
  const out: string[] = [];
  let inVideo = false;
  let injected = false;
  for (const line of lines) {
    if (line.startsWith('m=')) {
      inVideo = line.startsWith('m=video ');
      injected = false;
      out.push(line);
      continue;
    }
    if (inVideo && line.startsWith('b=AS:')) {
      out.push(`b=AS:${kbps}`);
      injected = true;
      continue;
    }
    if (inVideo && !injected && line.startsWith('c=')) {
      out.push(line);
      out.push(`b=AS:${kbps}`);
      injected = true;
      continue;
    }
    out.push(line);
  }
  return out.join('\r\n');
}

function preferHighResVideoCodecs(pc: RTCPeerConnection): void {
  try {
    if (typeof RTCRtpReceiver === 'undefined' || typeof RTCRtpReceiver.getCapabilities !== 'function') return;
    const caps = RTCRtpReceiver.getCapabilities('video');
    if (!caps?.codecs?.length) return;
    const rank = (mime: string) => {
      const m = mime.toLowerCase();
      if (m.includes('vp9')) return 0;
      if (m.includes('h264')) return 1;
      if (m.includes('vp8')) return 2;
      return 3;
    };
    const sorted = [...caps.codecs].sort((a, b) => rank(a.mimeType) - rank(b.mimeType));
    for (const tr of pc.getTransceivers()) {
      if (tr.sender.track?.kind === 'video' && typeof tr.setCodecPreferences === 'function') {
        tr.setCodecPreferences(sorted);
      }
    }
  } catch {
    // ignore unsupported codec preference APIs
  }
}

function applyVideoSenderEncoding(pc: RTCPeerConnection, quality: CameraQuality): void {
  const spec = CAMERA_QUALITY_SPECS[quality];
  for (const sender of pc.getSenders()) {
    if (sender.track?.kind !== 'video') continue;
    try {
      const params = sender.getParameters();
      const encodings =
        Array.isArray(params.encodings) && params.encodings.length > 0 ? params.encodings : [{}];
      encodings[0] = {
        ...encodings[0],
        maxBitrate: spec.webrtcBitrate,
        maxFramerate: spec.frameRate,
        scaleResolutionDownBy: 1.0,
        priority: 'high',
        networkPriority: 'high',
      };
      params.encodings = encodings;
      params.degradationPreference = 'balanced';
      void sender.setParameters(params).catch(() => {});
    } catch {
      // browser may ignore certain RTCRtpEncodingParameters fields
    }
  }
}

const PEN_COLORS = ['#ef4444', '#f59e0b', '#10b981', '#3b82f6', '#ffffff'];
const PEN_WIDTHS = [0.003, 0.006, 0.011];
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

function encodeBytesBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function getRelayMimeCandidates(
  mode: 'camera' | 'screen' | 'audio',
  hasVideo: boolean,
  hasAudio: boolean
): string[] {
  if (!hasVideo && hasAudio) {
    return ['audio/webm;codecs=opus', 'audio/webm', 'video/webm;codecs=vp8,opus', 'video/webm'];
  }
  if (hasVideo && !hasAudio) {
    return ['video/webm;codecs=vp9', 'video/webm;codecs=h264', 'video/webm;codecs=vp8', 'video/webm'];
  }
  if (mode === 'audio') {
    return ['audio/webm;codecs=opus', 'audio/webm', 'video/webm;codecs=vp8,opus', 'video/webm'];
  }
  return ['video/webm;codecs=vp9,opus', 'video/webm;codecs=h264,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
}

const OFFLINE_STREAM: LiveStreamConfig = {
  title_en: 'Al-Falah Direct Live Broadcast',
  title_am: 'የአል-ፈላህ ቀጥታ ስርጭት ክፍል',
  url: '',
  embed_url: '',
  is_live: false,
  updated_at: '',
};

interface LiveSignalMsg {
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

interface LiveViewerEntry {
  userId: string;
  name: string;
  role: Role;
  muted: boolean;
  stageAllowed?: boolean;
}

interface FollowerStageStream {
  peerId: string;
  userId: string;
  name: string;
  stream: MediaStream;
  hasVideo: boolean;
  hasAudio: boolean;
  trackVersion: number;
}

interface LivePollData {
  id: string;
  question: string;
  isOpen: boolean;
  createdAt: string;
  totalVotes: number;
  myVote: string | null;
  options: Array<{ id: string; text: string; votes: number }>;
}

type RecordingPreset = 'compact' | 'standard';

const RECORDING_PRESET_SPECS: Record<
  RecordingPreset,
  {
    maxWidth: number;
    maxHeight: number;
    fps: number;
    videoBitsPerSecond: number;
    audioBitsPerSecond: number;
    labelKey: string;
  }
> = {
  compact: {
    maxWidth: 1280,
    maxHeight: 720,
    fps: 30,
    videoBitsPerSecond: 1_400_000,
    audioBitsPerSecond: 96_000,
    labelKey: 'recordingPresetCompact',
  },
  standard: {
    maxWidth: 1920,
    maxHeight: 1080,
    fps: 30,
    videoBitsPerSecond: 3_500_000,
    audioBitsPerSecond: 128_000,
    labelKey: 'recordingPresetStandard',
  },
};

function getRecordingExtension(mimeType: string): string {
  const lower = (mimeType || '').toLowerCase();
  if (lower.includes('audio/mp4')) return 'm4a';
  if (lower.includes('mp4')) return 'mp4';
  return 'webm';
}

function getRecordingFormatLabel(mimeType: string): string {
  const lower = (mimeType || '').toLowerCase();
  if (lower.includes('audio/mp4')) return 'M4A';
  if (lower.includes('mp4')) return 'MP4';
  if (lower.includes('audio/')) return 'WEBM Audio';
  return 'WEBM';
}

function fitEvenDimensions(
  srcWidth: number,
  srcHeight: number,
  maxWidth: number,
  maxHeight: number
): { width: number; height: number } {
  const safeW = srcWidth > 0 ? srcWidth : maxWidth;
  const safeH = srcHeight > 0 ? srcHeight : maxHeight;
  const scale = Math.min(1, maxWidth / safeW, maxHeight / safeH);
  const evenW = Math.max(2, Math.floor((safeW * scale) / 2) * 2);
  const evenH = Math.max(2, Math.floor((safeH * scale) / 2) * 2);
  return { width: evenW, height: evenH };
}

interface RecordedClip {
  id: string;
  createdAt: string;
  durationSec: number;
  mode: 'camera' | 'screen' | 'audio';
  mimeType: string;
  url: string;
  sizeBytes: number;
}

interface LivePollResponse {
  signals: LiveSignalMsg[];
  hostActive: boolean;
  sessionId?: string;
  hostName?: string;
  hostPubKey?: JsonWebKey | null;
  hostFingerprint?: string;
  mode?: 'camera' | 'screen' | 'audio';
  quality?: CameraQuality;
  hostMicMuted?: boolean;
  startedAt?: number;
  relayAvailable?: boolean;
  relaySessionId?: string;
  relayMimeType?: string;
  relayEpoch?: number;
  relayNeedKeyframe?: boolean;
  universalRelayRequested?: boolean;
  universalRelayAvailable?: boolean;
  viewerCount?: number;
  viewers?: LiveViewerEntry[];
  muteAllViewers?: boolean;
  allowAllStage?: boolean;
  annotations?: LiveAnnotationStroke[];
  annotationRevision?: number;
  activePoll?: LivePollData | null;
  captions?: LiveWsCaptionState;
  viewerMuted?: boolean;
  viewerStageAllowed?: boolean;
  isSelfHost?: boolean;
}

type CaptionLangOption = 'auto' | 'am-ET' | 'ar-SA' | 'en-US';

interface BrowserSpeechRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: {
    resultIndex: number;
    results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
  }) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort?: () => void;
}

function getSpeechRecognitionCtor(): (new () => BrowserSpeechRecognition) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => BrowserSpeechRecognition;
    webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function isManagerRole(role: Role): boolean {
  return role === 'owner' || role === 'admin' || role === 'media_officer';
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
      } else if (u.pathname.startsWith('/embed/')) {
        videoId = u.pathname.split('/')[2] ?? '';
      } else if (u.pathname.startsWith('/live/')) {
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
        return { src: `https://player.vimeo.com/video/${id}`, kind: 'vimeo' };
      }
    }

    if (host.includes('meet.jit.si')) {
      const clean = candidate.includes('#')
        ? candidate
        : `${candidate}#config.prejoinPageEnabled=false&interfaceConfig.SHOW_JITSI_WATERMARK=false`;
      return { src: clean, kind: 'jitsi' };
    }

    if (host.includes('streamyard.com')) {
      if (u.pathname.startsWith('/watch/')) {
        return { src: candidate, kind: 'streamyard_watch' };
      }
      return { src: null, kind: null };
    }

    return { src: candidate, kind: 'generic' };
  } catch {
    return { src: null, kind: null };
  }
}

interface FollowerStageTileProps {
  follower: FollowerStageStream;
  audioCtxRef: React.MutableRefObject<AudioContext | null>;
  registerAudioEl: (peerId: string, el: HTMLAudioElement | null) => void;
  onBlockedChange: (peerId: string, blocked: boolean) => void;
  onTurnOff: (userId: string) => void;
  onBadgeLabel: string;
  turnOffLabel: string;
  audioOnlyLabel: string;
  audioReadyLabel: string;
  noAudioTrackLabel: string;
  tapToHearLabel: string;
  muteSpeakerLabel: string;
  unmuteSpeakerLabel: string;
}

function FollowerStageTile({
  follower,
  audioCtxRef,
  registerAudioEl,
  onBlockedChange,
  onTurnOff,
  onBadgeLabel,
  turnOffLabel,
  audioOnlyLabel,
  audioReadyLabel,
  noAudioTrackLabel,
  tapToHearLabel,
  muteSpeakerLabel,
  unmuteSpeakerLabel,
}: FollowerStageTileProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [tileBlocked, setTileBlocked] = useState(false);
  const [speakerMuted, setSpeakerMuted] = useState(false);
  const [voiceLevel, setVoiceLevel] = useState(0);

  const attemptAudioPlay = useCallback(() => {
    const aEl = audioRef.current;
    if (!aEl) return;
    aEl.muted = speakerMuted;
    aEl.volume = speakerMuted ? 0 : 1;
    aEl
      .play()
      .then(() => {
        setTileBlocked(false);
        onBlockedChange(follower.peerId, false);
      })
      .catch(() => {
        setTileBlocked(true);
        onBlockedChange(follower.peerId, true);
      });
  }, [follower.peerId, onBlockedChange, speakerMuted]);

  useEffect(() => {
    const aEl = audioRef.current;
    if (!aEl) return;
    aEl.muted = speakerMuted;
    aEl.volume = speakerMuted ? 0 : 1;
  }, [speakerMuted]);

  useEffect(() => {
    const vEl = videoRef.current;
    if (vEl && follower.hasVideo) {
      const vTracks = follower.stream.getVideoTracks().filter((tr) => tr.readyState !== 'ended');
      const vStream = new MediaStream(vTracks);
      vEl.defaultMuted = true;
      vEl.muted = true;
      vEl.srcObject = vStream;
      vEl.play().catch(() => {});
    }
  }, [follower.hasVideo, follower.stream, follower.trackVersion]);

  useEffect(() => {
    const aEl = audioRef.current;
    if (!aEl) return;
    registerAudioEl(follower.peerId, aEl);
    const aTracks = follower.stream.getAudioTracks().filter((tr) => tr.readyState !== 'ended');
    if (aTracks.length === 0) {
      aEl.srcObject = null;
      setTileBlocked(false);
      onBlockedChange(follower.peerId, false);
      return () => {
        registerAudioEl(follower.peerId, null);
      };
    }
    const aStream = new MediaStream(aTracks);
    aEl.srcObject = aStream;
    attemptAudioPlay();
    return () => {
      registerAudioEl(follower.peerId, null);
    };
  }, [
    attemptAudioPlay,
    follower.hasAudio,
    follower.peerId,
    follower.stream,
    follower.trackVersion,
    onBlockedChange,
    registerAudioEl,
  ]);

  useEffect(() => {
    const aTracks = follower.stream.getAudioTracks().filter((tr) => tr.readyState !== 'ended');
    if (aTracks.length === 0) {
      setVoiceLevel(0);
      return;
    }
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    let localCtx: AudioContext | null = null;
    let source: MediaStreamAudioSourceNode | null = null;
    let timer = 0;
    try {
      const ctx = audioCtxRef.current ?? new AudioCtx();
      audioCtxRef.current = ctx;
      localCtx = ctx;
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
      const monitorStream = new MediaStream(aTracks);
      source = ctx.createMediaStreamSource(monitorStream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const dataArray = new Uint8Array(analyser.frequencyBinCount);
      timer = window.setInterval(() => {
        analyser.getByteTimeDomainData(dataArray);
        let sum = 0;
        for (let i = 0; i < dataArray.length; i++) {
          const v = (dataArray[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / dataArray.length);
        setVoiceLevel(Math.min(100, Math.round(rms * 360)));
      }, 160);
    } catch {
      // ignore AudioContext restriction
    }
    return () => {
      if (timer) window.clearInterval(timer);
      if (source) {
        try {
          source.disconnect();
        } catch {
          // ignore
        }
      }
      void localCtx;
      setVoiceLevel(0);
    };
  }, [audioCtxRef, follower.hasAudio, follower.stream, follower.trackVersion]);

  return (
    <div className="overflow-hidden rounded-xl border border-emerald-500/35 bg-muted/20">
      <div className="relative">
        {follower.hasVideo ? (
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className="aspect-video w-full bg-black object-cover -scale-x-100"
          />
        ) : (
          <div className="flex aspect-video flex-col items-center justify-center gap-2 bg-hero px-4 text-center text-white">
            <Volume2 className="size-8 text-emerald-300" />
            <span className="text-xs font-semibold text-emerald-200">{audioOnlyLabel}</span>
          </div>
        )}
        <audio ref={audioRef} autoPlay playsInline className="hidden" />
        {tileBlocked && follower.hasAudio && (
          <button
            type="button"
            onClick={attemptAudioPlay}
            className="absolute inset-x-3 bottom-3 flex items-center justify-center gap-2 rounded-lg bg-rose-600 px-3 py-2 text-xs font-bold text-white shadow-lift hover:bg-rose-700"
          >
            <Volume2 className="size-4" />
            {tapToHearLabel}
          </button>
        )}
      </div>
      <div className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
        <div className="min-w-0 space-y-1">
          <p className="truncate font-semibold text-foreground">{follower.name}</p>
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium">
            <span className="text-emerald-700">{onBadgeLabel}</span>
            {follower.hasAudio ? (
              <span className="inline-flex items-center gap-1.5 text-emerald-700">
                <Volume2 className="size-3" />
                {audioReadyLabel}
                <span className="inline-block h-1.5 w-10 overflow-hidden rounded bg-emerald-200">
                  <span
                    className="block h-full bg-emerald-600 transition-all duration-100"
                    style={{ width: `${Math.max(10, voiceLevel)}%` }}
                  />
                </span>
              </span>
            ) : (
              <span className="text-amber-700">{noAudioTrackLabel}</span>
            )}
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          {follower.hasAudio && (
            <Button
              type="button"
              size="sm"
              variant={speakerMuted ? 'primary' : 'outline'}
              onClick={() => setSpeakerMuted((v) => !v)}
              title={speakerMuted ? unmuteSpeakerLabel : muteSpeakerLabel}
              aria-label={speakerMuted ? unmuteSpeakerLabel : muteSpeakerLabel}
            >
              {speakerMuted ? (
                <VolumeX className="size-3.5 text-amber-200" />
              ) : (
                <Volume2 className="size-3.5 text-emerald-600" />
              )}
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => onTurnOff(follower.userId)}
          >
            <MicOff className="size-3.5 text-rose-600" />
            {turnOffLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

export interface LiveRoomSummary {
  roomId: string;
  title: string;
  hostActive: boolean;
  hostName: string;
  mode: 'camera' | 'screen' | 'audio';
  viewerCount: number;
  canHost: boolean;
  hostKey?: string;
}

export interface LiveStreamPageProps {
  roomIdOverride?: string;
  hostKeyOverride?: string;
  guestHostName?: string;
  embeddedJoin?: boolean;
}

const DEFAULT_FALLBACK_REFRESH = async () => {};
const DEFAULT_FALLBACK_E2EE = {
  ready: true,
  publicKeyJwk: null as JsonWebKey | null,
  fingerprint: '',
  encryptSignalForPeer: async (payload: unknown) => payload,
  decryptSignalFromPeer: async <T,>(payload: unknown): Promise<T | null> => (payload ?? null) as T | null,
};

export function LiveStreamPage({
  roomIdOverride,
  hostKeyOverride,
  guestHostName = '',
  embeddedJoin = false,
}: LiveStreamPageProps = {}) {
  const { role } = useParams<{ role: string }>();
  const [searchParams] = useSearchParams();
  const appCtx = useOptionalAppData();
  const e2eeCtx = useOptionalE2ee();
  const data = appCtx?.data ?? null;
  const refresh = appCtx?.refresh ?? DEFAULT_FALLBACK_REFRESH;
  const { ready: e2eeReady, publicKeyJwk, fingerprint, encryptSignalForPeer, decryptSignalFromPeer } =
    e2eeCtx ?? DEFAULT_FALLBACK_E2EE;
  const { t, lang } = useI18n();
  const toast = useToast();

  const activeRole: Role = hostKeyOverride ? 'ustaz' : isValidRole(role) ? role : 'student';
  const isManager = isManagerRole(activeRole);
  const isUstazRole = activeRole === 'ustaz';
  const isStealthObserverRole =
    !hostKeyOverride && (activeRole === 'supervisor' || activeRole === 'admin' || activeRole === 'owner');
  const myPortalUserId = data?.user?.id ?? '';
  const urlRoomParam = (searchParams.get('roomId') || '').trim();
  const defaultRoomForUser = roomIdOverride
    ? roomIdOverride
    : urlRoomParam
      ? urlRoomParam
      : isUstazRole
        ? myPortalUserId
          ? `ustaz-${myPortalUserId}`
          : 'ustaz-room'
        : 'main';

  const [selectedRoomId, setSelectedRoomId] = useState<string>(defaultRoomForUser);
  const [roomsList, setRoomsList] = useState<LiveRoomSummary[]>([]);
  const [stealthMode, setStealthMode] = useState<boolean>(true);
  const [shareLinks, setShareLinks] = useState<{
    studentUrl: string;
    ustazUrl: string;
    roomId: string;
  } | null>(null);
  const [copiedLinkKind, setCopiedLinkKind] = useState<'student' | 'ustaz' | null>(null);

  useEffect(() => {
    if (roomIdOverride) {
      setSelectedRoomId(roomIdOverride);
      return;
    }
    if (isUstazRole && myPortalUserId && selectedRoomId === 'ustaz-room') {
      setSelectedRoomId(`ustaz-${myPortalUserId}`);
    }
  }, [isUstazRole, myPortalUserId, roomIdOverride, selectedRoomId]);

  const effectiveRoomId = (roomIdOverride || selectedRoomId || 'main').trim() || 'main';
  const roomHostKey =
    hostKeyOverride || roomsList.find((r) => r.roomId === effectiveRoomId)?.hostKey || '';
  const canEdit = Boolean(hostKeyOverride) || isManager || (isUstazRole && effectiveRoomId !== 'main');

  const liveStream = data?.liveStream ?? OFFLINE_STREAM;
  const isLive = Boolean(liveStream.is_live);
  const resolvedEmbed =
    isLive && effectiveRoomId === 'main'
      ? resolveEmbedPlayer(liveStream.embed_url)
      : { src: null, kind: null };

  const [editModal, setEditModal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    title_am: liveStream.title_am,
    title_en: liveStream.title_en,
    url: liveStream.url || 'https://streamyard.com/6nb4y3w24j',
    embed_url: liveStream.embed_url || '',
    is_live: liveStream.is_live,
  });

  const canModeratePortal = canEdit && (!hostKeyOverride || Boolean(getStoredToken()));

  // Host broadcast state (Admin / Owner / Ustaz)
  const [hostBroadcasting, setHostBroadcasting] = useState(false);
  const [broadcastMode, setBroadcastMode] = useState<'camera' | 'screen' | 'audio'>('camera');
  const [cameraQuality, setCameraQuality] = useState<CameraQuality>('fhd');
  const [actualResolution, setActualResolution] = useState('');
  const [actualVideoDims, setActualVideoDims] = useState<{
    width: number;
    height: number;
    fps: number;
  } | null>(null);
  const [noFrameAlert, setNoFrameAlert] = useState(false);
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [micMuted, setMicMuted] = useState(false);
  const [camOff, setCamOff] = useState(false);
  const [displayCaptureBlocked, setDisplayCaptureBlocked] = useState(false);

  // Pen annotations, Live Poll, Followers, Speed & Recording state
  const [penEnabled, setPenEnabled] = useState(false);
  const [penColor, setPenColor] = useState(PEN_COLORS[0]);
  const [penWidth, setPenWidth] = useState(PEN_WIDTHS[1]);
  const [annotations, setAnnotations] = useState<LiveAnnotationStroke[]>([]);
  const [activePoll, setActivePoll] = useState<LivePollData | null>(null);
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState<string[]>(['', '']);
  const [pollBusy, setPollBusy] = useState(false);
  const [viewers, setViewers] = useState<LiveViewerEntry[]>([]);
  const [muteAllViewers, setMuteAllViewers] = useState(false);
  const [allowAllStage, setAllowAllStage] = useState(false);
  const [followerStreams, setFollowerStreams] = useState<FollowerStageStream[]>([]);
  const [followerAudioBlocked, setFollowerAudioBlocked] = useState(false);
  const [viewerMuted, setViewerMuted] = useState(false);
  const [viewerStageAllowed, setViewerStageAllowed] = useState(false);
  const [viewerStageActive, setViewerStageActive] = useState(false);
  const [viewerStageStream, setViewerStageStream] = useState<MediaStream | null>(null);
  const [viewerStageMicMuted, setViewerStageMicMuted] = useState(false);
  const [viewerStageCamOff, setViewerStageCamOff] = useState(false);
  const [viewerStageMicLevel, setViewerStageMicLevel] = useState(0);
  const [viewerStageNeedsTap, setViewerStageNeedsTap] = useState(false);
  const [viewerStageBusy, setViewerStageBusy] = useState(false);
  const [viewerStagePaused, setViewerStagePaused] = useState(false);
  const [viewerStageNoticeOff, setViewerStageNoticeOff] = useState(false);
  const [viewerStageError, setViewerStageError] = useState('');
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1);
  const [liveSpeedKbps, setLiveSpeedKbps] = useState<number | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingPreset, setRecordingPreset] = useState<RecordingPreset>('compact');
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [recordings, setRecordings] = useState<RecordedClip[]>([]);
  const [captionState, setCaptionState] = useState<LiveWsCaptionState>({
    active: false,
    language: 'auto',
    interimText: '',
    entries: [],
  });
  const [captionsEnabled, setCaptionsEnabled] = useState(false);
  const [captionLang, setCaptionLang] = useState<CaptionLangOption>('auto');
  const [captionBrowserFallback, setCaptionBrowserFallback] = useState(false);
  const [showSubtitleOverlay, setShowSubtitleOverlay] = useState(true);
  const [copiedCaptions, setCopiedCaptions] = useState(false);

  // Viewer broadcast state (Students & observing staff)
  const [hostActive, setHostActive] = useState(false);
  const [hostMode, setHostMode] = useState<'camera' | 'screen' | 'audio'>('camera');
  const [hostMicMutedRemote, setHostMicMutedRemote] = useState(false);
  const [hostName, setHostName] = useState('');
  const [hostFingerprint, setHostFingerprint] = useState('');
  const [viewerCount, setViewerCount] = useState(0);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [remoteTrackVersion, setRemoteTrackVersion] = useState(0);
  const [relayUrl, setRelayUrl] = useState<string | null>(null);
  const [relayPollInfo, setRelayPollInfo] = useState<{
    available: boolean;
    sessionId: string;
    mimeType: string;
    epoch: number;
  }>({ available: false, sessionId: '', mimeType: '', epoch: 0 });
  const [relayActive, setRelayActive] = useState(false);
  const [mseRestartNonce, setMseRestartNonce] = useState(0);
  const [universalRelayRequested, setUniversalRelayRequested] = useState(false);
  const [universalActive, setUniversalActive] = useState(false);
  const [universalFrameUrl, setUniversalFrameUrl] = useState<string | null>(null);
  const [needsUnmute, setNeedsUnmute] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const hostInBrowser = useHostBroadcastEchoGuard();
  const [serverSelfHost, setServerSelfHost] = useState(false);
  const [allowEchoPreview, setAllowEchoPreview] = useState(false);
  const viewerEchoGuarded = !allowEchoPreview && (hostBroadcasting || hostInBrowser || serverSelfHost);
  const viewerEchoGuardedRef = useRef(viewerEchoGuarded);
  viewerEchoGuardedRef.current = viewerEchoGuarded;

  const stealthActive =
    isStealthObserverRole &&
    !hostBroadcasting &&
    (activeRole === 'supervisor' || (stealthMode && (effectiveRoomId !== 'main' || !isManager)));
  const effectiveIsLive =
    effectiveRoomId === 'main' ? isLive || hostActive : hostBroadcasting || hostActive || canEdit;
  const effectiveRoomRef = useRef(effectiveRoomId);
  effectiveRoomRef.current = effectiveRoomId;
  const hostKeyRef = useRef(roomHostKey);
  hostKeyRef.current = roomHostKey;
  const guestHostNameRef = useRef(guestHostName.trim());
  guestHostNameRef.current = guestHostName.trim();
  const stealthActiveRef = useRef(stealthActive);
  stealthActiveRef.current = stealthActive;

  const isEmbeddedFrame =
    typeof window !== 'undefined' &&
    (() => {
      try {
        return window.self !== window.top;
      } catch {
        return true;
      }
    })();

  const iceServersRef = useRef<RTCIceServer[]>(DEFAULT_ICE_SERVERS);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const {
    stageRef,
    isFullscreen,
    fillScreen,
    toggleFullscreen,
    toggleFillScreen,
  } = useLiveFullscreen();
  const lastAttachedMediaKeyRef = useRef<string>('');
  const localStreamRef = useRef<MediaStream | null>(null);
  const whiteboardTimerRef = useRef<number>(0);
  const hostActiveRef = useRef(false);
  const hostSessionIdRef = useRef('');
  const relayRecorderRef = useRef<MediaRecorder | null>(null);
  const relaySeqRef = useRef(0);
  const lastKeyframeResetAtRef = useRef(0);
  const hostResyncInFlightRef = useRef(false);
  const hostStartInFlightRef = useRef(false);
  const lastHostResyncAtRef = useRef(0);
  const hostResyncNeededRef = useRef(false);
  const universalHostStateRef = useRef({
    micMuted: false,
    camOff: false,
    broadcastMode: 'camera' as 'camera' | 'screen' | 'audio',
    cameraQuality: 'fhd' as CameraQuality,
  });
  universalHostStateRef.current = { micMuted, camOff, broadcastMode, cameraQuality };
  const hostPcsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const hostPendingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const hostStagePcsRef = useRef<Map<string, { pc: RTCPeerConnection; userId: string; name: string }>>(
    new Map()
  );
  const hostStageStreamsRef = useRef<Map<string, MediaStream>>(new Map());
  const hostStagePendingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const followerAudioElsRef = useRef<Map<string, HTMLMediaElement>>(new Map());
  const followerBlockedMapRef = useRef<Map<string, boolean>>(new Map());
  const stageAudioCtxRef = useRef<AudioContext | null>(null);
  const viewerPubKeysRef = useRef<Map<string, JsonWebKey>>(new Map());
  const hostPubKeyRef = useRef<JsonWebKey | null>(null);
  const e2eeToolsRef = useRef({ publicKeyJwk, encryptSignalForPeer, decryptSignalFromPeer });
  e2eeToolsRef.current = { publicKeyJwk, encryptSignalForPeer, decryptSignalFromPeer };
  const annotationsRef = useRef<LiveAnnotationStroke[]>([]);
  annotationsRef.current = annotations;
  const lastAnnRevRef = useRef<number>(-1);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recChunksRef = useRef<Blob[]>([]);
  const recRafRef = useRef<number>(0);
  const recTimerRef = useRef<number>(0);
  const recStartedAtRef = useRef<number>(0);
  const recModeRef = useRef<'camera' | 'screen' | 'audio'>('camera');
  const recordingsRef = useRef<RecordedClip[]>([]);
  recordingsRef.current = recordings;
  const lastStatsRef = useRef<{ ts: number; bytes: number } | null>(null);

  const viewerIdRef = useRef<string>(
    `v-${Math.random().toString(36).slice(2, 10)}-${Date.now().toString(36)}`
  );
  const viewerPcRef = useRef<RTCPeerConnection | null>(null);
  const viewerRemoteStreamRef = useRef<MediaStream | null>(null);
  const viewerWebRtcFlowingRef = useRef(false);
  const viewerPendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const viewerJoinedRef = useRef(false);
  const viewerJoinedAtRef = useRef<number>(0);
  const viewerPcCreatedAtRef = useRef<number>(0);
  const viewerDisconnectedAtRef = useRef<number>(0);
  const viewerWaitingSinceRef = useRef<number>(0);
  const viewerHostSessionRef = useRef<string>('');
  const viewerDecryptFailCountRef = useRef<number>(0);
  const viewerRelayUrlRef = useRef<string | null>(null);
  const mseFailedRef = useRef(false);
  const universalAudioCtxRef = useRef<AudioContext | null>(null);
  const universalNextPlayTimeRef = useRef<number>(0);
  const viewerStagePcRef = useRef<RTCPeerConnection | null>(null);
  const viewerStageStreamRef = useRef<MediaStream | null>(null);
  const viewerStagePendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const viewerStageVideoRef = useRef<HTMLVideoElement | null>(null);
  const viewerStageStartingRef = useRef(false);
  const prevViewerStageAllowedRef = useRef(false);
  const hostWsRef = useRef<LiveSocketClient | null>(null);
  const viewerWsRef = useRef<LiveSocketClient | null>(null);
  const transcriptBoxRef = useRef<HTMLDivElement | null>(null);
  const captionLangRef = useRef<CaptionLangOption>('auto');
  captionLangRef.current = captionLang;
  const captionsEnabledRef = useRef(false);
  captionsEnabledRef.current = captionsEnabled;
  const captionFallbackRef = useRef(false);
  captionFallbackRef.current = captionBrowserFallback;
  const viewerRelayPushCbRef = useRef<
    ((msg: Extract<LiveWsIncomingMessage, { type: 'relay-chunk' }>) => void) | null
  >(null);
  const viewerAvPushCbRef = useRef<
    ((msg: Extract<LiveWsIncomingMessage, { type: 'av-frame' }>) => void) | null
  >(null);

  const hostPostJson = useCallback(
    async <T,>(authedPath: string, publicPath: string, payload: Record<string, unknown>): Promise<T> => {
      if (hostKeyRef.current && !getStoredToken()) {
        const res = await fetch(publicPath, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...payload,
            roomId: effectiveRoomRef.current,
            hostKey: hostKeyRef.current,
            ...(guestHostNameRef.current ? { hostName: guestHostNameRef.current } : {}),
          }),
        });
        const dataJson = (await res.json().catch(() => ({}))) as T & { error?: string };
        if (!res.ok) {
          throw new Error(dataJson.error || `Request failed (${res.status})`);
        }
        return dataJson;
      }
      return apiFetch<T>(authedPath, {
        method: 'POST',
        role: activeRole,
        body: JSON.stringify({ ...payload, roomId: effectiveRoomRef.current }),
      });
    },
    [activeRole]
  );

  // Fetch active classroom rooms list for Staff / Ustaz switcher
  useEffect(() => {
    if (hostKeyOverride || !getStoredToken()) return;
    let cancelled = false;
    const loadRooms = () => {
      apiFetch<{ rooms?: LiveRoomSummary[] }>('/api/live/rooms', { role: activeRole })
        .then((res) => {
          if (!cancelled && Array.isArray(res.rooms)) {
            setRoomsList(res.rooms);
          }
        })
        .catch(() => {});
    };
    loadRooms();
    const timer = window.setInterval(loadRooms, 6000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeRole, hostKeyOverride]);

  const cleanupHostStagePeer = useCallback((peerId: string) => {
    const entry = hostStagePcsRef.current.get(peerId);
    if (entry) {
      try {
        entry.pc.close();
      } catch {
        // ignore
      }
      hostStagePcsRef.current.delete(peerId);
    }
    hostStageStreamsRef.current.delete(peerId);
    hostStagePendingIceRef.current.delete(peerId);
    followerAudioElsRef.current.delete(peerId);
    followerBlockedMapRef.current.delete(peerId);
    setFollowerAudioBlocked([...followerBlockedMapRef.current.values()].some(Boolean));
    setFollowerStreams((prev) => prev.filter((f) => f.peerId !== peerId));
  }, []);

  const cleanupAllHostStagePeers = useCallback(() => {
    for (const entry of hostStagePcsRef.current.values()) {
      try {
        entry.pc.close();
      } catch {
        // ignore
      }
    }
    hostStagePcsRef.current.clear();
    hostStageStreamsRef.current.clear();
    hostStagePendingIceRef.current.clear();
    followerAudioElsRef.current.clear();
    followerBlockedMapRef.current.clear();
    setFollowerStreams([]);
    setFollowerAudioBlocked(false);
  }, []);

  const cleanupHostPeers = useCallback(() => {
    for (const pc of hostPcsRef.current.values()) {
      try {
        pc.close();
      } catch {
        // ignore
      }
    }
    hostPcsRef.current.clear();
    hostPendingIceRef.current.clear();
    viewerPubKeysRef.current.clear();
    cleanupAllHostStagePeers();
  }, [cleanupAllHostStagePeers]);

  const cleanupLocalMedia = useCallback(() => {
    if (whiteboardTimerRef.current) {
      window.clearInterval(whiteboardTimerRef.current);
      whiteboardTimerRef.current = 0;
    }
    const stream = localStreamRef.current;
    if (stream) {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
    }
    localStreamRef.current = null;
    setLocalStream(null);
  }, []);

  const stopViewerStage = useCallback((keepPaused = false) => {
    if (viewerStagePcRef.current) {
      try {
        viewerStagePcRef.current.close();
      } catch {
        // ignore
      }
      viewerStagePcRef.current = null;
    }
    viewerStagePendingIceRef.current = [];
    const st = viewerStageStreamRef.current;
    if (st) {
      for (const tr of st.getTracks()) {
        try {
          tr.stop();
        } catch {
          // ignore
        }
      }
    }
    viewerStageStreamRef.current = null;
    viewerStageStartingRef.current = false;
    setViewerStageStream(null);
    setViewerStageActive(false);
    setViewerStageMicMuted(false);
    setViewerStageCamOff(false);
    setViewerStageNeedsTap(false);
    setViewerStageBusy(false);
    if (!keepPaused) {
      setViewerStagePaused(false);
    }
  }, []);

  const stopHostRelay = useCallback(() => {
    const rr = relayRecorderRef.current;
    relayRecorderRef.current = null;
    if (rr && rr.state !== 'inactive') {
      try {
        rr.stop();
      } catch {
        // ignore
      }
    }
    relaySeqRef.current = 0;
  }, []);

  const startHostRelay = useCallback(
    (stream: MediaStream, sessionId: string, mode: 'camera' | 'screen' | 'audio') => {
      stopHostRelay();
      if (!sessionId || typeof MediaRecorder === 'undefined') return;
      const hasVideo = stream.getVideoTracks().some((tr) => tr.readyState !== 'ended');
      const hasAudio = stream.getAudioTracks().some((tr) => tr.readyState !== 'ended');
      if (!hasVideo && !hasAudio) return;

      const relayMode: 'camera' | 'screen' | 'audio' = hasVideo ? mode : 'audio';
      const mimeType =
        getRelayMimeCandidates(relayMode, hasVideo, hasAudio).find((m) =>
          MediaRecorder.isTypeSupported(m)
        ) ?? '';
      if (!mimeType) return;

      try {
        const qualitySpec = CAMERA_QUALITY_SPECS[universalHostStateRef.current.cameraQuality];
        const opts: MediaRecorderOptions = {
          mimeType,
          ...(hasAudio ? { audioBitsPerSecond: 64_000 } : {}),
          ...(hasVideo ? { videoBitsPerSecond: qualitySpec.relayBitrate } : {}),
        };
        const recorder = new MediaRecorder(stream, opts);
        relayRecorderRef.current = recorder;
        relaySeqRef.current = 0;

        let uploadQueue = Promise.resolve();
        recorder.ondataavailable = (ev) => {
          const blob = ev.data;
          if (!blob || blob.size === 0 || !hostActiveRef.current || hostSessionIdRef.current !== sessionId) {
            return;
          }
          const seq = relaySeqRef.current++;
          uploadQueue = uploadQueue
            .then(async () => {
              if (!hostActiveRef.current || hostSessionIdRef.current !== sessionId) return;
              const buf = await blob.arrayBuffer();
              const ws = hostWsRef.current;
              if (ws && ws.isOpen()) {
                const b64 = encodeBytesBase64(new Uint8Array(buf));
                if (
                  ws.send({
                    type: 'relay-chunk',
                    sessionId,
                    seq,
                    mimeType,
                    b64,
                  })
                ) {
                  return;
                }
              }
              const token = getStoredToken();
              const isPublicHost = Boolean(hostKeyRef.current) && !token;
              if (!token && !isPublicHost) return;
              const chunkUrl = isPublicHost
                ? `/api/live/public/relay/chunk?roomId=${encodeURIComponent(effectiveRoomRef.current)}&hostKey=${encodeURIComponent(hostKeyRef.current)}&sessionId=${encodeURIComponent(sessionId)}&seq=${seq}&mimeType=${encodeURIComponent(mimeType)}`
                : `/api/live/relay/chunk?roomId=${encodeURIComponent(effectiveRoomRef.current)}&sessionId=${encodeURIComponent(sessionId)}&seq=${seq}&mimeType=${encodeURIComponent(mimeType)}`;
              const resp = await fetch(chunkUrl, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/octet-stream',
                  ...(token ? { Authorization: `Bearer ${token}`, 'x-active-role': activeRole } : {}),
                },
                body: buf,
              }).catch(() => null);
              if (resp && resp.status === 409) {
                hostResyncNeededRef.current = true;
              }
            })
            .catch(() => {});
        };

        recorder.start(500);
      } catch {
        stopHostRelay();
      }
    },
    [activeRole, stopHostRelay]
  );

  const stopViewerRelay = useCallback(() => {
    setRelayActive(false);
    if (viewerRelayUrlRef.current) {
      try {
        URL.revokeObjectURL(viewerRelayUrlRef.current);
      } catch {
        // ignore
      }
      viewerRelayUrlRef.current = null;
    }
    setRelayUrl(null);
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
    stopViewerStage(false);
  }, [stopViewerStage]);

  const stopRecording = useCallback(() => {
    if (recTimerRef.current) {
      window.clearInterval(recTimerRef.current);
      recTimerRef.current = 0;
    }
    if (recRafRef.current) {
      window.cancelAnimationFrame(recRafRef.current);
      recRafRef.current = 0;
    }
    const mr = mediaRecorderRef.current;
    if (mr && mr.state !== 'inactive') {
      try {
        mr.stop();
      } catch {
        // ignore
      }
    }
    setIsRecording(false);
  }, []);

  const startRecording = useCallback(() => {
    if (!canEdit || !hostBroadcasting || !localStreamRef.current) return;
    if (typeof MediaRecorder === 'undefined') {
      toast.error(t('recordingFailedNotice'));
      return;
    }
    try {
      const modeSnapshot = broadcastMode;
      recModeRef.current = modeSnapshot;
      const stream = localStreamRef.current;
      const audioTracks = stream.getAudioTracks();
      const spec = RECORDING_PRESET_SPECS[recordingPreset];
      const isAudioOnly = modeSnapshot === 'audio';

      let combined: MediaStream;
      let canvasStream: MediaStream | null = null;
      let mimeCandidates: string[];

      if (isAudioOnly) {
        if (audioTracks.length === 0) {
          toast.error(t('recordingFailedNotice'));
          return;
        }
        combined = new MediaStream(audioTracks);
        mimeCandidates = [
          'audio/mp4;codecs=mp4a.40.2',
          'audio/mp4',
          'audio/webm;codecs=opus',
          'audio/webm',
        ];
      } else {
        const vid = localVideoRef.current;
        const srcW = vid && vid.videoWidth > 0 ? vid.videoWidth : 1280;
        const srcH = vid && vid.videoHeight > 0 ? vid.videoHeight : 720;
        const { width, height } = fitEvenDimensions(srcW, srcH, spec.maxWidth, spec.maxHeight);

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          toast.error(t('recordingFailedNotice'));
          return;
        }
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';

        const frameIntervalMs = 1000 / spec.fps;
        let lastDrawMs = 0;

        const drawFrame = (now = performance.now()) => {
          if (lastDrawMs === 0 || now - lastDrawMs >= frameIntervalMs) {
            lastDrawMs = now;
            ctx.fillStyle = '#09090b';
            ctx.fillRect(0, 0, canvas.width, canvas.height);

            const activeVid = localVideoRef.current;
            if (activeVid && activeVid.readyState >= 2 && activeVid.videoWidth > 0) {
              const vw = activeVid.videoWidth;
              const vh = activeVid.videoHeight;
              const scale = Math.min(canvas.width / vw, canvas.height / vh);
              const dw = vw * scale;
              const dh = vh * scale;
              ctx.drawImage(activeVid, (canvas.width - dw) / 2, (canvas.height - dh) / 2, dw, dh);
            }

            drawStrokesOnCanvas(ctx, canvas.width, canvas.height, annotationsRef.current);
          }
          recRafRef.current = window.requestAnimationFrame(drawFrame);
        };
        drawFrame();

        canvasStream = canvas.captureStream(spec.fps);
        const tracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks(), ...audioTracks];
        combined = new MediaStream(tracks);

        mimeCandidates =
          audioTracks.length > 0
            ? [
                'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
                'video/mp4;codecs=avc1,mp4a.40.2',
                'video/mp4',
                'video/webm;codecs=h264,opus',
                'video/webm;codecs=vp8,opus',
                'video/webm;codecs=vp9,opus',
                'video/webm',
              ]
            : [
                'video/mp4;codecs=avc1.42E01E',
                'video/mp4;codecs=avc1',
                'video/mp4',
                'video/webm;codecs=h264',
                'video/webm;codecs=vp8',
                'video/webm;codecs=vp9',
                'video/webm',
              ];
      }

      const selectedMime =
        typeof MediaRecorder.isTypeSupported === 'function'
          ? mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? ''
          : '';

      const createRecorder = (): MediaRecorder => {
        const bitrateOpts: MediaRecorderOptions = isAudioOnly
          ? { audioBitsPerSecond: spec.audioBitsPerSecond }
          : {
              videoBitsPerSecond: spec.videoBitsPerSecond,
              ...(audioTracks.length > 0 ? { audioBitsPerSecond: spec.audioBitsPerSecond } : {}),
            };
        if (selectedMime) {
          try {
            return new MediaRecorder(combined, { mimeType: selectedMime, ...bitrateOpts });
          } catch {
            try {
              return new MediaRecorder(combined, { mimeType: selectedMime });
            } catch {
              // Fall through to bitrate-only or default recorder
            }
          }
        }
        try {
          return new MediaRecorder(combined, bitrateOpts);
        } catch {
          return new MediaRecorder(combined);
        }
      };

      const recorder = createRecorder();
      const actualMime =
        recorder.mimeType || selectedMime || (isAudioOnly ? 'audio/webm' : 'video/webm');

      recChunksRef.current = [];
      recStartedAtRef.current = Date.now();
      setRecordingSeconds(0);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          recChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        if (canvasStream) {
          for (const vt of canvasStream.getVideoTracks()) {
            try {
              vt.stop();
            } catch {
              // ignore
            }
          }
        }
        const blob = new Blob(recChunksRef.current, { type: actualMime });
        recChunksRef.current = [];
        mediaRecorderRef.current = null;
        if (blob.size > 0) {
          const clip: RecordedClip = {
            id: `rec-${Date.now().toString(36)}`,
            createdAt: new Date().toISOString(),
            durationSec: Math.max(1, Math.round((Date.now() - recStartedAtRef.current) / 1000)),
            mode: recModeRef.current,
            mimeType: actualMime,
            url: URL.createObjectURL(blob),
            sizeBytes: blob.size,
          };
          setRecordings((prev) => [clip, ...prev]);
          toast.success(t('recordingSavedNotice'));
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start(2000);
      setIsRecording(true);
      recTimerRef.current = window.setInterval(() => {
        setRecordingSeconds(Math.max(0, Math.round((Date.now() - recStartedAtRef.current) / 1000)));
      }, 500);
    } catch {
      stopRecording();
      toast.error(t('recordingFailedNotice'));
    }
  }, [broadcastMode, canEdit, hostBroadcasting, recordingPreset, stopRecording, t, toast]);

  const refreshVideoDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const cams = list.filter((d) => d.kind === 'videoinput');
      setVideoDevices(cams);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (canEdit) {
      void refreshVideoDevices();
    }
  }, [canEdit, refreshVideoDevices]);

  const syncLocalVideoMetrics = useCallback(() => {
    const stream = localStreamRef.current;
    const vTrack = stream?.getVideoTracks()[0];
    const el = localVideoRef.current;
    if (!vTrack) {
      setActualVideoDims(null);
      setActualResolution('');
      setNoFrameAlert(false);
      return;
    }
    const st = vTrack.getSettings();
    const w = (el && el.videoWidth > 0 ? el.videoWidth : st.width) ?? 0;
    const h = (el && el.videoHeight > 0 ? el.videoHeight : st.height) ?? 0;
    const fps = st.frameRate ? Math.round(st.frameRate) : 0;
    if (w > 0 && h > 0) {
      setActualVideoDims({ width: w, height: h, fps });
      setActualResolution(`${w}×${h}${fps ? ` · ${fps}fps` : ''}`);
      setNoFrameAlert(false);
    } else {
      setActualVideoDims(null);
      setActualResolution('');
    }
  }, []);

  const attachLocalVideoRef = useCallback(
    (el: HTMLVideoElement | null) => {
      localVideoRef.current = el;
      const stream = localStreamRef.current;
      if (el && stream) {
        el.defaultMuted = true;
        el.muted = true;
        el.volume = 0;
        if (el.srcObject !== stream) {
          el.srcObject = stream;
        }
        el.play().catch(() => {});
        syncLocalVideoMetrics();
      }
    },
    [syncLocalVideoMetrics]
  );

  const stopBroadcast = useCallback(
    async (notifyServer = true) => {
      stopRecording();
      stopHostRelay();
      hostActiveRef.current = false;
      hostSessionIdRef.current = '';
      notifyHostBroadcastState(false);
      setHostBroadcasting(false);
      setUniversalRelayRequested(false);
      setCaptionsEnabled(false);
      setCaptionBrowserFallback(false);
      setMicMuted(false);
      setCamOff(false);
      setPenEnabled(false);
      setActualResolution('');
      setActualVideoDims(null);
      setNoFrameAlert(false);
      setLiveSpeedKbps(null);
      cleanupHostPeers();
      cleanupLocalMedia();
      if (notifyServer && canEdit) {
        try {
          await hostPostJson('/api/live/host/state', '/api/live/public/host/state', {
            active: false,
          });
        } catch {
          // ignore cleanup failure
        }
      }
    },
    [canEdit, cleanupHostPeers, cleanupLocalMedia, hostPostJson, stopHostRelay, stopRecording]
  );

  const acquireCameraOrAudio = useCallback(
    async (
      mode: 'camera' | 'screen' | 'whiteboard' | 'audio',
      quality: CameraQuality,
      deviceIdOverride?: string
    ): Promise<{
      stream: MediaStream;
      effectiveMode: 'camera' | 'screen' | 'audio';
      whiteboard?: boolean;
    }> => {
      let effectiveMode: 'camera' | 'screen' | 'audio' =
        mode === 'whiteboard' ? 'screen' : mode;
      const spec = CAMERA_QUALITY_SPECS[quality];
      const targetDeviceId = deviceIdOverride ?? selectedDeviceId;
      let stream: MediaStream;

      if (mode === 'whiteboard') {
        const board = document.createElement('canvas');
        board.width = 1280;
        board.height = 720;
        const bctx = board.getContext('2d');
        const renderBoard = () => {
          if (!bctx) return;
          bctx.fillStyle = '#FFFDF7';
          bctx.fillRect(0, 0, board.width, board.height);
          bctx.strokeStyle = 'rgba(18, 49, 43, 0.08)';
          bctx.lineWidth = 1;
          for (let y = 84; y < board.height; y += 54) {
            bctx.beginPath();
            bctx.moveTo(28, y);
            bctx.lineTo(board.width - 28, y);
            bctx.stroke();
          }
          bctx.fillStyle = '#12312B';
          bctx.fillRect(0, 0, board.width, 52);
          bctx.fillStyle = '#F5E7C1';
          bctx.font = 'bold 20px system-ui, sans-serif';
          bctx.fillText('Al-Falah Live Whiteboard · የኡስታዝ ሰሌዳ', 28, 33);
          drawStrokesOnCanvas(bctx, board.width, board.height, annotationsRef.current);
        };
        renderBoard();
        if (whiteboardTimerRef.current) {
          window.clearInterval(whiteboardTimerRef.current);
        }
        whiteboardTimerRef.current = window.setInterval(renderBoard, 66);
        const capStream = board.captureStream(20);
        try {
          const micStream = await navigator.mediaDevices.getUserMedia({ audio: HOST_AUDIO_CONSTRAINTS });
          stream = new MediaStream([...capStream.getVideoTracks(), ...micStream.getAudioTracks()]);
        } catch {
          stream = capStream;
        }
        return { stream, effectiveMode: 'screen', whiteboard: true };
      }

      if (mode === 'screen') {
        const displayStream = await navigator.mediaDevices.getDisplayMedia({
          video: { frameRate: { ideal: 30, max: 60 } },
          audio: false,
        });
        for (const aTr of displayStream.getAudioTracks()) {
          try {
            aTr.stop();
            displayStream.removeTrack(aTr);
          } catch {
            // ignore
          }
        }
        try {
          const micStream = await navigator.mediaDevices.getUserMedia({ audio: HOST_AUDIO_CONSTRAINTS });
          const tracks = [...displayStream.getVideoTracks(), ...micStream.getAudioTracks()];
          stream = new MediaStream(tracks);
        } catch {
          stream = displayStream;
        }
        return { stream, effectiveMode };
      }
      if (mode === 'audio') {
        stream = await navigator.mediaDevices.getUserMedia({ audio: HOST_AUDIO_CONSTRAINTS });
        return { stream, effectiveMode };
      }

      const strictHdConstraints: MediaTrackConstraints = {
        width:
          quality === 'sd'
            ? { ideal: spec.width }
            : { min: 1280, ideal: spec.width },
        height:
          quality === 'sd'
            ? { ideal: spec.height }
            : { min: 720, ideal: spec.height },
        aspectRatio: { ideal: 16 / 9 },
        frameRate: { ideal: spec.frameRate },
        ...(targetDeviceId ? { deviceId: { exact: targetDeviceId } } : { facingMode: 'user' }),
      };

      const idealConstraints: MediaTrackConstraints = {
        width: { ideal: spec.width },
        height: { ideal: spec.height },
        aspectRatio: { ideal: 16 / 9 },
        frameRate: { ideal: spec.frameRate },
        ...(targetDeviceId ? { deviceId: { exact: targetDeviceId } } : { facingMode: 'user' }),
      };

      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: strictHdConstraints,
          audio: HOST_AUDIO_CONSTRAINTS,
        });
      } catch (camErr) {
        const camMsg = camErr instanceof Error ? camErr.message.toLowerCase() : String(camErr).toLowerCase();
        const camName = camErr instanceof DOMException ? camErr.name : '';
        const isPermissionErr =
          camName === 'NotAllowedError' ||
          camName === 'SecurityError' ||
          camMsg.includes('permission') ||
          camMsg.includes('denied') ||
          camMsg.includes('disallowed');
        if (isPermissionErr) {
          throw camErr;
        }
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: idealConstraints,
            audio: HOST_AUDIO_CONSTRAINTS,
          });
        } catch (idealErr) {
          try {
            stream = await navigator.mediaDevices.getUserMedia({
              video: targetDeviceId ? { deviceId: { exact: targetDeviceId } } : true,
              audio: HOST_AUDIO_CONSTRAINTS,
            });
          } catch (relaxedErr) {
            const targetErr = relaxedErr || idealErr;
            const relaxedMsg =
              targetErr instanceof Error ? targetErr.message.toLowerCase() : String(targetErr).toLowerCase();
            const relaxedName = targetErr instanceof DOMException ? targetErr.name : '';
            if (
              relaxedName === 'NotFoundError' ||
              relaxedName === 'DevicesNotFoundError' ||
              relaxedName === 'OverconstrainedError' ||
              relaxedName === 'NotReadableError' ||
              relaxedName === 'TrackStartError' ||
              relaxedMsg.includes('not found') ||
              relaxedMsg.includes('requested device') ||
              relaxedMsg.includes('could not start')
            ) {
              try {
                stream = await navigator.mediaDevices.getUserMedia({ audio: HOST_AUDIO_CONSTRAINTS });
                effectiveMode = 'audio';
                toast.success(t('cameraUnavailableAudioFallback'));
              } catch {
                stream = await navigator.mediaDevices.getUserMedia({
                  video: targetDeviceId ? { deviceId: { exact: targetDeviceId } } : true,
                  audio: false,
                });
                effectiveMode = 'camera';
              }
            } else {
              throw targetErr;
            }
          }
        }
      }
      return { stream, effectiveMode };
    },
    [selectedDeviceId, t, toast]
  );

  const startBroadcast = useCallback(
    async (
      mode: 'camera' | 'screen' | 'whiteboard' | 'audio',
      deviceIdOverride?: string,
      listenFallbackOnFail = false
    ): Promise<boolean> => {
      if (!canEdit) return false;
      if (!navigator.mediaDevices && !listenFallbackOnFail && mode !== 'whiteboard') {
        setDisplayCaptureBlocked(true);
        toast.error(t('mediaPermissionDenied'));
        return false;
      }
      setBusy(true);
      hostStartInFlightRef.current = true;
      setDisplayCaptureBlocked(false);
      setNoFrameAlert(false);
      try {
        await stopBroadcast(false);
        cleanupViewerPeer();

        let stream: MediaStream;
        let effectiveMode: 'camera' | 'screen' | 'audio';
        try {
          const acquired = await acquireCameraOrAudio(mode, cameraQuality, deviceIdOverride);
          stream = acquired.stream;
          effectiveMode = acquired.effectiveMode;
        } catch (acqErr) {
          if (listenFallbackOnFail && mode === 'audio') {
            stream = new MediaStream();
            effectiveMode = 'audio';
          } else if (mode === 'screen') {
            // Mobile browsers / restricted WebViews that block getDisplayMedia automatically launch the live Whiteboard + Pen inside the app
            const wb = await acquireCameraOrAudio('whiteboard', cameraQuality, deviceIdOverride);
            stream = wb.stream;
            effectiveMode = wb.effectiveMode;
            toast.success(
              lang === 'am'
                ? 'ስክሪን ሸር በስልክ ስለተገደበ ነጭ ሰሌዳ + እስክሪብቶ ተከፍቷል።'
                : 'Opened In-App Whiteboard + Pen automatically.'
            );
          } else {
            throw acqErr;
          }
        }

        const primaryTrack = stream.getVideoTracks()[0] ?? stream.getAudioTracks()[0];
        if (primaryTrack) {
          primaryTrack.onended = () => {
            void stopBroadcast(true);
          };
        }

        const vTrack = stream.getVideoTracks()[0];
        if (vTrack) {
          try {
            vTrack.contentHint = effectiveMode === 'screen' ? 'detail' : 'motion';
          } catch {
            // ignore unsupported contentHint
          }
          const st = vTrack.getSettings();
          if (st.deviceId && !deviceIdOverride) {
            setSelectedDeviceId(st.deviceId);
          }
          if (st.width && st.height) {
            const fps = st.frameRate ? Math.round(st.frameRate) : 0;
            setActualVideoDims({ width: st.width, height: st.height, fps });
            setActualResolution(`${st.width}×${st.height}${fps ? ` · ${fps}fps` : ''}`);
          }
        } else {
          setActualVideoDims(null);
          setActualResolution('');
        }

        localStreamRef.current = stream;
        setLocalStream(stream);
        setBroadcastMode(effectiveMode);
        setMicMuted(false);
        setCamOff(effectiveMode === 'audio');
        // Auto-enable Pen Annotation whenever teaching via Screen Share or Whiteboard
        if (effectiveMode === 'screen' || isUstazRole || Boolean(hostKeyRef.current)) {
          setPenEnabled(true);
        }
        void refreshVideoDevices();

        const hostStateRes = await hostPostJson<{
          hostActive: boolean;
          sessionId?: string;
        }>('/api/live/host/state', '/api/live/public/host/state', {
          active: true,
          sessionReset: true,
          mode: effectiveMode,
          quality: cameraQuality,
          hostMicMuted: false,
          hostPubKey: e2eeToolsRef.current.publicKeyJwk ?? null,
        });
        const newSessionId = hostStateRes.sessionId || `ls-${Date.now().toString(36)}`;
        hostSessionIdRef.current = newSessionId;
        hostActiveRef.current = true;
        setHostBroadcasting(true);
        notifyHostBroadcastState(true, newSessionId);
        startHostRelay(stream, newSessionId, effectiveMode);
        if (!hostKeyRef.current) {
          await refresh().catch(() => {});
        }
        return true;
      } catch (err) {
        stopHostRelay();
        cleanupLocalMedia();
        hostActiveRef.current = false;
        hostSessionIdRef.current = '';
        notifyHostBroadcastState(false);
        setHostBroadcasting(false);
        const rawMsg = err instanceof Error ? err.message : String(err);
        const lower = rawMsg.toLowerCase();
        if (
          lower.includes('display-capture') ||
          lower.includes('permissions policy') ||
          lower.includes('disallowed by')
        ) {
          setDisplayCaptureBlocked(true);
          toast.error(t('screenShareBlockedByFrame'));
        } else if (lower.includes('permission') || lower.includes('denied') || lower.includes('notallowed')) {
          setDisplayCaptureBlocked(true);
          toast.error(t('mediaPermissionDenied'));
        } else {
          toast.error(rawMsg);
        }
        return false;
      } finally {
        hostStartInFlightRef.current = false;
        setBusy(false);
      }
    },
    [
      acquireCameraOrAudio,
      cameraQuality,
      canEdit,
      cleanupLocalMedia,
      cleanupViewerPeer,
      hostPostJson,
      isUstazRole,
      lang,
      refresh,
      refreshVideoDevices,
      startHostRelay,
      stopBroadcast,
      stopHostRelay,
      t,
      toast,
    ]
  );

  async function changeCameraQuality(nextQ: CameraQuality) {
    setCameraQuality(nextQ);
    if (!canEdit || !hostBroadcasting) return;
    const stream = localStreamRef.current;
    const vTrack = stream?.getVideoTracks()[0];
    if (vTrack && broadcastMode === 'camera') {
      const spec = CAMERA_QUALITY_SPECS[nextQ];
      try {
        await vTrack.applyConstraints({
          width: { ideal: spec.width },
          height: { ideal: spec.height },
          aspectRatio: { ideal: 16 / 9 },
          frameRate: { ideal: spec.frameRate },
        });
        window.setTimeout(() => syncLocalVideoMetrics(), 350);
      } catch {
        // camera may ignore certain constraints silently
      }
    }
    for (const pc of hostPcsRef.current.values()) {
      applyVideoSenderEncoding(pc, nextQ);
    }
    if (stream && hostSessionIdRef.current) {
      universalHostStateRef.current.cameraQuality = nextQ;
      startHostRelay(stream, hostSessionIdRef.current, broadcastMode);
    }
    void hostPostJson('/api/live/host/state', '/api/live/public/host/state', {
      active: true,
      quality: nextQ,
    }).catch(() => {});
  }

  async function handleSwitchCameraDevice(nextDeviceId: string) {
    setSelectedDeviceId(nextDeviceId);
    if (hostBroadcasting && broadcastMode === 'camera') {
      await startBroadcast('camera', nextDeviceId);
    }
  }

  async function handleRefreshAll() {
    setRefreshing(true);
    try {
      await refresh();
      if (canEdit) {
        await refreshVideoDevices();
        if (hostBroadcasting && broadcastMode !== 'screen' && navigator.mediaDevices) {
          const prevStream = localStreamRef.current;
          const { stream: freshStream, effectiveMode } = await acquireCameraOrAudio(
            broadcastMode,
            cameraQuality
          );
          const freshVideo = freshStream.getVideoTracks()[0] ?? null;
          const freshAudio = freshStream.getAudioTracks()[0] ?? null;
          if (freshAudio) freshAudio.enabled = !micMuted;
          if (freshVideo) {
            freshVideo.enabled = !camOff;
            freshVideo.onended = () => {
              void stopBroadcast(true);
            };
          } else if (freshAudio) {
            freshAudio.onended = () => {
              void stopBroadcast(true);
            };
          }

          for (const pc of hostPcsRef.current.values()) {
            for (const sender of pc.getSenders()) {
              if (sender.track?.kind === 'video' && freshVideo) {
                await sender.replaceTrack(freshVideo).catch(() => {});
              } else if (sender.track?.kind === 'audio' && freshAudio) {
                await sender.replaceTrack(freshAudio).catch(() => {});
              }
            }
          }

          if (prevStream) {
            for (const tr of prevStream.getTracks()) {
              try {
                tr.stop();
              } catch {
                // ignore
              }
            }
          }
          localStreamRef.current = freshStream;
          setLocalStream(freshStream);
          setBroadcastMode(effectiveMode);
          const resetRes = await hostPostJson<{ sessionId?: string }>(
            '/api/live/host/state',
            '/api/live/public/host/state',
            {
              active: true,
              sessionReset: true,
              mode: effectiveMode,
              quality: cameraQuality,
              hostPubKey: e2eeToolsRef.current.publicKeyJwk ?? null,
            }
          ).catch(() => ({ sessionId: hostSessionIdRef.current }));
          const nextSid = resetRes.sessionId || hostSessionIdRef.current;
          hostSessionIdRef.current = nextSid;
          if (nextSid) {
            startHostRelay(freshStream, nextSid, effectiveMode);
          }
          window.setTimeout(() => syncLocalVideoMetrics(), 350);
        }
      } else {
        viewerWaitingSinceRef.current = 0;
        viewerDecryptFailCountRef.current = 0;
        mseFailedRef.current = false;
        stopViewerRelay();
        stopUniversalRelay();
        cleanupViewerPeer();
      }
      toast.success(t('streamRefreshedNotice'));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setRefreshing(false);
    }
  }

  function toggleMic() {
    const stream = localStreamRef.current;
    if (!stream) return;
    const nextMuted = !micMuted;
    for (const track of stream.getAudioTracks()) {
      track.enabled = !nextMuted;
    }
    setMicMuted(nextMuted);
    if (hostBroadcasting) {
      void hostPostJson('/api/live/host/state', '/api/live/public/host/state', {
        active: true,
        hostMicMuted: nextMuted,
      }).catch(() => {});
    }
  }

  function toggleCam() {
    const stream = localStreamRef.current;
    if (!stream) return;
    const nextOff = !camOff;
    for (const track of stream.getVideoTracks()) {
      track.enabled = !nextOff;
    }
    setCamOff(nextOff);
  }

  async function handleCommitStroke(stroke: LiveAnnotationStroke) {
    setAnnotations((prev) => [...prev, stroke]);
    try {
      const res = await hostPostJson<{ annotations: LiveAnnotationStroke[]; revision: number }>(
        '/api/live/annotations',
        '/api/live/public/annotations',
        { action: 'add', stroke }
      );
      lastAnnRevRef.current = res.revision;
      setAnnotations(res.annotations);
    } catch {
      // keep optimistic stroke
    }
  }

  async function handleAnnotationAction(action: 'undo' | 'clear') {
    try {
      const res = await hostPostJson<{ annotations: LiveAnnotationStroke[]; revision: number }>(
        '/api/live/annotations',
        '/api/live/public/annotations',
        { action }
      );
      lastAnnRevRef.current = res.revision;
      setAnnotations(res.annotations);
    } catch {
      // ignore
    }
  }

  async function handleCreatePoll(e: React.FormEvent) {
    e.preventDefault();
    if (!canEdit) return;
    const q = pollQuestion.trim();
    const opts = pollOptions.map((o) => o.trim()).filter(Boolean);
    if (!q || opts.length < 2) return;
    setPollBusy(true);
    try {
      const res = await apiFetch<{ activePoll: LivePollData | null }>('/api/live/poll-manage', {
        method: 'POST',
        role: activeRole,
        body: JSON.stringify({ action: 'create', question: q, options: opts }),
      });
      setActivePoll(res.activePoll);
      setPollQuestion('');
      setPollOptions(['', '']);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setPollBusy(false);
    }
  }

  async function handleManagePoll(action: 'close' | 'reopen' | 'clear') {
    if (!canEdit) return;
    setPollBusy(true);
    try {
      const res = await apiFetch<{ activePoll: LivePollData | null }>('/api/live/poll-manage', {
        method: 'POST',
        role: activeRole,
        body: JSON.stringify({ action }),
      });
      setActivePoll(res.activePoll);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setPollBusy(false);
    }
  }

  async function handleVotePoll(optionId: string) {
    setPollBusy(true);
    try {
      const res = await apiFetch<{ activePoll: LivePollData | null }>('/api/live/poll-vote', {
        method: 'POST',
        role: activeRole,
        body: JSON.stringify({ optionId }),
      });
      setActivePoll(res.activePoll);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setPollBusy(false);
    }
  }

  async function handleToggleCaptions(nextEnabled: boolean, overrideLang?: CaptionLangOption) {
    if (!canEdit || !hostBroadcasting) return;
    const targetLang = overrideLang ?? captionLangRef.current;
    setCaptionsEnabled(nextEnabled);
    if (!nextEnabled) {
      setCaptionBrowserFallback(false);
      hostWsRef.current?.send({ type: 'caption-control', active: false, language: targetLang });
      try {
        const res = await apiFetch<{ captions: LiveWsCaptionState }>('/api/live/captions', {
          method: 'POST',
          role: activeRole,
          body: JSON.stringify({ action: 'stop', language: targetLang }),
        });
        if (res.captions) setCaptionState(res.captions);
      } catch {
        // ignore
      }
      return;
    }

    try {
      const res = await apiFetch<{
        ok: boolean;
        captions: LiveWsCaptionState;
        hasGeminiKey?: boolean;
      }>('/api/live/captions', {
        method: 'POST',
        role: activeRole,
        body: JSON.stringify({ action: 'start', language: targetLang }),
      });
      if (res.captions) setCaptionState(res.captions);
      if (res.hasGeminiKey === false) {
        if (getSpeechRecognitionCtor()) {
          setCaptionBrowserFallback(true);
          hostWsRef.current?.send({
            type: 'caption-control',
            active: true,
            language: targetLang,
            mode: 'browser',
          });
        } else {
          setCaptionsEnabled(false);
          setCaptionBrowserFallback(false);
          await apiFetch('/api/live/captions', {
            method: 'POST',
            role: activeRole,
            body: JSON.stringify({ action: 'stop' }),
          }).catch(() => {});
          toast.error(t('captionErrorNotice'));
        }
      } else {
        setCaptionBrowserFallback(false);
        hostWsRef.current?.send({
          type: 'caption-control',
          active: true,
          language: targetLang,
          mode: 'gemini',
        });
      }
    } catch (err) {
      setCaptionsEnabled(false);
      toast.error(err instanceof Error ? err.message : t('captionErrorNotice'));
    }
  }

  async function handleCaptionLangChange(nextLang: CaptionLangOption) {
    setCaptionLang(nextLang);
    captionLangRef.current = nextLang;
    if (hostBroadcasting && captionsEnabledRef.current) {
      await handleToggleCaptions(true, nextLang);
    }
  }

  async function handleClearCaptions() {
    if (!canEdit) return;
    try {
      const res = await apiFetch<{ captions: LiveWsCaptionState }>('/api/live/captions', {
        method: 'POST',
        role: activeRole,
        body: JSON.stringify({ action: 'clear' }),
      });
      if (res.captions) setCaptionState(res.captions);
    } catch {
      // ignore
    }
  }

  async function handleCopyTranscript() {
    const text = captionState.entries.map((e) => e.text).join('\n');
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCaptions(true);
      window.setTimeout(() => setCopiedCaptions(false), 1800);
    } catch {
      // ignore
    }
  }

  function handleDownloadTranscript() {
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
  }

  async function handleToggleMuteViewer(payload: { userId?: string; muted: boolean; all?: boolean }) {
    if (!canEdit) return;
    try {
      const res = await apiFetch<{
        muteAllViewers: boolean;
        allowAllStage?: boolean;
        viewers: LiveViewerEntry[];
        viewerCount: number;
      }>('/api/live/viewer-mute', {
        method: 'POST',
        role: activeRole,
        body: JSON.stringify(payload),
      });
      setMuteAllViewers(res.muteAllViewers);
      if (typeof res.allowAllStage === 'boolean') setAllowAllStage(res.allowAllStage);
      setViewers(res.viewers);
      setViewerCount(res.viewerCount);
      if (payload.muted) {
        if (payload.all) {
          cleanupAllHostStagePeers();
        } else if (payload.userId) {
          for (const [peerId, entry] of [...hostStagePcsRef.current.entries()]) {
            if (entry.userId === payload.userId) cleanupHostStagePeer(peerId);
          }
        }
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }

  const unlockStageAudioContext = useCallback(() => {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    try {
      if (!stageAudioCtxRef.current || stageAudioCtxRef.current.state === 'closed') {
        stageAudioCtxRef.current = new AudioCtx();
      }
      if (stageAudioCtxRef.current.state === 'suspended') {
        void stageAudioCtxRef.current.resume().catch(() => {});
      }
    } catch {
      // ignore AudioContext restriction
    }
  }, []);

  const registerFollowerAudioEl = useCallback((peerId: string, el: HTMLAudioElement | null) => {
    if (el) {
      followerAudioElsRef.current.set(peerId, el);
    } else {
      followerAudioElsRef.current.delete(peerId);
    }
  }, []);

  const handleFollowerBlockedChange = useCallback((peerId: string, blocked: boolean) => {
    followerBlockedMapRef.current.set(peerId, blocked);
    setFollowerAudioBlocked([...followerBlockedMapRef.current.values()].some(Boolean));
  }, []);

  async function handleToggleViewerStage(payload: { userId?: string; allowed: boolean; all?: boolean }) {
    if (!canEdit) return;
    unlockStageAudioContext();
    try {
      if (payload.allowed && !hostBroadcasting) {
        await startBroadcast('audio', undefined, true);
      }
      const res = await apiFetch<{
        muteAllViewers: boolean;
        allowAllStage: boolean;
        viewers: LiveViewerEntry[];
        viewerCount: number;
      }>('/api/live/viewer-stage', {
        method: 'POST',
        role: activeRole,
        body: JSON.stringify(payload),
      });
      setMuteAllViewers(res.muteAllViewers);
      setAllowAllStage(res.allowAllStage);
      setViewers(res.viewers);
      setViewerCount(res.viewerCount);
      if (!payload.allowed) {
        if (payload.all) {
          cleanupAllHostStagePeers();
        } else if (payload.userId) {
          for (const [peerId, entry] of [...hostStagePcsRef.current.entries()]) {
            if (entry.userId === payload.userId) cleanupHostStagePeer(peerId);
          }
        }
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }

  function handleUnmuteFollowersAudio() {
    unlockStageAudioContext();
    for (const el of followerAudioElsRef.current.values()) {
      el.muted = false;
      el.volume = 1;
      el.play().catch(() => {});
    }
    followerBlockedMapRef.current.clear();
    setFollowerAudioBlocked(false);
  }

  const startViewerStage = useCallback(async () => {
    if (canEdit || !isLive || !hostActive || resolvedEmbed.src) return;
    if (viewerStageStartingRef.current || viewerStagePcRef.current) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      setViewerStageError(t('mediaPermissionDenied'));
      setViewerStageNeedsTap(true);
      return;
    }
    viewerStageStartingRef.current = true;
    setViewerStageBusy(true);
    setViewerStagePaused(false);
    setViewerStageNoticeOff(false);
    setViewerStageError('');
    try {
      const audioConstraints: MediaTrackConstraints = {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      };
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            width: { ideal: 1280 },
            height: { ideal: 720 },
            aspectRatio: { ideal: 16 / 9 },
            frameRate: { ideal: 30 },
            facingMode: 'user',
          },
          audio: audioConstraints,
        });
      } catch (camErr) {
        const name = camErr instanceof DOMException ? camErr.name : '';
        const msg = camErr instanceof Error ? camErr.message.toLowerCase() : '';
        if (
          name === 'NotAllowedError' ||
          name === 'SecurityError' ||
          msg.includes('permission') ||
          msg.includes('denied') ||
          msg.includes('disallowed')
        ) {
          throw camErr;
        }
        stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
      }

      const primary = stream.getVideoTracks()[0] ?? stream.getAudioTracks()[0];
      if (primary) {
        primary.onended = () => {
          stopViewerStage(true);
        };
      }

      viewerStageStreamRef.current = stream;
      setViewerStageStream(stream);
      setViewerStageMicMuted(false);
      setViewerStageCamOff(stream.getVideoTracks().length === 0);
      setViewerStageNeedsTap(false);
      setViewerStageActive(true);

      const pc = new RTCPeerConnection({
        iceServers: iceServersRef.current,
        iceCandidatePoolSize: 4,
      });
      viewerStagePcRef.current = pc;
      viewerStagePendingIceRef.current = [];

      for (const track of stream.getTracks()) {
        pc.addTrack(track, stream);
      }
      preferHighResVideoCodecs(pc);
      applyVideoSenderEncoding(pc, 'hd');

      const sendStageSig = async (type: 'stage-offer' | 'stage-ice', rawPayload: unknown) => {
        const { publicKeyJwk: curPub, encryptSignalForPeer: enc } = e2eeToolsRef.current;
        const hostPub = hostPubKeyRef.current;
        const payload = hostPub
          ? await enc(rawPayload, hostPub).catch(() => rawPayload)
          : rawPayload;
        await apiFetch('/api/live/signal', {
          method: 'POST',
          role: activeRole,
          body: JSON.stringify({
            fromId: viewerIdRef.current,
            toId: 'host',
            type,
            payload,
            fromPubKey: curPub,
          }),
        });
      };

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          void sendStageSig('stage-ice', ev.candidate.toJSON()).catch(() => {});
        }
      };

      const onStageDisconnect = () => {
        if (
          pc.connectionState === 'failed' ||
          pc.connectionState === 'closed' ||
          pc.iceConnectionState === 'failed' ||
          pc.iceConnectionState === 'closed'
        ) {
          if (viewerStagePcRef.current === pc) {
            stopViewerStage(false);
          }
        }
      };
      pc.onconnectionstatechange = onStageDisconnect;
      pc.oniceconnectionstatechange = onStageDisconnect;

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await sendStageSig('stage-offer', pc.localDescription ?? offer);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      stopViewerStage(false);
      setViewerStageError(
        msg.toLowerCase().includes('permission') ||
          msg.toLowerCase().includes('denied') ||
          msg.toLowerCase().includes('disallowed') ||
          (err instanceof DOMException && err.name === 'NotAllowedError')
          ? t('mediaPermissionDenied')
          : msg
      );
      setViewerStageNeedsTap(true);
    } finally {
      viewerStageStartingRef.current = false;
      setViewerStageBusy(false);
    }
  }, [activeRole, canEdit, hostActive, isLive, resolvedEmbed.src, stopViewerStage, t]);

  function toggleViewerStageMic() {
    const st = viewerStageStreamRef.current;
    if (!st) return;
    const nextMuted = !viewerStageMicMuted;
    for (const tr of st.getAudioTracks()) {
      tr.enabled = !nextMuted;
    }
    setViewerStageMicMuted(nextMuted);
  }

  function toggleViewerStageCam() {
    const st = viewerStageStreamRef.current;
    if (!st) return;
    const nextOff = !viewerStageCamOff;
    for (const tr of st.getVideoTracks()) {
      tr.enabled = !nextOff;
    }
    setViewerStageCamOff(nextOff);
  }

  function handleDeleteRecording(id: string) {
    setRecordings((prev) => {
      const target = prev.find((r) => r.id === id);
      if (target) URL.revokeObjectURL(target.url);
      return prev.filter((r) => r.id !== id);
    });
  }

  // Live WebRTC connection speed (bitrate) monitor
  useEffect(() => {
    if (!hostBroadcasting && !(hostActive && viewerPcRef.current)) {
      lastStatsRef.current = null;
      setLiveSpeedKbps(null);
      return;
    }
    const timer = window.setInterval(() => {
      const pcs = hostBroadcasting
        ? [...hostPcsRef.current.values()]
        : viewerPcRef.current
          ? [viewerPcRef.current]
          : [];
      if (pcs.length === 0) {
        setLiveSpeedKbps(null);
        return;
      }
      void Promise.all(pcs.map((pc) => pc.getStats().catch(() => null))).then((statsList) => {
        let totalBytes = 0;
        for (const stats of statsList) {
          if (!stats) continue;
          stats.forEach((report) => {
            if (hostBroadcasting && report.type === 'outbound-rtp' && typeof report.bytesSent === 'number') {
              totalBytes += report.bytesSent;
            } else if (
              !hostBroadcasting &&
              report.type === 'inbound-rtp' &&
              typeof report.bytesReceived === 'number'
            ) {
              totalBytes += report.bytesReceived;
            }
          });
        }
        const now = Date.now();
        const prev = lastStatsRef.current;
        if (prev && totalBytes >= prev.bytes && now > prev.ts) {
          const kbps = Math.round(((totalBytes - prev.bytes) * 8) / (now - prev.ts));
          setLiveSpeedKbps(kbps);
        }
        lastStatsRef.current = { ts: now, bytes: totalBytes };
      });
    }, 2000);
    return () => window.clearInterval(timer);
  }, [hostActive, hostBroadcasting]);

  // Host real-time microphone activity meter
  useEffect(() => {
    if (!hostBroadcasting || !localStream || localStream.getAudioTracks().length === 0) {
      setMicLevel(0);
      return;
    }
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    let ctx: AudioContext | null = null;
    let timer = 0;
    try {
      ctx = new AudioCtx();
      const source = ctx.createMediaStreamSource(localStream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const dataArray = new Uint8Array(analyser.frequencyBinCount);
      timer = window.setInterval(() => {
        analyser.getByteTimeDomainData(dataArray);
        let sum = 0;
        for (let i = 0; i < dataArray.length; i++) {
          const v = (dataArray[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / dataArray.length);
        setMicLevel(Math.min(100, Math.round(rms * 350)));
      }, 140);
    } catch {
      // ignore AudioContext restriction
    }
    return () => {
      if (timer) window.clearInterval(timer);
      if (ctx) {
        void ctx.close().catch(() => {});
      }
      setMicLevel(0);
    };
  }, [hostBroadcasting, localStream]);

  // Keep cross-tab broadcast echo guard heartbeat fresh while host is live
  useEffect(() => {
    if (!hostBroadcasting) {
      notifyHostBroadcastState(false);
      return;
    }
    notifyHostBroadcastState(true, hostSessionIdRef.current);
    const timer = window.setInterval(() => {
      notifyHostBroadcastState(true, hostSessionIdRef.current);
    }, 2000);
    return () => {
      window.clearInterval(timer);
      notifyHostBroadcastState(false);
    };
  }, [hostBroadcasting]);

  // Attach host local preview stream reliably across offline->live transitions & monitor actual video frame dimensions
  useEffect(() => {
    const el = localVideoRef.current;
    if (el && localStream) {
      el.defaultMuted = true;
      el.muted = true;
      el.volume = 0;
      if (el.srcObject !== localStream) {
        el.srcObject = localStream;
      }
      el.play().catch(() => {});
      syncLocalVideoMetrics();
    }
    if (!hostBroadcasting || broadcastMode !== 'camera' || camOff) {
      setNoFrameAlert(false);
      return;
    }
    const timer = window.setInterval(() => {
      syncLocalVideoMetrics();
      const v = localVideoRef.current;
      if (v && v.videoWidth === 0) {
        setNoFrameAlert(true);
      }
    }, 1800);
    return () => window.clearInterval(timer);
  }, [broadcastMode, camOff, hostBroadcasting, isLive, localStream, syncLocalVideoMetrics]);

  // Fetch server ICE (STUN/TURN) configuration once
  useEffect(() => {
    let cancelled = false;
    apiFetch<{ iceServers: RTCIceServer[] }>('/api/live/ice-config', { role: activeRole })
      .then((res) => {
        if (!cancelled && Array.isArray(res.iceServers) && res.iceServers.length > 0) {
          iceServersRef.current = res.iceServers;
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeRole]);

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
            // ignore unsupported playbackRate on live MediaStream
          }
          el.play()
            .then(() => {
              setNeedsUnmute(false);
            })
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
            .then(() => {
              setNeedsUnmute(false);
            })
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

  // Enforce echo guard mute/unmute dynamically if host opens or closes studio in same browser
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
      if (el) {
        syncRemoteVideoAttachment(el);
      }
    },
    [syncRemoteVideoAttachment]
  );

  // Attach viewer remote stream (WebRTC or MSE Relay fallback) reliably across mount/track updates
  useEffect(() => {
    syncRemoteVideoAttachment(remoteVideoRef.current);
  }, [hostActive, remoteTrackVersion, syncRemoteVideoAttachment]);

  useEffect(() => {
    const el = remoteVideoRef.current;
    if (el && (remoteStream || relayUrl)) {
      try {
        el.playbackRate = playbackSpeed;
      } catch {
        // ignore unsupported playback rate
      }
    }
  }, [playbackSpeed, relayUrl, remoteStream]);

  // Viewer stage self-preview attachment & real-time microphone activity meter
  useEffect(() => {
    const el = viewerStageVideoRef.current;
    if (el && viewerStageStream) {
      if (el.srcObject !== viewerStageStream) {
        el.srcObject = viewerStageStream;
      }
      el.muted = true;
      el.play().catch(() => {});
    }
    if (!viewerStageActive || !viewerStageStream || viewerStageStream.getAudioTracks().length === 0) {
      setViewerStageMicLevel(0);
      return;
    }
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    let ctx: AudioContext | null = null;
    let timer = 0;
    try {
      ctx = new AudioCtx();
      const source = ctx.createMediaStreamSource(viewerStageStream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const dataArray = new Uint8Array(analyser.frequencyBinCount);
      timer = window.setInterval(() => {
        analyser.getByteTimeDomainData(dataArray);
        let sum = 0;
        for (let i = 0; i < dataArray.length; i++) {
          const v = (dataArray[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / dataArray.length);
        setViewerStageMicLevel(Math.min(100, Math.round(rms * 350)));
      }, 140);
    } catch {
      // ignore
    }
    return () => {
      if (timer) window.clearInterval(timer);
      if (ctx) {
        void ctx.close().catch(() => {});
      }
      setViewerStageMicLevel(0);
    };
  }, [viewerStageActive, viewerStageStream]);

  // Sync host E2EE public key whenever ready while broadcasting
  useEffect(() => {
    if (!canEdit || !hostBroadcasting || !publicKeyJwk) return;
    void hostPostJson('/api/live/host/state', '/api/live/public/host/state', {
      active: true,
      hostPubKey: publicKeyJwk,
    }).catch(() => {});
  }, [canEdit, hostBroadcasting, hostPostJson, publicKeyJwk]);

  // Auto-start or auto-stop follower Audio+Video stage when Admin toggles ON/OFF (never triggers in stealth mode)
  useEffect(() => {
    const wasAllowed = prevViewerStageAllowedRef.current;
    prevViewerStageAllowedRef.current = viewerStageAllowed;
    if (!wasAllowed && viewerStageAllowed) {
      setViewerStagePaused(false);
      setViewerStageNoticeOff(false);
      setViewerStageNeedsTap(false);
      setViewerStageError('');
    }
    if (
      canEdit ||
      stealthActive ||
      !effectiveIsLive ||
      !hostActive ||
      hostBroadcasting ||
      resolvedEmbed.src ||
      !viewerStageAllowed
    ) {
      if (wasAllowed && !viewerStageAllowed && hostActive) {
        setViewerStageNoticeOff(true);
      }
      stopViewerStage(false);
      return;
    }
    if (
      e2eeReady &&
      !viewerStagePaused &&
      !viewerStageActive &&
      !viewerStageNeedsTap &&
      !viewerStageStartingRef.current
    ) {
      void startViewerStage();
    }
  }, [
    canEdit,
    e2eeReady,
    effectiveIsLive,
    hostActive,
    hostBroadcasting,
    resolvedEmbed.src,
    startViewerStage,
    stealthActive,
    stopViewerStage,
    viewerStageActive,
    viewerStageAllowed,
    viewerStageNeedsTap,
    viewerStagePaused,
  ]);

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

  // Cleanup on page unmount
  useEffect(() => {
    return () => {
      notifyHostBroadcastState(false);
      const token = getStoredToken();
      if (hostActiveRef.current) {
        if (hostKeyRef.current && !token) {
          void fetch('/api/live/public/host/state', {
            method: 'POST',
            keepalive: true,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              active: false,
              roomId: effectiveRoomRef.current,
              hostKey: hostKeyRef.current,
            }),
          }).catch(() => {});
        } else if (token) {
          void fetch('/api/live/host/state', {
            method: 'POST',
            keepalive: true,
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
              'x-active-role': activeRole,
            },
            body: JSON.stringify({ active: false, roomId: effectiveRoomRef.current }),
          }).catch(() => {});
        }
      }
      if (viewerJoinedRef.current && token && !stealthActiveRef.current) {
        void fetch('/api/live/signal', {
          method: 'POST',
          keepalive: true,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
            'x-active-role': activeRole,
          },
          body: JSON.stringify({
            fromId: viewerIdRef.current,
            toId: 'host',
            roomId: effectiveRoomRef.current,
            type: 'viewer-leave',
          }),
        }).catch(() => {});
      }
      stopRecording();
      stopHostRelay();
      stopViewerRelay();
      stopUniversalRelay();
      for (const clip of recordingsRef.current) {
        try {
          URL.revokeObjectURL(clip.url);
        } catch {
          // ignore
        }
      }
      cleanupHostPeers();
      cleanupLocalMedia();
      cleanupViewerPeer();
    };
  }, [
    activeRole,
    cleanupHostPeers,
    cleanupLocalMedia,
    cleanupViewerPeer,
    stopHostRelay,
    stopRecording,
    stopUniversalRelay,
    stopViewerRelay,
  ]);

  // Fast offline/embed sync so waiting viewers & admins receive live stream start and live polls immediately
  useEffect(() => {
    if (hostBroadcasting || (effectiveIsLive && !resolvedEmbed.src)) return;
    if (hostKeyRef.current && !getStoredToken()) return;
    let cancelled = false;
    const pollSync = () => {
      const qs = new URLSearchParams({
        peerId: viewerIdRef.current,
        roomId: effectiveRoomRef.current,
      });
      if (stealthActiveRef.current) qs.set('stealth', '1');
      apiFetch<LivePollResponse>(`/api/live/poll?${qs.toString()}`, {
        role: activeRole,
      })
        .then((res) => {
          if (cancelled) return;
          if (res.activePoll !== undefined) setActivePoll(res.activePoll);
          if (res.captions) setCaptionState(res.captions);
          if (res.hostActive) {
            setHostActive(true);
          }
          if (res.hostActive && !isLive && effectiveRoomRef.current === 'main') {
            void refresh();
          }
        })
        .catch(() => {});
    };

    const wsClient = new LiveSocketClient({
      peerId: viewerIdRef.current,
      token: getStoredToken(),
      role: activeRole,
      roomId: effectiveRoomId,
      stealth: stealthActive,
      onMessage: (msg) => {
        if (cancelled) return;
        if (msg.type === 'poll-state') {
          setActivePoll(msg.activePoll);
        } else if (msg.type === 'caption-state') {
          setCaptionState(msg.captions);
        } else if (msg.type === 'host-state' && msg.hostActive) {
          setHostActive(true);
          if (!isLive && effectiveRoomRef.current === 'main') {
            void refresh();
          }
        }
      },
    });

    pollSync();
    const timer = window.setInterval(() => {
      if (!isLive && effectiveRoomRef.current === 'main') {
        apiFetch<{ liveStream: LiveStreamConfig }>('/api/live-stream', { role: activeRole })
          .then((res) => {
            if (!cancelled && res.liveStream?.is_live) {
              void refresh();
            }
          })
          .catch(() => {});
      }
      if (!wsClient.isOpen()) {
        pollSync();
      }
    }, 1500);
    return () => {
      cancelled = true;
      wsClient.close();
      window.clearInterval(timer);
    };
  }, [activeRole, effectiveIsLive, effectiveRoomId, hostBroadcasting, isLive, refresh, resolvedEmbed.src, stealthActive]);

  // Host WebRTC signaling WebSocket + HTTP fallback polling loop
  useEffect(() => {
    if (!hostBroadcasting || !canEdit) return;
    let cancelled = false;

    const sendHostSignal = async (
      toId: string,
      type: 'offer' | 'ice' | 'stage-answer' | 'stage-ice',
      rawPayload: unknown
    ) => {
      const { publicKeyJwk: curPub, encryptSignalForPeer: enc } = e2eeToolsRef.current;
      const peerPub = viewerPubKeysRef.current.get(toId);
      const payload = peerPub
        ? await enc(rawPayload, peerPub).catch(() => rawPayload)
        : rawPayload;
      const ws = hostWsRef.current;
      if (
        ws &&
        ws.isOpen() &&
        ws.send({
          type: 'signal',
          toId,
          roomId: effectiveRoomRef.current,
          signalType: type,
          payload,
          fromPubKey: curPub ?? null,
        })
      ) {
        return;
      }
      await hostPostJson('/api/live/signal', '/api/live/public/signal', {
        fromId: 'host',
        toId,
        type,
        payload,
        fromPubKey: curPub ?? null,
      });
    };

    const handleHostSignal = async (sig: LiveSignalMsg) => {
      if (sig.fromPubKey) {
        viewerPubKeysRef.current.set(sig.fromId, sig.fromPubKey);
      } else if (sig.type === 'viewer-join') {
        viewerPubKeysRef.current.delete(sig.fromId);
      }

      if (sig.type === 'viewer-join') {
        const stream = localStreamRef.current;
        if (!stream) return;
        const activeTracks = stream.getTracks().filter((tr) => tr.readyState !== 'ended');
        if (activeTracks.length === 0) return;

        const oldPc = hostPcsRef.current.get(sig.fromId);
        if (oldPc) {
          try {
            oldPc.close();
          } catch {
            // ignore
          }
        }
        hostPendingIceRef.current.delete(sig.fromId);

        const pc = new RTCPeerConnection({
          iceServers: iceServersRef.current,
          iceCandidatePoolSize: 4,
        });
        hostPcsRef.current.set(sig.fromId, pc);

        for (const track of activeTracks) {
          pc.addTrack(track, stream);
        }
        preferHighResVideoCodecs(pc);
        applyVideoSenderEncoding(pc, universalHostStateRef.current.cameraQuality);

        pc.onicecandidate = (ev) => {
          if (ev.candidate) {
            void sendHostSignal(sig.fromId, 'ice', ev.candidate.toJSON()).catch(() => {});
          }
        };

        const handleDisconnect = () => {
          if (pc.iceConnectionState === 'connected' || pc.connectionState === 'connected') {
            applyVideoSenderEncoding(pc, universalHostStateRef.current.cameraQuality);
          }
          if (
            pc.connectionState === 'failed' ||
            pc.connectionState === 'closed' ||
            pc.iceConnectionState === 'failed' ||
            pc.iceConnectionState === 'closed'
          ) {
            try {
              pc.close();
            } catch {
              // ignore
            }
            if (hostPcsRef.current.get(sig.fromId) === pc) {
              hostPcsRef.current.delete(sig.fromId);
              hostPendingIceRef.current.delete(sig.fromId);
            }
          }
        };
        pc.onconnectionstatechange = handleDisconnect;
        pc.oniceconnectionstatechange = handleDisconnect;

        const offer = await pc.createOffer();
        const targetKbps = Math.round(
          CAMERA_QUALITY_SPECS[universalHostStateRef.current.cameraQuality].webrtcBitrate / 1000
        );
        const tunedOffer: RTCSessionDescriptionInit = {
          type: offer.type,
          sdp: boostSdpVideoBandwidth(offer.sdp, targetKbps),
        };
        await pc.setLocalDescription(tunedOffer);
        applyVideoSenderEncoding(pc, universalHostStateRef.current.cameraQuality);
        await sendHostSignal(sig.fromId, 'offer', pc.localDescription ?? tunedOffer);
      } else if (sig.type === 'answer' && sig.payload) {
        const pc = hostPcsRef.current.get(sig.fromId);
        const answerPayload = await e2eeToolsRef.current.decryptSignalFromPeer<RTCSessionDescriptionInit>(
          sig.payload
        );
        if (!answerPayload) {
          viewerPubKeysRef.current.delete(sig.fromId);
          if (pc) {
            try {
              pc.close();
            } catch {
              // ignore
            }
            hostPcsRef.current.delete(sig.fromId);
            hostPendingIceRef.current.delete(sig.fromId);
          }
          return;
        }
        if (pc) {
          await pc.setRemoteDescription(new RTCSessionDescription(answerPayload));
          applyVideoSenderEncoding(pc, universalHostStateRef.current.cameraQuality);
          const queued = hostPendingIceRef.current.get(sig.fromId) ?? [];
          hostPendingIceRef.current.delete(sig.fromId);
          for (const cand of queued) {
            await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
          }
        }
      } else if (sig.type === 'ice' && sig.payload) {
        const pc = hostPcsRef.current.get(sig.fromId);
        const cand = await e2eeToolsRef.current.decryptSignalFromPeer<RTCIceCandidateInit>(sig.payload);
        if (!cand) return;
        if (pc?.remoteDescription) {
          await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
        } else {
          const list = hostPendingIceRef.current.get(sig.fromId) ?? [];
          list.push(cand);
          hostPendingIceRef.current.set(sig.fromId, list);
        }
      } else if (sig.type === 'stage-offer' && sig.payload) {
        const offerPayload = await e2eeToolsRef.current.decryptSignalFromPeer<RTCSessionDescriptionInit>(
          sig.payload
        );
        if (!offerPayload) return;

        cleanupHostStagePeer(sig.fromId);

        const stagePc = new RTCPeerConnection({
          iceServers: iceServersRef.current,
          iceCandidatePoolSize: 4,
        });
        const userId = sig.fromUserId || sig.fromId;
        hostStagePcsRef.current.set(sig.fromId, {
          pc: stagePc,
          userId,
          name: sig.fromName,
        });

        const stageStream = hostStageStreamsRef.current.get(sig.fromId) ?? new MediaStream();
        hostStageStreamsRef.current.set(sig.fromId, stageStream);

        const refreshFollowerTracks = () => {
          for (const r of stagePc.getReceivers()) {
            const tr = r.track;
            if (tr && tr.readyState !== 'ended' && !stageStream.getTracks().some((t) => t.id === tr.id)) {
              stageStream.addTrack(tr);
            }
          }
          const activeTracks = stageStream.getTracks().filter((tr) => tr.readyState !== 'ended');
          if (activeTracks.length > 0) {
            const hasVideo = activeTracks.some((tr) => tr.kind === 'video');
            const hasAudio = activeTracks.some((tr) => tr.kind === 'audio');
            setFollowerStreams((prev) => [
              ...prev.filter((item) => item.peerId !== sig.fromId),
              {
                peerId: sig.fromId,
                userId,
                name: sig.fromName,
                stream: stageStream,
                hasVideo,
                hasAudio,
                trackVersion: Date.now() + activeTracks.length,
              },
            ]);
          }
        };

        stagePc.ontrack = (ev) => {
          const incoming = ev.streams?.[0]?.getTracks() ?? [ev.track];
          for (const tr of incoming) {
            if (tr.readyState !== 'ended' && !stageStream.getTracks().some((t) => t.id === tr.id)) {
              stageStream.addTrack(tr);
            }
          }
          ev.track.onunmute = refreshFollowerTracks;
          ev.track.onended = refreshFollowerTracks;
          refreshFollowerTracks();
        };

        stagePc.onicecandidate = (ev) => {
          if (ev.candidate) {
            void sendHostSignal(sig.fromId, 'stage-ice', ev.candidate.toJSON()).catch(() => {});
          }
        };

        const handleStageDisconnect = () => {
          if (
            stagePc.connectionState === 'failed' ||
            stagePc.connectionState === 'closed' ||
            stagePc.iceConnectionState === 'failed' ||
            stagePc.iceConnectionState === 'closed'
          ) {
            if (hostStagePcsRef.current.get(sig.fromId)?.pc === stagePc) {
              cleanupHostStagePeer(sig.fromId);
            }
          }
        };
        stagePc.onconnectionstatechange = handleStageDisconnect;
        stagePc.oniceconnectionstatechange = handleStageDisconnect;

        await stagePc.setRemoteDescription(new RTCSessionDescription(offerPayload));
        const queued = hostStagePendingIceRef.current.get(sig.fromId) ?? [];
        hostStagePendingIceRef.current.delete(sig.fromId);
        for (const cand of queued) {
          await stagePc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
        }
        const stageAnswer = await stagePc.createAnswer();
        await stagePc.setLocalDescription(stageAnswer);
        await sendHostSignal(sig.fromId, 'stage-answer', stagePc.localDescription ?? stageAnswer);
      } else if (sig.type === 'stage-ice' && sig.payload) {
        const entry = hostStagePcsRef.current.get(sig.fromId);
        const cand = await e2eeToolsRef.current.decryptSignalFromPeer<RTCIceCandidateInit>(sig.payload);
        if (!cand) return;
        if (entry?.pc.remoteDescription) {
          await entry.pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
        } else {
          const list = hostStagePendingIceRef.current.get(sig.fromId) ?? [];
          list.push(cand);
          hostStagePendingIceRef.current.set(sig.fromId, list);
        }
      } else if (sig.type === 'viewer-leave') {
        const pc = hostPcsRef.current.get(sig.fromId);
        if (pc) {
          try {
            pc.close();
          } catch {
            // ignore
          }
          hostPcsRef.current.delete(sig.fromId);
        }
        hostPendingIceRef.current.delete(sig.fromId);
        viewerPubKeysRef.current.delete(sig.fromId);
        cleanupHostStagePeer(sig.fromId);
      }
    };

    const tick = async () => {
      if (hostStartInFlightRef.current) return;
      try {
        let res: LivePollResponse;
        if (hostKeyRef.current && !getStoredToken()) {
          const qs = new URLSearchParams({
            peerId: 'host',
            roomId: effectiveRoomRef.current,
            hostKey: hostKeyRef.current,
          });
          const resp = await fetch(`/api/live/public/poll?${qs.toString()}`);
          if (!resp.ok) return;
          res = (await resp.json()) as LivePollResponse;
        } else {
          res = await apiFetch<LivePollResponse>(
            `/api/live/poll?peerId=host&roomId=${encodeURIComponent(effectiveRoomRef.current)}`,
            { role: activeRole }
          );
        }
        if (cancelled || hostStartInFlightRef.current) return;

        const serverLostBroadcast =
          hostActiveRef.current &&
          Boolean(localStreamRef.current) &&
          (hostResyncNeededRef.current ||
            !res.hostActive ||
            (Boolean(hostSessionIdRef.current) &&
              Boolean(res.sessionId) &&
              res.sessionId !== hostSessionIdRef.current));
        if (
          serverLostBroadcast &&
          !hostResyncInFlightRef.current &&
          Date.now() - lastHostResyncAtRef.current > 2000
        ) {
          hostResyncInFlightRef.current = true;
          lastHostResyncAtRef.current = Date.now();
          hostResyncNeededRef.current = false;
          try {
            const stream = localStreamRef.current!;
            const st = universalHostStateRef.current;
            const resync = await hostPostJson<{ hostActive: boolean; sessionId?: string }>(
              '/api/live/host/state',
              '/api/live/public/host/state',
              {
                active: true,
                sessionReset: true,
                mode: st.broadcastMode,
                quality: st.cameraQuality,
                hostMicMuted: st.micMuted,
                hostPubKey: e2eeToolsRef.current.publicKeyJwk ?? null,
              }
            );
            const recoveredSid =
              resync.sessionId || hostSessionIdRef.current || `ls-${Date.now().toString(36)}`;
            hostSessionIdRef.current = recoveredSid;
            startHostRelay(stream, recoveredSid, st.broadcastMode);
          } catch {
            hostResyncNeededRef.current = true;
          } finally {
            hostResyncInFlightRef.current = false;
          }
          return;
        }

        setViewerCount(res.viewerCount ?? 0);
        if (Array.isArray(res.viewers)) {
          setViewers(res.viewers);
          const allowedUserIds = new Set(
            res.viewers.filter((v) => v.stageAllowed).map((v) => v.userId)
          );
          for (const [peerId, entry] of [...hostStagePcsRef.current.entries()]) {
            if (!allowedUserIds.has(entry.userId)) {
              cleanupHostStagePeer(peerId);
            }
          }
        }
        if (typeof res.muteAllViewers === 'boolean') setMuteAllViewers(res.muteAllViewers);
        if (typeof res.allowAllStage === 'boolean') setAllowAllStage(res.allowAllStage);
        if (typeof res.universalRelayRequested === 'boolean') {
          setUniversalRelayRequested(res.universalRelayRequested);
        }
        if (
          res.relayNeedKeyframe &&
          hostActiveRef.current &&
          hostSessionIdRef.current &&
          localStreamRef.current &&
          Date.now() - lastKeyframeResetAtRef.current > 4500
        ) {
          lastKeyframeResetAtRef.current = Date.now();
          startHostRelay(
            localStreamRef.current,
            hostSessionIdRef.current,
            universalHostStateRef.current.broadcastMode
          );
        }
        if (res.activePoll !== undefined) setActivePoll(res.activePoll);
        if (res.captions) setCaptionState(res.captions);
        if (
          typeof res.annotationRevision === 'number' &&
          res.annotationRevision !== lastAnnRevRef.current &&
          Array.isArray(res.annotations)
        ) {
          lastAnnRevRef.current = res.annotationRevision;
          setAnnotations(res.annotations);
        }
        for (const sig of res.signals ?? []) {
          await handleHostSignal(sig).catch(() => {});
        }
      } catch {
        // ignore transient poll failure
      }
    };

    const usePublicHostKey = Boolean(hostKeyRef.current) && !getStoredToken();
    const wsClient = new LiveSocketClient({
      peerId: 'host',
      token: usePublicHostKey ? null : getStoredToken(),
      role: usePublicHostKey ? null : activeRole,
      roomId: effectiveRoomId,
      hostKey: usePublicHostKey ? roomHostKey || undefined : undefined,
      onMessage: (msg) => {
        if (cancelled) return;
        if (msg.type === 'signal' && msg.signal) {
          void handleHostSignal(msg.signal as LiveSignalMsg).catch(() => {});
        } else if (msg.type === 'av-demand' && msg.requested) {
          setUniversalRelayRequested(true);
        } else if (msg.type === 'relay-need-keyframe') {
          if (
            hostActiveRef.current &&
            hostSessionIdRef.current &&
            localStreamRef.current &&
            Date.now() - lastKeyframeResetAtRef.current > 4000
          ) {
            lastKeyframeResetAtRef.current = Date.now();
            startHostRelay(
              localStreamRef.current,
              hostSessionIdRef.current,
              universalHostStateRef.current.broadcastMode
            );
          }
        } else if (msg.type === 'poll-state') {
          setActivePoll(msg.activePoll);
        } else if (msg.type === 'caption-state') {
          setCaptionState(msg.captions);
        } else if (msg.type === 'caption-error') {
          if (msg.code === 'AI_CREDITS' && getSpeechRecognitionCtor()) {
            setCaptionBrowserFallback(true);
            hostWsRef.current?.send({
              type: 'caption-control',
              active: true,
              language: captionLangRef.current,
              mode: 'browser',
            });
          } else {
            setCaptionsEnabled(false);
            setCaptionBrowserFallback(false);
            hostWsRef.current?.send({ type: 'caption-control', active: false });
            toast.error(msg.message || t('captionErrorNotice'));
          }
        }
      },
    });
    hostWsRef.current = wsClient;

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void tick();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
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
      hostWsRef.current = null;
      wsClient.close();
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearInterval(timer);
    };
  }, [activeRole, canEdit, cleanupHostStagePeer, effectiveRoomId, hostBroadcasting, hostPostJson, roomHostKey, startHostRelay, t, toast]);

  // Host live speech-to-text streaming (Gemini Live Audio 16kHz PCM, or browser SpeechRecognition fallback if GEMINI_API_KEY unavailable)
  useEffect(() => {
    if (!hostBroadcasting || !canEdit || !captionsEnabled || !localStream) {
      return;
    }
    const sessionId = hostSessionIdRef.current;
    if (!sessionId) return;

    if (captionBrowserFallback) {
      const Ctor = getSpeechRecognitionCtor();
      if (!Ctor) return;
      let cancelled = false;
      const rec = new Ctor();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = captionLang === 'auto' ? (lang === 'am' ? 'am-ET' : 'en-US') : captionLang;

      const pushText = (interimText: string, finalText: string) => {
        if (cancelled) return;
        const ws = hostWsRef.current;
        if (
          ws &&
          ws.isOpen() &&
          ws.send({
            type: 'caption-push',
            sessionId,
            language: captionLangRef.current,
            interimText,
            finalText,
          })
        ) {
          return;
        }
        void apiFetch('/api/live/captions', {
          method: 'POST',
          role: activeRole,
          body: JSON.stringify({
            action: 'push',
            language: captionLangRef.current,
            interimText,
            finalText,
            mode: 'browser',
          }),
        }).catch(() => {});
      };

      rec.onresult = (ev) => {
        if (cancelled || universalHostStateRef.current.micMuted) return;
        let interim = '';
        let finalBuf = '';
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          const item = ev.results[i];
          const txt = item?.[0]?.transcript ?? '';
          if (item?.isFinal) finalBuf += ` ${txt}`;
          else interim += ` ${txt}`;
        }
        pushText(interim.trim(), finalBuf.trim());
      };

      rec.onerror = (ev) => {
        if (cancelled) return;
        if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
          setCaptionsEnabled(false);
          toast.error(t('captionErrorNotice'));
        }
      };

      rec.onend = () => {
        if (!cancelled && captionsEnabledRef.current && hostActiveRef.current && captionFallbackRef.current) {
          try {
            rec.start();
          } catch {
            // ignore restart race
          }
        }
      };

      try {
        rec.start();
      } catch {
        // ignore start error
      }

      return () => {
        cancelled = true;
        try {
          rec.stop();
        } catch {
          // ignore
        }
      };
    }

    const audioTracks = localStream.getAudioTracks().filter((tr) => tr.readyState !== 'ended');
    if (audioTracks.length === 0) return;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    let cancelled = false;
    let audioCtx: AudioContext | null = null;
    let processor: ScriptProcessorNode | null = null;
    let sourceNode: MediaStreamAudioSourceNode | null = null;
    let silentGain: GainNode | null = null;
    const pcmQueue: number[] = [];

    try {
      try {
        audioCtx = new AudioCtx({ sampleRate: 16000 });
      } catch {
        audioCtx = new AudioCtx();
      }
      if (audioCtx.state === 'suspended') {
        void audioCtx.resume().catch(() => {});
      }
      sourceNode = audioCtx.createMediaStreamSource(new MediaStream(audioTracks));
      processor = audioCtx.createScriptProcessor(2048, 1, 1);
      silentGain = audioCtx.createGain();
      silentGain.gain.setValueAtTime(0, audioCtx.currentTime);

      const inputRate = audioCtx.sampleRate || 16000;
      const ratio = Math.max(1, inputRate / 16000);
      processor.onaudioprocess = (ev) => {
        if (cancelled || !hostActiveRef.current || hostSessionIdRef.current !== sessionId) return;
        const liveTracks = localStreamRef.current
          ?.getAudioTracks()
          .filter((tr) => tr.readyState !== 'ended' && tr.enabled);
        if (universalHostStateRef.current.micMuted || !liveTracks || liveTracks.length === 0) {
          return;
        }
        const input = ev.inputBuffer.getChannelData(0);
        const outLen = Math.max(1, Math.floor(input.length / ratio));
        for (let i = 0; i < outLen; i++) {
          const idx = Math.min(input.length - 1, Math.floor(i * ratio));
          const clamped = Math.max(-1, Math.min(1, input[idx]));
          pcmQueue.push(clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff));
        }
        if (pcmQueue.length > 24_000) {
          pcmQueue.splice(0, pcmQueue.length - 24_000);
        }
      };

      sourceNode.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(audioCtx.destination);
    } catch {
      return;
    }

    const timer = window.setInterval(() => {
      if (cancelled || !hostActiveRef.current || hostSessionIdRef.current !== sessionId) return;
      if (pcmQueue.length < 1600) return;
      const ws = hostWsRef.current;
      if (!ws || !ws.isOpen()) return;
      const count = Math.min(pcmQueue.length, 6400);
      const samples = pcmQueue.splice(0, count);
      const int16 = new Int16Array(samples);
      const audioPcmB64 = encodeBytesBase64(new Uint8Array(int16.buffer));
      ws.send({
        type: 'caption-audio',
        sessionId,
        audioPcmB64,
        language: captionLangRef.current,
      });
    }, 180);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      try {
        processor?.disconnect();
        sourceNode?.disconnect();
        silentGain?.disconnect();
        if (audioCtx) void audioCtx.close().catch(() => {});
      } catch {
        // ignore
      }
    };
  }, [
    activeRole,
    canEdit,
    captionBrowserFallback,
    captionLang,
    captionsEnabled,
    hostBroadcasting,
    lang,
    localStream,
    t,
    toast,
  ]);

  useEffect(() => {
    const el = transcriptBoxRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [captionState.entries.length, captionState.interimText]);

  // On-demand Host Universal AV Publisher (active only when non-WebRTC/non-MSE viewers pull /api/live/relay/av)
  useEffect(() => {
    if (!hostBroadcasting || !canEdit || !universalRelayRequested || !localStream) {
      return;
    }
    const sessionId = hostSessionIdRef.current;
    if (!sessionId) return;

    let cancelled = false;
    let audioInFlight = false;
    let videoInFlight = false;
    let audioCtx: AudioContext | null = null;
    let processor: ScriptProcessorNode | null = null;
    let sourceNode: MediaStreamAudioSourceNode | null = null;
    let silentGain: GainNode | null = null;
    const pcmChunks: Int16Array[] = [];
    let pcmTotalSamples = 0;

    const consumePcmSamples = (maxSamples: number): Int16Array | null => {
      if (pcmTotalSamples < 1200) return null;
      const take = Math.min(pcmTotalSamples, maxSamples);
      const out = new Int16Array(take);
      let written = 0;
      while (written < take && pcmChunks.length > 0) {
        const head = pcmChunks[0];
        const needed = take - written;
        if (head.length <= needed) {
          out.set(head, written);
          written += head.length;
          pcmChunks.shift();
        } else {
          out.set(head.subarray(0, needed), written);
          pcmChunks[0] = head.subarray(needed);
          written += needed;
        }
      }
      pcmTotalSamples -= written;
      return out;
    };

    const hasAudioTrack = localStream.getAudioTracks().some((tr) => tr.readyState !== 'ended');
    if (hasAudioTrack) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        try {
          try {
            audioCtx = new AudioCtx({ sampleRate: 16000 });
          } catch {
            audioCtx = new AudioCtx();
          }
          if (audioCtx.state === 'suspended') {
            void audioCtx.resume().catch(() => {});
          }
          const audioOnlyStream = new MediaStream(
            localStream.getAudioTracks().filter((tr) => tr.readyState !== 'ended')
          );
          sourceNode = audioCtx.createMediaStreamSource(audioOnlyStream);
          processor = audioCtx.createScriptProcessor(2048, 1, 1);
          silentGain = audioCtx.createGain();
          silentGain.gain.setValueAtTime(0, audioCtx.currentTime);

          const inputRate = audioCtx.sampleRate || 16000;
          const ratio = Math.max(1, inputRate / 16000);
          processor.onaudioprocess = (ev) => {
            if (cancelled) return;
            const liveAudioTracks = localStreamRef.current
              ?.getAudioTracks()
              .filter((tr) => tr.readyState !== 'ended' && tr.enabled);
            if (
              universalHostStateRef.current.micMuted ||
              !liveAudioTracks ||
              liveAudioTracks.length === 0
            ) {
              return;
            }
            const input = ev.inputBuffer.getChannelData(0);
            const outLen = Math.max(1, Math.floor(input.length / ratio));
            const chunk = new Int16Array(outLen);
            for (let i = 0; i < outLen; i++) {
              const startIdx = Math.floor(i * ratio);
              const endIdx = Math.min(input.length, Math.max(startIdx + 1, Math.floor((i + 1) * ratio)));
              let sum = 0;
              for (let j = startIdx; j < endIdx; j++) {
                sum += input[j];
              }
              const avg = sum / (endIdx - startIdx);
              const clamped = Math.max(-1, Math.min(1, avg));
              chunk[i] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
            }
            pcmChunks.push(chunk);
            pcmTotalSamples += chunk.length;
            while (pcmTotalSamples > 24_000 && pcmChunks.length > 1) {
              const dropped = pcmChunks.shift();
              if (dropped) pcmTotalSamples -= dropped.length;
            }
          };

          sourceNode.connect(processor);
          processor.connect(silentGain);
          silentGain.connect(audioCtx.destination);
        } catch {
          // ignore Web Audio setup failure
        }
      }
    }

    const canvas = document.createElement('canvas');
    const ctx2d = canvas.getContext('2d');

    const pushAudioOnly = async () => {
      if (cancelled || audioInFlight || !hostActiveRef.current || hostSessionIdRef.current !== sessionId) {
        return;
      }
      const ws = hostWsRef.current;
      const wsOpen = Boolean(ws && ws.isOpen());
      if (wsOpen && ws && ws.getBufferedAmount() > 1_200_000) return;
      const int16 = consumePcmSamples(4800);
      if (!int16) return;
      audioInFlight = true;
      try {
        const audioPcmB64 = encodeBytesBase64(new Uint8Array(int16.buffer));
        if (
          wsOpen &&
          ws &&
          ws.send({
            type: 'av-push',
            sessionId,
            audioPcmB64,
            sampleRate: 16000,
          })
        ) {
          return;
        }
        await hostPostJson('/api/live/relay/av', '/api/live/public/relay/av', {
          sessionId,
          audioPcmB64,
          sampleRate: 16000,
        }).catch(() => {});
      } finally {
        audioInFlight = false;
      }
    };

    const pushVideoFrame = async () => {
      if (cancelled || videoInFlight || !hostActiveRef.current || hostSessionIdRef.current !== sessionId) {
        return;
      }
      const ws = hostWsRef.current;
      const wsOpen = Boolean(ws && ws.isOpen());
      // Skip video frames when uplink is backed up so audio stays completely uninterrupted.
      if (wsOpen && ws && ws.getBufferedAmount() > 180_000) return;
      const { camOff: isCamOff, broadcastMode: curMode, cameraQuality: curQuality } =
        universalHostStateRef.current;
      const vEl = localVideoRef.current;
      if (
        !ctx2d ||
        curMode === 'audio' ||
        isCamOff ||
        !vEl ||
        vEl.readyState < 2 ||
        vEl.videoWidth <= 0 ||
        vEl.videoHeight <= 0
      ) {
        return;
      }
      videoInFlight = true;
      try {
        const targetMaxW =
          curMode === 'screen' ? 1024 : curQuality === 'fhd' ? 854 : 640;
        const targetMaxH =
          curMode === 'screen' ? 576 : curQuality === 'fhd' ? 480 : 360;
        const scale = Math.min(targetMaxW / vEl.videoWidth, targetMaxH / vEl.videoHeight, 1);
        const w = Math.max(16, Math.round(vEl.videoWidth * scale));
        const h = Math.max(16, Math.round(vEl.videoHeight * scale));
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
        ctx2d.imageSmoothingEnabled = true;
        ctx2d.imageSmoothingQuality = 'medium';
        ctx2d.drawImage(vEl, 0, 0, w, h);
        const baseQuality = curMode === 'screen' ? 0.7 : 0.62;
        let dataUrl = canvas.toDataURL('image/jpeg', baseQuality);
        if (dataUrl.length > 160_000) {
          dataUrl = canvas.toDataURL('image/jpeg', 0.48);
        }
        const commaIdx = dataUrl.indexOf(',');
        if (commaIdx <= 0) return;
        const frameB64 = dataUrl.slice(commaIdx + 1);
        if (
          wsOpen &&
          ws &&
          ws.send({
            type: 'av-push',
            sessionId,
            frameB64,
            frameMime: 'image/jpeg',
          })
        ) {
          return;
        }
        await hostPostJson('/api/live/relay/av', '/api/live/public/relay/av', {
          sessionId,
          frameB64,
          frameMime: 'image/jpeg',
        }).catch(() => {});
      } finally {
        videoInFlight = false;
      }
    };

    void pushVideoFrame();
    const audioTimer = window.setInterval(() => {
      void pushAudioOnly();
    }, 90);
    const videoTimer = window.setInterval(() => {
      void pushVideoFrame();
    }, 160);

    return () => {
      cancelled = true;
      window.clearInterval(audioTimer);
      window.clearInterval(videoTimer);
      if (processor) {
        try {
          processor.disconnect();
        } catch {
          // ignore
        }
      }
      if (sourceNode) {
        try {
          sourceNode.disconnect();
        } catch {
          // ignore
        }
      }
      if (silentGain) {
        try {
          silentGain.disconnect();
        } catch {
          // ignore
        }
      }
      if (audioCtx) {
        void audioCtx.close().catch(() => {});
      }
    };
  }, [activeRole, canEdit, hostBroadcasting, hostPostJson, localStream, universalRelayRequested]);

  // Viewer WebRTC signaling polling loop + relay fallback trigger (uses invisible MSE/AV relay when stealthActive)
  useEffect(() => {
    if (!e2eeReady || hostBroadcasting || !effectiveIsLive || resolvedEmbed.src) {
      stopViewerRelay();
      stopUniversalRelay();
      cleanupViewerPeer();
      return;
    }
    if (hostKeyRef.current && !getStoredToken()) return;
    let cancelled = false;
    const viewerId = viewerIdRef.current;

    const isPcIceConnected = (pc: RTCPeerConnection | null): boolean =>
      Boolean(
        pc &&
          (pc.iceConnectionState === 'connected' ||
            pc.iceConnectionState === 'completed' ||
            pc.connectionState === 'connected')
      );

    const isPcFlowingMedia = (pc: RTCPeerConnection | null, ms: MediaStream | null): boolean => {
      if (!pc || !ms) return false;
      if (
        pc.connectionState === 'failed' ||
        pc.connectionState === 'closed' ||
        pc.iceConnectionState === 'failed' ||
        pc.iceConnectionState === 'closed'
      ) {
        return false;
      }
      if (!isPcIceConnected(pc)) return false;
      const liveTracks = ms.getTracks().filter((t) => t.readyState !== 'ended');
      if (liveTracks.length === 0) return false;
      return viewerWebRtcFlowingRef.current || liveTracks.some((t) => !t.muted);
    };

    const promoteWebRtcIfReady = (pc: RTCPeerConnection | null, ms: MediaStream | null) => {
      if (!pc || !ms) return;
      for (const r of pc.getReceivers()) {
        const tr = r.track;
        if (tr && tr.readyState !== 'ended' && !ms.getTracks().some((t) => t.id === tr.id)) {
          ms.addTrack(tr);
        }
      }
      if (!isPcFlowingMedia(pc, ms)) return;
      viewerWebRtcFlowingRef.current = true;
      setRemoteStream(ms);
      setRemoteTrackVersion((v) => v + 1);
      stopViewerRelay();
      stopUniversalRelay();
    };

    const sendViewerSignal = async (
      type: 'viewer-join' | 'answer' | 'ice',
      rawPayload?: unknown,
      forcePlain = false
    ) => {
      // Never send any viewer presence/signaling packet while Admin/Supervisor is stealth-observing
      if (stealthActiveRef.current) return;
      const { publicKeyJwk: curPub, encryptSignalForPeer: enc } = e2eeToolsRef.current;
      const usePlainFallback = forcePlain || viewerDecryptFailCountRef.current > 0;
      const hostPub = usePlainFallback ? null : hostPubKeyRef.current;
      const payload =
        rawPayload !== undefined
          ? hostPub
            ? await enc(rawPayload, hostPub).catch(() => rawPayload)
            : rawPayload
          : undefined;
      const ws = viewerWsRef.current;
      if (
        ws &&
        ws.isOpen() &&
        ws.send({
          type: 'signal',
          toId: 'host',
          roomId: effectiveRoomRef.current,
          signalType: type,
          ...(payload !== undefined ? { payload } : {}),
          fromPubKey: usePlainFallback ? null : (curPub ?? null),
        })
      ) {
        return;
      }
      await apiFetch('/api/live/signal', {
        method: 'POST',
        role: activeRole,
        body: JSON.stringify({
          fromId: viewerId,
          toId: 'host',
          roomId: effectiveRoomRef.current,
          type,
          ...(payload !== undefined ? { payload } : {}),
          fromPubKey: usePlainFallback ? null : (curPub ?? null),
        }),
      });
    };

    const handleViewerSignal = async (sig: LiveSignalMsg) => {
      if (stealthActiveRef.current) return;
      if (sig.fromPubKey && viewerDecryptFailCountRef.current === 0) {
        hostPubKeyRef.current = sig.fromPubKey;
      }
      if (sig.type === 'offer' && sig.payload) {
        const offerPayload = await e2eeToolsRef.current.decryptSignalFromPeer<RTCSessionDescriptionInit>(
          sig.payload
        );
        if (!offerPayload) {
          viewerDecryptFailCountRef.current += 1;
          viewerJoinedRef.current = false;
          viewerJoinedAtRef.current = 0;
          return;
        }
        viewerDecryptFailCountRef.current = 0;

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
            if (isPcIceConnected(pc)) {
              viewerWebRtcFlowingRef.current = true;
            }
            promoteWebRtcIfReady(pc, remoteMs);
          };
          ev.track.onended = () => {
            setRemoteTrackVersion((v) => v + 1);
          };
          promoteWebRtcIfReady(pc, remoteMs);
        };

        pc.onicecandidate = (ev) => {
          if (ev.candidate) {
            void sendViewerSignal('ice', ev.candidate.toJSON()).catch(() => {});
          }
        };

        const handleViewerStateChange = () => {
          if (pc.iceConnectionState === 'disconnected') {
            if (!viewerDisconnectedAtRef.current) {
              viewerDisconnectedAtRef.current = Date.now();
            }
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
        pc.onconnectionstatechange = handleViewerStateChange;
        pc.oniceconnectionstatechange = handleViewerStateChange;

        await pc.setRemoteDescription(new RTCSessionDescription(offerPayload));
        const queued = viewerPendingIceRef.current;
        viewerPendingIceRef.current = [];
        for (const cand of queued) {
          await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
        }

        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        await sendViewerSignal('answer', pc.localDescription ?? answer);
      } else if (sig.type === 'ice' && sig.payload) {
        const cand = await e2eeToolsRef.current.decryptSignalFromPeer<RTCIceCandidateInit>(sig.payload);
        if (!cand) return;
        if (viewerPcRef.current?.remoteDescription) {
          await viewerPcRef.current.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
        } else {
          viewerPendingIceRef.current.push(cand);
        }
      } else if (sig.type === 'stage-answer' && sig.payload) {
        const stageAnswer = await e2eeToolsRef.current.decryptSignalFromPeer<RTCSessionDescriptionInit>(
          sig.payload
        );
        const stagePc = viewerStagePcRef.current;
        if (stagePc && stageAnswer) {
          await stagePc.setRemoteDescription(new RTCSessionDescription(stageAnswer));
          const queued = viewerStagePendingIceRef.current;
          viewerStagePendingIceRef.current = [];
          for (const cand of queued) {
            await stagePc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
          }
        }
      } else if (sig.type === 'stage-ice' && sig.payload) {
        const cand = await e2eeToolsRef.current.decryptSignalFromPeer<RTCIceCandidateInit>(sig.payload);
        if (!cand) return;
        if (viewerStagePcRef.current?.remoteDescription) {
          await viewerStagePcRef.current.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
        } else {
          viewerStagePendingIceRef.current.push(cand);
        }
      } else if (sig.type === 'stage-stop') {
        setViewerStageAllowed(false);
        setViewerStageNoticeOff(true);
        stopViewerStage(false);
      } else if (sig.type === 'host-stopped') {
        stopViewerRelay();
        stopUniversalRelay();
        cleanupViewerPeer();
        mseFailedRef.current = false;
        viewerWaitingSinceRef.current = 0;
        viewerHostSessionRef.current = '';
        setHostActive(false);
        setHostFingerprint('');
        setViewerStageAllowed(false);
      }
    };

    const tick = async () => {
      try {
        const pollQs = new URLSearchParams({
          peerId: viewerId,
          roomId: effectiveRoomRef.current,
        });
        if (stealthActiveRef.current) pollQs.set('stealth', '1');
        const res = await apiFetch<LivePollResponse>(`/api/live/poll?${pollQs.toString()}`, {
          role: activeRole,
        });
        if (cancelled) return;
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
          viewerDecryptFailCountRef.current = 0;
        }
        if (res.hostActive && incomingSession) {
          viewerHostSessionRef.current = incomingSession;
        }

        setHostActive(Boolean(res.hostActive));
        setServerSelfHost(Boolean(res.isSelfHost));
        if (res.mode) setHostMode(res.mode);
        setHostMicMutedRemote(Boolean(res.hostMicMuted));
        setHostName(res.hostName ?? '');
        if (viewerDecryptFailCountRef.current === 0) {
          hostPubKeyRef.current = res.hostPubKey ?? null;
        }
        setHostFingerprint(res.hostFingerprint ?? '');
        setViewerCount(res.viewerCount ?? 0);
        setViewerMuted(Boolean(res.viewerMuted));
        setViewerStageAllowed(Boolean(res.viewerStageAllowed));
        setRelayPollInfo({
          available: Boolean(res.relayAvailable),
          sessionId: res.relaySessionId ?? '',
          mimeType: res.relayMimeType ?? '',
          epoch: typeof res.relayEpoch === 'number' ? res.relayEpoch : 0,
        });
        if (res.activePoll !== undefined) setActivePoll(res.activePoll);
        if (res.captions) setCaptionState(res.captions);
        if (
          typeof res.annotationRevision === 'number' &&
          res.annotationRevision !== lastAnnRevRef.current &&
          Array.isArray(res.annotations)
        ) {
          lastAnnRevRef.current = res.annotationRevision;
          setAnnotations(res.annotations);
        }

        if (!res.hostActive) {
          viewerWaitingSinceRef.current = 0;
          viewerHostSessionRef.current = '';
          viewerDecryptFailCountRef.current = 0;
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

        if (!stealthActiveRef.current) {
          for (const sig of res.signals) {
            await handleViewerSignal(sig).catch(() => {});
          }
        }

        const pc = viewerPcRef.current;
        const remoteMs = viewerRemoteStreamRef.current;
        if (!stealthActiveRef.current && pc && remoteMs && isPcIceConnected(pc) && !viewerWebRtcFlowingRef.current) {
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

        const hasLiveWebRtc = !stealthActiveRef.current && isPcFlowingMedia(pc, remoteMs);

        const now = Date.now();
        if (!stealthActiveRef.current) {
          const pcStalledNoMedia =
            Boolean(pc) &&
            !hasLiveWebRtc &&
            viewerPcCreatedAtRef.current > 0 &&
            now - viewerPcCreatedAtRef.current > 4500;
          const pcDisconnectedTooLong =
            Boolean(pc) &&
            viewerDisconnectedAtRef.current > 0 &&
            now - viewerDisconnectedAtRef.current > 2500;
          const joinTimedOut =
            viewerJoinedRef.current &&
            !viewerPcRef.current &&
            now - viewerJoinedAtRef.current > 3000;

          if (pcStalledNoMedia || pcDisconnectedTooLong) {
            cleanupViewerPeer();
          } else if (joinTimedOut) {
            viewerJoinedRef.current = false;
          }

          if (!viewerJoinedRef.current) {
            viewerJoinedRef.current = true;
            viewerJoinedAtRef.current = Date.now();
            await sendViewerSignal('viewer-join').catch(() => {
              viewerJoinedRef.current = false;
              viewerJoinedAtRef.current = 0;
            });
          }
        }

        if (hasLiveWebRtc) {
          stopViewerRelay();
          stopUniversalRelay();
        } else if (stealthActiveRef.current || now - viewerWaitingSinceRef.current > 250) {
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
      peerId: viewerId,
      token: getStoredToken(),
      role: activeRole,
      roomId: effectiveRoomId,
      stealth: stealthActive,
      onMessage: (msg) => {
        if (cancelled) return;
        if (msg.type === 'signal' && msg.signal) {
          void handleViewerSignal(msg.signal as LiveSignalMsg).catch(() => {});
        } else if (msg.type === 'host-state') {
          if (!msg.hostActive) {
            stopViewerRelay();
            stopUniversalRelay();
            cleanupViewerPeer();
            mseFailedRef.current = false;
            viewerWaitingSinceRef.current = 0;
            viewerHostSessionRef.current = '';
            setHostActive(false);
            setHostFingerprint('');
            setViewerStageAllowed(false);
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
            viewerDecryptFailCountRef.current = 0;
          }
          if (msg.sessionId) viewerHostSessionRef.current = msg.sessionId;
          if (!viewerWaitingSinceRef.current) viewerWaitingSinceRef.current = Date.now();
          setHostActive(true);
          if (msg.mode) setHostMode(msg.mode);
          if (msg.hostName !== undefined) setHostName(msg.hostName);
          if (typeof msg.hostMicMuted === 'boolean') setHostMicMutedRemote(msg.hostMicMuted);
          if (msg.hostFingerprint !== undefined) setHostFingerprint(msg.hostFingerprint);
          if (msg.hostPubKey !== undefined && viewerDecryptFailCountRef.current === 0) {
            hostPubKeyRef.current = msg.hostPubKey ?? null;
          }
          if (!stealthActiveRef.current && !viewerJoinedRef.current) {
            viewerJoinedRef.current = true;
            viewerJoinedAtRef.current = Date.now();
            void sendViewerSignal('viewer-join').catch(() => {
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
  }, [
    activeRole,
    cleanupViewerPeer,
    e2eeReady,
    effectiveIsLive,
    effectiveRoomId,
    hostBroadcasting,
    resolvedEmbed.src,
    stealthActive,
    stopUniversalRelay,
    stopViewerRelay,
    stopViewerStage,
  ]);

  // Built-in Server HTTP MSE Live Relay player when WebRTC P2P is blocked or observing in Stealth Mode
  useEffect(() => {
    if (
      !relayActive ||
      !hostActive ||
      hostBroadcasting ||
      !effectiveIsLive ||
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
          // ignore seek error before metadata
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
          .then(() => {
            setNeedsUnmute(!echoGuard && el.muted);
          })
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
        const pullQs = new URLSearchParams({
          peerId: viewerIdRef.current,
          roomId: effectiveRoomRef.current,
          sessionId,
          afterSeq: String(afterSeq),
        });
        if (activeEpoch >= 0) pullQs.set('epoch', String(activeEpoch));
        if (stealthActiveRef.current) pullQs.set('stealth', '1');
        const res = await apiFetch<{
          active: boolean;
          sessionId: string;
          epoch?: number;
          mimeType: string;
          latestSeq: number;
          needKeyframe?: boolean;
          initB64?: string;
          chunks: Array<{ seq: number; b64: string }>;
        }>(`/api/live/relay/pull?${pullQs.toString()}`, { role: activeRole });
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
    activeRole,
    effectiveIsLive,
    effectiveRoomId,
    hostActive,
    hostBroadcasting,
    mseRestartNonce,
    relayActive,
    relayPollInfo.available,
    relayPollInfo.mimeType,
    relayPollInfo.sessionId,
    resolvedEmbed.src,
    stopViewerRelay,
  ]);

  // Universal AV Fallback Player (works on iOS Safari, all mobile WebViews, and in Stealth Mode)
  useEffect(() => {
    if (!universalActive || !hostActive || hostBroadcasting || !effectiveIsLive || resolvedEmbed.src) {
      return;
    }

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
            if (!cancelled && audioCtx.state === 'running') {
              setNeedsUnmute(false);
            }
          })
          .catch(() => {
            if (!cancelled && !viewerEchoGuardedRef.current) setNeedsUnmute(true);
          });
        window.setTimeout(() => {
          if (!cancelled && !viewerEchoGuardedRef.current && audioCtx.state === 'suspended') {
            setNeedsUnmute(true);
          }
        }, 250);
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
        // ignore corrupt audio chunk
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
        const avQs = new URLSearchParams({
          peerId: viewerIdRef.current,
          roomId: effectiveRoomRef.current,
          sessionId: activeSession,
          afterFrameSeq: String(afterFrameSeq),
          afterAudioSeq: String(afterAudioSeq),
        });
        if (stealthActiveRef.current) avQs.set('stealth', '1');
        const res = await apiFetch<{
          active: boolean;
          sessionId: string;
          mode?: 'camera' | 'screen' | 'audio';
          frameSeq: number;
          frameMime?: string;
          frameB64?: string;
          latestAudioSeq: number;
          audioChunks: Array<{ seq: number; sampleRate: number; b64: string }>;
        }>(`/api/live/relay/av?${avQs.toString()}`, { role: activeRole });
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
        // ignore transient pull error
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
  }, [activeRole, effectiveIsLive, effectiveRoomId, hostActive, hostBroadcasting, resolvedEmbed.src, universalActive]);

  function openEdit() {
    setForm({
      title_am: liveStream.title_am,
      title_en: liveStream.title_en,
      url: liveStream.url || 'https://streamyard.com/6nb4y3w24j',
      embed_url: liveStream.embed_url || '',
      is_live: liveStream.is_live,
    });
    setEditModal(true);
  }

  async function toggleStreamLive(nextLive: boolean) {
    if (!canEdit) return;
    setBusy(true);
    try {
      if (!nextLive && hostBroadcasting) {
        await stopBroadcast(true);
      }
      await apiFetch('/api/live-stream', {
        method: 'PATCH',
        role: activeRole,
        body: JSON.stringify({ is_live: nextLive }),
      });
      toast.success(t('liveStreamSaved'));
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!canEdit) return;
    setBusy(true);
    try {
      await apiFetch('/api/live-stream', {
        method: 'PATCH',
        role: activeRole,
        body: JSON.stringify(form),
      });
      toast.success(t('liveStreamSaved'));
      setEditModal(false);
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleGenerateShareLinks(kind: 'student' | 'ustaz') {
    try {
      let studentUrl =
        typeof window !== 'undefined'
          ? `${window.location.origin}/class/${encodeURIComponent(effectiveRoomId)}`
          : `/class/${encodeURIComponent(effectiveRoomId)}`;
      let ustazUrl = '';
      if (getStoredToken()) {
        const res = await apiFetch<{
          roomId: string;
          studentPath: string;
          ustazPath: string;
          studentUrl?: string;
          ustazUrl?: string;
        }>('/api/live/rooms/create-link', {
          method: 'POST',
          role: activeRole,
          body: JSON.stringify({
            roomId: effectiveRoomId === 'main' ? undefined : effectiveRoomId,
            title:
              isUstazRole && data?.user?.full_name
                ? `${data.user.full_name} Live Class`
                : 'Al-Falah Live Class',
          }),
        });
        const origin = typeof window !== 'undefined' ? window.location.origin : '';
        studentUrl = res.studentUrl || `${origin}${res.studentPath}`;
        ustazUrl = res.ustazUrl || `${origin}${res.ustazPath}`;
        setShareLinks({ studentUrl, ustazUrl, roomId: res.roomId });
      }
      const textToCopy = kind === 'ustaz' && ustazUrl ? ustazUrl : studentUrl;
      await navigator.clipboard.writeText(textToCopy);
      setCopiedLinkKind(kind);
      window.setTimeout(() => setCopiedLinkKind(null), 2200);
      toast.success(
        kind === 'ustaz'
          ? lang === 'am'
            ? 'የኡስታዝ ቀጥታ ማስተማሪያ ሊንክ (ያለ ሎጊን) ተቀድቷል!'
            : 'Ustaz direct teaching link copied!'
          : lang === 'am'
            ? 'የተማሪ መግቢያ ሊንክ (ያለ ሎጊን) ተቀድቷል!'
            : 'Direct zero-login student link copied!'
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to create room link');
    }
  }

  function handleSelectRoom(nextRoomId: string) {
    if (nextRoomId === effectiveRoomId) return;
    stopViewerRelay();
    stopUniversalRelay();
    cleanupViewerPeer();
    viewerWaitingSinceRef.current = 0;
    viewerHostSessionRef.current = '';
    setHostActive(false);
    setAnnotations([]);
    lastAnnRevRef.current = -1;
    setSelectedRoomId(nextRoomId);
  }

  return (
    <div className="space-y-6">
      {!embeddedJoin && (
        <PageHeader
          title={t('liveStream')}
          sub={t('liveRoomSub')}
          actions={
            canEdit ? (
              <div className="flex flex-wrap items-center gap-2">
                {isManager && effectiveRoomId === 'main' && (
                  <Button
                    variant={isLive ? 'outline' : 'primary'}
                    disabled={busy}
                    onClick={() => toggleStreamLive(!isLive)}
                  >
                    <Power className="size-4" />
                    {isLive ? t('stopStreamNow') : t('startStreamNow')}
                  </Button>
                )}
                {!resolvedEmbed.src && (
                  <>
                    {!hostBroadcasting ? (
                      <>
                        <Button
                          disabled={busy}
                          onClick={() => void startBroadcast('screen')}
                          className="bg-primary text-primary-foreground"
                        >
                          <MonitorUp className="size-4" />
                          {lang === 'am' ? 'ስክሪን ሼር + እስክሪብቶ' : `${t('shareScreenLive')} + Pen`}
                        </Button>
                        <Button
                          variant="outline"
                          disabled={busy}
                          onClick={() => void startBroadcast('whiteboard')}
                        >
                          <PenTool className="size-4" />
                          {lang === 'am' ? 'ነጭ ሰሌዳ + እስክሪብቶ (በስልክ)' : 'Whiteboard + Pen'}
                        </Button>
                        <Button
                          variant="outline"
                          disabled={busy}
                          onClick={() => void startBroadcast('camera')}
                        >
                          <Video className="size-4" />
                          {t('broadcastFromHere')}
                        </Button>
                        <Button
                          variant="outline"
                          disabled={busy}
                          onClick={() => void startBroadcast('audio')}
                        >
                          <Mic className="size-4" />
                          {t('audioLiveFallback')}
                        </Button>
                      </>
                    ) : (
                      <Button
                        variant="primary"
                        disabled={busy}
                        onClick={() => void stopBroadcast(true)}
                        className="bg-rose-600 text-white hover:bg-rose-700"
                      >
                        <Square className="size-4 fill-current" />
                        {t('endBroadcast')}
                      </Button>
                    )}
                  </>
                )}
                {!hostKeyOverride && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void handleGenerateShareLinks('student')}
                  >
                    {copiedLinkKind === 'student' ? (
                      <Check className="size-4 text-emerald-600" />
                    ) : (
                      <Link2 className="size-4" />
                    )}
                    {lang === 'am' ? 'ያለ ሎጊን መግቢያ ሊንክ ቅዳ' : 'Copy Student Join Link'}
                  </Button>
                )}
                {(isManager || activeRole === 'supervisor') && !hostKeyOverride && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void handleGenerateShareLinks('ustaz')}
                  >
                    {copiedLinkKind === 'ustaz' ? (
                      <Check className="size-4 text-emerald-600" />
                    ) : (
                      <Copy className="size-4" />
                    )}
                    {lang === 'am' ? 'የኡስታዝ ሊንክ ቅዳ' : 'Copy Ustaz Link'}
                  </Button>
                )}
                <Button
                  variant="outline"
                  disabled={refreshing || busy}
                  onClick={() => void handleRefreshAll()}
                >
                  <RefreshCw className={`size-4 ${refreshing ? 'animate-spin' : ''}`} />
                  {t('refreshStream')}
                </Button>
                {isManager && effectiveRoomId === 'main' && (
                  <Button variant="outline" onClick={openEdit}>
                    <Pencil className="size-4" />
                    {t('editLiveStream')}
                  </Button>
                )}
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                {(isManager || activeRole === 'supervisor') && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void handleGenerateShareLinks('ustaz')}
                  >
                    <Link2 className="size-4" />
                    {lang === 'am' ? 'የኡስታዝ ሊንክ ቅዳ' : 'Copy Ustaz Teach Link'}
                  </Button>
                )}
                <Button
                  variant="outline"
                  disabled={refreshing}
                  onClick={() => void handleRefreshAll()}
                >
                  <RefreshCw className={`size-4 ${refreshing ? 'animate-spin' : ''}`} />
                  {t('refreshStream')}
                </Button>
              </div>
            )
          }
        />
      )}

      {/* Embedded zero-login Ustaz toolbar */}
      {embeddedJoin && canEdit && (
        <Card className="flex flex-wrap items-center justify-between gap-3 border-primary/30 p-4">
          <div className="min-w-0">
            <p className="font-display text-base font-bold text-foreground">
              {lang === 'am'
                ? 'የኡስታዝ ቀጥታ ማስተማሪያ ክፍል (ስክሪን ሸር እና እስክሪብቶ)'
                : 'Ustaz Live Teaching Studio (Screen Share & Pen)'}
            </p>
            <p className="text-xs text-muted-foreground">
              {lang === 'am'
                ? `ክፍል: ${effectiveRoomId}${guestHostName ? ` · ${guestHostName}` : ''}`
                : `Room: ${effectiveRoomId}${guestHostName ? ` · ${guestHostName}` : ''}`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!hostBroadcasting ? (
              <>
                <Button disabled={busy} onClick={() => void startBroadcast('screen')}>
                  <MonitorUp className="size-4" />
                  {lang === 'am' ? 'ስክሪን ሼር + እስክሪብቶ' : 'Screen Share + Pen'}
                </Button>
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => void startBroadcast('whiteboard')}
                >
                  <PenTool className="size-4" />
                  {lang === 'am' ? 'ነጭ ሰሌዳ + እስክሪብቶ' : 'Whiteboard + Pen'}
                </Button>
                <Button variant="outline" disabled={busy} onClick={() => void startBroadcast('camera')}>
                  <Video className="size-4" />
                  {t('broadcastFromHere')}
                </Button>
              </>
            ) : (
              <Button
                variant="primary"
                disabled={busy}
                onClick={() => void stopBroadcast(true)}
                className="bg-rose-600 text-white hover:bg-rose-700"
              >
                <Square className="size-4 fill-current" />
                {t('endBroadcast')}
              </Button>
            )}
          </div>
        </Card>
      )}

      {/* Supervisor / Admin Stealth Observation & Active Class Switcher */}
      {isStealthObserverRole && !hostKeyOverride && (
        <Card className="space-y-3 border-emerald-600/30 bg-emerald-50/40 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {stealthActive ? (
                <EyeOff className="size-4 text-emerald-700" />
              ) : (
                <Eye className="size-4 text-primary" />
              )}
              <span className="font-display text-sm font-bold text-foreground">
                {lang === 'am'
                  ? 'የክፍሎች ቀጥታ ክትትል (በስውር)'
                  : 'Live Classes Monitor (Stealth Observation)'}
              </span>
              {stealthActive && (
                <span className="rounded bg-emerald-700 px-2 py-0.5 text-[11px] font-bold text-white">
                  {lang === 'am'
                    ? 'ለኡስታዙ አይታይም'
                    : 'Hidden from Ustaz'}
                </span>
              )}
            </div>
            {(isManager || activeRole === 'owner' || activeRole === 'admin') && activeRole !== 'supervisor' && (
              <Button
                type="button"
                size="sm"
                variant={stealthMode ? 'primary' : 'outline'}
                onClick={() => setStealthMode((v) => !v)}
              >
                {stealthMode ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                {stealthMode
                  ? lang === 'am'
                    ? 'ስውር ሁነታ በርቷል'
                    : 'Stealth ON'
                  : lang === 'am'
                    ? 'ስውር ሁነታ ጠፍቷል'
                    : 'Stealth OFF'}
              </Button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(roomsList.length > 0
              ? roomsList
              : [
                  {
                    roomId: 'main',
                    title: 'Main Center Stream',
                    hostActive: hostActive && effectiveRoomId === 'main',
                    hostName: '',
                    mode: 'camera' as const,
                    viewerCount,
                    canHost: isManager,
                  },
                ]
            ).map((rm) => {
              const selected = effectiveRoomId === rm.roomId;
              return (
                <button
                  key={rm.roomId}
                  type="button"
                  onClick={() => handleSelectRoom(rm.roomId)}
                  className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors ${
                    selected
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-border bg-card text-foreground hover:bg-muted'
                  }`}
                >
                  <span
                    className={`size-2 rounded-full ${
                      rm.hostActive ? 'animate-pulse bg-rose-500' : 'bg-muted-foreground/40'
                    }`}
                  />
                  <span>{rm.hostName ? `${rm.hostName} (${rm.roomId})` : rm.title || rm.roomId}</span>
                  {rm.hostActive && (
                    <span className="rounded bg-black/15 px-1.5 py-0.5 text-[10px]">
                      {rm.viewerCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </Card>
      )}

      {shareLinks && (
        <Card className="space-y-2 border-primary/25 bg-primary/5 p-3.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-foreground">
              {lang === 'am' ? 'ያለ ሎጊን ቀጥታ የክፍል ሊንኮች' : 'Direct Zero-Login Room Links'}
            </span>
            <button
              type="button"
              onClick={() => setShareLinks(null)}
              className="text-muted-foreground hover:text-foreground"
            >
              ×
            </button>
          </div>
          <p className="break-all font-mono text-[11px] text-muted-foreground">
            Student: {shareLinks.studentUrl}
          </p>
          {shareLinks.ustazUrl && (
            <p className="break-all font-mono text-[11px] text-muted-foreground">
              Ustaz: {shareLinks.ustazUrl}
            </p>
          )}
        </Card>
      )}

      {canEdit && !resolvedEmbed.src && (displayCaptureBlocked || (isEmbeddedFrame && !hostBroadcasting)) && (
        <div
          className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-xs font-medium text-foreground ${
            displayCaptureBlocked ? 'border-amber-500/45 bg-amber-500/12' : 'border-primary/30 bg-primary/5'
          }`}
        >
          <span className="max-w-2xl leading-relaxed">
            {displayCaptureBlocked ? t('screenShareBlockedByFrame') : t('embeddedFrameMediaHint')}
          </span>
          <a
            href={typeof window !== 'undefined' ? window.location.href : '#'}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-primary px-3.5 py-2 text-xs font-semibold text-primary-foreground shadow-sm hover:opacity-95"
          >
            <ExternalLink className="size-3.5" />
            {t('openFullStudioTab')}
          </a>
        </div>
      )}

      {canEdit && !resolvedEmbed.src && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card px-4 py-3 shadow-soft">
          <div className="flex flex-wrap items-center gap-2">
            {videoDevices.length > 0 && (
              <div className="flex items-center gap-1.5 pr-2">
                <Camera className="size-4 text-primary" />
                <select
                  value={selectedDeviceId}
                  onChange={(e) => void handleSwitchCameraDevice(e.target.value)}
                  aria-label={t('selectCamera')}
                  className="min-h-[44px] sm:min-h-0 max-w-full sm:max-w-[190px] rounded-lg border border-border bg-muted/60 px-2.5 py-1.5 text-xs font-medium text-foreground"
                >
                  <option value="">{t('defaultCameraLabel')}</option>
                  {videoDevices.map((dev, idx) => (
                    <option key={dev.deviceId || idx} value={dev.deviceId}>
                      {dev.label || `${t('selectCamera')} ${idx + 1}`}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <Sliders className="size-4 text-primary" />
            <span className="text-xs font-semibold text-foreground">{t('cameraQuality')}:</span>
            {(['sd', 'hd', 'fhd'] as CameraQuality[]).map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => void changeCameraQuality(q)}
                className={`min-h-[44px] sm:min-h-0 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                  cameraQuality === q
                    ? 'bg-primary text-primary-foreground shadow-sm'
                    : 'bg-muted text-muted-foreground hover:text-foreground'
                }`}
              >
                {t(CAMERA_QUALITY_SPECS[q].labelKey)}
              </button>
            ))}
            {actualVideoDims ? (
              (() => {
                const targetH = CAMERA_QUALITY_SPECS[cameraQuality].height;
                const metTarget =
                  cameraQuality === 'fhd'
                    ? actualVideoDims.height >= 720
                    : actualVideoDims.height >= targetH * 0.9;
                return (
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-semibold ${
                      metTarget
                        ? 'bg-emerald-50 text-emerald-800'
                        : 'bg-amber-50 text-amber-800'
                    }`}
                  >
                    {metTarget ? (
                      <CheckCircle2 className="size-3.5" />
                    ) : (
                      <AlertTriangle className="size-3.5" />
                    )}
                    {metTarget
                      ? `${t('qualityVerifiedBadge')}: ${actualResolution}`
                      : t('qualityLowerThanRequested', {
                          actual: actualResolution,
                          target: `${targetH}p`,
                        })}
                  </span>
                );
              })()
            ) : actualResolution ? (
              <span className="rounded-md bg-muted px-2 py-1 text-[11px] font-medium text-muted-foreground">
                {actualResolution}
              </span>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={refreshing || busy}
              onClick={() => void handleRefreshAll()}
            >
              <RefreshCw className={`size-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              {t('refreshCamera')}
            </Button>
            {hostBroadcasting && (
              <>
                {!isRecording ? (
                  <>
                    {broadcastMode !== 'audio' && (
                      <select
                        aria-label="Recording size preset"
                        value={recordingPreset}
                        onChange={(e) => setRecordingPreset(e.target.value as RecordingPreset)}
                        className="h-9 rounded-lg border border-border bg-card px-2.5 text-xs font-medium text-foreground"
                      >
                        {(['compact', 'standard'] as RecordingPreset[]).map((p) => (
                          <option key={p} value={p}>
                            {t(RECORDING_PRESET_SPECS[p].labelKey)}
                          </option>
                        ))}
                      </select>
                    )}
                    <Button type="button" variant="outline" onClick={startRecording}>
                      <CircleDot className="size-4 text-rose-600" />
                      {t('startRecording')}
                    </Button>
                  </>
                ) : (
                  <Button
                    type="button"
                    variant="primary"
                    onClick={stopRecording}
                    className="bg-rose-600 text-white hover:bg-rose-700"
                  >
                    <Square className="size-3.5 fill-current animate-pulse" />
                    {t('stopRecording')} · {String(Math.floor(recordingSeconds / 60)).padStart(2, '0')}:
                    {String(recordingSeconds % 60).padStart(2, '0')}
                  </Button>
                )}
                <Button
                  type="button"
                  variant={penEnabled ? 'primary' : 'outline'}
                  onClick={() => setPenEnabled((v) => !v)}
                >
                  <PenTool className="size-4" />
                  {penEnabled ? t('penDrawOn') : t('penDrawOff')}
                </Button>
                {canModeratePortal && (
                  <div className="flex items-center gap-1.5">
                    <select
                      aria-label={t('captionLangLabel')}
                      value={captionLang}
                      onChange={(e) => void handleCaptionLangChange(e.target.value as CaptionLangOption)}
                      className="h-9 max-w-[165px] rounded-lg border border-border bg-card px-2.5 text-xs font-medium text-foreground"
                    >
                      <option value="auto">{t('captionLangAuto')}</option>
                      <option value="am-ET">{t('captionLangAm')}</option>
                      <option value="ar-SA">{t('captionLangAr')}</option>
                      <option value="en-US">{t('captionLangEn')}</option>
                    </select>
                    <Button
                      type="button"
                      variant={captionsEnabled ? 'primary' : 'outline'}
                      onClick={() => void handleToggleCaptions(!captionsEnabled)}
                      className={captionsEnabled ? 'bg-emerald-600 text-white hover:bg-emerald-700' : ''}
                    >
                      <Captions className="size-4" />
                      {captionsEnabled ? t('captionsOn') : t('captionsOff')}
                    </Button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {canEdit && hostBroadcasting && (penEnabled || annotations.length > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/35 bg-amber-500/10 px-4 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-semibold text-foreground">{t('penAnnotation')}:</span>
            <div className="flex items-center gap-1.5">
              {PEN_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={c}
                  onClick={() => {
                    setPenColor(c);
                    setPenEnabled(true);
                  }}
                  className={`size-5 rounded-full border transition-transform ${
                    penColor === c ? 'scale-125 ring-2 ring-primary' : 'border-black/25'
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
            <div className="flex items-center gap-1.5 border-l border-border pl-2.5">
              {PEN_WIDTHS.map((w, idx) => (
                <button
                  key={w}
                  type="button"
                  onClick={() => {
                    setPenWidth(w);
                    setPenEnabled(true);
                  }}
                  className={`flex size-6 items-center justify-center rounded-md border ${
                    penWidth === w ? 'border-primary bg-primary/15' : 'border-border bg-card'
                  }`}
                >
                  <span
                    className="rounded-full bg-foreground"
                    style={{ width: `${(idx + 1) * 4}px`, height: `${(idx + 1) * 4}px` }}
                  />
                </button>
              ))}
            </div>
            <span className="hidden text-muted-foreground md:inline">{t('penDrawHint')}</span>
          </div>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={annotations.length === 0}
              onClick={() => void handleAnnotationAction('undo')}
            >
              <RotateCcw className="size-3.5" />
              {t('undoStroke')}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={annotations.length === 0}
              onClick={() => void handleAnnotationAction('clear')}
            >
              <Trash2 className="size-3.5" />
              {t('clearAnnotations')}
            </Button>
          </div>
        </div>
      )}

      {canEdit && hostBroadcasting && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-primary/40 bg-primary/10 px-4 py-3 text-xs font-medium text-foreground">
          <div className="flex flex-wrap items-center gap-3">
            <span>{t('hostStudioTip')}</span>
            {!micMuted && (
              <span className="inline-flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800">
                <Mic className="size-3" />
                {t('micSignalLive')}
                <span className="inline-block h-2 w-14 overflow-hidden rounded bg-emerald-200">
                  <span
                    className="block h-full bg-emerald-600 transition-all duration-100"
                    style={{ width: `${Math.max(12, micLevel)}%` }}
                  />
                </span>
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canModeratePortal && (
              <Button
                type="button"
                variant={allowAllStage ? 'primary' : 'outline'}
                onClick={() => void handleToggleViewerStage({ all: true, allowed: !allowAllStage })}
                className={allowAllStage ? 'bg-emerald-600 text-white hover:bg-emerald-700' : ''}
              >
                {allowAllStage ? <Mic className="size-4" /> : <MicOff className="size-4" />}
                {allowAllStage ? t('followerStageAllOn') : t('followerStageAllOff')}
              </Button>
            )}
            <Button type="button" variant="outline" onClick={toggleMic}>
              {micMuted ? <MicOff className="size-4 text-rose-600" /> : <Mic className="size-4" />}
              {micMuted ? t('unmuteMic') : t('muteMic')}
            </Button>
            {broadcastMode === 'camera' && (
              <Button type="button" variant="outline" onClick={toggleCam}>
                {camOff ? <VideoOff className="size-4 text-rose-600" /> : <Video className="size-4" />}
                {camOff ? t('cameraOn') : t('cameraOff')}
              </Button>
            )}
          </div>
        </div>
      )}

      <Card className="overflow-hidden border-rose-500/35 p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-rose-500/5 px-5 py-3.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <span
              className={`inline-flex items-center gap-1.5 rounded px-2.5 py-0.5 text-[11px] font-bold tracking-wide text-white ${
                isLive ? 'bg-rose-600' : 'bg-muted-foreground'
              }`}
            >
              <Radio className={`size-3 ${isLive ? 'animate-pulse' : ''}`} />
              {isLive ? t('liveNowBadge') : t('streamOfflineAdminOnly')}
            </span>
            <h2 className="font-display text-lg font-semibold text-foreground">
              {lang === 'en' ? liveStream.title_en : liveStream.title_am}
            </h2>
          </div>
          {isLive && (
            <div className="flex flex-wrap items-center gap-3 text-xs font-medium text-primary">
              {!resolvedEmbed.src && (hostBroadcasting || hostActive) && (hostFingerprint || fingerprint) && (
                <span className="inline-flex items-center gap-1.5 rounded bg-primary/10 px-2 py-0.5 font-semibold text-primary">
                  <ShieldCheck className="size-3.5" />
                  {t('e2eeLiveBadge')}
                </span>
              )}
              {(hostBroadcasting || hostActive) && (
                <span className="inline-flex items-center gap-1.5 rounded bg-rose-500/10 px-2.5 py-0.5 font-semibold text-rose-600">
                  <Users className="size-3.5" />
                  {viewerCount} {t('viewersWatching')}
                </span>
              )}
              {liveSpeedKbps !== null && (hostBroadcasting || hostActive) && (
                <span className="inline-flex items-center gap-1 rounded bg-muted px-2 py-0.5 text-[11px] font-semibold text-foreground">
                  <Gauge className="size-3 text-primary" />
                  {liveSpeedKbps >= 1000
                    ? `${(liveSpeedKbps / 1000).toFixed(1)} Mbps`
                    : `${liveSpeedKbps} kbps`}
                </span>
              )}
              <span className="inline-flex items-center gap-1.5">
                <Users className="size-3.5" />
                {t('noInviteRequired')}
              </span>
            </div>
          )}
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
              title={lang === 'en' ? liveStream.title_en : liveStream.title_am}
              allow="camera; microphone; fullscreen; display-capture; autoplay; picture-in-picture"
              allowFullScreen
              className="h-full w-full border-0"
            />
            <button
              type="button"
              onClick={toggleFullscreen}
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
        ) : hostBroadcasting ? (
          <div
            ref={stageRef}
            className={
              isFullscreen
                ? 'fixed inset-0 z-[90] flex h-[100dvh] w-[100dvw] items-center justify-center bg-black'
                : 'relative aspect-video w-full bg-black'
            }
          >
            <video
              ref={attachLocalVideoRef}
              onLoadedMetadata={syncLocalVideoMetrics}
              autoPlay
              playsInline
              muted
              className={
                broadcastMode === 'audio'
                  ? 'hidden'
                  : `h-full w-full ${fillScreen ? 'object-cover' : 'object-contain'} ${broadcastMode === 'camera' ? '-scale-x-100' : ''}`
              }
            />
            {broadcastMode === 'audio' && (
              <div className="bg-hero flex h-full w-full flex-col items-center justify-center px-6 text-center text-white">
                <img
                  src={CENTER_LOGO_URL}
                  alt={t('appName')}
                  referrerPolicy="no-referrer"
                  className="mb-4 size-24 sm:size-28 rounded-2xl bg-white p-0 object-cover shadow-lift ring-2 ring-gold"
                />
                <span className="inline-flex items-center gap-2 rounded-lg bg-rose-600/95 px-3 py-1 text-xs font-bold text-white">
                  <Mic className="size-3.5 animate-pulse" />
                  {localStream && localStream.getAudioTracks().length === 0
                    ? t('followerListenOnlyHost')
                    : t('audioLiveFallback')}
                </span>
                <h3 className="mt-3 font-display text-xl font-semibold">
                  {lang === 'en' ? liveStream.title_en : liveStream.title_am}
                </h3>
              </div>
            )}
            {noFrameAlert && broadcastMode === 'camera' && !camOff && (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-black/75 px-6 text-center text-white">
                <AlertTriangle className="size-8 text-amber-400" />
                <p className="max-w-md text-sm font-medium">{t('cameraNoVideoSignal')}</p>
                <Button
                  type="button"
                  disabled={refreshing}
                  onClick={() => void handleRefreshAll()}
                >
                  <RefreshCw className={`size-4 ${refreshing ? 'animate-spin' : ''}`} />
                  {t('refreshCamera')}
                </Button>
              </div>
            )}
            <LivePenCanvas
              strokes={annotations}
              interactive={penEnabled}
              color={penColor}
              strokeWidth={penWidth}
              onCommitStroke={(s) => void handleCommitStroke(s)}
              className="absolute inset-0 h-full w-full"
            />
            <div className="pointer-events-none absolute left-4 top-4 flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-2 rounded-lg bg-rose-600/95 px-3 py-1.5 text-xs font-bold text-white shadow-soft">
                <Radio className="size-3.5 animate-pulse" />
                {t('liveNowBadge')} ·{' '}
                {broadcastMode === 'screen'
                  ? t('shareScreenLive')
                  : broadcastMode === 'audio'
                    ? t('audioLiveFallback')
                    : actualVideoDims
                      ? `${actualVideoDims.height}p`
                      : CAMERA_QUALITY_SPECS[cameraQuality].width >= 1920
                        ? '1080p'
                        : CAMERA_QUALITY_SPECS[cameraQuality].width >= 1280
                          ? '720p'
                          : '480p'}
              </span>
              {actualResolution && broadcastMode !== 'audio' && (
                <span className="inline-flex items-center gap-1 rounded-lg bg-black/75 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-300 shadow-soft">
                  <CheckCircle2 className="size-3.5" />
                  {actualResolution}
                </span>
              )}
              {isRecording && (
                <span className="inline-flex items-center gap-1.5 rounded-lg bg-black/80 px-3 py-1.5 text-xs font-bold text-rose-400 shadow-soft">
                  <CircleDot className="size-3.5 animate-pulse text-rose-500" />
                  REC {String(Math.floor(recordingSeconds / 60)).padStart(2, '0')}:
                  {String(recordingSeconds % 60).padStart(2, '0')}
                </span>
              )}
              {micMuted && (
                <span className="inline-flex items-center gap-1.5 rounded-lg bg-black/80 px-3 py-1.5 text-xs font-semibold text-amber-300">
                  <MicOff className="size-3.5" />
                  {t('muteMic')}
                </span>
              )}
            </div>
            {showSubtitleOverlay &&
              captionState.active &&
              (captionState.interimText || captionState.entries[captionState.entries.length - 1]?.text) && (
                <div className="pointer-events-none absolute inset-x-4 bottom-4 z-10 flex justify-center">
                  <p className="max-w-[92%] rounded-xl bg-black/80 px-3.5 py-2 text-center text-xs font-medium leading-relaxed text-white shadow-lift backdrop-blur md:text-sm">
                    {captionState.interimText || captionState.entries[captionState.entries.length - 1]?.text}
                  </p>
                </div>
              )}
            <div
              style={
                isFullscreen
                  ? { top: 'max(12px, env(safe-area-inset-top))', right: 'max(12px, env(safe-area-inset-right))' }
                  : undefined
              }
              className="absolute right-3 top-3 z-30 flex items-center gap-2"
            >
              {isFullscreen && broadcastMode !== 'audio' && (
                <button
                  type="button"
                  onClick={toggleFillScreen}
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
                onClick={toggleFullscreen}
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
        ) : !effectiveIsLive ? (
          <div className="flex flex-col items-center justify-center bg-muted/30 px-6 py-16 text-center">
            <img
              src={CENTER_LOGO_URL}
              alt={t('appName')}
              referrerPolicy="no-referrer"
              className="mb-5 size-24 sm:size-28 rounded-2xl bg-white p-0 object-cover shadow-soft ring-2 ring-[#C89B26]"
            />
            <h3 className="font-display text-2xl font-semibold text-foreground">
              {t('streamOfflineAdminOnly')}
            </h3>
            <p className="mt-2 max-w-md text-sm text-muted-foreground">
              {t('streamOfflineAdminOnlyDesc')}
            </p>
            {canEdit && (
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                {isManager && effectiveRoomId === 'main' && (
                  <Button disabled={busy} onClick={() => toggleStreamLive(true)}>
                    <Play className="size-4 fill-current" />
                    {t('startStreamNow')}
                  </Button>
                )}
                <Button disabled={busy} onClick={() => void startBroadcast('screen')}>
                  <MonitorUp className="size-4" />
                  {lang === 'am' ? 'ስክሪን ሼር + እስክሪብቶ' : `${t('shareScreenLive')} + Pen`}
                </Button>
                <Button variant="outline" disabled={busy} onClick={() => void startBroadcast('whiteboard')}>
                  <PenTool className="size-4" />
                  {lang === 'am' ? 'ነጭ ሰሌዳ + እስክሪብቶ' : 'Whiteboard + Pen'}
                </Button>
                <Button variant="outline" disabled={busy} onClick={() => void startBroadcast('camera')}>
                  <Video className="size-4" />
                  {t('broadcastFromHere')}
                </Button>
              </div>
            )}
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
                  alt={lang === 'en' ? liveStream.title_en : liveStream.title_am}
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
                    className="mb-4 size-24 sm:size-28 rounded-2xl bg-white p-0 object-cover shadow-lift ring-2 ring-gold"
                  />
                  <span className="inline-flex items-center gap-2 rounded-lg bg-emerald-600/95 px-3 py-1 text-xs font-bold text-white">
                    <Volume2 className="size-3.5 animate-pulse" />
                    {hostMode === 'audio' ? t('audioLiveFallback') : t('viewerAudioReady')}
                  </span>
                  <h3 className="mt-3 font-display text-xl font-semibold">
                    {lang === 'en' ? liveStream.title_en : liveStream.title_am}
                  </h3>
                  <p className="mt-1 text-xs opacity-85">{t('viewerAudioReady')}</p>
                </div>
              )}
              <LivePenCanvas
                strokes={annotations}
                interactive={false}
                color={penColor}
                strokeWidth={penWidth}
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
              {showSubtitleOverlay &&
                captionState.active &&
                (captionState.interimText || captionState.entries[captionState.entries.length - 1]?.text) && (
                  <div className="pointer-events-none absolute inset-x-4 bottom-14 z-10 flex justify-center">
                    <p className="max-w-[92%] rounded-xl bg-black/80 px-3.5 py-2 text-center text-xs font-medium leading-relaxed text-white shadow-lift backdrop-blur md:text-sm">
                      {captionState.interimText || captionState.entries[captionState.entries.length - 1]?.text}
                    </p>
                  </div>
                )}
              {needsUnmute && !viewerEchoGuarded && (
                <button
                  type="button"
                  onClick={handleUnmuteViewer}
                  className="absolute bottom-14 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-xl bg-rose-600 px-5 py-3 text-sm font-semibold text-white shadow-lift transition-colors hover:bg-rose-700"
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
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-amber-200 bg-amber-50 px-4 py-2 text-xs">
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
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-muted/30 px-4 py-2.5 text-xs">
              {(remoteStream || relayUrl) && (
                <div className="flex flex-wrap items-center gap-2">
                  <Gauge className="size-3.5 text-primary" />
                  <span className="font-semibold text-foreground">{t('playbackSpeed')}:</span>
                  {PLAYBACK_SPEEDS.map((spd) => (
                    <button
                      key={spd}
                      type="button"
                      onClick={() => setPlaybackSpeed(spd)}
                      className={`rounded-md px-2.5 py-1 font-semibold transition-colors ${
                        playbackSpeed === spd
                          ? 'bg-primary text-primary-foreground'
                          : 'bg-card text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {spd}x
                    </button>
                  ))}
                </div>
              )}
              {liveSpeedKbps !== null && (
                <span className="font-medium text-muted-foreground">
                  {t('liveBitrateLabel')}:{' '}
                  <strong className="text-foreground">
                    {liveSpeedKbps >= 1000
                      ? `${(liveSpeedKbps / 1000).toFixed(1)} Mbps`
                      : `${liveSpeedKbps} kbps`}
                  </strong>
                </span>
              )}
            </div>
          </div>
        ) : (
          <div className="bg-hero relative flex flex-col items-center justify-center px-6 py-16 text-center text-white">
            <img
              src={CENTER_LOGO_URL}
              alt={t('appName')}
              referrerPolicy="no-referrer"
              className="mb-5 size-24 sm:size-28 rounded-2xl bg-white p-0 object-cover shadow-lift ring-2 ring-gold"
            />
            <span className="inline-flex items-center gap-2 rounded-lg bg-rose-600/95 px-3 py-1 text-xs font-bold tracking-wider text-white">
              <Radio className="size-3.5 animate-pulse" />
              {hostActive ? t('liveNowBadge') : t('waitingForHostCamera')}
            </span>
            <h3 className="mt-4 max-w-xl font-display text-2xl font-semibold md:text-3xl">
              {lang === 'en' ? liveStream.title_en : liveStream.title_am}
            </h3>
            <p className="mt-2 max-w-lg text-sm opacity-90">
              {hostActive ? t('viewerConnectingStream') : t('waitingForHostCamera')}
            </p>
            {canEdit && (
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                <Button disabled={busy} onClick={() => void startBroadcast('screen')}>
                  <MonitorUp className="size-4" />
                  {lang === 'am' ? 'ስክሪን ሼር + እስክሪብቶ' : `${t('shareScreenLive')} + Pen`}
                </Button>
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => void startBroadcast('whiteboard')}
                  className="border-white/30 bg-white/10 text-white hover:bg-white/20"
                >
                  <PenTool className="size-4" />
                  {lang === 'am' ? 'ነጭ ሰሌዳ + እስክሪብቶ' : 'Whiteboard + Pen'}
                </Button>
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => void startBroadcast('camera')}
                  className="border-white/30 bg-white/10 text-white hover:bg-white/20"
                >
                  <Video className="size-4" />
                  {t('broadcastFromHere')}
                </Button>
              </div>
            )}
          </div>
        )}
      </Card>

      {(captionState.active || captionState.entries.length > 0 || (canModeratePortal && hostBroadcasting)) && (
        <Card className="space-y-3 border-emerald-500/30">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Captions className="size-4 text-primary" />
              <h3 className="font-display text-base font-semibold text-foreground">
                {t('liveCaptionsTitle')}
              </h3>
              {captionState.active && (
                <span className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                  <span className="size-1.5 animate-pulse rounded-full bg-emerald-600" />
                  LIVE
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {canModeratePortal && hostBroadcasting && (
                <Button
                  type="button"
                  variant={captionsEnabled ? 'primary' : 'outline'}
                  onClick={() => void handleToggleCaptions(!captionsEnabled)}
                  className={captionsEnabled ? 'bg-emerald-600 text-white hover:bg-emerald-700' : ''}
                >
                  <Captions className="size-4" />
                  {captionsEnabled ? t('captionsOn') : t('captionsOff')}
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                onClick={() => setShowSubtitleOverlay((v) => !v)}
              >
                <Captions className="size-3.5" />
                {showSubtitleOverlay ? t('captionShowSubtitles') : t('captionHideSubtitles')}
              </Button>
              {captionState.entries.length > 0 && (
                <>
                  <Button type="button" variant="outline" onClick={() => void handleCopyTranscript()}>
                    {copiedCaptions ? <Check className="size-3.5 text-emerald-600" /> : <Copy className="size-3.5" />}
                    {copiedCaptions ? t('captionCopiedNotice') : t('captionCopyBtn')}
                  </Button>
                  <Button type="button" variant="outline" onClick={handleDownloadTranscript}>
                    <Download className="size-3.5" />
                    {t('captionDownloadBtn')}
                  </Button>
                  {canEdit && (
                    <Button type="button" variant="outline" onClick={() => void handleClearCaptions()}>
                      <Trash2 className="size-3.5" />
                      {t('captionClearBtn')}
                    </Button>
                  )}
                </>
              )}
            </div>
          </div>
          <div
            ref={transcriptBoxRef}
            className="max-h-60 space-y-2 overflow-y-auto rounded-xl border border-border bg-muted/20 p-4 text-sm leading-relaxed"
          >
            {captionState.entries.length === 0 && !captionState.interimText ? (
              <p className="text-xs italic text-muted-foreground">
                {captionState.active ? t('captionListeningNote') : t('captionEmptyNote')}
              </p>
            ) : (
              <>
                {captionState.entries.map((entry) => (
                  <p key={entry.id} className="text-foreground">
                    <span className="mr-2 font-mono text-[11px] text-muted-foreground">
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
                  <p className="italic text-primary">{captionState.interimText}</p>
                )}
              </>
            )}
          </div>
        </Card>
      )}

      {canEdit &&
        hostBroadcasting &&
        (followerStreams.length > 0 || allowAllStage || viewers.some((v) => v.stageAllowed)) && (
        <Card className="space-y-4 border-emerald-500/35">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Volume2 className="size-4 text-emerald-600" />
              <h3 className="font-display text-base font-semibold text-foreground">
                {t('followersOnStageTitle')} ({followerStreams.length})
              </h3>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {followerAudioBlocked && (
                <Button
                  type="button"
                  onClick={handleUnmuteFollowersAudio}
                  className="bg-rose-600 text-white hover:bg-rose-700"
                >
                  <Volume2 className="size-4" />
                  {t('tapToHearFollowers')}
                </Button>
              )}
              <Button
                type="button"
                variant={allowAllStage ? 'primary' : 'outline'}
                onClick={() => void handleToggleViewerStage({ all: true, allowed: !allowAllStage })}
                className={allowAllStage ? 'bg-emerald-600 text-white hover:bg-emerald-700' : ''}
              >
                {allowAllStage ? <Mic className="size-4" /> : <MicOff className="size-4" />}
                {allowAllStage ? t('followerStageAllOn') : t('followerStageAllOff')}
              </Button>
            </div>
          </div>

          {followerStreams.length === 0 ? (
            <p className="rounded-xl border border-dashed border-emerald-500/35 bg-emerald-500/5 px-4 py-6 text-center text-xs font-medium text-muted-foreground">
              {t('followersOnStageWaiting')}
            </p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {followerStreams.map((f) => (
                <FollowerStageTile
                  key={f.peerId}
                  follower={f}
                  audioCtxRef={stageAudioCtxRef}
                  registerAudioEl={registerFollowerAudioEl}
                  onBlockedChange={handleFollowerBlockedChange}
                  onTurnOff={(uid) => void handleToggleViewerStage({ userId: uid, allowed: false })}
                  onBadgeLabel={t('followerStageOnBadge')}
                  turnOffLabel={t('followerStageTurnOff')}
                  audioOnlyLabel={t('followerStageAudioOnly')}
                  audioReadyLabel={t('followerStageAudioReady')}
                  noAudioTrackLabel={t('followerStageNoAudioTrack')}
                  tapToHearLabel={t('followerTapTileToHear')}
                  muteSpeakerLabel={t('muteFollowerAudio')}
                  unmuteSpeakerLabel={t('unmuteFollowerAudio')}
                />
              ))}
            </div>
          )}
        </Card>
      )}

      {!canEdit && isLive && hostActive && !resolvedEmbed.src && (
        <Card
          className={`space-y-3 ${
            viewerStageAllowed
              ? 'border-emerald-500/45 bg-emerald-500/5'
              : 'border-border bg-muted/20'
          }`}
        >
          {viewerStageAllowed ? (
            viewerStageActive ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  {viewerStageStream && viewerStageStream.getVideoTracks().length > 0 && !viewerStageCamOff ? (
                    <video
                      ref={viewerStageVideoRef}
                      autoPlay
                      playsInline
                      muted
                      className="h-14 w-20 rounded-lg border border-emerald-500/40 bg-black object-cover -scale-x-100"
                    />
                  ) : (
                    <div className="flex h-14 w-14 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700">
                      <Mic className="size-6" />
                    </div>
                  )}
                  <div className="space-y-1">
                    <p className="text-xs font-semibold text-emerald-800">
                      {t('viewerStageAllowedBanner')}
                    </p>
                    {!viewerStageMicMuted && (
                      <div className="flex items-center gap-2 text-[11px] font-medium text-muted-foreground">
                        <Mic className="size-3 text-emerald-600" />
                        <span className="inline-block h-2 w-20 overflow-hidden rounded bg-emerald-200">
                          <span
                            className="block h-full bg-emerald-600 transition-all duration-100"
                            style={{ width: `${Math.max(12, viewerStageMicLevel)}%` }}
                          />
                        </span>
                      </div>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="button" variant="outline" onClick={toggleViewerStageMic}>
                    {viewerStageMicMuted ? (
                      <MicOff className="size-4 text-rose-600" />
                    ) : (
                      <Mic className="size-4 text-emerald-600" />
                    )}
                    {viewerStageMicMuted ? t('unmuteMic') : t('muteMic')}
                  </Button>
                  {viewerStageStream && viewerStageStream.getVideoTracks().length > 0 && (
                    <Button type="button" variant="outline" onClick={toggleViewerStageCam}>
                      {viewerStageCamOff ? (
                        <VideoOff className="size-4 text-rose-600" />
                      ) : (
                        <Video className="size-4 text-emerald-600" />
                      )}
                      {viewerStageCamOff ? t('cameraOn') : t('cameraOff')}
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setViewerStagePaused(true);
                      stopViewerStage(true);
                    }}
                  >
                    <Square className="size-3.5" />
                    {t('pauseMyMicCam')}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-emerald-800">
                    {viewerStagePaused ? t('viewerStagePausedNotice') : t('viewerStageTapToStart')}
                  </p>
                  {viewerStageError && (
                    <p className="text-xs font-medium text-rose-600">{viewerStageError}</p>
                  )}
                </div>
                <Button
                  type="button"
                  disabled={viewerStageBusy}
                  onClick={() => void startViewerStage()}
                  className="bg-emerald-600 text-white hover:bg-emerald-700"
                >
                  <Video className="size-4" />
                  {viewerStagePaused ? t('resumeMyMicCam') : t('viewerStageTapToStart')}
                </Button>
              </div>
            )
          ) : (
            <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-2 font-medium">
                <MicOff className="size-4" />
                {t('viewerStageOffNotice')}
              </span>
              {viewerStageNoticeOff && (
                <span className="rounded bg-muted px-2 py-0.5 text-[11px] font-semibold">
                  OFF
                </span>
              )}
            </div>
          )}
        </Card>
      )}

      {(canModeratePortal || activePoll) && (
        <div className={`grid gap-6 ${canModeratePortal ? 'lg:grid-cols-2' : ''}`}>
          {(canModeratePortal || activePoll) && (
            <Card className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <BarChart2 className="size-4 text-primary" />
                  <h3 className="font-display text-base font-semibold text-foreground">
                    {t('livePollTitle')}
                  </h3>
                </div>
                {canModeratePortal && activePoll && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={pollBusy}
                      onClick={() => void handleManagePoll(activePoll.isOpen ? 'close' : 'reopen')}
                    >
                      {activePoll.isOpen ? t('closePoll') : t('reopenPoll')}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={pollBusy}
                      onClick={() => void handleManagePoll('clear')}
                    >
                      <Trash2 className="size-3.5" />
                      {t('clearPoll')}
                    </Button>
                  </div>
                )}
              </div>

              {activePoll && (
                <div className="space-y-3 rounded-xl border border-border bg-muted/25 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-semibold text-foreground">{activePoll.question}</p>
                    <span className="rounded bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary">
                      {activePoll.totalVotes} {t('pollVotes')}
                      {!activePoll.isOpen ? ` · ${t('pollClosed')}` : ''}
                    </span>
                  </div>
                  {viewerMuted && !canModeratePortal && (
                    <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-700">
                      {t('mutedByAdminPollNote')}
                    </p>
                  )}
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
                          disabled={pollBusy || !activePoll.isOpen || (viewerMuted && !canModeratePortal)}
                          onClick={() => void handleVotePoll(opt.id)}
                          className={`relative w-full overflow-hidden rounded-xl border px-3.5 py-2.5 text-left text-sm transition-colors ${
                            isMine
                              ? 'border-primary bg-primary/10 font-semibold'
                              : 'border-border bg-card hover:bg-muted/60'
                          } disabled:cursor-default`}
                        >
                          <div
                            className="pointer-events-none absolute inset-y-0 left-0 bg-primary/15 transition-all duration-300"
                            style={{ width: `${pct}%` }}
                          />
                          <div className="relative flex items-center justify-between gap-2">
                            <span>
                              {opt.text}
                              {isMine && (
                                <span className="ml-2 rounded bg-primary px-1.5 py-0.5 text-[10px] font-bold text-primary-foreground">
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

              {canModeratePortal && (
                <form onSubmit={handleCreatePoll} className="space-y-3 border-t border-border pt-3">
                  <p className="text-xs font-semibold text-muted-foreground">{t('createPoll')}</p>
                  <Input
                    value={pollQuestion}
                    onChange={(e) => setPollQuestion(e.target.value)}
                    placeholder={t('pollQuestion')}
                  />
                  <div className="space-y-2">
                    {pollOptions.map((opt, idx) => (
                      <div key={idx} className="flex items-center gap-2">
                        <Input
                          value={opt}
                          onChange={(e) => {
                            const next = [...pollOptions];
                            next[idx] = e.target.value;
                            setPollOptions(next);
                          }}
                          placeholder={`${t('pollOption')} ${idx + 1}`}
                        />
                        {pollOptions.length > 2 && (
                          <button
                            type="button"
                            onClick={() => setPollOptions((prev) => prev.filter((_, i) => i !== idx))}
                            className="rounded-lg p-2 text-muted-foreground hover:bg-muted hover:text-foreground"
                          >
                            <Trash2 className="size-4" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {pollOptions.length < 5 ? (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setPollOptions((prev) => [...prev, ''])}
                      >
                        <Plus className="size-3.5" />
                        {t('addPollOption')}
                      </Button>
                    ) : (
                      <span />
                    )}
                    <Button
                      type="submit"
                      disabled={
                        pollBusy ||
                        !pollQuestion.trim() ||
                        pollOptions.filter((o) => o.trim()).length < 2
                      }
                    >
                      {t('launchPoll')}
                    </Button>
                  </div>
                </form>
              )}
            </Card>
          )}

          {canModeratePortal && (
            <Card className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Users className="size-4 text-primary" />
                  <h3 className="font-display text-base font-semibold text-foreground">
                    {t('liveFollowersTitle')} ({viewerCount})
                  </h3>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant={allowAllStage ? 'primary' : 'outline'}
                    onClick={() =>
                      void handleToggleViewerStage({ all: true, allowed: !allowAllStage })
                    }
                    className={allowAllStage ? 'bg-emerald-600 text-white hover:bg-emerald-700' : ''}
                  >
                    {allowAllStage ? <Mic className="size-4" /> : <MicOff className="size-4" />}
                    {allowAllStage ? t('followerStageAllOn') : t('followerStageAllOff')}
                  </Button>
                  <Button
                    type="button"
                    variant={muteAllViewers ? 'primary' : 'outline'}
                    onClick={() =>
                      void handleToggleMuteViewer({ all: true, muted: !muteAllViewers })
                    }
                  >
                    {muteAllViewers ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />}
                    {muteAllViewers ? t('unmuteAllFollowers') : t('muteAllFollowers')}
                  </Button>
                </div>
              </div>
              {viewers.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-xs text-muted-foreground">
                  {t('noFollowersYet')}
                </p>
              ) : (
                <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                  {viewers.map((v) => {
                    const isGuest = v.userId.startsWith('guest-');
                    const isStageOn = Boolean(v.stageAllowed);
                    return (
                      <div
                        key={v.userId}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-muted/20 px-3.5 py-2.5 text-sm"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-medium text-foreground">{v.name}</p>
                          <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
                            {isGuest ? 'Guest' : v.role}
                            {!isGuest
                              ? isStageOn
                                ? ` · ${t('followerStageOnBadge')}`
                                : ` · ${t('followerStageOffBadge')}`
                              : ''}
                            {v.muted ? ` · ${t('followerMutedBadge')}` : ''}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {!isGuest && (
                            <Button
                              type="button"
                              size="sm"
                              variant={isStageOn ? 'primary' : 'outline'}
                              onClick={() =>
                                void handleToggleViewerStage({
                                  userId: v.userId,
                                  allowed: !isStageOn,
                                })
                              }
                              className={
                                isStageOn ? 'bg-emerald-600 text-white hover:bg-emerald-700' : ''
                              }
                            >
                              {isStageOn ? (
                                <Video className="size-3.5" />
                              ) : (
                                <VideoOff className="size-3.5" />
                              )}
                              {isStageOn ? 'ON' : 'OFF'}
                            </Button>
                          )}
                          <Button
                            type="button"
                            size="sm"
                            variant={v.muted ? 'primary' : 'outline'}
                            onClick={() =>
                              void handleToggleMuteViewer({ userId: v.userId, muted: !v.muted })
                            }
                          >
                            {v.muted ? (
                              <Volume2 className="size-3.5" />
                            ) : (
                              <VolumeX className="size-3.5" />
                            )}
                            {v.muted ? t('unmuteFollower') : t('muteFollower')}
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>
          )}
        </div>
      )}

      {canEdit && recordings.length > 0 && (
        <Card className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CircleDot className="size-4 text-rose-600" />
              <h3 className="font-display text-base font-semibold text-foreground">
                {t('recordedSessions')} ({recordings.length})
              </h3>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <Gauge className="size-3.5 text-primary" />
              <span className="font-semibold text-muted-foreground">{t('playbackSpeed')}:</span>
              {PLAYBACK_SPEEDS.map((spd) => (
                <button
                  key={spd}
                  type="button"
                  onClick={() => setPlaybackSpeed(spd)}
                  className={`rounded-md px-2 py-1 font-semibold ${
                    playbackSpeed === spd
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-muted text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {spd}x
                </button>
              ))}
            </div>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            {recordings.map((clip) => {
              const ext = getRecordingExtension(clip.mimeType);
              const fmtLabel = getRecordingFormatLabel(clip.mimeType);
              const isAudioClip =
                clip.mode === 'audio' && clip.mimeType.toLowerCase().startsWith('audio/');
              const mbText =
                clip.sizeBytes < 1024 * 1024
                  ? `${Math.max(1, Math.round(clip.sizeBytes / 1024))} KB`
                  : `${(clip.sizeBytes / (1024 * 1024)).toFixed(1)} MB`;
              return (
                <div key={clip.id} className="overflow-hidden rounded-xl border border-border bg-card">
                  {isAudioClip ? (
                    <div className="flex flex-col items-center justify-center gap-3 bg-emerald-950/90 px-4 py-6">
                      <div className="flex items-center gap-2 text-xs font-semibold text-emerald-100">
                        <Mic className="size-4 text-emerald-300" />
                        <span>{t('audioLiveFallback')}</span>
                      </div>
                      <audio
                        src={clip.url}
                        controls
                        ref={(el) => {
                          if (el) {
                            try {
                              el.playbackRate = playbackSpeed;
                            } catch {
                              // ignore
                            }
                          }
                        }}
                        className="w-full"
                      />
                    </div>
                  ) : (
                    <video
                      src={clip.url}
                      controls
                      playsInline
                      ref={(el) => {
                        if (el) {
                          try {
                            el.playbackRate = playbackSpeed;
                          } catch {
                            // ignore
                          }
                        }
                      }}
                      className="aspect-video w-full bg-black object-contain"
                    />
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs">
                    <span className="font-medium text-muted-foreground">
                      {Math.floor(clip.durationSec / 60)}m {clip.durationSec % 60}s · {mbText} ·{' '}
                      {fmtLabel}
                    </span>
                    <div className="flex items-center gap-2">
                      <a
                        href={clip.url}
                        download={`alfewz-live-${clip.createdAt.slice(0, 16).replace(/[:T]/g, '-')}.${ext}`}
                        className="inline-flex items-center gap-1 rounded-lg bg-primary px-3 py-1.5 font-semibold text-primary-foreground hover:opacity-95"
                      >
                        <Download className="size-3.5" />
                        {isAudioClip ? t('downloadAudioRecording') : t('downloadRecording')}
                      </a>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => handleDeleteRecording(clip.id)}
                      >
                        <Trash2 className="size-3.5" />
                        {t('deleteRecording')}
                      </Button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {canEdit && (
        <Modal open={editModal} onClose={() => setEditModal(false)} title={t('editLiveStream')}>
          <form onSubmit={handleSave} className="space-y-4">
            <Field label={t('streamTitleAm')}>
              <Input
                required
                value={form.title_am}
                onChange={(e) => setForm({ ...form, title_am: e.target.value })}
              />
            </Field>
            <Field label={t('streamTitleEn')}>
              <Input
                required
                value={form.title_en}
                onChange={(e) => setForm({ ...form, title_en: e.target.value })}
              />
            </Field>
            <Field label={t('streamUrl')}>
              <Input
                type="url"
                required
                value={form.url}
                onChange={(e) => setForm({ ...form, url: e.target.value })}
                placeholder="https://streamyard.com/6nb4y3w24j"
              />
            </Field>
            <Field label={t('embedUrl')}>
              <Input
                type="url"
                value={form.embed_url}
                onChange={(e) => setForm({ ...form, embed_url: e.target.value })}
                placeholder="https://www.youtube.com/live/..."
              />
              <p className="mt-1 text-xs text-muted-foreground">{t('embedUrlHint')}</p>
            </Field>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setForm({ ...form, embed_url: '' })}
                className="text-xs font-semibold text-primary underline-offset-4 hover:underline"
              >
                {t('useOpenRoomHelper')}
              </button>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={form.is_live}
                  onChange={(e) => setForm({ ...form, is_live: e.target.checked })}
                />
                {t('streamLiveActive')}
              </label>
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setEditModal(false)}>
                {t('cancel')}
              </Button>
              <Button type="submit" disabled={busy}>
                {t('save')}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
