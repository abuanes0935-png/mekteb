import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  QuranAyahItem,
  QuranMetaPayload,
  QuranPagePayload,
  QuranReciter,
  QuranSurahMeta,
} from '../src/shared/types.ts';

export const QURAN_RECITERS: QuranReciter[] = [
  {
    id: 'ar.alafasy',
    name_en: 'Mishary Rashid Alafasy',
    name_am: 'ሚሻሪ ራሺድ አል-ዓፋሲ',
    name_ar: 'مشاري راشد العفاسي',
    style: 'Murattal',
    bitrate: 128,
  },
  {
    id: 'ar.husary',
    name_en: 'Mahmoud Khalil Al-Husary',
    name_am: 'ማህሙድ ኸሊል አል-ሑሶሪ',
    name_ar: 'محمود خليل الحصري',
    style: 'Murattal',
    bitrate: 128,
  },
  {
    id: 'ar.minshawi',
    name_en: 'Muhammad Siddiq Al-Minshawi',
    name_am: 'ሙሐመድ ሲዲቅ አል-ሚንሻዊ',
    name_ar: 'محمد صديق المنشاوي',
    style: 'Murattal',
    bitrate: 128,
  },
  {
    id: 'ar.abdulsamad',
    name_en: 'Abdul Basit Abdul Samad',
    name_am: 'ዓብዱል ባሲጥ ዓብዱስ-ሶመድ',
    name_ar: 'عبد الباسط عبد الصمد',
    style: 'Murattal',
    bitrate: 64,
  },
  {
    id: 'ar.mahermuaiqly',
    name_en: 'Maher Al-Muaiqly',
    name_am: 'ማሂር አል-ሙዓይቅሊ',
    name_ar: 'ماهر المعيقلي',
    style: 'Murattal',
    bitrate: 128,
  },
  {
    id: 'ar.abdurrahmaansudais',
    name_en: 'Abdul Rahman Al-Sudais',
    name_am: 'ዓብዱር-ረሕማን አስ-ሱደይስ',
    name_ar: 'عبد الرحمن السديس',
    style: 'Haramain',
    bitrate: 64,
  },
  {
    id: 'ar.saoodshuraym',
    name_en: 'Saud Al-Shuraim',
    name_am: 'ሰዑድ አሽ-ሹረይም',
    name_ar: 'سعود الشريم',
    style: 'Haramain',
    bitrate: 64,
  },
  {
    id: 'ar.shaatree',
    name_en: 'Abu Bakr Al-Shatri',
    name_am: 'አቡ በክር አሽ-ሻጥሪ',
    name_ar: 'أبو بكر الشاطري',
    style: 'Murattal',
    bitrate: 128,
  },
  {
    id: 'ar.ahmedajamy',
    name_en: 'Ahmed Al-Ajmi',
    name_am: 'አሕመድ ቢን ዓሊ አል-ዓጀሚ',
    name_ar: 'أحمد بن علي العجمي',
    style: 'Murattal',
    bitrate: 128,
  },
  {
    id: 'ar.hudhaify',
    name_en: 'Ali Al-Hudhaify',
    name_am: 'ዓሊ አል-ሑዘይፊ',
    name_ar: 'علي بن عبد الرحمن الحذيفي',
    style: 'Madinah',
    bitrate: 128,
  },
];

const CACHE_DIR_PRIMARY = path.resolve(process.cwd(), 'data', 'quran-cache');
const CACHE_DIR_FALLBACK = path.join(os.tmpdir(), 'alfewz-quran-cache');

let memoryMeta: QuranMetaPayload | null = null;
const memoryPages = new Map<number, QuranPagePayload>();

function readJsonCache<T>(filename: string): T | null {
  for (const dir of [CACHE_DIR_PRIMARY, CACHE_DIR_FALLBACK]) {
    try {
      const p = path.join(dir, filename);
      if (fs.existsSync(p)) {
        return JSON.parse(fs.readFileSync(p, 'utf-8')) as T;
      }
    } catch {
      // ignore corrupted cache
    }
  }
  return null;
}

function writeJsonCache(filename: string, payload: unknown): void {
  const serialized = JSON.stringify(payload);
  for (const dir of [CACHE_DIR_PRIMARY, CACHE_DIR_FALLBACK]) {
    try {
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.writeFileSync(path.join(dir, filename), serialized, 'utf-8');
      return;
    } catch {
      // try fallback
    }
  }
}

const FALLBACK_PAGE_1: QuranPagePayload = {
  page: 1,
  juz: 1,
  surahs: [
    {
      number: 1,
      nameAr: 'سُورَةُ ٱلْفَاتِحَةِ',
      nameEn: 'Al-Faatiha',
      englishNameTranslation: 'The Opening',
      revelationType: 'Meccan',
      numberOfAyahs: 7,
    },
  ],
  ayahs: [
    {
      number: 1,
      numberInSurah: 1,
      surahNumber: 1,
      surahNameAr: 'سُورَةُ ٱلْفَاتِحَةِ',
      surahNameEn: 'Al-Faatiha',
      surahRevelationType: 'Meccan',
      juz: 1,
      hizbQuarter: 1,
      page: 1,
      textTajweed: 'بِسْمِ [h:1[ٱ]للَّهِ [h:2[ٱ][l[ل]رَّحْمَ[n[ـٰ]نِ [h:3[ٱ][l[ل]رَّح[p[ِي]مِ',
      textClean: 'بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ',
      textAm: 'በአላህ ስም እጅግ በጣም ሩኅሩህ በጣም አዛኝ በኾነው፡፡',
      textEn: 'In the name of Allah, the Entirely Merciful, the Especially Merciful.',
    },
    {
      number: 2,
      numberInSurah: 2,
      surahNumber: 1,
      surahNameAr: 'سُورَةُ ٱلْفَاتِحَةِ',
      surahNameEn: 'Al-Faatiha',
      surahRevelationType: 'Meccan',
      juz: 1,
      hizbQuarter: 1,
      page: 1,
      textTajweed: 'ٱلْحَمْدُ لِلَّهِ رَبِّ [h:4[ٱ]لْعَ[n[ـٰ]لَم[p[ِي]نَ',
      textClean: 'ٱلْحَمْدُ لِلَّهِ رَبِّ ٱلْعَٰلَمِينَ',
      textAm: 'ምስጋና ለአላህ ይገባው የዓለማት ጌታ ለኾነው፤',
      textEn: '[All] praise is [due] to Allah, Lord of the worlds -',
    },
    {
      number: 3,
      numberInSurah: 3,
      surahNumber: 1,
      surahNameAr: 'سُورَةُ ٱلْفَاتِحَةِ',
      surahNameEn: 'Al-Faatiha',
      surahRevelationType: 'Meccan',
      juz: 1,
      hizbQuarter: 1,
      page: 1,
      textTajweed: 'ٱ[l[ل]رَّحْمَ[n[ـٰ]نِ [h:3[ٱ][l[ل]رَّح[p[ِي]مِ',
      textClean: 'ٱلرَّحْمَٰنِ ٱلرَّحِيمِ',
      textAm: 'እጅግ በጣም ሩኅሩህ በጣም አዛኝ',
      textEn: 'The Entirely Merciful, the Especially Merciful,',
    },
    {
      number: 4,
      numberInSurah: 4,
      surahNumber: 1,
      surahNameAr: 'سُورَةُ ٱلْفَاتِحَةِ',
      surahNameEn: 'Al-Faatiha',
      surahRevelationType: 'Meccan',
      juz: 1,
      hizbQuarter: 1,
      page: 1,
      textTajweed: 'مَ[n[ـٰ]لِكِ يَوْمِ [h:5[ٱ][l[ل]دّ[p[ِي]نِ',
      textClean: 'مَٰلِكِ يَوْمِ ٱلدِّينِ',
      textAm: 'የፍርዱ ቀን ባለቤት ለኾነው።',
      textEn: 'Sovereign of the Day of Recompense.',
    },
    {
      number: 5,
      numberInSurah: 5,
      surahNumber: 1,
      surahNameAr: 'سُورَةُ ٱلْفَاتِحَةِ',
      surahNameEn: 'Al-Faatiha',
      surahRevelationType: 'Meccan',
      juz: 1,
      hizbQuarter: 1,
      page: 1,
      textTajweed: 'إِيَّاكَ نَعْبُدُ وَإِيَّاكَ نَسْتَع[p[ِي]نُ',
      textClean: 'إِيَّاكَ نَعْبُدُ وَإِيَّاكَ نَسْتَعِينُ',
      textAm: 'አንተን ብቻ እንገዛለን፤ አንተንም ብቻ እርዳታን እንለምናለን።',
      textEn: 'It is You we worship and You we ask for help.',
    },
    {
      number: 6,
      numberInSurah: 6,
      surahNumber: 1,
      surahNameAr: 'سُورَةُ ٱلْفَاتِحَةِ',
      surahNameEn: 'Al-Faatiha',
      surahRevelationType: 'Meccan',
      juz: 1,
      hizbQuarter: 1,
      page: 1,
      textTajweed: 'ٱهْدِنَا [h:6[ٱ][l[ل]صِّرَ[n[ـٰ]طَ [h:7[ٱ]لْمُسْتَق[p[ِي]مَ',
      textClean: 'ٱهْدِنَا ٱلصِّرَٰطَ ٱلْمُسْتَقِيمَ',
      textAm: 'ቀጥተኛውን መንገድ ምራን።',
      textEn: 'Guide us to the straight path -',
    },
    {
      number: 7,
      numberInSurah: 7,
      surahNumber: 1,
      surahNameAr: 'سُورَةُ ٱلْفَاتِحَةِ',
      surahNameEn: 'Al-Faatiha',
      surahRevelationType: 'Meccan',
      juz: 1,
      hizbQuarter: 1,
      page: 1,
      textTajweed:
        'صِرَ[n[ـٰ]طَ [h:8[ٱ]لَّذِينَ أَنْعَمْتَ عَلَيْهِمْ غَيْرِ [h:9[ٱ]لْمَغْضُوبِ عَلَيْهِمْ وَلَا [h:10[ٱ][l[ل]ضّ[m[َا]لّ[p[ِي]نَ',
      textClean: 'صِرَٰطَ ٱلَّذِينَ أَنْعَمْتَ عَلَيْهِمْ غَيْرِ ٱلْمَغْضُوبِ عَلَيْهِمْ وَلَا ٱلضَّآلِّينَ',
      textAm: 'የእነዚያን በነርሱ ላይ በጎ የዋልክላቸውን (ነቢያትና ደጋግ ሰዎች) መንገድ፤ በነርሱ ላይ ያልተቆጣህባቸውንና ያልተሳሳቱትንም (መንገድ ምራን)፡፡',
      textEn: 'The path of those upon whom You have bestowed favor, not of those who have evoked [Your] anger or of those who are astray.',
    },
  ],
};

interface AlQuranApiResponse<T> {
  code: number;
  data: T;
}

interface RawPageResponse {
  number: number;
  ayahs: Array<{
    number: number;
    text: string;
    numberInSurah: number;
    juz: number;
    hizbQuarter: number;
    page: number;
    surah: {
      number: number;
      name: string;
      englishName: string;
      englishNameTranslation: string;
      revelationType: string;
      numberOfAyahs: number;
    };
  }>;
  surahs: Record<
    string,
    {
      number: number;
      name: string;
      englishName: string;
      englishNameTranslation: string;
      revelationType: string;
      numberOfAyahs: number;
    }
  >;
}

interface RawMetaResponse {
  surahs: {
    references: Array<{
      number: number;
      name: string;
      englishName: string;
      englishNameTranslation: string;
      numberOfAyahs: number;
      revelationType: string;
    }>;
  };
  pages: {
    references: Array<{ surah: number; ayah: number }>;
  };
  juzs: {
    references: Array<{ surah: number; ayah: number }>;
  };
}

interface RawBulkEdition {
  surahs: Array<{
    number: number;
    name: string;
    englishName: string;
    englishNameTranslation: string;
    revelationType: string;
    ayahs: Array<{
      number: number;
      text: string;
      numberInSurah: number;
      juz: number;
      hizbQuarter: number;
      page: number;
    }>;
  }>;
}

let hydrationPromise: Promise<boolean> | null = null;
const pendingPageFetches = new Map<number, Promise<QuranPagePayload>>();

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 12000, retries = 2): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { signal: controller.signal });
      if (res.status === 429 || res.status >= 500) {
        lastErr = new Error(`Quran upstream HTTP ${res.status}`);
        if (attempt < retries) {
          const retryAfter = Number(res.headers.get('retry-after') || '0');
          const delayMs = retryAfter > 0 ? Math.min(4000, retryAfter * 1000) : 550 * (attempt + 1);
          await new Promise((r) => setTimeout(r, delayMs));
          continue;
        }
        throw lastErr;
      }
      if (!res.ok) {
        throw new Error(`Quran upstream HTTP ${res.status}`);
      }
      return (await res.json()) as T;
    } catch (err) {
      lastErr = err;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 450 * (attempt + 1)));
        continue;
      }
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Failed to fetch Quran upstream');
}

function stripTajweedMarkup(text: string): string {
  return text.replace(/\[[^\]]*\[([^\]]*)\]/g, '$1');
}

function isMetaAccurate(meta: QuranMetaPayload | null): meta is QuranMetaPayload {
  if (!meta || !Array.isArray(meta.surahs) || meta.surahs.length !== 114 || !Array.isArray(meta.juzPages)) {
    return false;
  }
  // Surah 5 (Al-Maaida) starts mid-page on page 106; older broken meta mapped it to 107.
  const alMaaida = meta.surahs.find((s) => s.number === 5);
  return Boolean(alMaaida && alMaaida.startPage === 106);
}

export async function hydrateAllQuranPages(): Promise<boolean> {
  if (hydrationPromise) return hydrationPromise;
  hydrationPromise = (async () => {
    try {
      const [tajweedBulk, cleanBulk, amBulk, enBulk] = await Promise.all([
        fetchJsonWithTimeout<AlQuranApiResponse<RawBulkEdition>>(
          'https://api.alquran.cloud/v1/quran/quran-tajweed',
          20000,
          2
        ),
        fetchJsonWithTimeout<AlQuranApiResponse<RawBulkEdition>>(
          'https://api.alquran.cloud/v1/quran/quran-uthmani',
          20000,
          2
        ).catch(() => null),
        fetchJsonWithTimeout<AlQuranApiResponse<RawBulkEdition>>(
          'https://api.alquran.cloud/v1/quran/am.sadiq',
          20000,
          2
        ).catch(() => null),
        fetchJsonWithTimeout<AlQuranApiResponse<RawBulkEdition>>(
          'https://api.alquran.cloud/v1/quran/en.sahih',
          20000,
          2
        ).catch(() => null),
      ]);

      const cleanMap = new Map<number, string>();
      for (const s of cleanBulk?.data?.surahs ?? []) {
        for (const a of s.ayahs) cleanMap.set(a.number, a.text);
      }
      const amMap = new Map<number, string>();
      for (const s of amBulk?.data?.surahs ?? []) {
        for (const a of s.ayahs) amMap.set(a.number, a.text);
      }
      const enMap = new Map<number, string>();
      for (const s of enBulk?.data?.surahs ?? []) {
        for (const a of s.ayahs) enMap.set(a.number, a.text);
      }

      const ayahsByPage = new Map<number, QuranAyahItem[]>();
      const surahsOnPage = new Map<number, Map<number, QuranPagePayload['surahs'][number]>>();
      const juzStartPage = new Map<number, number>();
      const surahsMeta: QuranSurahMeta[] = [];

      for (const s of tajweedBulk.data.surahs) {
        let minPage = 604;
        const surahSummary = {
          number: s.number,
          nameAr: s.name,
          nameEn: s.englishName,
          englishNameTranslation: s.englishNameTranslation,
          revelationType: s.revelationType,
          numberOfAyahs: s.ayahs.length,
        };

        for (const a of s.ayahs) {
          const pg = Math.max(1, Math.min(604, a.page));
          if (pg < minPage) minPage = pg;
          const prevJuzPage = juzStartPage.get(a.juz);
          if (prevJuzPage === undefined || pg < prevJuzPage) {
            juzStartPage.set(a.juz, pg);
          }

          let list = ayahsByPage.get(pg);
          if (!list) {
            list = [];
            ayahsByPage.set(pg, list);
          }
          list.push({
            number: a.number,
            numberInSurah: a.numberInSurah,
            surahNumber: s.number,
            surahNameAr: s.name,
            surahNameEn: s.englishName,
            surahRevelationType: s.revelationType,
            juz: a.juz,
            hizbQuarter: a.hizbQuarter,
            page: pg,
            textTajweed: a.text,
            textClean: cleanMap.get(a.number) ?? stripTajweedMarkup(a.text),
            textAm: amMap.get(a.number) ?? '',
            textEn: enMap.get(a.number) ?? '',
          });

          let pageSurahs = surahsOnPage.get(pg);
          if (!pageSurahs) {
            pageSurahs = new Map();
            surahsOnPage.set(pg, pageSurahs);
          }
          if (!pageSurahs.has(s.number)) {
            pageSurahs.set(s.number, surahSummary);
          }
        }

        surahsMeta.push({
          ...surahSummary,
          startPage: minPage,
        });
      }

      const juzPages: number[] = [];
      for (let j = 1; j <= 30; j++) {
        juzPages.push(juzStartPage.get(j) ?? 1);
      }

      const metaPayload: QuranMetaPayload = {
        surahs: surahsMeta.sort((a, b) => a.number - b.number),
        juzPages,
      };

      for (let p = 1; p <= 604; p++) {
        const ayahs = ayahsByPage.get(p) ?? [];
        if (ayahs.length === 0) continue;
        const surahs = Array.from(surahsOnPage.get(p)?.values() ?? []).sort(
          (a, b) => a.number - b.number
        );
        const pagePayload: QuranPagePayload = {
          page: p,
          juz: ayahs[0]?.juz ?? 1,
          surahs,
          ayahs,
        };
        memoryPages.set(p, pagePayload);
        writeJsonCache(`page-${p}.json`, pagePayload);
      }

      memoryMeta = metaPayload;
      writeJsonCache('meta.json', metaPayload);
      return memoryPages.size === 604;
    } catch {
      return false;
    } finally {
      hydrationPromise = null;
    }
  })();
  return hydrationPromise;
}

export async function getQuranMeta(): Promise<QuranMetaPayload> {
  if (isMetaAccurate(memoryMeta)) return memoryMeta;
  const cached = readJsonCache<QuranMetaPayload>('meta.json');
  if (isMetaAccurate(cached)) {
    memoryMeta = cached;
    return cached;
  }

  const hydrated = await hydrateAllQuranPages();
  if (hydrated && isMetaAccurate(memoryMeta)) {
    return memoryMeta;
  }

  const raw = await fetchJsonWithTimeout<AlQuranApiResponse<RawMetaResponse>>(
    'https://api.alquran.cloud/v1/meta',
    9000
  );
  const pageRefs = raw.data.pages.references;
  const startPageBySurah = new Map<number, number>();
  for (let i = 0; i < pageRefs.length; i++) {
    const ref = pageRefs[i];
    if (!startPageBySurah.has(ref.surah)) {
      startPageBySurah.set(ref.surah, i + 1);
    }
  }
  for (let s = 1; s <= 114; s++) {
    if (!startPageBySurah.has(s)) {
      let bestPage = 1;
      for (let i = 0; i < pageRefs.length; i++) {
        if (pageRefs[i].surah < s) {
          bestPage = i + 1;
        } else {
          break;
        }
      }
      startPageBySurah.set(s, bestPage);
    }
  }

  const surahs: QuranSurahMeta[] = raw.data.surahs.references.map((s) => ({
    number: s.number,
    nameAr: s.name,
    nameEn: s.englishName,
    englishNameTranslation: s.englishNameTranslation,
    numberOfAyahs: s.numberOfAyahs,
    revelationType: s.revelationType,
    startPage: startPageBySurah.get(s.number) ?? 1,
  }));

  const juzPages = raw.data.juzs.references.map((j) => {
    const idx = pageRefs.findIndex(
      (p) => p.surah > j.surah || (p.surah === j.surah && p.ayah >= j.ayah)
    );
    if (idx === -1) return 604;
    const exact = pageRefs[idx];
    if (exact.surah === j.surah && exact.ayah === j.ayah) return idx + 1;
    return Math.max(1, idx);
  });

  const payload: QuranMetaPayload = { surahs, juzPages };
  memoryMeta = payload;
  writeJsonCache('meta.json', payload);
  return payload;
}

export async function getQuranPage(pageNumber: number): Promise<QuranPagePayload> {
  const page = Math.max(1, Math.min(604, Math.floor(pageNumber)));
  const memHit = memoryPages.get(page);
  if (memHit && memHit.ayahs.length > 0) return memHit;

  const diskHit = readJsonCache<QuranPagePayload>(`page-${page}.json`);
  if (diskHit && Array.isArray(diskHit.ayahs) && diskHit.ayahs.length > 0) {
    memoryPages.set(page, diskHit);
    return diskHit;
  }

  const existingFetch = pendingPageFetches.get(page);
  if (existingFetch) return existingFetch;

  const task = (async (): Promise<QuranPagePayload> => {
    // Hydrate all 604 pages via bulk editions on first miss so consecutive browsing never hits rate limits.
    const hydrated = await hydrateAllQuranPages();
    const afterHydrate = memoryPages.get(page);
    if (hydrated && afterHydrate && afterHydrate.ayahs.length > 0) {
      return afterHydrate;
    }

    try {
      const [tajweedRes, cleanRes, amRes, enRes] = await Promise.all([
        fetchJsonWithTimeout<AlQuranApiResponse<RawPageResponse>>(
          `https://api.alquran.cloud/v1/page/${page}/quran-tajweed`,
          10000,
          2
        ),
        fetchJsonWithTimeout<AlQuranApiResponse<RawPageResponse>>(
          `https://api.alquran.cloud/v1/page/${page}/quran-uthmani`,
          10000,
          2
        ).catch(() => null),
        fetchJsonWithTimeout<AlQuranApiResponse<RawPageResponse>>(
          `https://api.alquran.cloud/v1/page/${page}/am.sadiq`,
          10000,
          1
        ).catch(() => null),
        fetchJsonWithTimeout<AlQuranApiResponse<RawPageResponse>>(
          `https://api.alquran.cloud/v1/page/${page}/en.sahih`,
          10000,
          1
        ).catch(() => null),
      ]);

      const cleanMap = new Map((cleanRes?.data?.ayahs ?? []).map((a) => [a.number, a.text]));
      const amMap = new Map((amRes?.data?.ayahs ?? []).map((a) => [a.number, a.text]));
      const enMap = new Map((enRes?.data?.ayahs ?? []).map((a) => [a.number, a.text]));

      const ayahs: QuranAyahItem[] = tajweedRes.data.ayahs.map((a) => ({
        number: a.number,
        numberInSurah: a.numberInSurah,
        surahNumber: a.surah.number,
        surahNameAr: a.surah.name,
        surahNameEn: a.surah.englishName,
        surahRevelationType: a.surah.revelationType,
        juz: a.juz,
        hizbQuarter: a.hizbQuarter,
        page: a.page,
        textTajweed: a.text,
        textClean: cleanMap.get(a.number) ?? stripTajweedMarkup(a.text),
        textAm: amMap.get(a.number) ?? '',
        textEn: enMap.get(a.number) ?? '',
      }));

      const surahs = Object.values(tajweedRes.data.surahs ?? {})
        .sort((a, b) => a.number - b.number)
        .map((s) => ({
          number: s.number,
          nameAr: s.name,
          nameEn: s.englishName,
          englishNameTranslation: s.englishNameTranslation,
          revelationType: s.revelationType,
          numberOfAyahs: s.numberOfAyahs,
        }));

      const payload: QuranPagePayload = {
        page,
        juz: ayahs[0]?.juz ?? 1,
        surahs,
        ayahs,
      };

      memoryPages.set(page, payload);
      writeJsonCache(`page-${page}.json`, payload);
      return payload;
    } catch (err) {
      if (page === 1) return FALLBACK_PAGE_1;
      throw err;
    }
  })().finally(() => {
    pendingPageFetches.delete(page);
  });

  pendingPageFetches.set(page, task);
  return task;
}
