import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Bot,
  Loader2,
  Mic,
  MicOff,
  Send,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { cn } from './ui.tsx';
import { apiFetch } from '../lib/api.tsx';
import { useI18n } from '../lib/i18n.tsx';
import { speakBrowserFallback } from '../lib/quranUtils.ts';
import type { PublicSiteBundle } from '../shared/types.ts';

interface ChatMessage {
  id: string;
  sender: 'bot' | 'user';
  text: string;
  spokenText?: string;
  route?: string;
  actionLabel?: string;
}

interface SpeechRecResult {
  isFinal: boolean;
  0: { transcript: string };
}
interface SpeechRecEvent {
  results: ArrayLike<SpeechRecResult>;
}
interface BrowserSpeechRec {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: SpeechRecEvent) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

function getSpeechRecCtor(): (new () => BrowserSpeechRec) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => BrowserSpeechRec;
    webkitSpeechRecognition?: new () => BrowserSpeechRec;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function CenterVoiceAssistantBot() {
  const { lang } = useI18n();
  const location = useLocation();
  const navigate = useNavigate();

  // Hide on iframe embed routes or internal portal workspace subpages if needed
  const isEmbed = location.pathname.startsWith('/embed/');
  const hasMobileBottomBar =
    location.pathname === '/' ||
    location.pathname === '/quran' ||
    location.pathname === '/nooraniya' ||
    location.pathname === '/kitab' ||
    location.pathname === '/adhkar' ||
    location.pathname === '/live';

  const [open, setOpen] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [listeningMic, setListeningMic] = useState(false);
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const [loadingTtsId, setLoadingTtsId] = useState<string | null>(null);
  const [bundle, setBundle] = useState<PublicSiteBundle | null>(() => {
    try {
      const raw = window.sessionStorage.getItem('alfalah_public_bundle_v1');
      return raw ? (JSON.parse(raw) as PublicSiteBundle) : null;
    } catch {
      return null;
    }
  });
  const [messages, setMessages] = useState<ChatMessage[]>([]);

  const msgsRef = useRef<HTMLDivElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const ttsCacheRef = useRef<Map<string, string>>(new Map());
  const speechSeqRef = useRef(0);
  const speechRecRef = useRef<BrowserSpeechRec | null>(null);
  const welcomedRef = useRef(false);

  const profile = bundle?.centerProfile;
  const phone = profile?.phone && profile.phone !== '+251 911 200 101' ? profile.phone : '0971307180';
  const whatsapp =
    profile?.whatsapp && profile.whatsapp !== '0971307280' ? profile.whatsapp : '0971307180';
  const telegramUrl =
    profile?.telegram_url && profile.telegram_url !== 'https://t.me/alfewzacademy'
      ? profile.telegram_url
      : 'https://t.me/alfelahacadamy';
  const email =
    profile?.email && profile.email !== 'info@alfewzacademy.et'
      ? profile.email
      : 'info@alfalahcenter.et';

  const activeCourseList = useMemo(() => {
    const items = (bundle?.courses ?? []).slice(0, 5);
    if (items.length === 0) {
      return lang === 'en'
        ? 'Quran Hifz (1-on-1), Tajwid with AI Coach, Nooraniya, Safinat al-Naja Kitab, and Daily Adhkar'
        : lang === 'ar'
          ? 'تحفيظ القرآن (1-ل-1)، التجويد مع المصحح الذكي، النورانية، كتاب سفينة النجاة، والأذكار'
          : 'የቁርዓን ሂፍዝ (1-ለ-1)፣ ተጅዊድ ከAI አራሚ ጋር፣ ቃኢዳቱ ኑራንያ፣ ሰፊነቱን-ነጃት ኪታብ እና የዕለት አዝካር';
    }
    return items
      .map((c) => `${c.title} (${(c.monthly_fee_etb ?? 1500).toLocaleString()} ብር/ወር)`)
      .join('፣ ');
  }, [bundle?.courses, lang]);

  // Pre-warm center profile quietly in background or immediately when opened
  useEffect(() => {
    if (bundle) return;
    let active = true;
    const loadBundle = () => {
      apiFetch<PublicSiteBundle>('/api/public/site-bundle')
        .then((res) => {
          if (active && res) {
            setBundle(res);
            try {
              window.sessionStorage.setItem('alfalah_public_bundle_v1', JSON.stringify(res));
            } catch {
              // ignore
            }
          }
        })
        .catch(() => {});
    };
    if (open) {
      loadBundle();
      return () => {
        active = false;
      };
    }
    const timer = window.setTimeout(loadBundle, 1200);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [bundle, open]);

  const stopSpeaking = useCallback(() => {
    speechSeqRef.current += 1;
    setSpeakingMsgId(null);
    setLoadingTtsId(null);
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current.onended = null;
      audioRef.current.onerror = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
  }, []);

  useEffect(() => {
    return () => {
      stopSpeaking();
      try {
        speechRecRef.current?.stop();
      } catch {
        // ignore
      }
    };
  }, [stopSpeaking]);

  useEffect(() => {
    if (msgsRef.current) {
      msgsRef.current.scrollTop = msgsRef.current.scrollHeight;
    }
  }, [messages, busy, open]);

  const speakText = useCallback(
    async (text: string, msgId: string, force = false) => {
      if (!force && !voiceEnabled) return;
      const maxLen = force ? 420 : 240;
      const clean = text.replace(/\s+/g, ' ').trim().slice(0, maxLen);
      if (!clean) return;

      stopSpeaking();
      const mySeq = speechSeqRef.current;
      const ttsLang = /[\u0600-\u06FF]/.test(clean) && !/[\u1200-\u137F]/.test(clean)
        ? 'ar'
        : /[\u1200-\u137F]/.test(clean)
          ? 'am'
          : lang;

      const cacheKey = `ast|${ttsLang}|${clean}`;
      const audio = audioRef.current ?? new Audio();
      audioRef.current = audio;

      const cachedSrc = ttsCacheRef.current.get(cacheKey);
      if (cachedSrc) {
        audio.src = cachedSrc;
        audio.onended = () => {
          if (speechSeqRef.current === mySeq) setSpeakingMsgId(null);
        };
        audio.onerror = () => {
          if (speechSeqRef.current === mySeq) setSpeakingMsgId(null);
        };
        setSpeakingMsgId(msgId);
        await audio.play().catch(() => {
          if (speechSeqRef.current === mySeq) {
            setSpeakingMsgId(null);
            speakBrowserFallback(clean, ttsLang);
          }
        });
        return;
      }

      if (force) {
        setLoadingTtsId(msgId);
      }
      try {
        const ttsReq = apiFetch<{ audioBase64?: string; mimeType?: string }>(
          '/api/quran/coach-tts',
          {
            method: 'POST',
            body: JSON.stringify({
              text: clean,
              lang: ttsLang,
              voice: 'Charon',
              stylePreset: 'assistant',
            }),
          }
        );
        const res = await Promise.race([
          ttsReq,
          new Promise<null>((resolve) => window.setTimeout(() => resolve(null), force ? 5500 : 4200)),
        ]);
        if (speechSeqRef.current !== mySeq) return;
        if (res?.audioBase64) {
          const dataUri = `data:${res.mimeType || 'audio/wav'};base64,${res.audioBase64}`;
          ttsCacheRef.current.set(cacheKey, dataUri);
          setLoadingTtsId(null);
          setSpeakingMsgId(msgId);
          audio.preload = 'auto';
          audio.src = dataUri;
          audio.onended = () => {
            if (speechSeqRef.current === mySeq) setSpeakingMsgId(null);
          };
          audio.onerror = () => {
            if (speechSeqRef.current === mySeq) setSpeakingMsgId(null);
          };
          await audio.play().catch(() => {
            if (speechSeqRef.current === mySeq) {
              setSpeakingMsgId(null);
            }
          });
          return;
        }
      } catch {
        // fall back cleanly on timeout/error
      } finally {
        if (speechSeqRef.current === mySeq) setLoadingTtsId(null);
      }

      if (speechSeqRef.current === mySeq && force) {
        setSpeakingMsgId(msgId);
        speakBrowserFallback(clean, ttsLang, () => {
          if (speechSeqRef.current === mySeq) setSpeakingMsgId(null);
        });
      }
    },
    [lang, stopSpeaking, voiceEnabled]
  );

  // Instant deterministic center & developer knowledge lookup before calling LLM
  const buildLocalReply = useCallback(
    (rawText: string): Omit<ChatMessage, 'id' | 'sender'> | null => {
      const t = rawText.trim().toLowerCase();
      if (!t) return null;

      if (
        t.includes('ገንቢ') ||
        t.includes('የሰራ') ||
        t.includes('developer') ||
        t.includes('designer') ||
        t.includes('alfelah.ai.studio') ||
        t.includes('المطور') ||
        t.includes('ቴሌግራም ቦት') ||
        t.includes('ቦት') ||
        t.includes('ዌብሳይት') ||
        t.includes('website')
      ) {
        const text =
          lang === 'en'
            ? 'This platform was built by a website, web-application, and automation developer.\n\nServices:\n• Modern websites & education/management portals\n• Ready templates & management systems\n• Telegram bots & website voice assistant bots\n\nShowcase: alfelah.ai.studio'
            : lang === 'ar'
              ? 'تم تطوير هذا الموقع والنظام بواسطة مطور مواقع وتطبيقات ويب وأتمتة.\n\nالخدمات:\n• مواقع حديثة وبوابات تعليمية وإدارية\n• قوالب وأنظمة جاهزة\n• بوتات تيليجرام وبوتات مساعدة صوتية للمواقع\n\nنموذج: alfelah.ai.studio'
              : 'ይህ ድረ-ገጽና ሲስተም የተገነባው በድረ-ገጽ፣ በዌብ አፕሊኬሽን እና በአውቶሜሽን ልማት ገንቢ ነው።\n\nየምንሰጣቸው አገልግሎቶች፦\n• ዘመናዊ ድረ-ገጾች እና የትምህርት/የማስተዳደር ፖርታሎች\n• ዝግጁ ቴምፕሌቶች እና ሲስተሞች\n• የቴሌግራም ቦቶች እና የድረ-ገጽ ረዳት ቦቶች\n\nናሙና ድረ-ገጽ፦ alfelah.ai.studio';
        return {
          text,
          spokenText:
            lang === 'en'
              ? 'This platform was built by a web app and automation developer offering modern websites, educational portals, ready systems, and Telegram or website voice bots. Showcase alfelah dot ai dot studio.'
              : 'ይህ ድረ-ገጽና ሲስተም የተገነባው በድረ-ገጽ፣ በዌብ አፕሊኬሽን እና በአውቶሜሽን ልማት ገንቢ ነው። ዘመናዊ ድረ-ገጾችን፣ የትምህርት ፖርታሎችን፣ ዝግጁ ሲስተሞችን እና የቴሌግራም ወይም የድረ-ገጽ ረዳት ቦቶችን እንገነባለን።',
        };
      }

      if (
        t.includes('ምዝገባ') ||
        t.includes('መመዝገብ') ||
        t.includes('ክፍያ') ||
        t.includes('ዋጋ') ||
        t.includes('ስንት') ||
        t.includes('ብር') ||
        t.includes('ነፃ') ||
        t.includes('ነጻ') ||
        t.includes('ሙከራ') ||
        t.includes('ሰዓት') ||
        t.includes('ኡስታዝ') ||
        t.includes('enroll') ||
        t.includes('register') ||
        t.includes('fee') ||
        t.includes('price') ||
        t.includes('cost') ||
        t.includes('trial') ||
        t.includes('free') ||
        t.includes('schedule') ||
        t.includes('ustaz') ||
        t.includes('تسجيل')
      ) {
        const text =
          lang === 'en'
            ? `Enrollment at Al-Falah Center:\n• Start with a Free Trial Class (0 ETB) before picking a monthly plan (1,200 – 1,500 ETB/mo).\n• Choose your own time & Ustaz (switch anytime if needed).\n• Phone / WhatsApp / IMO: ${whatsapp}\n• Telegram: @alfelahacadamy`
            : lang === 'ar'
              ? `التسجيل في مركز الفلاح:\n• ابدأ بحصة تجريبية مجانية (0 بر) قبل الاشتراك الشهري (1,200 – 1,500 بر/شهرياً).\n• اختر الوقت والأستاذ الذي يناسبك مع إمكانية التغيير.\n• هاتف / واتساب: ${whatsapp}`
              : `በአል-ፈላህ ማዕከል ለመመዝገብ፦\n• መጀመሪያ ነፃ የሙከራ ክላስ (0 ብር) በድረ-ገጹ መመዝገብ ይችላሉ።\n• ወርሃዊ ክፍያ (1,200 – 1,500 ብር/ወር)፤ በመረጡት ሰዓትና ኡስታዝ ይማራሉ (ካልተመችዎት መቀየር ይቻላል)።\n• ስልክ / ዋትስአፕ / ኢሞ፦ ${whatsapp}\n• ቴሌግራም፦ ${telegramUrl}`;
        return {
          text,
          spokenText:
            lang === 'en'
              ? `You can book a free trial class on our registration form. Choose your schedule and Ustaz anytime, or contact us on WhatsApp at ${whatsapp}.`
              : `በአል-ፈላህ ማዕከል ነፃ የሙከራ ክላስ በመመዝገብ መጀመር ይችላሉ። በመረጡት ሰዓትና ኡስታዝ ይማራሉ፤ ካልተመችዎትም መቀየር ይችላሉ። ለበለጠ መረጃ በ${whatsapp} ወይም በምዝገባ ቅጹ ይጠቀሙ።`,
          route: '/#register',
          actionLabel: lang === 'en' ? 'Open Registration' : lang === 'ar' ? 'فتح التسجيل' : 'ወደ ምዝገባ ሂድ',
        };
      }

      if (
        t === 'ስለ ማዕከሉ' ||
        t === 'about center' ||
        t.includes('ስለ ማዕከሉ') ||
        t.includes('አል-ፈላህ') ||
        t.includes('ማእከሉ')
      ) {
        const text =
          lang === 'en'
            ? `Al-Falah Quran Center & Studio offers:\n• In-person & live 1-on-1/group online Quran, Tajwid, Nooraniya & Fiqh classes\n• Your choice of schedule & certified Ustaz (flexible switching anytime)\n• Tools: 604-page Quran AI Coach (/quran), 17 Nooraniya Lessons (/nooraniya), Safinat Kitab & Audio (/kitab), Morning/Evening Adhkar (/adhkar)\n• Friday Night 3:30 Live Tajweed Broadcast (/live)\n• Contact: ${phone} | ${email}`
            : lang === 'ar'
              ? `مركز وأستوديو الفلاح للقرآن الكريم:\n• تعليم حضوري وعبر الإنترنت 1-ل-1 في الوقت والأستاذ الذي تختاره مع حرية التغيير.\n• المنصة تشمل: القرآن للمعلمين والطلاب بالذكاء الاصطناعي، القاعدة النورانية (17 درساً)، سفينة النجاة بالصوت، والأذكار.\n• بث مباشر كل ليلة جمعة 3:30 للتجويد والمسابقات.\n• للتواصل: ${phone}`
              : `አል-ፈላህ የቁርዓን ማዕከል እና ስቱዲዮ፦\n• በአካል እና በኦንላይን 1-ለ-1 ወይም በቡድን ትምህርት — በመረጡት ሰዓትና ኡስታዝ (ካልተመችዎት ሰዓቱንም ሆነ ኡስታዙን መቀየር ይችላሉ)።\n• በመድረኩ ያሉ መሳሪያዎች፦ ቁርዓን ለሁሉም (604 ገጽ + AI አራሚ)፣ ቃኢዳቱ ኑራንያ (17 ትምህርቶች)፣ ሰፊነቱን-ነጃት ኪታብ እና የዕለት አዝካር።\n• ዘወትር ጁምዓ ምሽት 3:30 ቀጥታ የተጅዊድ ስርጭት፣ ጥያቄና መልስ እና ውድድር።\n• ኮርሶች፦ ${activeCourseList}\n• ስልክ/ዋትስአፕ፦ ${phone}`;
        return {
          text,
          spokenText:
            lang === 'en'
              ? 'Al-Falah Quran Center and Studio offers in-person and online Quran, Tajweed, Nooraniya, and Safinat classes with flexible schedule and Ustaz choice, plus live Friday night Tajweed broadcasts.'
              : 'አል-ፈላህ የቁርዓን ማዕከል እና ስቱዲዮ በአካል እና በኦንላይን በመረጡት ሰዓትና ኡስታዝ ቁርዓን፣ ተጅዊድ፣ ኑራኒያ እና ኪታብ ያስተምራል። ዘወትር ጁምዓ ምሽት 3 ሰዓት ተኩል ቀጥታ የተጅዊድ ስርጭት አለን።',
          route: '/#courses',
          actionLabel: lang === 'en' ? 'View Courses' : lang === 'ar' ? 'عرض البرامج' : 'ኮርሶችን እይ',
        };
      }

      if (
        t.includes('ኑራንያ') ||
        t.includes('ኑራኒያ') ||
        t.includes('nooraniya') ||
        t.includes('ፊደል') ||
        t.includes('النورانية')
      ) {
        const text =
          lang === 'en'
            ? 'Al-Qaida Al-Nooraniya (/nooraniya) includes all 17 color-coded lessons, single & 3x–20x teacher repeat, direct/spelling modes, and live AI pronunciation checking.'
            : 'ቃኢዳቱ ኑራንያ (/nooraniya) 17ቱንም የፊደልና የተጅዊድ ትምህርቶች በቀለም፣ በ1x ወይም 3x–20x የመምህር ድምፅ መደጋገም እና ሲቀሩ በAI ማይክ እርማት ይዟል።';
        return {
          text,
          spokenText:
            lang === 'en'
              ? 'Nooraniya has 17 lessons with repeat audio and AI pronunciation checks.'
              : 'ቃኢዳቱ ኑራንያ 17 ትምህርቶች ከመደጋገም ድምፅ እና AI እርማት ጋር አለው።',
          route: '/nooraniya',
          actionLabel: lang === 'en' ? 'Open Nooraniya' : 'ኑራኒያን ክፈት',
        };
      }

      if (t.includes('ኪታብ') || t.includes('ሰፊና') || t.includes('safinat') || t.includes('kitab') || t.includes('سفينة')) {
        const text =
          lang === 'en'
            ? 'Safinat al-Naja Digital Kitab (/kitab) provides all 10 chapters, Arabic Matn, Amharic phonetics & translation, 78-page PDF, 10 audio lessons by Ustaz Ahmed Umer, quiz, and Kitab AI Helper.'
            : 'የሰፊነቱን-ነጃት ዲጂታል ኪታብ (/kitab) 10 ምዕራፎችን ከአማርኛ ትርጉም፣ 78 ገጽ ሙሉ PDF፣ 10 የኡስታዝ አሕመድ ኡመር የድምፅ ትምህርቶች፣ ፈተና እና የኪታብ AI ረዳት ጋር ይሰጣል።';
        return {
          text,
          spokenText:
            lang === 'en'
              ? 'Safinat Kitab includes 10 chapters, PDF, audio lessons, and quizzes.'
              : 'ሰፊነቱን-ነጃት ኪታብ 10 ምዕራፎችን ከድምፅ ትምህርትና PDF ጋር ይዟል።',
          route: '/kitab',
          actionLabel: lang === 'en' ? 'Open Kitab' : 'ኪታቡን ክፈት',
        };
      }

      if (t.includes('አዝካር') || t.includes('adhkar') || t.includes('azkar') || t.includes('ሶባህ') || t.includes('أذكار')) {
        const text =
          lang === 'en'
            ? 'Daily Adhkar (/adhkar) gives morning and evening remembrances with Arabic Tashkeel, Amharic/English phonetics, audio playback, tap counter, and daily scheduled voice reminders.'
            : 'አዝካሩ ሶባህ ወል መሳእ (/adhkar) የጠዋትና የማታ አዝካሮችን ከድምፅ ንባብ፣ ከተስቢሕ መቁጠሪያ እና ከዕለታዊ የሰዓት ማስታወሻ ጋር ያቀርባል።';
        return {
          text,
          spokenText:
            lang === 'en'
              ? 'Daily Adhkar has morning and evening recitations, audio, and reminders.'
              : 'የጠዋትና የማታ አዝካር ከድምፅ ንባብ እና ከማስታወሻ ጋር ይገኛል።',
          route: '/adhkar',
          actionLabel: lang === 'en' ? 'Open Adhkar' : 'አዝካርን ክፈት',
        };
      }

      if (t.includes('ጁምዓ') || t.includes('ቀጥታ') || t.includes('ላይቭ') || t.includes('live') || t.includes('بث')) {
        const text =
          lang === 'en'
            ? 'Al-Falah Studio broadcasts live every Friday night at 3:30 LT (/live) with Tajweed lessons, live Q&A, competitions, and tests.'
            : 'ዘወትር ጁምዓ ምሽት 3:30 ላይ በአል-ፈላህ ስቱዲዮ (/live) ቀጥታ የተጅዊድ ትምህርት፣ ጥያቄና መልስ፣ ውድድር እና ፈተና ይቀርባል።';
        return {
          text,
          spokenText:
            lang === 'en'
              ? 'Live Tajweed studio streams every Friday night at 3:30.'
              : 'ዘወትር ጁምዓ ምሽት 3:30 ቀጥታ የተጅዊድ ስርጭት አለን።',
          route: '/live',
          actionLabel: lang === 'en' ? 'Watch Live' : 'ቀጥታ ስርጭት ክፈት',
        };
      }

      if (
        t.includes('ክላስ') ||
        t.includes('ጎግል') ||
        t.includes('classroom') ||
        t.includes('google') ||
        t.includes('meet') ||
        t.includes('ሊንክ')
      ) {
        const text =
          lang === 'en'
            ? 'Google Classroom & Live Teaching Rooms (/classroom) are open directly without Google login! Just enter your name and join your Ustaz or open Classroom links.'
            : 'ጎግል ክላስ ሩም እና የቀጥታ መማሪያ ክፍሎች (/classroom) ያለ ምንም ሎጊን ለተማሪዎችና ለኡስታዞች ክፍት ናቸው። ስምዎን ብቻ በመጻፍ በቀጥታ መግባት ይችላሉ!';
        return {
          text,
          spokenText:
            lang === 'en'
              ? 'Open Classroom directly with just your name, no login needed.'
              : 'ስምዎን ብቻ በመጻፍ ያለ ሎጊን ክላስ ሩም መግባት ይችላሉ።',
          route: '/classroom',
          actionLabel: lang === 'en' ? 'Open Classroom' : 'ክላስ ሩም ክፈት',
        };
      }

      if (
        t.includes('ቁርአን') ||
        t.includes('ቁርዓን') ||
        t.includes('ተጅዊድ') ||
        t.includes('አስጠኝ') ||
        t.includes('አስጠኚ') ||
        t.includes('quran') ||
        t.includes('tajwid') ||
        t.includes('tajweed')
      ) {
        const text =
          lang === 'en'
            ? 'Quran for All (/quran) features 604 color-coded Mushaf pages, 10 Qaris with 7x+ repeat, and a live AI Recitation Tutor that gently corrects Tajweed and skipped ayahs.'
            : 'ቁርዓን ለሁሉም (/quran) 604 ከለር የተቀባ ሙስሐፍ፣ 10 ታዋቂ ቃሪኦች (7x+ መደጋገም) እና በፍቅር ስህተትን የሚያርም AI አስጠኝ ይዟል።';
        return {
          text,
          spokenText:
            lang === 'en'
              ? 'Quran for All has 604 Mushaf pages, 10 Qaris, and a live AI tutor.'
              : 'ቁርዓን ለሁሉም 604 ገጽ ሙስሐፍ፣ 10 ቃሪኦች እና AI አስጠኚ ይዟል።',
          route: '/quran',
          actionLabel: lang === 'en' ? 'Open Quran Tutor' : 'ቁርዓን አስጠኝ ክፈት',
        };
      }

      if (
        t.includes('ኦፍላይን') ||
        t.includes('offline') ||
        t.includes('ያለ ኢንተርኔት') ||
        t.includes('ኢንተርኔት')
      ) {
        const text =
          lang === 'en'
            ? 'Al-Falah supports offline PWA mode: once opened, pages and saved data remain available offline and sync automatically when internet returns.'
            : 'አል-ፈላህ ኦፍላይን (PWA) ድጋፍ አለው፤ አንዴ ከተከፈተ በኋላ ያለ ኢንተርኔት መጠቀም ይችላሉ፤ ኢንተርኔት ሲመለስም በራሱ ያመሳስላል።';
        return {
          text,
          spokenText:
            lang === 'en'
              ? 'The app works offline and syncs automatically when back online.'
              : 'መድረኩ ያለ ኢንተርኔት ይሰራል፤ ኢንተርኔት ሲመለስ በራሱ ያመሳስላል።',
        };
      }

      if (
        t.includes('ስልክ') ||
        t.includes('ስልኩ') ||
        t.includes('ዋትስአፕ') ||
        t.includes('ኢሞ') ||
        t.includes('imo') ||
        t.includes('ጥሪ') ||
        t.includes('መደወል') ||
        t.includes('call') ||
        t.includes('ቴሌግራም') ||
        t.includes('አድራሻ') ||
        t.includes('contact') ||
        t.includes('phone') ||
        t.includes('whatsapp') ||
        t.includes('telegram')
      ) {
        const text =
          lang === 'en'
            ? `Direct Contact:\n• Phone / WhatsApp / IMO: ${phone}\n• You can also call staff directly from the website!\n• Telegram: ${telegramUrl}\n• Email: ${email}`
            : `የማዕከሉ ቀጥታ አድራሻ፦\n• ስልክ / ዋትስአፕ / ኢሞ፦ ${phone}\n• ከድረ-ገጹ በቀጥታ ወደ ስታፎች መደወልም ይችላሉ!\n• ቴሌግራም፦ ${telegramUrl}\n• ኢሜይል፦ ${email}`;
        return {
          text,
          spokenText:
            lang === 'en'
              ? `Contact us on phone, WhatsApp, or IMO at ${phone}, or call staff directly on the site.`
              : `በ${phone} በስልክ፣ በዋትስአፕ ወይም በኢሞ ያግኙን፤ በድረ-ገጹም በቀጥታ መደወል ይችላሉ።`,
        };
      }

      if (
        t === 'ሰላም' ||
        t.includes('አሰላሙ') ||
        t === 'hello' ||
        t === 'hi' ||
        t.includes('assalamu') ||
        t.includes('السلام')
      ) {
        const text =
          lang === 'en'
            ? `Wa Alaikum Assalam! How can I help you today? Ask about courses, schedules, live Classroom, Nooraniya, or Quran practice.`
            : `ወዓለይኩሙ-ስሰላም ወራሕመቱላህ! በምን ልርዳዎት? ስለ ማዕከሉ ኮርሶች፣ ስለ ምዝገባ፣ ስለ ቁርዓን አስጠኝ ወይም ስለ ጎግል ክላስ ሩም ይጠይቁኝ።`;
        return { text, spokenText: text };
      }

      if (
        t.includes('ቦታ') ||
        t.includes('የት') ||
        t.includes('አዲስ አበባ') ||
        t.includes('ኦንላይን') ||
        t.includes('በአካል') ||
        t.includes('location') ||
        t.includes('where') ||
        t.includes('online')
      ) {
        const text =
          lang === 'en'
            ? `Al-Falah Center teaches both in-person in Addis Ababa and live online 1-on-1 worldwide at your preferred time. Contact: ${phone}`
            : `አል-ፈላህ ማዕከል በአዲስ አበባ በአካልና ከየትኛውም ቦታ በኦንላይን 1-ለ-1 በመረጡት ሰዓት ያስተምራል። ስልክ/ዋትስአፕ፦ ${phone}`;
        return {
          text,
          spokenText: text,
          route: '/#register',
          actionLabel: lang === 'en' ? 'Register Now' : 'አሁን ይመዝገቡ',
        };
      }

      if (
        t.includes('ልጅ') ||
        t.includes('ህፃን') ||
        t.includes('ሴት') ||
        t.includes('እህት') ||
        t.includes('kid') ||
        t.includes('women') ||
        t.includes('female')
      ) {
        const text =
          lang === 'en'
            ? 'Yes! We offer dedicated 1-on-1 classes for children, youth, and sisters with certified male and female Ustazs at flexible schedules.'
            : 'አዎ! ለልጆች፣ ለወጣቶችና ለእህቶች በልምድ ያላቸው ወንድና ሴት ኡስታዞች በሚመችዎት ሰዓት 1-ለ-1 ትምህርት እንሰጣለን።';
        return {
          text,
          spokenText: text,
          route: '/#register',
          actionLabel: lang === 'en' ? 'Book Free Trial' : 'ነፃ ሙከራ ይያዙ',
        };
      }

      if (
        t.includes('እንዴት') ||
        t.includes('እገዛ') ||
        t.includes('help') ||
        t.includes('start') ||
        t.includes('ጀምር')
      ) {
        const text =
          lang === 'en'
            ? 'To start: 1) Try Quran (/quran), Nooraniya (/nooraniya), Kitab (/kitab), or Adhkar (/adhkar) free right now. 2) Tap Register (/#register) to book a free live trial class.'
            : 'ለመጀመር፦ 1) ቁርዓን (/quran)፣ ኑራንያ (/nooraniya)፣ ኪታብ (/kitab) ወይም አዝካር (/adhkar) በነፃ አሁኑኑ ይጠቀሙ። 2) የቀጥታ ነፃ ሙከራ ክላስ ለመያዝ ምዝገባ (/#register) ይጫኑ።';
        return {
          text,
          spokenText: text,
          route: '/#register',
          actionLabel: lang === 'en' ? 'Open Registration' : 'ወደ ምዝገባ ሂድ',
        };
      }

      if (
        t.includes('አስተማሪ') ||
        t.includes('መምህር') ||
        t.includes('teacher') ||
        t.includes('ኮርስ') ||
        t.includes('ትምህርት') ||
        t.includes('course')
      ) {
        const text =
          lang === 'en'
            ? `Al-Falah offers 1-on-1 & group classes with qualified male and female Ustazs (${activeCourseList}). You can choose your schedule & Ustaz and switch anytime.`
            : `በአል-ፈላህ ማዕከል ልምድ ያላቸው ወንድና ሴት ኡስታዞች ${activeCourseList} ያስተምራሉ። በመረጡት ሰዓትና ኡስታዝ መማርና ካልተመችዎትም መቀየር ይችላሉ።`;
        return {
          text,
          spokenText: text,
          route: '/#register',
          actionLabel: lang === 'en' ? 'Open Registration' : 'ወደ ምዝገባ ሂድ',
        };
      }

      return null;
    },
    [activeCourseList, email, lang, phone, telegramUrl, whatsapp]
  );

  // Welcome message when first opened
  useEffect(() => {
    if (!open || welcomedRef.current) return;
    welcomedRef.current = true;
    const welcomeText =
      lang === 'en'
        ? 'Assalamu Alaikum! Ask me anything or tap Speak — I know all about Al-Falah Quran Center, courses, live classes, and our developer.'
        : lang === 'ar'
          ? 'السلام عليكم! مرحباً بك في مساعد مركز الفلاح الصوتي. اختر موضوعاً أو اكتب سؤالك وسأجيبك بالصوت والنص.'
          : 'አሰላሙ ዓለይኩም! የአል-ፈላህ የቁርዓን ማዕከል ድምፅ ረዳት ነኝ። ስለ ማዕከሉ፣ ስለ ምዝገባ፣ ስለ ትምህርቶቹ ወይም ስለ ገንቢው ይጠይቁኝ — በድምፅና በጽሑፍ እመልስልዎታለሁ።';
    const msgId = 'welcome-bot';
    setMessages([{ id: msgId, sender: 'bot', text: welcomeText, spokenText: welcomeText }]);
  }, [lang, open]);

  const sendQuestion = useCallback(
    async (rawQ: string) => {
      const clean = rawQ.trim();
      if (!clean || busy) return;

      const userMsg: ChatMessage = {
        id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        sender: 'user',
        text: clean,
      };
      const nextHistory = [...messages, userMsg];
      setMessages(nextHistory);
      setInput('');

      const localHit = buildLocalReply(clean);
      if (localHit) {
        const botId = `b-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        setMessages((prev) => [...prev, { id: botId, sender: 'bot', ...localHit }]);
        if (voiceEnabled) {
          void speakText(localHit.spokenText || localHit.text, botId);
        }
        return;
      }

      setBusy(true);
      try {
        const assistantReq = apiFetch<{
          answer: string;
          spokenSummary?: string;
          route?: string;
          actionLabel?: string;
        }>('/api/public/center-assistant', {
          method: 'POST',
          body: JSON.stringify({
            question: clean,
            language: lang,
            history: nextHistory.slice(-4).map((m) => ({
              role: m.sender === 'user' ? 'user' : 'assistant',
              text: m.text,
            })),
          }),
        });
        const res = await Promise.race([
          assistantReq,
          new Promise<never>((_, reject) =>
            window.setTimeout(() => reject(new Error('ASSISTANT_TIMEOUT')), 4000)
          ),
        ]);
        const botId = `b-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const answerText = res.answer || '';
        const spokenText = res.spokenSummary || answerText;
        setMessages((prev) => [
          ...prev,
          {
            id: botId,
            sender: 'bot',
            text: answerText,
            spokenText,
            route: res.route,
            actionLabel: res.actionLabel,
          },
        ]);
        if (voiceEnabled && spokenText) {
          void speakText(spokenText, botId);
        }
      } catch {
        const fallback =
          lang === 'en'
            ? `Thank you for asking! Call or WhatsApp Al-Falah Center directly at ${whatsapp} or tap Register above for a free trial class.`
            : `ለጥያቄዎ እናመሰግናለን! ለቀጥታ መረጃ በስልክ ወይም በዋትስአፕ ${whatsapp} ያግኙን ወይም "ስለ ማዕከሉ" የሚለውን ይጫኑ።`;
        const botId = `b-err-${Date.now()}`;
        setMessages((prev) => [
          ...prev,
          { id: botId, sender: 'bot', text: fallback, spokenText: fallback },
        ]);
        if (voiceEnabled) {
          void speakText(fallback, botId);
        }
      } finally {
        setBusy(false);
      }
    },
    [buildLocalReply, busy, lang, messages, speakText, voiceEnabled, whatsapp]
  );

  const toggleVoiceInput = () => {
    if (listeningMic) {
      try {
        speechRecRef.current?.stop();
      } catch {
        // ignore
      }
      setListeningMic(false);
      return;
    }

    const Ctor = getSpeechRecCtor();
    if (!Ctor) {
      return;
    }
    stopSpeaking();
    try {
      const rec = new Ctor();
      rec.lang = lang === 'ar' ? 'ar-SA' : lang === 'en' ? 'en-US' : 'am-ET';
      rec.continuous = false;
      rec.interimResults = true;
      let latest = '';
      let silenceTimer: number | null = null;
      let submitted = false;
      const submitNow = () => {
        if (silenceTimer !== null) {
          window.clearTimeout(silenceTimer);
          silenceTimer = null;
        }
        if (submitted) return;
        const cleaned = latest.trim();
        if (cleaned.length >= 2) {
          submitted = true;
          try {
            rec.stop();
          } catch {
            // ignore
          }
          setListeningMic(false);
          void sendQuestion(cleaned);
        }
      };
      rec.onresult = (ev) => {
        let joined = '';
        for (let i = 0; i < ev.results.length; i++) {
          joined += ' ' + (ev.results[i][0]?.transcript ?? '');
        }
        latest = joined.trim();
        if (latest) {
          setInput(latest);
          if (silenceTimer !== null) window.clearTimeout(silenceTimer);
          silenceTimer = window.setTimeout(submitNow, 750);
        }
      };
      rec.onerror = () => {
        if (silenceTimer !== null) window.clearTimeout(silenceTimer);
        setListeningMic(false);
      };
      rec.onend = () => {
        if (silenceTimer !== null) window.clearTimeout(silenceTimer);
        setListeningMic(false);
        submitNow();
      };
      speechRecRef.current = rec;
      setListeningMic(true);
      rec.start();
    } catch {
      setListeningMic(false);
    }
  };

  const handleActionClick = (route: string) => {
    if (route.startsWith('/#')) {
      const targetId = route.slice(2);
      if (location.pathname !== '/') {
        navigate('/');
        window.setTimeout(() => {
          document.getElementById(targetId)?.scrollIntoView({ behavior: 'smooth' });
        }, 250);
      } else {
        document.getElementById(targetId)?.scrollIntoView({ behavior: 'smooth' });
      }
    } else {
      navigate(route);
    }
    setOpen(false);
  };

  if (isEmbed) return null;

  const speechSupported = Boolean(getSpeechRecCtor());
  const quickChips = [
    { q: 'ስለ ማዕከሉ', label: 'ስለ ማዕከሉ' },
    { q: 'ምዝገባ', label: 'ምዝገባ' },
    { q: 'ቃኢዳቱ ኑራንያ', label: 'ኑራንያ' },
    { q: 'ሰፊነቱን-ነጃት ኪታብ', label: 'ኪታብ' },
    { q: 'ገንቢውን አሳየኝ', label: 'ገንቢውን አሳየኝ' },
  ];

  return (
    <>
      {!open && (
        <button
          id="qf-bot-btn"
          type="button"
          onClick={() => setOpen(true)}
          aria-label="የቁርአን ማዕከል ድምፅ ረዳት ቦት"
          className={cn(
            'fixed end-4 z-50 inline-flex min-h-[46px] items-center gap-2 rounded-full bg-[#14532d] px-4 py-2.5 text-sm font-semibold text-white shadow-[0_8px_24px_rgba(0,0,0,0.22)] transition-transform hover:scale-[1.03] hover:bg-[#166534] active:scale-[0.98]',
            hasMobileBottomBar ? 'bottom-4 md:bottom-5' : 'bottom-5'
          )}
        >
          <Volume2 className="size-4 shrink-0 text-[#86EFAC]" />
          <span className="whitespace-nowrap">ረዳት ቦት</span>
        </button>
      )}

      {open && (
        <div
          id="qf-bot-box"
          role="dialog"
          aria-label="የቁርአን ማዕከል ረዳት"
          className={cn(
            'fixed end-3 start-3 z-50 flex max-h-[78vh] flex-col overflow-hidden rounded-2xl border border-slate-300 bg-white shadow-[0_14px_38px_rgba(0,0,0,0.26)] sm:start-auto sm:end-5 sm:w-[360px]',
            hasMobileBottomBar ? 'bottom-4 md:bottom-5' : 'bottom-4 md:bottom-5'
          )}
        >
          {/* Header */}
          <div
            id="qf-bot-header"
            className="flex items-center justify-between gap-2 bg-[#14532d] px-3.5 py-2.5 text-white"
          >
            <div className="flex min-w-0 items-center gap-2">
              <Bot className="size-4 shrink-0 text-[#86EFAC]" />
              <span className="truncate text-sm font-semibold">የቁርአን ማዕከል ረዳት</span>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  const next = !voiceEnabled;
                  setVoiceEnabled(next);
                  if (!next) stopSpeaking();
                }}
                title={voiceEnabled ? 'ድምጽ ዝጋ' : 'ድምጽ ክፈት'}
                aria-label={voiceEnabled ? 'Mute voice replies' : 'Enable voice replies'}
                className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg text-white/90 transition-colors hover:bg-white/15"
              >
                {voiceEnabled ? <Volume2 className="size-4 text-[#86EFAC]" /> : <VolumeX className="size-4 text-white/70" />}
              </button>
              <button
                id="qf-bot-close"
                type="button"
                onClick={() => {
                  stopSpeaking();
                  setOpen(false);
                }}
                aria-label="Close assistant"
                className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg text-lg text-white transition-colors hover:bg-white/15"
              >
                <X className="size-4" />
              </button>
            </div>
          </div>

          {/* Messages */}
          <div
            id="qf-bot-messages"
            ref={msgsRef}
            className="flex min-h-[220px] flex-1 flex-col gap-2.5 overflow-y-auto bg-slate-50 p-3 text-[13px]"
          >
            {messages.map((m) => {
              const isBot = m.sender === 'bot';
              const isPlayingThis = speakingMsgId === m.id;
              const isLoadingThis = loadingTtsId === m.id;
              return (
                <div
                  key={m.id}
                  className={cn(
                    'flex max-w-[90%] flex-col gap-1.5 rounded-xl px-3 py-2.5 leading-relaxed whitespace-pre-line',
                    isBot
                      ? 'self-start bg-[#dcfce7] text-[#052e16]'
                      : 'self-end bg-[#14532d] text-white'
                  )}
                >
                  <div>{m.text}</div>

                  {isBot && (
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          if (isPlayingThis || isLoadingThis) {
                            stopSpeaking();
                          } else {
                            void speakText(m.spokenText || m.text, m.id, true);
                          }
                        }}
                        className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-white/85 px-2.5 py-1 text-[11px] font-semibold text-[#14532d] shadow-2xs transition-colors hover:bg-white"
                      >
                        {isLoadingThis ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : isPlayingThis ? (
                          <Square className="size-3 fill-current text-rose-600" />
                        ) : (
                          <Volume2 className="size-3.5" />
                        )}
                        <span>{isPlayingThis ? 'አቁም' : 'በድምፅ ስማ'}</span>
                      </button>

                      {m.route && (
                        <button
                          type="button"
                          onClick={() => handleActionClick(m.route!)}
                          className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-[#14532d] px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-[#166534]"
                        >
                          <span>{m.actionLabel || 'ክፈት'}</span>
                          <ArrowRight className="size-3 rtl:rotate-180" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            {busy && (
              <div className="inline-flex max-w-[80%] items-center gap-2 self-start rounded-xl bg-[#dcfce7] px-3 py-2 text-xs text-[#052e16]">
                <Loader2 className="size-3.5 animate-spin" />
                <span>መልስ በማዘጋጀት ላይ…</span>
              </div>
            )}
          </div>

          {/* Quick Topic Buttons */}
          <div
            id="qf-bot-quick"
            className="flex items-center gap-1.5 overflow-x-auto border-t border-slate-200 bg-white px-3 py-2 no-scrollbar"
          >
            {quickChips.map((chip) => (
              <button
                key={chip.q}
                type="button"
                disabled={busy}
                onClick={() => void sendQuestion(chip.q)}
                className="min-h-[34px] shrink-0 whitespace-nowrap rounded-lg border border-slate-300 bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-900 transition-colors hover:border-[#14532d] hover:bg-[#dcfce7]"
              >
                {chip.label}
              </button>
            ))}
          </div>

          {/* Composer + Voice Input */}
          <form
            id="qf-bot-form"
            onSubmit={(e) => {
              e.preventDefault();
              void sendQuestion(input);
            }}
            className="flex items-center border-t border-slate-200 bg-white"
          >
            {speechSupported && (
              <button
                type="button"
                onClick={toggleVoiceInput}
                disabled={busy}
                aria-label={listeningMic ? 'Stop voice input' : 'Ask by voice'}
                title={listeningMic ? 'ማይክ አቁም' : 'በድምፅ ይጠይቁ'}
                className={cn(
                  'inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center transition-colors',
                  listeningMic
                    ? 'bg-rose-600 text-white'
                    : 'text-[#14532d] hover:bg-slate-100'
                )}
              >
                {listeningMic ? <MicOff className="size-4" /> : <Mic className="size-4" />}
              </button>
            )}
            <input
              id="qf-bot-input"
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={listeningMic ? 'እየሰማሁ ነው… ይናገሩ' : 'ጥያቄዎን ይጻፉ ወይም በድምፅ ይጠይቁ…'}
              className="min-h-[44px] flex-1 border-none bg-transparent px-3 text-base text-slate-900 outline-none placeholder:text-slate-500 sm:text-sm"
            />
            <button
              id="qf-bot-send"
              type="submit"
              disabled={busy || !input.trim()}
              className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 bg-[#14532d] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#166534] disabled:opacity-50"
            >
              <Send className="size-3.5" />
              <span>ላክ</span>
            </button>
          </form>
        </div>
      )}
    </>
  );
}
