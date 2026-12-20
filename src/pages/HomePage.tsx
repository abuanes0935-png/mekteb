import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Banknote,
  BookOpen,
  Calendar,
  Check,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileText,
  GraduationCap,
  Headphones,
  Mail,
  MapPin,
  Menu,
  MessageSquare,
  Phone,
  PhoneCall,
  Play,
  Radio,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Star,
  Sun,
  UserPlus,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { AlFalahStudioShowcase } from '../components/AlFalahStudioShowcase.tsx';
import { PublicLivePlayer } from '../components/PublicLivePlayer.tsx';
import { PublicRegisterForm } from '../components/PublicRegisterForm.tsx';
import { PublicRegistrationLookup } from '../components/PublicRegistrationLookup.tsx';
import { PWAInstallButton, PushAlertsButton } from '../components/PWAControls.tsx';
import {
  EmailBrandIcon,
  ImoBrandIcon,
  PhoneBrandIcon,
  TelegramBrandIcon,
  TikTokBrandIcon,
  WhatsAppBrandIcon,
} from '../components/SocialBrandIcons.tsx';
import { Button, Field, Input, LanguageSwitch, Modal, Select, Textarea } from '../components/ui.tsx';
import { WebStaffCallModal } from '../components/WebStaffCallModal.tsx';
import { SAFINAT_CHAPTERS } from '../data/safinatChapters.ts';
import { apiFetch, useToast } from '../lib/api.tsx';
import {
  CENTER_LOGO_URL,
  HERO_SHOWCASE_IMAGE,
  WHATSAPP_CARD_IMAGE,
  extractVideoEmbedInfo,
  resolveCenterImage,
} from '../lib/centerAssets.ts';
import { useI18n } from '../lib/i18n.tsx';
import { usePageSeo } from '../lib/seo.ts';
import type { BlogPost, CenterMediaItem, PublicSiteBundle } from '../shared/types.ts';

export function HomePage() {
  const { t, lang } = useI18n();
  const toast = useToast();
  const [regTab, setRegTab] = useState<'register' | 'status'>('register');
  const [lookupSeed, setLookupSeed] = useState<{ code: string; phone: string }>({
    code: '',
    phone: '',
  });

  const [bundle, setBundle] = useState<PublicSiteBundle | null>(null);
  const [mediaFilter, setMediaFilter] = useState<'all' | 'photo' | 'video'>('all');
  const [activePost, setActivePost] = useState<BlogPost | null>(null);
  const [activeMedia, setActiveMedia] = useState<CenterMediaItem | null>(null);
  const [playingMediaId, setPlayingMediaId] = useState<string | null>(null);
  const [previewChapterId, setPreviewChapterId] = useState<string>(SAFINAT_CHAPTERS[0].id);
  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);
  const [aiSeedPrompt, setAiSeedPrompt] = useState('');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [imoModalOpen, setImoModalOpen] = useState(false);
  const [imoCopied, setImoCopied] = useState(false);
  const [webCallModalOpen, setWebCallModalOpen] = useState(false);

  // Public comment form
  const [cmtName, setCmtName] = useState('');
  const [cmtRole, setCmtRole] = useState('');
  const [cmtRating, setCmtRating] = useState('5');
  const [cmtMessage, setCmtMessage] = useState('');
  const [cmtBusy, setCmtBusy] = useState(false);
  const [cmtError, setCmtError] = useState('');
  const [cmtSubmitted, setCmtSubmitted] = useState(false);

  useEffect(() => {
    let active = true;
    apiFetch<PublicSiteBundle>('/api/public/site-bundle')
      .then((d) => {
        if (active && d && Array.isArray(d.blogPosts)) {
          setBundle(d);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  async function handleCommentSubmit(e: React.FormEvent) {
    e.preventDefault();
    setCmtError('');
    if (cmtName.trim().length < 2 || cmtMessage.trim().length < 4) {
      setCmtError('Please enter your name and comment message.');
      return;
    }
    setCmtBusy(true);
    try {
      const json = await apiFetch<{ ok?: boolean; error?: string }>('/api/public/comments', {
        method: 'POST',
        body: JSON.stringify({
          author_name: cmtName.trim(),
          author_role_label: cmtRole.trim(),
          rating: Number(cmtRating) || 5,
          message: cmtMessage.trim(),
        }),
      });
      if (!json.ok) {
        throw new Error(json.error || 'Comment submission failed');
      }
      setCmtSubmitted(true);
      setCmtName('');
      setCmtRole('');
      setCmtMessage('');
    } catch (err) {
      setCmtError(err instanceof Error ? err.message : String(err));
    } finally {
      setCmtBusy(false);
    }
  }

  const profile = bundle?.centerProfile;
  const centerTitle =
    lang === 'ar'
      ? t('appName')
      : profile
      ? lang === 'am'
        ? profile.name_am
        : profile.name_en
      : t('appName');
  const centerTagline =
    lang === 'ar'
      ? t('appTagline')
      : profile
      ? lang === 'am'
        ? profile.tagline_am
        : profile.tagline_en
      : t('appTagline');
  const centerAbout =
    lang === 'ar'
      ? 'يقدّم مركز الفلاح للقرآن الكريم والعلوم الإسلامية تعليماً متقناً في تحفيظ القرآن الكريم والتجويد وكتاب سفينة النجاة بإشراف أساتذة مجازين ومتابعة أسبوعية مستمرة للطلاب في إثيوبيا وخارجها.'
      : profile
      ? lang === 'am'
        ? profile.about_am
        : profile.about_en
      : t('studentPortalOnlyDesc');

  const rawPhone = (profile?.phone ?? '').trim();
  const contactPhoneDisplay =
    !rawPhone || rawPhone === '+251 911 200 101' || rawPhone === '+271971307180'
      ? '0971307180'
      : rawPhone;
  const contactPhoneHref = contactPhoneDisplay.startsWith('0')
    ? `tel:+251${contactPhoneDisplay.slice(1).replace(/\s+/g, '')}`
    : `tel:${contactPhoneDisplay.replace(/\s+/g, '')}`;

  const rawWhatsapp = (profile?.whatsapp ?? '').trim();
  const contactWhatsappDisplay =
    !rawWhatsapp || rawWhatsapp === '0971307280' || rawWhatsapp === '+251971307280'
      ? '0971307180'
      : rawWhatsapp;
  const contactWhatsappDigitsRaw = contactWhatsappDisplay.replace(/\D+/g, '') || '0971307180';
  const contactWhatsappIntl = contactWhatsappDigitsRaw.startsWith('0')
    ? `251${contactWhatsappDigitsRaw.slice(1)}`
    : contactWhatsappDigitsRaw;
  const contactWhatsappHref = `https://wa.me/${contactWhatsappIntl}`;

  const rawImo = (profile?.imo ?? '').trim();
  const isCustomImoUrl = /^https?:\/\//i.test(rawImo);
  const contactImoDisplay =
    !rawImo || rawImo === '0971307280' || rawImo === '+251971307280'
      ? '0971307180'
      : isCustomImoUrl
        ? contactWhatsappDisplay
        : rawImo;
  const contactImoDigitsRaw = contactImoDisplay.replace(/\D+/g, '') || '0971307180';
  const contactImoIntl = contactImoDigitsRaw.startsWith('0')
    ? `251${contactImoDigitsRaw.slice(1)}`
    : contactImoDigitsRaw;
  const contactImoE164 = `+${contactImoIntl}`;
  const contactImoTelHref = `tel:${contactImoE164}`;
  const imoStoreAndroidUrl = 'https://play.google.com/store/apps/details?id=com.imo.android.imoim';
  const imoStoreIosUrl = 'https://apps.apple.com/app/imo-international-calls-chat/id336435697';
  const imoUserAgent = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const isAndroidDevice = /android/i.test(imoUserAgent);
  const isIosDevice = /iPad|iPhone|iPod/.test(imoUserAgent);
  const imoAppLaunchHref = isCustomImoUrl
    ? rawImo
    : isAndroidDevice
      ? `intent://#Intent;package=com.imo.android.imoim;S.browser_fallback_url=${encodeURIComponent(imoStoreAndroidUrl)};end`
      : isIosDevice
        ? 'imo://'
        : 'https://imo.im';

  const contactEmail =
    !profile?.email || profile.email === 'info@alfewzacademy.et'
      ? 'info@alfalahcenter.et'
      : profile.email;
  const contactTelegramUrl =
    !profile?.telegram_url || profile.telegram_url === 'https://t.me/alfewzacademy'
      ? 'https://t.me/alfelahacadamy'
      : profile.telegram_url;
  const contactTiktokUrl =
    (profile?.tiktok_url ?? '').trim() || 'https://www.tiktok.com/@alfelahacadamy';
  const contactTiktokHandle =
    contactTiktokUrl.match(/(@[^/?#]+)/)?.[1] || contactTiktokUrl;

  async function copyTextReliable(text: string): Promise<boolean> {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // fall through to textarea fallback
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-9999px';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      ta.setSelectionRange(0, text.length);
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }

  function handleCopyImoNumber(value = contactImoE164) {
    void copyTextReliable(value).then((ok) => {
      if (ok) {
        setImoCopied(true);
        window.setTimeout(() => setImoCopied(false), 2200);
        toast.success(t('imoCopiedToast', { number: value }));
      }
    });
  }

  function handleImoAction() {
    setImoModalOpen(true);
    handleCopyImoNumber(contactImoE164);
  }

  function handleSaveImoVCard() {
    const vcard = [
      'BEGIN:VCARD',
      'VERSION:3.0',
      'FN:Al-Falah Center (IMO)',
      'ORG:Al-Falah Quran Center',
      `TEL;TYPE=CELL:${contactImoE164}`,
      'NOTE:Al-Falah Quran Center - WhatsApp / IMO / Phone',
      'END:VCARD',
      '',
    ].join('\r\n');
    const blob = new Blob([vcard], { type: 'text/vcard;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'Al-Falah-IMO.vcf';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const blogPosts = bundle?.blogPosts ?? [];
  const allMedia = bundle?.mediaItems ?? [];
  const filteredMedia = allMedia.filter((m) =>
    mediaFilter === 'all' ? true : m.type === mediaFilter
  );
  const comments = bundle?.comments ?? [];
  const previewChapter =
    SAFINAT_CHAPTERS.find((c) => c.id === previewChapterId) ?? SAFINAT_CHAPTERS[0];
  const previewSection = previewChapter.sections[0];

  const homeSeoSchema = useMemo(() => {
    const courseItems = (bundle?.courses ?? []).slice(0, 8).map((c) => ({
      '@type': 'Course',
      name: c.title,
      description: `${c.level} — ${(c.monthly_fee_etb ?? 1500).toLocaleString()} ETB/month`,
        provider: {
          '@type': 'EducationalOrganization',
          name: profile?.name_en || 'Al-Falah Center',
        },
      }));
    return {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'EducationalOrganization',
          name: profile?.name_en || 'Al-Falah Center',
          alternateName: profile?.name_am || 'አል-ፈላህ የቁርዓን እና የኢስላማዊ እውቀት ማዕከል',
          description: profile?.about_en || centerAbout,
          email: profile?.email || undefined,
          telephone: contactPhoneDisplay || undefined,
          address: {
            '@type': 'PostalAddress',
            streetAddress: profile?.address_en || 'Addis Ababa, Ethiopia',
            addressCountry: 'ET',
          },
          sameAs: [contactTelegramUrl, contactTiktokUrl].filter(Boolean),
        },
        {
          '@type': 'Book',
          name: 'Safinat al-Naja (سفينة النجاة) Digital Kitab',
          inLanguage: ['ar', 'am', 'en'],
          numberOfPages: 78,
          translator: { '@type': 'Person', name: 'Ustaz Ahmed Umer' },
        },
        {
          '@type': 'FAQPage',
          mainEntity: [
            {
              '@type': 'Question',
              name: 'Can I read Safinat al-Naja and listen to audio lessons directly on the website?',
              acceptedAnswer: {
                '@type': 'Answer',
                text: 'Yes. All 10 chapters of Safinat al-Naja with Arabic Matn, Amharic phonetics, translation, 78-page PDF, 10 audio lessons by Ustaz Ahmed Umer, practice quiz, and AI Helper are open on /kitab.',
              },
            },
            {
              '@type': 'Question',
              name: 'How do I join a free trial Quran class at Al-Falah Center?',
              acceptedAnswer: {
                '@type': 'Answer',
                text: 'Use the online registration form on the home page to book your free trial class, pick a program, and track approval status with your registration code.',
              },
            },
          ],
        },
        ...courseItems,
      ],
    };
  }, [bundle?.courses, centerAbout, profile]);

  usePageSeo({
    title:
      lang === 'ar'
        ? 'مركز الفلاح | مركز القرآن الكريم والعلوم الإسلامية'
        : lang === 'am'
        ? `${profile?.name_am || 'አል-ፈላህ የቁርዓን እና የኢስላማዊ እውቀት ማዕከል'} | ቀጥታ ስርጭት፣ ሰፊና ኪታብ እና ኤአይ ረዳት`
        : `${profile?.name_en || 'Al-Falah Center'} | Live Classes, Safinat Kitab & AI Helper`,
    description: centerAbout.slice(0, 158),
    path: '/',
    schema: homeSeoSchema,
  });

  return (
    <div id="top" className="min-h-screen bg-background text-foreground pt-[56px] pb-8 md:pt-0 md:pb-0">
      {/* Sticky Pearl-White & Gold Navigation Bar */}
      <div className="sticky top-[56px] z-40 border-b border-[#C89B26]/25 bg-white shadow-xs md:top-0">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-3.5 py-2 sm:px-6 sm:py-2.5">
          {/* Zone 1: Brand wordmark */}
          <Link to="/" className="flex shrink-0 items-center gap-2.5 sm:gap-3 whitespace-nowrap">
            <img
              src={CENTER_LOGO_URL}
              alt={centerTitle}
              referrerPolicy="no-referrer"
              className="size-11 sm:size-16 shrink-0 rounded-xl sm:rounded-2xl bg-white p-0 object-cover shadow-md ring-2 ring-[#C89B26]"
            />
            <div className="leading-tight">
              <span className="block font-display text-base font-semibold tracking-tight text-[#0F1D36] sm:text-lg whitespace-nowrap">
                {t('appName')}
              </span>
              <span className="hidden text-[10px] font-semibold tracking-wide text-[#9A6D08] sm:block whitespace-nowrap">
                {centerTagline}
              </span>
            </div>
          </Link>

          {/* Zone 2: Primary single-line navigation links */}
          <nav className="hidden items-center gap-4 text-xs font-semibold text-[#3A4B6C] xl:gap-5 xl:text-sm lg:flex">
            <a href="#top" className="shrink-0 whitespace-nowrap font-bold text-[#0F1D36] transition-colors hover:text-[#9A6D08]">
              {t('navHome')}
            </a>
            <a href="#courses" className="shrink-0 whitespace-nowrap transition-colors hover:text-[#13223D]">
              {t('navCourses')}
            </a>
            <Link to="/live" className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap font-semibold text-[#9C6F0C] transition-colors hover:text-[#13223D]">
              <Radio className="size-3.5 text-rose-500" />
              {t('navLive')}
            </Link>
            <Link to="/classroom" className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap font-semibold text-[#0F1D36] transition-colors hover:text-[#9A6D08]">
              <GraduationCap className="size-3.5 text-[#0284C7]" />
              {lang === 'am' ? 'ክፍሎች (Classroom)' : 'Classroom'}
            </Link>
            <a href="#programs" className="shrink-0 whitespace-nowrap transition-colors hover:text-[#13223D]">
              {t('navSchedule')}
            </a>
            <Link to="/kitab" className="shrink-0 whitespace-nowrap transition-colors hover:text-[#13223D]">
              {t('navLibrary')}
            </Link>
            <Link to="/login/student" className="shrink-0 whitespace-nowrap transition-colors hover:text-[#13223D]">
              {t('navDashboard')}
            </Link>
          </nav>

          {/* Zone 3: Alerts, Language Switcher & Primary Gold CTA */}
          <div className="flex shrink-0 items-center gap-2">
            <PushAlertsButton tone="light" compact />
            <PWAInstallButton tone="light" compact />
            <LanguageSwitch tone="light" />
            <a
              href="#register"
              onClick={() => setRegTab('register')}
              className="hidden h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#0284C7] px-3.5 text-xs font-semibold text-white shadow-soft transition-colors hover:bg-[#0369A1] sm:inline-flex"
            >
              {t('heroRegisterNow')}
              <ArrowRight className="size-3.5 rtl:rotate-180" />
            </a>
            <button
              type="button"
              onClick={() => setMobileNavOpen((prev) => !prev)}
              aria-label="Menu"
              aria-expanded={mobileNavOpen}
              className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl border border-border bg-secondary text-[#13223D] lg:hidden"
            >
              {mobileNavOpen ? <X className="size-5" /> : <Menu className="size-5" />}
            </button>
          </div>
        </div>

        {/* Mobile quick navigation menu */}
        {mobileNavOpen && (
          <div className="border-t border-border bg-white px-4 py-3 lg:hidden">
            <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-2 text-xs font-semibold text-[#4A5A78]">
              <a href="#top" onClick={() => setMobileNavOpen(false)} className="rounded-lg px-2.5 py-1.5 text-[#13223D] hover:bg-secondary">
                {t('navHome')}
              </a>
              <a href="#courses" onClick={() => setMobileNavOpen(false)} className="rounded-lg px-2.5 py-1.5 hover:bg-secondary hover:text-[#13223D]">
                {t('navCourses')}
              </a>
              <Link to="/live" onClick={() => setMobileNavOpen(false)} className="rounded-lg px-2.5 py-1.5 text-[#9C6F0C] hover:bg-secondary">
                {t('navLive')}
              </Link>
              <Link to="/classroom" onClick={() => setMobileNavOpen(false)} className="rounded-lg px-2.5 py-1.5 font-bold text-[#0284C7] hover:bg-secondary">
                {lang === 'am' ? 'ክፍሎች (Classroom)' : 'Classroom'}
              </Link>
              <a href="#programs" onClick={() => setMobileNavOpen(false)} className="rounded-lg px-2.5 py-1.5 hover:bg-secondary hover:text-[#13223D]">
                {t('navSchedule')}
              </a>
              <Link to="/kitab" onClick={() => setMobileNavOpen(false)} className="rounded-lg px-2.5 py-1.5 hover:bg-secondary hover:text-[#13223D]">
                {t('navLibrary')}
              </Link>
              <Link to="/quran" onClick={() => setMobileNavOpen(false)} className="rounded-lg px-2.5 py-1.5 text-[#9C6F0C] hover:bg-secondary">
                {t('navQuran')}
              </Link>
              <Link to="/nooraniya" onClick={() => setMobileNavOpen(false)} className="rounded-lg px-2.5 py-1.5 text-[#9C6F0C] hover:bg-secondary">
                {t('navNooraniya')}
              </Link>
              <Link to="/adhkar" onClick={() => setMobileNavOpen(false)} className="rounded-lg px-2.5 py-1.5 text-[#9C6F0C] hover:bg-secondary">
                {t('navAdhkar')}
              </Link>
              <Link to="/login/student" onClick={() => setMobileNavOpen(false)} className="rounded-lg px-2.5 py-1.5 hover:bg-secondary hover:text-[#13223D]">
                {t('navDashboard')}
              </Link>
              <a href="#contact" onClick={() => setMobileNavOpen(false)} className="rounded-lg px-2.5 py-1.5 hover:bg-secondary hover:text-[#13223D]">
                {t('navContact')}
              </a>
              <Link
                to="/login/admin"
                onClick={() => setMobileNavOpen(false)}
                aria-label={t('adminSignIn')}
                title={t('adminSignIn')}
                className="inline-flex size-9 items-center justify-center rounded-lg border border-[#C89B26]/40 bg-[#FDF8EA] text-[#8C6308] hover:bg-[#F7EED2]"
              >
                <ShieldCheck className="size-4" />
              </Link>
            </div>
          </div>
        )}
      </div>

      {/* Royal Sapphire & Gold Hero Section */}
      <header className="relative overflow-hidden border-b border-[#D4AF37]/30 bg-hero text-white">
        <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-[#F0CE68]/70 to-transparent" />
        <div className="mx-auto grid max-w-7xl items-center gap-7 px-4 pb-14 pt-6 sm:gap-10 sm:px-6 sm:pt-10 lg:grid-cols-[1.12fr_0.88fr] lg:pb-24 lg:pt-14">
          <div>
            <div className="flex items-center gap-3">
              <span className="h-px w-8 bg-[#F6D77B]" aria-hidden />
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#F6D77B]">
                {centerTagline}
              </p>
            </div>
            <h1 className="mt-2.5 max-w-2xl font-display text-3xl font-semibold leading-[1.14] text-white sm:text-4xl md:text-5xl [text-wrap:balance]">
              {centerTitle}
            </h1>
            <p className="mt-3 max-w-xl text-sm leading-relaxed text-[#EAF0FA] sm:mt-4 sm:text-base">
              {centerAbout}
            </p>
            <div className="mt-6 grid grid-cols-2 gap-2.5 sm:mt-7 sm:flex sm:flex-wrap sm:items-center sm:gap-3">
              <a
                href="#register"
                onClick={() => setRegTab('register')}
                className="col-span-2 inline-flex min-h-[46px] shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-[#0284C7] px-5 text-sm font-semibold text-white shadow-soft transition-colors hover:bg-[#0369A1] sm:col-span-1"
              >
                {t('heroRegisterNow')}
                <ArrowRight className="size-4 rtl:rotate-180" />
              </a>
              <Link
                to="/quran"
                className="inline-flex min-h-[46px] shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-[#38BDF8]/45 bg-[#0284C7] px-3.5 text-xs font-semibold text-white shadow-soft transition-colors hover:bg-[#0369A1] sm:px-4 sm:text-sm"
              >
                <Headphones className="size-4 text-white" />
                {t('navQuran')}
              </Link>
              <Link
                to="/nooraniya"
                className="inline-flex min-h-[46px] shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-[#38BDF8]/45 bg-[#0284C7] px-3.5 text-xs font-semibold text-white shadow-soft transition-colors hover:bg-[#0369A1] sm:px-4 sm:text-sm"
              >
                <Sparkles className="size-4 text-white" />
                {t('navNooraniya')}
              </Link>
              <Link
                to="/adhkar"
                className="inline-flex min-h-[46px] shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-[#38BDF8]/45 bg-[#0284C7] px-3.5 text-xs font-semibold text-white shadow-soft transition-colors hover:bg-[#0369A1] sm:px-4 sm:text-sm"
              >
                <Sun className="size-4 text-white" />
                {t('navAdhkar')}
              </Link>
              <Link
                to="/kitab"
                className="inline-flex min-h-[46px] shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-[#38BDF8]/45 bg-[#0284C7] px-3.5 text-xs font-semibold text-white shadow-soft transition-colors hover:bg-[#0369A1] sm:px-4 sm:text-sm"
              >
                <BookOpen className="size-4 text-white" />
                {t('navKitab')}
              </Link>
              <Link
                to="/live"
                className="col-span-2 inline-flex min-h-[46px] shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-[#38BDF8]/45 bg-[#0284C7] px-4 text-sm font-semibold text-white shadow-soft transition-colors hover:bg-[#0369A1] sm:col-span-1"
              >
                <Radio className="size-4 text-white" />
                {t('heroWatchLive')}
              </Link>
              <Link
                to="/classroom"
                className="col-span-2 inline-flex min-h-[46px] shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-[#F0CE68]/60 bg-[#142342] px-4 text-sm font-semibold text-[#F6D77B] shadow-soft transition-colors hover:bg-[#1B2F56] sm:col-span-1"
              >
                <GraduationCap className="size-4 text-[#F6D77B]" />
                {lang === 'am' ? 'Google Classroom ግባ' : 'Open Classroom'}
              </Link>
            </div>
          </div>

          <div className="grid items-stretch gap-3.5 sm:grid-cols-[1.15fr_0.85fr]">
            <div className="relative overflow-hidden rounded-2xl border border-[#F0CE68]/50 bg-[#1B2E54] shadow-lift">
              <img
                src={HERO_SHOWCASE_IMAGE}
                alt={centerTitle}
                referrerPolicy="no-referrer"
                className="aspect-[16/10] h-full w-full object-cover"
              />
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0F1D36]/92 via-[#0F1D36]/30 to-transparent" />
              <div className="pointer-events-none absolute top-3.5 right-3.5 overflow-hidden rounded-2xl bg-white p-0 shadow-lift ring-2 ring-[#F0CE68]">
                <img
                  src={CENTER_LOGO_URL}
                  alt={centerTitle}
                  referrerPolicy="no-referrer"
                  className="size-20 object-cover sm:size-24"
                />
              </div>
              <div className="pointer-events-none absolute inset-x-4 bottom-3.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-white drop-shadow-xs">
                  {lang === 'ar'
                    ? 'حلقات حضورية وعن بُعد · 1-ل-1'
                    : lang === 'en'
                      ? 'In-Person & Live Online · 1-on-1 & Circles'
                      : 'በአካል እና በኦንላይን · 1-ለ-1 እና የቡድን ትምህርት'}
                </span>
                <span className="font-mono font-semibold text-[#F6D77B] tabular-nums drop-shadow-xs">
                  45+ Live
                </span>
              </div>
            </div>

            <a
              href={contactWhatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`${centerTitle} WhatsApp`}
              className="group relative overflow-hidden rounded-2xl border border-[#25D366]/55 bg-white shadow-lift transition-transform hover:-translate-y-0.5"
            >
              <img
                src={WHATSAPP_CARD_IMAGE}
                alt={`${centerTitle} · Official Logo`}
                referrerPolicy="no-referrer"
                className="aspect-[3/4] h-full w-full bg-white p-5 pb-12 object-contain transition-transform duration-300 group-hover:scale-[1.02]"
              />
              <div className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center bg-gradient-to-t from-[#091224]/85 via-[#091224]/40 to-transparent px-3.5 pb-3 pt-6">
                <span className="inline-flex size-10 items-center justify-center rounded-full bg-white/95 shadow-soft">
                  <WhatsAppBrandIcon className="size-6" />
                </span>
              </div>
            </a>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-16 px-4 py-12 sm:px-6">
        {/* Live Broadcast Auto-Player when online */}
        <section id="live" className="-mt-20">
          <PublicLivePlayer compact hideWhenOffline />
        </section>

        {/* Key Statistics Cards */}
        <section aria-label={t('statsSectionAria')} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { value: t('statStudentsCount'), label: t('statStudentsLabel') },
            { value: t('statExperienceCount'), label: t('statExperienceLabel') },
            { value: t('statGraduatesCount'), label: t('statGraduatesLabel') },
            { value: t('statDailyClassesCount'), label: t('statDailyClassesLabel') },
          ].map((stat) => (
            <div
              key={stat.label}
              className="luxury-card relative overflow-hidden rounded-2xl px-5 py-5"
            >
              <div className="mb-3 h-0.5 w-10 bg-gold-gradient" aria-hidden />
              <p className="font-display text-3xl font-bold tracking-tight tabular-nums text-[#9A6D08]">
                {stat.value}
              </p>
              <p className="mt-1.5 text-xs font-semibold text-[#334466]">{stat.label}</p>
            </div>
          ))}
        </section>

        {/* Al-Falah Studio Quran Center & Academy Promise + Friday 3:30 Live Schedule */}
        <AlFalahStudioShowcase onSelectRegister={() => setRegTab('register')} />

        {/* Free Trial Class & Monthly Tuition in Birr (About Us) */}
        <section id="about" className="grid gap-5 md:grid-cols-[1.15fr_0.95fr]">
          <div className="flex flex-col justify-between rounded-2xl border border-primary/25 bg-card p-6 shadow-soft">
            <div className="flex items-start gap-4">
              <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-primary text-primary-foreground">
                <Sparkles className="size-6" />
              </span>
              <div className="min-w-0 flex-1">
                <span className="inline-flex items-center rounded-md bg-primary/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-primary">
                  {t('trialClassLabel')}
                </span>
                <h2 className="mt-2 font-display text-xl font-semibold text-foreground">
                  {t('trialHeroTitle')}
                </h2>
                <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                  {t('trialHeroSub')}
                </p>
              </div>
            </div>

            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
              <p className="text-xs text-muted-foreground">{t('portalByLinkOnlyNote')}</p>
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href="#register"
                  onClick={() => setRegTab('register')}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#0284C7] px-4 text-xs font-semibold text-white shadow-soft transition-colors hover:bg-[#0369A1]"
                >
                  {t('trialHeroCta')}
                  <ArrowRight className="size-3.5 rtl:rotate-180" />
                </a>
                <a
                  href="#register"
                  onClick={() => setRegTab('status')}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#0284C7]/35 bg-white px-3.5 text-xs font-semibold text-[#0F1D36] transition-colors hover:border-[#0284C7]/70 hover:bg-[#E0F2FE]/65 hover:text-[#0369A1]"
                >
                  <Search className="size-3.5 text-[#0284C7]" />
                  {t('checkRegStatusTab')}
                </a>
              </div>
            </div>
          </div>

          <div className="flex flex-col justify-between rounded-2xl border border-border bg-card p-6 shadow-soft">
            <div>
              <p className="flex items-center gap-2 font-display text-lg font-semibold text-foreground">
                <Banknote className="size-5 text-primary" />
                {t('monthlyTuitionLabel')} ({t('etbCurrency')})
              </p>
              <div className="mt-3 space-y-2">
                {(bundle?.courses ?? []).slice(0, 4).map((c) => (
                  <div
                    key={c.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-border/70 bg-background px-3.5 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-foreground">{c.title}</p>
                      <p className="text-[11px] text-muted-foreground">{c.level}</p>
                    </div>
                    <span className="shrink-0 font-mono font-bold text-primary">
                      {(c.monthly_fee_etb ?? 1500).toLocaleString()} {t('etbCurrency')}/{t('monthsUnit')}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Core Courses Offered (Quran Hifz, Tajwid, Classical Kitab) */}
        <section id="courses" className="space-y-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-xs font-semibold tracking-wide text-primary">
                {t('coreCoursesEyebrow')}
              </p>
              <h2 className="mt-1 font-display text-3xl font-semibold text-foreground [text-wrap:balance]">
                {t('coreCoursesTitle')}
              </h2>
              <p className="mt-1.5 max-w-2xl text-sm text-muted-foreground">
                {t('coreCoursesSub')}
              </p>
            </div>
            <a
              href="#register"
              onClick={() => setRegTab('register')}
              className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#0284C7] px-4 text-xs font-semibold text-white shadow-soft transition-colors hover:bg-[#0369A1]"
            >
              {t('courseEnrollCta')}
              <ArrowRight className="size-3.5 rtl:rotate-180" />
            </a>
          </div>

          <div className="grid gap-5 lg:grid-cols-12">
            {/* Marquee Course 01: Quran Hifz */}
            <article className="flex flex-col justify-between rounded-2xl border border-border bg-card p-6 shadow-soft lg:col-span-6">
              <div>
                <p className="text-xs font-medium text-muted-foreground">
                  01 · {t('courseHifzMeta')}
                </p>
                <h3 className="mt-2 font-display text-2xl font-semibold text-foreground">
                  {t('courseHifzTitle')}
                </h3>
                <p className="mt-2.5 text-sm leading-relaxed text-muted-foreground">
                  {t('courseHifzDesc')}
                </p>
              </div>
              <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4 text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                  <GraduationCap className="size-4 text-primary" />
                  {t('statDailyClassesCount')}
                </span>
                <a
                  href="#register"
                  onClick={() => setRegTab('register')}
                  className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
                >
                  {t('courseEnrollCta')}
                  <ArrowRight className="size-3.5 rtl:rotate-180" />
                </a>
              </div>
            </article>

            {/* Course 02: Tajwid */}
            <article className="flex flex-col justify-between rounded-2xl border border-border bg-card p-6 shadow-soft lg:col-span-3">
              <div>
                <p className="text-xs font-medium text-muted-foreground">
                  02 · {t('courseTajwidMeta')}
                </p>
                <h3 className="mt-2 font-display text-xl font-semibold text-foreground">
                  {t('courseTajwidTitle')}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                  {t('courseTajwidDesc')}
                </p>
              </div>
              <div className="mt-5 border-t border-border pt-4 text-xs">
                <a
                  href="#register"
                  onClick={() => setRegTab('register')}
                  className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
                >
                  {t('courseEnrollCta')}
                  <ArrowRight className="size-3.5 rtl:rotate-180" />
                </a>
              </div>
            </article>

            {/* Course 03: Kitab Studies */}
            <article className="flex flex-col justify-between rounded-2xl border border-border bg-card p-6 shadow-soft lg:col-span-3">
              <div>
                <p className="text-xs font-medium text-muted-foreground">
                  03 · {t('courseKitabMeta')}
                </p>
                <h3 className="mt-2 font-display text-xl font-semibold text-foreground">
                  {t('courseKitabTitle')}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                  {t('courseKitabDesc')}
                </p>
              </div>
              <div className="mt-5 border-t border-border pt-4 text-xs">
                <Link
                  to="/kitab"
                  className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
                >
                  {t('openKitab')}
                  <ArrowRight className="size-3.5 rtl:rotate-180" />
                </Link>
              </div>
            </article>
          </div>

          {/* Interactive Quran for All Spotlight Banner */}
          <div className="rounded-3xl border border-[#D4AF37]/45 bg-hero p-6 text-white shadow-lift md:p-8">
            <div className="grid items-center gap-6 lg:grid-cols-[1.25fr_0.75fr]">
              <div>
                <p className="text-xs font-semibold tracking-wide text-[#F6D77B]">
                  {t('quranSpotlightEyebrow')}
                </p>
                <h3 className="mt-1.5 font-display text-2xl font-semibold text-white sm:text-3xl [text-wrap:balance]">
                  {t('quranSpotlightTitle')}
                </h3>
                <p className="mt-2.5 text-sm leading-relaxed text-[#EAF0FA]">
                  {t('quranSpotlightSub')}
                </p>
                <div className="mt-5 flex flex-wrap items-center gap-3">
                  <Link
                    to="/quran"
                    className="inline-flex h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-xl bg-[#0284C7] px-5 text-sm font-semibold text-white shadow-soft transition-colors hover:bg-[#0369A1]"
                  >
                    <BookOpen className="size-4 text-white" />
                    {t('openQuranStudioCta')}
                    <ArrowRight className="size-4 rtl:rotate-180" />
                  </Link>
                  <Link
                    to="/nooraniya"
                    className="inline-flex h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-xl border border-[#38BDF8]/45 bg-[#0284C7] px-5 text-sm font-semibold text-white shadow-soft transition-colors hover:bg-[#0369A1]"
                  >
                    <Sparkles className="size-4 text-white" />
                    {t('openNooraniyaStudioCta')}
                    <ArrowRight className="size-4 rtl:rotate-180" />
                  </Link>
                  <Link
                    to="/adhkar"
                    className="inline-flex h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-xl border border-[#F0CE68]/55 bg-[#142342] px-5 text-sm font-semibold text-[#F6D77B] shadow-soft transition-colors hover:bg-[#1B2E54]"
                  >
                    <Sun className="size-4 text-[#F6D77B]" />
                    {t('openAdhkarCta')}
                    <ArrowRight className="size-4 rtl:rotate-180" />
                  </Link>
                </div>
              </div>
              <div className="space-y-3 rounded-2xl border border-[#F0CE68]/45 bg-[#142342] p-5 text-white shadow-soft">
                <p dir="rtl" className="text-center font-arabic text-2xl leading-loose text-white">
                  بِسْمِ <span className="text-slate-200">ٱ</span>للَّهِ <span className="text-slate-200">ٱل</span>رَّحْمَ<span className="text-[#F6D77B]">ـٰ</span>نِ <span className="text-slate-200">ٱل</span>رَّح<span className="text-amber-300">ِي</span>مِ
                </p>
                <p dir="rtl" className="border-t border-[#F0CE68]/25 pt-2 text-center font-arabic text-xl font-bold">
                  <span className="text-emerald-300">بَ</span>{' '}
                  <span className="text-[#F6D77B]">بِ</span>{' '}
                  <span className="text-amber-300">بُ</span> ·{' '}
                  <span className="text-rose-300">ضَ</span>{' '}
                  <span className="text-sky-300">قْ</span>{' '}
                  <span className="text-violet-300">بَّ</span>{' '}
                  <span className="text-emerald-300">مَّ</span>
                </p>
                <p className="border-t border-[#F0CE68]/25 pt-2 text-center text-xs font-medium text-[#EAF0FA]">
                  604 Mushaf Pages & 17 Nooraniya Lessons · Voice Corrector + Repeat Studio
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Daily Programs & Learning Cohorts */}
        <section id="programs" className="space-y-6">
          <div>
            <p className="text-xs font-semibold tracking-wide text-primary">
              {t('programsSectionEyebrow')}
            </p>
            <h2 className="mt-1 font-display text-3xl font-semibold text-foreground [text-wrap:balance]">
              {t('programsSectionTitle')}
            </h2>
            <p className="mt-1.5 max-w-2xl text-sm text-muted-foreground">
              {t('programsSectionSub')}
            </p>
          </div>

          <div className="grid gap-5 md:grid-cols-3">
            {[
              {
                title: t('programMorningTitle'),
                time: t('programMorningTime'),
                desc: t('programMorningDesc'),
                to: '#register',
                cta: t('trialHeroCta'),
                isRoute: false,
              },
              {
                title: t('programEveningTitle'),
                time: t('programEveningTime'),
                desc: t('programEveningDesc'),
                to: '#register',
                cta: t('trialHeroCta'),
                isRoute: false,
              },
              {
                title: t('programWeekendTitle'),
                time: t('programWeekendTime'),
                desc: t('programWeekendDesc'),
                to: '/live',
                cta: t('heroWatchLive'),
                isRoute: true,
              },
            ].map((prog) => (
              <div
                key={prog.title}
                className="flex flex-col justify-between rounded-2xl border border-border bg-card p-6 shadow-soft"
              >
                <div>
                  <p className="flex items-center gap-1.5 font-mono text-xs font-semibold text-primary">
                    <Clock className="size-3.5 shrink-0" />
                    <span>{prog.time}</span>
                  </p>
                  <h3 className="mt-2 font-display text-lg font-semibold text-foreground">
                    {prog.title}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{prog.desc}</p>
                </div>
                <div className="mt-4 border-t border-border pt-3 text-xs">
                  {prog.isRoute ? (
                    <Link
                      to={prog.to}
                      className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
                    >
                      {prog.cta}
                      <ArrowRight className="size-3.5 rtl:rotate-180" />
                    </Link>
                  ) : (
                    <a
                      href={prog.to}
                      onClick={() => setRegTab('register')}
                      className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
                    >
                      {prog.cta}
                      <ArrowRight className="size-3.5 rtl:rotate-180" />
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Interactive Safinat al-Naja Kitab & AI Helper Section */}
        <section id="kitab" className="space-y-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-primary">
                {t('kitabSectionEyebrow')}
              </p>
              <h2 className="mt-1 font-display text-3xl font-semibold text-foreground [text-wrap:balance]">
                {t('publicKitabTitle')}
              </h2>
              <p className="mt-1.5 max-w-2xl text-sm text-muted-foreground">
                {t('publicKitabSub')}
              </p>
            </div>
            <Link
              to={`/kitab?chapter=${encodeURIComponent(previewChapter.id)}`}
              className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#0284C7] px-4 text-xs font-semibold text-white shadow-soft transition-colors hover:bg-[#0369A1]"
            >
              <BookOpen className="size-4 text-white" />
              {t('openFullKitabPage')}
              <ArrowRight className="size-3.5 rtl:rotate-180" />
            </Link>
          </div>

          <div className="grid gap-6 lg:grid-cols-[1.08fr_0.92fr]">
            {/* Interactive Kitab Chapter Explorer */}
            <div className="flex flex-col justify-between gap-4 rounded-2xl border border-border bg-card p-5 shadow-soft">
              <div className="space-y-4">
                <div className="flex flex-wrap gap-1.5">
                  {SAFINAT_CHAPTERS.map((ch, idx) => {
                    const active = ch.id === previewChapter.id;
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => setPreviewChapterId(ch.id)}
                        className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                          active
                            ? 'border-[#0284C7] bg-[#0284C7] text-white shadow-sm'
                            : 'border-[#0284C7]/25 bg-white text-[#0F1D36] hover:border-[#0284C7]/60 hover:bg-[#E0F2FE]/55 hover:text-[#0369A1]'
                        }`}
                      >
                        <span className="mr-1 font-mono opacity-75">{idx + 1}.</span>
                        {ch.title}
                      </button>
                    );
                  })}
                </div>

                <div className="rounded-xl border border-border bg-muted/35 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
                    <div>
                      <h3 className="font-display text-lg font-semibold text-foreground">
                        {previewChapter.title}
                      </h3>
                      <p className="text-xs text-muted-foreground">{previewChapter.summary}</p>
                    </div>
                    <p dir="rtl" className="font-arabic text-xl font-bold text-primary">
                      {previewChapter.arabicTitle}
                    </p>
                  </div>

                  {previewSection && (
                    <div className="mt-3 space-y-3">
                      <p dir="rtl" className="font-arabic text-lg leading-[2.1] text-foreground">
                        {previewSection.arabic}
                      </p>
                      <div className="grid gap-2.5 sm:grid-cols-2">
                        <div className="rounded-lg border border-border bg-card p-2.5">
                          <p className="text-[11px] font-semibold text-primary">
                            {t('amharicPhonetic')}
                          </p>
                          <p className="mt-1 line-clamp-3 text-xs leading-relaxed text-foreground">
                            {previewSection.phonetic}
                          </p>
                        </div>
                        <div className="rounded-lg border border-border bg-card p-2.5">
                          <p className="text-[11px] font-semibold text-primary">
                            {t('amharicTranslation')}
                          </p>
                          <p className="mt-1 line-clamp-3 text-xs leading-relaxed text-foreground">
                            {previewSection.translation}
                          </p>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    to={`/kitab?chapter=${encodeURIComponent(previewChapter.id)}`}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#0284C7]/35 bg-white px-3 text-xs font-semibold text-[#0F1D36] transition-colors hover:border-[#0284C7]/70 hover:bg-[#E0F2FE]/65 hover:text-[#0369A1]"
                  >
                    <BookOpen className="size-3.5 text-[#0284C7]" />
                    {t('openKitab')}
                  </Link>
                  <Link
                    to="/kitab?tab=audio"
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#0284C7]/35 bg-white px-3 text-xs font-semibold text-[#0F1D36] transition-colors hover:border-[#0284C7]/70 hover:bg-[#E0F2FE]/65 hover:text-[#0369A1]"
                  >
                    <Headphones className="size-3.5 text-[#0284C7]" />
                    {t('kitabTabAudio')}
                  </Link>
                  <Link
                    to="/kitab?tab=book"
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#0284C7]/35 bg-white px-3 text-xs font-semibold text-[#0F1D36] transition-colors hover:border-[#0284C7]/70 hover:bg-[#E0F2FE]/65 hover:text-[#0369A1]"
                  >
                    <FileText className="size-3.5 text-[#0284C7]" />
                    {t('kitabTabBook')}
                  </Link>
                </div>

                {previewSection && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setAiSeedPrompt(
                        lang === 'am'
                          ? `ስለ "${previewChapter.title}" በሰፊና ኪታብ መሰረት አብራራልኝ`
                          : lang === 'ar'
                          ? `اشرح لي فصل "${previewChapter.arabicTitle}" من كتاب سفينة النجاة.`
                          : `Explain the chapter "${previewChapter.title}" from Safinat al-Naja.`
                      )
                    }
                  >
                    <Sparkles className="size-3.5 text-[#0284C7]" />
                    {t('askAiAboutSection')}
                  </Button>
                )}
              </div>
            </div>

            <div className="flex flex-col justify-center rounded-2xl border border-dashed border-border bg-muted/30 p-6 text-center">
              <BookOpen className="mx-auto size-7 text-muted-foreground" />
              <p className="mt-3 text-sm font-semibold text-foreground">
                {lang === 'am' ? 'የኪታብ ይዘት በጥገና ላይ ነው' : lang === 'ar' ? 'محتوى الكتاب قيد الصيانة' : 'Kitab content is under maintenance'}
              </p>
              <p className="mt-1 text-xs leading-6 text-muted-foreground">
                {lang === 'am' ? 'የተረጋገጠው ይዘት እስኪመለስ ድረስ ይቆዩ።' : lang === 'ar' ? 'يرجى الانتظار حتى استعادة المحتوى الموثوق.' : 'Please check back when verified source content has been restored.'}
              </p>
            </div>
          </div>
        </section>

        {/* Center Photos & Videos Showcase */}
        {allMedia.length > 0 && (
          <section id="media" className="space-y-6">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h2 className="font-display text-3xl font-semibold text-foreground [text-wrap:balance]">
                  {t('mediaSectionTitle')}
                </h2>
                <p className="mt-1.5 text-sm text-muted-foreground">{t('mediaSectionSub')}</p>
              </div>
              <div className="flex items-center gap-1 rounded-lg border border-border bg-card p-1">
                {(['all', 'photo', 'video'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setMediaFilter(tab)}
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                      mediaFilter === tab
                        ? 'bg-[#0284C7] text-white'
                        : 'text-muted-foreground hover:text-[#0369A1]'
                    }`}
                  >
                    {tab === 'all' ? t('all') : tab === 'photo' ? t('allPhotos') : t('allVideos')}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
              {filteredMedia.map((item) => {
                const vid = item.type === 'video' ? extractVideoEmbedInfo(item.video_url) : null;
                const isPlaying = playingMediaId === item.id;
                const title = lang === 'am' ? item.title_am : item.title_en;
                const desc = lang === 'am' ? item.description_am : item.description_en;
                return (
                  <article
                    key={item.id}
                    className="overflow-hidden rounded-2xl border border-border bg-card shadow-soft"
                  >
                    {item.type === 'video' && isPlaying && vid && vid.kind !== 'none' ? (
                      vid.kind === 'direct' ? (
                        <video
                          src={vid.src}
                          controls
                          autoPlay
                          className="aspect-[4/3] w-full bg-black object-cover"
                        />
                      ) : (
                        <iframe
                          src={vid.src}
                          title={title}
                          className="aspect-[4/3] w-full border-0"
                          allow="autoplay; fullscreen; picture-in-picture"
                          allowFullScreen
                        />
                      )
                    ) : (
                      <div className="relative">
                        <button
                          type="button"
                          onClick={() =>
                            item.type === 'video' && vid && vid.kind !== 'none'
                              ? setPlayingMediaId(item.id)
                              : setActiveMedia(item)
                          }
                          className="block w-full text-start"
                        >
                          <img
                            src={resolveCenterImage(item.url, item.preset_image)}
                            alt={title}
                            className="aspect-[4/3] w-full object-cover transition-transform duration-300 hover:scale-[1.02]"
                          />
                          {item.type === 'video' && (
                            <span className="absolute inset-0 flex items-center justify-center bg-black/30 text-white">
                              <span className="flex size-12 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lift">
                                <Play className="size-5 fill-current" />
                              </span>
                            </span>
                          )}
                        </button>
                      </div>
                    )}
                    <div className="p-4">
                      <p className="text-[11px] font-medium text-muted-foreground">
                        {item.type === 'video' ? t('allVideos') : t('allPhotos')} ·{' '}
                        <span className="tabular-nums">{(item.created_at ?? '').slice(0, 10)}</span>
                      </p>
                      <h3 className="mt-1 font-display text-base font-semibold text-foreground">
                        {title}
                      </h3>
                      {desc && (
                        <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{desc}</p>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        )}

        {/* Academy Blog / Blogger Section */}
        {blogPosts.length > 0 && (
          <section id="blog" className="space-y-6">
            <div>
              <h2 className="font-display text-3xl font-semibold text-foreground [text-wrap:balance]">
                {t('blogSectionTitle')}
              </h2>
              <p className="mt-1.5 text-sm text-muted-foreground">{t('blogSectionSub')}</p>
            </div>

            <div className="grid gap-6 md:grid-cols-3">
              {blogPosts.map((post) => {
                const title = lang === 'am' ? post.title_am : post.title_en;
                const excerpt = lang === 'am' ? post.excerpt_am || post.body_am : post.excerpt_en || post.body_en;
                return (
                  <article
                    key={post.id}
                    className="flex flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-soft"
                  >
                    <img
                      src={resolveCenterImage(post.cover_image_url, post.preset_image)}
                      alt={title}
                      className="aspect-[16/10] w-full object-cover"
                    />
                    <div className="flex flex-1 flex-col p-5">
                      <p className="text-xs font-medium text-muted-foreground">
                        {post.category} ·{' '}
                        <span className="inline-flex items-center gap-1 tabular-nums">
                          <Calendar className="size-3" />
                          {(post.published_at ?? '').slice(0, 10)}
                        </span>
                      </p>
                      <h3 className="mt-2 font-display text-xl font-semibold leading-snug text-foreground">
                        {title}
                      </h3>
                      <p className="mt-2 line-clamp-3 flex-1 text-sm leading-relaxed text-muted-foreground">
                        {excerpt}
                      </p>
                      <div className="mt-4 flex items-center justify-between border-t border-border pt-3 text-xs">
                        <span className="font-medium text-muted-foreground">{post.author_name}</span>
                        <button
                          type="button"
                          onClick={() => setActivePost(post)}
                          className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
                        >
                          {t('readFullArticle')}
                          <ArrowRight className="size-3.5 rtl:rotate-180" />
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        )}

        {/* Comments & Testimonials + Submit Comment */}
        <section id="comments" className="grid gap-8 lg:grid-cols-[1.2fr_0.8fr]">
          <div className="space-y-5">
            <div>
              <h2 className="font-display text-3xl font-semibold text-foreground [text-wrap:balance]">
                {t('commentsSectionTitle')}
              </h2>
              <p className="mt-1.5 text-sm text-muted-foreground">{t('commentsSectionSub')}</p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              {comments.map((c) => (
                <article
                  key={c.id}
                  className="flex flex-col justify-between rounded-2xl border border-border bg-card p-5 shadow-soft"
                >
                  <div>
                    <div className="flex items-center gap-1 text-gold">
                      {Array.from({ length: Math.max(0, Math.min(5, Number(c.rating) || 0)) }).map((_, i) => (
                        <Star key={i} className="size-3.5 fill-current" />
                      ))}
                    </div>
                    <p className="mt-3 text-sm leading-relaxed text-foreground">“{c.message}”</p>
                    {c.reply_text && (
                      <p className="mt-3 border-t border-border pt-2.5 text-xs text-primary">
                        {t('replyLabel')}: {c.reply_text}
                      </p>
                    )}
                  </div>
                  <p className="mt-4 text-xs font-semibold text-foreground">
                    {c.author_name}{' '}
                    <span className="font-normal text-muted-foreground">· {c.author_role_label}</span>
                  </p>
                </article>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border border-border bg-card p-6 shadow-soft">
            <h3 className="flex items-center gap-2 font-display text-xl font-semibold text-foreground">
              <MessageSquare className="size-5 text-primary" />
              {t('shareCommentTitle')}
            </h3>
            {cmtSubmitted ? (
              <div className="mt-4 rounded-xl border border-primary/30 bg-primary/5 p-4 text-sm text-foreground">
                <p>{t('commentSubmittedNotice')}</p>
                <Button
                  type="button"
                  variant="outline"
                  className="mt-3"
                  onClick={() => setCmtSubmitted(false)}
                >
                  {t('shareCommentTitle')}
                </Button>
              </div>
            ) : (
              <form onSubmit={handleCommentSubmit} className="mt-4 space-y-3.5">
                {cmtError && (
                  <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                    {cmtError}
                  </p>
                )}
                <Field label={t('yourName')}>
                  <Input
                    required
                    value={cmtName}
                    onChange={(e) => setCmtName(e.target.value)}
                  />
                </Field>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label={t('yourRoleOptional')}>
                    <Input
                      value={cmtRole}
                      onChange={(e) => setCmtRole(e.target.value)}
                    />
                  </Field>
                  <Field label={t('ratingLabel')}>
                    <Select value={cmtRating} onChange={(e) => setCmtRating(e.target.value)}>
                      <option value="5">5 / 5</option>
                      <option value="4">4 / 5</option>
                      <option value="3">3 / 5</option>
                      <option value="2">2 / 5</option>
                      <option value="1">1 / 5</option>
                    </Select>
                  </Field>
                </div>
                <Field label={t('yourCommentLabel')}>
                  <Textarea
                    required
                    rows={3}
                    value={cmtMessage}
                    onChange={(e) => setCmtMessage(e.target.value)}
                  />
                </Field>
                <Button type="submit" disabled={cmtBusy}>
                  <Send className="size-4" />
                  {t('submitCommentBtn')}
                </Button>
              </form>
            )}
          </div>
        </section>

        {/* Online Student Registration, Trial Class & Reply Lookup */}
        <section
          id="register"
          className="grid items-start gap-8 rounded-3xl border border-border bg-card p-6 shadow-soft md:p-8 lg:grid-cols-[0.85fr_1.15fr]"
        >
          <div className="space-y-4">
            <img
              src={resolveCenterImage(null, 'hifz_circle')}
              alt={t('publicRegTitle')}
              className="aspect-[4/3] w-full rounded-2xl object-cover"
            />
            <h2 className="font-display text-3xl font-semibold text-foreground [text-wrap:balance]">
              {t('publicRegTitle')}
            </h2>
            <p className="text-sm leading-relaxed text-muted-foreground">{t('publicRegSub')}</p>
            <p className="rounded-xl border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
              {t('portalByLinkOnlyNote')}
            </p>
          </div>

          <div className="space-y-5">
            <div className="flex flex-wrap gap-1.5 rounded-xl border border-border bg-muted/40 p-1">
              <button
                type="button"
                onClick={() => setRegTab('register')}
                className={`flex-1 rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
                  regTab === 'register'
                    ? 'bg-[#0284C7] text-white shadow-soft'
                    : 'text-muted-foreground hover:text-[#0369A1]'
                }`}
              >
                {t('newRegTab')}
              </button>
              <button
                type="button"
                onClick={() => setRegTab('status')}
                className={`flex-1 rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
                  regTab === 'status'
                    ? 'bg-[#0284C7] text-white shadow-soft'
                    : 'text-muted-foreground hover:text-[#0369A1]'
                }`}
              >
                {t('checkRegStatusTab')}
              </button>
            </div>

            {regTab === 'register' ? (
              <PublicRegisterForm
                courses={bundle?.courses ?? []}
                onSwitchToCheckStatus={(code, phone) => {
                  setLookupSeed({ code, phone });
                  setRegTab('status');
                }}
              />
            ) : (
              <PublicRegistrationLookup
                initialCode={lookupSeed.code}
                initialPhone={lookupSeed.phone}
              />
            )}
          </div>
        </section>

        {/* Direct Contact Section (ያግኙን / Contact Us) */}
        <section id="contact" className="scroll-mt-24 space-y-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-xs font-semibold tracking-wide text-primary">
                {t('contactSectionEyebrow')}
              </p>
              <h2 className="mt-1 font-display text-3xl font-semibold text-foreground [text-wrap:balance]">
                {t('contactSectionTitle')}
              </h2>
              <p className="mt-1.5 max-w-2xl text-sm text-muted-foreground">
                {t('contactSectionSub')}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <a
                href={contactWhatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                title={t('contactWhatsappLabel')}
                aria-label={t('contactWhatsappLabel')}
                className="transition-transform hover:scale-105"
              >
                <WhatsAppBrandIcon className="size-10" />
              </a>
              <button
                type="button"
                onClick={handleImoAction}
                title={t('contactImoLabel')}
                aria-label={t('contactImoLabel')}
                className="cursor-pointer transition-transform hover:scale-105"
              >
                <ImoBrandIcon className="size-10" />
              </button>
              <a
                href={contactTelegramUrl}
                target="_blank"
                rel="noopener noreferrer"
                title={t('contactLinkLabel')}
                aria-label={t('contactLinkLabel')}
                className="transition-transform hover:scale-105"
              >
                <TelegramBrandIcon className="size-10" />
              </a>
              <a
                href={contactTiktokUrl}
                target="_blank"
                rel="noopener noreferrer"
                title={t('contactTiktokLabel')}
                aria-label={t('contactTiktokLabel')}
                className="transition-transform hover:scale-105"
              >
                <TikTokBrandIcon className="size-10" />
              </a>
            </div>
          </div>

          <div className="space-y-4">
            <a
              href={contactPhoneHref}
              className="group flex items-center justify-between gap-4 rounded-2xl border border-primary/35 bg-card px-5 py-4 shadow-soft transition-colors hover:border-primary"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <PhoneBrandIcon className="size-12 shrink-0" />
                <p
                  dir="ltr"
                  className="truncate font-mono text-2xl font-bold tracking-tight tabular-nums text-foreground group-hover:text-primary sm:text-3xl"
                >
                  {contactPhoneDisplay}
                </p>
              </div>
              <span className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-xs">
                <Phone className="size-5" />
              </span>
            </a>

            <button
              type="button"
              onClick={() => setWebCallModalOpen(true)}
              className="flex w-full cursor-pointer items-center justify-center gap-2.5 rounded-2xl bg-[#0284C7] px-5 py-3.5 text-sm font-semibold text-white shadow-soft transition-colors hover:bg-[#0369A1]"
            >
              <PhoneCall className="size-5" />
              <span>
                {lang === 'am'
                  ? 'በራሱ በድረ-ገጹ ወደ ስታፎች በቀጥታ ደውል'
                  : lang === 'ar'
                    ? 'اتصل بالإدارة مباشرة عبر الموقع'
                    : 'Call Staff Directly Through Website'}
              </span>
            </button>

            <div className="grid grid-cols-5 gap-2.5 sm:gap-4">
              <a
                href={contactWhatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                title={t('contactWhatsappLabel')}
                aria-label={t('contactWhatsappLabel')}
                className="flex min-h-[64px] items-center justify-center rounded-2xl border border-border bg-card p-3 shadow-soft transition-transform hover:-translate-y-0.5 hover:border-[#25D366]/60 sm:min-h-[82px]"
              >
                <WhatsAppBrandIcon className="size-9 sm:size-12" />
              </a>
              <button
                type="button"
                onClick={handleImoAction}
                title={t('contactImoLabel')}
                aria-label={t('contactImoLabel')}
                className="flex min-h-[64px] cursor-pointer items-center justify-center rounded-2xl border border-border bg-card p-3 shadow-soft transition-transform hover:-translate-y-0.5 hover:border-[#0095FF]/55 sm:min-h-[82px]"
              >
                <ImoBrandIcon className="size-9 sm:size-12" />
              </button>
              <a
                href={contactTelegramUrl}
                target="_blank"
                rel="noopener noreferrer"
                title={t('contactLinkLabel')}
                aria-label={t('contactLinkLabel')}
                className="flex min-h-[64px] items-center justify-center rounded-2xl border border-border bg-card p-3 shadow-soft transition-transform hover:-translate-y-0.5 hover:border-[#229ED9]/60 sm:min-h-[82px]"
              >
                <TelegramBrandIcon className="size-9 sm:size-12" />
              </a>
              <a
                href={contactTiktokUrl}
                target="_blank"
                rel="noopener noreferrer"
                title={t('contactTiktokLabel')}
                aria-label={t('contactTiktokLabel')}
                className="flex min-h-[64px] items-center justify-center rounded-2xl border border-border bg-card p-3 shadow-soft transition-transform hover:-translate-y-0.5 hover:border-foreground/45 sm:min-h-[82px]"
              >
                <TikTokBrandIcon className="size-9 sm:size-12" />
              </a>
              <a
                href={`mailto:${contactEmail}`}
                title={t('contactEmailLabel')}
                aria-label={t('contactEmailLabel')}
                className="flex min-h-[64px] items-center justify-center rounded-2xl border border-border bg-card p-3 shadow-soft transition-transform hover:-translate-y-0.5 hover:border-primary/45 sm:min-h-[82px]"
              >
                <EmailBrandIcon className="size-9 sm:size-12" />
              </a>
            </div>
          </div>

          <div className="grid items-center gap-6 overflow-hidden rounded-2xl border border-[#25D366]/35 bg-[#0F1D36] p-6 text-white shadow-lift md:grid-cols-[0.72fr_1.28fr]">
            <div className="mx-auto w-full max-w-[260px] overflow-hidden rounded-2xl border border-white/15 bg-white shadow-soft">
              <img
                src={WHATSAPP_CARD_IMAGE}
                alt={`${centerTitle} · Official Logo`}
                referrerPolicy="no-referrer"
                className="aspect-square w-full bg-white p-4 object-contain"
              />
            </div>
            <div className="space-y-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-[#4ADE80]">
                {t('contactWhatsappLabel')} · {centerTitle}
              </p>
              <h3 className="font-display text-2xl font-semibold text-white">
                {lang === 'ar'
                  ? 'أبو أنس · مركز الفلاح للقرآن الكريم'
                  : lang === 'en'
                    ? 'Abu Anas · Al-Falah Quran Center'
                    : 'አቡ አነስ · አል-ፈላህ የቁርዓን ማዕከል'}
              </h3>
              <p className="text-sm leading-relaxed text-[#DCE5F5]">
                {lang === 'ar'
                  ? 'تواصل معنا مباشرة عبر واتساب للاستفسار عن الحلقات، الجداول، أو التسجيل.'
                  : lang === 'en'
                    ? 'Reach us directly on WhatsApp for class schedules, registration, and inquiries, or download our official WhatsApp card.'
                    : 'ለትምህርት ምዝገባ፣ ለሰዓት መረጃ ወይም ለማንኛውም ጥያቄ በቀጥታ በዋትስአፕ ያግኙን ወይም የማዕከሉን ሎጎ ካርድ ያውርዱ።'}
              </p>
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <a
                  href={contactWhatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={t('contactWhatsappLabel')}
                  className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-[#25D366] px-4 text-xs font-semibold text-[#0A1F12] shadow-soft transition-opacity hover:opacity-95"
                >
                  <WhatsAppBrandIcon className="size-4" />
                  <span>{t('contactWhatsappNow')}</span>
                </a>
                <a
                  href={WHATSAPP_CARD_IMAGE}
                  download="alfalah-logo.png"
                  className="inline-flex h-10 items-center gap-2 rounded-xl border border-white/25 bg-white/10 px-4 text-xs font-semibold text-white transition-colors hover:bg-white/20"
                >
                  <Download className="size-3.5" />
                  {lang === 'ar' ? 'تحميل البطاقة' : lang === 'en' ? 'Download Card' : 'ካርዱን አውርድ'}
                </a>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Royal Navy Grounded Footer */}
      <footer className="border-t border-[#D4AF37]/30 bg-[#1A2B4D] text-[#DCE5F5]">
        <div className="mx-auto grid max-w-7xl gap-6 px-4 py-10 text-xs sm:grid-cols-2 sm:px-6 lg:grid-cols-3">
          <div className="space-y-3">
            <div className="flex items-start gap-3">
              <img
                src={CENTER_LOGO_URL}
                alt={centerTitle}
                referrerPolicy="no-referrer"
                className="size-20 shrink-0 rounded-2xl bg-white p-0 object-cover shadow-md ring-2 ring-[#F0CE68]"
              />
              <div className="space-y-1.5">
                <p className="font-display text-base font-semibold text-white">{centerTitle}</p>
                <p className="text-[#DCE5F5]">{centerTagline}</p>
              </div>
            </div>
            <div className="flex items-center gap-2 pt-1">
              <a
                href={contactWhatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                title={t('contactWhatsappLabel')}
                aria-label={t('contactWhatsappLabel')}
                className="transition-transform hover:scale-105"
              >
                <WhatsAppBrandIcon className="size-9" />
              </a>
              <button
                type="button"
                onClick={handleImoAction}
                title={t('contactImoLabel')}
                aria-label={t('contactImoLabel')}
                className="cursor-pointer transition-transform hover:scale-105"
              >
                <ImoBrandIcon className="size-9" />
              </button>
              <a
                href={contactTelegramUrl}
                target="_blank"
                rel="noopener noreferrer"
                title={t('contactLinkLabel')}
                aria-label={t('contactLinkLabel')}
                className="transition-transform hover:scale-105"
              >
                <TelegramBrandIcon className="size-9" />
              </a>
              <a
                href={contactTiktokUrl}
                target="_blank"
                rel="noopener noreferrer"
                title={t('contactTiktokLabel')}
                aria-label={t('contactTiktokLabel')}
                className="transition-transform hover:scale-105"
              >
                <TikTokBrandIcon className="size-9" />
              </a>
            </div>
          </div>
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <a
                href={contactPhoneHref}
                aria-label={t('contactPhoneLabel')}
                title={t('contactPhoneLabel')}
                className="inline-flex size-10 items-center justify-center rounded-xl bg-white/10 transition-colors hover:bg-white/20"
              >
                <PhoneBrandIcon className="size-6 rounded-md" />
              </a>
              <a
                href={`mailto:${contactEmail}`}
                aria-label={t('contactEmailLabel')}
                title={t('contactEmailLabel')}
                className="inline-flex size-10 items-center justify-center rounded-xl bg-white/10 text-[#F0CE68] transition-colors hover:bg-white/20"
              >
                <Mail className="size-5" />
              </a>
            </div>
            {profile && (
              <p className="flex items-center gap-2">
                <MapPin className="size-3.5 shrink-0 text-[#F0CE68]" />
                {lang === 'ar'
                  ? 'أديس أبابا، إثيوبيا · دراسة عن بُعد حول العالم'
                  : lang === 'am'
                  ? profile.address_am
                  : profile.address_en}
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-4 lg:justify-end">
            <a href="#about" className="hover:text-white hover:underline">
              {t('navAbout')}
            </a>
            <a href="#courses" className="hover:text-white hover:underline">
              {t('navCourses')}
            </a>
            <a href="#programs" className="hover:text-white hover:underline">
              {t('navPrograms')}
            </a>
            <Link to="/kitab" className="hover:text-white hover:underline">
              {t('navKitab')}
            </Link>
            <Link to="/live" className="hover:text-white hover:underline">
              {t('liveStream')}
            </Link>
            <a href="#contact" className="hover:text-white hover:underline">
              {t('navContact')}
            </a>
            <Link
              to="/login/admin"
              aria-label={t('adminSignIn')}
              title={t('adminSignIn')}
              className="inline-flex size-9 items-center justify-center rounded-lg border border-[#F0CE68]/45 bg-[#233B6B] text-[#F0CE68] transition-colors hover:border-[#F0CE68] hover:bg-[#2C4880]"
            >
              <ShieldCheck className="size-4" />
            </Link>
          </div>
        </div>
      </footer>

      {/* Blog Article Reader Modal */}
      <Modal
        open={Boolean(activePost)}
        onClose={() => setActivePost(null)}
        title={activePost ? (lang === 'am' ? activePost.title_am : activePost.title_en) : ''}
        maxWidth="max-w-2xl"
      >
        {activePost && (
          <div className="space-y-4">
            <img
              src={resolveCenterImage(activePost.cover_image_url, activePost.preset_image)}
              alt={lang === 'am' ? activePost.title_am : activePost.title_en}
              className="aspect-[16/9] w-full rounded-xl object-cover"
            />
            <p className="text-xs font-medium text-muted-foreground">
              {activePost.category} · {(activePost.published_at ?? '').slice(0, 10)} · {activePost.author_name}
            </p>
            <div className="space-y-3 whitespace-pre-line text-sm leading-relaxed text-foreground">
              {lang === 'am' ? activePost.body_am || activePost.body_en : activePost.body_en || activePost.body_am}
            </div>
          </div>
        )}
      </Modal>

      {/* Photo Lightbox Modal */}
      <Modal
        open={Boolean(activeMedia)}
        onClose={() => setActiveMedia(null)}
        title={activeMedia ? (lang === 'am' ? activeMedia.title_am : activeMedia.title_en) : ''}
        maxWidth="max-w-2xl"
      >
        {activeMedia && (
          <div className="space-y-3">
            <img
              src={resolveCenterImage(activeMedia.url, activeMedia.preset_image)}
              alt={lang === 'am' ? activeMedia.title_am : activeMedia.title_en}
              className="w-full rounded-xl object-cover"
            />
            {(activeMedia.description_en || activeMedia.description_am) && (
              <p className="text-sm text-muted-foreground">
                {lang === 'am' ? activeMedia.description_am : activeMedia.description_en}
              </p>
            )}
          </div>
        )}
      </Modal>

      {/* AI Helper Drawer Modal */}
      <Modal
        open={aiDrawerOpen}
        onClose={() => setAiDrawerOpen(false)}
        title={t('aiHelperTitle')}
        maxWidth="max-w-2xl"
      >
        <p className="rounded-xl bg-muted/40 p-5 text-center text-sm text-muted-foreground">
          {lang === 'am' ? 'የኪታብ ይዘት እና AI አጋዥ ለጊዜው በጥገና ላይ ናቸው።' : lang === 'ar' ? 'محتوى الكتاب والمساعد الذكي قيد الصيانة مؤقتًا.' : 'Kitab content and its AI helper are temporarily under maintenance.'}
        </p>
      </Modal>

      {/* IMO Contact Modal */}
      <Modal
        open={imoModalOpen}
        onClose={() => setImoModalOpen(false)}
        title={t('contactImoLabel')}
        maxWidth="max-w-md"
      >
        <div className="space-y-4">
          <div className="flex items-start gap-3">
            <ImoBrandIcon className="size-12 shrink-0" />
            <p className="text-sm leading-relaxed text-muted-foreground">{t('imoModalHint')}</p>
          </div>

          <div className="flex items-center justify-between gap-2 rounded-xl border border-primary/25 bg-muted/40 px-4 py-3">
            <div className="min-w-0">
              <p dir="ltr" className="truncate font-mono text-xl font-bold tabular-nums text-foreground">
                {contactImoE164}
              </p>
              {contactImoDisplay !== contactImoE164 && (
                <p dir="ltr" className="font-mono text-xs text-muted-foreground">
                  {contactImoDisplay}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => handleCopyImoNumber(contactImoE164)}
              className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-semibold text-foreground shadow-xs transition-colors hover:border-primary hover:text-primary"
            >
              {imoCopied ? <Check className="size-4 text-[#16A34A]" /> : <Copy className="size-4" />}
              <span>{imoCopied ? t('imoCopiedLabel') : t('imoCopyBtn')}</span>
            </button>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2">
            <a
              href={imoAppLaunchHref}
              {...(isAndroidDevice || isIosDevice
                ? {}
                : { target: '_blank', rel: 'noopener noreferrer' })}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-[#008CFF] px-4 text-sm font-semibold text-white shadow-soft transition-opacity hover:opacity-95"
            >
              <ExternalLink className="size-4" />
              <span>{t('contactImoAppBtn')}</span>
            </a>

            <button
              type="button"
              onClick={handleSaveImoVCard}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-primary/35 bg-primary/10 px-4 text-sm font-semibold text-primary transition-colors hover:bg-primary/15"
            >
              <UserPlus className="size-4" />
              <span>{t('imoSaveContactBtn')}</span>
            </button>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2">
            <a
              href={contactImoTelHref}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 text-xs font-semibold text-foreground transition-colors hover:border-primary"
            >
              <Phone className="size-4 text-primary" />
              <span>{t('imoCallDirectBtn')}</span>
            </a>
            <a
              href={contactWhatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-[#25D366]/45 bg-[#25D366]/10 px-3 text-xs font-semibold text-foreground transition-colors hover:bg-[#25D366]/20"
            >
              <WhatsAppBrandIcon className="size-4" />
              <span>{t('contactWhatsappLabel')}</span>
            </a>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
            <span>{t('imoGetAppLabel')}</span>
            <div className="flex items-center gap-3">
              <a
                href={imoStoreAndroidUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-primary hover:underline"
              >
                Google Play
              </a>
              <a
                href={imoStoreIosUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-primary hover:underline"
              >
                App Store
              </a>
              <a
                href="https://imo.im"
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-primary hover:underline"
              >
                imo.im
              </a>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setImoModalOpen(false);
              setWebCallModalOpen(true);
            }}
            className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#0284C7] px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#0369A1]"
          >
            <PhoneCall className="size-4" />
            <span>
              {lang === 'am'
                ? 'ወይም በቀጥታ በድረ-ገጹ ወደ ስታፍ ደውል'
                : lang === 'ar'
                  ? 'أو اتصل بالإدارة مباشرة عبر الموقع'
                  : 'Or call staff directly on this website'}
            </span>
          </button>
        </div>
      </Modal>

      <WebStaffCallModal
        open={webCallModalOpen}
        onClose={() => setWebCallModalOpen(false)}
      />
    </div>
  );
}
