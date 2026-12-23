import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  GoogleGenAI,
  Modality,
  ThinkingLevel,
  Type,
  type GenerateContentResponse,
  type LiveServerMessage,
} from '@google/genai';
import { NOORANIYA_LESSONS, type NooraniyaItem } from '../src/data/nooraniyaLessons.ts';
import { SAFINAT_CHAPTERS } from '../src/data/safinatChapters.ts';
import type { AiCheckResult, CaseNote, CasePriority, StudentCase } from '../src/shared/types.ts';

function ensurePlayableWavBase64(rawBase64: string, rawMimeType?: string): { audioBase64: string; mimeType: string } {
  const buf = Buffer.from(rawBase64, 'base64');
  if (buf.length === 0) {
    return { audioBase64: rawBase64, mimeType: rawMimeType || 'audio/wav' };
  }
  const magic = buf.slice(0, 4).toString('ascii');
  if (magic === 'RIFF' || magic === 'OggS' || magic === 'ID3') {
    return { audioBase64: rawBase64, mimeType: magic === 'RIFF' ? 'audio/wav' : rawMimeType || 'audio/wav' };
  }
  // Wrap raw 16-bit PCM (e.g. audio/L16;codec=pcm;rate=24000) into a standard 44-byte RIFF/WAV container
  const rateMatch = (rawMimeType || '').match(/rate=(\d+)/i);
  const sampleRate = rateMatch ? Math.max(8000, Math.min(48000, Number(rateMatch[1]))) : 24000;
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const dataSize = buf.length;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // PCM format = 1
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(dataSize, 40);
  const wavBuf = Buffer.concat([header, buf]);
  return { audioBase64: wavBuf.toString('base64'), mimeType: 'audio/wav' };
}

function buildWavFromPcm16Mono(pcmSamples: Int16Array, sampleRate: number): Buffer {
  const dataSize = pcmSamples.length * 2;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(dataSize, 40);
  const pcmBuf = Buffer.allocUnsafe(dataSize);
  for (let i = 0; i < pcmSamples.length; i += 1) {
    pcmBuf.writeInt16LE(pcmSamples[i], i * 2);
  }
  return Buffer.concat([header, pcmBuf]);
}

function cleanNooraniyaWavBase64(
  wavBase64: string,
  opts: { maxGapMs?: number; keepGapMs?: number } = {}
): { audioBase64: string; mimeType: string; durationSec: number } {
  const buf = Buffer.from(wavBase64, 'base64');
  if (buf.length < 44 || buf.slice(0, 4).toString('ascii') !== 'RIFF' || buf.slice(8, 12).toString('ascii') !== 'WAVE') {
    return { audioBase64: wavBase64, mimeType: 'audio/wav', durationSec: 0 };
  }

  let sampleRate = 24000;
  let numChannels = 1;
  let bitsPerSample = 16;
  let audioFormat = 1;
  let dataStart = -1;
  let dataLength = 0;

  let offset = 12;
  while (offset + 8 <= buf.length) {
    const chunkId = buf.slice(offset, offset + 4).toString('ascii');
    const chunkSize = buf.readUInt32LE(offset + 4);
    const bodyStart = offset + 8;
    const bodyEnd = Math.min(buf.length, bodyStart + chunkSize);
    if (chunkId === 'fmt ' && chunkSize >= 16 && bodyStart + 16 <= buf.length) {
      audioFormat = buf.readUInt16LE(bodyStart);
      numChannels = buf.readUInt16LE(bodyStart + 2);
      sampleRate = buf.readUInt32LE(bodyStart + 4);
      bitsPerSample = buf.readUInt16LE(bodyStart + 14);
    } else if (chunkId === 'data') {
      dataStart = bodyStart;
      dataLength = Math.max(0, bodyEnd - bodyStart);
      break;
    }
    const paddedSize = chunkSize + (chunkSize % 2);
    offset = bodyStart + paddedSize;
  }

  if (dataStart < 0 || dataLength < 4 || audioFormat !== 1 || numChannels !== 1 || bitsPerSample !== 16) {
    return { audioBase64: wavBase64, mimeType: 'audio/wav', durationSec: 0 };
  }

  const totalSamples = Math.floor(dataLength / 2);
  const samples = new Int16Array(totalSamples);
  for (let i = 0; i < totalSamples; i += 1) {
    samples[i] = buf.readInt16LE(dataStart + i * 2);
  }

  // Low active threshold (85) preserves breathy unvoiced Arabic consonants (ث, ح, ف, ه, س) smoothly
  const activeThreshold = 85;
  let firstActive = -1;
  let lastActive = -1;
  for (let i = 0; i < totalSamples; i += 1) {
    if (Math.abs(samples[i]) >= activeThreshold) {
      if (firstActive < 0) firstActive = i;
      lastActive = i;
    }
  }

  if (firstActive < 0 || lastActive <= firstActive) {
    return {
      audioBase64: wavBase64,
      mimeType: 'audio/wav',
      durationSec: Number((totalSamples / sampleRate).toFixed(3)),
    };
  }

  const leadPad = Math.round(sampleRate * 0.035);
  const tailPad = Math.round(sampleRate * 0.085);
  const sliceStart = Math.max(0, firstActive - leadPad);
  const sliceEnd = Math.min(totalSamples - 1, lastActive + tailPad);

  // Only collapse unusually long internal pauses (>520ms) cleanly down to 240ms so syllables never stutter
  const frameLen = Math.max(64, Math.round(sampleRate * 0.01));
  const maxGapSamples = Math.round(sampleRate * (Math.max(520, opts.maxGapMs ?? 520) / 1000));
  const keepGapSamples = Math.round(sampleRate * (Math.max(220, opts.keepGapMs ?? 240) / 1000));
  const maxSilentFrames = Math.max(40, Math.floor(maxGapSamples / frameLen));
  const keepSilentFrames = Math.max(16, Math.floor(keepGapSamples / frameLen));

  const sliceLen = sliceEnd - sliceStart + 1;
  const totalFrames = Math.ceil(sliceLen / frameLen);
  const frameSilent: boolean[] = new Array(totalFrames).fill(false);
  for (let f = 0; f < totalFrames; f += 1) {
    const fStart = sliceStart + f * frameLen;
    const fEnd = Math.min(sliceEnd + 1, fStart + frameLen);
    let sumSq = 0;
    let peak = 0;
    for (let i = fStart; i < fEnd; i += 1) {
      const a = Math.abs(samples[i]);
      if (a > peak) peak = a;
      sumSq += a * a;
    }
    const rms = Math.sqrt(sumSq / Math.max(1, fEnd - fStart));
    frameSilent[f] = rms < 65 && peak < 140;
  }

  const outChunks: Int16Array[] = [];
  const xfadeLen = Math.min(Math.round(sampleRate * 0.015), Math.floor(frameLen * 1.5));
  let fIdx = 0;
  while (fIdx < totalFrames) {
    if (!frameSilent[fIdx]) {
      const startFrame = fIdx;
      while (fIdx < totalFrames && !frameSilent[fIdx]) fIdx += 1;
      const sOff = sliceStart + startFrame * frameLen;
      const eOff = Math.min(sliceEnd + 1, sliceStart + fIdx * frameLen);
      outChunks.push(samples.slice(sOff, eOff));
      continue;
    }

    const silentStart = fIdx;
    while (fIdx < totalFrames && frameSilent[fIdx]) fIdx += 1;
    const silentCount = fIdx - silentStart;
    if (silentCount <= maxSilentFrames || silentStart === 0 || fIdx >= totalFrames) {
      const sOff = sliceStart + silentStart * frameLen;
      const eOff = Math.min(sliceEnd + 1, sliceStart + fIdx * frameLen);
      outChunks.push(samples.slice(sOff, eOff));
    } else {
      const headKeep = Math.max(4, Math.floor(keepSilentFrames / 2));
      const tailKeep = Math.max(4, keepSilentFrames - headKeep);
      const headStart = sliceStart + silentStart * frameLen;
      const headEnd = Math.min(sliceEnd + 1, headStart + headKeep * frameLen);
      const headSeg = samples.slice(headStart, headEnd);
      for (let k = 0; k < Math.min(xfadeLen, headSeg.length); k += 1) {
        const w = 1 - k / Math.max(1, Math.min(xfadeLen, headSeg.length));
        const idx = headSeg.length - Math.min(xfadeLen, headSeg.length) + k;
        headSeg[idx] = Math.round(headSeg[idx] * w);
      }
      outChunks.push(headSeg);

      const tailEnd = Math.min(sliceEnd + 1, sliceStart + fIdx * frameLen);
      const tailStart = Math.max(headEnd, tailEnd - tailKeep * frameLen);
      const tailSeg = samples.slice(tailStart, tailEnd);
      for (let k = 0; k < Math.min(xfadeLen, tailSeg.length); k += 1) {
        const w = k / Math.max(1, Math.min(xfadeLen, tailSeg.length));
        tailSeg[k] = Math.round(tailSeg[k] * w);
      }
      outChunks.push(tailSeg);
    }
  }

  const totalOutLen = outChunks.reduce((acc, c) => acc + c.length, 0);
  const trimmed = new Int16Array(totalOutLen);
  let writePos = 0;
  for (const chunk of outChunks) {
    trimmed.set(chunk, writePos);
    writePos += chunk.length;
  }

  const fadeInSamples = Math.min(Math.round(sampleRate * 0.008), Math.floor(trimmed.length / 6));
  const fadeOutSamples = Math.min(Math.round(sampleRate * 0.014), Math.floor(trimmed.length / 6));
  for (let i = 0; i < fadeInSamples; i += 1) {
    trimmed[i] = Math.round(trimmed[i] * (i / Math.max(1, fadeInSamples)));
  }
  for (let i = 0; i < fadeOutSamples; i += 1) {
    const tailIdx = trimmed.length - 1 - i;
    trimmed[tailIdx] = Math.round(trimmed[tailIdx] * (i / Math.max(1, fadeOutSamples)));
  }

  const cleanWav = buildWavFromPcm16Mono(trimmed, sampleRate);
  return {
    audioBase64: cleanWav.toString('base64'),
    mimeType: 'audio/wav',
    durationSec: Number((trimmed.length / sampleRate).toFixed(3)),
  };
}

const SAFINAT_COMPACT_INDEX = SAFINAT_CHAPTERS.map(
  (ch) =>
    `- ${ch.id} (${ch.title} / ${ch.arabicTitle}): ${ch.sections.map((s) => `${s.id}:${s.title}`).join(', ')}`
).join('\n');

const CHAPTER_KEYWORD_MAP: Record<string, string[]> = {
  arkan: ['islam', 'iman', 'shahada', 'mukallaf', 'bulugh', 'ኢስላም', 'ኢማን', 'ሸሀዳ', 'ቀደር', 'ቡሉግ', 'أركان', 'إيمان', 'بلوغ'],
  wudu: ['wudu', 'ablution', 'water', 'nawaqid', 'fard', 'ውዱእ', 'ውሃ', 'ቁለት', 'መኒ', 'እንቅልፍ', 'وضوء', 'ماء', 'نواقض'],
  ghusl: ['ghusl', 'janabah', 'bath', 'ጀናባ', 'ጉስል', 'ትጥበት', 'ሙስሐፍ', 'غسل', 'جنابة'],
  tayammum: ['tayammum', 'dust', 'sand', 'soil', 'ተየሙም', 'አፈር', 'تيمم', 'صعيد'],
  najasah: ['najasah', 'najis', 'impurity', 'dog', 'pig', 'ነጃሳ', 'ንጽህና', 'ውሻ', 'አሳማ', 'نجاسة', 'كلب', 'خنزير'],
  hayd: ['hayd', 'nifas', 'menstruation', 'postpartum', 'ሐይድ', 'ኒፋስ', 'ወር አበባ', 'ወሊድ', 'حيض', 'نفاس'],
  salah: ['salah', 'salat', 'prayer', 'rakah', 'sujud', 'fatihah', 'tashahhud', 'ሶላት', 'ስግደት', 'ሩኩዕ', 'ሱጁድ', 'ፋቲሐ', 'ረከዓ', 'صلاة', 'سجود', 'ركوع', 'تشهد'],
  janaiz: ['janazah', 'janaiz', 'funeral', 'burial', 'shroud', 'ጀናዛ', 'ሟች', 'ቀብር', 'ከፈን', 'جنازة', 'ميت', 'دفن'],
  zakah: ['zakah', 'zakat', 'charity', 'nisab', 'fitr', 'ዘካ', 'ዘካቱል ፊጥር', 'ኒሷብ', 'زكاة', 'نصاب', 'فطر'],
  sawm: ['sawm', 'fast', 'fasting', 'ramadan', 'iftar', 'ጾም', 'ረመዳን', 'ሮመዳን', 'ኢፍጣር', 'ስሁር', 'صوم', 'صيام', 'رمضان', 'إفطار'],
  hajj: ['hajj', 'umrah', 'ihram', 'tawaf', 'sai', 'arafah', 'ሐጅ', 'ዑምራ', 'ኢሕራም', 'ጠዋፍ', 'ዐረፋ', 'حج', 'عمرة', 'إحرام', 'طواف'],
};

const SAFINAT_CHAPTER_DETAILS = new Map<string, { detail: string; searchHaystack: string }>(
  SAFINAT_CHAPTERS.map((ch) => {
    const detail =
      `[Chapter ${ch.id} | ${ch.title} | ${ch.arabicTitle}] ${ch.summary}\n` +
      ch.sections
        .map(
          (s) =>
            `  - (${s.id}) ${s.title}\n` +
            `    AR: ${s.arabic}\n` +
            `    AM: ${s.translation}\n` +
            `    Note: ${s.explanation}`
        )
        .join('\n');
    const searchHaystack = [
      ch.id,
      ch.title,
      ch.arabicTitle,
      ch.summary,
      ...(CHAPTER_KEYWORD_MAP[ch.id] ?? []),
      ...ch.sections.flatMap((s) => [s.id, s.title, s.arabic, s.translation, s.explanation]),
    ]
      .join(' ')
      .toLowerCase();
    return [ch.id, { detail, searchHaystack }];
  })
);

function buildSafinatGroundingContext(query: string, chapterId?: string): string {
  const normalized = query.toLowerCase();
  const terms = normalized
    .split(/[\s,.;:!?؟።፣/\\()[\]"']+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);

  const scored = SAFINAT_CHAPTERS.map((ch, idx) => {
    const entry = SAFINAT_CHAPTER_DETAILS.get(ch.id);
    const haystack = entry?.searchHaystack ?? '';
    let score = ch.id === chapterId ? 100 : 0;
    for (const term of terms) {
      if (haystack.includes(term)) score += 3;
    }
    const aliases = CHAPTER_KEYWORD_MAP[ch.id] ?? [];
    for (const alias of aliases) {
      if (normalized.includes(alias.toLowerCase())) score += 8;
    }
    return { id: ch.id, score, idx };
  });

  scored.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.idx - b.idx));

  const pickedIds: string[] = [];
  if (chapterId && SAFINAT_CHAPTER_DETAILS.has(chapterId)) {
    pickedIds.push(chapterId);
  }
  for (const item of scored) {
    if (pickedIds.length >= 3) break;
    if (!pickedIds.includes(item.id) && (item.score > 0 || pickedIds.length < 2)) {
      pickedIds.push(item.id);
    }
  }

  const detailedBlocks = pickedIds
    .map((id) => SAFINAT_CHAPTER_DETAILS.get(id)?.detail ?? '')
    .filter(Boolean)
    .join('\n\n');

  return `ALL CHAPTERS & SECTION IDS:\n${SAFINAT_COMPACT_INDEX}\n\nRELEVANT CHAPTER DETAILS:\n${detailedBlocks}`;
}

export interface SafinatAssistantResponse {
  answer: string;
  citedChapters: Array<{
    chapterId: string;
    title: string;
    sectionId: string;
    reason: string;
  }>;
  followUps: string[];
}

export function hasGeminiApiKey(): boolean {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  return Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY');
}

let cachedAiKey = '';
let cachedAiClient: GoogleGenAI | null = null;

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    const err = new Error('GEMINI_API_KEY is not configured');
    (err as Error & { code?: string }).code = 'AI_CREDITS';
    throw err;
  }
  if (!cachedAiClient || cachedAiKey !== apiKey) {
    cachedAiKey = apiKey;
    cachedAiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedAiClient;
}

let cachedLiveAiKey = '';
let cachedLiveAiClient: GoogleGenAI | null = null;

function getLiveAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    const err = new Error('GEMINI_API_KEY is not configured');
    (err as Error & { code?: string }).code = 'AI_CREDITS';
    throw err;
  }
  if (!cachedLiveAiClient || cachedLiveAiKey !== apiKey) {
    cachedLiveAiKey = apiKey;
    cachedLiveAiClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedLiveAiClient;
}

export interface LiveTranscriptionHandle {
  sendAudio: (audioPcmB64: string) => void;
  close: () => void;
}

export async function startLiveTranscriptionSession(opts: {
  languageCode?: string;
  onInterim: (text: string) => void;
  onFinal: (text: string) => void;
  onError: (err: Error & { code?: string }) => void;
  onClose?: () => void;
}): Promise<LiveTranscriptionHandle> {
  const liveAi = getLiveAiClient();
  const cleanLang = (opts.languageCode ?? '').trim();
  const languageCodes = cleanLang && cleanLang !== 'auto' ? [cleanLang] : [];
  let closed = false;

  const session = await liveAi.live.connect({
    model: 'gemini-3.5-transcribe-live',
    config: {
      responseModalities: [Modality.TEXT],
      inputAudioTranscription: {
        languageCodes,
      },
    },
    callbacks: {
      onmessage: (message: LiveServerMessage) => {
        if (closed) return;
        const interim = message.serverContent?.interimInputTranscription?.text;
        if (typeof interim === 'string' && interim.length > 0) {
          opts.onInterim(interim);
        }
        const finalText = message.serverContent?.inputTranscription?.text;
        if (typeof finalText === 'string' && finalText.length > 0) {
          opts.onFinal(finalText);
        }
      },
      onerror: (ev: ErrorEvent) => {
        if (closed) return;
        const rawMsg = ev.message || 'Live transcription connection error';
        const err = new Error(rawMsg) as Error & { code?: string };
        if (/403|PERMISSION_DENIED|API_KEY|AI_CREDITS/i.test(rawMsg)) {
          err.code = 'AI_CREDITS';
        } else if (/429|RESOURCE_EXHAUSTED/i.test(rawMsg)) {
          err.code = 'AI_BUSY';
        } else {
          err.code = 'CAPTION_FAILED';
        }
        opts.onError(err);
      },
      onclose: () => {
        if (closed) return;
        closed = true;
        opts.onClose?.();
      },
    },
  });

  return {
    sendAudio(audioPcmB64: string) {
      if (closed || !audioPcmB64) return;
      try {
        session.sendRealtimeInput({
          audio: {
            data: audioPcmB64,
            mimeType: 'audio/pcm;rate=16000',
          },
        });
      } catch {
        // ignore transient send after close
      }
    },
    close() {
      if (closed) return;
      closed = true;
      try {
        session.close();
      } catch {
        // ignore
      }
    },
  };
}

function extractErrorText(error: unknown): string {
  if (error instanceof Error) {
    const extra = error as Error & { status?: unknown; code?: unknown };
    return `${error.message} ${String(extra.status ?? '')} ${String(extra.code ?? '')}`;
  }
  return String(error ?? '');
}

function isTransientAiError(error: unknown): boolean {
  const txt = extractErrorText(error).toLowerCase();
  return (
    txt.includes('503') ||
    txt.includes('unavailable') ||
    txt.includes('high demand') ||
    txt.includes('overloaded') ||
    txt.includes('429') ||
    txt.includes('resource_exhausted') ||
    txt.includes('502') ||
    txt.includes('504') ||
    txt.includes('ai_timeout') ||
    txt.includes('etimedout') ||
    txt.includes('econnreset') ||
    txt.includes('fetch failed') ||
    txt.includes('ai_empty_response')
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('AI_TIMEOUT')), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

interface ModelAttempt {
  model: 'gemini-3.5-flash-lite' | 'gemini-4-hydrogen';
  thinkingLevel: ThinkingLevel;
  timeoutMs: number;
  delayBeforeMs?: number;
}

async function generateWithFallback(
  ai: GoogleGenAI,
  attempts: ModelAttempt[],
  buildRequest: (attempt: ModelAttempt) => {
    contents: string;
    config: Record<string, unknown>;
  }
): Promise<GenerateContentResponse> {
  let lastError: unknown;
  for (let i = 0; i < attempts.length; i++) {
    const attempt = attempts[i];
    if (attempt.delayBeforeMs && attempt.delayBeforeMs > 0) {
      await sleep(attempt.delayBeforeMs);
    }
    try {
      const req = buildRequest(attempt);
      const res = await withTimeout(
        ai.models.generateContent({
          model: attempt.model,
          contents: req.contents,
          config: {
            ...req.config,
            thinkingConfig: { thinkingLevel: attempt.thinkingLevel },
          },
        }),
        attempt.timeoutMs
      );
      if (!res.text || !res.text.trim()) {
        throw new Error('AI_EMPTY_RESPONSE');
      }
      return res;
    } catch (err) {
      lastError = err;
      const hasNext = i < attempts.length - 1;
      if (!hasNext || !isTransientAiError(err)) {
        throw err;
      }
    }
  }
  throw lastError ?? new Error('AI request failed');
}

function isInvalidMediaError(error: unknown): boolean {
  const lower = extractErrorText(error).toLowerCase();
  return (
    lower.includes('invalid_argument') ||
    lower.includes('empty, corrupted, or malformed') ||
    lower.includes('unable to process input') ||
    lower.includes('invalid_audio_data')
  );
}

function validateInlineAudioPayload(
  rawBase64: string,
  rawMimeType: string
):
  | { ok: true; data: string; mimeType: string }
  | { ok: false; reason: 'empty_or_too_short' | 'corrupted_or_malformed' } {
  const stripped = rawBase64
    .replace(/^data:[^;]+;base64,/i, '')
    .replace(/\s+/g, '')
    .trim();
  if (!stripped || stripped.length < 340) {
    return { ok: false, reason: 'empty_or_too_short' };
  }
  let buf: Buffer;
  try {
    buf = Buffer.from(stripped, 'base64');
  } catch {
    return { ok: false, reason: 'corrupted_or_malformed' };
  }
  if (buf.length < 256 || buf.length > 12 * 1024 * 1024) {
    return { ok: false, reason: buf.length < 256 ? 'empty_or_too_short' : 'corrupted_or_malformed' };
  }

  const baseMime = (rawMimeType || 'audio/webm').split(';')[0].trim().toLowerCase();
  const normalizedInputMime =
    baseMime === 'audio/x-wav' || baseMime === 'audio/wave'
      ? 'audio/wav'
      : baseMime === 'video/webm'
        ? 'audio/webm'
        : baseMime === 'audio/m4a' || baseMime === 'audio/x-m4a'
          ? 'audio/mp4'
          : baseMime === 'application/ogg'
            ? 'audio/ogg'
            : baseMime || 'audio/webm';

  // Detect container magic bytes directly so headerless or mismatched chunks never crash Gemini
  const isWav =
    buf.length >= 44 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WAVE';
  if (isWav) {
    if (buf.length < 1600) {
      return { ok: false, reason: 'empty_or_too_short' };
    }
    let wavFmt = 1;
    let wavBits = 16;
    let dataOff = 44;
    let dataLen = Math.max(0, buf.length - 44);
    let pos = 12;
    while (pos + 8 <= buf.length) {
      const cid = buf.subarray(pos, pos + 4).toString('ascii');
      const csz = buf.readUInt32LE(pos + 4);
      const bStart = pos + 8;
      if (cid === 'fmt ' && csz >= 16 && bStart + 16 <= buf.length) {
        wavFmt = buf.readUInt16LE(bStart);
        wavBits = buf.readUInt16LE(bStart + 14);
      } else if (cid === 'data') {
        dataOff = bStart;
        dataLen = Math.max(0, Math.min(buf.length - bStart, csz));
        break;
      }
      pos = bStart + csz + (csz % 2);
    }
    if (wavFmt === 1 && wavBits === 16 && dataLen >= 64) {
      let sumSq = 0;
      const sampleCount = Math.floor(dataLen / 2);
      const step = Math.max(1, Math.floor(sampleCount / 4000));
      let sampled = 0;
      for (let i = 0; i < sampleCount; i += step) {
        const v = buf.readInt16LE(dataOff + i * 2) / 32768;
        sumSq += v * v;
        sampled += 1;
      }
      const rms = Math.sqrt(sumSq / Math.max(1, sampled));
      if (rms < 0.0007) {
        return { ok: false, reason: 'empty_or_too_short' };
      }
    }
    return { ok: true, data: buf.toString('base64'), mimeType: 'audio/wav' };
  }

  const isWebm =
    buf.length >= 4 &&
    buf[0] === 0x1a &&
    buf[1] === 0x45 &&
    buf[2] === 0xdf &&
    buf[3] === 0xa3;
  if (isWebm) {
    if (buf.length < 900) {
      return { ok: false, reason: 'empty_or_too_short' };
    }
    return { ok: true, data: buf.toString('base64'), mimeType: 'audio/webm' };
  }

  const isOgg = buf.length >= 4 && buf.subarray(0, 4).toString('ascii') === 'OggS';
  if (isOgg) {
    if (buf.length < 900) {
      return { ok: false, reason: 'empty_or_too_short' };
    }
    return { ok: true, data: buf.toString('base64'), mimeType: 'audio/ogg' };
  }

  const isMp4 = buf.length >= 12 && buf.subarray(4, 8).toString('ascii') === 'ftyp';
  if (isMp4) {
    if (buf.length < 900) {
      return { ok: false, reason: 'empty_or_too_short' };
    }
    return { ok: true, data: buf.toString('base64'), mimeType: 'audio/mp4' };
  }

  const isFlac = buf.length >= 4 && buf.subarray(0, 4).toString('ascii') === 'fLaC';
  if (isFlac) {
    return { ok: true, data: buf.toString('base64'), mimeType: 'audio/flac' };
  }

  const isId3OrMpeg =
    (buf.length >= 3 && buf.subarray(0, 3).toString('ascii') === 'ID3') ||
    (buf.length >= 2 && buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0);
  if (isId3OrMpeg) {
    return {
      ok: true,
      data: buf.toString('base64'),
      mimeType: normalizedInputMime === 'audio/aac' ? 'audio/aac' : 'audio/mpeg',
    };
  }

  return { ok: false, reason: 'corrupted_or_malformed' };
}

function mapAiError(error: unknown): never {
  const msg = extractErrorText(error);
  const lower = msg.toLowerCase();
  if (lower.includes('429') || lower.includes('resource_exhausted')) {
    const e = new Error('AI_BUSY');
    (e as Error & { status?: number }).status = 429;
    throw e;
  }
  if (isInvalidMediaError(error)) {
    const e = new Error('Invalid or empty audio payload');
    (e as Error & { status?: number }).status = 400;
    throw e;
  }
  if (
    lower.includes('503') ||
    lower.includes('unavailable') ||
    lower.includes('high demand') ||
    lower.includes('overloaded') ||
    lower.includes('502') ||
    lower.includes('504') ||
    lower.includes('ai_timeout') ||
    lower.includes('etimedout') ||
    lower.includes('econnreset') ||
    lower.includes('fetch failed') ||
    lower.includes('ai_empty_response')
  ) {
    const e = new Error('AI_BUSY');
    (e as Error & { status?: number }).status = 503;
    throw e;
  }
  if (
    lower.includes('403') ||
    lower.includes('permission_denied') ||
    lower.includes('api_key') ||
    lower.includes('api key') ||
    lower.includes('ai_credits')
  ) {
    const e = new Error('AI_CREDITS');
    (e as Error & { status?: number }).status = 403;
    throw e;
  }
  console.warn('[server/ai] unexpected upstream error:', msg.slice(0, 300));
  throw new Error('AI request failed');
}

export async function analyzeStudentNotes(input: string, lang: 'am' | 'en'): Promise<AiCheckResult> {
  const ai = getAiClient();
  const languageLabel = lang === 'am' ? 'Amharic (አማርኛ)' : 'English';

  try {
    const response = await generateWithFallback(
      ai,
      [
        { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, timeoutMs: 24_000 },
        { model: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, timeoutMs: 20_000, delayBeforeMs: 250 },
      ],
      () => ({
        contents: `Analyze the following student progress and attendance notes and identify any at-risk students along with actionable recommendations.\n\nNotes:\n${input}`,
        config: {
          systemInstruction: `You are an academic supervisor assistant for an Ethiopian Islamic/language academy. Respond strictly in ${languageLabel}. Classify each at-risk student's risk as "low", "medium", or "high". Keep summary concise, reasons specific, and tips practical.`,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING, description: 'Concise overall summary of the notes' },
              atRisk: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    risk: { type: Type.STRING, enum: ['low', 'medium', 'high'] },
                    reason: { type: Type.STRING },
                  },
                  required: ['name', 'risk', 'reason'],
                },
              },
              tips: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
            },
            required: ['summary', 'atRisk', 'tips'],
          },
        },
      })
    );

    const parsed = JSON.parse((response.text ?? '{}').trim()) as AiCheckResult;
    return {
      summary: parsed.summary || '',
      atRisk: Array.isArray(parsed.atRisk) ? parsed.atRisk : [],
      tips: Array.isArray(parsed.tips) ? parsed.tips : [],
    };
  } catch (err) {
    mapAiError(err);
  }
}

export async function prioritizeFollowupCases(
  cases: Array<StudentCase & { notes: CaseNote[] }>,
  lang: 'am' | 'en'
): Promise<{
  summary: string;
  items: Array<{ case_id: string; priority: CasePriority; next_action: string }>;
}> {
  const ai = getAiClient();
  const languageLabel = lang === 'am' ? 'Amharic (አማርኛ)' : 'English';

  const serializedCases = cases.map((c) => ({
    case_id: c.id,
    student_name: c.student_name,
    category: c.category,
    outcome: c.outcome,
    details: c.details,
    notes: c.notes.map((n) => `[${n.created_at.slice(0, 10)} ${n.contact_method}] ${n.note}`),
  }));

  try {
    const response = await generateWithFallback(
      ai,
      [
        { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, timeoutMs: 24_000 },
        { model: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, timeoutMs: 20_000, delayBeforeMs: 250 },
      ],
      () => ({
        contents: `Review these open student follow-up cases and rank their urgency and recommended next step.\n\nCases:\n${JSON.stringify(serializedCases)}`,
        config: {
          systemInstruction: `You are a student retention coordinator. Respond in ${languageLabel} for summary and next_action values. Assign priority strictly from "urgent", "high", "medium", "low" and return every case_id provided.`,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              items: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    case_id: { type: Type.STRING },
                    priority: { type: Type.STRING, enum: ['urgent', 'high', 'medium', 'low'] },
                    next_action: { type: Type.STRING },
                  },
                  required: ['case_id', 'priority', 'next_action'],
                },
              },
            },
            required: ['summary', 'items'],
          },
        },
      })
    );

    const parsed = JSON.parse((response.text ?? '{}').trim()) as {
      summary: string;
      items: Array<{ case_id: string; priority: CasePriority; next_action: string }>;
    };

    return {
      summary: parsed.summary || '',
      items: Array.isArray(parsed.items) ? parsed.items : [],
    };
  } catch (err) {
    mapAiError(err);
  }
}

const SAFINAT_CACHE_TTL_MS = 15 * 60_000;
const SAFINAT_CACHE_MAX = 120;
const safinatResponseCache = new Map<string, { value: SafinatAssistantResponse; expiresAt: number }>();
const safinatInFlight = new Map<string, Promise<SafinatAssistantResponse>>();

export async function askSafinatAssistant(opts: {
  question: string;
  chapterId?: string;
  language?: 'auto' | 'am' | 'en' | 'ar';
  history?: Array<{ role: 'user' | 'assistant'; text: string }>;
  coursesSummary?: string;
  centerAbout?: string;
}): Promise<SafinatAssistantResponse> {
  lastUserAiActivityAt = Date.now();
  const ai = getAiClient();
  const cleanQ = opts.question.trim().slice(0, 1200);
  const langInstruction =
    opts.language === 'am'
      ? 'Respond primarily in natural, clear Amharic (አማርኛ), preserving key Arabic Fiqh terms in parentheses when helpful.'
      : opts.language === 'ar'
        ? 'Respond primarily in clear Arabic (العربية) with helpful Shafi’i Fiqh clarity.'
        : opts.language === 'en'
          ? 'Respond primarily in clear English, including key Arabic/Amharic terms from Safinat al-Naja where helpful.'
          : 'Respond in the same language as the user question (Amharic, Arabic, or English; default to Amharic አማርኛ if mixed or unclear).';

  const recentHistory = Array.isArray(opts.history)
    ? opts.history
        .slice(-4)
        .filter((h) => h && typeof h.text === 'string' && h.text.trim())
        .map((h) => `${h.role === 'user' ? 'Student' : 'Assistant'}: ${h.text.trim().slice(0, 350)}`)
        .join('\n')
    : '';

  const cacheKey =
    recentHistory.length === 0
      ? `v3|${opts.language || 'auto'}|${opts.chapterId || 'all'}|${cleanQ.toLowerCase().replace(/[?!።؟.,]+$/g, '').replace(/\s+/g, ' ')}`
      : null;

  if (cacheKey) {
    const cached = safinatResponseCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }
    if (cached) safinatResponseCache.delete(cacheKey);

    const existingPromise = safinatInFlight.get(cacheKey);
    if (existingPromise) {
      return existingPromise;
    }
  }

  const runRequest = async (): Promise<SafinatAssistantResponse> => {
    const focusedChapterNote = opts.chapterId
      ? `Currently viewed chapter: ${opts.chapterId}.`
      : 'Viewing general Al-Falah Center / Safinat al-Naja Kitab.';

    const promptParts = [
      focusedChapterNote,
      opts.centerAbout ? `Academy Info: ${opts.centerAbout}` : '',
      opts.coursesSummary ? `Courses (ETB/mo): ${opts.coursesSummary}` : '',
      recentHistory ? `Recent chat:\n${recentHistory}` : '',
      `Question: ${cleanQ}`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const groundingContext = buildSafinatGroundingContext(
      `${cleanQ} ${recentHistory}`,
      opts.chapterId
    );

    try {
      const response = await generateWithFallback(
        ai,
        [
          { model: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, timeoutMs: 10_000 },
          { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, timeoutMs: 12_000, delayBeforeMs: 80 },
        ],
        () => ({
          contents: promptParts,
          config: {
            systemInstruction:
              `You are the official AI Assistant for Al-Falah Quran and Islamic Knowledge Center (አል-ፈላህ የቁርዓን እና የኢስላማዊ እውቀት ማዕከል). ` +
              `Respond rapidly, clearly, and concisely (1 short focused paragraph unless detail is requested) to help students understand "Safinat al-Najah" (ሰፊነቱ አነ-ነጃ) and the center's courses.\n\n` +
              `Follow these 5 strict rules:\n` +
              `1. Language & Tone: ${langInstruction} Keep your tone respectful, encouraging, clear, and polite (using Islamic greetings like Assalamu Alaikum / አሰላሙ ዓለይኩም / السلام عليكم when appropriate). When writing Amharic, strictly use clean Ethiopian Ge'ez script only (never mix unrelated foreign glyphs).\n` +
              `2. Source Grounding (Fiqh): When answering questions about Wudu, Salah, Fasting, Zakat, or Hajj, base your answers strictly on the Shafi'i Fiqh rulings found in "Safinat al-Najah" (ሰፊነቱ አነ-ነጃ). Always cite the specific chapter (ምዕራፍ) from the book in your text answer AND populate citedChapters with matching chapterId/sectionId values from the reference below (empty citedChapters if purely about center registration/courses).\n` +
              `3. Safety & Religious Accuracy: Never issue personal fatwas on complex or sensitive contemporary issues outside the scope of Safinat al-Najah. If a question goes beyond the book, politely advise the student to consult one of Al-Falah Center's qualified Ustazs directly.\n` +
              `4. Audio & Learning Connection: After explaining any ruling from Safinat al-Najah, briefly remind the student they can listen to Ustaz Ahmed Umar's audio lesson for that chapter on the website.\n` +
              `5. Academy Info & Registration: If asked about courses, programs, fees, or joining the center, mention Quran Hifz (1-on-1), Tajwid with live correction, Arabic Grammar (Nahw & Sarf), and Kitab studies; highlight Free Trial Class (0 ETB) before monthly plans (1,200 - 1,500 ETB/month); contact 0971307180 and Telegram @alfelahacadamy.\n\n` +
              `Return 2 short follow-up questions in followUps.\n\n` +
              groundingContext,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                answer: {
                  type: Type.STRING,
                  description: 'Concise, accurate explanation or answer.',
                },
                citedChapters: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      chapterId: { type: Type.STRING },
                      title: { type: Type.STRING },
                      sectionId: { type: Type.STRING },
                      reason: { type: Type.STRING },
                    },
                    required: ['chapterId', 'title', 'sectionId', 'reason'],
                  },
                },
                followUps: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
              },
              required: ['answer', 'citedChapters', 'followUps'],
            },
          },
        })
      );

      const parsed = JSON.parse((response.text ?? '{}').trim()) as Partial<SafinatAssistantResponse>;
      const validChapterIds = new Set(SAFINAT_CHAPTERS.map((c) => c.id));
      const citedChapters = Array.isArray(parsed.citedChapters)
        ? parsed.citedChapters
            .filter((c) => c && typeof c.chapterId === 'string' && validChapterIds.has(c.chapterId))
            .slice(0, 3)
            .map((c) => ({
              chapterId: c.chapterId,
              title: String(c.title || ''),
              sectionId: String(c.sectionId || ''),
              reason: String(c.reason || ''),
            }))
        : [];

      const stripStrayGlyphs = (text: string) =>
        text.replace(/[\u0900-\u0DFF]+/g, '').replace(/[ \t]{2,}/g, ' ').trim();

      const result: SafinatAssistantResponse = {
        answer: stripStrayGlyphs(String(parsed.answer || '')),
        citedChapters,
        followUps: Array.isArray(parsed.followUps)
          ? parsed.followUps.map((f) => stripStrayGlyphs(String(f))).filter(Boolean).slice(0, 3)
          : [],
      };

      if (cacheKey && result.answer) {
        if (safinatResponseCache.size >= SAFINAT_CACHE_MAX) {
          const oldestKey = safinatResponseCache.keys().next().value;
          if (oldestKey) safinatResponseCache.delete(oldestKey);
        }
        safinatResponseCache.set(cacheKey, {
          value: result,
          expiresAt: Date.now() + SAFINAT_CACHE_TTL_MS,
        });
      }

      return result;
    } catch (err) {
      mapAiError(err);
    }
  };

  if (!cacheKey) {
    return runRequest();
  }

  const promise = runRequest().finally(() => {
    safinatInFlight.delete(cacheKey);
  });
  safinatInFlight.set(cacheKey, promise);
  return promise;
}

export interface CenterAssistantResponse {
  answer: string;
  spokenSummary: string;
  route?: string;
  actionLabel?: string;
  followUps?: string[];
}

const centerAssistantCache = new Map<string, { value: CenterAssistantResponse; expiresAt: number }>();
const centerAssistantInFlight = new Map<string, Promise<CenterAssistantResponse>>();

export async function askCenterAssistant(opts: {
  question: string;
  language?: 'auto' | 'am' | 'en' | 'ar';
  history?: Array<{ role: 'user' | 'assistant'; text: string }>;
  centerProfile?: {
    name_en?: string;
    name_am?: string;
    phone?: string;
    whatsapp?: string;
    imo?: string;
    email?: string;
    address_en?: string;
    address_am?: string;
    telegram_url?: string;
    tiktok_url?: string;
  };
  coursesSummary?: string;
  isLiveNow?: boolean;
}): Promise<CenterAssistantResponse> {
  lastUserAiActivityAt = Date.now();
  const ai = getAiClient();
  const cleanQ = opts.question.trim().slice(0, 800);
  const recentHistory = Array.isArray(opts.history)
    ? opts.history
        .slice(-4)
        .filter((h) => h && typeof h.text === 'string' && h.text.trim())
        .map((h) => `${h.role === 'user' ? 'User' : 'Assistant'}: ${h.text.trim().slice(0, 280)}`)
        .join('\n')
    : '';

  const cacheKey =
    recentHistory.length === 0
      ? `center_v2|${opts.language || 'auto'}|${cleanQ.toLowerCase().replace(/[?!።؟.,]+$/g, '').replace(/\s+/g, ' ')}`
      : null;

  if (cacheKey) {
    const cached = centerAssistantCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }
    if (cached) centerAssistantCache.delete(cacheKey);

    const inflight = centerAssistantInFlight.get(cacheKey);
    if (inflight) {
      return inflight;
    }
  }

  const p = opts.centerProfile ?? {};
  const phone = p.phone || '0971307180';
  const whatsapp = p.whatsapp || '0971307180';
  const imo = p.imo || '0971307180';
  const email = p.email || 'info@alfalahcenter.et';
  const telegram = p.telegram_url || 'https://t.me/alfelahacadamy';
  const tiktok = p.tiktok_url || 'https://www.tiktok.com/@alfelahacadamy';

  const centerFacts = [
    `Center Name: ${p.name_am || 'አል-ፈላህ የቁርዓን እና የኢስላማዊ እውቀት ማዕከል'} / ${p.name_en || 'Al-Falah Center'} / Al-Falah Studio (አል-ፈላህ ስቱዲዮ).`,
    `Learning Modes: Both in-person in Addis Ababa (${p.address_am || 'አዲስ አበባ'}) and live 1-on-1 or group classes online from anywhere in the world.`,
    `Core Student Promise: Students choose their preferred schedule AND preferred qualified Ustaz; if schedule changes or teaching style does not fit, they can freely switch their time or Ustaz anytime.`,
    `Weekly Friday Live Studio Broadcast (/live): Every Friday night at 3:30 LT (ዘወትር ጁምዓ ምሽት 3:30) featuring Tajweed lessons, live Q&A, competitions, and proficiency exams. Currently Live Now: ${opts.isLiveNow ? 'Yes, broadcast is ON right now' : 'Scheduled'}.`,
    `App Study Tools (All open & easy on mobile):`,
    `- ቃኢዳቱ ኑራንያ (/nooraniya): All 17 lessons color-coded by rules, single/repeated teacher voice (1x or 3x-20x), direct or spelling mode, live AI pronunciation coach.`,
    `- ቁርዓን ለሁሉም (/quran): All 604 Tajweed color-coded Mushaf pages, 10 famous Qaris (>=7x repeat), word-by-word practice, live AI recitation & Tajweed coach, bookmarks, and 3x daily voice study reminders.`,
    `- ሰፊነቱን-ነጃት ኪታብ (/kitab): All 10 chapters of Safinat al-Naja with Arabic Matn, Amharic phonetics & translation, 78-page full PDF, 10 synced audio lessons by Ustaz Ahmed Umer, practice quiz, and Kitab AI helper.`,
    `- የዕለት አዝካር (/adhkar): Authentic Morning & Evening Adhkar with Tashkeel, Amharic/English transliteration & meaning, interactive tasbih counters, voice audio playback, and morning/evening reminders.`,
    `Registration & Fees (/#register): Free Trial Class (0 ETB / ነፃ የሙከራ ክላስ) available before enrolling. Monthly plans typically 1,200 - 1,500 ETB/month. Students can track their registration code & status anytime online.`,
    opts.coursesSummary ? `Active Courses: ${opts.coursesSummary}` : '',
    `Contacts: Phone/SMS: ${phone}, WhatsApp: ${whatsapp}, IMO: ${imo}, Email: ${email}, Telegram: ${telegram}, TikTok: ${tiktok}.`,
    `Developer Info (Website & Automation Builder): Built by a website, web-application, and automation developer (alfelah.ai.studio). Services offered: Modern websites & educational/management portals, ready templates & systems, Telegram bots & website voice/chat assistant bots.`,
  ]
    .filter(Boolean)
    .join('\n');

  const langRule =
    opts.language === 'ar'
      ? 'Respond in clear Arabic (العربية).'
      : opts.language === 'en'
        ? 'Respond in clear English.'
        : 'Respond primarily in natural, clear Amharic (አማርኛ) unless the user clearly writes in Arabic or English. Use clean Ethiopian Ge’ez script only for Amharic.';

  const promptText = [
    recentHistory ? `Recent conversation:\n${recentHistory}` : '',
    `User question: ${cleanQ}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  // Fast-path for standard center queries (responds in <10ms even during multi-turn chat)
  const instantHit = tryInstantCenterAssistantAnswer({
    question: cleanQ,
    language: opts.language,
    phone,
    whatsapp,
    email,
    telegram,
    coursesSummary: opts.coursesSummary,
    isLiveNow: Boolean(opts.isLiveNow),
  });
  if (instantHit) {
    return instantHit;
  }

  const execute = async (): Promise<CenterAssistantResponse> => {
    try {
      const response = await generateWithFallback(
        ai,
        [
          { model: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, timeoutMs: 3_000 },
        ],
        () => ({
          contents: promptText,
          config: {
            maxOutputTokens: 220,
            systemInstruction:
              `You are the fast, warm voice-enabled assistant bot ("የቁርአን ማዕከል ረዳት") for Al-Falah Quran Center & Studio.\n` +
              `${langRule}\n` +
              `Reply INSTANTLY and concisely in 1-3 short, direct sentences using ONLY the verified facts below (plus brief Islamic greetings where natural). If suggesting an in-app page, choose the most relevant route from: "/", "/quran", "/nooraniya", "/kitab", "/adhkar", "/live", "/#register".\n` +
              `Also produce spokenSummary: 1 ultra-short plain-text sentence (under 180 chars, no markdown, no bullets, no emojis) ready for voice TTS.\n\n` +
              centerFacts,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                answer: { type: Type.STRING },
                spokenSummary: { type: Type.STRING },
                route: { type: Type.STRING },
                actionLabel: { type: Type.STRING },
                followUps: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
              },
              required: ['answer', 'spokenSummary'],
            },
          },
        })
      );

      const parsed = JSON.parse((response.text ?? '{}').trim()) as Partial<CenterAssistantResponse>;
      const cleanText = (s: unknown) =>
        String(s || '')
          .replace(/[\u0900-\u0DFF]+/g, '')
          .replace(/[ \t]{2,}/g, ' ')
          .trim();

      const allowedRoutes = new Set(['/', '/quran', '/nooraniya', '/kitab', '/adhkar', '/live', '/#register']);
      const candidateRoute = typeof parsed.route === 'string' && allowedRoutes.has(parsed.route.trim()) ? parsed.route.trim() : undefined;

      const out: CenterAssistantResponse = {
        answer: cleanText(parsed.answer),
        spokenSummary: cleanText(parsed.spokenSummary || parsed.answer).slice(0, 220),
        route: candidateRoute,
        actionLabel: candidateRoute ? cleanText(parsed.actionLabel).slice(0, 48) || undefined : undefined,
        followUps: Array.isArray(parsed.followUps)
          ? parsed.followUps.map(cleanText).filter(Boolean).slice(0, 3)
          : [],
      };

      if (cacheKey && out.answer) {
        if (centerAssistantCache.size >= 300) {
          const oldest = centerAssistantCache.keys().next().value;
          if (oldest) centerAssistantCache.delete(oldest);
        }
        centerAssistantCache.set(cacheKey, { value: out, expiresAt: Date.now() + 60 * 60_000 });
      }
      return out;
    } catch (err) {
      if (isTransientAiError(err)) {
        return buildTransientCenterAssistantFallback({
          question: cleanQ,
          language: opts.language,
          phone,
          whatsapp,
          email,
          telegram,
          coursesSummary: opts.coursesSummary,
          isLiveNow: Boolean(opts.isLiveNow),
        });
      }
      mapAiError(err);
    }
  };

  if (!cacheKey) return execute();
  const promise = execute().finally(() => {
    centerAssistantInFlight.delete(cacheKey);
  });
  centerAssistantInFlight.set(cacheKey, promise);
  return promise;
}

function tryInstantCenterAssistantAnswer(opts: {
  question: string;
  language?: 'auto' | 'am' | 'en' | 'ar';
  phone: string;
  whatsapp: string;
  email: string;
  telegram: string;
  coursesSummary?: string;
  isLiveNow: boolean;
}): CenterAssistantResponse | null {
  const q = opts.question.toLowerCase().trim();
  const isEn = opts.language === 'en';
  const isAr = opts.language === 'ar';

  if (
    q.includes('ገንቢ') ||
    q.includes('ሰራው') ||
    q.includes('የሰራ') ||
    q.includes('developer') ||
    q.includes('bot') ||
    q.includes('ቦት') ||
    q.includes('ምዝገባ') ||
    q.includes('መመዝገብ') ||
    q.includes('ክፍያ') ||
    q.includes('ዋጋ') ||
    q.includes('ብር') ||
    q.includes('ነጻ') ||
    q.includes('ነፃ') ||
    q.includes('ሙከራ') ||
    q.includes('enroll') ||
    q.includes('register') ||
    q.includes('fee') ||
    q.includes('price') ||
    q.includes('trial') ||
    q.includes('cost') ||
    q.includes('تسجيل') ||
    q.includes('ኑራንያ') ||
    q.includes('ኑራኒያ') ||
    q.includes('nooraniya') ||
    q.includes('نوران') ||
    q.includes('ቁርዓን') ||
    q.includes('ቁርአን') ||
    q.includes('ሙስሐፍ') ||
    q.includes('አስጠኝ') ||
    q.includes('quran') ||
    q.includes('tajwid') ||
    q.includes('tajweed') ||
    q.includes('قرآن') ||
    q.includes('ኪታብ') ||
    q.includes('ሰፊነ') ||
    q.includes('kitab') ||
    q.includes('safina') ||
    q.includes('سفينة') ||
    q.includes('አዝካር') ||
    q.includes('ሶባህ') ||
    q.includes('adhkar') ||
    q.includes('azkar') ||
    q.includes('أذكار') ||
    q.includes('ስርጭት') ||
    q.includes('ጁምዓ') ||
    q.includes('ቀጥታ') ||
    q.includes('live') ||
    q.includes('بث') ||
    q.includes('ክላስ') ||
    q.includes('ጎግል') ||
    q.includes('classroom') ||
    q.includes('meet') ||
    q.includes('ስልክ') ||
    q.includes('ዋትስአፕ') ||
    q.includes('ቴሌግራም') ||
    q.includes('አድራሻ') ||
    q.includes('contact') ||
    q.includes('phone') ||
    q.includes('whatsapp') ||
    q.includes('telegram') ||
    q.includes('ስለ ማዕከሉ') ||
    q.includes('አል-ፈላህ') ||
    q.includes('ሰዓት') ||
    q.includes('ኡስታዝ') ||
    q.includes('አስተማሪ') ||
    q.includes('መምህር') ||
    q.includes('ኮርስ') ||
    q.includes('ትምህርት') ||
    q.includes('ፕሮግራም') ||
    q.includes('ቦታ') ||
    q.includes('የት') ||
    q.includes('ኦንላይን') ||
    q.includes('በአካል') ||
    q.includes('ልጅ') ||
    q.includes('ህፃን') ||
    q.includes('ሴት') ||
    q.includes('እህት') ||
    q.includes('እንዴት') ||
    q.includes('እገዛ') ||
    q.includes('ጀምር') ||
    q.includes('teacher') ||
    q.includes('course') ||
    q.includes('location') ||
    q.includes('online') ||
    q.includes('kid') ||
    q.includes('women') ||
    q.includes('help') ||
    q.includes('start') ||
    q.includes('schedule') ||
    q.includes('ustaz') ||
    q.includes('ሰላም') ||
    q.includes('አሰላሙ') ||
    q === 'hi' ||
    q === 'hello' ||
    q.includes('assalamu') ||
    q.includes('السلام')
  ) {
    if (q.includes('ክላስ') || q.includes('ጎግል') || q.includes('classroom') || q.includes('meet')) {
      const answer = isEn
        ? 'Google Classroom and live teaching rooms (/classroom) are open directly with no Google login required — just enter your name and join.'
        : isAr
          ? 'فصول الدراسة المباشرة (/classroom) مفتوحة مباشرة بدون تسجيل دخول — أدخل اسمك فقط وانضم للدرس.'
          : 'ጎግል ክላስ ሩም እና የቀጥታ መማሪያ ክፍሎች (/classroom) ያለ ምንም ሎጊን ለተማሪዎችና ለኡስታዞች ክፍት ናቸው። ስምዎን ብቻ በመጻፍ በቀጥታ መግባት ይችላሉ!';
      return {
        answer,
        spokenSummary: answer,
        route: '/classroom',
        actionLabel: isEn ? 'Open Classroom' : isAr ? 'فتح الفصل' : 'ክላስ ሩም ክፈት',
        followUps: isEn ? ['Registration', 'About center'] : ['ምዝገባ', 'ስለ ማዕከሉ'],
      };
    }
    if (q.includes('ሰላም') || q.includes('አሰላሙ') || q === 'hi' || q === 'hello' || q.includes('assalamu') || q.includes('السلام')) {
      const answer = isEn
        ? 'Wa Alaikum Assalam! How can I help? Ask about fees, free trial classes, Nooraniya, Quran Tutor, Kitab, Adhkar, or live Classroom.'
        : isAr
          ? 'وعليكم السلام ورحمة الله! كيف يمكنني مساعدتك؟ اسأل عن الرسوم، التجويد، النورانية، الأذكار أو الفصول المباشرة.'
          : 'ወዓለይኩሙ-ስሰላም ወራሕመቱላህ! በምን ልርዳዎት? ስለ ክፍያ፣ ስለ ነፃ የሙከራ ክላስ፣ ስለ ቁርዓን አስጠኝ፣ ኑራንያ፣ ኪታብ ወይም አዝካር ይጠይቁኝ።';
      return { answer, spokenSummary: answer, followUps: isEn ? ['Fees', 'Quran Tutor', 'Adhkar'] : ['ክፍያ ስንት ነው?', 'ቁርዓን ለሁሉም', 'አዝካር'] };
    }
    if (q.includes('ስልክ') || q.includes('ዋትስአፕ') || q.includes('ቴሌግራም') || q.includes('አድራሻ') || q.includes('contact') || q.includes('phone') || q.includes('whatsapp') || q.includes('telegram')) {
      const answer = isEn
        ? `Contact Al-Falah Center: Phone/WhatsApp/IMO ${opts.phone}, Email ${opts.email}, Telegram ${opts.telegram}.`
        : isAr
          ? `للتواصل مع مركز الفلاح: هاتف/واتساب ${opts.phone}، البريد ${opts.email}.`
          : `የማዕከሉ ቀጥታ አድራሻ፦ ስልክ/ዋትስአፕ/ኢሞ ${opts.phone}፣ ኢሜይል ${opts.email}፣ ቴሌግራም ${opts.telegram}።`;
      return { answer, spokenSummary: answer, followUps: isEn ? ['Registration', 'About center'] : ['ምዝገባ', 'ስለ ማዕከሉ'] };
    }
    if (q.includes('አስተማሪ') || q.includes('መምህር') || q.includes('ኡስታዝ') || q.includes('teacher') || q.includes('ustaz')) {
      const answer = isEn
        ? 'Our teachers are qualified male and female Ustazs in Quran Hifz, Tajwid, Nooraniya, and Fiqh. You can choose your preferred Ustaz and switch anytime.'
        : isAr
          ? 'معلمونا أساتذة ومعلمات مؤهلون في التحفيظ والتجويد والنورانية والفقه، مع إمكانية اختيار الأستاذ أو تغييره في أي وقت.'
          : 'መምህሮቻችን በቁርዓን ሂፍዝ፣ ተጅዊድ፣ ኑራንያ እና ፊቅህ ልምድ ያላቸው ብቁ ወንድና ሴት ኡስታዞች ናቸው። የሚመችዎትን ኡስታዝ መምረጥና ካስፈለገም መቀየር ይችላሉ።';
      return {
        answer,
        spokenSummary: answer,
        route: '/#register',
        actionLabel: isEn ? 'Choose Ustaz / Register' : isAr ? 'سجّل الآن' : 'ኡስታዝ ይምረጡ / ይመዝገቡ',
        followUps: isEn ? ['Fees', 'About center'] : ['ምዝገባ', 'ስለ ማዕከሉ'],
      };
    }
    return buildTransientCenterAssistantFallback(opts);
  }
  return null;
}

function buildTransientCenterAssistantFallback(opts: {
  question: string;
  language?: 'auto' | 'am' | 'en' | 'ar';
  phone: string;
  whatsapp: string;
  email: string;
  telegram: string;
  coursesSummary?: string;
  isLiveNow: boolean;
}): CenterAssistantResponse {
  const q = opts.question.toLowerCase();
  const isEn = opts.language === 'en';
  const isAr = opts.language === 'ar';

  if (q.includes('ገንቢ') || q.includes('ሰራው') || q.includes('የሰራ') || q.includes('developer') || q.includes('bot') || q.includes('ቦት')) {
    if (isEn) {
      const answer = 'This website and platform was built by a web, web-app, and automation developer (alfelah.ai.studio), specializing in educational portals, Telegram bots, and voice/chat assistants.';
      return { answer, spokenSummary: answer, followUps: ['About the center', 'Registration'] };
    }
    const answer =
      'ይህ ድረ-ገጽና ሲስተም የተገነባው በድረ-ገጽ፣ በዌብ አፕሊኬሽን እና በአውቶሜሽን ልማት ገንቢ (alfelah.ai.studio) ነው። የምንሰጣቸው አገልግሎቶች ዘመናዊ የትምህርት ፖርታሎች፣ ዝግጁ ሲስተሞች፣ የቴሌግራም ቦቶች እና የድምጽ ረዳት ቦቶች ናቸው።';
    return {
      answer,
      spokenSummary:
        'ይህ ድረ-ገጽ የተገነባው በድረ-ገጽ እና በአውቶሜሽን ልማት ገንቢ አልፈላህ ኤአይ ስቱዲዮ ነው። ዘመናዊ ፖርታሎች፣ የቴሌግራም ቦቶች እና የድምጽ ረዳቶችን እንገነባለን።',
      followUps: ['ስለ ማዕከሉ', 'ምዝገባ', 'ኑራንያ'],
    };
  }

  if (q.includes('ምዝገባ') || q.includes('መመዝገብ') || q.includes('ክፍያ') || q.includes('ነጻ') || q.includes('ነፃ') || q.includes('ሙከራ') || q.includes('enroll') || q.includes('fee')) {
    if (isEn) {
      const answer = `We offer a Free Trial Class (0 ETB) before enrolling, and monthly plans typically range from 1,200 to 1,500 ETB/month with flexible time and Ustaz choice. Contact: ${opts.phone} or WhatsApp ${opts.whatsapp}.`;
      return { answer, spokenSummary: answer, route: '/#register', actionLabel: 'Open Registration', followUps: ['Courses', 'Friday Live'] };
    }
    const answer =
      `በአል-ፈላህ ማዕከል ከመመዝገብዎ በፊት ነፃ የሙከራ ክላስ (0 ብር) ማግኘት ይችላሉ። መደበኛ ወርሃዊ ክፍያ ከ1,200 እስከ 1,500 ብር ሲሆን በመረጡት ሰዓትና ኡስታዝ መማር ይችላሉ። ለፈጣን እገዛ: ${opts.phone} (WhatsApp: ${opts.whatsapp})።`;
    return {
      answer,
      spokenSummary:
        `በአል-ፈላህ ማዕከል ነፃ የሙከራ ክላስ አለ። መደበኛ ወርሃዊ ክፍያ ከአንድ ሺህ ሁለት መቶ እስከ አንድ ሺህ አምስት መቶ ብር ነው። በ ${opts.phone} መደወል ወይም በድረ-ገጹ መመዝገብ ይችላሉ።`,
      route: '/#register',
      actionLabel: 'ወደ ምዝገባ ገጽ ሂድ',
      followUps: ['ስለ ማዕከሉ', 'ቁርዓን ለሁሉም', 'ኑራንያ'],
    };
  }

  if (q.includes('ኑራንያ') || q.includes('nooraniya') || q.includes('نوران')) {
    const answer =
      'ቃኢዳቱ ኑራንያ ክፍል ሁሉንም 17 ትምህርቶች በተጅዊድ ቀለም ተለይተው፣ በኡስታዝ ድምጽ (1x ወይም በድግግሞሽ) እና በቀጥታ የAI የድምጽ አራሚ እንዲለማመዱ ያስችላል።';
    return {
      answer,
      spokenSummary: answer,
      route: '/nooraniya',
      actionLabel: 'ኑራንያ ክፈት',
      followUps: ['ቁርዓን ለሁሉም', 'ምዝገባ'],
    };
  }

  if (q.includes('ቁርዓን') || q.includes('ቁርአን') || q.includes('ሙስሐፍ') || q.includes('quran') || q.includes('قرآن')) {
    const answer =
      'በ«ቁርዓን ለሁሉም» ክፍል 604 ገጽ የቀለም ሙስሐፍ፣ 10 ታዋቂ ቃሪዎች (≥7x ድግግሞሽ)፣ ቃል በቃል ልምምድ፣ የAI ቂርአት አራሚ እና በቀን 3 ጊዜ የጥናት ማስታወሻ ያገኛሉ።';
    return {
      answer,
      spokenSummary: answer,
      route: '/quran',
      actionLabel: 'ቁርዓን ክፈት',
      followUps: ['ኑራንያ', 'ኪታብ'],
    };
  }

  if (q.includes('ኪታብ') || q.includes('ሰፊነ') || q.includes('kitab') || q.includes('safina')) {
    const answer =
      'በሰፊነቱን-ነጃት ኪታብ ክፍል የኪታቡ 10 ምዕራፎች በአረብኛ፣ በአማርኛ ትርጉም፣ ባለ 78 ገጽ PDF፣ በኡስታዝ አህመድ ኡመር 10 የድምጽ ደርሶች እና የAI ጥያቄ መለማመጃ ይገኛሉ።';
    return {
      answer,
      spokenSummary: answer,
      route: '/kitab',
      actionLabel: 'ኪታብ ክፈት',
      followUps: ['አዝካር', 'ምዝገባ'],
    };
  }

  if (q.includes('አዝካር') || q.includes('adhkar') || q.includes('أذكار')) {
    const answer =
      'በዕለት አዝካር ክፍል የጠዋትና የማታ አዝካሮች ከተሽኪል፣ የአማርኛ ትርጉም፣ የድምጽ ንባብ እና የመቁጠሪያ (ተስቢህ) ጋር ተዘጋጅተዋል።';
    return {
      answer,
      spokenSummary: answer,
      route: '/adhkar',
      actionLabel: 'አዝካር ክፈት',
      followUps: ['ቁርዓን ለሁሉም', 'ምዝገባ'],
    };
  }

  if (isAr) {
    const answer = `أهلاً بكم في مركز الفلاح للقرآن والعلوم الإسلامية. نقدم دروس القرآن والتجويد والنورانية وسفينة النجاة حضورياً وعبر الإنترنت، مع بث مباشر كل جمعة الساعة 3:30 مساءً. للتواصل: ${opts.phone}`;
    return { answer, spokenSummary: answer, route: '/live', actionLabel: 'البث المباشر' };
  }

  if (isEn) {
    const answer = `Al-Falah Quran Center offers flexible in-person (Addis Ababa) and online 1-on-1 Quran Hifz, Tajwid, Nooraniya, Safinat al-Naja Kitab, and Daily Adhkar classes, plus a Friday 3:30 LT live broadcast. Contact: ${opts.phone}, ${opts.email}.`;
    return { answer, spokenSummary: answer, route: '/#register', actionLabel: 'Register / Free Trial' };
  }

  const liveLine = opts.isLiveNow ? 'አሁን ቀጥታ ስርጭት በመካሄድ ላይ ነው! ' : '';
  const courseNote = opts.coursesSummary ? ` ዋና ትምህርቶች: ${opts.coursesSummary}።` : '';
  const answer =
    `${liveLine}አል-ፈላህ የቁርዓን እና የኢስላማዊ እውቀት ማዕከል በአዲስ አበባ በአካልና በኦንላይን 1-ለ-1 የቁርዓን ሂፍዝ፣ ተጅዊድ፣ ቃኢዳቱ ኑራንያ፣ ሰፊነቱን-ነጃት ኪታብ እና አዝካር ያስተምራል። ዘወትር ጁምዓ ምሽት 3:30 ቀጥታ ስርጭት አለን።${courseNote} ስልክ: ${opts.phone}።`;
  return {
    answer,
    spokenSummary:
      `${liveLine}አል-ፈላህ ማዕከል በአካልና በኦንላይን ቁርዓን፣ ተጅዊድ፣ ኑራንያና ኪታብ ያስተምራል። ዘወትር ጁምዓ ምሽት 3:30 ቀጥታ ስርጭት አለን። መረጃና ምዝገባ በ ${opts.phone} ያገኛሉ።`,
    route: q.includes('ስርጭት') || q.includes('ጁምዓ') || q.includes('live') ? '/live' : '/',
    actionLabel: q.includes('ስርጭት') || q.includes('ጁምዓ') || q.includes('live') ? 'ቀጥታ ስርጭት ክፈት' : 'ምዝገባ እና ኮርሶች',
    followUps: ['ምዝገባ', 'ኑራንያ', 'ቁርዓን ለሁሉም'],
  };
}

async function synthesizeSpeechViaLiveApi(opts: {
  text: string;
  voice: CoachVoiceId | 'Zephyr';
  systemInstruction: string;
  timeoutMs?: number;
}): Promise<{ audioBase64: string; mimeType: string }> {
  const liveAi = getLiveAiClient();
  const pcmChunks: Buffer[] = [];
  let settled = false;
  let sessionRef: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        sessionRef?.close();
      } catch {
        // ignore
      }
      if (pcmChunks.length > 0) {
        const joined = Buffer.concat(pcmChunks).toString('base64');
        resolve(ensurePlayableWavBase64(joined, 'audio/pcm;rate=24000'));
      } else {
        reject(new Error('AI_TIMEOUT'));
      }
    }, opts.timeoutMs ?? 12_000);

    const finishSuccess = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        sessionRef?.close();
      } catch {
        // ignore
      }
      if (pcmChunks.length === 0) {
        reject(new Error('AI_EMPTY_RESPONSE'));
        return;
      }
      const joined = Buffer.concat(pcmChunks).toString('base64');
      resolve(ensurePlayableWavBase64(joined, 'audio/pcm;rate=24000'));
    };

    const finishError = (err: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        sessionRef?.close();
      } catch {
        // ignore
      }
      reject(err);
    };

    liveAi.live
      .connect({
        model: 'gemini-4-live',
        config: {
          responseModalities: [Modality.AUDIO],
          thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: opts.voice },
            },
          },
          systemInstruction: opts.systemInstruction,
        },
        callbacks: {
          onmessage: (message: LiveServerMessage) => {
            for (const part of message.serverContent?.modelTurn?.parts ?? []) {
              if (part.inlineData?.data) {
                pcmChunks.push(Buffer.from(part.inlineData.data, 'base64'));
              }
            }
            if (message.serverContent?.turnComplete || message.serverContent?.generationComplete) {
              finishSuccess();
            }
          },
          onerror: (ev: ErrorEvent) => {
            finishError(new Error(ev.message || 'Live speech error'));
          },
          onclose: () => {
            if (!settled) {
              if (pcmChunks.length > 0) {
                finishSuccess();
              } else {
                finishError(new Error('AI_EMPTY_RESPONSE'));
              }
            }
          },
        },
      })
      .then((session) => {
        if (settled) {
          try {
            session.close();
          } catch {
            // ignore
          }
          return;
        }
        sessionRef = session;
        session.sendRealtimeInput({ text: opts.text });
      })
      .catch(finishError);
  });
}

const studyCallTtsCache = new Map<string, { audioBase64: string; mimeType: string; expiresAt: number }>();

export async function generateStudyCallSpeech(opts: {
  studentName: string;
  slotLabel: string;
  lang: 'am' | 'ar' | 'en';
}): Promise<{ audioBase64: string; mimeType: string; scriptText: string }> {
  const ttsAi = getLiveAiClient(); // uses v1beta required for speechConfig/speechMetadata
  const cleanName = opts.studentName.trim().slice(0, 80) || 'Student';
  const cleanSlot = opts.slotLabel.trim().slice(0, 40);

  const scriptText =
    opts.lang === 'ar'
      ? `يا ${cleanName}، لقد حان وقت دراسة القرآن الكريم (${cleanSlot}). تفضل بفتح المصحف وابدأ المراجعة.`
      : opts.lang === 'en'
        ? `${cleanName}, your Quran study time (${cleanSlot}) has arrived. Please open Quran for All and begin reciting.`
        : `${cleanName}፣ የ${cleanSlot} የቁርዓን ጥናት ሰዓት ደርሷል! እባክዎ ቁርዓን ለሁሉም ክፍልን ከፍተው ጥናትዎን ይጀምሩ።`;

  const cacheKey = `${opts.lang}|${cleanSlot}|${cleanName.toLowerCase()}`;
  const cached = studyCallTtsCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { audioBase64: cached.audioBase64, mimeType: cached.mimeType, scriptText };
  }

  try {
    const ttsAttempts: Array<{ model: 'gemini-3.8-flash-lite-tts' | 'gemini-3.8-flash-tts'; delayMs: number }> = [
      { model: 'gemini-3.8-flash-lite-tts', delayMs: 0 },
      { model: 'gemini-3.8-flash-tts', delayMs: 150 },
    ];
    let rawBase64 = '';
    let rawMimeType: string | undefined;
    let lastError: unknown;
    for (let i = 0; i < ttsAttempts.length; i++) {
      const attempt = ttsAttempts[i];
      if (attempt.delayMs > 0) await sleep(attempt.delayMs);
      try {
        const response = await withTimeout(
          ttsAi.models.generateContent({
            model: attempt.model,
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    text: scriptText,
                    speechMetadata: {
                      style: 'Warm, respectful, clear male Islamic teacher reminder',
                    },
                  },
                ],
              },
            ],
            config: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: 'Charon' },
                },
              },
            },
          }),
          20_000
        );
        const inlineData = response.candidates?.[0]?.content?.parts?.[0]?.inlineData;
        rawBase64 = inlineData?.data ?? '';
        rawMimeType = inlineData?.mimeType;
        if (!rawBase64) throw new Error('AI_EMPTY_RESPONSE');
        break;
      } catch (err) {
        lastError = err;
        if (!isTransientAiError(err) || i === ttsAttempts.length - 1) {
          rawBase64 = '';
        }
      }
    }

    let audioOut: { audioBase64: string; mimeType: string };
    if (rawBase64) {
      audioOut = ensurePlayableWavBase64(rawBase64, rawMimeType);
    } else if (isTransientAiError(lastError)) {
      audioOut = await synthesizeSpeechViaLiveApi({
        text: scriptText,
        voice: 'Charon',
        systemInstruction:
          'You are a warm, respectful male Quran teacher. Read the exact message provided word-for-word clearly and naturally in the same language, without adding extra words.',
      });
    } else {
      throw lastError ?? new Error('AI_EMPTY_RESPONSE');
    }

    if (studyCallTtsCache.size > 120) {
      const oldest = studyCallTtsCache.keys().next().value;
      if (oldest) studyCallTtsCache.delete(oldest);
    }
    studyCallTtsCache.set(cacheKey, {
      audioBase64: audioOut.audioBase64,
      mimeType: audioOut.mimeType,
      expiresAt: Date.now() + 6 * 3600_000,
    });

    return { audioBase64: audioOut.audioBase64, mimeType: audioOut.mimeType, scriptText };
  } catch (err) {
    mapAiError(err);
  }
}

export type CoachVoiceId = 'Charon' | 'Fenrir' | 'Kore';
export type CoachPresetKind =
  | 'ayah_skipped'
  | 'phrase_skipped'
  | 'tajweed'
  | 'over3'
  | 'retry_please'
  | 'listen_correct'
  | 'start_practice'
  | 'nooraniya_rule'
  | 'nooraniya_skipped'
  | 'completed_next'
  | 'studio_promo';

export const COACH_PRESET_SCRIPTS: Record<CoachPresetKind, Record<'am' | 'ar' | 'en', string>> = {
  ayah_skipped: {
    am: 'አንቀጹን ሳያልፉ ከዚህ ጀምረው ያንብቡ።',
    ar: 'اقرأ هذه الآية بالترتيب دون تجاوز.',
    en: 'Read this Ayah in order without skipping.',
  },
  phrase_skipped: {
    am: 'ያለፉትን ቃል አስተካክለው ያንብቡ።',
    ar: 'اقرأ الكلمات التي فاتت بالترتيب.',
    en: 'Read the skipped words in order.',
  },
  tajweed: {
    am: 'ተጅዊዱን አስተካክለው ይህን አንቀጽ እንደገና ያንብቡ።',
    ar: 'أعد قراءة الآية مع ضبط التجويد.',
    en: 'Adjust the Tajweed and read this Ayah again.',
  },
  over3: {
    am: 'ትክክለኛውን ንባብ አዳምጠው እንደገና ያንብቡ።',
    ar: 'استمع للتلاوة الصحيحة ثم أعد القراءة.',
    en: 'Listen to the correct recitation, then read again.',
  },
  retry_please: {
    am: 'አስተካክለው እንደገና ያንብቡ።',
    ar: 'أعد القراءة مع التصحيح.',
    en: 'Correct it and read again.',
  },
  listen_correct: {
    am: 'ትክክለኛውን ንባብ ያድምጡ።',
    ar: 'استمع إلى القراءة الصحيحة.',
    en: 'Listen to the correct recitation.',
  },
  start_practice: {
    am: 'አሁን ያንብቡ።',
    ar: 'اقرأ الآن.',
    en: 'Read now.',
  },
  nooraniya_rule: {
    am: 'የፊደሉን ድምፅና ሐረካ አስተካክለው ያንብቡ።',
    ar: 'أعد النطق مع ضبط الحرف والحركة.',
    en: 'Adjust the letter sound and vowel and read again.',
  },
  nooraniya_skipped: {
    am: 'ሳያልፉ ከዚህ ሳጥን ጀምረው ያንብቡ።',
    ar: 'اقرأ من هذه الخانة دون تجاوز.',
    en: 'Read from this box without skipping.',
  },
  completed_next: {
    am: 'ትክክል ነው፣ ቀጣዩን ያንብቡ።',
    ar: 'صحيح، اقرأ التالي.',
    en: 'Correct, read the next one.',
  },
  studio_promo: {
    am: 'አሰላም አለይኩም ወራህመቱላሂ ወበረካቱሁ። ይህ አልፈላህ ስቱዲዮ የቁርአን ማዕከል እና አካዳሚ ነው። ቁርአን ባለበት ሆኖ ለመማር አልፈላህ ስቱዲዮን ምርጫዎ ያድርጉ። በአካል እና በኦንላይን፣ በመረጡት ሰዓት በሚመችዎት ኡስታዝ — ካልተመችዎት ሰዓቱን መቀየር፣ ካልተመችዎት ኡስታዙን መቀየር በአልፈላህ የቁርአን አካዳሚ ይቻላል። ዘወትር ጁምዓ ምሽት 3 ሰዓት ተኩል የአልፈላህ ስቱዲዮ ቀጥታ ስርጭትን ይከታተሉ፤ የተጅዊድ ትምህርቶች፣ የተጅዊድ ጥያቄ እና መልስ፣ የተጅዊድ ውድድሮች እና የተጅዊድ ፈተናዎች ሁልጊዜ ጁምዓ ምሽት 3 ሰዓት ተኩል ይጠብቅዎታል። አልፈላህ ሁሌም ለእውቀት እና ለለውጥ! አልፈላህ ስቱዲዮን ብቸኛ ምርጫዎ ያድርጉ።',
    ar: 'السلام عليكم ورحمة الله وبركاته. هذا أستوديو الفلاح مركز وأكاديمية القرآن الكريم. لتعلم القرآن أينما كنتم اجعلوا أستوديو الفلاح خياركم الأول. حضورياً وعبر الإنترنت، في الوقت الذي تختارونه ومع الأستاذ الذي يناسبكم، مع إمكانية تغيير الوقت أو تغيير الأستاذ متى احتجتم. تابعوا البث المباشر لأستوديو الفلاح كل ليلة جمعة الساعة 3:30: دروس التجويد، أسئلة وأجوبة في التجويد، مسابقات التجويد، واختبارات التجويد. الفلاح دائماً للعلم والتغيير.',
    en: 'Assalamu Alaikum Warahmatullahi Wabarakatuh. This is Al-Falah Studio Quran Center and Academy. Learn the Quran from wherever you are, in-person or online, at your chosen schedule and with your preferred Ustaz — with full flexibility to switch your time or switch your Ustaz anytime. Tune in to the Al-Falah Studio live broadcast every Friday night at 3:30 for live Tajweed lessons, Tajweed Q and A, Tajweed competitions, and Tajweed exams. Al-Falah, always for knowledge and lasting growth.',
  },
};

const coachTtsCache = new Map<string, { audioBase64: string; mimeType: string; expiresAt: number }>();
const inflightCoachTts = new Map<string, Promise<{ audioBase64: string; mimeType: string }>>();
const COACH_TTS_CACHE_DIR = path.resolve(process.cwd(), 'data', 'coach-tts-cache');

function sanitizeCoachSpokenText(raw: string): string {
  return raw
    .replace(/[«»""''()[\]{}]/g, ' ')
    .replace(/፦/g, '፣ ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 900);
}

function getDiskCachedCoachTts(cacheKey: string): { audioBase64: string; mimeType: string } | null {
  try {
    const hash = crypto.createHash('sha256').update(cacheKey).digest('hex');
    const filePath = path.join(COACH_TTS_CACHE_DIR, `${hash}.wav`);
    if (fs.existsSync(filePath)) {
      const buf = fs.readFileSync(filePath);
      if (buf.length > 44) {
        return { audioBase64: buf.toString('base64'), mimeType: 'audio/wav' };
      }
    }
  } catch {
    // ignore cache read error
  }
  return null;
}

function saveDiskCachedCoachTts(cacheKey: string, audioBase64: string): void {
  try {
    if (!fs.existsSync(COACH_TTS_CACHE_DIR)) {
      fs.mkdirSync(COACH_TTS_CACHE_DIR, { recursive: true });
    }
    const hash = crypto.createHash('sha256').update(cacheKey).digest('hex');
    const filePath = path.join(COACH_TTS_CACHE_DIR, `${hash}.wav`);
    fs.writeFileSync(filePath, Buffer.from(audioBase64, 'base64'));
  } catch {
    // ignore disk cache write error
  }
}

export async function generateQuranCoachSpeech(opts: {
  text: string;
  lang: 'am' | 'ar' | 'en';
  voice?: CoachVoiceId;
  stylePreset?: 'coach' | 'madinah_adhkar' | 'assistant';
}): Promise<{ audioBase64: string; mimeType: string }> {
  const cleanText = sanitizeCoachSpokenText(opts.text);
  if (!cleanText) {
    throw new Error('COACH_TEXT_EMPTY');
  }
  const stylePreset =
    opts.stylePreset === 'madinah_adhkar'
      ? 'madinah_adhkar'
      : opts.stylePreset === 'assistant'
        ? 'assistant'
        : 'coach';
  const voice: CoachVoiceId =
    opts.voice === 'Fenrir' || opts.voice === 'Kore' || opts.voice === 'Charon'
      ? opts.voice
      : 'Charon';

  const cacheKey = `v8|${stylePreset}|${voice}|${opts.lang}|${cleanText}`;
  const cached = coachTtsCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { audioBase64: cached.audioBase64, mimeType: cached.mimeType };
  }

  const diskCached = getDiskCachedCoachTts(cacheKey);
  if (diskCached) {
    coachTtsCache.set(cacheKey, {
      audioBase64: diskCached.audioBase64,
      mimeType: diskCached.mimeType,
      expiresAt: Date.now() + 24 * 3600_000,
    });
    return diskCached;
  }

  const existingInflight = inflightCoachTts.get(cacheKey);
  if (existingInflight) {
    return existingInflight;
  }

  const styleHint =
    stylePreset === 'madinah_adhkar'
      ? opts.lang === 'ar'
        ? 'Very deep, booming, warm baritone male Hadith and Adhkar narrator voice in the dignified, serene broadcast style of Al-Masjid an-Nabawi in Madinah (المسجد النبوي الشريف), like the reverent opening narrator before Morning Adhkar. Low resonant chest voice, slow calm pace, crystal-clear Classical Arabic Tashkeel pronunciation, gentle natural pauses between phrases. Read ONLY the exact given text word-for-word with zero extra words or commentary.'
        : 'Very deep, warm, resonant baritone male narrator voice in the calm, dignified broadcast style of Al-Masjid an-Nabawi in Madinah. Measured peaceful pace, rich low timbre, clear gentle articulation, reading ONLY the exact given text word-for-word.'
      : stylePreset === 'assistant'
        ? opts.lang === 'ar'
          ? 'Warm, crisp, brisk Arabic assistant speaking the exact text naturally.'
          : opts.lang === 'en'
            ? 'Warm, crisp, brisk English assistant speaking the exact text naturally.'
            : 'Warm, crisp, brisk Ethiopian Amharic male assistant speaking ONLY the exact text naturally.'
        : opts.lang === 'ar'
          ? 'Direct, clear male Quran teacher reading ONLY the exact given Arabic/Tajweed phrase word-for-word at a crisp steady pace with zero extra words or commentary.'
          : opts.lang === 'en'
            ? 'Direct, clear male Quran teacher reading ONLY the exact given phrase word-for-word at a crisp steady pace with zero extra words or commentary.'
            : 'Direct, clear Ethiopian male Quran Ustaz reading ONLY the exact given Amharic and Arabic recitation phrase word-for-word cleanly with zero extra words, greetings, or commentary.';

  const task = (async () => {
    const ttsAi = getLiveAiClient();
    const ttsAttempts: Array<{ model: 'gemini-3.8-flash-lite-tts' | 'gemini-3.8-flash-tts'; delayMs: number; timeoutMs: number }> =
      stylePreset === 'assistant'
        ? [
            { model: 'gemini-3.8-flash-lite-tts', delayMs: 0, timeoutMs: 5_500 },
            { model: 'gemini-3.8-flash-tts', delayMs: 80, timeoutMs: 5_500 },
          ]
        : [
            { model: 'gemini-3.8-flash-lite-tts', delayMs: 0, timeoutMs: 18_000 },
            { model: 'gemini-3.8-flash-tts', delayMs: 120, timeoutMs: 18_000 },
          ];
    let rawBase64 = '';
    let rawMimeType: string | undefined;
    let lastError: unknown;
    try {
      for (let i = 0; i < ttsAttempts.length; i++) {
        const attempt = ttsAttempts[i];
        if (attempt.delayMs > 0) await sleep(attempt.delayMs);
        try {
          const response = await withTimeout(
            ttsAi.models.generateContent({
              model: attempt.model,
              contents: [
                {
                  role: 'user',
                  parts: [
                    {
                      text: cleanText,
                      speechMetadata: {
                        style: styleHint,
                      },
                    },
                  ],
                },
              ],
              config: {
                responseModalities: ['AUDIO'],
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: { voiceName: voice },
                  },
                },
              },
            }),
            attempt.timeoutMs
          );
          const inlineData = response.candidates?.[0]?.content?.parts?.[0]?.inlineData;
          rawBase64 = inlineData?.data ?? '';
          rawMimeType = inlineData?.mimeType;
          if (!rawBase64) throw new Error('AI_EMPTY_RESPONSE');
          break;
        } catch (err) {
          lastError = err;
          if (!isTransientAiError(err) || i === ttsAttempts.length - 1) {
            rawBase64 = '';
          }
        }
      }

      let audioOut: { audioBase64: string; mimeType: string };
      if (rawBase64) {
        audioOut = ensurePlayableWavBase64(rawBase64, rawMimeType);
      } else if (isTransientAiError(lastError)) {
        audioOut = await synthesizeSpeechViaLiveApi({
          text: cleanText,
          voice,
          timeoutMs: cleanText.length > 200 ? 22_000 : 12_000,
          systemInstruction:
            `Speak ONLY the exact input text word-for-word in ${
              opts.lang === 'ar' ? 'Arabic' : opts.lang === 'en' ? 'English' : 'Ethiopian Amharic'
            }. NEVER add greetings, filler, or anything outside the provided text.`,
        });
      } else {
        throw lastError ?? new Error('AI_EMPTY_RESPONSE');
      }

      if (coachTtsCache.size > 200) {
        const oldest = coachTtsCache.keys().next().value;
        if (oldest) coachTtsCache.delete(oldest);
      }
      coachTtsCache.set(cacheKey, {
        audioBase64: audioOut.audioBase64,
        mimeType: audioOut.mimeType,
        expiresAt: Date.now() + 24 * 3600_000,
      });
      saveDiskCachedCoachTts(cacheKey, audioOut.audioBase64);

      return audioOut;
    } catch (err) {
      mapAiError(err);
    }
  })();

  inflightCoachTts.set(cacheKey, task);
  try {
    return await task;
  } finally {
    inflightCoachTts.delete(cacheKey);
  }
}

export async function getCoachPresetClip(opts: {
  kind: CoachPresetKind;
  lang: 'am' | 'ar' | 'en';
  voice?: CoachVoiceId;
}): Promise<{ audioBase64: string; mimeType: string; scriptText: string }> {
  const scriptText = COACH_PRESET_SCRIPTS[opts.kind][opts.lang];
  const audio = await generateQuranCoachSpeech({
    text: scriptText,
    lang: opts.lang,
    voice: opts.voice ?? 'Charon',
  });
  return { ...audio, scriptText };
}

const TAJWEED_RULE_HINTS: Record<string, { en: string; am: string; ar: string }> = {
  h: { en: 'Hamzat Wasl (silent when joining)', am: 'ሐምዘቱል ወስል (ተያይዞ ሲነበብ አይነበብም)', ar: 'همزة وصل' },
  l: { en: 'Silent Lam Shamsiyyah', am: 'ላም ሸምሲያ (አይነበብም)', ar: 'لام شمسية' },
  s: { en: 'Silent Letter', am: 'የማይነበብ ፊደል', ar: 'حرف صامت' },
  n: { en: 'Madd Normal (2 beats)', am: 'መድ ጠቢዒይ (2 ሐረካ)', ar: 'مد طبيعي ٢' },
  p: { en: 'Madd Permissible (2-6 beats)', am: 'መድ ጃኢዝ / ዓሪድ (2-6 ሐረካ)', ar: 'مد جائز ٢-٦' },
  m: { en: 'Madd Necessary (6 beats)', am: 'መድ ላዚም (6 ሐረካ)', ar: 'مد لازم ٦' },
  o: { en: 'Madd Obligatory (4-5 beats)', am: 'መድ ዋጂብ (4-5 ሐረካ)', ar: 'مد واجب ٤-٥' },
  q: { en: 'Qalqalah (echo bounce)', am: 'ቀልቀላ (የሚነጥር ድምጽ)', ar: 'قلقلة' },
  g: { en: 'Ghunnah (2-beat nasalization)', am: 'ጉናህ (በአፍንጫ 2 ሐረካ)', ar: 'غنة' },
  u: { en: 'Idgham with Ghunnah', am: 'ኢድጋም ከጉናህ ጋር', ar: 'إدغام بغنة' },
  w: { en: 'Idgham without Ghunnah', am: 'ኢድጋም ያለ ጉናህ', ar: 'إدغام بلا غنة' },
  f: { en: 'Ikhfa (concealment + nasal)', am: 'ኢኽፋእ (ስውር ድምጽ)', ar: 'إخفاء' },
  c: { en: 'Ikhfa Shafawi', am: 'ኢኽፋእ ሸፈዊ', ar: 'إخفاء شفوي' },
  i: { en: 'Iqlab (noon to meem)', am: 'ኢቅላብ (ኑን ወደ ሚም)', ar: 'إقلاب' },
  d: { en: 'Idgham Mutajanisayn', am: 'ኢድጋም ሙተጃኒሰይን', ar: 'إدغام متجانسين' },
  b: { en: 'Idgham Mutaqaribayn', am: 'ኢድጋም ሙተቃሪበይን', ar: 'إدغام متقاربين' },
};

function extractTajweedRuleList(expectedTajweed: string | undefined, lang: 'am' | 'ar' | 'en'): string[] {
  if (!expectedTajweed) return [];
  const seen = new Set<string>();
  const regex = /\[([a-z])(?::[^\[]*)?\[([^\]]+)\]/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(expectedTajweed)) !== null) {
    const code = match[1].toLowerCase();
    const snippet = match[2].trim();
    const meta = TAJWEED_RULE_HINTS[code];
    if (!meta || !snippet) continue;
    const label = lang === 'ar' ? meta.ar : lang === 'en' ? meta.en : meta.am;
    seen.add(`${label}: «${snippet}»`);
    if (seen.size >= 14) break;
  }
  return Array.from(seen);
}

export interface RecitationCheckResult {
  matched: boolean;
  hasMistake: boolean;
  tajweedViolated: boolean;
  violatedTajweedRules: string[];
  ayahSkipped: boolean;
  skippedAyahNumbers: number[];
  jumpedToAyahNumber: number | null;
  transcribedArabic: string;
  mistakeCountEstimate: number;
  mistakeWords: string[];
  feedback: string;
}

const SILENCE_FEEDBACK_RE =
  /didn'?t\s*hear|could\s*not\s*hear|couldn'?t\s*hear|can'?t\s*hear|cannot\s*hear|unable\s*to\s*hear|no\s*(speech|voice|audio|sound)|not\s*audible|inaudible|unclear\s*(audio|voice|sound)|silent|silence|mute|unintelligible|አልተሰማ|አይሰማ|ድምጽ.*የለ|ድምፅ.*የለ|ድምጹ.*አል|ድምፁ.*አል|ምንም.*አልተነበበ|ምንም.*አላነበብ|አልተቀዳ|لم\s*أسمع|لا\s*يوجد\s*صوت|الصوت\s*غير\s*مسموع|غير\s*واضح/i;

async function blindTranscribeArabicAudio(
  ai: GoogleGenAI,
  cleanMime: string,
  cleanAudioData: string,
  timeoutMs: number
): Promise<{ speechDetected: boolean; transcribedArabic: string; phoneticDetail: string }> {
  const attempts: Array<{ model: 'gemini-3.5-flash-lite' | 'gemini-4-hydrogen'; thinkingLevel: ThinkingLevel }> = [
    { model: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL },
    { model: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL },
    { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW },
  ];
  let response: GenerateContentResponse | null = null;
  let lastErr: unknown;
  for (const attempt of attempts) {
    try {
      response = await withTimeout(
        ai.models.generateContent({
          model: attempt.model,
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: cleanMime,
                  data: cleanAudioData,
                },
              },
              {
                text:
                  `Listen strictly to this Arabic audio recording. ` +
                  `If there is NO clear human Arabic speech (only silence, a pure tone/hum, static, clicking, breathing, or background noise), set speechDetected=false, transcribedArabic="", phoneticDetail="". ` +
                  `If a human speaks Arabic, transcribe verbatim with exact Arabic letters and Harakat/Tashkeel into transcribedArabic (do NOT autocorrect mistakes — write the actual letters and vowels spoken), and describe pronunciation/Tajweed details in phoneticDetail (exact vowels Fatha/Kasra/Damma/Sukoon/Tanween/Shaddah, heavy vs light Makhraj, Madd elongation length, Ghunnah nasalization, Qalqalah bounce).`,
              },
            ],
          },
          config: {
            thinkingConfig: { thinkingLevel: attempt.thinkingLevel },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                speechDetected: { type: Type.BOOLEAN },
                transcribedArabic: { type: Type.STRING },
                phoneticDetail: { type: Type.STRING },
              },
              required: ['speechDetected', 'transcribedArabic', 'phoneticDetail'],
            },
          },
        }),
        timeoutMs
      );
      if (response.text?.trim()) break;
    } catch (err) {
      lastErr = err;
      if (!isTransientAiError(err)) throw err;
    }
  }
  if (!response) throw lastErr ?? new Error('AI_BUSY');
  const parsed = JSON.parse((response.text ?? '{}').trim()) as {
    speechDetected?: boolean;
    transcribedArabic?: string;
    phoneticDetail?: string;
  };
  const transcribedArabic = String(parsed.transcribedArabic ?? '').trim();
  const phoneticDetail = String(parsed.phoneticDetail ?? '').trim();
  if (parsed.speechDetected === false || !transcribedArabic) {
    return { speechDetected: false, transcribedArabic: '', phoneticDetail: '' };
  }
  return { speechDetected: true, transcribedArabic, phoneticDetail };
}

function normalizeArabicCompareText(text: string): string {
  return text
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[^\u0621-\u064A\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hasCompletedExpectedArabic(expectedArabic: string, transcribedArabic: string): boolean {
  const expWords = normalizeArabicCompareText(expectedArabic).split(/\s+/).filter(Boolean);
  const spkWords = normalizeArabicCompareText(transcribedArabic).split(/\s+/).filter(Boolean);
  if (expWords.length === 0 || spkWords.length === 0) return false;
  if (expWords.length === 1) return spkWords.length >= 1;

  // Check if the student actually reached near/to the final word of expectedArabic
  const lastExp = expWords[expWords.length - 1];
  const lastExpNoAlif = lastExp.replace(/ا/g, '');
  const reachedEnd = spkWords.some((sw) => {
    if (sw === lastExp) return true;
    const swNoAlif = sw.replace(/ا/g, '');
    if (lastExpNoAlif.length >= 2 && swNoAlif === lastExpNoAlif) return true;
    return sw.length >= 3 && lastExp.length >= 3 && (sw.includes(lastExp.slice(0, 3)) || lastExp.includes(sw.slice(0, 3)));
  });
  const requiredMinWords = Math.max(2, Math.floor(expWords.length * 0.72));
  return reachedEnd && spkWords.length >= requiredMinWords;
}

function charBigramSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const aNoAlif = a.replace(/ا/g, '');
  const bNoAlif = b.replace(/ا/g, '');
  if (aNoAlif.length >= 2 && aNoAlif === bNoAlif) return 0.92;
  if (a.length < 2 || b.length < 2) return a === b ? 1 : 0;
  const bigramsA = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i++) {
    const bg = a.slice(i, i + 2);
    bigramsA.set(bg, (bigramsA.get(bg) ?? 0) + 1);
  }
  let matches = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const bg = b.slice(i, i + 2);
    const cnt = bigramsA.get(bg) ?? 0;
    if (cnt > 0) {
      matches += 1;
      bigramsA.set(bg, cnt - 1);
    }
  }
  return (2 * matches) / (a.length + b.length - 2);
}

function detectDeterministicWordSubstitution(
  expectedArabic: string,
  transcribedArabic: string,
  followingAyahs?: Array<{ numberInSurah: number; textClean: string }>
): { expectedWord: string; spokenWord: string } | null {
  const rawExp = expectedArabic.trim().split(/\s+/).filter(Boolean);
  const expNorm = rawExp.map((w) => normalizeArabicCompareText(w)).filter(Boolean);
  let spkNorm = normalizeArabicCompareText(transcribedArabic).split(/\s+/).filter(Boolean);
  if (expNorm.length === 0 || spkNorm.length === 0) return null;

  // Strip leading Isti'adah / Basmala if spoken before an Ayah that doesn't start with them
  const joinedSpk = spkNorm.join(' ');
  if (!expNorm[0].startsWith('اعوذ') && joinedSpk.startsWith('اعوذ بالله من الشيطان الرجيم ')) {
    spkNorm = spkNorm.slice(5);
  }
  if (
    spkNorm.length > 4 &&
    expNorm[0] !== 'بسم' &&
    spkNorm.slice(0, 4).join(' ') === 'بسم الله الرحمن الرحيم'
  ) {
    spkNorm = spkNorm.slice(4);
  }
  if (spkNorm.length === 0) return null;

  const followingAllWords = new Set(
    (followingAyahs ?? [])
      .slice(0, 4)
      .flatMap((a) => normalizeArabicCompareText(a.textClean).split(/\s+/).filter(Boolean))
  );

  let ei = 0;
  let si = 0;
  while (si < spkNorm.length && ei < expNorm.length) {
    const sw = spkNorm[si];
    const ew = expNorm[ei];
    const sim = charBigramSimilarity(sw, ew);
    if (sim >= 0.45 || ew.startsWith(sw) || sw.startsWith(ew)) {
      ei += 1;
      si += 1;
      continue;
    }
    if (ei + 1 < expNorm.length && charBigramSimilarity(sw, ew + expNorm[ei + 1]) >= 0.65) {
      ei += 2;
      si += 1;
      continue;
    }
    if (si + 1 < spkNorm.length && charBigramSimilarity(sw + spkNorm[si + 1], ew) >= 0.65) {
      ei += 1;
      si += 2;
      continue;
    }
    // Allow harmless repeat of the immediately previous expected word
    if (ei > 0 && charBigramSimilarity(sw, expNorm[ei - 1]) >= 0.55) {
      si += 1;
      continue;
    }
    // Allow very short 1-char ASR artifact at end of buffer
    if (si === spkNorm.length - 1 && sw.length <= 1) {
      break;
    }
    // If student already finished almost all of expectedArabic and moved seamlessly into following Ayah
    if (ei >= expNorm.length - 1 && followingAllWords.has(sw)) {
      break;
    }
    return {
      expectedWord: rawExp[Math.min(ei, rawExp.length - 1)] || ew,
      spokenWord: sw,
    };
  }
  return null;
}

const UNEXPECTED_FOREIGN_SCRIPT_RE =
  /[\u0370-\u03FF\u0400-\u052F\u0590-\u05FF\u0900-\u0DFF\u0E00-\u109F\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]/;

function defaultMistakeFallbackText(lang: 'am' | 'ar' | 'en', target: string): string {
  const cleanTarget = target.trim().slice(0, 60);
  if (lang === 'ar') {
    return `أعد قراءة «${cleanTarget}» مع ضبط الحروف والحركات.`;
  }
  if (lang === 'en') {
    return `Read "${cleanTarget}" again with exact letters and vowels.`;
  }
  return `«${cleanTarget}» ላይ ፊደሉንና ሐረካውን አስተካክለው ያንብቡ።`;
}

function sanitizeRecitationFeedback(
  rawFeedback: string,
  lang: 'am' | 'ar' | 'en',
  fallbackTarget: string,
  opts: { isMistake: boolean; matched: boolean }
): string {
  // Remove any orphan Arabic diacritic attached directly to non-Arabic (e.g., Ethiopic) characters
  const text = rawFeedback
    .replace(/([^\u0621-\u064A\u064B-\u065F\u0670])[\u064B-\u065F\u0670]+/g, '$1')
    .trim();
  if (!text) return '';

  const hasForeignScript = UNEXPECTED_FOREIGN_SCRIPT_RE.test(text);
  const missingExpectedScript =
    (lang === 'am' && !/[\u1200-\u137F]/.test(text)) ||
    (lang === 'ar' && !/[\u0600-\u06FF]/.test(text));

  if (!hasForeignScript && !missingExpectedScript) {
    return text;
  }

  if (opts.matched && !opts.isMistake) {
    if (lang === 'ar') return 'صحيح، اقرأ التالي.';
    if (lang === 'en') return 'Correct, read the next one.';
    return 'ትክክል ነው፣ ቀጣዩን ያንብቡ።';
  }
  if (opts.isMistake) {
    return defaultMistakeFallbackText(lang, fallbackTarget);
  }
  return '';
}

function sanitizeRuleList(raw: unknown, lang: 'am' | 'ar' | 'en'): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => String(item ?? '').trim())
    .filter((item) => {
      if (!item || UNEXPECTED_FOREIGN_SCRIPT_RE.test(item)) return false;
      if (lang === 'am') return /[\u1200-\u137F\u0600-\u06FF]/.test(item);
      if (lang === 'ar') return /[\u0600-\u06FF]/.test(item);
      return true;
    })
    .slice(0, 6);
}

export async function verifyQuranRecitationAudio(opts: {
  audioBase64: string;
  mimeType: string;
  expectedArabic: string;
  expectedTajweed?: string;
  ayahNumber?: number;
  followingAyahs?: Array<{ numberInSurah: number; textClean: string }>;
  isInProgress?: boolean;
  lang: 'am' | 'ar' | 'en';
}): Promise<RecitationCheckResult> {
  const ai = getAiClient();
  const langLabel =
    opts.lang === 'ar' ? 'Arabic (العربية)' : opts.lang === 'en' ? 'English' : 'Amharic (አማርኛ)';

  const emptyQuranResult = (): RecitationCheckResult => ({
    matched: false,
    hasMistake: false,
    tajweedViolated: false,
    violatedTajweedRules: [],
    ayahSkipped: false,
    skippedAyahNumbers: [],
    jumpedToAyahNumber: null,
    transcribedArabic: '',
    mistakeCountEstimate: 0,
    mistakeWords: [],
    feedback: '',
  });

  const validatedAudio = validateInlineAudioPayload(opts.audioBase64, opts.mimeType);
  if (!validatedAudio.ok) {
    if (opts.isInProgress || validatedAudio.reason === 'empty_or_too_short') {
      return emptyQuranResult();
    }
    const err = new Error('INVALID_AUDIO_DATA');
    (err as Error & { status?: number }).status = 400;
    throw err;
  }
  const cleanMime = validatedAudio.mimeType;
  const cleanAudioData = validatedAudio.data;
  const tajweedList = extractTajweedRuleList(opts.expectedTajweed, opts.lang);
  const tajweedPromptSection =
    tajweedList.length > 0
      ? `\nRequired Tajweed rules in this Ayah:\n- ${tajweedList.join('\n- ')}`
      : '';

  const followingSection =
    Array.isArray(opts.followingAyahs) && opts.followingAyahs.length > 0
      ? `\nSubsequent Ayahs on this page in STRICT SEQUENTIAL ORDER (if the student continues reciting past Ayah #${opts.ayahNumber ?? '?'}, they MUST recite these one by one in exact order without skipping even 1 Ayah or omitting any middle phrase before speaking a later phrase):\n` +
        opts.followingAyahs
          .slice(0, 20)
          .map((a) => `- Ayah #${a.numberInSurah}: ${a.textClean}`)
          .join('\n')
      : '';

  const partialGuardNote = opts.isInProgress
    ? `\nLIVE IN-PROGRESS COMPLETENESS GATE (CRITICAL):\n` +
      `- The student is reciting live right now and may still be partway through Ayah #${opts.ayahNumber ?? 1}.\n` +
      `- If they have ONLY spoken the beginning/middle of expectedArabic accurately WITHOUT mistakes so far, you MUST set matched=false, hasMistake=false, tajweedViolated=false, ayahSkipped=false, feedback="" so we wait silently until they finish the ENTIRE Ayah!\n` +
      `- ONLY set matched=true when the audio proves they accurately recited the COMPLETE expectedArabic ALL THE WAY TO ITS LAST WORD!\n` +
      `- However, DO NOT ignore mistakes in the part they ALREADY spoke: if ANY spoken letter, Harakah vowel (Fatha/Kasra/Damma/Sukoon/Shaddah/Tanween), Makhraj, or Tajweed rule in what was spoken so far is wrong, IMMEDIATELY set hasMistake=true (and tajweedViolated=true if Tajweed missed), matched=false, and explain how to fix it in ${langLabel}!`
    : '';

  try {
    let response: GenerateContentResponse | null = null;
    let lastVerifyErr: unknown;
    const compareAttempts: Array<{ model: 'gemini-3.5-flash-lite' | 'gemini-4-hydrogen'; thinkingLevel: ThinkingLevel; timeoutMs: number }> =
      opts.isInProgress
        ? [
            { model: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, timeoutMs: 6_500 },
            { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, timeoutMs: 9_000 },
          ]
        : [
            { model: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, timeoutMs: 8_500 },
            { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, timeoutMs: 11_000 },
          ];
    for (let i = 0; i < compareAttempts.length; i++) {
      const attempt = compareAttempts[i];
      if (i > 0) await sleep(150);
      try {
        response = await withTimeout(
          ai.models.generateContent({
            model: attempt.model,
            contents: {
              parts: [
                {
                  inlineData: {
                    mimeType: cleanMime,
                    data: cleanAudioData,
                  },
                },
                {
                  text:
                    `HIGH-ACCURACY QURAN & TAJWEED AUDIO AUDIT.\n` +
                    `STEP 1 (FAITHFUL RAW ASR FIRST): Listen carefully to the student audio. If there is NO clear human Arabic speech (only silence, hum, noise, breathing), set speechDetected=false, transcribedArabic="", matched=false, hasMistake=false, tajweedViolated=false, ayahSkipped=false, feedback="". Otherwise transcribe ONLY the exact Arabic letters and Harakat actually spoken in transcribedArabic WITHOUT autocorrecting mistakes to match expectedArabic.\n` +
                    `STEP 2 (ZERO-GUESS MISTAKE CHECK): Audit every spoken word, letter, Harakah, and Tajweed rule strictly against:\n` +
                    `- Expected Ayah${opts.ayahNumber ? ` #${opts.ayahNumber}` : ''}: ${opts.expectedArabic}` +
                    tajweedPromptSection +
                    followingSection +
                    partialGuardNote +
                    `\n\nACCURACY RULES (PREVENT BOTH MISSED ERRORS AND FALSE ALARMS):\n` +
                    `1) Word-by-word comparison: Flag hasMistake=true ONLY when there is genuine audible evidence in the audio of a wrong/substituted word, dropped letter, swapped confusable letter (ح/ه/خ, ع/ء, ص/س, ض/د, ط/ت, ظ/ذ/ز, ق/ك, ث/س), wrong Harakah (Fatha/Kasra/Damma/Sukoon/Tanween), missed Shaddah, shortened Madd, or missed Ghunnah/Qalqalah/Idgham/Ikhfa.\n` +
                    `2) ZERO FALSE POSITIVES: Do NOT flag minor microphone compression, normal accent coloration when the Makhraj & vowel are actually right, brief breathing pauses, or proper Waqf (stopping with Sukoon at the end of an Ayah). Never report a word in mistakeWords if the student actually read it accurately.\n` +
                    `3) Sequential Ayah Continuity: Track from Ayah #${opts.ayahNumber ?? 1}. Flag ayahSkipped=true ONLY if they genuinely skipped an expected Ayah or jumped past middle words.`,
                },
              ],
            },
            config: {
              thinkingConfig: { thinkingLevel: attempt.thinkingLevel },
              systemInstruction:
                `You are a master Hafiz & certified Quran/Tajweed teacher listening directly to student audio with utmost precision and fairness. ` +
                `SILENCE RULE: If audio has no clear speech or is quiet/unclear, NEVER mention microphone/volume/not hearing ("ድምጽ አልተሰማኝም", "አይሰማም", "I didn't hear", "لم أسمع") — return speechDetected=false, transcribedArabic="", matched=false, hasMistake=false, feedback="". ` +
                `ACCURACY RULE: Double-check your raw transcription against expectedArabic before flagging ANY mistake. Catch every real letter, Harakah, word, and Tajweed error without being deceived by expectedArabic, and NEVER invent phantom mistakes. Proper Waqf (stopping with Sukoon at Ayah end) is always valid. ` +
                `STRICT QIRAAT-ONLY SPEECH RULE: Whenever hasMistake=true, tajweedViolated=true, or ayahSkipped=true, feedback MUST be 1 ultra-short direct sentence (under 140 characters) in ${langLabel} stating ONLY the exact Arabic word/letter/vowel/Tajweed mistake (quoting both what was expected and what to fix) and how to read it. NEVER add greetings, filler praise, small talk, or anything unrelated to Qiraat! ` +
                `COMPLETENESS RULE: Set matched=true ONLY when the ENTIRE expectedArabic (every word through the last word) was recited accurately with zero mistakes. If still partway through accurately without mistakes, set matched=false, hasMistake=false, feedback="". ` +
                `When 100% complete & accurate, return: "ትክክል ነው፣ ቀጣዩን ያንብቡ።" (or matching AR: "صحيح، اقرأ التالي." / EN: "Correct, read the next one."). ` +
                `STRICT SCRIPT RULE: Write Amharic ONLY in Ethiopic script (ፊደል) and Arabic ONLY in Arabic script (العربية). NEVER output Bengali, Devanagari, CJK, or Cyrillic. ` +
                `Return strict JSON matching the schema.`,
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  speechDetected: { type: Type.BOOLEAN },
                  transcribedArabic: { type: Type.STRING },
                  hasMistake: { type: Type.BOOLEAN },
                  tajweedViolated: { type: Type.BOOLEAN },
                  violatedTajweedRules: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  ayahSkipped: { type: Type.BOOLEAN },
                  skippedAyahNumbers: {
                    type: Type.ARRAY,
                    items: { type: Type.INTEGER },
                  },
                  jumpedToAyahNumber: { type: Type.INTEGER },
                  mistakeCountEstimate: { type: Type.INTEGER },
                  mistakeWords: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  matched: { type: Type.BOOLEAN },
                  feedback: { type: Type.STRING },
                },
                required: [
                  'speechDetected',
                  'transcribedArabic',
                  'hasMistake',
                  'tajweedViolated',
                  'violatedTajweedRules',
                  'ayahSkipped',
                  'skippedAyahNumbers',
                  'jumpedToAyahNumber',
                  'mistakeCountEstimate',
                  'mistakeWords',
                  'matched',
                  'feedback',
                ],
              },
            },
          }),
          attempt.timeoutMs
        );
        if (response.text?.trim()) break;
      } catch (err) {
        lastVerifyErr = err;
        if (!isTransientAiError(err)) throw err;
      }
    }
    if (!response) {
      if (opts.isInProgress) return emptyQuranResult();
      throw lastVerifyErr ?? new Error('AI_BUSY');
    }

    const parsed = JSON.parse((response.text ?? '{}').trim()) as Partial<RecitationCheckResult> & {
      speechDetected?: boolean;
    };
    const transcribedArabic = String(parsed.transcribedArabic ?? '').trim();
    let feedback = String(parsed.feedback ?? '').trim();

    if (parsed.speechDetected === false || !transcribedArabic || SILENCE_FEEDBACK_RE.test(feedback)) {
      return emptyQuranResult();
    }

    const violatedTajweedRules = sanitizeRuleList(parsed.violatedTajweedRules, opts.lang);
    const skippedAyahNumbers = Array.isArray(parsed.skippedAyahNumbers)
      ? parsed.skippedAyahNumbers
          .map((n) => Math.floor(Number(n)))
          .filter((n) => Number.isFinite(n) && n > 0)
          .slice(0, 12)
      : [];
    const rawJumped = Math.floor(Number(parsed.jumpedToAyahNumber) || 0);
    const jumpedToAyahNumber = rawJumped > 0 ? rawJumped : null;
    const tajweedViolated = Boolean(parsed.tajweedViolated) || violatedTajweedRules.length > 0;
    const ayahSkipped =
      Boolean(parsed.ayahSkipped) || skippedAyahNumbers.length > 0 || jumpedToAyahNumber !== null;
    let hasMistake = Boolean(parsed.hasMistake) || tajweedViolated || ayahSkipped;
    let mistakeWordsList = Array.isArray(parsed.mistakeWords)
      ? parsed.mistakeWords.map(String).filter(Boolean).slice(0, 6)
      : [];

    if (!hasMistake) {
      const detSub = detectDeterministicWordSubstitution(
        opts.expectedArabic,
        transcribedArabic,
        opts.followingAyahs
      );
      if (detSub) {
        hasMistake = true;
        if (!mistakeWordsList.length) {
          mistakeWordsList = [detSub.expectedWord];
        }
        feedback =
          opts.lang === 'ar'
            ? `اقرأ «${detSub.expectedWord}» بدل «${detSub.spokenWord}».`
            : opts.lang === 'en'
              ? `Read "${detSub.expectedWord}" instead of "${detSub.spokenWord}".`
              : `«${detSub.expectedWord}» ይበሉ እንጂ «${detSub.spokenWord}» አይደለም።`;
      }
    }

    let matched = !hasMistake && Boolean(parsed.matched);

    // Deterministic completeness gate during live recitation: never advance before the Ayah is actually finished
    if (matched && opts.isInProgress && !hasCompletedExpectedArabic(opts.expectedArabic, transcribedArabic)) {
      matched = false;
      feedback = '';
    }

    feedback = sanitizeRecitationFeedback(feedback, opts.lang, opts.expectedArabic, {
      isMistake: hasMistake,
      matched,
    });

    if (hasMistake && !feedback) {
      feedback = defaultMistakeFallbackText(opts.lang, mistakeWordsList[0] || opts.expectedArabic);
    }

    return {
      matched,
      hasMistake,
      tajweedViolated,
      violatedTajweedRules,
      ayahSkipped,
      skippedAyahNumbers:
        ayahSkipped && skippedAyahNumbers.length === 0 && opts.ayahNumber
          ? [opts.ayahNumber]
          : skippedAyahNumbers,
      jumpedToAyahNumber,
      transcribedArabic,
      mistakeCountEstimate: Math.max(0, Math.min(10, Math.floor(Number(parsed.mistakeCountEstimate) || (hasMistake ? 1 : 0)))),
      mistakeWords: mistakeWordsList,
      feedback,
    };
    } catch (err) {
      if (opts.isInProgress && isInvalidMediaError(err)) {
        return emptyQuranResult();
      }
      mapAiError(err);
    }
}

const nooraniyaTtsCache = new Map<string, { audioBase64: string; mimeType: string; expiresAt: number }>();
const inflightNooraniyaTts = new Map<string, Promise<{ audioBase64: string; mimeType: string }>>();
const NOORANIYA_CACHE_DIR = path.resolve(process.cwd(), 'data', 'nooraniya-audio-cache');
const NOORANIYA_CACHE_DIR_FALLBACK = path.join(os.tmpdir(), 'alfewz-nooraniya-cache');

export type NooraniyaVoiceId = 'Charon' | 'Kore' | 'Fenrir' | 'Aoede' | 'Zephyr';

export type NooraniyaTimingMode =
  | 'letter'
  | 'harakah'
  | 'madd2'
  | 'madd6'
  | 'sukoon'
  | 'shaddah'
  | 'tajweed'
  | 'spelling';

export function parseNooraniyaTimingMode(raw: unknown): NooraniyaTimingMode {
  if (
    raw === 'letter' ||
    raw === 'harakah' ||
    raw === 'madd2' ||
    raw === 'madd6' ||
    raw === 'sukoon' ||
    raw === 'shaddah' ||
    raw === 'tajweed' ||
    raw === 'spelling'
  ) {
    return raw;
  }
  return 'letter';
}

function getNooraniyaTimingSpec(mode: NooraniyaTimingMode, text: string): {
  style: string;
  liveInstruction: string;
  minExpectedSec: number;
  maxExpectedSec: number;
  maxGapMs: number;
  keepGapMs: number;
} {
  const words = text.split(/\s+/).filter(Boolean).length;
  switch (mode) {
    case 'harakah':
      return {
        style:
          'Spoken Standard Arabic announcer: read each short syllable briskly and distinctly once (~0.3s per syllable) at normal speaking speed without skipping any syllable, singing, or stretching vowels.',
        liveInstruction:
          'You are a brisk Standard Arabic speaker. Pronounce each short syllable crisply once in order at normal speech pace with zero singing, repetition, or vowel elongation. Speak only the Arabic text.',
        minExpectedSec: words >= 2 ? Math.min(1.25, 0.3 + words * 0.28) : 0.32,
        maxExpectedSec: words >= 2 ? Math.min(3.1, 0.9 + words * 0.65) : 1.75,
        maxGapMs: 180,
        keepGapMs: 100,
      };
    case 'madd2':
      return {
        style:
          'Spoken Standard Arabic announcer: read once crisply at normal speaking speed with a clean 2-count long vowel on every syllable and zero singing or chanting.',
        liveInstruction:
          'You are a Standard Arabic speaker. Read once crisply at normal conversational speed without singing, repeating, or over-stretching the vowel. Speak only the Arabic text.',
        minExpectedSec: words >= 2 ? Math.min(1.45, 0.32 + words * 0.34) : 0.36,
        maxExpectedSec: words >= 2 ? Math.min(3.5, 0.95 + words * 0.72) : 1.9,
        maxGapMs: 180,
        keepGapMs: 100,
      };
    case 'madd6':
      return {
        style:
          'Clear Classical Arabic speaker: read at a steady, natural teaching pace with a concise 1-second Madd emphasis, finishing cleanly in 2 to 3.5 seconds without melodic chanting or trailing elongation.',
        liveInstruction:
          'You are a Classical Arabic teacher. Pronounce the Arabic text once cleanly at steady pace with a concise 1-second Madd hold, finishing under 3.8 seconds without chanting or repeating. Speak only the Arabic text.',
        minExpectedSec: words >= 2 ? Math.min(2.0, 0.55 + words * 0.4) : 0.7,
        maxExpectedSec: words >= 2 ? Math.min(4.8, 1.3 + words * 0.85) : 3.0,
        maxGapMs: 210,
        keepGapMs: 120,
      };
    case 'sukoon':
      return {
        style:
          'Spoken Standard Arabic announcer: pronounce Sukoon and Qalqalah examples crisply once in order at normal speaking pace with 1-beat short vowels and zero singing or vowel dragging.',
        liveInstruction:
          'You are a Standard Arabic speaker. Pronounce the Sukoon/Qalqalah Arabic examples crisply once without repeating, stretching vowels, or singing. Speak only the Arabic text.',
        minExpectedSec: words >= 2 ? Math.min(1.45, 0.32 + words * 0.3) : 0.34,
        maxExpectedSec: words >= 2 ? Math.min(3.3, 0.9 + words * 0.65) : 1.95,
        maxGapMs: 180,
        keepGapMs: 100,
      };
    case 'shaddah':
      return {
        style:
          'Spoken Standard Arabic announcer: articulate the doubled consonant cleanly once at normal speaking speed (brief 2-beat Ghunnah only on doubled Noon/Meem) with zero singing, repetition, or extra vowel stretch.',
        liveInstruction:
          'You are a Standard Arabic speaker. Pronounce the Shaddah cleanly once at normal speech speed without singing, repeating, or extra vowel dragging. Speak only the Arabic text.',
        minExpectedSec: words >= 2 ? Math.min(1.5, 0.36 + words * 0.32) : 0.38,
        maxExpectedSec: words >= 2 ? Math.min(3.6, 1.0 + words * 0.7) : 2.15,
        maxGapMs: 190,
        keepGapMs: 110,
      };
    case 'tajweed':
      return {
        style:
          'Clear, steady Classical Arabic teacher pronouncing the Quranic phrase ONCE cleanly and concisely at natural speaking speed without repeating, singing, or dragging pausal endings.',
        liveInstruction:
          'You are a Classical Arabic teacher. Read the Quranic phrase once concisely at natural speech speed without repeating, singing, or over-dragging pausal endings. Speak only the Arabic text.',
        minExpectedSec: Math.min(1.5, 0.32 + words * 0.24),
        maxExpectedSec: Math.min(6.4, 1.2 + words * 0.75),
        maxGapMs: 220,
        keepGapMs: 130,
      };
    case 'spelling':
      return {
        style:
          'Authentic Al-Qaida Al-Nooraniya teacher: read every Tahajji spelling phrase and cumulative syllable clearly in exact order with brisk rhythmic pauses at commas, pronouncing each short vowel, tanween, sukun, madd, and shaddah distinctly without skipping or rushing.',
        liveInstruction:
          'You are an authentic Al-Qaida Al-Nooraniya teacher. Read the entire Arabic Tahajji spelling sequence clearly in exact order, keeping short crisp pauses at commas without skipping any phrase or swallowing vowels. Speak only the Arabic text.',
        minExpectedSec: Math.min(2.2, 0.5 + words * 0.2),
        maxExpectedSec: Math.min(13.5, 1.8 + words * 0.62),
        maxGapMs: 180,
        keepGapMs: 110,
      };
    case 'letter':
    default:
      return {
        style:
          words >= 2
            ? 'Spoken Standard Arabic dictionary announcer: pronounce EACH Arabic letter name separately and clearly ONCE in exact order with crisp pauses between letters, zero skipped letters, zero blending into a single word, and zero singing.'
            : 'Spoken Standard Arabic dictionary announcer: pronounce the single Arabic letter name ONCE clearly and plainly in ~0.7 to 1.2 seconds at normal speaking speed. Zero repetition, zero singing, zero melodic chanting.',
        liveInstruction:
          words >= 2
            ? 'You are a crisp Standard Arabic dictionary speaker. Pronounce EACH separated Arabic letter name clearly in exact order once without blending into a word or skipping any letter. Speak only the Arabic text.'
            : 'You are a crisp Standard Arabic dictionary speaker. Pronounce the Arabic letter name once plainly in ~0.9 second at normal speech speed without singing, chanting, or repeating. Speak only the Arabic text.',
        minExpectedSec: words >= 3 ? 1.2 : words === 2 ? 0.8 : 0.35,
        maxExpectedSec: words >= 3 ? 3.5 : words === 2 ? 2.6 : 1.75,
        maxGapMs: 190,
        keepGapMs: 110,
      };
  }
}

function buildNooraniyaCacheKey(voice: string, mode: NooraniyaTimingMode, cleanText: string): string {
  // Unified nr10 cache version guarantees updated full-lesson Tahajji spelling audio
  return `nr10|${voice}|${mode}|${cleanText}`;
}

function resolveGeminiTtsVoice(voice: NooraniyaVoiceId): 'Charon' | 'Kore' | 'Fenrir' | 'Zephyr' {
  if (voice === 'Charon') return 'Charon';
  if (voice === 'Fenrir') return 'Fenrir';
  if (voice === 'Aoede' || voice === 'Zephyr') return 'Zephyr';
  return 'Kore';
}

function getDiskCachedNooraniya(cacheKey: string): { audioBase64: string; mimeType: string } | null {
  const hash = crypto.createHash('sha256').update(cacheKey).digest('hex');
  for (const dir of [NOORANIYA_CACHE_DIR, NOORANIYA_CACHE_DIR_FALLBACK]) {
    try {
      const filePath = path.join(dir, `${hash}.wav`);
      if (fs.existsSync(filePath)) {
        const buf = fs.readFileSync(filePath);
        if (buf.length > 44) {
          return { audioBase64: buf.toString('base64'), mimeType: 'audio/wav' };
        }
      }
    } catch {
      // ignore cache read errors
    }
  }
  return null;
}

function saveDiskCachedNooraniya(cacheKey: string, audioBase64: string): void {
  const hash = crypto.createHash('sha256').update(cacheKey).digest('hex');
  const wavBuf = Buffer.from(audioBase64, 'base64');
  for (const dir of [NOORANIYA_CACHE_DIR, NOORANIYA_CACHE_DIR_FALLBACK]) {
    try {
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.writeFileSync(path.join(dir, `${hash}.wav`), wavBuf);
      return;
    } catch {
      // try fallback dir
    }
  }
}

export function isNooraniyaTileCached(
  text: string,
  voice: NooraniyaVoiceId = 'Charon',
  mode: NooraniyaTimingMode = 'letter'
): boolean {
  const cleanText = text.trim().slice(0, 420);
  const resolvedVoice = resolveGeminiTtsVoice(voice);
  const cacheKey = buildNooraniyaCacheKey(resolvedVoice, mode, cleanText);
  if (nooraniyaTtsCache.has(cacheKey)) return true;
  const hash = crypto.createHash('sha256').update(cacheKey).digest('hex');
  return (
    fs.existsSync(path.join(NOORANIYA_CACHE_DIR, `${hash}.wav`)) ||
    fs.existsSync(path.join(NOORANIYA_CACHE_DIR_FALLBACK, `${hash}.wav`))
  );
}

let nooraniyaTtsCooldownUntil = 0;
let nooraniyaLowCooldownUntil = 0;
let lastUserAiActivityAt = 0;
let nooraniyaLastSynthStartAt = 0;
let nooraniyaActiveSynth = 0;
const nooraniyaSynthQueue: Array<{ priority: 'high' | 'low'; resolve: () => void }> = [];

async function synthesizeSpeechViaFlashLiteTts(opts: {
  text: string;
  voice: 'Charon' | 'Kore' | 'Fenrir' | 'Zephyr';
  styleHint: string;
  timeoutMs?: number;
}): Promise<{ audioBase64: string; mimeType: string }> {
  const ttsAi = getLiveAiClient();
  const response = await withTimeout(
    ttsAi.models.generateContent({
      model: 'gemini-3.8-flash-lite-tts',
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: opts.text,
              speechMetadata: {
                style: opts.styleHint,
              },
            },
          ],
        },
      ],
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: opts.voice },
          },
        },
      },
    }),
    opts.timeoutMs ?? 8_500
  );
  const inlineData = response.candidates?.[0]?.content?.parts?.[0]?.inlineData;
  const rawBase64 = inlineData?.data ?? '';
  if (!rawBase64) throw new Error('AI_EMPTY_RESPONSE');
  return ensurePlayableWavBase64(rawBase64, inlineData?.mimeType);
}

async function withNooraniyaSynthSlot<T>(
  priority: 'high' | 'low',
  fn: () => Promise<T>
): Promise<T> {
  const maxConcurrent = priority === 'low' ? 3 : 6;
  if (nooraniyaActiveSynth >= maxConcurrent) {
    await new Promise<void>((resolve) => {
      if (priority === 'high') {
        const firstLowIdx = nooraniyaSynthQueue.findIndex((item) => item.priority === 'low');
        if (firstLowIdx >= 0) {
          nooraniyaSynthQueue.splice(firstLowIdx, 0, { priority, resolve });
        } else {
          nooraniyaSynthQueue.push({ priority, resolve });
        }
      } else {
        nooraniyaSynthQueue.push({ priority, resolve });
      }
    });
  }
  nooraniyaActiveSynth += 1;
  try {
    const minSpacingMs = priority === 'low' ? 45 : 15;
    const elapsedSinceLast = Date.now() - nooraniyaLastSynthStartAt;
    if (elapsedSinceLast < minSpacingMs) {
      await sleep(minSpacingMs - elapsedSinceLast);
    }
    nooraniyaLastSynthStartAt = Date.now();
    return await fn();
  } finally {
    nooraniyaActiveSynth -= 1;
    const next = nooraniyaSynthQueue.shift();
    if (next) next.resolve();
  }
}

export async function generateNooraniyaTileSpeech(opts: {
  text: string;
  voice?: NooraniyaVoiceId;
  mode?: NooraniyaTimingMode;
  priority?: 'high' | 'low';
}): Promise<{ audioBase64: string; mimeType: string }> {
  const cleanText = opts.text.trim().slice(0, 420);
  if (!cleanText) {
    throw new Error('NOORANIYA_TEXT_EMPTY');
  }
  const rawVoice: NooraniyaVoiceId =
    opts.voice === 'Charon' ||
    opts.voice === 'Fenrir' ||
    opts.voice === 'Aoede' ||
    opts.voice === 'Zephyr' ||
    opts.voice === 'Kore'
      ? opts.voice
      : 'Charon';
  const voice = resolveGeminiTtsVoice(rawVoice);
  const mode = parseNooraniyaTimingMode(opts.mode);
  const timingSpec = getNooraniyaTimingSpec(mode, cleanText);
  const cacheKey = buildNooraniyaCacheKey(voice, mode, cleanText);

  const memCached = nooraniyaTtsCache.get(cacheKey);
  if (memCached && memCached.expiresAt > Date.now()) {
    return { audioBase64: memCached.audioBase64, mimeType: memCached.mimeType };
  }

  const diskCached = getDiskCachedNooraniya(cacheKey);
  if (diskCached) {
    nooraniyaTtsCache.set(cacheKey, {
      audioBase64: diskCached.audioBase64,
      mimeType: diskCached.mimeType,
      expiresAt: Date.now() + 24 * 3600_000,
    });
    return diskCached;
  }

  const existingInflight = inflightNooraniyaTts.get(cacheKey);
  if (existingInflight) {
    return existingInflight;
  }

  // Separate compound Lesson 2 letter names with Arabic commas so the teacher pronounces each letter crisply without blending
  const spokenPromptText =
    mode === 'letter'
      ? cleanText.split(/\s+/).filter(Boolean).join('، ')
      : cleanText;

  const isClipLongEnough = (dur: number): boolean => dur >= Math.min(0.28, timingSpec.minExpectedSec);

  const priority = opts.priority === 'low' ? 'low' : 'high';
  if (priority === 'high') {
    lastUserAiActivityAt = Date.now();
  }

  const task = withNooraniyaSynthSlot(priority, async () => {
    if (priority === 'low' && (Date.now() < nooraniyaLowCooldownUntil || Date.now() < nooraniyaTtsCooldownUntil)) {
      const busy = new Error('AI_BUSY');
      (busy as Error & { status?: number }).status = 429;
      throw busy;
    }

    type ClipOut = { audioBase64: string; mimeType: string; durationSec: number };
    let audioOut: ClipOut | null = null;
    let fallbackShortClip: ClipOut | null = null;
    let lastError: unknown;

    const recordCleaned = (rawOut: { audioBase64: string; mimeType: string }) => {
      const cleaned = cleanNooraniyaWavBase64(rawOut.audioBase64, {
        maxGapMs: mode === 'spelling' ? 420 : 520,
        keepGapMs: mode === 'spelling' ? 180 : 240,
      });
      if (cleaned.durationSec > 0.14) {
        if (isClipLongEnough(cleaned.durationSec)) {
          nooraniyaTtsCooldownUntil = 0;
          nooraniyaLowCooldownUntil = 0;
          return { full: cleaned, short: null as ClipOut | null };
        }
        return { full: null as ClipOut | null, short: cleaned };
      }
      return { full: null as ClipOut | null, short: null as ClipOut | null };
    };

    const pickShort = (cur: ClipOut | null, candidate: ClipOut | null): ClipOut | null => {
      if (!candidate) return cur;
      if (!cur || candidate.durationSec > cur.durationSec) return candidate;
      return cur;
    };

    const handleSynthErr = (err: unknown) => {
      lastError = err;
      const errTxt = extractErrorText(err).toLowerCase();
      const isAuthOrKeyErr =
        errTxt.includes('403') ||
        errTxt.includes('permission_denied') ||
        errTxt.includes('api_key') ||
        errTxt.includes('api key') ||
        errTxt.includes('ai_credits');
      if (isAuthOrKeyErr) {
        mapAiError(err);
      }
      if (isTransientAiError(err)) {
        if (priority === 'low') {
          nooraniyaLowCooldownUntil = Date.now() + 2_500;
        } else {
          nooraniyaTtsCooldownUntil = Date.now() + 900;
        }
      }
    };

    // Fast REST TTS primary path for Tajweed/Quran words & phrases (eliminates WebSocket setup wait)
    if (mode === 'tajweed') {
      try {
        const restOut = await synthesizeSpeechViaFlashLiteTts({
          text: spokenPromptText,
          voice,
          styleHint: timingSpec.style,
          timeoutMs: 7_500,
        });
        const r = recordCleaned(restOut);
        if (r.full) audioOut = r.full;
        else fallbackShortClip = pickShort(fallbackShortClip, r.short);
      } catch (restErr) {
        handleSynthErr(restErr);
      }
    }

    // Standard consistent Live API voice for Nooraniya lessons (or fallback if Tajweed REST missed)
    if (!audioOut) {
      try {
        const liveOut = await synthesizeSpeechViaLiveApi({
          text: spokenPromptText,
          voice,
          timeoutMs: mode === 'spelling' ? 10_500 : 6_000,
          systemInstruction: `${timingSpec.liveInstruction} Pronounce ONLY the exact Arabic text cleanly once without extra commentary, greetings, or repeating.`,
        });
        const r = recordCleaned(liveOut);
        if (r.full) audioOut = r.full;
        else fallbackShortClip = pickShort(fallbackShortClip, r.short);
      } catch (liveErr) {
        handleSynthErr(liveErr);
      }
    }

    // Ultra-fast REST TTS fallback if Live API timed out or returned empty on interactive tap
    if (!audioOut && mode !== 'tajweed') {
      try {
        const restOut = await synthesizeSpeechViaFlashLiteTts({
          text: spokenPromptText,
          voice,
          styleHint: timingSpec.style,
          timeoutMs: mode === 'spelling' ? 11_000 : 7_500,
        });
        const r = recordCleaned(restOut);
        if (r.full) audioOut = r.full;
        else fallbackShortClip = pickShort(fallbackShortClip, r.short);
      } catch (restErr) {
        handleSynthErr(restErr);
      }
    }

    if (!audioOut) {
      if (fallbackShortClip && fallbackShortClip.durationSec >= 0.16) {
        audioOut = fallbackShortClip;
      } else {
        mapAiError(lastError ?? new Error('AI_EMPTY_RESPONSE'));
      }
    }

    const finalClip = { audioBase64: audioOut.audioBase64, mimeType: audioOut.mimeType };
    if (audioOut.durationSec >= 0.2) {
      if (nooraniyaTtsCache.size >= 1000) {
        const oldest = nooraniyaTtsCache.keys().next().value;
        if (oldest) nooraniyaTtsCache.delete(oldest);
      }
      nooraniyaTtsCache.set(cacheKey, {
        audioBase64: finalClip.audioBase64,
        mimeType: finalClip.mimeType,
        expiresAt: Date.now() + 24 * 3600_000,
      });
      saveDiskCachedNooraniya(cacheKey, finalClip.audioBase64);
    }

    return finalClip;
  });

  inflightNooraniyaTts.set(cacheKey, task);
  try {
    return await task;
  } finally {
    inflightNooraniyaTts.delete(cacheKey);
  }
}

export interface NooraniyaCheckResult {
  matched: boolean;
  hasMistake: boolean;
  ruleViolated: boolean;
  violatedRules: string[];
  itemSkipped: boolean;
  jumpedToItemArabic: string | null;
  transcribedArabic: string;
  mistakeCountEstimate: number;
  feedback: string;
}

function hasCompletedNooraniyaBox(
  expectedArabic: string,
  transcribedArabic: string
): boolean {
  const expParts = expectedArabic.trim().split(/\s+/).filter(Boolean);
  if (expParts.length <= 1) return normalizeArabicCompareText(transcribedArabic).length > 0;
  const spkNorm = normalizeArabicCompareText(transcribedArabic);
  const spkTokens = spkNorm.split(/\s+/).filter(Boolean);
  if (spkTokens.length >= expParts.length) return true;
  const expNoSpace = normalizeArabicCompareText(expectedArabic).replace(/\s+/g, '');
  const spkNoSpace = spkNorm.replace(/\s+/g, '');
  return spkNoSpace.length >= Math.max(expNoSpace.length, expParts.length);
}

export async function verifyNooraniyaRecitationAudio(opts: {
  audioBase64: string;
  mimeType: string;
  lessonTitle?: string;
  ruleFocus?: string;
  expectedArabic: string;
  expectedPhonetic?: string;
  expectedSpelling?: string;
  readingMode?: 'direct' | 'spelling';
  followingItems?: Array<{ id?: string; arabic: string; phonetic?: string }>;
  isInProgress?: boolean;
  lang: 'am' | 'ar' | 'en';
}): Promise<NooraniyaCheckResult> {
  const ai = getAiClient();
  const langLabel =
    opts.lang === 'ar' ? 'Arabic (العربية)' : opts.lang === 'en' ? 'English' : 'Amharic (አማርኛ)';
  const emptyNooraniyaResult = (): NooraniyaCheckResult => ({
    matched: false,
    hasMistake: false,
    ruleViolated: false,
    violatedRules: [],
    itemSkipped: false,
    jumpedToItemArabic: null,
    transcribedArabic: '',
    mistakeCountEstimate: 0,
    feedback: '',
  });

  const validatedAudio = validateInlineAudioPayload(opts.audioBase64, opts.mimeType);
  if (!validatedAudio.ok) {
    if (opts.isInProgress || validatedAudio.reason === 'empty_or_too_short') {
      return emptyNooraniyaResult();
    }
    const err = new Error('INVALID_AUDIO_DATA');
    (err as Error & { status?: number }).status = 400;
    throw err;
  }
  const cleanMime = validatedAudio.mimeType;
  const cleanAudioData = validatedAudio.data;

  const followingSection =
    Array.isArray(opts.followingItems) && opts.followingItems.length > 0
      ? `\nSubsequent boxes/items in this Nooraniya lesson in STRICT SEQUENTIAL ORDER (if the student pronounces "${opts.expectedArabic}" accurately and continues sequentially into Item 1 -> Item 2 -> ..., allow that sequential progression without error; ONLY flag a skip if they skip "${opts.expectedArabic}" or jump past any sequential item):\n` +
        opts.followingItems
          .slice(0, 16)
          .map((item, idx) => `- Next Item #${idx + 1}: ${item.arabic}${item.phonetic ? ` (${item.phonetic})` : ''}`)
          .join('\n')
      : '';

  const expectedPartsCount = opts.expectedArabic.trim().split(/\s+/).filter(Boolean).length;
  const completenessNote = opts.isInProgress
    ? `\nLIVE IN-PROGRESS COMPLETENESS GATE (CRITICAL):\n` +
      `- This target box "${opts.expectedArabic}" has ${expectedPartsCount} part(s)/syllable(s)${opts.expectedPhonetic ? ` (${opts.expectedPhonetic})` : ''}.\n` +
      `- If the student has ONLY spoken part of the box accurately so far (e.g. only 1 or 2 of 3 syllables in "${opts.expectedArabic}", or partway through Tahajji spelling) with ZERO mistakes so far, set matched=false, hasMistake=false, ruleViolated=false, itemSkipped=false, feedback="" so we wait silently until they finish ALL parts!\n` +
      `- Set matched=true ONLY when ALL ${expectedPartsCount} part(s) of "${opts.expectedArabic}" (or full Tahajji) have been completely spoken accurately!\n` +
      `- If ANY part spoken so far has a wrong letter Makhraj, wrong Harakah/Tanween vowel (e.g. reading Tanween -an/-in/-un without the -n sound, or wrong Fatha/Kasra/Damma), wrong heavy/light quality, or missed Madd/Sukoon/Shaddah/Qalqalah, IMMEDIATELY set hasMistake=true (and ruleViolated=true if rule missed), matched=false, and explain how to fix it in ${langLabel}!`
    : '';

  try {
    let response: GenerateContentResponse | null = null;
    let lastNoorErr: unknown;
    const compareAttempts: Array<{ model: 'gemini-3.5-flash-lite' | 'gemini-4-hydrogen'; thinkingLevel: ThinkingLevel; timeoutMs: number }> =
      opts.isInProgress
        ? [
            { model: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, timeoutMs: 6_500 },
            { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, timeoutMs: 9_000 },
          ]
        : [
            { model: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, timeoutMs: 8_500 },
            { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, timeoutMs: 11_000 },
          ];
    for (let i = 0; i < compareAttempts.length; i++) {
      const attempt = compareAttempts[i];
      if (i > 0) await sleep(150);
      try {
        response = await withTimeout(
          ai.models.generateContent({
            model: attempt.model,
            contents: {
              parts: [
                {
                  inlineData: {
                    mimeType: cleanMime,
                    data: cleanAudioData,
                  },
                },
                {
                  text:
                    `HIGH-ACCURACY AL-QAIDA AL-NOORANIYA AUDIO AUDIT.\n` +
                    `STEP 1 (FAITHFUL RAW ASR FIRST): Listen carefully to the audio. If there is NO clear human Arabic speech (silence, hum, noise), set speechDetected=false, transcribedArabic="", matched=false, hasMistake=false, ruleViolated=false, itemSkipped=false, feedback="". Otherwise write ONLY the exact Arabic letters/syllables actually spoken in transcribedArabic WITHOUT autocorrecting mistakes to expectedArabic.\n` +
                    `STEP 2 (ZERO-GUESS ACCURACY CHECK):\n` +
                    `- Lesson: ${opts.lessonTitle || 'Nooraniya Drill'}\n` +
                    `- Rule Focus: ${opts.ruleFocus || 'Makharij, Harakat, Madd, Qalqalah, Shaddah, Ghunnah'}\n` +
                    `- Expected Unit: ${opts.expectedArabic}` +
                    (opts.expectedPhonetic ? ` (${opts.expectedPhonetic})` : '') +
                    (opts.expectedSpelling
                      ? `\n- Authentic Tahajji Spelling (ACCEPT if spoken accurately): ${opts.expectedSpelling}`
                      : '') +
                    followingSection +
                    completenessNote +
                    `\n\nACCURACY RULES (PREVENT BOTH MISSED ERRORS AND FALSE ALARMS):\n` +
                    `1) Flag hasMistake=true ONLY for genuine audible errors: swapped/wrong letter Makhraj (ح/ه/خ, ع/ء, ص/س, ض/د, ط/ت, ظ/ذ/ز, ق/ك, ث/س), wrong heavy/light quality (Tafkheem vs Tarqeeq), wrong Harakah/Tanween (-an/-in/-un missing -n), shortened Madd, or missed Sukoon/Shaddah/Qalqalah/Ghunnah.\n` +
                    `2) ZERO FALSE POSITIVES: Do NOT flag mic noise, breathing pauses, or harmless accent nuance when the Arabic letter & vowel are clearly accurate. Accept BOTH accurate Tahajji spelling and direct pronunciation equally.\n` +
                    `3) Sequential check: Continuing cleanly in order ("${opts.expectedArabic}" -> Next Item #1) is valid. Flag itemSkipped=true only if they skipped "${opts.expectedArabic}".`,
                },
              ],
            },
            config: {
              thinkingConfig: { thinkingLevel: attempt.thinkingLevel },
              systemInstruction:
                `You are a master Al-Qaida Al-Nooraniya teacher listening directly to student audio with utmost precision and fairness. ` +
                `SILENCE RULE: If audio has no clear speech or is quiet/unclear, NEVER mention microphone/volume/not hearing ("ድምጽ አልተሰማኝም", "አይሰማም", "I didn't hear", "لم أسمع") — return speechDetected=false, transcribedArabic="", matched=false, hasMistake=false, feedback="". ` +
                `ACCURACY RULE: Double-check your raw transcription against "${opts.expectedArabic}" before flagging ANY error. Catch every genuine Makhraj/Harakah/Tanween/Madd/Shaddah/Qalqalah mistake, and NEVER invent phantom mistakes. ` +
                `STRICT QIRAAT-ONLY SPEECH RULE: Whenever hasMistake=true, ruleViolated=true, or itemSkipped=true, feedback MUST be 1 ultra-short direct sentence (under 140 characters) in ${langLabel} stating ONLY the exact Arabic letter/vowel/Tanween mistake on "${opts.expectedArabic}" and how to read it. NEVER add greetings, filler praise, small talk, or anything outside Nooraniya Qiraat! ` +
                `COMPLETENESS RULE: Set matched=true ONLY when ALL parts/syllables of "${opts.expectedArabic}" were spoken accurately without mistakes. If partway through accurately, set matched=false, hasMistake=false, feedback="". ` +
                `When complete & accurate, return: "ትክክል ነው፣ ቀጣዩን ያንብቡ።" (or AR: "صحيح، اقرأ التالي." / EN: "Correct, read the next one."). ` +
                `TAHAJJI ACCEPTANCE: Accept accurate Tahajji spelling and direct pronunciation equally. ` +
                `STRICT SCRIPT RULE: Write Amharic ONLY in Ethiopic script (ፊደል) and Arabic ONLY in Arabic script (العربية). NEVER output Bengali, Devanagari, CJK, or Cyrillic. ` +
                `Return strict JSON matching the schema.`,
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  speechDetected: { type: Type.BOOLEAN },
                  transcribedArabic: { type: Type.STRING },
                  hasMistake: { type: Type.BOOLEAN },
                  ruleViolated: { type: Type.BOOLEAN },
                  violatedRules: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  itemSkipped: { type: Type.BOOLEAN },
                  jumpedToItemArabic: { type: Type.STRING },
                  mistakeCountEstimate: { type: Type.INTEGER },
                  matched: { type: Type.BOOLEAN },
                  feedback: { type: Type.STRING },
                },
                required: [
                  'speechDetected',
                  'transcribedArabic',
                  'hasMistake',
                  'ruleViolated',
                  'violatedRules',
                  'itemSkipped',
                  'jumpedToItemArabic',
                  'mistakeCountEstimate',
                  'matched',
                  'feedback',
                ],
              },
            },
          }),
          attempt.timeoutMs
        );
        if (response.text?.trim()) break;
      } catch (err) {
        lastNoorErr = err;
        if (!isTransientAiError(err)) throw err;
      }
    }
    if (!response) {
      if (opts.isInProgress) return emptyNooraniyaResult();
      throw lastNoorErr ?? new Error('AI_BUSY');
    }

    const parsed = JSON.parse((response.text ?? '{}').trim()) as Partial<NooraniyaCheckResult> & {
      speechDetected?: boolean;
    };
    const transcribedArabic = String(parsed.transcribedArabic ?? '').trim();
    let feedback = String(parsed.feedback ?? '').trim();

    if (parsed.speechDetected === false || !transcribedArabic || SILENCE_FEEDBACK_RE.test(feedback)) {
      return emptyNooraniyaResult();
    }

    const violatedRules = sanitizeRuleList(parsed.violatedRules, opts.lang);
    const ruleViolated = Boolean(parsed.ruleViolated) || violatedRules.length > 0;
    const rawJumped = typeof parsed.jumpedToItemArabic === 'string' ? parsed.jumpedToItemArabic.trim() : '';
    const jumpedToItemArabic = rawJumped.length > 0 ? rawJumped : null;
    const itemSkipped = Boolean(parsed.itemSkipped) || Boolean(jumpedToItemArabic && jumpedToItemArabic !== opts.expectedArabic);
    const hasMistake = Boolean(parsed.hasMistake) || ruleViolated || itemSkipped;
    let matched = !hasMistake && Boolean(parsed.matched);

    if (matched && opts.isInProgress && !hasCompletedNooraniyaBox(opts.expectedArabic, transcribedArabic)) {
      matched = false;
      feedback = '';
    }

    feedback = sanitizeRecitationFeedback(feedback, opts.lang, opts.expectedArabic, {
      isMistake: hasMistake,
      matched,
    });

    if (hasMistake && !feedback) {
      feedback = defaultMistakeFallbackText(opts.lang, opts.expectedArabic);
    }

    return {
      matched,
      hasMistake,
      ruleViolated,
      violatedRules,
      itemSkipped,
      jumpedToItemArabic,
      transcribedArabic,
      mistakeCountEstimate: Math.max(
        0,
        Math.min(10, Math.floor(Number(parsed.mistakeCountEstimate) || (hasMistake ? 1 : 0)))
      ),
      feedback,
    };
    } catch (err) {
      if (opts.isInProgress && isInvalidMediaError(err)) {
        return emptyNooraniyaResult();
      }
      mapAiError(err);
    }
}
let startupNooraniyaWarmStarted = false;

function getServerNooraniyaTimingMode(item: NooraniyaItem, lessonNum: number): NooraniyaTimingMode {
  if (lessonNum === 3 || lessonNum === 16) return 'madd6';
  if (lessonNum === 17) return 'tajweed';
  if (lessonNum <= 2) return 'letter';
  if (lessonNum >= 4 && lessonNum <= 6) return 'harakah';
  if (lessonNum >= 7 && lessonNum <= 9) return 'madd2';
  if (lessonNum === 10 || lessonNum === 11) return 'sukoon';
  if (lessonNum >= 12 && lessonNum <= 15) return 'shaddah';
  if (item.rule === 'madd') return 'madd2';
  if (item.rule === 'sukoon' || item.rule === 'qalqalah') return 'sukoon';
  if (item.rule === 'shaddah' || item.rule === 'ghunnah') return 'shaddah';
  return 'harakah';
}

/**
 * Gently warms early Nooraniya lesson tiles and updated coach clips on server boot
 * whenever idle, so opening Qaida starts playing almost instantaneously.
 */
export function warmInitialNooraniyaLessonsOnIdle(): void {
  if (startupNooraniyaWarmStarted) return;
  startupNooraniyaWarmStarted = true;

  void (async () => {
    const initialDelayMs = process.env.NODE_ENV === 'production' ? 4_000 : 15_000;
    await sleep(initialDelayMs);

    const waitUntilTrulyIdle = async () => {
      while (
        nooraniyaActiveSynth > 0 ||
        Date.now() < nooraniyaTtsCooldownUntil ||
        Date.now() < nooraniyaLowCooldownUntil ||
        Date.now() - lastUserAiActivityAt < 8_000
      ) {
        await sleep(1_200);
      }
    };

    // 1) Pre-warm gentle Amharic/Arabic/English coach clips quietly if not already cached
    const priorityClips: Array<{ kind: CoachPresetKind; lang: 'am' | 'ar' | 'en' }> = [
      { kind: 'retry_please', lang: 'am' },
      { kind: 'listen_correct', lang: 'am' },
      { kind: 'start_practice', lang: 'am' },
      { kind: 'completed_next', lang: 'am' },
      { kind: 'nooraniya_rule', lang: 'am' },
      { kind: 'nooraniya_skipped', lang: 'am' },
      { kind: 'over3', lang: 'am' },
      { kind: 'tajweed', lang: 'am' },
      { kind: 'ayah_skipped', lang: 'am' },
    ];
    for (const clip of priorityClips) {
      await waitUntilTrulyIdle();
      try {
        await getCoachPresetClip({ kind: clip.kind, lang: clip.lang, voice: 'Charon' });
        await sleep(180);
      } catch {
        await sleep(2_000);
      }
    }

    // 2) Pre-warm Lessons 1..6 uncached items in parallel workers while yielding immediately to user clicks
    const queue: Array<{ text: string; mode: NooraniyaTimingMode }> = [];
    for (const lesson of NOORANIYA_LESSONS) {
      if (lesson.number > 6) continue;
      for (const item of lesson.items) {
        const clean = (item.ttsArabic ?? '').trim();
        if (!clean) continue;
        const mode = getServerNooraniyaTimingMode(item, lesson.number);
        if (!isNooraniyaTileCached(clean, 'Charon', mode)) {
          queue.push({ text: clean, mode });
        }
      }
    }

    let nextIdx = 0;
    const runIdleWorker = async () => {
      while (nextIdx < queue.length) {
        const job = queue[nextIdx];
        nextIdx += 1;
        if (!job || isNooraniyaTileCached(job.text, 'Charon', job.mode)) continue;
        await waitUntilTrulyIdle();
        try {
          await generateNooraniyaTileSpeech({
            text: job.text,
            voice: 'Charon',
            mode: job.mode,
            priority: 'low',
          });
          await sleep(150);
        } catch {
          await sleep(2_500);
        }
      }
    };
    await Promise.all([runIdleWorker(), runIdleWorker(), runIdleWorker()]);
  })();
}

export interface AdhkarCheckResult {
  matched: boolean;
  hasMistake: boolean;
  transcribedArabic: string;
  mistakeWords: string[];
  feedback: string;
}

export async function verifyAdhkarRecitationAudio(opts: {
  audioBase64: string;
  mimeType: string;
  expectedArabic: string;
  title?: string;
  lang: 'am' | 'ar' | 'en';
}): Promise<AdhkarCheckResult> {
  const ai = getAiClient();
  const langLabel =
    opts.lang === 'ar' ? 'Arabic (العربية)' : opts.lang === 'en' ? 'English' : 'Amharic (አማርኛ)';
  const emptyResult = (): AdhkarCheckResult => ({
    matched: false,
    hasMistake: false,
    transcribedArabic: '',
    mistakeWords: [],
    feedback: '',
  });

  const validatedAudio = validateInlineAudioPayload(opts.audioBase64, opts.mimeType);
  if (!validatedAudio.ok) {
    return emptyResult();
  }

  const attempts: Array<{ model: 'gemini-3.5-flash-lite' | 'gemini-4-hydrogen'; thinkingLevel: ThinkingLevel; timeoutMs: number }> = [
    { model: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, timeoutMs: 6_500 },
    { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, timeoutMs: 8_500 },
  ];

  try {
    let response: GenerateContentResponse | null = null;
    for (let i = 0; i < attempts.length; i++) {
      const attempt = attempts[i];
      if (i > 0) await sleep(100);
      try {
        response = await withTimeout(
          ai.models.generateContent({
            model: attempt.model,
            contents: {
              parts: [
                {
                  inlineData: {
                    mimeType: validatedAudio.mimeType,
                    data: validatedAudio.data,
                  },
                },
                {
                  text:
                    `FAST ADHKAR AUDIO CHECK.\n` +
                    `Listen carefully to the audio. If there is NO clear human Arabic speech (only silence/noise/breathing), return speechDetected=false, transcribedArabic="", matched=false, hasMistake=false, mistakeWords=[], feedback="".\n` +
                    `Otherwise transcribe faithfully in transcribedArabic WITHOUT autocorrecting errors, and compare against expected Dhikr:\n` +
                    `${opts.expectedArabic}\n` +
                    `Rules:\n` +
                    `- If the user recited the full Dhikr accurately (accept minor mic noise, normal accent, proper Waqf stopping with Sukoon), set matched=true, hasMistake=false, mistakeWords=[], and set feedback to EXACTLY: ${opts.lang === 'ar' ? '"ممتاز! أُجزت، انتقل للتالي."' : opts.lang === 'en' ? '"Passed! Correct, continue."' : '"አልፈዋል! ትክክል ነው።"'}.\n` +
                    `- If they skipped phrases, stopped halfway, or mispronounced/substituted word(s), set matched=false, hasMistake=true, list the wrong/missed Arabic word(s) in mistakeWords, and write ONE ultra-short sentence (<120 chars) in ${langLabel} starting with ${opts.lang === 'ar' ? '"أعد: "' : opts.lang === 'en' ? '"Repeat: "' : '"ይድገሙ፦ "'} stating clearly what to fix.`,
                },
              ],
            },
            config: {
              thinkingConfig: { thinkingLevel: attempt.thinkingLevel },
              systemInstruction:
                `You are a fast, encouraging, accurate Islamic Adhkar teacher checking student recitation right after they finish speaking. ` +
                `NEVER complain about mic/volume on silence — just return speechDetected=false and empty strings. ` +
                `Write Amharic ONLY in Ethiopic script (ፊደል) and Arabic ONLY in Arabic script. ` +
                `Return strict JSON matching the schema.`,
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  speechDetected: { type: Type.BOOLEAN },
                  transcribedArabic: { type: Type.STRING },
                  matched: { type: Type.BOOLEAN },
                  hasMistake: { type: Type.BOOLEAN },
                  mistakeWords: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  feedback: { type: Type.STRING },
                },
                required: [
                  'speechDetected',
                  'transcribedArabic',
                  'matched',
                  'hasMistake',
                  'mistakeWords',
                  'feedback',
                ],
              },
            },
          }),
          attempt.timeoutMs
        );
        if (response.text?.trim()) break;
      } catch (err) {
        if (!isTransientAiError(err) && i === attempts.length - 1) throw err;
      }
    }

    if (!response?.text?.trim()) return emptyResult();
    const parsed = JSON.parse(response.text.trim()) as Partial<AdhkarCheckResult> & {
      speechDetected?: boolean;
    };
    const transcribedArabic = String(parsed.transcribedArabic ?? '').trim();
    const rawFeedback = String(parsed.feedback ?? '').trim();
    if (parsed.speechDetected === false || !transcribedArabic || SILENCE_FEEDBACK_RE.test(rawFeedback)) {
      return emptyResult();
    }
    const hasMistake = Boolean(parsed.hasMistake);
    const matched = !hasMistake && Boolean(parsed.matched);
    const mistakeWords = Array.isArray(parsed.mistakeWords)
      ? parsed.mistakeWords.map(String).filter(Boolean).slice(0, 6)
      : [];
    const fallbackPass =
      opts.lang === 'ar' ? 'ممتاز! أُجزت.' : opts.lang === 'en' ? 'Passed! Correct.' : 'አልፈዋል! ትክክል ነው።';
    const fallbackRepeat =
      opts.lang === 'ar' ? 'أعد القراءة من فضلك.' : opts.lang === 'en' ? 'Please repeat.' : 'እባክዎ ይድገሙ።';
    return {
      matched,
      hasMistake,
      transcribedArabic,
      mistakeWords,
      feedback: rawFeedback || (matched ? fallbackPass : hasMistake ? fallbackRepeat : ''),
    };
  } catch (err) {
    if (isInvalidMediaError(err)) return emptyResult();
    mapAiError(err);
  }
}
