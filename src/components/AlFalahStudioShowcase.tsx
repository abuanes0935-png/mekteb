import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, CalendarClock, Loader2, Radio, Square, Volume2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useI18n } from '../lib/i18n.tsx';
import { speakBrowserFallback } from '../lib/quranUtils.ts';

const STUDIO_COPY = {
  am: {
    eyebrow: 'አል-ፈላህ ስቱዲዮ · የቁርዓን ማዕከል እና አካዳሚ',
    title: 'ቁርዓንን ባሉበት ሆነው ይማሩ — በአካል እና በኦንላይን',
    greetingLead:
      'አሰላም አለይኩም ወራህመቱላሂ ወበረካቱሁ። ይህ አል-ፈላህ ስቱዲዮ የቁርዓን ማዕከል እና አካዳሚ ነው። ቁርዓን ባለበት ሆኖ ለመማር አል-ፈላህ ስቱዲዮን ምርጫዎ ያድርጉ።',
    promises: [
      {
        num: '01',
        title: 'በአካል እና በኦንላይን',
        desc: 'በማዕከሉ በአካል ወይም ከየትኛውም ቦታ በኦንላይን ቀጥታ ትምህርት መከታተል ይችላሉ።',
      },
      {
        num: '02',
        title: 'በመረጡት ሰዓት እና በሚመቾት አስተማሪ',
        desc: 'ለእርስዎ እና ለቤተሰብዎ በሚመች ሰዓትና በሚመርጡት ብቁ አስተማሪ ይማራሉ።',
      },
      {
        num: '03',
        title: 'ካልተመችዎት ሰዓቱን መቀየር ይቻላል',
        desc: 'የስራ ወይም የትምህርት ፕሮግራምዎ ሲለወጥ የክላስ ሰዓትዎን በቀላሉ መቀየር ይችላሉ።',
      },
      {
        num: '04',
        title: 'ካልተመችዎት ኡስታዙን መቀየር ይቻላል',
        desc: 'የትምህርት ስልቱ ካልተመችዎት ኡስታዝዎን የመቀየር ሙሉ አማራጭ አለዎት።',
      },
    ],
    listenPromo: 'የስቱዲዮውን ማስታወቂያ በድምፅ ያዳምጡ',
    stopPromo: 'ድምጹን አቁም',
    registerCta: 'ሰዓትና ኡስታዝ ይምረጡ / ይመዝገቡ',
    liveEyebrow: 'ዘወትር ጁምዓ ምሽት 3:30 · ቀጥታ ስርጭት',
    liveTitle: 'አል-ፈላህ ስቱዲዮ የተጅዊድ ቀጥታ ስርጭት',
    liveScheduleLabel: 'ሁልጊዜ ጁምዓ ምሽት 3:30 ይጠብቅዎታል',
    liveItems: [
      { num: '01', name: 'የተጅዊድ ትምህርቶች', note: 'ቀጥታ የመኻሪጅና የተጅዊድ ህጎች ስልጠና' },
      { num: '02', name: 'የተጅዊድ ጥያቄ እና መልስ', note: 'ከተመልካቾች ጋር ቀጥታ የጥያቄና መልስ መድረክ' },
      { num: '03', name: 'የተጅዊድ ውድድሮች', note: 'ሳምንታዊ አነቃቂ የንባብና የአነባበብ ውድድር' },
      { num: '04', name: 'የተጅዊድ ፈተናዎች', note: 'የተጅዊድ ችሎታ ማረጋገጫ ቀጥታ ፈተና' },
    ],
    motto: 'አል-ፈላህ ሁሌም ለእውቀት እና ለለውጥ — አል-ፈላህ ስቱዲዮን ብቸኛ ምርጫዎ ያድርጉ።',
    watchLiveCta: 'የቀጥታ ስርጭት ክፍሉን ይክፈቱ',
    spokenText:
      'አሰላም አለይኩም ወራህመቱላሂ ወበረካቱሁ። ይህ አል-ፈላህ ስቱዲዮ የቁርዓን ማዕከል እና አካዳሚ ነው። በአካል እና በኦንላይን በመረጡት ሰዓት በሚመችዎት ኡስታዝ፣ ካልተመችዎት ሰዓቱን እና ኡስታዙን መቀየር ይቻላል። ዘወትር ጁምዓ ምሽት 3:30 የተጅዊድ ትምህርቶች፣ ጥያቄ እና መልስ፣ ውድድሮች እና ፈተናዎች ይጠብቅዎታል።',
  },
  ar: {
    eyebrow: 'أستوديو الفلاح · مركز وأكاديمية القرآن الكريم',
    title: 'تعلّم القرآن أينما كنت — حضورياً وعبر الإنترنت',
    greetingLead:
      'السلام عليكم ورحمة الله وبركاته. هذا أستوديو الفلاح مركز وأكاديمية القرآن الكريم. لتعلّم القرآن الكريم من مكانك اجعل أستوديو الفلاح خيارك الأول.',
    promises: [
      {
        num: '01',
        title: 'تعليم حضوري وعبر الإنترنت',
        desc: 'التحق بحلقات القرآن والتجويد داخل المركز أو عن بُعد من أي مكان.',
      },
      {
        num: '02',
        title: 'في الوقت والأستاذ الذي تختاره',
        desc: 'اختر التوقيت المناسب لجدولك والمعلم المجاز الذي ترتاح لتعليمه.',
      },
      {
        num: '03',
        title: 'مرونة تغيير الوقت متى احتجت',
        desc: 'يمكنك تعديل موعد الحصة بسهولة إذا تغير جدول عملك أو دراستك.',
      },
      {
        num: '04',
        title: 'حرية تغيير الأستاذ في أي وقت',
        desc: 'إذا لم يناسبك أسلوب الشرح يمكنك طلب تغيير الأستاذ بكل يسر.',
      },
    ],
    listenPromo: 'استمع إلى رسالة أستوديو الفلاح الصوتية',
    stopPromo: 'إيقاف الصوت',
    registerCta: 'اختر الموعد والأستاذ وسجّل الآن',
    liveEyebrow: 'كل ليلة جمعة الساعة 3:30 · بث مباشر',
    liveTitle: 'البث المباشر لأستوديو الفلاح للتجويد',
    liveScheduleLabel: 'برامج أسبوعية ثابتة كل ليلة جمعة 3:30',
    liveItems: [
      { num: '01', name: 'دروس التجويد التطبيقية', note: 'شرح المخارج والصفات وأحكام التلاوة' },
      { num: '02', name: 'أسئلة وأجوبة في التجويد', note: 'تفاعل مباشر والإجابة عن استفسارات الطلاب' },
      { num: '03', name: 'مسابقات التجويد الأسبوعية', note: 'منافسات محفزة لإتقان التلاوة' },
      { num: '04', name: 'اختبارات التجويد المباشرة', note: 'تقييم دوري ومباشر لمستوى القراءة' },
    ],
    motto: 'الفلاح دائماً للعلم والتغيير — اجعل أستوديو الفلاح خيارك الأول.',
    watchLiveCta: 'افتح غرفة البث المباشر',
    spokenText:
      'السلام عليكم ورحمة الله وبركاته. هذا أستوديو الفلاح مركز وأكاديمية القرآن الكريم. حضورياً وعبر الإنترنت في الوقت والأستاذ الذي تختاره مع إمكانية تغيير الوقت أو الأستاذ. تابعونا كل ليلة جمعة الساعة 3:30 في دروس ومسابقات واختبارات التجويد.',
  },
  en: {
    eyebrow: 'Al-Falah Studio · Quran Center & Academy',
    title: 'Learn the Quran From Anywhere — In-Person & Online',
    greetingLead:
      'Assalamu Alaikum Warahmatullahi Wabarakatuh. Welcome to Al-Falah Studio Quran Center and Academy. Make Al-Falah Studio your first choice to learn the Quran right from where you are.',
    promises: [
      {
        num: '01',
        title: 'In-Person & Online Classes',
        desc: 'Study face-to-face at the academy or attend live 1-on-1 online lessons from anywhere.',
      },
      {
        num: '02',
        title: 'Your Preferred Schedule & Ustaz',
        desc: 'Choose the exact daily class time and certified Ustaz that fit you best.',
      },
      {
        num: '03',
        title: 'Switch Your Schedule Anytime',
        desc: 'Whenever your work or school hours shift, easily move to a more convenient time.',
      },
      {
        num: '04',
        title: 'Switch Your Ustaz Anytime',
        desc: 'Full flexibility to switch to another teacher if you prefer a different teaching style.',
      },
    ],
    listenPromo: 'Listen to Studio Broadcast Intro',
    stopPromo: 'Stop Audio',
    registerCta: 'Choose Time & Ustaz · Register',
    liveEyebrow: 'Every Friday Night 3:30 LT · Live Studio',
    liveTitle: 'Al-Falah Studio Live Tajweed Broadcast',
    liveScheduleLabel: 'Live every Friday night at 3:30 LT (9:30 PM EAT)',
    liveItems: [
      { num: '01', name: 'Live Tajweed Lessons', note: 'Practical Makharij and recitation rules training' },
      { num: '02', name: 'Tajweed Q & A Session', note: 'Direct answers to listener and student questions' },
      { num: '03', name: 'Tajweed Competitions', note: 'Weekly live recitation challenges and encouragement' },
      { num: '04', name: 'Live Tajweed Exams', note: 'Real-time recitation proficiency assessments' },
    ],
    motto: 'Al-Falah — always for knowledge and lasting growth. Make Al-Falah Studio your choice.',
    watchLiveCta: 'Open Live Broadcast Room',
    spokenText:
      'Assalamu Alaikum Warahmatullahi Wabarakatuh. This is Al-Falah Studio Quran Center and Academy. Learn in-person or online on your chosen schedule with your preferred Ustaz, and switch time or Ustaz anytime. Join our live studio broadcast every Friday night at 3:30.',
  },
} as const;

export function AlFalahStudioShowcase({
  compact = false,
  onSelectRegister,
}: {
  compact?: boolean;
  onSelectRegister?: () => void;
}) {
  const { lang } = useI18n();
  const copy = STUDIO_COPY[lang] ?? STUDIO_COPY.am;

  const [audioBusy, setAudioBusy] = useState(false);
  const [audioPlaying, setAudioPlaying] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(
    typeof Audio !== 'undefined' ? new Audio() : null
  );
  const clipUrlRef = useRef<Map<string, string>>(new Map());
  const seqRef = useRef(0);

  const stopAudio = useCallback(() => {
    seqRef.current += 1;
    setAudioPlaying(false);
    setAudioBusy(false);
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
    const cache = clipUrlRef.current;
    return () => {
      stopAudio();
      for (const u of cache.values()) {
        if (u.startsWith('blob:')) URL.revokeObjectURL(u);
      }
      cache.clear();
    };
  }, [stopAudio]);

  const handleTogglePromoAudio = useCallback(async () => {
    if (audioPlaying) {
      stopAudio();
      return;
    }
    stopAudio();
    const mySeq = seqRef.current;
    const activeLang = lang;
    const audio = audioRef.current ?? new Audio();
    audioRef.current = audio;

    // Unlock audio element synchronously on click
    try {
      audio.muted = false;
      audio.volume = 1;
    } catch {
      // ignore
    }

    const cached = clipUrlRef.current.get(activeLang);
    if (cached) {
      audio.src = cached;
      audio.onended = () => {
        if (seqRef.current === mySeq) setAudioPlaying(false);
      };
      audio.onerror = () => {
        if (seqRef.current === mySeq) {
          setAudioPlaying(false);
          speakBrowserFallback(copy.spokenText, activeLang);
        }
      };
      setAudioPlaying(true);
      await audio.play().catch(() => {
        if (seqRef.current === mySeq) {
          setAudioPlaying(false);
          speakBrowserFallback(copy.spokenText, activeLang);
        }
      });
      return;
    }

    setAudioBusy(true);
    try {
      const resp = await fetch(
        `/api/quran/coach-clip?kind=studio_promo&lang=${encodeURIComponent(activeLang)}&voice=Charon`
      );
      if (seqRef.current !== mySeq) return;
      if (resp.ok) {
        const blob = await resp.blob();
        if (blob.size > 60) {
          const url = URL.createObjectURL(blob);
          clipUrlRef.current.set(activeLang, url);
          setAudioBusy(false);
          setAudioPlaying(true);
          audio.src = url;
          audio.onended = () => {
            if (seqRef.current === mySeq) setAudioPlaying(false);
          };
          audio.onerror = () => {
            if (seqRef.current === mySeq) setAudioPlaying(false);
          };
          await audio.play().catch(() => {
            if (seqRef.current === mySeq) {
              setAudioPlaying(false);
              speakBrowserFallback(copy.spokenText, activeLang);
            }
          });
          return;
        }
      }
    } catch {
      // fallback below
    } finally {
      if (seqRef.current === mySeq) setAudioBusy(false);
    }

    if (seqRef.current === mySeq) {
      setAudioPlaying(true);
      speakBrowserFallback(copy.spokenText, activeLang, () => {
        if (seqRef.current === mySeq) setAudioPlaying(false);
      });
    }
  }, [audioPlaying, copy.spokenText, lang, stopAudio]);

  return (
    <section
      id="studio"
      className="grid items-stretch gap-6 lg:grid-cols-[1.15fr_0.85fr]"
    >
      {/* Left: Bright White Luxury Academy Guarantee Card */}
      <div className="luxury-card relative flex flex-col justify-between overflow-hidden rounded-2xl p-6 md:p-8">
        <span aria-hidden className="pointer-events-none absolute top-0 left-0 h-10 w-10 rounded-tl-2xl border-t-2 border-l-2 border-[#C89B26]/50" />
        <span aria-hidden className="pointer-events-none absolute bottom-0 right-0 h-10 w-10 rounded-br-2xl border-b-2 border-r-2 border-[#C89B26]/35" />

        <div>
          <p className="text-xs font-semibold tracking-wide text-[#9A6D08]">{copy.eyebrow}</p>
          <h2 className="mt-1.5 font-display text-2xl font-semibold text-[#0F1D36] sm:text-3xl [text-wrap:balance]">
            {copy.title}
          </h2>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-[#3A4B6C]">
            {copy.greetingLead}
          </p>

          <ul className="mt-6 divide-y divide-[#C89B26]/18 border-y border-[#C89B26]/22">
            {copy.promises.map((item) => (
              <li
                key={item.num}
                className={`flex items-baseline gap-3.5 ${compact ? 'py-2.5' : 'py-3.5'}`}
              >
                <span className="shrink-0 font-mono text-xs font-bold tabular-nums text-[#9A6D08]">
                  {item.num}
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[#0F1D36]">{item.title}</p>
                  {!compact && (
                    <p className="mt-0.5 text-xs leading-relaxed text-[#3A4B6C]">
                      {item.desc}
                    </p>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => void handleTogglePromoAudio()}
            className="inline-flex h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-xl border border-[#0284C7]/35 bg-white px-4 text-xs font-semibold text-[#0F1D36] transition-colors hover:border-[#0284C7]/70 hover:bg-[#E0F2FE]/65 hover:text-[#0369A1]"
          >
            {audioBusy ? (
              <Loader2 className="size-3.5 animate-spin text-[#0284C7]" />
            ) : audioPlaying ? (
              <Square className="size-3.5 text-rose-600" />
            ) : (
              <Volume2 className="size-3.5 text-[#0284C7]" />
            )}
            <span>{audioPlaying ? copy.stopPromo : copy.listenPromo}</span>
          </button>

          {onSelectRegister ? (
            <a
              href="#register"
              onClick={onSelectRegister}
              className="inline-flex h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-xl bg-[#0284C7] px-4 text-xs font-semibold text-white shadow-soft transition-colors hover:bg-[#0369A1]"
            >
              <span>{copy.registerCta}</span>
              <ArrowRight className="size-3.5 rtl:rotate-180" />
            </a>
          ) : (
            <Link
              to="/#register"
              className="inline-flex h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-xl bg-[#0284C7] px-4 text-xs font-semibold text-white shadow-soft transition-colors hover:bg-[#0369A1]"
            >
              <span>{copy.registerCta}</span>
              <ArrowRight className="size-3.5 rtl:rotate-180" />
            </Link>
          )}
        </div>
      </div>

      {/* Right: Friday Night 3:30 Studio Live Broadcast Schedule */}
      <div className="relative flex flex-col justify-between overflow-hidden rounded-2xl border border-[#F0CE68]/45 bg-hero p-6 text-white shadow-lift md:p-8">
        <span aria-hidden className="pointer-events-none absolute top-0 right-0 h-12 w-12 rounded-tr-2xl border-t-2 border-r-2 border-[#F0CE68]/55" />
        <div>
          <p className="flex items-center gap-2 text-xs font-semibold tracking-wide text-[#F6D77B]">
            <Radio className="size-3.5 shrink-0 text-[#F6D77B]" />
            <span>{copy.liveEyebrow}</span>
          </p>
          <h3 className="mt-1.5 font-display text-2xl font-semibold text-white [text-wrap:balance]">
            {copy.liveTitle}
          </h3>
          <p className="mt-1.5 flex items-center gap-1.5 text-xs font-medium text-[#EAF0FA] tabular-nums">
            <CalendarClock className="size-3.5 shrink-0 text-[#F6D77B]" />
            <span>{copy.liveScheduleLabel}</span>
          </p>

          <ul className="mt-6 divide-y divide-[#F0CE68]/20 border-y border-[#F0CE68]/25">
            {copy.liveItems.map((prog) => (
              <li
                key={prog.num}
                className={`flex items-baseline gap-3.5 ${compact ? 'py-2.5' : 'py-3.5'}`}
              >
                <span className="shrink-0 font-mono text-xs font-bold tabular-nums text-[#F6D77B]">
                  {prog.num}
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-white">{prog.name}</p>
                  {!compact && (
                    <p className="mt-0.5 text-xs leading-relaxed text-[#EAF0FA]">{prog.note}</p>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>

        <div className="mt-6 space-y-4">
          <p className="text-xs leading-relaxed text-[#EAF0FA]">{copy.motto}</p>
          {!compact && (
            <Link
              to="/live"
              className="inline-flex h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-xl bg-[#0284C7] px-4 text-xs font-semibold text-white shadow-soft transition-colors hover:bg-[#0369A1]"
            >
              <Radio className="size-3.5 text-white" />
              <span>{copy.watchLiveCta}</span>
              <ArrowRight className="size-3.5 rtl:rotate-180" />
            </Link>
          )}
        </div>
      </div>
    </section>
  );
}
