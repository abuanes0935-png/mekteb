import { resolveApiUrl } from './api.tsx';

export function buildSupportCallWsUrl(params: {
  mode: 'staff' | 'student' | 'caller';
  token?: string | null;
  role?: string | null;
  ref?: string | null;
  phone?: string | null;
}): string {
  const httpUrl = resolveApiUrl('/ws/support-call');
  let wsBase: string;
  if (/^https:\/\//i.test(httpUrl)) {
    wsBase = `wss://${httpUrl.slice('https://'.length)}`;
  } else if (/^http:\/\//i.test(httpUrl)) {
    wsBase = `ws://${httpUrl.slice('http://'.length)}`;
  } else {
    const proto =
      typeof window !== 'undefined' && window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const host = typeof window !== 'undefined' ? window.location.host : 'localhost:3000';
    wsBase = `${proto}//${host}${httpUrl.startsWith('/') ? httpUrl : `/${httpUrl}`}`;
  }
  const qs = new URLSearchParams();
  qs.set('mode', params.mode);
  if (params.token) qs.set('token', params.token);
  if (params.role) qs.set('role', params.role);
  if (params.ref) qs.set('ref', params.ref);
  if (params.phone) qs.set('phone', params.phone);
  return `${wsBase}?${qs.toString()}`;
}

// Gentle Web Audio tone synthesizer (no external MP3 files required)
class CallTonePlayer {
  private ctx: AudioContext | null = null;
  private timer: number | null = null;

  private ensureCtx(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    try {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      if (!this.ctx || this.ctx.state === 'closed') {
        this.ctx = new AC();
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    } catch {
      return null;
    }
  }

  private playToneBurst(freqs: number[], durationSec: number, gainPeak = 0.08) {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);
    gain.connect(ctx.destination);
    for (const freq of freqs) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);
      osc.connect(gain);
      osc.start(now);
      osc.stop(now + durationSec + 0.02);
    }
  }

  startIncomingRing() {
    this.stop();
    const ring = () => {
      this.playToneBurst([659.25, 880], 0.45, 0.09);
      window.setTimeout(() => {
        if (this.timer !== null) {
          this.playToneBurst([659.25, 880], 0.45, 0.09);
        }
      }, 550);
    };
    ring();
    this.timer = window.setInterval(ring, 2600);
  }

  startRingback() {
    this.stop();
    const ring = () => {
      this.playToneBurst([440, 480], 0.85, 0.045);
    };
    ring();
    this.timer = window.setInterval(ring, 3200);
  }

  playReplyChime() {
    this.playToneBurst([523.25], 0.16, 0.07);
    window.setTimeout(() => this.playToneBurst([659.25], 0.24, 0.07), 130);
  }

  stop() {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
  }
}

export const callTonePlayer = new CallTonePlayer();

function int16ToBase64(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToFloat32(b64: string): Float32Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const int16 = new Int16Array(bytes.buffer);
  const out = new Float32Array(int16.length);
  for (let i = 0; i < int16.length; i++) {
    out[i] = int16[i] / 32768;
  }
  return out;
}

function downsampleTo16k(input: Float32Array, inputRate: number): Int16Array {
  if (inputRate <= 16000) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const s = Math.max(-1, Math.min(1, input[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }
  const ratio = inputRate / 16000;
  const newLen = Math.floor(input.length / ratio);
  const out = new Int16Array(newLen);
  for (let i = 0; i < newLen; i++) {
    const idx = Math.floor(i * ratio);
    const s = Math.max(-1, Math.min(1, input[idx] ?? 0));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

export class SupportVoiceBridge {
  private callId: string;
  private sendSignal: (msg: Record<string, unknown>) => void;
  private isInitiator: boolean;
  private pc: RTCPeerConnection | null = null;
  private localStream: MediaStream | null = null;
  private remoteAudio: HTMLAudioElement | null = null;
  private captureCtx: AudioContext | null = null;
  private captureNode: ScriptProcessorNode | null = null;
  private playbackCtx: AudioContext | null = null;
  private nextPlayTime = 0;
  private muted = false;
  private speakerMuted = false;
  private rtcConnected = false;
  private pcmFallbackActive = false;
  private fallbackTimer: number | null = null;
  private destroyed = false;
  private onStateChange?: (state: { mode: 'webrtc' | 'relay' | 'connecting'; micError?: string }) => void;

  constructor(opts: {
    callId: string;
    isInitiator: boolean;
    sendSignal: (msg: Record<string, unknown>) => void;
    onStateChange?: (state: { mode: 'webrtc' | 'relay' | 'connecting'; micError?: string }) => void;
  }) {
    this.callId = opts.callId;
    this.isInitiator = opts.isInitiator;
    this.sendSignal = opts.sendSignal;
    this.onStateChange = opts.onStateChange;
  }

  async start(): Promise<{ micGranted: boolean; error?: string }> {
    if (this.destroyed) return { micGranted: false };
    this.onStateChange?.({ mode: 'connecting' });
    let micError: string | undefined;
    try {
      if (navigator.mediaDevices?.getUserMedia) {
        this.localStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
          video: false,
        });
      } else {
        micError = 'Microphone API unavailable';
      }
    } catch (err) {
      micError = err instanceof Error ? err.message : 'Microphone permission denied';
    }

    if (this.destroyed) {
      this.stop();
      return { micGranted: false, error: micError };
    }

    // Prepare WebRTC PeerConnection
    try {
      this.pc = new RTCPeerConnection({
        iceServers: [
          { urls: 'stun:stun.l.google.com:19302' },
          { urls: 'stun:stun1.l.google.com:19302' },
        ],
      });

      if (this.localStream) {
        for (const track of this.localStream.getTracks()) {
          this.pc.addTrack(track, this.localStream);
        }
      } else {
        this.pc.addTransceiver('audio', { direction: 'recvonly' });
      }

      this.remoteAudio = document.createElement('audio');
      this.remoteAudio.autoplay = true;
      (this.remoteAudio as HTMLAudioElement & { playsInline?: boolean }).playsInline = true;
      this.remoteAudio.muted = this.speakerMuted;

      this.pc.ontrack = (ev) => {
        if (this.remoteAudio && ev.streams[0]) {
          this.remoteAudio.srcObject = ev.streams[0];
          void this.remoteAudio.play().catch(() => {});
        }
      };

      this.pc.onicecandidate = (ev) => {
        if (ev.candidate && !this.destroyed) {
          this.sendSignal({
            type: 'rtc:ice',
            callId: this.callId,
            candidate: ev.candidate,
          });
        }
      };

      this.pc.onconnectionstatechange = () => {
        if (this.destroyed || !this.pc) return;
        const st = this.pc.connectionState;
        if (st === 'connected') {
          this.rtcConnected = true;
          this.pcmFallbackActive = false;
          this.stopPcmCapture();
          if (this.fallbackTimer !== null) {
            window.clearTimeout(this.fallbackTimer);
            this.fallbackTimer = null;
          }
          this.onStateChange?.({ mode: 'webrtc', micError });
        } else if (st === 'failed' || st === 'disconnected') {
          this.rtcConnected = false;
          this.activatePcmFallback(micError);
        }
      };

      if (this.isInitiator) {
        const offer = await this.pc.createOffer();
        await this.pc.setLocalDescription(offer);
        this.sendSignal({
          type: 'rtc:offer',
          callId: this.callId,
          sdp: offer,
        });
      }
    } catch {
      this.activatePcmFallback(micError);
    }

    // Auto-enable WebSocket PCM audio relay if WebRTC doesn't connect quickly (e.g. strict iframe/NAT)
    this.fallbackTimer = window.setTimeout(() => {
      if (!this.destroyed && !this.rtcConnected) {
        this.activatePcmFallback(micError);
      }
    }, 3200);

    return { micGranted: Boolean(this.localStream), error: micError };
  }

  private activatePcmFallback(micError?: string) {
    if (this.destroyed || this.pcmFallbackActive || this.rtcConnected) return;
    this.pcmFallbackActive = true;
    this.onStateChange?.({ mode: 'relay', micError });
    if (!this.localStream) return;
    try {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      this.captureCtx = new AC();
      const source = this.captureCtx.createMediaStreamSource(this.localStream);
      const processor = this.captureCtx.createScriptProcessor(2048, 1, 1);
      this.captureNode = processor;
      processor.onaudioprocess = (ev) => {
        if (this.destroyed || this.muted || this.rtcConnected || !this.pcmFallbackActive) return;
        const input = ev.inputBuffer.getChannelData(0);
        const pcm = downsampleTo16k(input, this.captureCtx?.sampleRate ?? 48000);
        this.sendSignal({
          type: 'audio:pcm',
          callId: this.callId,
          sr: 16000,
          b64: int16ToBase64(pcm),
        });
      };
      source.connect(processor);
      const silentGain = this.captureCtx.createGain();
      silentGain.gain.value = 0;
      processor.connect(silentGain);
      silentGain.connect(this.captureCtx.destination);
    } catch {
      // Ignore audio context restriction error
    }
  }

  private stopPcmCapture() {
    try {
      this.captureNode?.disconnect();
      this.captureNode = null;
      if (this.captureCtx && this.captureCtx.state !== 'closed') {
        void this.captureCtx.close().catch(() => {});
      }
      this.captureCtx = null;
    } catch {
      // ignore
    }
  }

  async handleSignal(msg: Record<string, unknown>) {
    if (this.destroyed) return;
    if (msg.type === 'rtc:offer' && this.pc && msg.sdp) {
      try {
        await this.pc.setRemoteDescription(new RTCSessionDescription(msg.sdp as RTCSessionDescriptionInit));
        const answer = await this.pc.createAnswer();
        await this.pc.setLocalDescription(answer);
        this.sendSignal({
          type: 'rtc:answer',
          callId: this.callId,
          sdp: answer,
        });
      } catch {
        this.activatePcmFallback();
      }
      return;
    }
    if (msg.type === 'rtc:answer' && this.pc && msg.sdp) {
      try {
        await this.pc.setRemoteDescription(new RTCSessionDescription(msg.sdp as RTCSessionDescriptionInit));
      } catch {
        this.activatePcmFallback();
      }
      return;
    }
    if (msg.type === 'rtc:ice' && this.pc && msg.candidate) {
      try {
        await this.pc.addIceCandidate(new RTCIceCandidate(msg.candidate as RTCIceCandidateInit));
      } catch {
        // ignore stale ICE candidate
      }
      return;
    }
    if (msg.type === 'audio:pcm' && typeof msg.b64 === 'string' && !this.speakerMuted && !this.rtcConnected) {
      this.playRemotePcm(msg.b64, typeof msg.sr === 'number' ? msg.sr : 16000);
    }
  }

  private playRemotePcm(b64: string, sampleRate: number) {
    try {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      if (!this.playbackCtx || this.playbackCtx.state === 'closed') {
        this.playbackCtx = new AC();
        this.nextPlayTime = this.playbackCtx.currentTime;
      }
      if (this.playbackCtx.state === 'suspended') {
        void this.playbackCtx.resume().catch(() => {});
      }
      const samples = base64ToFloat32(b64);
      const buffer = this.playbackCtx.createBuffer(1, samples.length, sampleRate);
      buffer.getChannelData(0).set(samples);
      const src = this.playbackCtx.createBufferSource();
      src.buffer = buffer;
      src.connect(this.playbackCtx.destination);
      const now = this.playbackCtx.currentTime;
      const startAt = Math.max(now + 0.01, this.nextPlayTime);
      src.start(startAt);
      this.nextPlayTime = startAt + buffer.duration;
    } catch {
      // ignore playback error
    }
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (this.localStream) {
      for (const track of this.localStream.getAudioTracks()) {
        track.enabled = !muted;
      }
    }
  }

  setSpeakerMuted(muted: boolean) {
    this.speakerMuted = muted;
    if (this.remoteAudio) {
      this.remoteAudio.muted = muted;
    }
  }

  stop() {
    this.destroyed = true;
    if (this.fallbackTimer !== null) {
      window.clearTimeout(this.fallbackTimer);
      this.fallbackTimer = null;
    }
    this.stopPcmCapture();
    if (this.playbackCtx && this.playbackCtx.state !== 'closed') {
      void this.playbackCtx.close().catch(() => {});
    }
    this.playbackCtx = null;
    if (this.pc) {
      try {
        this.pc.onconnectionstatechange = null;
        this.pc.onicecandidate = null;
        this.pc.ontrack = null;
        this.pc.close();
      } catch {
        // ignore
      }
      this.pc = null;
    }
    if (this.localStream) {
      for (const track of this.localStream.getTracks()) {
        track.stop();
      }
      this.localStream = null;
    }
    if (this.remoteAudio) {
      this.remoteAudio.srcObject = null;
      this.remoteAudio = null;
    }
  }
}

export function formatCallDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}
