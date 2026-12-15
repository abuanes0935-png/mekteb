export interface PcmWavCapture {
  exportWavBase64: (opts?: { maxSeconds?: number; minSeconds?: number; minRms?: number }) => {
    audioBase64: string;
    mimeType: 'audio/wav';
    durationSec: number;
    rms: number;
  } | null;
  hasSamples: () => boolean;
  getTotalSamplesRecorded: () => number;
  reset: () => void;
  dispose: () => void;
}

const TARGET_SAMPLE_RATE = 16_000;
const MAX_BUFFER_SECONDS = 30;
const MAX_BUFFER_SAMPLES = TARGET_SAMPLE_RATE * MAX_BUFFER_SECONDS;

function downsampleTo16kInt16(input: Float32Array, sourceRate: number): Int16Array {
  if (!input.length) return new Int16Array(0);
  if (sourceRate <= TARGET_SAMPLE_RATE || !Number.isFinite(sourceRate) || sourceRate <= 0) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const clamped = Math.max(-1, Math.min(1, input[i]));
      out[i] = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    }
    return out;
  }
  const ratio = sourceRate / TARGET_SAMPLE_RATE;
  const outLen = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const idx0 = Math.floor(pos);
    const idx1 = Math.min(input.length - 1, idx0 + 1);
    const frac = pos - idx0;
    const sample = input[idx0] * (1 - frac) + input[idx1] * frac;
    const clamped = Math.max(-1, Math.min(1, sample));
    out[i] = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
  }
  return out;
}

function encodeInt16ToWavBytes(samples: Int16Array, sampleRate = TARGET_SAMPLE_RATE): Uint8Array {
  const dataBytes = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // PCM format = 1
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // Byte rate = sampleRate * channels * bytesPerSample
  view.setUint16(32, 2, true); // Block align
  view.setUint16(34, 16, true); // Bits per sample
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);

  const outBytes = new Uint8Array(buffer);
  const pcmView = new DataView(buffer, 44);
  for (let i = 0; i < samples.length; i++) {
    pcmView.setInt16(i * 2, samples[i], true);
  }
  return outBytes;
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    const slice = bytes.subarray(i, Math.min(bytes.length, i + chunk));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function attachPcmWavCapture(
  ctx: AudioContext,
  source: MediaStreamAudioSourceNode,
  opts?: { onPcmChunk?: (pcmBase64: string) => void }
): PcmWavCapture | null {
  if (typeof ctx.createScriptProcessor !== 'function') {
    return null;
  }

  let chunks: Int16Array[] = [];
  let totalSamples = 0;
  let totalSamplesRecorded = 0;
  let disposed = false;

  const processor = ctx.createScriptProcessor(2048, 1, 1);
  const muteGain = ctx.createGain();
  muteGain.gain.value = 0;

  processor.onaudioprocess = (ev) => {
    if (disposed) return;
    const channelData = ev.inputBuffer.getChannelData(0);
    if (!channelData || channelData.length === 0) return;
    const downsampled = downsampleTo16kInt16(channelData, ctx.sampleRate || 48_000);
    if (downsampled.length === 0) return;
    chunks.push(downsampled);
    totalSamples += downsampled.length;
    totalSamplesRecorded += downsampled.length;
    while (totalSamples > MAX_BUFFER_SAMPLES && chunks.length > 1) {
      const removed = chunks.shift();
      if (removed) totalSamples -= removed.length;
    }
    if (opts?.onPcmChunk) {
      try {
        const rawBytes = new Uint8Array(
          downsampled.buffer,
          downsampled.byteOffset,
          downsampled.byteLength
        );
        opts.onPcmChunk(uint8ToBase64(rawBytes));
      } catch {
        // ignore streaming encode error
      }
    }
  };

  source.connect(processor);
  processor.connect(muteGain);
  muteGain.connect(ctx.destination);

  return {
    hasSamples() {
      return totalSamples >= TARGET_SAMPLE_RATE * 0.35;
    },
    getTotalSamplesRecorded() {
      return totalSamplesRecorded;
    },
    exportWavBase64(opts) {
      const maxSeconds = Math.max(1, Math.min(MAX_BUFFER_SECONDS, opts?.maxSeconds ?? 12));
      const minSeconds = Math.max(0.25, opts?.minSeconds ?? 0.35);
      const minRms = opts?.minRms ?? 0.0025;
      const minSamples = Math.floor(minSeconds * TARGET_SAMPLE_RATE);
      if (totalSamples < minSamples || chunks.length === 0) {
        return null;
      }

      const maxSamples = Math.floor(maxSeconds * TARGET_SAMPLE_RATE);
      const takeSamples = Math.min(totalSamples, maxSamples);
      const joined = new Int16Array(takeSamples);
      let skip = totalSamples - takeSamples;
      let writeOffset = 0;

      for (const c of chunks) {
        if (skip >= c.length) {
          skip -= c.length;
          continue;
        }
        const slice = skip > 0 ? c.subarray(skip) : c;
        skip = 0;
        joined.set(slice, writeOffset);
        writeOffset += slice.length;
      }

      let sumSq = 0;
      for (let i = 0; i < joined.length; i++) {
        const norm = joined[i] / 32768;
        sumSq += norm * norm;
      }
      const rms = Math.sqrt(sumSq / joined.length);
      if (!Number.isFinite(rms) || rms < minRms) {
        return null;
      }

      const wavBytes = encodeInt16ToWavBytes(joined, TARGET_SAMPLE_RATE);
      return {
        audioBase64: uint8ToBase64(wavBytes),
        mimeType: 'audio/wav',
        durationSec: joined.length / TARGET_SAMPLE_RATE,
        rms,
      };
    },
    reset() {
      chunks = [];
      totalSamples = 0;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      chunks = [];
      totalSamples = 0;
      try {
        processor.onaudioprocess = null;
        processor.disconnect();
        muteGain.disconnect();
      } catch {
        // ignore cleanup error
      }
    },
  };
}

export function pickSupportedAudioMimeType(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return 'audio/webm';
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/mp4',
  ];
  for (const mime of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    } catch {
      // continue
    }
  }
  return '';
}
