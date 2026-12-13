export interface TajweedRuleMeta {
  code: string;
  color: string;
  darkColor: string;
  label_en: string;
  label_am: string;
  label_ar: string;
}

export const TAJWEED_RULES: Record<string, TajweedRuleMeta> = {
  h: {
    code: 'h',
    color: '#94A3B8',
    darkColor: '#64748B',
    label_en: 'Hamzat Wasl (silent join)',
    label_am: 'ሐምዘቱል ወስል (ተያያዥ)',
    label_ar: 'همزة وصل',
  },
  l: {
    code: 'l',
    color: '#94A3B8',
    darkColor: '#64748B',
    label_en: 'Silent Lam Shamsiyyah',
    label_am: 'ላም ሸምሲያ (የማይነበብ)',
    label_ar: 'لام شمسية',
  },
  s: {
    code: 's',
    color: '#94A3B8',
    darkColor: '#64748B',
    label_en: 'Silent Letter',
    label_am: 'የማይነበብ ፊደል',
    label_ar: 'حرف صامت',
  },
  n: {
    code: 'n',
    color: '#B45309',
    darkColor: '#FBBF24',
    label_en: 'Madd Normal (2 beats)',
    label_am: 'መድ ጠቢዒይ (2 ሐረካ)',
    label_ar: 'مد طبيعي ٢',
  },
  p: {
    code: 'p',
    color: '#EA580C',
    darkColor: '#FB923C',
    label_en: 'Madd Permissible (2–6 beats)',
    label_am: 'መድ ጃኢዝ / ዓሪድ (2-6)',
    label_ar: 'مد جائز ٢-٦',
  },
  m: {
    code: 'm',
    color: '#DC2626',
    darkColor: '#F87171',
    label_en: 'Madd Necessary (6 beats)',
    label_am: 'መድ ላዚም (6 ሐረካ)',
    label_ar: 'مد لازم ٦',
  },
  o: {
    code: 'o',
    color: '#B91C1C',
    darkColor: '#EF4444',
    label_en: 'Madd Obligatory (4–5 beats)',
    label_am: 'መድ ዋጂብ (4-5 ሐረካ)',
    label_ar: 'مد واجب ٤-٥',
  },
  q: {
    code: 'q',
    color: '#0284C7',
    darkColor: '#38BDF8',
    label_en: 'Qalqalah (echo bounce)',
    label_am: 'ቀልቀላ (የሚነጥር ድምጽ)',
    label_ar: 'قلقلة',
  },
  g: {
    code: 'g',
    color: '#16A34A',
    darkColor: '#4ADE80',
    label_en: 'Ghunnah (2-beat nasalization)',
    label_am: 'ጉናህ (በአፍንጫ 2 ሐረካ)',
    label_ar: 'غنة',
  },
  u: {
    code: 'u',
    color: '#15803D',
    darkColor: '#22C55E',
    label_en: 'Idgham with Ghunnah',
    label_am: 'ኢድጋም ከጉናህ ጋር',
    label_ar: 'إدغام بغنة',
  },
  w: {
    code: 'w',
    color: '#64748B',
    darkColor: '#94A3B8',
    label_en: 'Idgham without Ghunnah',
    label_am: 'ኢድጋም ያለ ጉናህ',
    label_ar: 'إدغام بلا غنة',
  },
  f: {
    code: 'f',
    color: '#7C3AED',
    darkColor: '#A78BFA',
    label_en: 'Ikhfa (concealment)',
    label_am: 'ኢኽፋእ (ስውር ድምጽ)',
    label_ar: 'إخفاء',
  },
  c: {
    code: 'c',
    color: '#7C3AED',
    darkColor: '#A78BFA',
    label_en: 'Ikhfa Shafawi',
    label_am: 'ኢኽፋእ ሸፈዊ',
    label_ar: 'إخفاء شفوي',
  },
  i: {
    code: 'i',
    color: '#0D9488',
    darkColor: '#2DD4BF',
    label_en: 'Iqlab (noon to meem)',
    label_am: 'ኢቅላብ (ኑን ወደ ሚም)',
    label_ar: 'إقلاب',
  },
  d: {
    code: 'd',
    color: '#6B7280',
    darkColor: '#9CA3AF',
    label_en: 'Idgham Mutajanisayn',
    label_am: 'ኢድጋም ሙተጃኒሰይን',
    label_ar: 'إدغام متجانسين',
  },
  b: {
    code: 'b',
    color: '#6B7280',
    darkColor: '#9CA3AF',
    label_en: 'Idgham Mutaqaribayn',
    label_am: 'ኢድጋም ሙተቃሪበይን',
    label_ar: 'إدغام متقاربين',
  },
  a: {
    code: 'a',
    color: '#15803D',
    darkColor: '#22C55E',
    label_en: 'Idgham (Assimilation)',
    label_am: 'ኢድጋም (ተዋህዶ)',
    label_ar: 'إدغام',
  },
};

export interface TajweedSegment {
  text: string;
  code: string | null;
}

const TAJWEED_OPEN_TAG_RE = /^\[([a-zA-Z]+)(?::\d+)?\[/;

/**
 * Parses AlQuran Cloud tajweed markup like `بِسْمِ [h:1[ٱ]للَّهِ [h:2[ٱ][l[ل]رَّحْمَ[n[ـٰ]نِ`
 * into flat colored spans without swallowing literal single-bracket marks (e.g. `[ٮٰ]`).
 */
export function parseTajweedSegments(input: string): TajweedSegment[] {
  const out: TajweedSegment[] = [];
  const stack: Array<string | null> = [null];
  let i = 0;
  let buf = '';

  const flush = () => {
    if (buf.length > 0) {
      out.push({ text: buf, code: stack[stack.length - 1] });
      buf = '';
    }
  };

  while (i < input.length) {
    const ch = input[i];
    if (ch === '[') {
      const m = TAJWEED_OPEN_TAG_RE.exec(input.slice(i, i + 16));
      if (m) {
        const letter = m[1].charAt(0).toLowerCase() || '';
        flush();
        stack.push(letter || null);
        i += m[0].length;
        continue;
      }
    }
    if (ch === ']' && stack.length > 1) {
      flush();
      stack.pop();
      i += 1;
      continue;
    }
    buf += ch;
    i += 1;
  }
  flush();
  return out;
}

export function toArabicIndicNum(num: number): string {
  const digits = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];
  return String(num)
    .split('')
    .map((d) => (/\d/.test(d) ? digits[Number(d)] : d))
    .join('');
}

export function buildAyahAudioUrl(reciterId: string, bitrate: 64 | 128, globalAyahNumber: number): string {
  return `https://cdn.islamic.network/quran/audio/${bitrate}/${reciterId}/${globalAyahNumber}.mp3`;
}

export function normalizeArabicQuran(text: string): string {
  return text
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '') // strip harakat, maddah, waqf signs, tatweel
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[^\u0621-\u064A\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const dp = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = 0; i <= a.length; i++) dp[i][0] = i;
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[a.length][b.length];
}

export function wordsRoughlyMatch(expected: string, spoken: string): boolean {
  if (!expected || !spoken) return false;
  if (expected === spoken) return true;
  // Handle Uthmani silent/shortened alef vs spoken full alef (e.g. الرحمن vs الرحمان, العالمين vs العلمين)
  const expNoAlif = expected.replace(/ا/g, '');
  const spkNoAlif = spoken.replace(/ا/g, '');
  if (expNoAlif.length >= 2 && expNoAlif === spkNoAlif) return true;
  const maxLen = Math.max(expected.length, spoken.length);
  const dist = levenshtein(expected, spoken);
  return dist <= (maxLen <= 3 ? 1 : maxLen <= 6 ? 2 : 3);
}

export interface WordMatchEvaluation {
  matchedIndices: number[];
  latestMistakeWord: string | null;
  newMistakeDetected: boolean;
  completedAyah: boolean;
}

export function evaluateSpokenAgainstAyah(
  expectedCleanArabic: string,
  spokenArabic: string
): WordMatchEvaluation {
  const expectedWords = expectedCleanArabic
    .split(/\s+/)
    .map((w) => normalizeArabicQuran(w))
    .filter(Boolean);
  const spokenWords = normalizeArabicQuran(spokenArabic)
    .split(/\s+/)
    .filter(Boolean);

  if (expectedWords.length === 0 || spokenWords.length === 0) {
    return {
      matchedIndices: [],
      latestMistakeWord: null,
      newMistakeDetected: false,
      completedAyah: false,
    };
  }

  const matchedIndices: number[] = [];
  let expCursor = 0;
  let mistakes = 0;
  let latestMistakeWord: string | null = null;

  for (let s = 0; s < spokenWords.length && expCursor < expectedWords.length; s++) {
    const sw = spokenWords[s];
    if (wordsRoughlyMatch(expectedWords[expCursor], sw)) {
      matchedIndices.push(expCursor);
      expCursor += 1;
    } else if (expCursor + 1 < expectedWords.length && wordsRoughlyMatch(expectedWords[expCursor + 1], sw)) {
      // Skipped a word! Mark mistake on expectedWords[expCursor] and advance
      mistakes += 1;
      latestMistakeWord = expectedWords[expCursor];
      matchedIndices.push(expCursor + 1);
      expCursor += 2;
    } else {
      mistakes += 1;
      latestMistakeWord = sw;
    }
  }

  return {
    matchedIndices,
    latestMistakeWord,
    newMistakeDetected: mistakes > 0,
    completedAyah: expCursor >= expectedWords.length && matchedIndices.length >= Math.max(1, expectedWords.length - 1),
  };
}

export interface SkippedAyahDetection {
  skipped: boolean;
  skippedAyahNumber: number | null;
  skippedAyahNumbers: number[];
  jumpedToAyahNumber: number | null;
  skippedPhrase: string | null;
  currentAyahIndex: number;
  currentAyahWordIndex: number;
  currentAyahStartWordOffset: number;
}

function getOriginalWordsClean(textClean: string): string[] {
  return textClean.trim().split(/\s+/).filter(Boolean);
}

/**
 * Sequential Quran recitation skip detector.
 * Walks spoken Arabic words from `activeAyahIndex` forward across `pageAyahs`:
 * 1) Catches starting on the wrong Ayah instead of `activeAyahIndex`.
 * 2) Catches skipping ANY single Ayah (1 or more) after completing earlier Ayahs
 *    (e.g. Ayah 1 -> Ayah 2 -> Ayah 5 immediately flags skipped [3, 4] -> jumped to 5).
 * 3) Catches skipping a multi-word phrase (>= 2 words) inside an Ayah
 *    (e.g. jumping from `أنعمت عليهم` straight to `ولا الضالين`, omitting `غير المغضوب عليهم`).
 * 4) Catches reciting >= 3 unmatched words from a different Surah/page.
 */
export function detectSkippedAyahInSpeech(
  activeAyahIndex: number,
  pageAyahs: Array<{ numberInSurah: number; textClean: string }>,
  spokenArabic: string
): SkippedAyahDetection {
  const emptyResult: SkippedAyahDetection = {
    skipped: false,
    skippedAyahNumber: null,
    skippedAyahNumbers: [],
    jumpedToAyahNumber: null,
    skippedPhrase: null,
    currentAyahIndex: Math.max(0, activeAyahIndex),
    currentAyahWordIndex: 0,
    currentAyahStartWordOffset: 0,
  };

  if (activeAyahIndex < 0 || activeAyahIndex >= pageAyahs.length) {
    return emptyResult;
  }

  const spokenWords = normalizeArabicQuran(spokenArabic)
    .split(/\s+/)
    .filter(Boolean);
  if (spokenWords.length < 2) {
    return emptyResult;
  }

  const ayahOrigWords = pageAyahs.map((a) => getOriginalWordsClean(a.textClean));
  const ayahNormWords = ayahOrigWords.map((words) =>
    words.map((w) => normalizeArabicQuran(w)).filter(Boolean)
  );

  // Helper: checks if spokenWords starting at `sStart` matches `candIdx`
  const matchFromAyah = (candIdx: number, sStart: number): number => {
    const cw = ayahNormWords[candIdx];
    if (!cw || cw.length === 0) return 0;
    let best = 0;
    // Prefer matching from start of candIdx, or >=2 consecutive words inside candIdx
    const maxStart = Math.min(cw.length - 1, 3);
    for (let c0 = 0; c0 <= maxStart; c0++) {
      let c = c0;
      let s = sStart;
      let matches = 0;
      while (c < cw.length && s < spokenWords.length) {
        if (wordsRoughlyMatch(cw[c], spokenWords[s])) {
          matches += 1;
          c += 1;
          s += 1;
        } else if (
          c + 1 < cw.length &&
          wordsRoughlyMatch(`${cw[c]}${cw[c + 1]}`, spokenWords[s])
        ) {
          matches += 2;
          c += 2;
          s += 1;
        } else {
          break;
        }
      }
      if (matches > best) best = matches;
    }
    return best;
  };

  let ayahIdx = activeAyahIndex;
  let wordIdx = 0;
  let s = 0;
  let unmatchedStreak = 0;
  let currentAyahStartWordOffset = 0;

  while (s < spokenWords.length && ayahIdx < pageAyahs.length) {
    const curNorm = ayahNormWords[ayahIdx];
    const curOrig = ayahOrigWords[ayahIdx];
    if (!curNorm || curNorm.length === 0) {
      ayahIdx += 1;
      wordIdx = 0;
      currentAyahStartWordOffset = s;
      continue;
    }

    const sw = spokenWords[s];

    // 1. Exact/fuzzy match at expected position
    if (wordsRoughlyMatch(curNorm[wordIdx], sw)) {
      unmatchedStreak = 0;
      wordIdx += 1;
      s += 1;
      if (wordIdx >= curNorm.length) {
        ayahIdx += 1;
        wordIdx = 0;
        currentAyahStartWordOffset = s;
      }
      continue;
    }

    // 2. Merged two-word token in speech recognizer (e.g. ياأيها / هاأنتم)
    if (
      wordIdx + 1 < curNorm.length &&
      wordsRoughlyMatch(`${curNorm[wordIdx]}${curNorm[wordIdx + 1]}`, sw)
    ) {
      unmatchedStreak = 0;
      wordIdx += 2;
      s += 1;
      if (wordIdx >= curNorm.length) {
        ayahIdx += 1;
        wordIdx = 0;
        currentAyahStartWordOffset = s;
      }
      continue;
    }

    // 3. Student repeated the immediately preceding word (stammer/self-correction)
    if (s > 0 && wordsRoughlyMatch(spokenWords[s - 1], sw)) {
      s += 1;
      continue;
    }

    // 4. Did student jump to ANOTHER Ayah on the page? (Forward Ayahs first, then earlier Ayahs)
    const searchOrder: number[] = [];
    for (let i = ayahIdx + 1; i < pageAyahs.length; i++) searchOrder.push(i);
    for (let i = 0; i < ayahIdx; i++) searchOrder.push(i);

    let jumpedCandIdx: number | null = null;
    for (const candIdx of searchOrder) {
      const candLen = ayahNormWords[candIdx]?.length ?? 0;
      if (candLen === 0) continue;
      const needed = candLen === 1 ? 1 : 2;
      const matchedAhead = matchFromAyah(candIdx, s);
      if (matchedAhead >= needed) {
        const isSingleTrailingDropIntoImmediateNext =
          candIdx === ayahIdx + 1 && wordIdx >= curNorm.length - 1 && wordIdx > 0;
        if (!isSingleTrailingDropIntoImmediateNext) {
          jumpedCandIdx = candIdx;
          break;
        }
      }
    }

    if (jumpedCandIdx !== null) {
      const skippedNums: number[] = [];
      if (jumpedCandIdx > ayahIdx) {
        for (let k = ayahIdx; k < jumpedCandIdx; k++) {
          skippedNums.push(pageAyahs[k].numberInSurah);
        }
      } else {
        skippedNums.push(pageAyahs[ayahIdx].numberInSurah);
      }
      const phraseGap =
        wordIdx > 0 && wordIdx < curOrig.length ? curOrig.slice(wordIdx).join(' ') : null;
      return {
        skipped: true,
        skippedAyahNumber: skippedNums[0] ?? pageAyahs[ayahIdx].numberInSurah,
        skippedAyahNumbers: skippedNums,
        jumpedToAyahNumber: pageAyahs[jumpedCandIdx].numberInSurah,
        skippedPhrase: phraseGap,
        currentAyahIndex: ayahIdx,
        currentAyahWordIndex: wordIdx,
        currentAyahStartWordOffset,
      };
    }

    // 5. Intra-Ayah lookahead: did student skip >= 2 words inside the SAME Ayah (e.g. غير المغضوب عليهم -> ولا الضالين)?
    let matchedLookaheadK = -1;
    for (let k = wordIdx + 1; k < curNorm.length; k++) {
      if (!wordsRoughlyMatch(curNorm[k], sw)) continue;
      const gap = k - wordIdx;
      const nextMatches =
        k + 1 < curNorm.length &&
        s + 1 < spokenWords.length &&
        wordsRoughlyMatch(curNorm[k + 1], spokenWords[s + 1]);
      const atAyahEnd = k === curNorm.length - 1;
      if (gap >= 2 && (nextMatches || atAyahEnd || curNorm.length - k <= 2)) {
        matchedLookaheadK = k;
        break;
      }
      if (gap === 1 && (nextMatches || s + 1 === spokenWords.length)) {
        matchedLookaheadK = k;
        break;
      }
    }

    if (matchedLookaheadK > wordIdx) {
      const gap = matchedLookaheadK - wordIdx;
      if (gap >= 2) {
        const omittedPhrase = curOrig.slice(wordIdx, matchedLookaheadK).join(' ');
        return {
          skipped: true,
          skippedAyahNumber: pageAyahs[ayahIdx].numberInSurah,
          skippedAyahNumbers: [pageAyahs[ayahIdx].numberInSurah],
          jumpedToAyahNumber: null,
          skippedPhrase: omittedPhrase,
          currentAyahIndex: ayahIdx,
          currentAyahWordIndex: wordIdx,
          currentAyahStartWordOffset,
        };
      }
      unmatchedStreak = 0;
      wordIdx = matchedLookaheadK + 1;
      s += 1;
      if (wordIdx >= curNorm.length) {
        ayahIdx += 1;
        wordIdx = 0;
        currentAyahStartWordOffset = s;
      }
      continue;
    }

    // 6. Tolerant ASR streak guard (only flag off-page jump if >= 6 consecutive unrelated words)
    unmatchedStreak += 1;
    s += 1;
    if (unmatchedStreak >= 6) {
      return {
        skipped: true,
        skippedAyahNumber: pageAyahs[ayahIdx].numberInSurah,
        skippedAyahNumbers: [pageAyahs[ayahIdx].numberInSurah],
        jumpedToAyahNumber: null,
        skippedPhrase: null,
        currentAyahIndex: ayahIdx,
        currentAyahWordIndex: wordIdx,
        currentAyahStartWordOffset,
      };
    }
  }

  return {
    ...emptyResult,
    currentAyahIndex: Math.min(ayahIdx, pageAyahs.length - 1),
    currentAyahWordIndex: wordIdx,
    currentAyahStartWordOffset,
  };
}

export interface NooraniyaSequentialProgress {
  skipped: boolean;
  skippedItemIndex: number | null;
  jumpedToItemIndex: number | null;
  currentItemIndex: number;
  completedItemIds: string[];
  completedAll: boolean;
}

function stripHamzaSuffix(w: string): string {
  return w.replace(/ء+$/g, '');
}

const NOORANIYA_LETTER_ASR_ALIASES: Record<string, string[][]> = {
  'ا': [['ا'], ['الف'], ['اليف']],
  'ب': [['ب'], ['با'], ['به']],
  'ت': [['ت'], ['تا']],
  'ث': [['ث'], ['ثا']],
  'ج': [['ج'], ['جيم']],
  'ح': [['ح'], ['حا']],
  'خ': [['خ'], ['خا']],
  'د': [['د'], ['دال']],
  'ذ': [['ذ'], ['ذال']],
  'ر': [['ر'], ['را']],
  'ز': [['ز'], ['زاي'], ['زين'], ['زا']],
  'س': [['س'], ['سين']],
  'ش': [['ش'], ['شين']],
  'ص': [['ص'], ['صاد']],
  'ض': [['ض'], ['ضاد']],
  'ط': [['ط'], ['طا']],
  'ظ': [['ظ'], ['ظا']],
  'ع': [['ع'], ['عين']],
  'غ': [['غ'], ['غين']],
  'ف': [['ف'], ['فا']],
  'ق': [['ق'], ['قاف']],
  'ك': [['ك'], ['كاف']],
  'ل': [['ل'], ['لام']],
  'م': [['م'], ['ميم']],
  'ن': [['ن'], ['نون']],
  'و': [['و'], ['واو']],
  'ه': [['ه'], ['ها']],
  'ء': [['ء'], ['همزه'], ['همزة']],
  'لا': [['لا'], ['لام', 'الف']],
  'ي': [['ي'], ['يا']],
};

function buildNooraniyaTokenPhrases(item: {
  arabic: string;
  ttsArabic?: string;
  spellingArabic?: string;
}): string[][] {
  const rawSources = [item.arabic, item.ttsArabic ?? '', item.spellingArabic ?? ''];
  const phrases: string[][] = [];
  const seen = new Set<string>();

  const pushPhrase = (tokens: string[]) => {
    const clean = tokens.map((t) => t.trim()).filter(Boolean);
    if (clean.length === 0) return;
    const key = clean.join(' ');
    if (!seen.has(key)) {
      seen.add(key);
      phrases.push(clean);
    }
  };

  for (const src of rawSources) {
    const norm = normalizeArabicQuran(src);
    if (!norm) continue;
    const words = norm.split(/\s+/).filter(Boolean);
    pushPhrase(words);
    if (words.length === 1 && words[0].length >= 2) {
      const noHamza = stripHamzaSuffix(words[0]);
      if (noHamza.length >= 2) pushPhrase([noHamza]);
    }
  }

  const trimmedArabic = normalizeArabicQuran(item.arabic);
  const aliases = NOORANIYA_LETTER_ASR_ALIASES[trimmedArabic];
  if (aliases) {
    for (const a of aliases) {
      pushPhrase(a);
    }
  }

  return phrases;
}

function matchNooraniyaItemAt(
  spokenWords: string[],
  sStart: number,
  phrases: string[][]
): number {
  let bestConsumed = 0;
  for (const phrase of phrases) {
    if (phrase.length === 0 || sStart + phrase.length > spokenWords.length) continue;
    let ok = true;
    for (let k = 0; k < phrase.length; k++) {
      const target = phrase[k];
      const spoken = spokenWords[sStart + k];
      if (!spoken) {
        ok = false;
        break;
      }
      if (target.length === 1) {
        // Require exact single-letter token match so single chars don't false-match inside longer words
        if (spoken !== target) {
          ok = false;
          break;
        }
      } else {
        const spNoHamza = stripHamzaSuffix(spoken);
        const tgNoHamza = stripHamzaSuffix(target);
        const allowFuzzyLong = target.length >= 5 && spoken.length >= 5 && wordsRoughlyMatch(target, spoken);
        if (spoken !== target && spNoHamza !== tgNoHamza && !allowFuzzyLong) {
          ok = false;
          break;
        }
      }
    }
    if (ok && phrase.length > bestConsumed) {
      bestConsumed = phrase.length;
    }
  }
  return bestConsumed;
}

/**
 * Walks continuous spoken Nooraniya recitation sequentially from `startItemIndex`.
 * Automatically advances 1 -> 2 -> 3 as each box is recited cleanly, and catches skips
 * if a student jumps ahead to a later box without reciting the expected box.
 */
export function detectNooraniyaSequentialProgress(
  startItemIndex: number,
  items: Array<{ id: string; arabic: string; ttsArabic?: string; spellingArabic?: string }>,
  spokenArabic: string
): NooraniyaSequentialProgress {
  const clampedStart = Math.max(0, Math.min(startItemIndex, Math.max(0, items.length - 1)));
  const spokenWords = normalizeArabicQuran(spokenArabic)
    .split(/\s+/)
    .filter(Boolean);

  if (spokenWords.length === 0 || items.length === 0) {
    return {
      skipped: false,
      skippedItemIndex: null,
      jumpedToItemIndex: null,
      currentItemIndex: clampedStart,
      completedItemIds: [],
      completedAll: false,
    };
  }

  const itemPhrases = items.map(buildNooraniyaTokenPhrases);
  const completedItemIds: string[] = [];
  let itemIdx = clampedStart;
  let s = 0;

  while (s < spokenWords.length && itemIdx < items.length) {
    const consumed = matchNooraniyaItemAt(spokenWords, s, itemPhrases[itemIdx]);
    if (consumed > 0) {
      completedItemIds.push(items[itemIdx].id);
      s += consumed;
      itemIdx += 1;
      continue;
    }

    // Did student repeat the just-completed previous box before continuing?
    if (itemIdx > clampedStart) {
      const prevConsumed = matchNooraniyaItemAt(spokenWords, s, itemPhrases[itemIdx - 1]);
      if (prevConsumed > 0) {
        s += prevConsumed;
        continue;
      }
    }

    // Check if student jumped ahead within the next few boxes (bounded to avoid false matches on noisy ASR)
    let jumpedIdx: number | null = null;
    const maxLookahead = Math.min(items.length - 1, itemIdx + 5);
    for (let k = itemIdx + 1; k <= maxLookahead; k++) {
      // For single-word spoken items, only flag forward skip on tokens with >= 2 chars (or exact phrase >= 2)
      const jumpConsumed = matchNooraniyaItemAt(spokenWords, s, itemPhrases[k]);
      if (jumpConsumed > 0) {
        const matchedTokenLen = spokenWords[s]?.length ?? 0;
        if (jumpConsumed >= 2 || matchedTokenLen >= 2) {
          jumpedIdx = k;
          break;
        }
      }
    }

    if (jumpedIdx !== null) {
      return {
        skipped: true,
        skippedItemIndex: itemIdx,
        jumpedToItemIndex: jumpedIdx,
        currentItemIndex: itemIdx,
        completedItemIds,
        completedAll: false,
      };
    }

    s += 1;
  }

  return {
    skipped: false,
    skippedItemIndex: null,
    jumpedToItemIndex: null,
    currentItemIndex: Math.min(itemIdx, items.length - 1),
    completedItemIds,
    completedAll: itemIdx >= items.length,
  };
}

/**
 * Extracts distinct Tajweed rule metadata labels present inside an Ayah's tajweed markup.
 */
export function extractAyahTajweedRules(textTajweed: string): TajweedRuleMeta[] {
  const segs = parseTajweedSegments(textTajweed);
  const seen = new Set<string>();
  const rules: TajweedRuleMeta[] = [];
  for (const s of segs) {
    if (!s.code || seen.has(s.code)) continue;
    const meta = TAJWEED_RULES[s.code];
    if (meta) {
      seen.add(s.code);
      rules.push(meta);
    }
  }
  return rules;
}

let sharedAudioCtx: AudioContext | null = null;
function getAudioCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctor();
  }
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

export function numberToAmharicWord(n: number): string {
  const words: Record<number, string> = {
    1: 'አንድ',
    2: 'ሁለት',
    3: 'ሦስት',
    4: 'አራት',
    5: 'አምስት',
    6: 'ስድስት',
    7: 'ሰባት',
    8: 'ስምንት',
    9: 'ዘጠኝ',
    10: 'አስር',
    11: 'አስራ አንድ',
    12: 'አስራ ሁለት',
    13: 'አስራ ሦስት',
    14: 'አስራ አራት',
    15: 'አስራ አምስት',
    16: 'አስራ ስድስት',
    17: 'አስራ ሰባት',
    18: 'አስራ ስምንት',
    19: 'አስራ ዘጠኝ',
    20: 'ሀያ',
  };
  return words[n] ?? String(n);
}

/**
 * Plays a very soft, pleasant two-note chime cue when a practice hint appears (never startling).
 */
export function playTirrAlertSound(): void {
  const ctx = getAudioCtx();
  if (!ctx) return;
  const now = ctx.currentTime;

  [523.25, 659.25].forEach((freq, idx) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const start = now + idx * 0.09;
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, start);
    gain.gain.setValueAtTime(0.001, start);
    gain.gain.linearRampToValueAtTime(0.042, start + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.001, start + 0.24);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + 0.26);
  });
}

/**
 * Plays a soft reassuring chime when pausing to listen to the model recitation.
 */
export function playOver3LimitChime(): void {
  const ctx = getAudioCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  [392.0, 493.88, 587.33].forEach((freq, idx) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const start = now + idx * 0.095;
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, start);
    gain.gain.setValueAtTime(0.001, start);
    gain.gain.linearRampToValueAtTime(0.04, start + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.001, start + 0.28);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + 0.3);
  });
}

/**
 * Builds warm, practical "how to fix" spoken & visual guidance from Tajweed/Nooraniya rule clues.
 */
export function buildHowToFixGuidance(opts: {
  ruleHint?: string;
  targetText?: string;
  phoneticHint?: string;
  skipped?: boolean;
  lang: 'am' | 'ar' | 'en';
}): string {
  const raw = (opts.ruleHint || '').toLowerCase();
  const lang = opts.lang;

  if (opts.skipped) {
    if (lang === 'ar') {
      return 'لا بأس أبداً! لنعد بهدوء إلى الموضع المحدد ونقرأه بالترتيب دون استعجال.';
    }
    if (lang === 'en') {
      return 'No worries at all! Let us return calmly to this spot and read it step by step in order.';
    }
    return 'ምንም አይደል! ሳንቸኩል ቀስ ብለን ወደዚች ቦታ ተመልሰን በቅደም ተከተል እንቅራት።';
  }

  if (raw.includes('madd') || raw.includes('መድ') || raw.includes('مد')) {
    if (raw.includes('6') || raw.includes('lazim') || raw.includes('ላዚም') || raw.includes('لازم')) {
      return lang === 'ar'
        ? 'لتحسين المد اللازم: افتح الصوت وامدده بهدوء مقدار ست حركات متساوية دون شد، ثم أعد المحاولة برفق.'
        : lang === 'en'
          ? 'To smooth the long Madd: stretch the vowel gently for about six steady finger-counts without tension, then try again calmly.'
          : 'መድ ላዚምን ለማስተካከል ድምፅዎን ሳያስጨንቁ ለስድስት ጣት ቆጠራ ያህል እኩል ሳብ አድርገው ያንብቡት።';
    }
    return lang === 'ar'
      ? 'لإتقان المد: اسحب حرف المد بلطف مقدار حركتين أو أربع حركات بهدوء، ثم جرّب مرة أخرى.'
      : lang === 'en'
        ? 'To adjust the Madd: gently stretch the vowel smoothly for two to four finger-counts, then try again comfortably.'
        : 'መድን ለማስተካከል የመድ ፊደሉን በለስላሳ እንደ ሁለት ወይም አራት ጣት ቆጠራ ረዘም አድርገው ይሳቡትና ቀስ ብለው ይሞክሩ።';
  }

  if (raw.includes('ghunnah') || raw.includes('ጉናህ') || raw.includes('غنة') || raw.includes('ikhfa') || raw.includes('ኢኽፋ') || raw.includes('إخفاء') || raw.includes('idgham') || raw.includes('ኢድጋም') || raw.includes('إدغام')) {
    return lang === 'ar'
      ? 'لضبط الغنة: دع الصوت يخرج بنعومة من الخيشوم (الأنف) مقدار حركتين دون ضغط، وأعد القراءة بهدوء.'
      : lang === 'en'
        ? 'To smooth the Ghunnah: let a gentle nasal hum ring softly through your nose for two beats, then try again calmly.'
        : 'ጉናህን ለማስተካከል ድምፁን ሳያስጨንቁ በአፍንጫዎ በኩል ለሁለት ቆጠራ ያህል ለስላሳ አድርገው ያስተጋቡት።';
  }

  if (raw.includes('qalqal') || raw.includes('ቀልቀላ') || raw.includes('قلقل')) {
    return lang === 'ar'
      ? 'لضبط القلقلة: عند السكون على الحرف أعطه ارتداداً خفيفاً ولطيفاً دون فتحه بحركة كاملة، ثم أعد المحاولة.'
      : lang === 'en'
        ? 'To adjust Qalqalah: pause softly on the letter and give it a light, clean echo bounce without adding a full vowel.'
        : 'ቀልቀላን ለማስተካከል ፊደሉ ላይ ቆም ሲሉ ሙሉ ሐረካ ሳይጨምሩ ትንሽ ለስላሳ የምትነጥር ድምፅ ይስጡትና ቀስ ብለው ይሞክሩ።';
  }

  if (raw.includes('heavy') || raw.includes('light') || raw.includes('ወፍራም') || raw.includes('ቀጭን') || raw.includes('تفخيم') || raw.includes('ترقيق')) {
    return lang === 'ar'
      ? 'لضبط التفخيم والترقيق: ارفع أقصى اللسان بلطف للحروف المفخمة وأرحه للحروف المرققة، ثم أعد النطق بهدوء.'
      : lang === 'en'
        ? 'To balance heavy and light letters: softly lift the back of your tongue for heavy letters and keep it relaxed for light ones.'
        : 'ወፍራምና ቀጭን ፊደላትን ለማስተካከል ለወፍራም ፊደላት የምላስዎን ጀርባ ትንሽ ከፍ ያድርጉ፣ ለቀጭኖቹ ደግሞ አፍዎን ለስላሳ አድርገው ይጥሩት።';
  }

  if (raw.includes('shaddah') || raw.includes('ሸዳ') || raw.includes('شد')) {
    return lang === 'ar'
      ? 'لإتقان الشدة: اثبت قليلاً على الحرف المشدد وكأنه حرفان ملتصقان ثم انطلق للحركة برفق.'
      : lang === 'en'
        ? 'To smooth Shaddah: hold the doubled letter lightly for half a beat as two joined sounds before moving to the vowel.'
        : 'ሸዳን ለማስተካከል የተጠበቀውን ፊደል ለአፍታ ያህል ጠበቅ አድርገው ይያዙትና ወደ ቀጣዩ ድምፅ ይለፉ።';
  }

  if (opts.targetText) {
    return lang === 'ar'
      ? `لا بأس، محاولة جميلة! ركز على مخارج «${opts.targetText}» ببطء ووضوح ثم أعد النطق بهدوء.`
      : lang === 'en'
        ? `No worries, nice effort! Relax your breath and shape «${opts.targetText}»${opts.phoneticHint ? ` (${opts.phoneticHint})` : ''} clearly one sound at a time.`
        : `ምንም አይደል፣ ጥሩ ሙከራ ነው! ትንፋሽዎን አረጋግተው «${opts.targetText}»${opts.phoneticHint ? ` (${opts.phoneticHint})` : ''} ላይ ያሉትን ድምፆች በግልጽ እያወጡ ቀስ ብለው ይሞክሩ።`;
  }

  return lang === 'ar'
    ? 'لا بأس أبداً! خذ نفساً هادئاً وانطق الحروف بوضوح وتمهّل ثم أعد المحاولة.'
    : lang === 'en'
      ? 'No worries at all! Take a calm breath, shape each sound clearly at your own pace, and try again.'
      : 'ምንም አይደል! ረጋ ብለው ትንፋሽ ወስደው እያንዳንዱን ድምፅ በግልጽ እያወጡ ቀስ ብለው እንደገና ይሞክሩ።';
}

/**
 * Warm melodic bell chime played before calling a student's name for Quran study time.
 */
export function playStudyBellChime(): void {
  const ctx = getAudioCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  [523.25, 659.25, 783.99, 1046.5].forEach((freq, idx) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    const start = now + idx * 0.11;
    osc.frequency.setValueAtTime(freq, start);
    gain.gain.setValueAtTime(0.001, start);
    gain.gain.linearRampToValueAtTime(0.14, start + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.001, start + 0.55);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + 0.58);
  });
}

const MALE_VOICE_HINT_RE = /\b(male|man|daniel|david|mark|alex|george|arthur|oliver|ryan|guy|maged|tariq|naayf|hamed|bassel|mekdes_?m|ameha)\b/i;

export function speakBrowserFallback(
  text: string,
  lang: 'am' | 'ar' | 'en',
  onDone?: (didSpeak: boolean) => void
): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    onDone?.(false);
    return;
  }
  try {
    const voices = window.speechSynthesis.getVoices?.() ?? [];
    const prefix = lang === 'ar' ? 'ar' : lang === 'en' ? 'en' : 'am';
    const matchingLangVoices = voices.filter((v) => v.lang.toLowerCase().startsWith(prefix));

    // Never feed Amharic/Arabic text into an unrelated English system voice (causes unintelligible gibberish)
    if (lang === 'am' && matchingLangVoices.length === 0) {
      onDone?.(false);
      return;
    }
    if (lang === 'ar' && matchingLangVoices.length === 0) {
      onDone?.(false);
      return;
    }

    const targetBcp47 = lang === 'ar' ? 'ar-SA' : lang === 'en' ? 'en-US' : 'am-ET';
    const matchedVoice =
      matchingLangVoices.find((v) => MALE_VOICE_HINT_RE.test(v.name)) ??
      matchingLangVoices.find((v) => v.lang.toLowerCase() === targetBcp47.toLowerCase()) ??
      matchingLangVoices[0];

    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = targetBcp47;
    utter.rate = 1.0;
    utter.pitch = 0.9;
    if (matchedVoice) {
      utter.voice = matchedVoice;
    }

    let finished = false;
    let started = false;
    const finishOnce = (ok: boolean) => {
      if (finished) return;
      finished = true;
      onDone?.(ok);
    };
    utter.onstart = () => {
      started = true;
    };
    utter.onend = () => finishOnce(started);
    utter.onerror = () => finishOnce(false);
    window.speechSynthesis.speak(utter);
    // Safety guard if browser speechSynthesis drops onend event
    window.setTimeout(() => finishOnce(false), Math.min(7000, Math.max(1800, text.length * 70)));
  } catch {
    onDone?.(false);
  }
}

const GUEST_KEY_STORAGE = 'alfalah_quran_guest_key_v1';
export function getOrCreateGuestLearnerKey(): string {
  if (typeof window === 'undefined') return 'guest-default';
  try {
    const existing = window.localStorage.getItem(GUEST_KEY_STORAGE);
    if (existing && existing.length >= 6) return existing;
    const created = `qguest-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    window.localStorage.setItem(GUEST_KEY_STORAGE, created);
    return created;
  } catch {
    return 'guest-default';
  }
}
